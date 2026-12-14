import { describe, expect, it, vi } from "vitest";
import type { LabelDesign } from "../../types";
import type { Rgba } from "../selection/wand";
import { coverage } from "../selection/mask";
import { normalizeCommand, describeCommand } from "../actions/model";
import { DEFAULT_COLOR_RANGE } from "../selection/colorRange";
import { imageDoc } from "./process";
import { runOp } from "./player";

/** The picture: top half white, bottom half black. jsdom can't draw a design, so this stands in for it. */
vi.mock("../selection/compose", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../selection/compose")>();
  return {
    ...actual,
    composeRgba: vi.fn(async (design: LabelDesign, opts: { pxPerMm: number }): Promise<Rgba> => {
      const width = Math.round(design.width * opts.pxPerMm);
      const height = Math.round(design.height * opts.pxPerMm);
      const data = new Uint8ClampedArray(width * height * 4);
      for (let i = 0; i < width * height; i += 1) {
        const v = i < (width * height) / 2 ? 255 : 0;
        data.set([v, v, v, 255], i * 4);
      }
      return { width, height, data };
    }),
  };
});

const doc = () => imageDoc("photo", "data:image/png;base64,AAAA", { width: 400, height: 200 });

describe("Color Range in a batch", () => {
  it("selects by colour on each picture, and combines with the selection it has", async () => {
    const settings = { ...DEFAULT_COLOR_RANGE, samples: [{ rgb: [255, 255, 255] as [number, number, number], subtract: false, at: { u: 0.5, v: 0.1 } }] };
    const out = await runOp(doc(), { op: "command", command: { type: "colorRange", settings, mode: "new" } });
    if (typeof out === "string") throw new Error(out);
    expect(coverage(out.selection!)).toBeCloseTo(0.5, 2);

    const shadows = await runOp(out, { op: "command", command: { type: "colorRange", settings: { ...DEFAULT_COLOR_RANGE, kind: "shadows", fuzziness: 0 }, mode: "add" } });
    if (typeof shadows === "string") throw new Error(shadows);
    expect(coverage(shadows.selection!)).toBeCloseTo(1, 2);
  });
});

describe("Color Range as an action step", () => {
  it("reads back safely and says what it does", () => {
    const cmd = normalizeCommand({ type: "colorRange", mode: "subtract", settings: { kind: "sampled", tolerance: 999, samples: [{ rgb: [255, 0, 0], at: { u: 0.2, v: 0.3 } }] } });
    expect(cmd).toMatchObject({ type: "colorRange", mode: "subtract", settings: { tolerance: 100, samples: [{ rgb: [255, 0, 0], subtract: false }] } });
    expect(describeCommand(cmd!)).toBe("Color Range (1 colour, tolerance 100, fuzziness 40), taken from the selection");
    expect(normalizeCommand({ type: "colorRange" })).toBeNull();
  });
});
