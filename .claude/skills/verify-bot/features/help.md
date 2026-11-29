# usage help

When the user sends text that is not a `薬`/`クリニック` query and not a photo-choice quick reply, the bot replies with one bilingual (Japanese, then Korean) message asking for a clinic ad or medicine box photo, with a camera-roll quick reply (`写真を送る · 사진 보내기`). The rich menu's `使い方` and `写真を送る` buttons send text that lands here.

## Sub-features

- `help-reply` replies with the photo guide starting `クリニックの広告や薬の箱の写真を送ってください。`.
- `help-quick-reply` the reply carries one camera-roll quick reply while photo vision services are off.

## How to get to it (user POV)

- Open the devtest chat, type `使い方` in the message box, tap send.

## Driving it with mobile-mcp

Preconditions:

- Baseline preconditions in `README.md` hold.
- `evidence.ts start help` printed `dir` and `since`.

- **Open the box.** If the chat shows the `Menu` bar (rich menu mode), tap the keyboard toggle `id=jp.naver.line.android:id/chat_ui_oa_bottombar_keyboard_button` to switch to the message box (skip if the message box is already showing). Then tap `EditText` `label="메시지 입력"` (`id=...:id/chat_ui_message_edit`).
- **Type.** `mobile_type_keys` text `使い方`, `submit: false`. The box shows `text="使い方"` and the send button `id=...:id/chat_ui_send_button_image` changes to `label="전송"`.
- **Send.** Tap the `전송` button. A user bubble `使い方` appears at the bottom.
- **See the reply.** Within ~5 s read the bot bubble directly below the newest user bubble `使い方`, whatever it says. Expected to match `^クリニックの広告や薬の箱の写真を送ってください。`. No bot bubble below it yet → keep polling.
- **Fast path** (after one ref-based pass this session; coordinates from `profile.md`). Start condition: the latest listing shows the `Menu` bar (`chat_ui_oa_bottombar_keyboard_button` listed) and no soft keyboard. If the chat is in message-box or keyboard mode, its first tap would hit the wrong control: use the ref-based steps instead. One `mobile_batch_commands` with tap `76,2119` → tap `529,1237` → `mobile_type_keys` `使い方` → tap `1002,1237` → `delay` (`milliseconds: 3000`) → `mobile_save_screenshot` `<dir>/screen.png`, `listElementsAtEnd: true`. In that listing confirm the header is `devtest`, the newest user bubble is `使い方`, then read the bot bubble directly below it.
- **Proof.** `mobile_save_screenshot` → `<dir>/screen.png`, then:
  ```bash
  npx tsx .claude/skills/verify-bot/scripts/evidence.ts check --dir "<dir>" --since "<since>" --type message --text '使い方' --expect '^クリニックの広告や薬の箱の写真を送ってください。'
  ```
  Pass when exit 0 and the printed `reply` equals the bubble text exactly.

## Gotchas

- With `ANSIM_CARD_STYLE=flex` (this devtest `.env.local`; seen 2026-11-29 in `artifacts/20261129-043109-help-recommend` with the wording before Doc2-11, not re-proven since) the reply is a Flex card, not the text above: eyebrow `クリトモ · 쿠리토모`, title `はじめまして。私はクリトモです。` / `반가워요. 저는 쿠리토모라고 해요.`, buttons `クリニック画像 · 병원 이미지`, `医薬品画像 · 약 이미지` (and `おすすめ · 추천` with `ANSIM_SPONSORS`, see `recommend.md`). Its log `reply` is `クリトモ · 쿠리토모 · はじめまして。私はクリトモです。 · 반가워요. 저는 쿠리토모라고 해요.`.

- Sending by tapping `전송` is the verified path. `submit: true` (Enter key) has not been tried.
- Older exchanges (even the same `使い方` and the same reply) stay on screen. This run's user bubble is the newest (lowest) one, and its reply is the bot bubble right under it; the log check proves the message arrived in this run (`receivedAt` after `since`). Never pick a bubble because it has the expected text: a broken reply would make you land on an older correct one.
- LINE renders dates and numbers in bubbles as blue links. The element `text` is unaffected.
- `ココソウル` shows a longer help text from a deployed build; only the devtest chat is this server.
