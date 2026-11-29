# clinic lookup

Text starting with `クリニック` or `클리닉` and a space is a clinic query. The bot matches it against the local catalog (`ANSIM_CLINIC_CATALOG`) and then the clinic services. With all of them unset it replies `残念ながら、公的リストで見つかりませんでした。` (Japanese, then Korean) followed by the retry text, with a camera-roll quick reply. A single confirmed branch gets `クリニック情報の確認結果 · 클리닉 정보 확인 결과` plus a reception question message.

## Sub-features

- `clinic-not-found` without catalog or services the reply starts `残念ながら、公的リストで見つかりませんでした。`.
- `clinic-branch-unknown` several candidates without a matching address get the branch question instead.

## How to get to it (user POV)

- Open the devtest chat, type `クリニック 東京美容外科 ソウル` in the message box, tap send.

## Driving it with mobile-mcp

Preconditions:

- Baseline preconditions in `README.md` hold.
- `evidence.ts start clinic-query` printed `dir` and `since`.

- **Open the box.** If the chat shows the `Menu` bar (rich menu mode), tap the keyboard toggle `id=jp.naver.line.android:id/chat_ui_oa_bottombar_keyboard_button` to switch to the message box (skip if the message box is already showing). Then tap `EditText` `label="메시지 입력"` (`id=...:id/chat_ui_message_edit`).
- **Type.** `mobile_type_keys` text `クリニック 東京美容外科 ソウル`, `submit: false`. The box shows `text="クリニック 東京美容外科 ソウル"` and the send button `id=...:id/chat_ui_send_button_image` changes to `label="전송"`.
- **Send.** Tap the `전송` button. A user bubble `クリニック 東京美容外科 ソウル` appears at the bottom.
- **See the reply.** Within ~5 s read the bot bubble directly below the newest user bubble `クリニック 東京美容外科 ソウル`, whatever it says. Expected to match `^残念ながら、公的リストで見つかりませんでした。`. No bot bubble below it yet → keep polling.
- **Fast path** (after one ref-based pass this session; coordinates from `profile.md`). Start condition: the latest listing shows the `Menu` bar (`chat_ui_oa_bottombar_keyboard_button` listed) and no soft keyboard. If the chat is in message-box or keyboard mode, its first tap would hit the wrong control: use the ref-based steps instead. One `mobile_batch_commands` with tap `76,2119` → tap `529,1237` → `mobile_type_keys` `クリニック 東京美容外科 ソウル` → tap `1002,1237` → `delay` (`milliseconds: 3000`) → `mobile_save_screenshot` `<dir>/screen.png`, `listElementsAtEnd: true`. In that listing confirm the header is `devtest`, the newest user bubble is `クリニック 東京美容外科 ソウル`, then read the bot bubble directly below it.
- **Proof.** `mobile_save_screenshot` → `<dir>/screen.png`, then:
  ```bash
  npx tsx .claude/skills/verify-bot/scripts/evidence.ts check --dir "<dir>" --since "<since>" --type message --text 'クリニック 東京美容外科 ソウル' --expect '^残念ながら、公的リストで見つかりませんでした。'
  ```
  Pass when exit 0 and the printed `reply` equals the bubble text exactly.

## Gotchas

- With `ANSIM_CARD_STYLE=flex` the not-found reply is a Flex card titled `残念ながら、公的リストで見つかりませんでした。` / `아쉽지만, 공식 목록에서 병원 정보를 찾지 못했어요.` with a `広告を撮り直す · 광고 다시 찍기` button; the log `reply` is `残念ながら、公的リストで見つかりませんでした。 · 아쉽지만, 공식 목록에서 병원 정보를 찾지 못했어요.` and the same `--expect` passes. Proven 2026-11-29 (`artifacts/20261129-043325-clinic-query`) with the wording before Doc2-11; not re-proven since.

- Sending by tapping `전송` is the verified path. `submit: true` (Enter key) has not been tried.
- Older exchanges (even the same `クリニック 東京美容外科 ソウル` and the same reply) stay on screen. This run's user bubble is the newest (lowest) one, and its reply is the bot bubble right under it; the log check proves the message arrived in this run (`receivedAt` after `since`). Never pick a bubble because it has the expected text: a broken reply would make you land on an older correct one.
- LINE renders dates and numbers in bubbles as blue links. The element `text` is unaffected.
- With the demo catalog in `.env.local` this reply stays the same (`東京美容外科` is not in it). It changes once `ANSIM_KURINIKKU_URL`, `ANSIM_MATCHING_URL` or a bigger catalog is set; update the expect then.
