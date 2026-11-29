# rich menu: medicine box photo

The Kuritomo rich menu (`scripts/line/setup-rich-menu.mjs`, buttons from `src/modules/ansim/menu.json`, chat bar `クリトモ · 쿠리토모` from `branding.json`) has three cells: `広告を撮る`, `薬の箱を撮る`, `使い方`. The middle cell sends `薬の箱の写真を確認 · 약 포장 사진 확인`. With `ANSIM_KUSURI_URL` and `ANSIM_KUSURI_OCR=on` the bot answers with a Flex card titled `薬の箱の写真を送る` / `약 포장 사진 보내기` (photo rules in Japanese and Korean, `画像はGeminiで読み取ります。`) and two quick replies, `写真を撮る · 이미지 찍기` and `写真を選ぶ · 이미지 고르기`. This matches the team's Kuritomo channel apart from the bot icon and name.

## Sub-features

- `richmenu-drug-photo` the middle cell → the Flex photo guide plus the two camera quick replies. Proven 2026-11-29 (`artifacts/20261129-033905-richmenu-drug-photo`).
- Without `ANSIM_KUSURI_OCR=on` the photo choice is not offered (`agent.ts` keeps only kinds whose photo reader exists).

## How to get to it (user POV)

- Open the devtest chat with the menu shown, tap the middle cell `薬の箱を撮る`.

## Driving it with mobile-mcp

Preconditions:

- Baseline preconditions in `README.md` hold, and devtest's default rich menu is the Kuritomo one (chat bar reads `クリトモ · 쿠리토모`). After re-registering the menu, leave and reopen the chat so LINE loads it.
- `evidence.ts start richmenu-drug-photo` printed `dir` and `since`.

- **Show the menu.** If the message box shows instead of the menu, tap `키보드 버튼` (`chat_ui_oa_show_bottombar_icon`) to switch back.
- **Tap.** The menu is one ImageView (`oa_richmenu_imageview`, at=0,1679 size=1080x364 on this phone). Three equal cells over 2500 px: middle centre = x 540, y 1861. Tap `540,1861`.
- **See the reply.** After ~5 s the newest user bubble reads `薬の箱の写真を確認 · 약 포장 사진 확인`, and below it a Flex frame (`chat_ui_row_flex_message_frame`) whose first TextView is `薬の箱の写真を送る\n약 포장 사진 보내기`. The quick reply list shows `写真を撮る · 이미지 찍기` and `写真を選ぶ · 이미지 고르기`.
- **Proof.** `mobile_save_screenshot` → `<dir>/screen.png`, then:
  ```bash
  npx tsx .claude/skills/verify-bot/scripts/evidence.ts check --dir "<dir>" --since "<since>" --type message --text '薬の箱の写真を確認 · 약 포장 사진 확인' --expect '^薬の箱の写真を送る'
  ```
  The log `reply` is the Flex `altText`: `薬の箱の写真を送る · 약 포장 사진 보내기`. Pass when exit 0 and altText == the card title's two lines joined with ` · `.

## Gotchas

- `richmenu-tap.ts` takes postback data; these cells are message actions, so compute the cell centre from the ImageView bounds instead.
- The rich menu lives on LINE's server, not in the code: pulling new code does not change it. Re-run `node --env-file=.env --env-file-if-exists=.env.local scripts/line/setup-rich-menu.mjs` to register it.
- The Flex body is not in the log; judge the body from the screenshot.
