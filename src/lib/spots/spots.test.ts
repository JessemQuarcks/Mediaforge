import { describe, expect, it } from "vitest";
import type { LabelDesign, LabelElement, ShapeElement, TextElement } from "../../types";
import { createBlankDesign, createElement } from "../defaults";
import { normalizeDesign } from "../storage";
import { BUILTIN_CONDITIONS } from "../color/press";
import {
  addInk,
  assignSpot,
  clashingNames,
  freeInkName,
  inkUses,
  newInk,
  normalizeSpots,
  overprints,
  removeInk,
  tintColor,
  updateInk,
  usedInks,
  usedInksOf,
  withSpot,
} from "./inks";
import { inkFromPixels, inksAt, interleave, maxTotalInk, plateArea, platesFor, processDesign, simulatePlates, spotDesign } from "./plates";

const shape = (design: LabelDesign, patch: Partial<ShapeElement> = {}): ShapeElement => ({ ...(createElement("shape", design) as ShapeElement), fill: "#336699", ...patch });
const text = (design: LabelDesign): TextElement => createElement("text", design) as TextElement;

/** A design with a Pantone-ish red and a varnish, and three layers: a box, a word over it and a picture. */
const setup = () => {
  let design = createBlankDesign("Jar");
  const red = { ...newInk(design, "spot"), name: "PANTONE 186 C", color: "#c8102e" };
  design = addInk(design, red);
  const varnish = newInk(design, "varnish");
  design = addInk(design, varnish);
  const box = shape(design, { name: "Box", border: { style: "solid", width: 1, color: "#000000", radius: 0 } });
  const word = text(design);
  const picture = { ...createElement("image", design), name: "Photo" } as LabelElement;
  design = { ...design, elements: [box, word, picture] };
  return { design, red, varnish, box, word, picture };
};

