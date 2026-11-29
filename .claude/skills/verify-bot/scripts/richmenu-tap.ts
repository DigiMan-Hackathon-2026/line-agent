/**
 * Computes where to tap a rich menu button. The LINE app exposes the whole rich menu as one ImageView
 * (id jp.naver.line.android:id/oa_richmenu_imageview), so buttons must be tapped by coordinates.
 *
 *   npx tsx .claude/skills/verify-bot/scripts/richmenu-tap.ts --view x,y,w,h --data <postback data>
 *
 * --view is the ImageView's at=x,y size=WxH from mobile_list_elements_on_screen. Prints {"x","y"}.
 */
import { errorText, lineClient } from "./common.js";
import { parseArgs, richMenuTapPoint } from "./lib.js";

async function main(): Promise<void> {
  const args = parseArgs(process.argv.slice(2));
  const view = typeof args.view === "string" ? args.view.split(",").map(Number) : [];
  if (view.length !== 4 || view.some(Number.isNaN) || typeof args.data !== "string") {
    throw new Error("usage: --view x,y,width,height --data <postback data>");
  }
  const [x, y, width, height] = view as [number, number, number, number];

  const client = lineClient();
  const { richMenuId } = await client.getDefaultRichMenuId();
  const menu = await client.getRichMenu(richMenuId);
  const area = menu.areas.find((a) => a.action?.type === "postback" && "data" in a.action && a.action.data === args.data);
  if (!area?.bounds) throw new Error(`default rich menu ${menu.name} has no postback area with data=${args.data}`);

  const { width: menuWidth, height: menuHeight } = menu.size;
  if (!menuWidth || !menuHeight) throw new Error(`rich menu ${menu.name} has no size`);
  const bounds = { x: area.bounds.x ?? 0, y: area.bounds.y ?? 0, width: area.bounds.width ?? 0, height: area.bounds.height ?? 0 };
  console.info(JSON.stringify(richMenuTapPoint(bounds, { width: menuWidth, height: menuHeight }, { x, y, width, height })));
}

main().catch((error: unknown) => {
  console.error(`richmenu-tap failed: ${errorText(error)}`);
  process.exit(1);
});
