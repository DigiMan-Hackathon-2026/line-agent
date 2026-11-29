# sponsored broadcast (demo trigger and daily)

With `ANSIM_SPONSORS` and `ANSIM_AD_TRIGGER` in `.env.local`, sending the exact trigger text broadcasts the sponsored card (the same Flex card as `recommend.md`) to **every friend of the channel**, then replies `広告メッセージを全員に配信しました。` / `광고 메시지를 모든 친구에게 보냈어요.` (on failure `広告を配信できませんでした。`). The same card also goes out once a day at `ANSIM_AD_BROADCAST_AT` (default `12:00` UTC+9, `off` disables), only in the five minutes after that time and only outside production.

## Sub-features

- `ad-trigger` the trigger text gets the broadcast card, then the confirmation reply. Proven 2026-11-29 (`artifacts/20261129-044117-ad-broadcast`, quota 0 → 1 of 500 on devtest, one friend).
- `ad-trigger-failed` LINE refuses or no sponsor is active → the failure reply (unit-tested, not driven).
- `ad-daily` the noon broadcast (unit-tested with fixed clocks, not driven: it needs the server up across 12:00–12:05 UTC+9).

## How to get to it (user POV)

- Open the devtest chat, type the `ANSIM_AD_TRIGGER` value from `.env.local`, tap send.

## Driving it with mobile-mcp

Preconditions:

- Baseline preconditions in `README.md` hold.
- **A human approved this broadcast in this session.** It reaches every friend and counts one message per friend. Read the quota first (LINE Bot MCP `get_message_quota`) and say how many it will use.
- `evidence.ts start ad-broadcast` printed `dir` and `since`.

- **Open the box.** If the menu shows, tap `키보드 버튼` (`chat_ui_oa_bottombar_keyboard_button`), then tap `EditText` `label="메시지 입력"` (`chat_ui_message_edit`).
- **Type.** `mobile_type_keys` the trigger value, `submit: false`. Confirm the EditText `text` equals it exactly.
- **Send.** Tap `전송` (`chat_ui_send_button_image`), wait ~5 s, press BACK to drop the keyboard, list.
- **See the reply.** Below the user bubble come two bot rows: first the broadcast Flex card (eyebrow `広告 · 광고 · デモ · 시연`, link TextViews `デモ美容クリニック` … `デモ薬局 明洞`), then the confirmation text bubble (`chat_ui_message_text` in a row with `label="devtest님의 프로필"`). The confirmation is this run's reply.
- **Proof.** `mobile_save_screenshot` → `<dir>/screen.png` while the card's bottom and the confirmation show; then swipe down ~900 px from `540,600` and save `<dir>/screen-top.png` with the user bubble and the card top. Then:
  ```bash
  npx tsx .claude/skills/verify-bot/scripts/evidence.ts check --dir "<dir>" --since "<since>" --type message --text '<trigger>' --expect '^広告メッセージを全員に配信しました。'
  ```
  Pass when exit 0, `reply` equals the confirmation bubble exactly, and the broadcast card shows between the user bubble and the confirmation. Re-read the quota: it rises by the friend count.

## Gotchas

- The webhook log records the reply only. The broadcast itself is proven by the card on screen and the quota rise, not by `log-entry.json`.
- The signed fake webhook (Drive ②) with the trigger text would broadcast for real (only its reply fails). Do not send the trigger through `simulate-webhook.ts`.
- `get_follower_ids` answers 403 on this channel, so the friend count is known only from the quota rise.
- The daily timer runs inside the server process. A server left running across noon broadcasts once that day; retry keys from the date stop a restart from sending twice.
- No fast path: every run needs fresh human approval.
