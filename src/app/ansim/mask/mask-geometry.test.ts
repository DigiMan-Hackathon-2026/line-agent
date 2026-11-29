import { describe, expect, it } from "vitest";
import { cropRect, masksInCrop } from "./mask-geometry";

const bounds = { w: 1000, h: 800 };
const crop = { x: 100, y: 100, w: 400, h: 300 };

describe("mask geometry", () => {
  it("keeps a moved crop inside the picture", () => {
    expect(cropRect({ kind: "move", dx: 10, dy: 10 }, { x: 990, y: -50 }, crop, bounds, 40)).toEqual({ x: 600, y: 0, w: 400, h: 300 });
  });

  it("resizes from a corner without shrinking below the minimum", () => {
    expect(cropRect({ kind: "se", start: crop }, { x: 105, y: 700 }, crop, bounds, 40)).toEqual({ x: 100, y: 100, w: 40, h: 600 });
    expect(cropRect({ kind: "nw", start: crop }, { x: -20, y: 50 }, crop, bounds, 40)).toEqual({ x: 0, y: 50, w: 500, h: 350 });
  });

  it("draws a new rectangle in any direction and clips it to the picture", () => {
    expect(cropRect({ kind: "new", x0: 900, y0: 700 }, { x: 800, y: 900 }, crop, bounds, 0)).toEqual({ x: 800, y: 700, w: 100, h: 100 });
  });

  it("moves masks into the cropped picture and drops the ones outside it", () => {
    expect(masksInCrop([{ x: 150, y: 120, w: 50, h: 20 }, { x: 700, y: 600, w: 10, h: 10 }], crop)).toEqual([{ x: 50, y: 20, w: 50, h: 20 }]);
  });
});
