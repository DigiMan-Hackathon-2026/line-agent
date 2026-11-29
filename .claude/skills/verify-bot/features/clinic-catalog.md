# clinic lookup, catalog hit

A clinic query naming a catalog clinic with its exact address gets the official clinic card. With `ANSIM_CLINIC_CATALOG=data/ansim/clinics.demo.json` (set in `.env.local`), `クリニック 데이뷰의원 서울 강남구 강남대로 494` matches the one demo clinic by name and address, and the bot replies with two messages: `クリニック情報の確認結果 · 클리닉 정보 확인 결과` (name, address, the HIRA link with its check date, the foreign-patient registration line, the public-data date note and the see-a-doctor notice), then `受付に見せる質問 · 접수처에 보여줄 질문` (four bilingual questions) with a camera-roll quick reply.

## Sub-features

- `clinic-card` the first message starts `クリニック情報の確認結果 · 클리닉 정보 확인 결과` and names `데이뷰의원` and `서울 강남구 강남대로 494`.
- `clinic-questions` the second message starts `受付に見せる質問 · 접수처에 보여줄 질문`.
- `clinic-needs-address` the name without the address gets the branch question instead (not driven here).

## How to get to it (user POV)

- Open the devtest chat, type `クリニック 데이뷰의원 서울 강남구 강남대로 494` in the message box, tap send.

## Driving it with mobile-mcp

Preconditions:

- Baseline preconditions in `README.md` hold.
- `.env.local` has `ANSIM_CLINIC_CATALOG=data/ansim/clinics.demo.json` before Launch (the server reads it at start).
- `evidence.ts start clinic-catalog` printed `dir` and `since`.

- **Open the box.** If the chat shows the `Menu` bar (rich menu mode), tap the keyboard toggle `id=jp.naver.line.android:id/chat_ui_oa_bottombar_keyboard_button` (skip if the message box is already showing). Then tap `EditText` `label="메시지 입력"` (`id=...:id/chat_ui_message_edit`).
- **Type.** `mobile_type_keys` text `クリニック 데이뷰의원 서울 강남구 강남대로 494`, `submit: false`. Confirm the box shows exactly that text before sending (it contains Korean).
- **Send.** Tap the `전송` button (`id=...:id/chat_ui_send_button_image`).
- **See the reply.** Within ~5 s read the **two** bot bubbles directly below the newest user bubble, whatever they say. The first is expected to match `^クリニック情報の確認結果`.
- **Proof.** `mobile_save_screenshot` → `<dir>/screen.png`, then:
  ```bash
  npx tsx .claude/skills/verify-bot/scripts/evidence.ts check --dir "<dir>" --since "<since>" --type message --text 'クリニック 데이뷰의원 서울 강남구 강남대로 494' --expect '^クリニック情報の確認結果 · 클리닉 정보 확인 결과'
  ```
  Pass when exit 0 and the printed `reply` equals the two bubble texts joined by one blank line (`first + "\n\n" + second`), character for character.

## Gotchas

- The log `reply` joins every message of one reply with a blank line, so a two-message reply never equals a single bubble. Compare against both bubbles joined.
- The two bubbles are tall: after sending, the first bubble's top can scroll above the header. Read both texts from the listing; if a bubble is missing from the listing, swipe down a little and list again.
- The catalog is read once per server start. Changing `.env.local` needs Cleanup then Launch.
- The demo catalog has one clinic. Any other clinic still gets `clinic-query`'s not-found reply until `ANSIM_KURINIKKU_URL` or a bigger catalog is set.
- LINE adds a web page preview card (`chat_ui_web_page_preview_container`, title `건강보험심사평가원`) under the first bubble for the HIRA link. It is LINE's, not bot text: leave it out of the comparison.
- To get both bubbles on screen for the screenshot: close the keyboard (`BACK`), then swipe down about 700 px from the middle of the chat (verified 2026-11-29).
- No fast path yet: drive it ref-based.
