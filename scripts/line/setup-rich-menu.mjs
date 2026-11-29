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
const HEIGHT = 843;
const branding = JSON.parse(readFileSync(new URL("../../src/modules/ansim/branding.json", import.meta.url), "utf8"));
const brandLabel = `${branding.ja} · ${branding.ko}`;
const chatBarText = brandLabel.length <= 14 ? brandLabel : "メニュー · 메뉴";
// Photo menu entries send a message and the agent returns the LINE photo picker.
const buttons = Object.values(JSON.parse(readFileSync(new URL("../../src/modules/ansim/menu.json", import.meta.url), "utf8")));

async function renderImage() {
  const browser = await chromium.launch({ executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH || undefined });
  try {
    const page = await browser.newPage({ viewport: { width: WIDTH, height: HEIGHT } });
    const cells = buttons.map((button) => `<div class="cell ${button.icon}">
      <div class="icon" aria-hidden="true">${button.icon === "help" ? "?" : button.icon === "phone" ? "☎" : ""}</div>
      <div lang="ja" class="ja">${button.ja}</div>
      <div lang="ko" class="ko">${button.ko}</div>
    </div>`).join("");
    await page.setContent(`<html><head><meta charset="utf-8"><style>
      *{box-sizing:border-box}
      body{margin:0;color:#193b30;font-family:'Noto Sans CJK JP','Yu Gothic','Meiryo',sans-serif}
      [lang=ko]{font-family:'Noto Sans CJK KR','Malgun Gothic','Apple SD Gothic Neo',sans-serif}
      main{width:${WIDTH}px;height:${HEIGHT}px;display:grid;grid-template-columns:repeat(${buttons.length},1fr);gap:4px;background:#d7e3da}
      .cell{display:flex;flex-direction:column;align-items:center;justify-content:center;gap:28px}
      .camera{background:#deeddc}.pill{background:#f5ead8}.phone{background:#e3ecf5}.help{background:#fffefb}
      .icon{position:relative;display:grid;place-items:center;width:124px;height:124px;border:9px solid currentColor;margin-bottom:25px}
      .camera .icon{width:142px;height:99px;border-radius:20px}
      .camera .icon::after{content:'';width:48px;height:48px;border:8px solid currentColor;border-radius:50%}
      .pill .icon{width:146px;height:78px;border-radius:99px;transform:rotate(-45deg)}
      .pill .icon::after{content:'';width:8px;height:100%;background:currentColor}
      .help .icon{border-radius:50%;font-weight:800;font-size:72px}
      .phone .icon{border:none;font-size:132px;line-height:1}
      .ja{font-weight:800;font-size:${buttons.length > 3 ? 68 : 78}px}.ko{font-size:${buttons.length > 3 ? 56 : 62}px;font-weight:500}
    </style></head><body><main>${cells}</main></body></html>`);
    await page.evaluate(() => document.fonts.ready);
    return await page.screenshot({ type: "png" });
  } finally {
    await browser.close();
  }
}

async function api(path, init, base = "https://api.line.me") {
  const response = await fetch(`${base}${path}`, {
    ...init,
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

const cellWidth = Math.floor(WIDTH / buttons.length);
const { richMenuId } = await api("/v2/bot/richmenu", {
  method: "POST",
  headers: { "content-type": "application/json" },
  body: JSON.stringify({
    size: { width: WIDTH, height: HEIGHT },
    selected: true,
    name: "ansim-main",
    chatBarText,
    areas: buttons.map((button, i) => ({
      bounds: { x: i * cellWidth, y: 0, width: i === buttons.length - 1 ? WIDTH - i * cellWidth : cellWidth, height: HEIGHT },
      action: { type: "message", label: button.ja, text: button.text },
    })),
  }),
});
await api(`/v2/bot/richmenu/${richMenuId}/content`, { method: "POST", headers: { "content-type": "image/png" }, body: image }, "https://api-data.line.me");
await api(`/v2/bot/user/all/richmenu/${richMenuId}`, { method: "POST" });
console.log(`Rich menu ${richMenuId} is now the default.`);
