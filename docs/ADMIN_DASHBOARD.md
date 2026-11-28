# 관리자 대시보드

작성일: 2026-11-29

운영자가 쓰는 웹 화면입니다.

- **AI 전화 번호부**(`/admin/phones`): KAT AI가 걸 수 있는 병원·약국·테스트 번호를 관리합니다.
- **통화 기록**(`/admin/calls`): AI가 건 전화의 결과와 대본을 봅니다.
- **서비스 상태**(`/admin/status`): 모듈 연결, LINE 요청 처리 현황, 현재 설정을 봅니다.

## AI 전화 번호부

- **AI 전화를 받기로 동의한 번호만 켤 수 있습니다.** 동의 상태가 「동의함」이고 누가·언제·어떻게 동의했는지 적어야 AI 전화를 켤 수 있습니다. DB 제약(`admin_call_targets_callable_ck`)도 같은 규칙을 지킵니다.
- 번호는 KAT가 걸 수 있는 국내 번호(02·지역번호·010·070)만 받고 `+82` 형식으로 저장합니다. 1588 같은 대표번호와 해외 번호는 받지 않습니다.
- 목록에서는 번호 가운데를 가립니다(`010-****-1234`). 수정 화면에서만 전체 번호가 보입니다.
- 모든 추가·수정·삭제는 변경 기록(`admin_call_target_changes`)에 남습니다. 기록에도 번호는 가려서 남기고, 앱 역할은 기록을 추가·조회만 할 수 있습니다.
- 두 운영자가 같은 번호를 동시에 고치면 나중에 저장한 쪽이 「다른 관리자가 바꿨습니다」 안내를 받습니다(revision 비교).

### 통화와의 연결

에이전트는 가게·병원을 **참조 이름**(`phoneRef`, 예: `clinic-hongdae-id`, `demo-shop-a`)으로 찾습니다.

1. 번호부에 그 참조 이름이 있으면 번호부가 결정합니다. 켜져 있으면 그 번호로 걸고, 꺼져 있거나 동의가 없으면 걸지 않습니다.
2. 번호부에 없으면 예전처럼 `LINE_AGENT_PHONE_ALLOWLIST`를 봅니다.

그래서 배포 비밀값에 있는 번호도 번호부에서 같은 참조 이름으로 등록해 끄면 재배포 없이 막을 수 있습니다. 번호부는 메모리에 올려 두고, 저장할 때와 30초마다 다시 읽습니다. 다른 태스크에서 바꾼 내용은 최대 30초 뒤에 반영됩니다.

번호부를 처음 읽는 동안이나 DB 조회가 실패한 동안에는 발신을 제한합니다. 조회가 다시 성공하면 기존 발신 정책을 적용합니다.

## 통화 기록

- AI가 전화를 걸 때마다 한 줄(`admin_call_records`)을 남깁니다. 거는 중 → 신호 → 결과 순서로 바뀌고, 결과는 에이전트가 분류한 그대로입니다(예약 확정, 다른 시간 제안, 바로 방문 가능, 거절, 받지 않음, 확인 필요).
- 연결 실패는 세 가지로 나눕니다. **연결 안 됨**은 받지 않았거나 통화 중이었던 경우, **발신 실패**는 KAT가 발신을 거절한 경우(오류 문구를 함께 남깁니다), **결과 유실**은 통화는 끝났는데 대본이 오지 않은 경우입니다. 결과 유실은 예약이 잡혔을 수 있으니 상대에게 직접 확인해야 합니다.
- 진행 중인 통화는 목록 위에 따로 보이고, 상세 화면에서 대본이 실시간으로 늘어납니다(3~4초마다 새로고침).
- 번호는 가려서 저장합니다. 기록과 대본은 `ADMIN_CALL_RECORD_DAYS`(기본 30일)가 지나면 매시간 지웁니다. 식당 예약 요청 데이터는 몇 시간 뒤 지워지지만 통화 기록은 이 기간 동안 남습니다.
- 「오늘 한도」는 에이전트가 쓰는 하루 통화 한도(`LINE_AGENT_CALLS_PER_DAY`)와 같은 기준으로 셉니다. 실제 LINE 사용자의 통화만 세고 시뮬레이터 리허설은 빠집니다.
- 기록은 통화를 방해하지 않습니다. 저장에 실패하면 `admin.call_record_failed` 로그만 남기고 통화는 그대로 진행합니다.

