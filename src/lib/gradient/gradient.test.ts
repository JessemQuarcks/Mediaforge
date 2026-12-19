import { describe, expect, it } from "vitest";
import type { AdjustmentElement, Gradient } from "../../types";
import { fillLayerStyle } from "../adjustments";
import { gradientFillSpan, gradientPosition, gradientSpanImage, renderGradient } from "../gradients";
import { normalizeAdjustment, normalizeGradientLine } from "../styleStorage";
import { TOOL_FAMILIES, nextInFamily } from "../tools";
import { defaultKeymap, toolActionId } from "../shortcuts";
import { defaultGradientTool, normalizeGradientTool } from "./settings";
import { gradientFillLayer, lineInBox } from "./useGradientTool";

const BW: Gradient = { stops: [{ offset: 0, color: "#000000" }, { offset: 1, color: "#ffffff" }] };
const span = { ax: 10, ay: 10, bx: 30, by: 10 };

describe("where a point is along a dragged gradient", () => {
  it("linear runs from the press to the release, and holds its end colours beyond them", () => {
    const at = gradientPosition("linear", span);
    expect(at(10, 3)).toBe(0);
    expect(at(20, 99)).toBeCloseTo(0.5);
    expect(at(30, 10)).toBe(1);
    expect(at(0, 10)).toBe(0);
    expect(at(50, 10)).toBe(1);
  });

  it("radial is the distance from the press, as far as the release", () => {
    const at = gradientPosition("radial", span);
    expect(at(10, 10)).toBe(0);
    expect(at(10, 20)).toBeCloseTo(0.5);
    expect(at(0, 10)).toBeCloseTo(0.5);
    expect(at(10, 40)).toBe(1);
  });

  it("reflected mirrors about the press", () => {
    const at = gradientPosition("reflected", span);
    expect(at(20, 0)).toBeCloseTo(0.5);
    expect(at(0, 0)).toBeCloseTo(0.5);
    expect(at(10, 50)).toBe(0);
  });

  it("angle sweeps counter-clockwise from the line", () => {
    const at = gradientPosition("angle", span);
    // Straight up on screen is a quarter turn counter-clockwise from a line pointing right.
    expect(at(10, 0)).toBeCloseTo(0.25);
    expect(at(0, 10)).toBeCloseTo(0.5);
    expect(at(10, 20)).toBeCloseTo(0.75);
  });

  it("diamond is a square on its corner, reaching the release", () => {
    const at = gradientPosition("diamond", span);
    expect(at(30, 10)).toBe(1);
    expect(at(10, 30)).toBe(1);
    expect(at(20, 20)).toBe(1);
    expect(at(15, 15)).toBeCloseTo(0.5);
  });

  it("a drag of no length is one colour", () => {
    expect(gradientPosition("linear", { ax: 5, ay: 5, bx: 5, by: 5 })(9, 9)).toBe(1);
    expect(gradientPosition("radial", { ax: 5, ay: 5, bx: 5, by: 5 })(9, 9)).toBe(0);
  });
});

describe("a gradient as pixels", () => {
  const px = (img: { width: number; data: Uint8ClampedArray }, x: number, y: number) => Array.from(img.data.slice((y * img.width + x) * 4, (y * img.width + x) * 4 + 4));

  it("paints each pixel by its centre, with the stops' colours and opacity", () => {
    const img = renderGradient(4, 1, { stops: [{ offset: 0, color: "#ff0000" }, { offset: 1, color: "#0000ff", opacity: 0 }] }, "linear", false, { ax: 0, ay: 0, bx: 4, by: 0 });
    expect(px(img, 0, 0)).toEqual([223, 0, 32, 223]);
    expect(px(img, 3, 0)).toEqual([32, 0, 223, 32]);
  });

  it("reverses, and paints only inside the bounds it is given", () => {
    const img = renderGradient(4, 2, BW, "linear", true, { ax: 0, ay: 0, bx: 4, by: 0 }, { x0: 2, y0: 0, x1: 4, y1: 1 });
    expect(px(img, 0, 0)).toEqual([0, 0, 0, 0]);
    expect(px(img, 2, 0)[0]).toBeLessThan(128);
    expect(px(img, 2, 0)[3]).toBe(255);
    expect(px(img, 2, 1)).toEqual([0, 0, 0, 0]);
    expect(px(renderGradient(4, 1, BW, "linear", true, { ax: 0, ay: 0, bx: 4, by: 0 }), 0, 0)[0]).toBeGreaterThan(200);
  });
});

