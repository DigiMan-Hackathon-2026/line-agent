// Creates the LINE rich menu (the fixed menu under the chat) and makes it the
// default for everyone who adds the account.
//
//   node --env-file-if-exists=.env.local scripts/line/setup-rich-menu.mjs            # create + set default
//   node scripts/line/setup-rich-menu.mjs --dry-run <out.png>                        # only render the image
//
// Needs LINE_CHANNEL_ACCESS_TOKEN (never paste it in chat). The buttons send
// plain text the agent already understands, so no extra server code is needed.
import { readFileSync, writeFileSync } from "node:fs";
import { chromium } from "@playwright/test";

const WIDTH = 2500;
const ROW_HEIGHT = 600;
const HEIGHT = ROW_HEIGHT * 2;
const edges = [0, 833, 1667, WIDTH];
const columns = edges.length - 1;
const gridColumns = edges.slice(1).map((edge, index) => `${edge - edges[index]}px`).join(" ");
const branding = JSON.parse(readFileSync(new URL("../../src/modules/ansim/branding.json", import.meta.url), "utf8"));
const brandLabel = `${branding.ja} · ${branding.ko}`;
const chatBarText = brandLabel.length <= 14 ? brandLabel : "メニュー · 메뉴";
// Photo menu entries send a message and the agent returns the LINE photo picker.
const buttons = Object.values(JSON.parse(readFileSync(new URL("../../src/modules/ansim/menu.json", import.meta.url), "utf8")));
let slot = 0;
const tiles = buttons.map((button) => {
  const span = button.span ?? 1;
  const column = slot % columns;
  const row = Math.floor(slot / columns);
  if (column + span > columns) throw new Error("A menu tile must fit in a single row");
  slot += span;
  return { button, span, column, row, bounds: {
    x: edges[column], y: row * ROW_HEIGHT, width: edges[column + span] - edges[column], height: ROW_HEIGHT,
  } };
});
if (slot !== columns * 2) throw new Error("The menu tiles must fill both rows");

async function renderImage() {
  const browser = await chromium.launch({ executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH || undefined });
  try {
    const page = await browser.newPage({ viewport: { width: WIDTH, height: HEIGHT } });
    const cells = tiles.map(({ button, column, span, row }) => `<div class="cell ${button.icon}" style="grid-column:${column + 1} / span ${span};grid-row:${row + 1}">
      <div class="icon" aria-hidden="true">${button.icon === "help" ? "?" : button.icon === "phone" ? "☎" : ""}</div>
      <div lang="ja" class="ja">${button.ja}</div>
      <div lang="ko" class="ko">${button.ko}</div>
    </div>`).join("");
    await page.setContent(`<html><head><meta charset="utf-8"><style>
      *{box-sizing:border-box}
      body{margin:0;color:#193b30;font-family:'Noto Sans CJK JP','Yu Gothic','Meiryo',sans-serif}
      [lang=ko]{font-family:'Noto Sans CJK KR','Malgun Gothic','Apple SD Gothic Neo',sans-serif}
      main{width:${WIDTH}px;height:${HEIGHT}px;display:grid;grid-template-columns:${gridColumns};grid-template-rows:repeat(2,${ROW_HEIGHT}px)}
      .cell{display:flex;flex-direction:column;align-items:center;justify-content:center;gap:20px;box-shadow:inset -2px -2px #193b3022}
      .camera{background:#deeddc}.pill{background:#f5ead8}.phone{background:#e3ecf5}.help{background:#fffefb}
      .booking{background:#193b30;color:#fffefb}
      .icon{position:relative;display:grid;place-items:center;width:124px;height:124px;border:9px solid currentColor;margin-bottom:14px}
      .camera .icon{width:142px;height:99px;border-radius:20px}
      .camera .icon::after{content:'';width:48px;height:48px;border:8px solid currentColor;border-radius:50%}
      .pill .icon{width:146px;height:78px;border-radius:99px;transform:rotate(-45deg)}
      .pill .icon::after{content:'';width:8px;height:100%;background:currentColor}
      .help .icon{border-radius:50%;font-weight:800;font-size:72px}
      .phone .icon{border:none;font-size:132px;line-height:1}
      .booking .icon{width:142px;height:119px;border-radius:18px}
      .booking .icon::before{content:'';width:100%;height:9px;position:absolute;top:25px;background:currentColor}
      .booking .icon::after{content:'';width:44px;height:20px;border-left:8px solid currentColor;border-bottom:8px solid currentColor;transform:translateY(14px) rotate(-45deg)}
      .ja{font-weight:800;font-size:78px}.ko{font-size:62px;font-weight:500}
      .booking .ja{font-size:90px}.booking .ko{font-size:72px}
    </style></head><body><main>${cells}</main></body></html>`);
    await page.evaluate(() => document.fonts.ready);
    return await page.screenshot({ type: "png" });
  } finally {
    await browser.close();
  }
}

async function api(path, init = {}, base = "https://api.line.me") {
  const response = await fetch(`${base}${path}`, {
    ...init,
    signal: AbortSignal.timeout(15000),
    headers: { Authorization: `Bearer ${process.env.LINE_CHANNEL_ACCESS_TOKEN}`, ...(init.headers ?? {}) },
  });
  const body = await response.text();
  if (!response.ok) throw new Error(`${path} failed (${response.status}): ${body.slice(0, 200)}`);
  return body ? JSON.parse(body) : {};
}

const dryRun = process.argv.includes("--dry-run");
const image = await renderImage();

if (dryRun) {
  const out = process.argv[process.argv.indexOf("--dry-run") + 1];
  if (!out) throw new Error("Usage: --dry-run <out.png>");
  writeFileSync(out, image);
  console.log(`Rendered ${out} (${image.length} bytes), chat bar: ${chatBarText}`);
  process.exit(0);
}

if (!process.env.LINE_CHANNEL_ACCESS_TOKEN) {
  console.error("LINE_CHANNEL_ACCESS_TOKEN is missing in .env.local");
  process.exit(1);
}

if (image.length > 1024 * 1024) throw new Error("The rich menu image exceeds 1 MB");
const registration = {
  method: "POST",
  headers: { "content-type": "application/json" },
  body: JSON.stringify({
    size: { width: WIDTH, height: HEIGHT },
    selected: true,
    name: "kuritomo-beauty-booking",
    chatBarText,
    areas: tiles.map(({ button, bounds }) => ({
      bounds,
      action: { type: "message", label: button.label, text: button.text },
    })),
  }),
};
await api("/v2/bot/richmenu/validate", registration);
const { richMenuId } = await api("/v2/bot/richmenu", registration);
await api(`/v2/bot/richmenu/${richMenuId}/content`, { method: "POST", headers: { "content-type": "image/png" }, body: image }, "https://api-data.line.me");
await api(`/v2/bot/user/all/richmenu/${richMenuId}`, { method: "POST" });
const active = await api("/v2/bot/user/all/richmenu");
if (active.richMenuId !== richMenuId) throw new Error("The default rich menu could not be verified");
console.log(`Rich menu ${richMenuId} is now the default.`);
