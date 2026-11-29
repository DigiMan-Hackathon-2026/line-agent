# 쿠리토모 광고·추천 기획 v0.1

작성일 2026-11-29 · 상태 초안 · 범위 시연용

쿠리토모는 클리닉 광고를 찍어 보내면 심평원 자료로 확인해 주는 서비스다. 광고를 붙여도 확인 결과는 광고비의 영향을 받지 않아야 한다. 신문으로 치면 기사 지면과 광고 지면을 나누는 것과 같다. 독자가 기사를 믿을 수 있어야 광고 지면도 값어치가 생긴다.

## 1. 확정된 결정

| 항목 | 결정 | 근거 |
|---|---|---|
| 광고주 범위 | 인접 업종(여행자보험, 의료 통역, 약국·드럭스토어)과 외국인환자 유치기관으로 등록된 클리닉 | 사용자 결정 (2026-11-29) |
| 목표 수준 | 시연용. 광고주는 가짜 데이터로 두고 계약·정산·법률 검토는 범위에서 뺀다 | 사용자 결정 |
| 과금 | 월 고정 요금. 노출·클릭 집계는 리포트로만 쓴다 | 사용자 결정 |
| 브랜치 | verify-bot 하네스 브랜치를 먼저 main에 합치고, main에서 광고 브랜치를 딴다 | 사용자 결정, 7절 검증 |
| 브랜치 (변경) | 하네스 브랜치에서 `feat/ads-recommend-and-schedule`를 따고 origin/main을 머지했다 | 사용자 결정 (2026-11-29) |
| PR | verify-bot 하네스(#7)와 광고 기능을 PR 하나로 합치고 #7은 닫는다 | 사용자 결정 (2026-11-29) |
| 첫 구현 | 도움말의 `おすすめ · 추천` 추천 카드와 정기 광고 broadcast. 추천에는 가상 클리닉(`登録確認：デモデータ`)도 넣는다 | 사용자 결정 (2026-11-29) |
| 정기 광고 | 모든 친구에게 broadcast. 매일 12:00(UTC+9) 기본, `ANSIM_AD_BROADCAST_AT`로 변경, `off`로 끔. 시연은 `ANSIM_AD_TRIGGER` 문구로 즉시 발송 | 사용자 결정 (2026-11-29) |

## 2. 바꾸지 않을 규칙

1. **확인 결과에는 광고를 넣지 않는다.** 클리닉 공식 정보 카드, 약 공식 정보 카드, 후보 선택 카드, 실패 안내에는 광고를 넣지 않는다. 광고는 확인 결과의 순서나 문구도 바꾸지 않는다.
2. **광고는 늘 광고라고 표시한다.** 모든 광고에 `広告 · 광고` 라벨을 붙인다. 시연에서는 `デモ · 시연` 라벨도 함께 붙인다.
3. **광고는 답장으로 보내고, 예외는 정기 광고 broadcast 하나다.** 정기 광고는 사용자 결정으로 모든 친구에게 broadcast한다. 친구 1명당 1건씩 한도를 쓰고, 날짜에서 만든 retry key로 하루 한 번만 나간다. 시연 트리거로 보낼 때마다 사람의 승인을 받는다.
4. **타기팅은 문맥으로만 한다.** 문맥은 "약 사진을 보냈다", "추천 탭을 눌렀다" 같은 정보다. LINE userId와 사진은 광고 쪽 코드로 넘기지 않는다.
5. **클리닉 광고주는 등록 확인이 있어야 한다.** 외국인환자 유치기관 확인 정보(출처 URL과 확인일)가 없는 클리닉 항목은 불러올 때 거부한다.
6. **예약 건당 수수료는 두지 않는다.** 과금은 월 고정 요금이다.
7. **시연 광고주는 가상 이름을 쓴다.** 실제 업체 이름을 광고주로 표시하면 제휴가 있는 것처럼 보인다. `docs/DEMO_RUNBOOK_v0.1.md`의 "서면 확인된 제휴만 밝힌다"는 규칙을 따른다.

## 3. 사용자 여정별 광고·추천 자리

LINE 답장 한 번에는 메시지를 5개까지 보낼 수 있다. 현재 클리닉 확인 답장은 메시지 2개를 쓰므로 3자리가 남는다. 약 답장은 약 이름 3개까지와 약사 질문 1개라서, 최대 4개를 쓰고 1자리가 남는다.

| 단계 | 화면 (코드) | 광고·추천 | 이유 |
|---|---|---|---|
| S0 친구 추가·도움말 | 첫 이용 안내와 빠른 답장 3개 (`src/modules/ansim/agent.ts:442` `welcomeMessage`) | **가능.** 빠른 답장에 `おすすめ · 추천`을 하나 더한다 | 사용자가 들어가 보고 싶을 때만 누른다. 빠른 답장은 13개까지 둘 수 있다 |
| S1 사진 종류 선택 후 안내 | 촬영 안내 카드 (`agent.ts:458` `requestPhoto`) | 불가 | 촬영 직전이라 흐름을 끊는다 |
| S2 판별 중 | LINE 로딩 표시 | 불가 | 화면에 내용이 없다 |
| S3a 클리닉 후보·지점 선택 | 후보 카드 (`agent.ts:318` `clinicAnswer`) | 불가 | 확인이 끝나지 않은 상태다 |
| S3b 클리닉 확인 카드 | 첫 번째 메시지 (`agent.ts:275` `clinicMessages`) | **절대 불가** | 서비스의 핵심 결과다 |
| S3c 접수처 질문 | 두 번째 메시지, 질문 2가 "일본어 통역을 이용할 수 있나요?" | 조건부. **통역 광고만** 별도 메시지로 둘 수 있다 | 질문과 맥락이 맞는다. 방금 확인한 클리닉 대신 다른 클리닉을 권하면 유인이 되므로 클리닉 광고는 넣지 않는다 |
| S3d 클리닉 못 찾음 | 실패 안내 | 불가 | 실패 화면에서 다른 클리닉을 보여 주면 유인으로 보이고 신뢰도 떨어진다 |
| S4a 약 확인 카드 | `agent.ts:348` `drugMessage` | 불가 | 의약품 정보 옆에 광고를 두면 약사법 위험이 있다 |
| S4b 약사 질문 | `agent.ts:812` `drugAnswer`의 마지막 메시지 | 조건부. **약국·드럭스토어 같은 장소 광고만** 별도 메시지로 둘 수 있다 | 약을 받은 뒤 약사에게 묻는 단계와 맞는다. 제품 광고는 넣지 않는다 |
| S4c 약 상세 LIFF | `src/app/drug-info/page.tsx` | 보류 | 웹 화면이라 공간은 넉넉하지만, S4a와 같은 의약품 정보 화면이다 |
| S5 리치 메뉴 추천 탭 | `src/modules/ansim/menu.json` (지금은 3칸) | **추천 1순위.** 4번째 칸 `おすすめ · 추천`을 누르면 추천 카드를 답장으로 보낸다 | 사용자가 먼저 요청한다. 확인 흐름과 완전히 떨어져 있다. 등록 클리닉 목록도 여기에만 둔다 |
| S6 푸시·브로드캐스트 | 없음 | 불가 | 메시지 한도를 쓰고, 고객에게 직접 가는 메시지다 |

### 추천안

- **1단계 (시연 MVP).** S5 추천 탭과 S0 빠른 답장 진입점을 만든다. 추천 카드는 업종별 캐러셀이다(등록 클리닉, 보험, 통역, 약국). 확인 흐름의 코드는 건드리지 않는다.
- **2단계 (선택).** S3c 통역 광고와 S4b 약국 광고처럼 맥락에 맞는 광고 한 줄을 넣는다. 확인 답장 뒤에 별도 메시지로 붙여서 확인 카드는 그대로 둔다.

## 4. 데이터 형태 (시연)

시연은 DB 없이 JSON 파일 하나로 시작한다. `data/ansim/clinics.demo.json`과 `ANSIM_CLINIC_CATALOG`를 쓰는 방식과 같다.

```ts
type SponsorCategory = "clinic" | "insurance" | "interpreter" | "pharmacy";
type Placement = "recommend-tab" | "clinic-questions" | "drug-questions";

type Sponsor = {
  id: string;                              // 예: "demo-insurance-a"
  category: SponsorCategory;
  name: { ko: string; ja: string };
  copy: { ko: string; ja: string };        // 한·일 같은 정보량
  url: string;                             // https만
  period: { start: string; end: string };  // 월 고정 요금의 계약 기간
  placements: Placement[];
  // category가 "clinic"일 때만 있고, 없으면 불러올 때 거부한다.
  foreignRegistration?: { url: string; checkedAt: string };
};
```

- 파일 위치는 `data/ansim/sponsors.demo.json`이고, 설정 값 `ANSIM_SPONSORS`가 없으면 광고 기능 전체가 꺼진다.
- 파싱은 경계에서 한 번만 한다. 규칙에 맞지 않는 항목(https가 아닌 URL, 등록 확인 없는 클리닉, 기간 형식 오류)은 버리고 로그를 남긴다.
- `foreignRegistration`은 지금 클리닉 카탈로그가 쓰는 모양과 같아서, 카드에 확인 출처를 똑같이 보여 줄 수 있다.
- 노출은 `placement`와 날짜별 횟수로만 센다. userId는 쓰지 않는다.

## 5. 코드 구조

- 새 모듈 `src/modules/ads/`를 만든다. 순수 함수 `pickSponsors(sponsors, placement, now)`와 카드 생성 함수만 둔다.
- `src/modules/ansim/agent.ts`는 이미 842줄로, 파일당 800줄 기준을 넘는다. 광고 로직은 이 파일에 넣지 않는다. agent에서는 추천 요청을 분기하는 한 곳과 2단계의 메시지를 덧붙이는 한 곳만 호출한다.
- 확인 로직(`clinicMessages`, `drugMessage`)과 광고 모듈은 서로 import하지 않는다. ESLint `no-restricted-imports`로 이 규칙을 강제할 수 있다.

## 6. 개발 단계

각 단계는 하나의 검증으로 끝나고, 그 검증을 통과해야 다음 단계로 넘어간다. 답장을 바꾸는 단계는 verify-bot 실기기 증거(`screen.png`와 통과한 `evidence.ts check`)가 있어야 끝난다.

| 단계 | 내용 | 끝났다는 증거 |
|---|---|---|
| P0 브랜치 정리 | 하네스 브랜치 PR을 main에 머지하고 `feat/sponsored-recommendations`를 `origin/main`에서 딴다 (7절) | `git log origin/main`에 하네스 커밋 2개가 있다 |
| P1 광고주 데이터와 선택 | `sponsors.demo.json`, 파서, `pickSponsors`를 테스트 먼저 작성하는 방식(TDD)으로 만든다 | 단위 테스트 (등록 없는 클리닉 거부, 기간 밖 제외, 라벨 포함), typecheck, lint |
| P2 S5 추천 탭 | 리치 메뉴 4칸, `おすすめ` 입력에 추천 캐러셀 답장, verify-bot `features/recommendations.md` | 실기기 `screen.png`와 `evidence.ts check` 통과 |
| P3 S0 진입점 | 도움말 빠른 답장에 `おすすめ · 추천` 추가, `features/help.md` 갱신 | 실기기 증거 |
| P4 (선택) 맥락 광고 | S3c 통역, S4b 약국 광고를 별도 메시지로 추가. `clinic-catalog.md`, `drug-query.md` 갱신 | 실기기 증거. 확인 카드 문구는 바뀌지 않음 |
| P5 (선택) 리포트 | 관리자 화면 `/admin/ads`에 광고주 목록과 날짜별 노출 수를 읽기 전용으로 보여 준다 | 관리자 화면 확인, 빌드 |
| P6 수익 구조 안내 | "광고비는 확인 결과에 영향을 주지 않습니다" 안내를 한·일로 추천 카드 하단에 둔다 | 실기기 증거 |

## 7. 브랜치 검증 결과 (2026-11-29)

| 항목 | 결과 |
|---|---|
| 현재 브랜치 | `chore/verify-bot-harness`, 원격에 없음 |
| main과의 관계 | `origin/main`(`f95bcfb`)보다 2커밋 앞서고 0커밋 뒤처짐. merge-base가 `origin/main`과 같아서 충돌이 없다 |
| 다른 원격 브랜치 | `cleanup/final-ansim-scope`, `feat/admin-phone-book`, `feat/distributed-line`, `fix/ansim-photo-verification` 모두 main에 들어가 있다 (main보다 앞선 커밋 0개) |
| 진행 중인 git 작업 | 없음. 세션 시작 때 보였던 `runtime.server.ts` 충돌은 이미 해결되어 커밋됐다 |
| typecheck | `tsc --noEmit` 종료 코드 0 |
| 단위 테스트 | 테스트 파일 55개 통과, 1개 건너뜀. 테스트 544개 통과, 1개 건너뜀 |
| lint | `eslint .` 종료 코드 0 |
| 빌드 | `next build --webpack` 종료 코드 0 |
| 운영 코드 영향 | `LINE_EVENT_LOG`가 없거나 운영 환경이면 `lineEvents`는 이전과 같은 `ReplyFallbackGateway`와 `AnsimAgent` 조합으로 돈다 (`src/modules/line-agent/runtime.server.ts`, `config.ts`의 `eventLog: production ? null : ...`) |

**결론.** 하네스 브랜치를 main에 합친 뒤 main에서 광고 브랜치를 따도 개발에 지장이 없다.

**정리할 것.**

- 추적되지 않는 파일 `.claude/skills/verify-bot/features/richmenu-drug-photo.md`는 하네스의 기능 지도이므로 하네스 PR에 함께 넣는다.
- `bash.exe.stackdump` 두 개는 Git Bash가 비정상 종료할 때 남긴 덤프다. 지우거나 `.gitignore`에 넣는다.
- `Route.md`와 `docs/route-architecture.svg`는 어느 PR에 넣을지 정해야 한다. 정하지 않고 브랜치를 바꾸면 추적되지 않는 파일로 따라다닌다.
- 사소한 것. 하네스가 추가한 devDependency `@line/bot-sdk`와 `tsx`는 `^` 범위로 들어갔지만, 다른 패키지는 정확한 버전으로 고정되어 있다.

## 8. 운영으로 전환할 때 확인할 것 (시연 범위 밖)

아래 내용은 확신할 수 없어서 법률 검토가 필요하다.

- 의료법 제27조 제3항(환자 유인·알선 금지)과 외국인환자 유치 등록 예외. 쿠리토모가 유치업자로 등록해야 하는지 확인한다.
- 의료법 제56조(의료광고)와 앱 광고의 사전심의 대상 기준.
- 약사법의 의약품 광고 제한. 장소 광고와 제품 광고의 경계를 확인한다.
- LINE 공식 계정 광고 정책과 일본 경품표시법.
- 실제 운영에서 필요한 기능. 입점 심사, 소재 심사 대기열, 광고 전체 스위치(AI 전화 스위치와 같은 방식), 변경 기록, 정산.

## 9. 열린 질문

1. 시연 MVP에 넣을 자리. S5만 넣을지, S5와 S0을 넣을지, 2단계 맥락 광고(S3c, S4b)까지 넣을지 정해야 한다.
2. 리치 메뉴를 4칸으로 바꾸면 메뉴 이미지를 새로 만들어야 한다. 디자인을 누가 만들지 정해야 한다.
3. 클릭 수도 셀지. 세려면 광고 링크를 우리 서버의 리다이렉트 주소로 바꿔야 한다.
4. 관리자 리포트 화면(P5)을 시연 범위에 넣을지.
5. `Route.md`와 `docs/route-architecture.svg`를 넣을 PR.
