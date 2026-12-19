import { describe, expect, it } from "vitest";
import type { DesignPath, LabelDesign, ShapeElement, VectorPath } from "../../types";
import { createBlankDesign } from "../defaults";
import { normalizeDesign } from "../storage";
import { BUILTIN_CONDITIONS } from "../color/press";
import { pdfParts } from "../export/files";
import { DEFAULT_EXPORT, exportsDielines, sanitizeSettings } from "../export/plan";
import { addInk, newInk } from "../spots/inks";
import { dielineDesign, dielinePlates, maxTotalInk, platesFor, processDesign } from "../spots/plates";
import { importSvg } from "../vector/importSvg";
import { PDF_CAPS, scenesToPdf } from "../vector/pdf";
import { buildScene, cropScene, pageScene, rectPath } from "../vector/scene";
import { sceneToSvg } from "../vector/svg";
import { designFrom } from "../vector/svgFiles";
import {
  DEFAULT_DIELINE,
  addDieline,
  bleedBox,
  bleedOverrun,
  dielineAlternate,
  dielineProblems,
  dielineSeparations,
  dielineStrokes,
  dielinesOf,
  hasDielines,
  nextDieline,
  normalizeDieline,
  setDieline,
  trimBox,
} from "./model";
import { dielineOps, dielineResources, pdfBox } from "./pdf";

const NONE = { style: "none" as const, width: 0, color: "#000000", radius: 0 };

const box: ShapeElement = { id: "box", name: "Box", type: "shape", x: 0, y: 0, width: 100, height: 50, rotation: 0, visible: true, fill: "#336699", border: NONE };

/** A 100 × 50 mm label, flooded with colour. */
const label = (extra: Partial<LabelDesign> = {}): LabelDesign => ({ ...createBlankDesign("Jar"), width: 100, height: 50, background: "#ffffff", border: NONE, elements: [box], ...extra });

/** The same with a cut 5 mm in from every edge. */
const cut = (settings = DEFAULT_DIELINE, path: VectorPath = rectPath(5, 5, 90, 40)) => addDieline(label(), path, settings, "cut").design;

const text = (parts: (Uint8Array | Blob)[]) => parts.map((p) => Array.from(p as Uint8Array, (b) => String.fromCharCode(b)).join("")).join("");

describe("a dieline", () => {
  it("is a path of the Paths panel, marked: CutContour, magenta, a hairline, overprinting, with bleed", () => {
    const design = cut();
    expect(design.paths).toHaveLength(1);
    expect(design.paths![0]).toMatchObject({ id: "cut", name: "Dieline", dieline: { name: "CutContour", color: "#ff00ff", bleed: 2 } });
    expect(design.paths![0].dieline!.width).toBeCloseTo(0.25 * (25.4 / 72), 3);
    expect(dielineStrokes(design)).toEqual([expect.objectContaining({ name: "CutContour", overprint: true, bleed: 2 })]);
    // Never a layer: the artwork is what it was.
    expect(design.elements).toEqual([box]);
    expect(processDesign(design)).toBe(design);
  });

  it("marks and releases a saved path, and saves the Work Path it is made from", () => {
    const work: DesignPath = { id: "w", name: "Work Path", work: true, path: rectPath(5, 5, 90, 40) };
    const marked = setDieline(label({ paths: [work] }), "w", DEFAULT_DIELINE, "Dieline");
    expect(marked.paths![0]).toMatchObject({ id: "w", name: "Dieline", dieline: { name: "CutContour" } });
    expect(marked.paths![0].work).toBeUndefined();
    const released = setDieline(marked, "w", null);
    expect(released.paths![0].dieline).toBeUndefined();
    expect(hasDielines(released)).toBe(false);
    expect(setDieline(marked, "nope", DEFAULT_DIELINE)).toBe(marked);
  });

  it("needs a line to cut along: an empty path waits for the pen", () => {
    const design = addDieline(label(), { subpaths: [] }).design;
    expect(design.paths).toHaveLength(1);
    expect(dielinesOf(design)).toEqual([]);
    // The next one takes after it all the same.
    expect(nextDieline(design).name).toBe("CutContour");
  });

  it("is read back from a save, with anything unusable put right", () => {
    expect(normalizeDieline({ name: "  Kiss\u0007Cut ", color: "red", width: 99, overprint: false, bleed: -3 })).toEqual({ name: "KissCut", color: "#ff00ff", width: 2, overprint: false });
    expect(normalizeDieline("CutContour")).toBeNull();
    const saved = normalizeDesign(JSON.parse(JSON.stringify(cut({ ...DEFAULT_DIELINE, name: "Thru-cut", bleed: 3 }))));
    expect(saved?.paths?.[0].dieline).toEqual({ ...DEFAULT_DIELINE, name: "Thru-cut", bleed: 3 });
    // The Work Path is temporary: never a dieline.
    const work = normalizeDesign({ ...JSON.parse(JSON.stringify(cut())), paths: [{ id: "w", name: "Work Path", work: true, path: rectPath(0, 0, 1, 1), dieline: DEFAULT_DIELINE }] });
    expect(work?.paths?.[0].dieline).toBeUndefined();
  });

  it("stands in as plain process colour: pure magenta is exactly that", () => {
    expect(dielineAlternate("#ff00ff")).toEqual([0, 1, 0, 0]);
    expect(dielineAlternate("#000000")).toEqual([0, 0, 0, 1]);
    expect(dielineAlternate("#00ffff")).toEqual([1, 0, 0, 0]);
  });
});

