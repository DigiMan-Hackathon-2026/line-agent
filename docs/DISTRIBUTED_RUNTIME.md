# 분산 운영 구조

작성일: 2026-11-29

운영 환경을 태스크 하나에서 역할별 ECS 서비스 세 개로 나눈 구조입니다. 각 서비스는 따로 늘고 줄며, 한 서비스가 멈춰도 나머지는 계속 동작합니다. 설정은 `deploy/aws/terraform/distributed.tf`에 있습니다.

| 서비스 | 컨테이너 | 하는 일 | 태스크 수 |
| --- | --- | --- | --- |
| `doredore-web` | line | LINE 웹훅 서명을 확인하고 이벤트를 SQS FIFO 큐에 넣은 뒤 200 응답 | 2~4 (CPU 60%) |
| `doredore-worker` | worker, clinic, drug, matching, monitor | 큐를 읽어 찍으면 안심 에이전트를 실행 | 2~6 (CPU 60%, 대기 이벤트 10개) |
| `doredore-call` | operator, voice | KAT 발신, 통화 결과, 관리자 화면, GPT-Live 음성 중계 | 1~2 (CPU 60%) |

![도레도레 AWS 구성도: CloudFront, 내부 ALB, 2a·2c에 나뉜 web·worker·call 서비스, SQS 큐, Multi-AZ RDS](images/doredore-aws-architecture.png)

## 이벤트가 흐르는 길

![사진 한 장이 답장이 되기까지: web이 큐에 넣고 worker가 꺼내 clinic·drug·매칭 모델로 처리](images/doredore-ops-1-photo-flow.png)

1. 웹훅이 이벤트마다 큐에 메시지를 넣습니다. 메시지 그룹은 대화방(사용자·그룹) ID라서 같은 사용자의 이벤트는 워커가 여러 개여도 순서대로 처리됩니다. 중복 제거 ID는 LINE의 `webhookEventId`입니다.
2. 모두 큐에 들어간 뒤에만 200을 돌려줍니다. 큐에 넣지 못하면 503을 돌려주고 LINE이 다시 보냅니다(LINE Developers 콘솔에서 웹훅 재전송을 켜야 합니다).
3. 워커는 한 번에 4개까지 처리하고, 오래 걸리면 메시지가 다시 보이지 않도록 60초마다 시간을 늘립니다. 성공하면 지우고, 실패하면 남겨 두어 다시 시도하며, 세 번 실패하면 `doredore-line-events-dead.fifo`로 갑니다. 에이전트가 이벤트를 먼저 기록하므로 다시 시도해도 두 번 답하지 않습니다.

## 답이 사라지지 않게

reply 토큰은 이벤트가 온 뒤 잠깐만 쓸 수 있습니다. 이벤트가 온 지 50초가 지났거나 LINE이 토큰을 거절(400)하면 같은 내용을 push로 보냅니다. 재시도해도 두 번 가지 않도록 이벤트마다 고정된 `X-Line-Retry-Key`를 씁니다. 결과가 불분명한 실패(5xx, 시간 초과)는 이미 전달됐을 수 있어 push로 바꾸지 않습니다. push는 월 한도에서 빠지므로 관리자 화면의 LINE 발송량에서 지켜봅니다.

## 여러 워커가 이어서 처리하는 상태

어떤 사진을 보낼지, 화면에 띄운 약 후보, 고를 클리닉 지점은 `ansim_user_state`(마이그레이션 0014)에 저장합니다. 사용자 ID는 키를 넣은 해시로만 저장하고, 기한이 지나면 매시간 지웁니다. 클리닉 지점은 Kurinikku 선택 정보(`candidateId`, `reading`)를 데이터로 남겨 다른 워커도 같은 요청을 다시 보낼 수 있습니다.

## 서비스 사이 연결

![병원 통역 전화가 걸리는 순서: worker → operator → 번호부·스위치 확인 → KAT → 병원, voice ↔ GPT-Live](images/doredore-ops-2-clinic-call.png)

- 워커는 클리닉 통역 전화를 `http://operator.doredore.internal:3121`(Cloud Map)로 요청합니다. 태스크 보안 그룹은 같은 그룹끼리 3121만 추가로 허용합니다.
- KAT 음성(`/kat`)과 통화 상태 콜백은 ALB가 call 서비스로 보냅니다. 통화 결과는 DB를 거치므로 어느 call 태스크가 받아도 됩니다.

## 알아 둘 것

![운영자가 들어오는 길: 운영자 Mac → Session Manager → call 서비스의 operator /admin](images/doredore-ops-3-admin-access.png)

그림은 2026-11-29 07:03 전환 직후 구조를 그린 것입니다. 원본 그림 페이지는 Claude 아티팩트(「도레도레 운영 구조」, 「도레도레 AWS 구성도」)에 있습니다.

- 관리자 화면의 「진행 중 통화」와 서비스 상태의 모니터 값은 그 화면을 띄운 태스크 것만 보입니다. 모듈 상태 확인은 call 서비스에 사진 모듈이 없어 「사용 안 함」으로 나옵니다.
- 기존 `doredore-production` 서비스는 태스크 0개로 남겨 두었습니다(2026-11-29 07:03 전환). 되돌리려면 `compute.tf`의 `replicas`를 1로 올리고, 새 web 서비스를 0으로 줄입니다.
- `deploy/aws/connect.sh`는 운영에서 역할에 맞는 서비스로 연결합니다: `line` → web, `operator`·`audio` → call, `monitor` → worker.
