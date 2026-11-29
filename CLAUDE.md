@AGENTS.md

## LINE bot verification (verify-bot)

- A change to what the bot sends, its rich menu, or webhook handling is done only after `.claude/skills/verify-bot/` proves it on the phone: `artifacts/<run>/screen.png` plus a passing `evidence.ts check`, with the screen text equal to the log `reply`. If the phone step cannot run, report `실기기 검증 미실행` and why.
- Add or update a `.claude/skills/verify-bot/features/` file for each new or changed reply (follow `maintain-verification-skill` in the line-stack plugin). Never hand-edit verify-bot's `SKILL.md`, `profile.md` or `scripts/`.
- Doctor exit 20 (`REGEN`) means the environment changed: regenerate with `/line-stack:create-line-verification-skill`.
- Never print `.env` values or full LINE userIds. `logs/`, `artifacts/` and `.verify-bot/` stay gitignored.
- The device server is `npx tsx scripts/line/verify-server.ts` (port 3100, writes `logs/webhook.jsonl`). Only one agent drives the phone and the devtest webhook at a time.
