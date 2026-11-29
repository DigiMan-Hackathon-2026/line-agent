export type Rect = { x: number; y: number; w: number; h: number };
export type RectDrag = { kind: "move"; dx: number; dy: number } | { kind: "new"; x0: number; y0: number } | { kind: "nw" | "ne" | "sw" | "se"; start: Rect };

const clamp = (value: number, low: number, high: number) => Math.max(low, Math.min(high, value));

/** The rectangle after dragging to point p, kept inside the image and at least min wide and tall. */
export function cropRect(drag: RectDrag, p: { x: number; y: number }, current: Rect, bounds: { w: number; h: number }, min: number): Rect {
  const x = clamp(p.x, 0, bounds.w), y = clamp(p.y, 0, bounds.h);
  if (drag.kind === "move") {
    return { ...current, x: clamp(x - drag.dx, 0, bounds.w - current.w), y: clamp(y - drag.dy, 0, bounds.h - current.h) };
  }
  if (drag.kind === "new") {
    const left = Math.min(drag.x0, x), top = Math.min(drag.y0, y);
    return { x: left, y: top, w: Math.min(Math.max(min, Math.abs(x - drag.x0)), bounds.w - left), h: Math.min(Math.max(min, Math.abs(y - drag.y0)), bounds.h - top) };
  }
  const s = drag.start;
  let x0 = s.x, y0 = s.y, x1 = s.x + s.w, y1 = s.y + s.h;
  if (drag.kind.includes("w")) x0 = Math.min(x, x1 - min);
  if (drag.kind.includes("e")) x1 = Math.max(x, x0 + min);
  if (drag.kind.includes("n")) y0 = Math.min(y, y1 - min);
  if (drag.kind.includes("s")) y1 = Math.max(y, y0 + min);
  return { x: x0, y: y0, w: x1 - x0, h: y1 - y0 };
}

/** The masks moved into the cropped picture's coordinates; masks wholly outside it are dropped. */
export function masksInCrop(masks: Rect[], crop: Rect): Rect[] {
  return masks
    .filter((m) => m.x < crop.x + crop.w && m.x + m.w > crop.x && m.y < crop.y + crop.h && m.y + m.h > crop.y)
    .map((m) => ({ x: m.x - crop.x, y: m.y - crop.y, w: m.w, h: m.h }));
}
