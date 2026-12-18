import { describe, expect, it } from "vitest";
import { NO_BORDER } from "../defaults";
import type { AdjustmentElement, LabelDesign, LabelElement, SmartObjectElement } from "../../types";
import { beforeClip, clampSplit, fitOver, hasEdits, parseSource, plainLayer, sourceKey, ungraded, withLayerShown, withPlainLayers, withoutLayers } from "./compare";
import type { CompareSource } from "./compare";
import { compareOptions, sourceLabel } from "./options";

const base = { x: 0, y: 0, width: 10, height: 10, rotation: 0, visible: true };
const shape = (id: string, over: Partial<LabelElement> = {}): LabelElement => ({ ...base, id, type: "shape", name: id, fill: "#f00", border: { ...NO_BORDER }, ...over }) as LabelElement;
const image = (id: string, over: Partial<LabelElement> = {}): LabelElement => ({ ...base, id, type: "image", name: id, src: "data:image/png;base64,AAAA", ...over }) as LabelElement;
const adjustment = (id: string, kind: "invert" | "solidColor" = "invert"): AdjustmentElement =>
  ({ ...base, id, type: "adjustment", name: id, adjustment: kind === "invert" ? { kind } : { kind, color: "#00ff00" } }) as AdjustmentElement;
const smart = (id: string, over: Partial<SmartObjectElement> = {}): SmartObjectElement =>
  ({ ...base, id, type: "smart", name: id, sourceId: "s", filters: [{ id: "f", enabled: true, settings: { kind: "gaussianBlur", radius: 2 }, blendMode: "normal", opacity: 100 }], ...over }) as SmartObjectElement;
const design = (elements: LabelElement[], over: Partial<LabelDesign> = {}): LabelDesign => ({
  id: "d1",
  name: "Label",
  width: 100,
  height: 50,
  unit: "mm",
  background: "#ffffff",
  border: { ...NO_BORDER },
  fonts: [],
  elements,
  ...over,
});
const el = (d: LabelDesign, id: string) => d.elements.find((e) => e.id === id) as LabelElement;

describe("what the label is compared against", () => {
  it("goes into a picker value and back", () => {
    const all: CompareSource[] = [
      { kind: "original" },
      { kind: "withoutSelected" },
      { kind: "plainSelected" },
      { kind: "ungraded" },
      { kind: "history", id: 12 },
      { kind: "pin", id: "p:1" },
      { kind: "layer", id: "abc" },
      { kind: "design", id: "d2" },
    ];
    for (const s of all) expect(parseSource(sourceKey(s))).toEqual(s);
    expect(sourceKey({ kind: "history", id: 12 })).toBe("history:12");
    for (const bad of ["", "nonsense", "history:", "history:x", "layer:", "pin"]) expect(parseSource(bad)).toBeNull();
  });
});

