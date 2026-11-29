# verify-bot generation profile

This skill was generated for **one environment**. It is not portable. If Doctor reports `REGEN` (exit 20), the environment no longer matches this file: regenerate the skill with `create-line-verification-skill` instead of editing it.

Generated: 2026-11-29 (by `create-line-verification-skill`)

## Machine-read fields

The scripts read this block: `match` is compared with the current environment by Doctor, `bot` tells the scripts how to run and observe the bot.

```json
{
  "match": {
    "platform": "win32",
    "deviceId": "R3KYB00KQJP",
    "deviceModel": "SM-S931N",
    "lineVersion": "26.19.0",
    "botName": "devtest"
  },
  "bot": {
    "serverEntry": "scripts/line/verify-server.ts",
    "port": 3100,
    "healthPath": "/healthz",
    "webhookPath": "/api/v1/integrations/line/webhook",
    "logPath": "logs/webhook.jsonl",
    "tokenEnv": "LINE_CHANNEL_ACCESS_TOKEN",
    "richMenuPostbacks": []
  }
}
```

## Recorded environment

| Item | Value |
|---|---|
| OS | Windows 10 Home (10.0.19045) |
| Shell | Git Bash 5.2.15 (MINGW64). Args starting with `/` get path-converted; scripts call Windows tools from Node to avoid it |
| Node | v24.19.0 |
| adb | 1.0.41 (~\AppData\Local\Microsoft\WinGet\Packages\Google.PlatformTools_Microsoft.Winget.Source_8wekyb3d8bbwe\platform-tools\adb.exe) |
| cloudflared | 2026.11.2 (C:\Program Files (x86)\cloudflared\cloudflared.exe) (quick tunnel, URL changes every launch) |
| DNS | Windows caches NXDOMAIN for a just-created tunnel host, so `fetch` to the tunnel fails for minutes. Scripts resolve the tunnel host via 1.1.1.1 (`httpsStatusViaPublicDns`) |
| UI dump | `adb shell uiautomator dump` is killed while mobile-mcp is connected. Read the screen only through `mobile_list_elements_on_screen` |
| Process control | `netstat -ano`, `wmic ... ParentProcessId`, `taskkill /PID <pid> /T /F` |
| Device | Galaxy S25 (SM-S931N), Android 16, real device over USB, screen 1080×2340 |
| LINE app | `jp.naver.line.android` 26.19.0 |
| Bot | `line-agent`, `scripts/line/verify-server.ts` via tsx, port 3100, webhook path `/api/v1/integrations/line/webhook`, log `logs/webhook.jsonl` |
| Channel | bot display name `devtest` (from `/v2/bot/info` `displayName`), running this repo's Ansim agent (`AnsimAgent`, src/modules/ansim/agent.ts) through the webhook route. Chat feature on ("담당자가 응답합니다." in the chat header); webhook replies still work. The chat was pinned on this phone; do not rely on it |
| Other bot on the test account | the test account also has the official account `ココソウル`, a deployed Ansim build with the same rich menu and a similar help text. It is not this server. Never verify in it; always open the chat whose header is `devtest` |
| Chat start state | LINE reopened the last chat (`ココソウル`) on launch in the exploration run: go back to the chat list and open `devtest` by name. The devtest chat opened in rich menu mode with `ansim-main` (`メニュー · 메뉴`) expanded |
| Rich menu | default menu `ansim-main` (set by `scripts/line/setup-rich-menu.mjs`): two message-action areas that send the text `使い方` and `写真を送る`. verify-bot has no message-action menu kind, so features type the same text instead of tapping |
| Text input | Japanese typed through `mobile_type_keys` arrived exactly (`薬 使い方` shown in the box, 2026-11-29). Korean input is unverified |
| Team services | `.env` has only the LINE keys, so the Ansim lookups (`ANSIM_KUSURI_URL`, `ANSIM_KURINIKKU_URL`, `ANSIM_CLINIC_CATALOG`, ...) are off: drug queries answer "unavailable" and clinic queries answer "not found". Adding them changes those replies; update the feature files |
| Server | Next.js 16 dev server started by `scripts/line/verify-server.ts` (custom server) on port 3100, separate from `pnpm dev` on 3000. It compiles the webhook route before `/healthz` turns 200 (about 7 s here). `LINE_EVENT_LOG` defaults to `logs/webhook.jsonl` and is ignored when `APP_ENV=production` |

## Fixed tap points on this phone (fast path)

Valid only for the device and LINE version above, and only once the bot chat is open (the chat row is always found by name, never by coordinates). Measured during generation.

| Target | Tap |
|---|---|
| Keyboard toggle in the Menu bar (`chat_ui_oa_bottombar_keyboard_button` / `chat_ui_oa_show_bottombar_icon`) | `76,2119` |
| Message box while the keyboard is open | `529,1237` |
| Send (`전송`) while the keyboard is open | `1002,1237` |
