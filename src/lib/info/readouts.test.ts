import { describe, expect, it } from "vitest";
import { BUILTIN_CONDITIONS } from "../color/press";
import { prover } from "../color/proof";
import { defaultWorkspace, groupOf, normalizeWorkspace } from "../workspace";
import type { InkContext } from "./readouts";
import { DEFAULT_INFO_PANEL, colorReadout, documentPixels, formatLength, grayInk, measureInfo, mmTo, normalizeInfoPanel, pixelAt, plainCmyk, rgbToHsb, shownUnit } from "./readouts";
import { getInfoGesture, setInfoGesture } from "./store";

const values = (r: { rows: { label: string; value: string }[] }) => Object.fromEntries(r.rows.map((row) => [row.label, row.value]));

describe("colour readouts", () => {
  it("reads a pixel as RGB, as a web colour and as HSB", () => {
    expect(values(colorReadout("rgb", [255, 128, 0]))).toEqual({ R: "255", G: "128", B: "0" });
    expect(values(colorReadout("actual", [12, 34, 56]))).toEqual({ R: "12", G: "34", B: "56" });
    expect(values(colorReadout("web", [255, 128, 0]))).toEqual({ R: "FF", G: "80", B: "00", "#": "FF8000" });
    expect(values(colorReadout("hsb", [255, 0, 0]))).toEqual({ H: "0°", S: "100%", B: "100%" });
    expect(rgbToHsb([0, 0, 255])).toEqual([240, 100, 100]);
    expect(rgbToHsb([128, 128, 128])).toEqual([0, 0, 50]);
  });

  it("reads Lab and greys", () => {
    expect(values(colorReadout("lab", [255, 255, 255]))).toEqual({ L: "100", a: "0", b: "0" });
    expect(values(colorReadout("lab", [0, 0, 0]))).toEqual({ L: "0", a: "0", b: "0" });
    expect(values(colorReadout("grayscale", [255, 255, 255]))).toEqual({ K: "0%" });
    expect(values(colorReadout("grayscale", [0, 0, 0]))).toEqual({ K: "100%" });
    expect(grayInk([128, 128, 128])).toBe(50);
  });

  it("shows a greyscale document's own colour as one ink", () => {
    expect(values(colorReadout("actual", [0, 0, 0], { grayscale: true }))).toEqual({ K: "100%" });
    // Asked for by name, RGB is still RGB.
    expect(values(colorReadout("rgb", [0, 0, 0], { grayscale: true }))).toEqual({ R: "0", G: "0", B: "0" });
  });

  it("separates into inks without a print condition", () => {
    expect(plainCmyk([255, 0, 0])).toEqual([0, 1, 1, 0]);
    expect(plainCmyk([0, 0, 0])).toEqual([0, 0, 0, 1]);
    expect(values(colorReadout("cmyk", [255, 255, 255]))).toEqual({ C: "0%", M: "0%", Y: "0%", K: "0%" });
    expect(values(colorReadout("cmyk", [255, 0, 0]))).toEqual({ C: "0%", M: "100%", Y: "100%", K: "0%" });
    expect(values(colorReadout("totalInk", [255, 0, 0]))).toEqual({ "Σ": "200%" });
  });

  it("asks the print condition for inks, and flags what won't print", () => {
    const condition = BUILTIN_CONDITIONS.find((c) => c.space === "cmyk")!;
    const ink: InkContext = { proof: prover(condition, { intent: "relative", blackPoint: true, paper: false }), space: condition.space, tolerance: condition.tolerance };
    const white = colorReadout("cmyk", [255, 255, 255], { ink });
    expect(white.rows.map((r) => r.label)).toEqual(["C", "M", "Y", "K"]);
    expect(white.rows.every((r) => /^\d+%$/.test(r.value))).toBe(true);
    expect(white.outOfGamut).toBe(false);
    // The purest screen green is outside any press's gamut.
    expect(colorReadout("cmyk", [0, 255, 0], { ink }).outOfGamut).toBe(true);
    expect(colorReadout("totalInk", [0, 0, 0], { ink }).rows[0].value).toMatch(/^\d+%$/);
    // The proof colour is what the press gives back: a real pixel.
    const proof = colorReadout("proof", [0, 255, 0], { ink });
    expect(proof.rows.map((r) => r.label)).toEqual(["R", "G", "B"]);
    expect(proof.rows.every((r) => Number(r.value) >= 0 && Number(r.value) <= 255)).toBe(true);
    expect(values(proof)).not.toEqual({ R: "0", G: "255", B: "0" });
  });

  it("keeps its rows, empty, when there is no pixel", () => {
    expect(colorReadout("cmyk", null)).toEqual({ rows: ["C", "M", "Y", "K"].map((label) => ({ label, value: "" })), outOfGamut: false });
  });

  it("finds the pixel under a point given in mm", () => {
    const data = new Uint8ClampedArray(2 * 1 * 4);
    data.set([10, 20, 30, 255, 40, 50, 60, 0]);
    const img = { width: 2, height: 1, data, pxPerMm: 0.5 };
    expect(pixelAt(img, { x: 1, y: 1 })).toEqual([10, 20, 30]);
    // Clear pixels, points off the picture and no pointer at all read as nothing.
    expect(pixelAt(img, { x: 3, y: 1 })).toBeNull();
    expect(pixelAt(img, { x: -1, y: 0 })).toBeNull();
    expect(pixelAt(img, { x: 9, y: 0 })).toBeNull();
    expect(pixelAt(img, null)).toBeNull();
    expect(pixelAt(null, { x: 0, y: 0 })).toBeNull();
  });
});