describe("spot inks", () => {
  it("names new inks so they don't clash", () => {
    const { design } = setup();
    expect(freeInkName(design, "Varnish")).toBe("Varnish 2");
    expect(freeInkName(design, "Gold")).toBe("Gold");
    expect(clashingNames({ spotInks: [...design.spotInks!, { ...design.spotInks![0], id: "x", name: " pantone 186 c " }] })).toEqual(new Set(["pantone 186 c"]));
    // A process plate's name is taken.
    expect(clashingNames({ spotInks: [{ id: "c", name: "Cyan", color: "#00ffff", kind: "spot" }] }).size).toBe(1);
  });

  it("overprints varnish and white, and knocks out colours and metallics, unless told otherwise", () => {
    expect(overprints({ kind: "varnish" })).toBe(true);
    expect(overprints({ kind: "white" })).toBe(true);
    expect(overprints({ kind: "spot" })).toBe(false);
    expect(overprints({ kind: "metallic" })).toBe(false);
    expect(overprints({ kind: "spot", overprint: true })).toBe(true);
  });

  it("tints toward paper white", () => {
    expect(tintColor("#c8102e", 100)).toBe("#c8102e");
    expect(tintColor("#000000", 50)).toBe("#808080");
    expect(tintColor("#c8102e", 0)).toBe("#ffffff");
  });

  it("repaints what an ink is given: a shape's fill, its stroke, or a text layer's colour", () => {
    const { design, red, varnish, box, word } = setup();
    let next = assignSpot(design, [box.id], "fill", red.id, 50);
    let b = next.elements[0] as ShapeElement;
    expect(b.spots).toEqual([{ inkId: red.id, part: "fill", tint: 50 }]);
    expect(b.fill).toBe(tintColor(red.color, 50));
    expect(b.border.color).toBe("#000000");

    next = assignSpot(next, [box.id], "stroke", varnish.id);
    b = next.elements[0] as ShapeElement;
    expect(b.spots).toHaveLength(2);
    expect(b.border.color).toBe(varnish.color);

    // The whole layer replaces its parts.
    next = assignSpot(next, [box.id], "layer", red.id);
    b = next.elements[0] as ShapeElement;
    expect(b.spots).toEqual([{ inkId: red.id, part: "layer" }]);

    next = assignSpot(next, [word.id], "layer", red.id);
    expect((next.elements[1] as TextElement).typography.color).toBe(red.color);
    // Text has no fill of its own to put in an ink.
    expect(assignSpot(next, [word.id], "fill", red.id)).toBe(next);
  });

  it("takes a part back out of its ink", () => {
    const { design, red, box } = setup();
    const next = assignSpot(assignSpot(design, [box.id], "fill", red.id), [box.id], "fill", null);
    expect(next.elements[0].spots).toBeUndefined();
    expect(withSpot(next.elements[0], "layer", null)).toEqual(next.elements[0]);
    // Taking one part out leaves the other.
    const both = assignSpot(assignSpot(design, [box.id], "fill", red.id), [box.id], "stroke", red.id);
    expect(assignSpot(both, [box.id], "stroke", null).elements[0].spots).toEqual([{ inkId: red.id, part: "fill" }]);
    expect(assignSpot(both, [box.id], "layer", null).elements[0].spots).toHaveLength(2);
  });

  it("repaints every layer in an ink when its colour changes", () => {
    const { design, red, box, word } = setup();
    let next = assignSpot(assignSpot(design, [box.id], "fill", red.id, 40), [word.id], "layer", red.id);
    next = updateInk(next, red.id, { color: "#0000ff" });
    expect((next.elements[0] as ShapeElement).fill).toBe(tintColor("#0000ff", 40));
    expect((next.elements[1] as TextElement).typography.color).toBe("#0000ff");
    // Saying the kind's own default again leaves it unset.
    expect(updateInk(next, red.id, { overprint: false }).spotInks![0].overprint).toBeUndefined();
    expect(updateInk(next, red.id, { overprint: true }).spotInks![0].overprint).toBe(true);
  });

  it("lists who uses an ink, top of the stack first", () => {
    const { design, red, varnish, box, word, picture } = setup();
    let next = assignSpot(design, [box.id], "fill", red.id, 30);
    next = assignSpot(next, [word.id], "layer", red.id);
    next = assignSpot(next, [picture.id], "layer", varnish.id);
    expect(inkUses(next, red.id).map((u) => [u.element.id, u.part, u.tint])).toEqual([
      [word.id, "layer", 100],
      [box.id, "fill", 30],
    ]);
    expect(inkUses(next, varnish.id).map((u) => u.element.id)).toEqual([picture.id]);
    expect(usedInks(next).map((i) => i.id)).toEqual([red.id, varnish.id]);
    expect(usedInks(design)).toEqual([]);
  });

  it("puts layers back in process colour when their ink is deleted", () => {
    const { design, red, varnish, box } = setup();
    const next = removeInk(assignSpot(design, [box.id], "fill", red.id), red.id);
    expect(next.spotInks!.map((i) => i.id)).toEqual([varnish.id]);
    expect(next.elements[0].spots).toBeUndefined();
    // The colour it showed stays.
    expect((next.elements[0] as ShapeElement).fill).toBe(red.color);
    expect(removeInk(next, varnish.id).spotInks).toBeUndefined();
  });

  it("merges inks of one name across designs", () => {
    const a = setup();
    const b = setup();
    const da = assignSpot(a.design, [a.box.id], "fill", a.red.id);
    const db = assignSpot(b.design, [b.box.id], "fill", b.red.id);
    expect(usedInksOf([da, db]).map((i) => i.name)).toEqual(["PANTONE 186 C"]);
  });

  it("survives a save and load, dropping what can't be right", () => {
    const { design, red, box, word } = setup();
    const next = assignSpot(assignSpot(design, [box.id], "fill", red.id, 25), [word.id], "layer", red.id);
    const back = normalizeDesign(JSON.parse(JSON.stringify(next)))!;
    expect(back.spotInks).toEqual(next.spotInks);
    expect(back.elements[0].spots).toEqual([{ inkId: red.id, part: "fill", tint: 25 }]);
    expect(back.elements[1].spots).toEqual([{ inkId: red.id, part: "layer" }]);

    // An ink that isn't there, a part a text layer hasn't, a second fill, a layer with parts.
    const broken = JSON.parse(JSON.stringify(next));
    broken.elements[0].spots.push({ inkId: "gone", part: "stroke" }, { inkId: red.id, part: "fill" });
    broken.elements[1].spots = [{ inkId: red.id, part: "fill" }];
    broken.spotInks.push({ id: 7, name: 3, color: "red", kind: "glitter" });
    const fixed = normalizeDesign(broken)!;
    expect(fixed.elements[0].spots).toEqual([{ inkId: red.id, part: "fill", tint: 25 }]);
    expect(fixed.elements[1].spots).toBeUndefined();
    expect(fixed.spotInks).toHaveLength(3);
    expect(fixed.spotInks![2]).toMatchObject({ kind: "spot", color: "#e4002b" });
    expect(normalizeSpots([{ inkId: "a", part: "layer" }, { inkId: "b", part: "fill" }], "shape")).toEqual([{ inkId: "a", part: "layer" }]);
  });
});

