import { describe, expect, it } from "vitest";
import type { Pixels } from "../filters/noise";
import { blendOver, combine, mixThrough } from "./combine";

/** A 2 × 1 picture from two RGBA pixels. */
const px = (a: number[], b: number[]): Pixels => ({ width: 2, height: 1, data: new Uint8ClampedArray([...a, ...b]) });
const at = (p: Pixels, i: number) => Array.from(p.data.subarray(i * 4, i * 4 + 4));

const RED = [255, 0, 0, 255];
const BLUE = [0, 0, 255, 255];
const GREY = [128, 128, 128, 255];
const CLEAR = [0, 0, 0, 0];

describe("blendOver", () => {
  it("lays the top over the base like a layer: empty parts of the top show the base", () => {
    const out = blendOver(px(RED, RED), px(BLUE, CLEAR), "normal", 100);
    expect(at(out, 0)).toEqual(BLUE);
    expect(at(out, 1)).toEqual(RED);
  });

  it("fades with opacity, and shows the top plainly where the base is empty", () => {
    const half = blendOver(px(RED, CLEAR), px(BLUE, BLUE), "normal", 50);
    expect(at(half, 0)).toEqual([128, 0, 128, 255]);
    expect(at(half, 1)).toEqual([0, 0, 255, 128]);
  });

  it("blends colours in the mode asked for", () => {
    const out = blendOver(px(GREY, RED), px(GREY, BLUE), "multiply", 100);
    expect(at(out, 0)).toEqual([64, 64, 64, 255]);
    expect(at(out, 1)).toEqual([0, 0, 0, 255]);
    expect(at(blendOver(px(GREY, GREY), px(GREY, GREY), "screen", 100), 0)).toEqual([192, 192, 192, 255]);
  });
});

describe("mixThrough", () => {
  const WHITE = [255, 255, 255, 255];
  const BLACK = [0, 0, 0, 255];

  it("shows b where the mask is white and a where it is black", () => {
    const out = mixThrough(2, 1, px(RED, RED), px(BLUE, BLUE), px(WHITE, BLACK), false);
    expect(at(out, 0)).toEqual(BLUE);
    expect(at(out, 1)).toEqual(RED);
    const inverted = mixThrough(2, 1, px(RED, RED), px(BLUE, BLUE), px(WHITE, BLACK), true);
    expect(at(inverted, 0)).toEqual(RED);
  });

  it("cuts out when there is nothing below, without a dark fringe", () => {
    const out = mixThrough(2, 1, null, px(BLUE, BLUE), px(GREY, BLACK), false);
    // Half covered: still pure blue, half see-through.
    expect(at(out, 0)).toEqual([0, 0, 255, 128]);
    expect(at(out, 1)).toEqual(CLEAR);
  });

  it("uses any picture as a mask: its brightness, through its own transparency", () => {
    const out = mixThrough(2, 1, px(RED, RED), px(BLUE, BLUE), px(CLEAR, [255, 255, 255, 128]), false);
    expect(at(out, 0)).toEqual(RED);
    expect(at(out, 1)).toEqual([127, 0, 128, 255]);
  });

  it("with no mask shows b whole", () => {
    expect(at(combine({ op: "mix", width: 2, height: 1, a: px(RED, RED), b: px(BLUE, BLUE), mask: null, invert: false }), 0)).toEqual(BLUE);
  });
});