describe("units", () => {
  it("converts label mm, pixels at the document's resolution", () => {
    expect(mmTo(25.4, "in", 300)).toBeCloseTo(1);
    expect(mmTo(25.4, "pt", 300)).toBeCloseTo(72);
    expect(mmTo(25.4, "px", 300)).toBeCloseTo(300);
    expect(mmTo(25, "cm", 300)).toBe(2.5);
    expect(formatLength(12.345, "mm", 300)).toBe("12.35");
    expect(formatLength(25.4, "px", 300)).toBe("300");
    expect(formatLength(-0.0001, "mm", 300)).toBe("0");
  });

  it("follows the document's ruler unit unless told otherwise", () => {
    expect(shownUnit("document", "cm")).toBe("cm");
    expect(shownUnit("px", "cm")).toBe("px");
  });

  it("weighs the document flattened", () => {
    expect(documentPixels({ width: 25.4, height: 50.8, resolution: 100 })).toEqual({ width: 100, height: 200, ppi: 100, bytes: 100 * 200 * 3 });
    expect(documentPixels({ width: 25.4, height: 25.4, resolution: 100, colorMode: { model: "grayscale", depth: 16 } }).bytes).toBe(100 * 100 * 2);
  });
});

describe("measurements", () => {
  it("reads a line: where it starts, how far it runs, its angle and length", () => {
    expect(measureInfo({ a: { x: 10, y: 10 }, b: { x: 40, y: 50 } })).toEqual({ x: 10, y: 10, width: 30, height: 40, length: 50, angle: expect.closeTo(-53.13, 2) });
    // Up the screen is a positive angle; leftwards a negative width.
    expect(measureInfo({ a: { x: 10, y: 10 }, b: { x: 0, y: 0 } })).toMatchObject({ width: -10, height: -10, angle: 135 });
  });

  it("reads a protractor: both lengths and the angle between them", () => {
    expect(measureInfo({ a: { x: 0, y: 0 }, b: { x: 10, y: 0 }, c: { x: 0, y: 20 } })).toMatchObject({ length: 10, length2: 20, angle: 90 });
  });
});

describe("the panel's options", () => {
  it("fall back to the defaults, field by field", () => {
    expect(normalizeInfoPanel(null)).toEqual(DEFAULT_INFO_PANEL);
    expect(normalizeInfoPanel({ first: "lab", second: "nonsense", unit: "px", showLayer: false, status: { zoom: true, bogus: true } })).toEqual({
      ...DEFAULT_INFO_PANEL,
      first: "lab",
      unit: "px",
      showLayer: false,
      status: { ...DEFAULT_INFO_PANEL.status, zoom: true },
    });
  });

  it("are kept with the workspace", () => {
    expect(defaultWorkspace().infoPanel).toEqual(DEFAULT_INFO_PANEL);
    expect(normalizeWorkspace({ infoPanel: { second: "hsb" } }).infoPanel.second).toBe("hsb");
  });
});

describe("where the panel sits", () => {
  it("starts as a tab behind the Navigator", () => {
    const ws = defaultWorkspace();
    expect(groupOf(ws, "navigator")).toEqual(["navigator", "info"]);
    expect(ws.panels.info.visible).toBe(true);
  });

  it("joins the Navigator in an arrangement saved before there was an Info panel", () => {
    const old = JSON.parse(JSON.stringify(defaultWorkspace()));
    delete old.panels.info;
    old.panels.navigator = { ...old.panels.navigator, group: null, dock: "left", placement: "icon" };
    old.panelOrder = old.panelOrder.filter((id: string) => id !== "info");
    const ws = normalizeWorkspace(old);
    expect(groupOf(ws, "navigator")).toEqual(["navigator", "info"]);
    expect(ws.panels.info).toMatchObject({ dock: "left", placement: "icon", visible: true });
    expect(ws.panelOrder.indexOf("info")).toBe(ws.panelOrder.indexOf("navigator") + 1);
  });
});

describe("what a drag reports", () => {
  it("shows the tool that spoke last, and forgets it when it lets go", () => {
    expect(getInfoGesture()).toBeNull();
    setInfoGesture("a", { kind: "move", dx: 1, dy: 2 });
    setInfoGesture("b", { kind: "box", x: 0, y: 0, width: 5, height: 6 });
    expect(getInfoGesture()).toEqual({ kind: "box", x: 0, y: 0, width: 5, height: 6 });
    setInfoGesture("b", null);
    expect(getInfoGesture()).toEqual({ kind: "move", dx: 1, dy: 2 });
    setInfoGesture("a", null);
    expect(getInfoGesture()).toBeNull();
  });
});