describe("plates", () => {
  const condition = BUILTIN_CONDITIONS[0];
  const settings = { intent: "relative" as const, blackPoint: true, paper: false };

  it("are the four process inks, then each spot ink with its process stand-in", () => {
    const { design } = setup();
    const plates = platesFor(design.spotInks!, condition, settings);
    expect(plates.map((p) => p.name)).toEqual(["Cyan", "Magenta", "Yellow", "Black", "PANTONE 186 C", "Varnish"]);
    expect(plates[0].alternate).toEqual([1, 0, 0, 0]);
    const red = plates[4];
    expect(red.screen).toEqual([0xc8, 0x10, 0x2e]);
    // A strong red: mostly magenta and yellow.
    expect(red.alternate[1]).toBeGreaterThan(0.8);
    expect(red.alternate[2]).toBeGreaterThan(0.6);
    expect(red.alternate[0]).toBeLessThan(0.2);
  });

  it("knock a spot part out of process, or leave an overprinting one out", () => {
    const { design, red, varnish, box, word, picture } = setup();
    let next = assignSpot(design, [box.id], "fill", red.id);
    next = assignSpot(next, [box.id], "stroke", varnish.id);
    next = assignSpot(next, [word.id], "layer", red.id);
    next = assignSpot(next, [picture.id], "layer", varnish.id);
    const process = processDesign(next);
    const [b, w, p] = process.elements as [ShapeElement, TextElement, LabelElement];
    expect(b.fill).toBe("#ffffff");
    expect(b.border.style).toBe("none");
    expect(w.layerStyle?.colorOverlay).toMatchObject({ enabled: true, color: "#ffffff", opacity: 100 });
    expect(p.visible).toBe(false);
    // Nothing in an ink: the design itself.
    expect(processDesign(design)).toBe(design);
  });

  it("draw one ink's parts grey for their tint, under white knockouts", () => {
    const { design, red, varnish, box, word, picture } = setup();
    let next = assignSpot(design, [box.id], "fill", red.id, 60);
    next = assignSpot(next, [picture.id], "layer", red.id, 50);
    next = assignSpot(next, [word.id], "layer", varnish.id);
    const plate = spotDesign(next, "pantone 186 c");
    const [b, w, p] = plate.elements as [ShapeElement, TextElement, LabelElement];
    expect(plate.background).toBe("#ffffff");
    expect(b.fill).toBe("#666666");
    // Its stroke is process colour: it knocks the ink out where it runs.
    expect(b.border.color).toBe("#ffffff");
    expect(b.layerStyle).toBeUndefined();
    // The varnish overprints: it isn't in the red's way.
    expect(w.visible).toBe(false);
    // A picture is a monotone at its tint.
    expect(p.opacity).toBe(50);

    const varnishPlate = spotDesign(next, "varnish");
    expect((varnishPlate.elements[1] as TextElement).layerStyle?.colorOverlay?.color).toBe("#000000");
    // The red knocks out: white where it lies under the varnish... and over it.
    expect((varnishPlate.elements[0] as ShapeElement).layerStyle?.colorOverlay?.color).toBe("#ffffff");
  });

  it("read ink from pixels, on paper white", () => {
    const px = new Uint8ClampedArray([255, 255, 255, 255, 0, 0, 0, 255, 128, 128, 128, 255, 0, 0, 0, 0, 0, 0, 0, 128]);
    expect(Array.from(inkFromPixels(px))).toEqual([0, 255, 127, 0, 128]);
  });

  it("interleave process and spot bytes as DeviceN holds them", () => {
    const cmyk = new Uint8Array([1, 2, 3, 4, 5, 6, 7, 8]);
    expect(Array.from(interleave(cmyk, [new Uint8Array([9, 10]), new Uint8Array([11, 12])]))).toEqual([1, 2, 3, 4, 9, 11, 5, 6, 7, 8, 10, 12]);
  });

  it("show printed one over another, each switched off on its own", () => {
    const { design } = setup();
    const plates = platesFor(design.spotInks!, condition, settings);
    const px = { cmyk: new Uint8Array([0, 0, 0, 0, 0, 0, 0, 255, 0, 0, 0, 0]), spots: [new Uint8Array([255, 0, 0]), new Uint8Array([0, 0, 255])] };
    const all = new Set(plates.map((p) => p.id));
    const out = simulatePlates(px, plates, all, condition);
    // Solid red on paper is the ink's own colour.
    expect(Array.from(out.slice(0, 3))).toEqual([0xc8, 0x10, 0x2e]);
    // Black is dark.
    expect(out[4]).toBeLessThan(60);
    // Varnish shows a little over white paper.
    expect(out[8]).toBeLessThan(255);
    expect(out[8]).toBeGreaterThan(220);
    // Red off: white paper.
    const noRed = simulatePlates(px, plates, new Set([...all].filter((id) => id !== plates[4].id)), condition);
    expect(Array.from(noRed.slice(0, 3))).toEqual([255, 255, 255]);
    expect(inksAt(px, plates, 1)).toEqual([0, 0, 0, 100, 0, 0]);
    expect(maxTotalInk(px)).toBe(100);
    expect(plateArea(px.spots[0])).toBeCloseTo(33.3, 1);
  });
});
