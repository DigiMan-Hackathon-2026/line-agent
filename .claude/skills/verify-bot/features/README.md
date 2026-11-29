# line-korea-agent verification map

Maintained source for verifying what a LINE user sees from line-korea-agent. Read this index, then use the feature file as the recipe. The harness is mobile-mcp on device `R3KYB00KQJP` plus the scripts in `../scripts/`.

## Baseline preconditions

- `launch.ts` printed `READY` in this run, and `doctor.ts` exits 0.
- The phone is unlocked and shows (or can open) the `devtest` chat.
- Never drive an instance this run did not launch.

## Driving conventions

- Find elements with `mobile_list_elements_on_screen` by resource id and text. Tap by ref (`@eN`) when listed. After one ref-based pass in a session, the feature's fast path (fixed coordinates from `../profile.md`, one listing at the end) is allowed.
- The rich menu is a single ImageView. Tap it by coordinates from `richmenu-tap.ts`.
- Japanese and Korean text typed with `mobile_type_keys` arrived exactly on this phone (2026-11-29: `使い方`, `薬 타이레놀정 500mg`, `クリニック 데이뷰의원 서울 강남구 강남대로 494`). Still confirm the box text before sending.
- Identify this run's reply by its place: the bot bubble directly below this run's user bubble (the newest one). Only an action that shows no user bubble (a postback without displayText) is identified by the ISO time in its reply being later than `since`. Older replies stay in the chat.
- Every recipe follows the Drive ④ skeleton in `../SKILL.md`.

## Proof and skip reporting

- Proof = `screen.png` + `log-entry.json` in the run's evidence dir, and screen text == log `reply`.
- Report the feature id and the dir with every result.
- If the device step was not run, say `실기기 검증 미실행` with the Doctor row that blocked it. Never report the fake-webhook step as device verification.

## Feature entry contract

Each feature file has an H1, one paragraph of user-visible behavior, then exactly: `Sub-features`, `How to get to it (user POV)`, `Driving it with mobile-mcp`, `Gotchas`.

## Features

- [usage help](./help.md): any text that is not a query (e.g. `使い方`, also the Kuritomo rich menu's right cell; recipe not yet re-driven on the new code) gets the bilingual photo guide.
- [medicine lookup](./drug-query.md): `薬 <Korean product name and strength>` looks the medicine up; with Kusuri on it sends the official card and a pharmacist question, with it off it answers that official data could not be loaded.
- [clinic lookup](./clinic-query.md): `クリニック <name and address>` checks the clinic against official data; with no catalog or service it answers that no matching record was found.
- [rich menu: medicine box photo](./richmenu-drug-photo.md): the Kuritomo menu's middle cell `薬の箱を撮る` gets the Flex photo guide and the camera / photo-picker quick replies.
- [help recommendations](./recommend.md): with `ANSIM_SPONSORS` set, the help card gets `おすすめ · 추천`, which answers with a sponsored Flex card labelled `広告 · 광고 · デモ · 시연`.
- [sponsored broadcast](./ad-broadcast.md): the `ANSIM_AD_TRIGGER` text broadcasts the sponsored card to every friend and confirms in the reply; a daily noon broadcast runs from the same server. Needs human approval per run.
- [clinic lookup, catalog hit](./clinic-catalog.md): with the demo catalog in `.env.local`, `クリニック 데이뷰의원 서울 강남구 강남대로 494` gets the official clinic card and reception questions.
