# help recommendations (sponsored)

With `ANSIM_SPONSORS=data/ansim/sponsors.demo.json` in `.env.local`, the help card (rich menu right cell `使い方`, or typing `使い方`) gets a third button `おすすめ · 추천` under the two photo choices. It is a message action, so tapping it posts the user bubble `おすすめ · 추천`, and the bot answers with one Flex card: eyebrow `広告 · 광고 · デモ · 시연`, title `おすすめ` / `추천`, one row per active sponsor (fictional demo clinic, travel insurance, medical interpreter, pharmacy), the disclosure `広告です。広告費は確認結果に影響しません。`, and one link button per sponsor. Without `ANSIM_SPONSORS` the button is absent and `おすすめ · 추천` falls through to the help card.

## Sub-features

- `help-recommend-button` the help card lists `おすすめ · 추천` below `クリニック画像 · 병원 이미지` and `医薬品画像 · 약 이미지`. Proven 2026-11-29 (`artifacts/20261129-043109-help-recommend`) with the wording before Doc2-11; not re-proven since.
- `recommend-card` tapping it gets the sponsored card. Proven 2026-11-29 (`artifacts/20261129-043236-recommend`).
- `recommend-empty` no sponsor contract covers today (UTC+9) → text `今おすすめできる広告はありません。` (unit-tested, not driven).

## How to get to it (user POV)

- Open the devtest chat with the menu shown, tap the right cell `使い方`, then tap `おすすめ · 추천` on the help card.

## Driving it with mobile-mcp

Preconditions:

- Baseline preconditions in `README.md` hold.
- `.env.local` has `ANSIM_SPONSORS=data/ansim/sponsors.demo.json` and `ANSIM_CARD_STYLE=flex` before Launch.

Step 1, the help card (`evidence.ts start help-recommend`):

- **Show the menu.** If the message box shows instead of the menu, tap `키보드 버튼` (`chat_ui_oa_show_bottombar_icon`).
- **Tap `使い方`.** The menu is one ImageView (`oa_richmenu_imageview`, at=0,1679 size=1080x364). Three equal cells: right centre = `900,1861`. Wait ~3 s and list.
- **See the reply.** A Flex row with eyebrow `クリトモ · 쿠리토모`, title `はじめまして。私はクリトモです。\n반가워요. 저는 쿠리토모라고 해요.`, and TextViews `クリニック画像 · 병원 이미지`, `医薬品画像 · 약 이미지`, `おすすめ · 추천` (no resource id; find by text).
- **Fit the screen.** Collapse the menu by tapping the bar `chat_ui_oa_bottombar_promotion_menu_button` (`クリトモ · 쿠리토모`), and swipe down ~300 px from `540,600` until the user bubble `使い方` and the `おすすめ · 추천` button show together. `mobile_save_screenshot` → `<dir>/screen.png`.
- **Proof.**
  ```bash
  npx tsx .claude/skills/verify-bot/scripts/evidence.ts check --dir "<dir>" --since "<since>" --type message --text '使い方' --expect '^クリトモ · 쿠리토모 · はじめまして。私はクリトモです。 · 반가워요. 저는 쿠리토모라고 해요.$'
  ```
  The log `reply` is the Flex `altText`: pass when it equals the card's eyebrow + ` · ` + title (the title's line break shown as ` · `).

Step 2, the recommendation (`evidence.ts start recommend`):

- **Tap.** Tap the TextView `おすすめ · 추천` by ref. A user bubble `おすすめ · 추천` appears.
- **See the reply.** The Flex row directly below it: eyebrow `広告 · 광고 · デモ · 시연`, title `おすすめ\n추천`, rows starting `クリニック · 클리닉 · デモ美容クリニック · 데모 피부과의원` with `登録確認：デモデータ\n등록 확인: 시연 데이터`, and link TextViews `デモ美容クリニック`, `デモ旅行保険`, `デモ医療通訳`, `デモ薬局 明洞`.
- **Fit the screen.** Swipe down ~250 px from `540,600` so the user bubble and the card top show together, then `mobile_save_screenshot` → `<dir>/screen.png`.
- **Proof.**
  ```bash
  npx tsx .claude/skills/verify-bot/scripts/evidence.ts check --dir "<dir>" --since "<since>" --type message --text 'おすすめ · 추천' --expect '^広告 · 광고 · デモ · 시연 · おすすめ · 추천$'
  ```
  Pass when exit 0 and `reply` equals the eyebrow + ` · ` + title on screen.

## Gotchas

- Flex buttons list as plain TextViews with only `text` (no resource id or label). Tap them by ref.
- With the menu open, the help card's bottom button sits under the menu. Collapse the menu first; tapping the bar again reopens it.
- The sponsor file is read on every request, so editing it needs no restart; `ANSIM_SPONSORS` itself is read at server start (Cleanup then Launch).
- No fast path yet: drive it ref-based.
