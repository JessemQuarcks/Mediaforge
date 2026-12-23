import { describe, expect, it } from "vitest";
import { CLEARED_STYLE, copyStyle, hasLayerStyle, pastedStyle, styleChanges, styleUnchanged } from "./styleClipboard";
import { defaultStyle } from "./layerStyle";
import type { LabelElement, LayerStyle } from "../types";

/** Copy, paste and clear a layer's whole style: opacity, blending options and every effect. */

const shape = (id: string, extra: Partial<LabelElement> = {}): LabelElement =>
  ({ id, type: "shape", name: id, x: 0, y: 0, width: 10, height: 10, rotation: 0, visible: true, fill: "#cccccc", border: { style: "none", width: 0, color: "#000000", radius: 0 }, ...extra }) as LabelElement;
const adjustment = (id: string, extra: Partial<LabelElement> = {}): LabelElement =>
  ({ id, type: "adjustment", name: id, x: 0, y: 0, width: 10, height: 10, rotation: 0, visible: true, adjustment: { kind: "brightnessContrast", brightness: 10, contrast: 0, legacy: false }, ...extra }) as LabelElement;

/** Everything a style can hold: blending options, two strokes, shadow, overlay, and an effect switched off. */
const rich: LayerStyle = {
  blendMode: "multiply",
  fillOpacity: 60,
  knockout: "shallow",
  channels: { r: true, g: false, b: true },
  blendIf: { gray: { layer: { black: [20, 40], white: [255, 255] } } },
  dropShadow: defaultStyle("dropShadow"),
  innerShadow: { ...defaultStyle("innerShadow"), enabled: false },
  colorOverlay: { ...defaultStyle("colorOverlay"), color: "#e11d48" },
  strokes: [
    { ...defaultStyle("stroke"), size: 0.8, color: "#1d4ed8" },
    { ...defaultStyle("stroke"), size: 1.6, color: "#facc15" },
  ],
};

describe("hasLayerStyle", () => {
  it("is false for a plain layer, and for defaults written out", () => {
    expect(hasLayerStyle(shape("a"))).toBe(false);
    expect(hasLayerStyle(shape("a", { opacity: 100, layerStyle: { blendMode: "normal", fillOpacity: 100, knockout: "none", strokes: [] } }))).toBe(false);
  });

  it("is true for an effect (even one switched off), a blending option, or an opacity below 100%", () => {
    expect(hasLayerStyle(shape("a", { layerStyle: { dropShadow: { ...defaultStyle("dropShadow"), enabled: false } } }))).toBe(true);
    expect(hasLayerStyle(shape("a", { layerStyle: { blendMode: "screen" } }))).toBe(true);
    expect(hasLayerStyle(shape("a", { opacity: 40 }))).toBe(true);
  });
});

describe("copy and paste", () => {
  it("copies all of it: opacity, blending options and every effect, with the layer's name", () => {
    const copied = copyStyle(shape("Title", { opacity: 70, layerStyle: rich }));
    expect(copied).toEqual({ opacity: 70, layerStyle: rich, from: "Title" });
  });

  it("is a copy, not a reference: editing the source afterwards changes nothing that was copied or pasted", () => {
    const source = shape("Title", { layerStyle: structuredClone(rich) });
    const copied = copyStyle(source);
    const pasted = pastedStyle(copied, shape("b"));
    source.layerStyle!.strokes![0].color = "#000000";
    expect(copied.layerStyle!.strokes![0].color).toBe("#1d4ed8");
    expect(pasted.layerStyle!.strokes![0].color).toBe("#1d4ed8");
    // Nor do two layers pasted from it share anything.
    const other = pastedStyle(copied, shape("c"));
    expect(other.layerStyle).not.toBe(pasted.layerStyle);
    expect(other.layerStyle!.strokes).not.toBe(pasted.layerStyle!.strokes);
  });

  it("pastes in place of the target's own style, opacity included", () => {
    const target = shape("b", { opacity: 30, layerStyle: { outerGlow: defaultStyle("outerGlow"), blendMode: "screen" } });
    expect(pastedStyle(copyStyle(shape("a", { layerStyle: rich })), target)).toEqual({ opacity: undefined, layerStyle: rich });
  });

  it("gives an adjustment layer only the blend mode and opacity: it has no pixels to style", () => {
    const copied = copyStyle(shape("a", { opacity: 70, layerStyle: rich }));
    expect(pastedStyle(copied, adjustment("adj"))).toEqual({ opacity: 70, layerStyle: { blendMode: "multiply" } });
    expect(pastedStyle(copyStyle(shape("a", { layerStyle: { dropShadow: defaultStyle("dropShadow") } })), adjustment("adj"))).toEqual({ opacity: undefined, layerStyle: undefined });
  });
});

describe("clear", () => {
  it("leaves a plain layer: no effects, normal blending, fully opaque", () => {
    expect(CLEARED_STYLE).toEqual({ opacity: undefined, layerStyle: undefined });
    expect(styleChanges(null, [shape("a", { opacity: 50, layerStyle: rich })])).toEqual({ a: CLEARED_STYLE });
  });
});

describe("styleChanges", () => {
  it("patches every target, and leaves out the ones it wouldn't change", () => {
    const style = copyStyle(shape("src", { opacity: 70, layerStyle: rich }));
    const same = shape("same", { opacity: 70, layerStyle: structuredClone(rich) });
    const plain = shape("plain");
    const changes = styleChanges(style, [same, plain, adjustment("adj")]);
    expect(Object.keys(changes)).toEqual(["plain", "adj"]);
    expect(styleChanges(null, [plain])).toEqual({});
  });

  it("counts defaults written out as the same as left unset", () => {
    const style = copyStyle(shape("src"));
    expect(styleUnchanged(shape("a", { opacity: 100, layerStyle: { blendMode: "normal" } }), pastedStyle(style, shape("x")))).toBe(true);
  });
});