describe("a before made from the label as it is", () => {
  it("switches the chosen layers off, and leaves the design alone when there is nothing to switch off", () => {
    const d = design([shape("a"), shape("b"), shape("c", { visible: false })]);
    const out = withoutLayers(d, ["b"]);
    expect(out.elements.map((e) => e.visible)).toEqual([true, false, false]);
    expect(el(out, "a")).toBe(el(d, "a"));
    expect(withoutLayers(d, ["c"])).toBe(d);
    expect(withoutLayers(d, [])).toBe(d);
  });

  it("takes filters, effects and styles off a layer but keeps how it sits in the picture", () => {
    const styled = image("photo", {
      opacity: 60,
      mask: { src: "data:image/png;base64,AAAA", pxWidth: 1, pxHeight: 1, enabled: true },
      layerStyle: { blendMode: "multiply", fillOpacity: 80, dropShadow: { enabled: true } as never, strokes: [{ enabled: true } as never] },
      effects: [{ kind: "brightness", value: 20 } as never],
    } as Partial<LabelElement>);
    expect(hasEdits(styled)).toBe(true);
    const plain = plainLayer(styled);
    expect(plain.layerStyle).toEqual({ blendMode: "multiply", fillOpacity: 80 });
    expect("effects" in plain && plain.effects).toBeUndefined();
    expect(plain).toMatchObject({ opacity: 60, mask: styled.mask, src: (styled as { src: string }).src });
    // A smart object's filters are switched off, not thrown away.
    const s = plainLayer(smart("so")) as SmartObjectElement;
    expect(s.filtersEnabled).toBe(false);
    expect(s.filters).toHaveLength(1);
    // Nothing done to it: the very same layer.
    const bare = shape("bare", { layerStyle: { blendMode: "screen" } });
    expect(hasEdits(bare)).toBe(false);
    expect(plainLayer(bare)).toBe(bare);
    expect(hasEdits(smart("off", { filtersEnabled: false }))).toBe(false);
  });

  it("makes only the chosen layers plain", () => {
    const d = design([smart("a"), smart("b")]);
    const out = withPlainLayers(d, ["b"]);
    expect((el(out, "a") as SmartObjectElement).filtersEnabled).toBeUndefined();
    expect((el(out, "b") as SmartObjectElement).filtersEnabled).toBe(false);
    expect(withPlainLayers(design([shape("x")]), ["x"]).elements[0]).toMatchObject({ id: "x" });
  });

  it("ungrades the whole label: adjustment layers off, fill layers kept, every layer plain", () => {
    const d = design([image("photo", { effects: [{ kind: "brightness", value: 20 } as never] } as Partial<LabelElement>), adjustment("fill", "solidColor"), adjustment("grade"), smart("so")]);
    const out = ungraded(d);
    expect(el(out, "grade").visible).toBe(false);
    expect(el(out, "fill").visible).toBe(true);
    expect((el(out, "so") as SmartObjectElement).filtersEnabled).toBe(false);
    expect("effects" in el(out, "photo") && (el(out, "photo") as { effects?: unknown }).effects).toBeUndefined();
    // Nothing to take away: the very same design, so "nothing differs" can be said.
    const clean = design([shape("a")]);
    expect(ungraded(clean)).toBe(clean);
  });

  it("shows another layer in place of the selected ones — out of a hidden group if need be", () => {
    const d = design([image("original", { visible: false, groupId: "g" }), image("retouched"), shape("frame")], {
      groups: [{ id: "g", name: "Backup", visible: false, collapsed: false }],
    });
    const out = withLayerShown(d, "original", ["retouched"]) as LabelDesign;
    expect(el(out, "original")).toMatchObject({ visible: true, groupId: undefined });
    expect(el(out, "retouched").visible).toBe(false);
    expect(el(out, "frame").visible).toBe(true);
    // Asked to stand in for itself: it just shows.
    expect(el(withLayerShown(d, "retouched", ["retouched"]) as LabelDesign, "retouched").visible).toBe(true);
    expect(withLayerShown(d, "gone", [])).toBeNull();
  });
});

describe("laying the before over the label", () => {
  it("lies exactly over a label of its own size, and fits a different one inside, centred", () => {
    expect(fitOver({ width: 100, height: 50 }, { width: 100, height: 50 })).toEqual({ scale: 1, x: 0, y: 0 });
    // Twice the size: half scale, no offset.
    expect(fitOver({ width: 200, height: 100 }, { width: 100, height: 50 })).toEqual({ scale: 0.5, x: 0, y: 0 });
    // A square over a wide label: as tall as the label, centred across it.
    expect(fitOver({ width: 50, height: 50 }, { width: 100, height: 50 })).toEqual({ scale: 1, x: 25, y: 0 });
  });

  it("cuts the before off at the divider, on its own side", () => {
    const s = { view: "split" as const, split: 0.25, orientation: "vertical" as const, swapped: false };
    expect(beforeClip(s)).toBe("inset(0 75% 0 0)");
    expect(beforeClip({ ...s, swapped: true })).toBe("inset(0 0 0 25%)");
    expect(beforeClip({ ...s, orientation: "horizontal" })).toBe("inset(0 0 75% 0)");
    expect(beforeClip({ ...s, orientation: "horizontal", swapped: true })).toBe("inset(25% 0 0 0)");
    // The whole label before: nothing is cut.
    expect(beforeClip({ ...s, view: "before" })).toBeUndefined();
  });

  it("keeps the divider where it can be caught", () => {
    expect(clampSplit(-1)).toBe(0.02);
    expect(clampSplit(2)).toBe(0.98);
    expect(clampSplit(Number.NaN)).toBe(0.5);
  });
});