describe("trim and bleed", () => {
  it("are the cut's box, and that box grown by the bleed", () => {
    const design = cut();
    expect(trimBox(design)).toEqual({ x: 5, y: 5, width: 90, height: 40 });
    expect(bleedBox(design)).toEqual({ x: 3, y: 3, width: 94, height: 44 });
    expect(bleedOverrun(design)).toBeNull();
    expect(dielineProblems(design, dielinesOf(design)[0])).toEqual([]);
    expect(trimBox(label())).toBeNull();
  });

  it("say how far the bleed runs off a label cut at its own edge", () => {
    const design = cut(DEFAULT_DIELINE, rectPath(0, 0, 100, 50));
    expect(bleedOverrun(design)).toEqual({ left: 2, top: 2, right: 2, bottom: 2 });
    expect(dielineProblems(design, dielinesOf(design)[0]).join(" ")).toMatch(/bleed runs 2 mm off the label/);
    // Without bleed there is nothing to run off.
    const none = cut({ ...DEFAULT_DIELINE, bleed: 0 }, rectPath(0, 0, 100, 50));
    expect(bleedOverrun(none)).toBeNull();
    expect(dielineProblems(none, dielinesOf(none)[0])).toEqual([]);
  });

  it("flag what a finisher would send back: an open cut, a cut off the label, a name that is another plate's", () => {
    const open = cut(DEFAULT_DIELINE, { subpaths: [{ closed: false, op: "combine", points: [{ x: 10, y: 10 }, { x: 60, y: 10 }] }] });
    expect(dielineProblems(open, dielinesOf(open)[0]).join(" ")).toMatch(/open/);
    const off = cut(DEFAULT_DIELINE, rectPath(-5, 5, 90, 40));
    expect(dielineProblems(off, dielinesOf(off)[0]).join(" ")).toMatch(/cut runs off the label/);
    const magenta = cut({ ...DEFAULT_DIELINE, name: "Magenta" });
    expect(dielineProblems(magenta, dielinesOf(magenta)[0]).join(" ")).toMatch(/process plate/);
    const base = cut();
    const shared = addInk(base, { ...newInk(base), name: "cutcontour" });
    expect(dielineProblems(shared, dielinesOf(shared)[0]).join(" ")).toMatch(/spot ink is also called/);
  });
});