describe("a gradient fill layer's line", () => {
  const adj = (extra: object = {}) => ({ kind: "gradientFill" as const, gradient: BW, style: "linear" as const, angle: 0, scale: 100, reverse: false, ...extra });
  const layer = (extra: object = {}): AdjustmentElement =>
    ({ id: "g", type: "adjustment", name: "Gradient", x: 10, y: 20, width: 100, height: 50, rotation: 0, visible: true, adjustment: adj(extra) }) as AdjustmentElement;

  it("is kept as fractions of the layer's box", () => {
    expect(lineInBox({ a: { x: 10, y: 20 }, b: { x: 60, y: 70 } }, layer())).toEqual({ x1: 0, y1: 0, x2: 0.5, y2: 1 });
    // A drag may begin or end outside the layer.
    expect(lineInBox({ a: { x: 0, y: 20 }, b: { x: 210, y: 45 } }, layer())).toEqual({ x1: -0.1, y1: 0, x2: 2, y2: 0.5 });
  });

  it("paints along the line once it has one, and by angle and scale until then", () => {
    expect(String(fillLayerStyle(layer())?.backgroundImage)).toContain("linear-gradient(90deg");
    const dragged = decodeURIComponent(String(fillLayerStyle(layer({ line: { x1: 0.1, y1: 0.5, x2: 0.9, y2: 0.5 } }))?.backgroundImage));
    expect(dragged).toContain('<linearGradient id="g" gradientUnits="userSpaceOnUse" x1="10" y1="25" x2="90" y2="25">');
    expect(dragged).toContain('viewBox="0 0 100 50"');
  });

  it("draws the centred styles from the press outwards", () => {
    const image = (style: "radial" | "reflected") => decodeURIComponent(gradientSpanImage(BW, style, false, 100, 50, { ax: 20, ay: 25, bx: 50, by: 25 }));
    expect(image("radial")).toContain('<radialGradient id="g" gradientUnits="userSpaceOnUse" cx="20" cy="25" r="30">');
    // Mirrored either side of the press, as far as the release.
    expect(image("reflected")).toContain('x1="-10" y1="25" x2="50" y2="25"');
  });

  it("has an equivalent line while it is still fitted to the box, so its handles have somewhere to be", () => {
    expect(gradientFillSpan(adj(), 100, 50)).toEqual({ ax: 0, ay: 25, bx: 100, by: 25 });
    const up = gradientFillSpan(adj({ angle: 90 }), 100, 50);
    expect(up.ay).toBeCloseTo(50);
    expect(up.by).toBeCloseTo(0);
    expect(gradientFillSpan(adj({ style: "radial" }), 100, 50)).toMatchObject({ ax: 50, ay: 25 });
    expect(gradientFillSpan(adj({ line: { x1: 0, y1: 0, x2: 1, y2: 1 } }), 100, 50)).toEqual({ ax: 0, ay: 0, bx: 100, by: 50 });
  });

  it("survives a save and a reload, and nonsense doesn't", () => {
    const line = { x1: 0.1, y1: 0.2, x2: 0.8, y2: 0.9 };
    expect(normalizeAdjustment(adj({ line }))).toMatchObject({ kind: "gradientFill", line });
    expect(normalizeAdjustment(adj())).not.toHaveProperty("line");
    expect(normalizeGradientLine({ x1: 0, y1: 0, x2: 0, y2: 0 })).toBeUndefined();
    expect(normalizeGradientLine({ x1: 0, y1: "a", x2: 1, y2: 1 })).toBeUndefined();
    expect(normalizeGradientLine({ x1: -500, y1: 0, x2: 1, y2: 1 })?.x1).toBe(-20);
  });

  it("is only for gradient fill layers", () => {
    expect(gradientFillLayer(layer())).not.toBeNull();
    expect(gradientFillLayer({ ...layer(), adjustment: { kind: "solidColor", color: "#000000" } } as AdjustmentElement)).toBeNull();
    expect(gradientFillLayer(null)).toBeNull();
  });
});

describe("the Gradient tool", () => {
  it("shares the Paint Bucket's slot and key, and comes first", () => {
    const family = TOOL_FAMILIES.find((f) => f.tools.includes("gradient"));
    expect(family?.tools).toEqual(["gradient", "paint-bucket", "freeform-gradient"]);
    // The slot keeps the Paint Bucket's shortcut id, so a key someone set for the bucket still works.
    expect(toolActionId("gradient")).toBe("tool.paint-bucket");
    expect(defaultKeymap()["tool.paint-bucket"]).toEqual(["G"]);
    expect(defaultKeymap()["toolCycle.paint-bucket"]).toEqual(["Shift+G"]);
    // The Freeform Gradient comes last: Shift+G from the Gradient tool is still the bucket.
    expect(nextInFamily("gradient")).toBe("paint-bucket");
    expect(nextInFamily("paint-bucket")).toBe("freeform-gradient");
  });

  it("reads its settings back checked", () => {
    expect(normalizeGradientTool(null)).toEqual(defaultGradientTool());
    expect(normalizeGradientTool({ style: "diamond", reverse: true, blendMode: "multiply", opacity: 250, fillLayer: true })).toMatchObject({ style: "diamond", reverse: true, blendMode: "multiply", opacity: 100, fillLayer: true });
    expect(normalizeGradientTool({ style: "spiral", blendMode: "nope", opacity: "x" })).toMatchObject({ style: "linear", blendMode: "normal", opacity: 100, fillLayer: false });
  });
});
