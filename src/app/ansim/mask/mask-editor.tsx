"use client";

import Script from "next/script";
import { useEffect, useRef, useState, type ChangeEvent, type PointerEvent } from "react";
import { cardColors } from "../../../modules/ansim/cards";
import { cropRect, masksInCrop, type Rect, type RectDrag } from "./mask-geometry";

type Liff = {
  init(options: { liffId: string }): Promise<void>;
  isInClient(): boolean;
  getIDToken(): string | null;
  sendMessages(messages: { type: "image"; originalContentUrl: string; previewImageUrl: string }[]): Promise<void>;
  closeWindow(): void;
};
type Step = "pick" | "edit" | "confirm" | "sending" | "sent";
type Mode = "crop" | "mask";
type Drag = RectDrag | { kind: "mask"; x0: number; y0: number };

const MAX_SIDE = 1600;
// The server takes up to 1 MB (LINE's preview image limit); the JPEG quality steps down to fit.
const MAX_BYTES = 1_000_000;
const UPLOAD_URL = "/api/v1/integrations/line/liff/photo";
const text = {
  title: "個人情報を隠す · 개인정보 가리기",
  close: "閉じる · 닫기",
  lead: "名前・生年月日・住所などを黒く隠してから送ります。元の写真はこのスマホから出ません。\n\n이름·생년월일·주소 등을 검게 가린 뒤 보내요. 원본 사진은 이 휴대폰 밖으로 나가지 않아요.",
  pick: "写真を撮る・選ぶ · 사진 찍기·고르기",
  crop: "切り取り · 자르기",
  mask: "隠す · 가리기",
  reset: "最初に戻す · 초기화",
  cropHint: "枠の中だけを送ります。ドラッグで移動、角で大きさを変えます。\n네모 안만 보내요. 끌어서 옮기고, 모서리로 크기를 바꿔요.",
  maskHint: "ドラッグで黒く隠します。黒い四角を押すと消えます。\n끌어서 검게 가려요. 검은 칸을 누르면 지워져요.",
  next: "次へ · 다음",
  other: "別の写真 · 다른 사진",
  confirm: "この写真だけを送ります · 이 사진만 보내요",
  facts: "撮影場所などの写真情報は消してあります。送った写真は1時間後にサーバーから消えます。\n촬영 위치 같은 사진 정보는 지웠어요. 보낸 사진은 1시간 뒤 서버에서 지워져요.",
  send: "送る · 보내기",
  back: "直す · 다시 고치기",
  sending: "送っています… · 보내는 중…",
  sent: "送りました。チャットで結果をお知らせします。\n보냈어요. 채팅방에서 결과를 알려 드릴게요.",
  notPhoto: "写真ファイルを選んでください。\n사진 파일을 골라 주세요.",
  outsideLine: "LINEのトークから開いてください。\nLINE 대화방에서 열어 주세요.",
  failed: "送れませんでした。閉じてからもう一度開いてください。\n보내지 못했어요. 닫고 다시 열어 주세요.",
};

function sdk() {
  return (window as Window & { liff?: Liff }).liff;
}

/** Redrawing through a canvas drops EXIF (location, device) and keeps the upload small. */
function toCanvas(source: CanvasImageSource & { width: number; height: number }, maxSide: number): HTMLCanvasElement {
  const scale = Math.min(1, maxSide / Math.max(source.width, source.height));
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(source.width * scale));
  canvas.height = Math.max(1, Math.round(source.height * scale));
  canvas.getContext("2d")!.drawImage(source, 0, 0, canvas.width, canvas.height);
  return canvas;
}

function jpeg(canvas: HTMLCanvasElement, quality: number) {
  return new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/jpeg", quality));
}

/** Only the crop, with the black boxes burned in, as a JPEG under the upload limit. */
async function encodeMasked(source: HTMLCanvasElement, crop: Rect, masks: Rect[]): Promise<Blob | null> {
  const x = Math.round(crop.x), y = Math.round(crop.y), w = Math.max(1, Math.round(crop.w)), h = Math.max(1, Math.round(crop.h));
  let out = document.createElement("canvas");
  out.width = w;
  out.height = h;
  const g = out.getContext("2d")!;
  g.drawImage(source, x, y, w, h, 0, 0, w, h);
  g.fillStyle = "#000";
  for (const m of masksInCrop(masks, { x, y, w, h })) g.fillRect(m.x, m.y, m.w, m.h);
  for (let side = Math.max(w, h); side >= 400; side = Math.round(side * 0.75)) {
    if (side < Math.max(out.width, out.height)) out = toCanvas(out, side);
    for (const quality of [0.85, 0.7, 0.55]) {
      const blob = await jpeg(out, quality);
      if (blob && blob.size <= MAX_BYTES) return blob;
    }
  }
  return null;
}