describe("a dieline in a vector export", () => {
  it("lies outside the artwork: over the scene, not in it", async () => {
    const scene = await buildScene(cut(), { number: 1 });
    expect(scene.dielines).toEqual([expect.objectContaining({ name: "CutContour", width: DEFAULT_DIELINE.width })]);
    expect(scene.trim).toEqual({ x: 5, y: 5, width: 90, height: 40 });
    expect(scene.bleed).toEqual({ x: 3, y: 3, width: 94, height: 44 });
    expect(JSON.stringify(scene.root)).not.toContain("ff00ff");
    expect(scene.report.vector).toBe(1);
    // Left out when asked, and with layers exported on their own.
    expect((await buildScene(cut(), { number: 1, noDielines: true })).dielines).toBeUndefined();
    const piece = cropScene(scene, 10, 10, 20, 20);
    expect(piece.dielines).toBeUndefined();
    expect(piece.trim).toBeUndefined();
  });

  it("is a layer named for its spot colour in an SVG, and comes back as a dieline", async () => {
    const design = { ...cut(), elements: [{ ...box, name: "CutContour" }] };
    const svg = sceneToSvg(await buildScene(design, { number: 1 }));
    const doc = new DOMParser().parseFromString(svg, "image/svg+xml");
    // The separation's name is the dieline's id, whatever a layer is called.
    const layer = doc.getElementById("CutContour")!;
    expect(layer.getAttribute("data-dieline")).toBe("true");
    expect(layer.getAttribute("data-spot-color")).toBe("CutContour");
    expect(layer.getAttribute("inkscape:label")).toBe("CutContour");
    expect(layer.getAttribute("data-overprint")).toBe("true");
    expect(layer.getAttribute("data-bleed")).toBe("2");
    expect(layer.parentElement).toBe(doc.documentElement);
    expect(doc.documentElement.lastElementChild).toBe(layer);
    const line = layer.querySelector("path")!;
    expect(line.getAttribute("fill")).toBe("none");
    expect(line.getAttribute("stroke")).toBe("#ff00ff");
    expect(Number(line.getAttribute("stroke-width"))).toBeCloseTo(0.0882, 4);
    expect(line.getAttribute("d")).toMatch(/^M5 5/);

    const back = importSvg(svg)!;
    expect(back.elements).toHaveLength(1);
    expect(back.dielines).toHaveLength(1);
    expect(back.dielines![0].dieline).toEqual(DEFAULT_DIELINE);
    const opened = designFrom(back, "Jar");
    expect(dielinesOf(opened)).toHaveLength(1);
    expect(trimBox(opened)).toEqual({ x: 5, y: 5, width: 90, height: 40 });
  });

  it("is a stroke in a Separation colour, overprinting, after everything else in a PDF", async () => {
    const scene = await buildScene(cut(), { number: 1, caps: PDF_CAPS });
    const pdf = text(await scenesToPdf([scene], { decode: async () => null }));
    expect(pdf).toContain("/ColorSpace << /CSdie1 [/Separation /CutContour /DeviceCMYK << /FunctionType 2 /Domain [0 1] /C0 [0 0 0 0] /C1 [0 1 0 0] /N 1 >>] >>");
    expect(pdf).toContain("/GSdie << /Type /ExtGState /OP true /op true /OPM 1 >>");
    expect(pdf).toMatch(/q\n\/GSdie gs\n\/CSdie1 CS 1 SCN 0\.0882 w 0 J 1 j \[\] 0 d\n5 5 m 95 5 l 95 45 l 5 45 l h\nS\nQ\n\nendstream/);
    // The artwork's own fill comes first, in its own colour.
    expect(pdf.indexOf("0.2 0.4 0.6 rg")).toBeLessThan(pdf.indexOf("/CSdie1 CS"));
    // 100 × 50 mm: the cut 5 mm in, the bleed 2 mm past it, in points from the bottom-left.
    expect(pdf).toContain("/BleedBox [8.504 8.504 274.961 133.228] /TrimBox [14.173 14.173 269.291 127.559]");
    // Without a dieline the file is as it always was.
    const plain = text(await scenesToPdf([await buildScene(label(), { number: 1, caps: PDF_CAPS })], { decode: async () => null }));
    expect(plain).not.toMatch(/Separation|TrimBox|GSdie/);
  });

  it("knocks out only when told to, and shares one separation between dielines of one name", () => {
    const strokes = dielineStrokes(addDieline(cut({ ...DEFAULT_DIELINE, overprint: false }), rectPath(20, 20, 10, 10), { ...DEFAULT_DIELINE, name: "cutcontour ", overprint: false }).design);
    const resources = dielineResources(strokes);
    expect(resources.colorSpaces).toHaveLength(1);
    expect(resources.states).toEqual([]);
    expect(dielineOps(strokes, resources)).not.toContain("gs");
    expect(dielineOps(strokes, resources).match(/\/CSdie1 CS 1 SCN/g)).toHaveLength(2);
  });

  it("is carried by every label of a print sheet, where the label lies", async () => {
    const scene = await buildScene(cut(), { number: 1 });
    const sheet = pageScene("Sheet", 210, 297, [
      { scene, x: 10, y: 10 },
      { scene, x: 10, y: 70 },
    ]);
    expect(sheet.dielines).toHaveLength(2);
    expect(sheet.dielines![1].path.subpaths[0].points[0]).toMatchObject({ x: 15, y: 75 });
    expect(sheet.trim).toBeUndefined();
  });
});