describe("the Compare with list", () => {
  const input = {
    design: design([image("Original", { visible: false }), image("Retouch"), adjustment("Curves")]),
    others: [{ id: "d2", name: "Mockup" }],
    selected: ["Retouch"],
    pins: [{ id: "p1", at: new Date(2026, 0, 5, 14, 3, 22).getTime(), design: design([]) }],
    history: {
      items: [
        { id: 1, label: "Open", designId: null, at: 0 },
        { id: 2, label: "Brush Tool", designId: "d1", at: 0 },
        { id: 3, label: "Curves", designId: "d1", at: 0 },
      ],
      cursor: 2,
    },
  };

  it("offers the document, layers, every history step (newest first), other layers and other documents", () => {
    const groups = compareOptions(input);
    expect(groups.map((g) => g.label)).toEqual(["This document", "Layers", "A step of the history", "Another layer, in place of the selected ones", "Another open document"]);
    expect(groups[0].options.map((o) => o.value)).toEqual(["original", "pin:p1"]);
    expect(groups[0].options[1].label).toMatch(/^Pinned at /);
    expect(groups[1].options.map((o) => o.value)).toEqual(["withoutSelected", "plainSelected", "ungraded"]);
    expect(groups[2].options.map((o) => o.value)).toEqual(["history:3", "history:2", "history:1"]);
    expect(groups[2].options[0].label).toMatch(/^Step 2: Curves \(now\)/);
    expect(groups[2].options[2].label).toMatch(/^Start of history \(Open\)/);
    // Not the selected layer, nor adjustment layers (they paint nothing); a hidden one says so.
    expect(groups[3].options).toEqual([{ value: "layer:Original", label: "Original (hidden)" }]);
    expect(groups[4].options).toEqual([{ value: "design:d2", label: "Mockup" }]);
  });

  it("leaves out what there is none of", () => {
    const groups = compareOptions({ ...input, design: design([adjustment("Curves")]), others: [], pins: [] });
    expect(groups.map((g) => g.label)).toEqual(["This document", "Layers", "A step of the history"]);
  });

  it("names the choice for the canvas", () => {
    const name = (s: CompareSource) => sourceLabel(s, input);
    expect(name({ kind: "original" })).toBe("As opened");
    expect(name({ kind: "withoutSelected" })).toBe('without "Retouch"');
    expect(name({ kind: "plainSelected" })).toBe('"Retouch" unedited');
    expect(name({ kind: "ungraded" })).toBe("no adjustments, filters or effects");
    expect(name({ kind: "layer", id: "Original" })).toBe('layer "Original"');
    expect(name({ kind: "design", id: "d2" })).toBe('document "Mockup"');
    expect(name({ kind: "history", id: 2 })).toBe("Step 1: Brush Tool");
    expect(name({ kind: "history", id: 99 })).toBe("a history step");
    expect(name({ kind: "pin", id: "p1" })).toMatch(/^Pinned at /);
    expect(sourceLabel({ kind: "withoutSelected" }, { ...input, selected: ["Retouch", "Curves"] })).toBe("without 2 layers");
    expect(sourceLabel({ kind: "withoutSelected" }, { ...input, selected: [] })).toBe("Without the selected layers");
  });
});
