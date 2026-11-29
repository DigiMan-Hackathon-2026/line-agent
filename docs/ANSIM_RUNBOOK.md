# 쿠리토모 실기기 테스트

작성일 2026-11-28 · 상태 시연용

LINE 1:1 채팅에서 클리닉 광고와 한국 약 포장 정보를 확인한다. 공식 LINE 웹훅은 클리닉과 약 사진을 처리한다. 전용 테스트 채널을 쓰면 시연 채널을 건드리지 않고 리허설할 수 있다.

## 실행

1. 팀 [kusuri](https://github.com/DigiMan-Hackathon-2026/kusuri)를 실행한다. FastAPI를 LINE 앱에서만 접근 가능한 주소에 띄운다.
2. LINE 앱에 `ANSIM_KUSURI_URL=http://127.0.0.1:8100`, `ANSIM_CLINIC_CATALOG=data/ansim/clinics.demo.json`을 설정한다.
3. 전용 LINE 채널에서 테스트하거나, `ANSIM_SIMULATOR=photos`로 실행하고 로컬의 `/dev/line-agent`에 사진을 보낸다. 기본 시뮬레이터는 KAT 통화 리허설을 제공한다.
4. Mac에서는 Apple Vision을 먼저 쓰도록 아래 명령으로 빌드하고 `ANSIM_MAC_OCR_BIN`에 실행 파일의 절대 경로를 설정한다. Tesseract를 쓰는 환경에서는 최초 실행 시 한국어·일본어 언어 데이터를 내려받으므로 시연 전에 샘플을 한 장 보내 준비한다.

```sh
clang -fmodules -framework Foundation -framework Vision scripts/ansim/vision-ocr.m -o /tmp/ansim-vision-ocr
```

### 카드와 메뉴 미리보기

`ANSIM_SIMULATOR=photos`로 실행하고 `/dev/line-agent`를 열면 첫 이용 안내와 `광고 찍기`, `약 포장 찍기`, `전화하기`, `뷰티 예약`, `사용법`을 확인할 수 있다. 클리닉 후보가 여러 곳이면 이름과 주소를 보고 지점을 고른다. 선택한 지점의 공식 정보 카드에서 심평원 기록을 열 수 있다. 광고에서 주소가 잘렸다면 `광고 다시 찍기`로 같은 모드에서 새 사진을 보낸다. 약품 공식 정보 카드에서 제품명을 누르면 같은 스타일의 상세 화면이 열리고, `닫기`를 누르면 보던 카드로 돌아온다. 카드와 상세 화면의 식약처 링크를 각각 확인할 수 있다.

사진 시뮬레이터의 첫 카드에서 두 가지 시연을 열 수 있다. 실제 공식 계정과의 개인 채팅에서는 누구나 뷰티 예약을 체험할 수 있다.

- `병원 안내 데모` 또는 `!클리닉데모`, `!医院デモ`는 가상의 DigiMan 의원 광고 확인 결과에서 통역 시간 문의, AI 통화 결과 예시, 병원 문의, 병원용 월간 리포트까지 보여준다.
- 리치 메뉴나 사용법 카드에서 `뷰티 예약`을 누르면 퍼스널컬러, 헤어, 메이크업, 네일, 눈썹·속눈썹, 피부관리 중 고를 수 있다. 채팅에 `!뷰티예약` 또는 `!美容予約`를 보내도 같은 카드가 열린다. 숍·메뉴·날짜·시간·인원을 고르고 예시 총액을 확인한 후 예약을 저장하거나 취소할 수 있다. 저장한 예약에서는 방문 확인과 숍 부담 수수료 15%의 정산 예시를 볼 수 있다. 현재 선택과 시연 예약은 마지막 조작 후 24시간 동안 이어 볼 수 있다. 예전에 안내한 `!퍼스널컬러데모`와 `!カラー診断デモ`는 새 예약을 시작할 때 퍼스널컬러 분야를 바로 연다.

채팅 데모를 AWS 워커에 배포하기 전에 `0015_ansim_beauty_demo_state.sql`을 LINE 서비스 DB에 적용한다. 이 마이그레이션은 기존 사용자 상태 테이블에 데모 상태 종류를 추가한다.

별도의 웹 데모는 `/beauty-booking`에서 열 수 있다. 웹 데모 예약은 해당 브라우저에 저장된다. AWS에서는 Terraform의 `beauty_booking_liff_url`로 웹 서비스에 LIFF 주소를 설정하고 ALB 예약 경로를 활성화한다.

모든 카드에 시연용 표시가 붙는다. 전화, 문의 전송, 예약, 결제, 파일럿 실적 집계는 발생하지 않는다. 병원 안내 데모 시연자는 처리 환경의 `ANSIM_CLINIC_DEMO_USER_ID`에 LINE 사용자 ID를 설정한다. AWS 워커는 같은 ID의 SHA-256을 Terraform의 `business_demo_user_sha256`으로 받는다.

LINE에서 상세 화면을 연결할 때는 LIFF 앱의 엔드포인트 URL을 앱의 HTTPS `/drug-info`로 지정하고 발급받은 기본 LIFF URL을 `ANSIM_DRUG_DETAIL_LIFF_URL`에 설정한다. 링크에는 식약처 공개 품목코드만 전달한다. LINE 안에서 `닫기`는 LIFF 창을 닫고 원래 대화로 돌아간다. 설정을 비워 두면 LINE 카드는 기존처럼 공식 정보를 카드에 바로 표시한다. 로컬 시뮬레이터는 LIFF 등록 없이 동작한다.

메뉴 이미지만 렌더링하려면 `node scripts/line/setup-rich-menu.mjs --dry-run menu.png`를 실행한다. LINE 웹훅에서 Flex 응답을 사용하려면 배포 환경에 `ANSIM_CARD_STYLE=flex`가 필요하다. 새 메시지를 처리하는 워커를 먼저 배포한다. 이후 해당 계정의 채널 토큰으로 `pnpm line:richmenu`를 실행하면 새 이미지와 버튼을 검증하고 기본 리치 메뉴로 지정한다.

서비스 이름은 [브랜드 설정](../src/modules/ansim/branding.json)의 `ja`(일본어)와 `ko`(한국어)에서 관리한다. 웹 홈, 브라우저 제목, 로컬 시뮬레이터, 관리자 화면, 전화 첫인사, 새로 만드는 LINE 메뉴의 채팅 바가 이 값을 읽는다. 두 이름을 합친 문구가 LINE의 14자 제한을 넘으면 채팅 바에는 `メニュー · 메뉴`를 표시한다. LINE 공식 계정의 프로필 표시 이름은 공식 계정 관리자에서 변경한다.

## 확인 시나리오

텍스트로는 `홍대아이디의원 주소 알려줘` 또는 `타이레놀정 500mg 성분이 뭐야?`처럼 이름을 포함해 물을 수 있다. 조회 명령어는 한국어 `!클리닉`·`!약`, 일본어 `!クリニック`·`!薬`이다.

- `광고 찍기`를 선택하고 안내를 본 뒤 클리닉명과 주소가 보이는 테스트 이미지를 보낸다. 텍스트로는 `!클리닉 데이뷰의원 서울 강남구 강남대로 494`를 보낸다. 지점이 확인되면 심평원 자료 링크와 접수처 질문이 온다.
- `약 포장 찍기`를 선택하고 안내를 본 뒤 개인정보가 없는 한국 약 포장 테스트 사진을 보낸다. 읽힌 약 이름을 한 카드에 최대 10개 표시한다. 약 이름을 누르면 한·일 공식 정보와 식약처 품목 링크, 후보 선택 또는 다시 찍기 안내를 볼 수 있다. 확인된 약은 식약처 효능·효과를 두 언어로 짧게 표시할 수 있을 때 상세 상단의 `어떤 약인가요?`에서 보여 준다.
- `!약 타이레놀정500mg`처럼 이름과 함량을 입력하면 제품을 확인해 공식 정보와 약사에게 보여줄 질문을 제공한다. 성분 분량은 기준 단위를 확인했을 때만 표시한다.
- Kusuri에 일본어 번역이나 허가문서가 없으면 한국어 원문 또는 식약처 링크를 제공한다.
- 확인용 이미지는 합성 샘플 또는 개인정보를 가린 샘플을 쓴다. 로컬 OCR은 사진과 읽은 글자를 메모리에서 처리한다. 팀 사진 인식은 아래 경로를 사용한다.

### AWS 비공개 검증 환경

서울 리전의 비공개 검증 서비스 `doredore-personal`은 [`deploy/aws/terraform`](../deploy/aws/terraform)에서 관리한다. LINE 시뮬레이터, Kurin ikku, Kusuri와 매칭 모델이 하나의 Fargate 태스크에서 실행되며 Gemini 키는 Secrets Manager에서 주입한다. 검증 환경이 필요할 때 `compute.tf`의 `pilot.replicas`를 `1`로 설정하고 Terraform을 적용한다. 검증이 끝나면 `0`으로 되돌린다.

AWS 계정의 권한과 Session Manager 플러그인이 있는 기기에서 `sh deploy/aws/connect.sh <AWS프로필>`을 실행한다. 연결 중에는 `http://127.0.0.1:13161/dev/line-agent`를 열어 합성 사진으로 확인한다. 이 환경의 LINE 시뮬레이터는 응답을 기록하고, 외부 발신과 공개 LINE 웹훅은 사용하지 않는다.

### AWS 운영 환경

운영 AWS 계정 `4540`의 CloudFront, 내부 로드 밸런서, 전용 PostgreSQL, ECS, ECR 및 IAM은 [`deploy/aws/terraform`](../deploy/aws/terraform)에서 관리한다. `doredore-production`은 LINE, Kurinikku, Kusuri, 매칭 모델, KAT 음성 중계와 운영 모니터를 실행한다. 공개 URL로 들어오는 LINE 요청과 KAT 상태 알림은 서명을 검증한다. KAT는 발신 요청마다 AWS 중계 주소와 상태 콜백 주소를 전달받는다.

```sh
export AWS_PROFILE=default
terraform -chdir=deploy/aws/terraform init
terraform -chdir=deploy/aws/terraform plan -out=doredore.tfplan
terraform -chdir=deploy/aws/terraform apply doredore.tfplan
aws ecs wait services-stable --region ap-northeast-2 --cluster doredore-production --services doredore-production
```

Terraform 상태는 서울 리전의 전용 S3 버킷에 저장한다. 버전 관리와 암호화, 상태 파일 잠금이 켜져 있다. 시크릿 값은 Secrets Manager에서 관리하며 Terraform은 ARN을 참조한다. 이미지를 배포할 때 `images.tf`에서 대상 환경의 이미지 다이제스트를 바꾸고 계획을 확인한다. 기존 CloudFormation 원본과 가져오기 목록은 상태 버킷의 `doredore/handoff/`에 보관한다.

운영 LINE과 전화 도구는 이미 초기화된 별도 데이터베이스와 실행 계정을 사용한다. 전용 RDS를 새로 초기화할 경우에만 `deploy/aws/bootstrap-production-db.mjs`를 사용한다. 이 스크립트는 비공개 연결에서 관리자 자격 증명으로 스키마와 실행 계정을 만들고 TLS를 검증한다.

클리닉 통역 문의를 켜기 전에 운영자 DB에 `0013_ansim_clinic_calls.sql`을 적용하고 그 DB의 런타임 역할에 새 테이블의 `SELECT, INSERT, UPDATE, DELETE` 권한을 부여한다. 운영자 번호부에 클리닉 실행 동의와 심평원 링크의 `ykiho` 값이 일치하는 지점을 등록하면, 지점이 확인된 LINE 카드에 `통역 시간 문의`가 표시된다. 사용자가 지점과 질문을 확인하고 전화 걸기를 누르면 KAT가 오늘의 일본어 통역 가능 시간을 확인한다. 결과는 같은 채팅으로 보낸다. 운영자의 AI 전화 중지 스위치가 적용되며 LINE 컨테이너에서 운영자 컨테이너로 보내는 요청은 태스크 내부에서 인증한다.

운영 전환 전에 `node --env-file=<운영설정파일> deploy/aws/verify-production.mjs <CloudFront호스트>`로 LINE의 공식 웹훅 점검, KAT의 서명된 WebSocket 연결과 상태 콜백을 확인한다. `cutover <이전호스트>`를 추가하면 공개 LINE 웹훅을 변경한다. 공식 웹훅 검증이 실패하면 이전 주소를 복원한다. 이 검증은 실제 발신과 채팅 메시지 전송 없이 실행한다.

아래 명령은 AWS 권한을 가진 운영자가 각각 다른 터미널에서 실행한다.

```sh
sh deploy/aws/connect.sh default doredore-production 13162 operator
sh deploy/aws/connect.sh default doredore-production 18787 audio
sh deploy/aws/connect.sh default doredore-production 13164 monitor
```

전화는 `http://127.0.0.1:13162/dev/line-agent`에서 기존 발신 허용 목록으로 운용한다. 같은 호스트의 `/dev/line-agent/console`에서 전화 상태를 확인하고, 음성 중계 연결을 열면 재생을 들을 수 있다. LINE 처리 단계와 응답 시간은 `http://127.0.0.1:13164/` 및 CloudWatch의 `/ecs/doredore-production` 로그에서 확인한다.

## 현재 데이터

클리닉 시연 카탈로그는 심평원에 공개된 1개 기관의 이름과 주소를 담고 있다. 카탈로그를 교체할 때 기관별 공식 URL과 확인한 날짜를 기록하고, 외국인환자 유치 등록은 같은 지점의 공식 출처를 별도로 확인한 경우에만 채운다.

### 팀 매칭 모델 v1.2.1

같은 기기에 모델의 Python 환경을 준비한다. 팀 저장소에 접근할 수 있는 Hugging Face 계정으로 로그인한 뒤 다음 리비전을 앱 소스 밖에 받는다. 모델 README에 따라 Python 3.13 환경에 `requirements.txt`, `fastapi`, `uvicorn`을 설치한다.

```sh
hf download chikumyeon-team/chikumyeon-matching --revision 272c0a1905d2b4d22519f5ec9eba1d8931eaf8b5 --local-dir chikumyeon-matching
cd chikumyeon-matching
python -X utf8 -m uvicorn examples.server:app --host 127.0.0.1 --port 8101 --no-access-log
```

LINE 앱의 `.env.local`에 `ANSIM_MATCHING_URL=http://127.0.0.1:8101`을 넣고 재시작한다. 병원은 기존 카탈로그에서 주소를 확인하지 못하면 모델로 후보를 찾고, 모델 확정 결과도 사진이나 직접 입력에서 같은 지점 주소를 확인해야 공식 정보로 표시한다. 약은 기존 Kusuri 검색에서 제품명을 확인하지 못했을 때 모델로 후보를 찾는다. 약품 카드에 쓰는 공식 정보는 확인된 품목코드로 Kusuri에서 읽는다. 모델 설정을 생략하거나 호출이 실패하면 기존 조회 경로를 사용한다.

### 클리닉 모듈과 로컬 통합 확인

[kurinikku](https://github.com/DigiMan-Hackathon-2026/kurinikku) README에 따라 SQLite 명단을 생성한다. 모델 서버를 같이 쓸 때는 Kurinikku에 `CLINIC_ML_URL=http://127.0.0.1:8101`을 설정한다. LINE 앱에서 OCR을 수행하므로 Kurinikku는 글자 인식기를 끄고 실행할 수 있다.

```sh
uv run python -c "from kurinikku.api import create_app; from kurinikku.service import ClinicService; import uvicorn; uvicorn.run(create_app(ClinicService.from_env(with_reader=False)), host='127.0.0.1', port=8000, access_log=False)"
```

LINE 앱에 `ANSIM_KURINIKKU_URL=http://127.0.0.1:8000`을 설정한다. Kurinikku에 `CLINIC_API_TOKEN`을 설정했다면 같은 값을 LINE 앱의 `ANSIM_KURINIKKU_TOKEN`에 넣는다. 로컬 카탈로그에서 주소가 일치하는 지점 한 곳이 확인되면 즉시 정보를 보여 준다. 그 외에는 OCR 텍스트를 Kurinikku의 `/v1/clinic/identify-reading`으로 보내고, 지점 주소를 확인한 뒤 한·일 정보 카드를 보여 준다. Kurinikku 호출이 실패하면 매칭 모델 또는 로컬 후보로 이어진다. 대시보드에는 Kurinikku와 매칭 모델의 소요 시간·오류가 각각 표시된다. 같은 채팅의 약품 이름 확인과 공식 정보 조회는 Kusuri의 `/v1/drug/prescription`과 `/v1/drug/info`를 그대로 사용한다.

### 팀 사진 인식 경로

- 클리닉 사진을 Kurinikku Vision으로 읽으려면 Kurinikku에서 OpenRouter 또는 Gemini를 설정하고, 글자 인식기를 켠 기본 서버 `uvicorn kurinikku.api:app --host 127.0.0.1 --port 8000`을 실행한다. LINE 앱에는 `ANSIM_CLINIC_VISION=on`을 설정한다.
- 약 포장 사진을 Kusuri OCR로 읽으려면 Kusuri에 `GEMINI_API_KEY`를 설정하고 최신 서버를 실행한다. LINE 앱에는 `ANSIM_KUSURI_OCR=on`을 설정한다.
- LINE 1:1 또는 로컬 사진 시뮬레이터에서 도움말을 연다. `광고 사진` 또는 `약 포장 사진`을 고르고, 외부 AI 안내를 본 뒤 2분 안에 합성 사진 한 장을 보낸다. 약 사진에서 이름을 읽지 못하면 다시 보내라는 안내 후 2분 안에 같은 약품 모드에서 사진을 재전송할 수 있다. 약 사진은 개인 정보가 없는 포장 이미지를 사용한다.
- 광고 사진은 Kurinikku의 `/v1/clinic/identify-image`에만 보낸다. Kurinikku에서 받은 후보를 선택하면 `/v1/clinic/select`로 해당 지점만 다시 확인한다. 선택한 지점의 ID와 주소가 일치할 때 심평원 링크를 표시한다. 새 사진을 요청하면 이전 후보 버튼은 만료된다. 약 사진은 Kusuri의 `/v1/drug/photo`로 보낸다. 한 장에서 읽은 약 이름을 한 카드에 모아 보여 주고, 이름을 누르면 품목 일치 여부에 따라 상세 정보, 후보 또는 `이 약 다시 찍기`로 안내한다. 재촬영은 그 약 상자 한 개를 확인하며 앞서 받은 결과와 다른 항목의 후보는 유지한다. 텍스트로 이름과 함량을 입력하는 방법도 지원한다.
- 유형 선택 없이 첨부한 사진은 LINE에서 내려받지 않는다. 선택 카드의 `클리닉 광고` 또는 `약 포장`을 누르고, 안내 아래의 `사진 고르기`로 새로 보낸 사진만 처리한다. 선택한 팀 인식 서버를 사용할 수 없거나 결과가 비어 있을 때 로컬 OCR로 재시도한다.

### Gemini 모델 비교와 유지 결정

Kurinikku와 Kusuri의 로컬 설정은 `GEMINI_MODEL=gemini-3.5-flash-lite`로 유지한다. 클리닉 Gemini 요청 제한은 두 모델 모두 18초로 적용했다. Windows 로컬 시뮬레이터에서 같은 합성 광고 사진과 약 포장 사진을 모델별로 한 번씩 보냈다.

아래 표의 약품 성분 카드는 모델 비교 당시의 사진 응답 형식이다.

| 모델 | 합성 사진 | 인식 결과 | 로컬 OCR 폴백 | 시뮬레이터 응답 |
| --- | --- | --- | --- | --- |
| Gemini 3.5 Flash-Lite | 클리닉 광고 | 홍대아이디의원 인식 후 지점 확인 안내 | 없음 | 1.43초 |
| Gemini 3.5 Flash-Lite | 약 포장 | 타이레놀정500밀리그람 인식 후 성분 카드 | 없음 | 2.03초 |
| Gemini 3.8 Flash | 클리닉 광고 | Gemini `503` 후 로컬 OCR로 지점 확인 안내 | 사용 | 5.00초 |
| Gemini 3.8 Flash | 약 포장 | Gemini `503` 후 로컬 OCR로 성분 카드 | 사용 | 16.88초 |

응답 시간은 사진 전송부터 시뮬레이터에 결과가 표시되기까지다. 3.8 Flash에서 두 요청 모두 인식 결과를 받지 못해 모델 간 정확도는 비교할 수 없었다. 이번 두 건을 폴백 없이 처리한 3.5 Flash-Lite 설정을 유지한다.

실제 Gemini 연동은 로컬 시뮬레이터에서 확인했다. **실제 LINE 채팅 테스트는 보류다.**

## Mac에서 모니터링


앱과 모니터에 같은 `ANSIM_MONITOR_PORT`와 32자 이상의 무작위 `ANSIM_MONITOR_TOKEN`을 설정한다. 설정 파일은 로컬에 둔다. 모니터에 앱의 로컬 주소(`ANSIM_MONITOR_APP_URL`), Funnel 공개 주소(`ANSIM_MONITOR_FUNNEL_URL`), `ANSIM_KUSURI_URL`을 설정한다. 로컬·공개 웹훅은 `LINE_CHANNEL_SECRET`으로 서명한 빈 이벤트를, `LINE_CHANNEL_ACCESS_TOKEN`이 있으면 공식 LINE 웹훅 테스트를 사용한다.

```sh
node --env-file=.env.local scripts/ansim/monitor.mjs
```

브라우저에서 `http://127.0.0.1:13124/`를 연다. LINE 요청 로그에는 무작위 요청 ID, 처리 단계, 분류된 결과, 소요 시간만 남는다. 모니터는 최근 1시간의 최대 1,000개 단계 이벤트를 메모리에 표시한다. 2회 연속 점검 실패는 화면과 모니터 콘솔에서 알린다. Mac이 꺼진 동안의 외부 감시는 별도로 실행해야 한다.