export function MaskEditor({ liffId }: { liffId: string | null }) {
  const [step, setStep] = useState<Step>("pick");
  const [mode, setMode] = useState<Mode>("crop");
  const [error, setError] = useState<string | null>(null);
  const [ready, setReady] = useState(!liffId);
  const [preview, setPreview] = useState<{ url: string; blob: Blob } | null>(null);
  const image = useRef<HTMLCanvasElement | null>(null);
  const crop = useRef<Rect>({ x: 0, y: 0, w: 0, h: 0 });
  const masks = useRef<Rect[]>([]);
  const drag = useRef<Drag | null>(null);
  const view = useRef<HTMLCanvasElement | null>(null);
  const initialized = useRef(false);

  function initialize() {
    if (!liffId || initialized.current) return;
    initialized.current = true;
    const app = sdk();
    if (!app) return setError(text.failed);
    void app.init({ liffId }).then(() => setReady(true), () => setError(text.failed));
  }

  function close() {
    const app = liffId ? sdk() : undefined;
    if (app?.isInClient()) app.closeWindow();
    else window.history.back();
  }

  function draw() {
    const canvas = view.current, source = image.current;
    if (!canvas || !source) return;
    const { width: W, height: H } = source, c = crop.current, g = canvas.getContext("2d")!;
    canvas.width = W;
    canvas.height = H;
    g.drawImage(source, 0, 0);
    g.fillStyle = "rgba(0,0,0,.55)";
    g.fillRect(0, 0, W, c.y);
    g.fillRect(0, c.y + c.h, W, H - c.y - c.h);
    g.fillRect(0, c.y, c.x, c.h);
    g.fillRect(c.x + c.w, c.y, W - c.x - c.w, c.h);
    g.fillStyle = "#000";
    for (const m of masks.current) g.fillRect(m.x, m.y, m.w, m.h);
    g.lineWidth = Math.max(3, W / 180);
    g.strokeStyle = "#22c55e";
    g.strokeRect(c.x, c.y, c.w, c.h);
    const k = Math.max(18, W / 30);
    g.fillStyle = "#22c55e";
    for (const [cx, cy] of [[c.x, c.y], [c.x + c.w, c.y], [c.x, c.y + c.h], [c.x + c.w, c.y + c.h]] as const) g.fillRect(cx - k / 2, cy - k / 2, k, k);
  }

  function reset() {
    const source = image.current;
    if (!source) return;
    crop.current = { x: 0, y: 0, w: source.width, h: source.height };
    masks.current = [];
    draw();
  }

  // The canvas mounts with the edit step; draw once it exists.
  useEffect(() => {
    if (step === "edit") draw();
  }, [step]);

  async function choose(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file?.type.startsWith("image/")) return setError(text.notPhoto);
    try {
      const bitmap = await createImageBitmap(file, { imageOrientation: "from-image" });
      image.current = toCanvas(bitmap, MAX_SIDE);
      bitmap.close();
    } catch {
      return setError(text.notPhoto);
    }
    setError(null);
    setMode("crop");
    reset();
    setStep("edit");
  }

  function point(event: PointerEvent<HTMLCanvasElement>) {
    const canvas = view.current!, box = canvas.getBoundingClientRect(), scale = canvas.width / box.width;
    return { x: (event.clientX - box.left) * scale, y: (event.clientY - box.top) * scale, scale };
  }

  function down(event: PointerEvent<HTMLCanvasElement>) {
    event.currentTarget.setPointerCapture(event.pointerId);
    const p = point(event), c = crop.current;
    if (mode === "mask") {
      const hit = masks.current.findIndex((m) => p.x >= m.x && p.x <= m.x + m.w && p.y >= m.y && p.y <= m.y + m.h);
      if (hit >= 0) {
        masks.current.splice(hit, 1);
        drag.current = null;
        return draw();
      }
      masks.current.push({ x: p.x, y: p.y, w: 0, h: 0 });
      drag.current = { kind: "mask", x0: p.x, y0: p.y };
      return;
    }
    const tolerance = 28 * p.scale;
    const corners = [["nw", c.x, c.y], ["ne", c.x + c.w, c.y], ["sw", c.x, c.y + c.h], ["se", c.x + c.w, c.y + c.h]] as const;
    const corner = corners.find(([, x, y]) => Math.abs(p.x - x) < tolerance && Math.abs(p.y - y) < tolerance);
    drag.current = corner ? { kind: corner[0], start: { ...c } }
      : p.x > c.x && p.x < c.x + c.w && p.y > c.y && p.y < c.y + c.h ? { kind: "move", dx: p.x - c.x, dy: p.y - c.y }
      : { kind: "new", x0: p.x, y0: p.y };
  }

  function move(event: PointerEvent<HTMLCanvasElement>) {
    const d = drag.current, source = image.current;
    if (!d || !source) return;
    const p = point(event), bounds = { w: source.width, h: source.height };
    if (d.kind === "mask") masks.current[masks.current.length - 1] = cropRect({ kind: "new", x0: d.x0, y0: d.y0 }, p, crop.current, bounds, 0);
    else crop.current = cropRect(d, p, crop.current, bounds, 40 * p.scale);
    draw();
  }

  function up() {
    const last = masks.current.at(-1);
    if (drag.current?.kind === "mask" && last && (last.w < 8 || last.h < 8)) masks.current.pop();
    drag.current = null;
    draw();
  }

  async function next() {
    if (!image.current) return;
    const blob = await encodeMasked(image.current, crop.current, masks.current);
    if (!blob) return setError(text.failed);
    if (preview) URL.revokeObjectURL(preview.url);
    setPreview({ url: URL.createObjectURL(blob), blob });
    setError(null);
    setStep("confirm");
  }

  async function send() {
    const app = liffId ? sdk() : undefined;
    if (!preview || !app?.isInClient()) return setError(text.outsideLine);
    const idToken = app.getIDToken();
    if (!idToken) return setError(text.failed);
    setStep("sending");
    try {
      const response = await fetch(UPLOAD_URL, {
        method: "POST", body: preview.blob, cache: "no-store",
        headers: { authorization: `Bearer ${idToken}`, "content-type": preview.blob.type },
      });
      const body = response.ok ? await response.json() as { url?: unknown } : null;
      if (typeof body?.url !== "string") throw new Error("upload failed");
      await app.sendMessages([{ type: "image", originalContentUrl: body.url, previewImageUrl: body.url }]);
      setStep("sent");
      app.closeWindow();
    } catch {
      setError(text.failed);
      setStep("confirm");
    }
  }

  const button = "flex min-h-12 w-full items-center justify-center rounded-xl px-4 text-base font-bold disabled:opacity-50";
  const primary = { backgroundColor: cardColors.forest, color: cardColors.paper };
  const secondary = { backgroundColor: cardColors.mint, color: cardColors.forest };
  const filePicker = (label: string, style: typeof primary) => (
    <label className={`${button} cursor-pointer ${ready ? "" : "pointer-events-none opacity-50"}`} style={style}>
      {label}
      <input type="file" accept="image/*" className="sr-only" onChange={(event) => void choose(event)} />
    </label>
  );

  return (
    <main className="mx-auto flex min-h-dvh max-w-md flex-col" style={{ backgroundColor: cardColors.paper, color: cardColors.forest }}>
      {liffId && <Script src="https://static.line-scdn.net/liff/edge/2/sdk.js" onReady={initialize} onError={() => setError(text.failed)} />}
      <header className="flex min-h-14 shrink-0 items-center justify-between gap-2 px-3" style={{ backgroundColor: cardColors.forest, color: cardColors.paper }}>
        <h1 className="text-base font-bold">{text.title}</h1>
        <button type="button" className="min-h-11 shrink-0 rounded px-2 text-sm font-bold underline-offset-4 hover:underline" onClick={close}>{text.close}</button>
      </header>
      <div className="flex flex-1 flex-col gap-3 p-4">
        {error && <p role="alert" className="whitespace-pre-line rounded-lg px-3 py-2 text-sm" style={{ backgroundColor: cardColors.sand }}>{error}</p>}
        {step === "pick" && <>
          <p className="whitespace-pre-line text-sm" style={{ color: cardColors.muted }}>{text.lead}</p>
          {filePicker(text.pick, primary)}
        </>}
        {step === "edit" && <>
          <div className="flex gap-1 rounded-xl p-1" style={{ backgroundColor: cardColors.mint }} role="group">
            {(["crop", "mask"] as const).map((m) => (
              <button key={m} type="button" aria-pressed={mode === m} onClick={() => setMode(m)}
                className="min-h-10 flex-1 rounded-lg text-sm font-bold" style={mode === m ? primary : undefined}>{text[m]}</button>
            ))}
            <button type="button" onClick={reset} className="min-h-10 flex-1 rounded-lg text-sm font-bold">{text.reset}</button>
          </div>
          {/* Square corners: a rounded canvas would not receive touches on the crop's corner handles. */}
          <canvas ref={view} className="block w-full touch-none select-none bg-black"
            onPointerDown={down} onPointerMove={move} onPointerUp={up} onPointerCancel={up} />
          <p className="whitespace-pre-line text-xs" style={{ color: cardColors.muted }}>{mode === "crop" ? text.cropHint : text.maskHint}</p>
          <button type="button" className={button} style={primary} onClick={() => void next()}>{text.next}</button>
          {filePicker(text.other, secondary)}
        </>}
        {(step === "confirm" || step === "sending") && preview && <>
          <h2 className="text-lg font-bold">{text.confirm}</h2>
          {/* eslint-disable-next-line @next/next/no-img-element -- a local blob preview, not a remote image */}
          <img src={preview.url} alt="" className="w-full rounded-xl" />
          <p className="whitespace-pre-line text-xs" style={{ color: cardColors.muted }}>{text.facts}</p>
          <button type="button" className={button} style={primary} disabled={step === "sending"} onClick={() => void send()}>
            {step === "sending" ? text.sending : text.send}
          </button>
          <button type="button" className={button} style={secondary} disabled={step === "sending"} onClick={() => setStep("edit")}>{text.back}</button>
        </>}
        {step === "sent" && <p role="status" className="whitespace-pre-line text-sm">{text.sent}</p>}
      </div>
    </main>
  );
}