## 서비스 상태

- **모듈 연결**: 화면을 열 때와 15초마다 PostgreSQL(`select 1`), Kurinikku(`/healthz`), Kusuri(`/health`, 식약처 제품 수), 매칭 모델(`/openapi.json`), 음성 중계(`/health`, 실제 통화 모드일 때만)를 직접 확인하고 응답 시간을 보여 줍니다. LINE과 KAT API는 부르지 않습니다(LINE은 발송량, KAT는 국내 IP 제약).
- **LINE·외부 점검과 요청 현황**: 같은 태스크의 Ansim 모니터(`scripts/ansim/monitor.mjs`)의 `/status`를 읽습니다. 서명한 웹훅 점검, 공개 HTTPS, LINE 공식 발송 점검, 최근 1시간 처리 완료·실패·답장 실패·다시 찍기 비율·p95, 단계별 p50/p95, 최근 요청의 단계 흐름을 보여 줍니다. 요청 기록에는 무작위 ID, 단계, 결과, 소요 시간만 있습니다.
- 모니터는 `clinic_photo`, `drug_photo` 단계를 받지 못하던 문제를 고쳤고, `/status`에 단계별 집계(`stages`)를 더했습니다. 기존 필드는 그대로입니다.
- **현재 설정**: 환경, 통화 모드, 저장소, LINE 연결, 사진 인식 스위치, 카드 형식, 하루 통화 한도를 읽기 전용으로 보여 줍니다. 비밀값은 보여 주지 않습니다.

## 접근

| 환경 | 접근 방법 |
| --- | --- |
| `APP_ENV=local` | 이 컴퓨터(loopback)에서 열면 로그인 없이 열립니다. |
| 그 밖의 환경 | `ADMIN_ACCESS_TOKEN`(24자 이상)으로 로그인합니다. 12시간 서명 쿠키(HttpOnly, SameSite=Strict, `/admin` 경로)를 받습니다. |
| 토큰 없음 | `/admin`은 404입니다. |

토큰을 바꾸면 기존 세션은 모두 끝납니다. `src/proxy.ts`가 렌더링 전에 막고, 각 페이지와 서버 액션도 다시 확인합니다.

AWS 운영 화면은 Session Manager 연결에서 엽니다.

```sh
sh deploy/aws/connect.sh default doredore-production 13162 operator
```

연결 중 `http://localhost:13162/admin`을 열고 Secrets Manager의 `doredore-production/admin-access` 값으로 로그인합니다.

## 배포 메모

- 번호부와 통화 기록은 `LINE_AGENT_STORE=postgres`일 때 통화를 거는 앱과 같은 DB를 씁니다. AWS에서는 KAT 통화를 거는 `operator` 컨테이너(3121)의 DB에 마이그레이션 `0010_admin_call_targets.sql`, `0011_admin_call_records.sql`을 적용하고, 관리자 화면도 그 컨테이너로 연결해야 합니다. 진행 중 통화 표시는 그 컨테이너의 메모리(통화 보드)를 읽으므로 다른 컨테이너에서는 보이지 않습니다.
- `0010`·`0011`은 `digiman_runtime` 역할에만 권한을 줍니다. 운영 DB처럼 전용 런타임 역할을 쓰면 `admin_call_targets`·`admin_call_records`에 select·insert·update·delete를, `admin_call_target_changes`에 select·insert를, `admin_call_target_changes_id_seq`에 usage를 따로 줘야 합니다.
- `ADMIN_ACCESS_TOKEN`은 Secrets Manager에 두고 컨테이너 비밀값으로 넣습니다.
- 서비스 상태 화면을 띄우는 컨테이너에는 `ANSIM_MONITOR_PORT`, `ANSIM_KURINIKKU_URL`, `ANSIM_KUSURI_URL`, `ANSIM_MATCHING_URL`이 있어야 하고, 음성 중계 포트가 8787이 아니면 `VOICE_BRIDGE_PORT`도 맞춰야 합니다. 같은 ECS 태스크 안이므로 모두 `127.0.0.1` 주소입니다.
- 메모리 저장소(`LINE_AGENT_STORE` 미설정)에서는 재시작하면 번호부와 통화 기록이 비고, 번호부 화면에 그렇게 표시됩니다.