describe("a dieline over a page that is a picture", () => {
  const page = { width: 10, height: 5, widthMm: 100, heightMm: 50 };

  it("stays a path in its spot colour, with the page's trim and bleed boxes", () => {
    const design = cut();
    const body = text(pdfParts([{ ...page, jpeg: new Uint8Array(20).fill(0x41), dielines: dielineStrokes(design), trim: trimBox(design)!, bleed: bleedBox(design)! }]));
    expect(body).toContain("/MediaBox [0 0 283.465 141.732] /BleedBox [8.504 8.504 274.961 133.228] /TrimBox [14.173 14.173 269.291 127.559]");
    expect(body).toContain("/Resources << /XObject << /Im0 5 0 R >> /ColorSpace << /CSdie1 [/Separation /CutContour /DeviceCMYK");
    expect(body).toContain("/ExtGState << /GSdie << /Type /ExtGState /OP true /op true /OPM 1 >> >>");
    // The picture, then the cut in millimetres from the top-left corner.
    expect(body).toContain("q 283.465 0 0 141.732 0 0 cm /Im0 Do Q\nq 2.8346 0 0 -2.8346 0 141.732 cm\nq\n/GSdie gs\n/CSdie1 CS 1 SCN 0.0882 w");
    const length = Number(/4 0 obj\n<< \/Length (\d+) >>/.exec(body)![1]);
    const start = body.indexOf("stream\n", body.indexOf("4 0 obj")) + 7;
    expect(body.slice(start + length, start + length + 10)).toBe("\nendstream");
  });

  it("leaves a page without one exactly as it was", () => {
    const body = text(pdfParts([{ ...page, jpeg: new Uint8Array(20).fill(0x41) }]));
    expect(body).toContain("<< /Type /Page /Parent 2 0 R /MediaBox [0 0 283.465 141.732] /Resources << /XObject << /Im0 5 0 R >> >> /Contents 4 0 R >>");
    expect(body).toContain("q 283.465 0 0 141.732 0 0 cm /Im0 Do Q\nendstream");
  });

  it("writes boxes from the page's bottom-left corner, in points", () => {
    expect(pdfBox({ x: 0, y: 0, width: 25.4, height: 25.4 }, 50.8)).toBe("[0 72 72 144]");
  });
});

describe("a dieline in separations", () => {
  it("is a plate of its own after the inks': the cut alone, black on white", () => {
    const design = cut();
    const cuts = dielineSeparations([design, design]);
    expect(cuts).toHaveLength(1);
    const cmyk = BUILTIN_CONDITIONS.find((c) => c.space === "cmyk")!;
    const plates = [...platesFor([], cmyk, { intent: "relative", blackPoint: true, paper: false }), ...dielinePlates(cuts)];
    expect(plates.map((p) => p.name)).toEqual(["Cyan", "Magenta", "Yellow", "Black", "CutContour"]);
    expect(plates[4]).toMatchObject({ id: "dieline:cutcontour", kind: "dieline", alternate: [0, 1, 0, 0], screen: [255, 0, 255] });
    expect(plates[4].ink).toBeUndefined();

    const drawn = dielineDesign(design, "cutcontour");
    expect(drawn.background).toBe("#ffffff");
    expect(drawn.elements).toHaveLength(1);
    expect(drawn.elements[0]).toMatchObject({ type: "shape", shape: "path", fill: "none", x: 5, y: 5, width: 90, height: 40, border: { style: "solid", color: "#000000" } });
    expect(dielineDesign(design, "kisscut").elements).toEqual([]);
  });

  it("is where a knife goes, not ink: it adds nothing to the ink total", () => {
    const cmyk = BUILTIN_CONDITIONS.find((c) => c.space === "cmyk")!;
    const plates = [...platesFor([], cmyk, { intent: "relative", blackPoint: true, paper: false }), ...dielinePlates([DEFAULT_DIELINE])];
    const px = { cmyk: new Uint8Array([255, 0, 0, 0]), spots: [new Uint8Array([255])] };
    expect(maxTotalInk(px)).toBe(200);
    expect(maxTotalInk(px, plates)).toBe(100);
  });
});

describe("whether an export carries the dieline", () => {
  const job = { design: cut() };
  const settings = (over: Partial<typeof DEFAULT_EXPORT>) => ({ ...DEFAULT_EXPORT, ...over });

  it("does as a PDF or an SVG of the whole label or its sheets, unless switched off", () => {
    expect(DEFAULT_EXPORT.dieline).toBe(true);
    expect(exportsDielines(job, settings({ format: "pdf" }))).toBe(true);
    expect(exportsDielines(job, settings({ format: "svg" }))).toBe(true);
    expect(exportsDielines(job, settings({ format: "pdf", source: "sheet" }))).toBe(true);
    expect(exportsDielines(job, settings({ format: "pdf", dieline: false }))).toBe(false);
    expect(sanitizeSettings({ dieline: false }).dieline).toBe(false);
  });

  it("does not as a picture, as a piece of the label, or without a dieline", () => {
    expect(exportsDielines(job, settings({ format: "png" }))).toBe(false);
    expect(exportsDielines(job, settings({ format: "pdf", source: "selection" }))).toBe(false);
    expect(exportsDielines(job, settings({ format: "pdf", source: "slices" }))).toBe(false);
    expect(exportsDielines({ design: label() }, settings({ format: "pdf" }))).toBe(false);
  });
});
