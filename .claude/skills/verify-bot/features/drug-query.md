# medicine lookup

Text starting with `薬` or `약` and a space is a medicine query. The bot extracts Korean product names with a dosage form (e.g. `타이레놀정 500mg`). With `ANSIM_KUSURI_URL` unset it replies `公式情報を読み込めませんでした。` (Japanese, then Korean) with a camera-roll quick reply. With the service on, a confirmed product gets `医薬品の公式情報 · 의약품 공식 정보` plus a pharmacist question message.

## Sub-features

- `drug-found` with Kusuri running (`ANSIM_KUSURI_URL=http://127.0.0.1:8100` in `.env.local`, kusuri `uvicorn app.main:app --port 8100`) the reply is two bubbles: the official card starting `医薬品の公式情報 · 의약품 공식 정보` and ending with the MFDS `nedrug.mfds.go.kr` link, then `薬剤師に見せる質問 · 약사에게 보여줄 질문`. Proven 2026-11-29 (`artifacts/20261129-025026-drug-query`).
- `drug-found-long` when the Japanese plus Korean leaflet excerpts exceed 2,800 characters (`src/modules/ansim/agent.ts`), the card keeps name, ingredients and MFDS link but replaces the excerpts with `効能・注意事項は公式の添付文書でご確認ください。`. Example: `薬 부루펜정 200mg` (ja 3,307 + ko 3,683 chars). Proven 2026-11-29 (`artifacts/20261129-025755-drug-query`).
- `drug-found-flex` with `ANSIM_CARD_STYLE=flex` (the Kuritomo channel's style) the card is a Flex bubble: eyebrow `医薬品の公式情報 · 의약품 공식 정보`, the product name as title, `何の薬？ · 어떤 약인가요?` excerpts, and a `承認情報 · 식약처 자료` button, then the pharmacist question as text. The log `reply` holds the Flex `altText` (`<eyebrow> · <title>`), not the card body: pass when altText == the card's eyebrow + ` · ` + title on screen, and the question bubble == the rest of `reply` after the first `\n\n`. Proven 2026-11-29 (`artifacts/20261129-032205-drug-query-flex`, evidence feature id `drug-query-flex`).
- `drug-unavailable` without the drug service the reply starts `公式情報を読み込めませんでした。`.
- `drug-no-name` a query without a Korean product name gets the retry text instead.

## How to get to it (user POV)

- Open the devtest chat, type `薬 타이레놀정 500mg` in the message box, tap send.

## Driving it with mobile-mcp

Preconditions:

- Baseline preconditions in `README.md` hold.
- `evidence.ts start drug-query` printed `dir` and `since`.

- **Open the box.** If the chat shows the `Menu` bar (rich menu mode), tap the keyboard toggle `id=jp.naver.line.android:id/chat_ui_oa_bottombar_keyboard_button` to switch to the message box (skip if the message box is already showing). Then tap `EditText` `label="메시지 입력"` (`id=...:id/chat_ui_message_edit`).
- **Type.** `mobile_type_keys` text `薬 타이레놀정 500mg`, `submit: false`. The box shows `text="薬 타이레놀정 500mg"` and the send button `id=...:id/chat_ui_send_button_image` changes to `label="전송"`.
- **Send.** Tap the `전송` button. A user bubble `薬 타이레놀정 500mg` appears at the bottom.
- **See the reply.** Within ~5 s read the bot bubble directly below the newest user bubble `薬 타이레놀정 500mg`, whatever it says. Expected to match `^公式情報を読み込めませんでした。`. No bot bubble below it yet → keep polling.
- **Fast path** (after one ref-based pass this session; coordinates from `profile.md`). Start condition: the latest listing shows the `Menu` bar (`chat_ui_oa_bottombar_keyboard_button` listed) and no soft keyboard. If the chat is in message-box or keyboard mode, its first tap would hit the wrong control: use the ref-based steps instead. One `mobile_batch_commands` with tap `76,2119` → tap `529,1237` → `mobile_type_keys` `薬 타이레놀정 500mg` → tap `1002,1237` → `delay` (`milliseconds: 3000`) → `mobile_save_screenshot` `<dir>/screen.png`, `listElementsAtEnd: true`. In that listing confirm the header is `devtest`, the newest user bubble is `薬 타이레놀정 500mg`, then read the bot bubble directly below it.
- **Proof.** `mobile_save_screenshot` → `<dir>/screen.png`, then:
  ```bash
  npx tsx .claude/skills/verify-bot/scripts/evidence.ts check --dir "<dir>" --since "<since>" --type message --text '薬 타이레놀정 500mg' --expect '^公式情報を読み込めませんでした。'
  ```
  Pass when exit 0 and the printed `reply` equals the bubble text exactly.

## Gotchas

- Sending by tapping `전송` is the verified path. `submit: true` (Enter key) has not been tried.
- Older exchanges (even the same `薬 타이레놀정 500mg` and the same reply) stay on screen. This run's user bubble is the newest (lowest) one, and its reply is the bot bubble right under it; the log check proves the message arrived in this run (`receivedAt` after `since`). Never pick a bubble because it has the expected text: a broken reply would make you land on an older correct one.
- LINE renders dates and numbers in bubbles as blue links. The element `text` is unaffected.
- The send text contains Korean. It arrived exactly in the 2026-11-29 run; still check the user bubble reads `薬 타이레놀정 500mg` before judging the reply.
- Queries call LINE's loading animation (`showLoading`, 30 s). Three dots (`chat_ui_dot_animation_view`) in a row with the bot thumbnail can stay below the reply for a while. It is not a bot bubble: read the text bubble under the user bubble.
- With Kusuri on, use `--expect '^医薬品の公式情報'`. The log `reply` joins both bubbles with a blank line (`\n\n`): pass when card bubble + `\n\n` + pharmacist bubble == `reply`.
- The card bubble is taller than the screen (about 80 lines). After the reply, press BACK to drop the keyboard, then swipe down (from y≈350, 1600 px, about 5 times) until this run's user bubble and the card's first lines show together; save `screen.png` there. Each listing of the card is very long: prefer one screenshot to find the position, then list once.
- `adb shell uiautomator dump` is killed while mobile-mcp is connected (see `profile.md`), so compare text from `mobile_list_elements_on_screen` only.
