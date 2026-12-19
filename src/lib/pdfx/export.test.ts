import { beforeEach, describe, expect, it } from "vitest";
import type { LabelDesign, LabelElement, ShapeElement, TextElement } from "../../types";
import { DEFAULT_TYPOGRAPHY, createBlankDesign } from "../defaults";
import { iccCondition } from "../color/icc";
import { BUILTIN_CONDITIONS } from "../color/press";
import { writeProfile } from "../color/writeProfile";
import { DEFAULT_DIELINE, addDieline } from "../dieline/model";
import type { ExportJob, ExportSettings } from "../export/plan";
import { DEFAULT_EXPORT } from "../export/plan";
import { ExportError, estimateExport, runArtboardExport, runExport } from "../export/render";
import { rectPath } from "../vector/scene";
import { __resetFontBook } from "./fonts";
import { DEFAULT_PDFX } from "./settings";
import { fontDataUrl, testFont } from "./testFont";

/**
 * A PDF/X-4 export end to end, as the Export dialog runs it: the design in,
 * the file's bytes out. (No canvas here, so nothing is a picture: what is
 * tested is everything that stays vectors and type.)
 */

const NONE = { style: "none" as const, width: 0, color: "#000000", radius: 0 };
const box: ShapeElement = { id: "box", name: "Box", type: "shape", x: -5, y: 0, width: 40, height: 50, rotation: 0, visible: true, fill: "#1d4e89", border: NONE };
const title: TextElement = {
  id: "t",
  name: "Title",
  type: "text",
  textMode: "point",
  x: 40,
  y: 10,
  width: 50,
  height: 10,
  rotation: 0,
  visible: true,
  text: "Lime Juice",
  typography: { ...DEFAULT_TYPOGRAPHY, fontFamily: "Test Sans, sans-serif", fontSize: 12, color: "#000000" },
};
const design = (extra: Partial<LabelDesign> = {}, elements: LabelElement[] = [box, title]): LabelDesign => ({
  ...createBlankDesign("Jar"),
  width: 100,
  height: 50,
  background: "#fff3d6",
  border: NONE,
  elements,
  fonts: [{ id: "f1", family: "Test Sans", src: fontDataUrl(testFont()), weight: "normal", style: "normal" }],
  ...extra,
});

const color = { condition: BUILTIN_CONDITIONS[0], settings: { intent: "relative" as const, blackPoint: true, paper: false } };
const job = (d = design(), over: Partial<ExportJob> = {}): ExportJob => ({ design: d, number: 1, print: { startNumber: 1, count: 3, gap: 4 }, selection: null, layerIds: [], color, ...over });
const settings = (pdfx: Partial<ExportSettings["pdfx"]> = {}, over: Partial<ExportSettings> = {}): ExportSettings => ({ ...DEFAULT_EXPORT, format: "pdf", pdfx: { ...DEFAULT_PDFX, enabled: true, ...pdfx }, ...over });

const textOf = (blob: Blob) =>
  new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(Array.from(new Uint8Array(reader.result as ArrayBuffer), (b) => String.fromCharCode(b)).join(""));
    reader.onerror = () => reject(reader.error);
    reader.readAsArrayBuffer(blob);
  });

beforeEach(() => __resetFontBook());

describe("exporting a PDF/X-4", () => {
  it("writes the label on its page: bleed, marks, embedded type, the profile, and what it conforms to", async () => {
    const result = await runExport(job(), settings({ bleed: 3, marks: { crop: true, bleed: false, registration: true, colorBars: false } }));
    expect(result).toMatchObject({ filename: "Jar.pdf", pages: 1 });
    expect(result.blob.type).toBe("application/pdf");
    const pdf = await textOf(result.blob);
    expect(pdf.startsWith("%PDF-1.6\n")).toBe(true);
    expect(pdf).toContain("/S /GTS_PDFX /OutputConditionIdentifier (Custom)");
    expect(pdf).toContain("/GTS_PDFXVersion (PDF/X-4)");
    expect(pdf).toContain("<pdfxid:GTS_PDFXVersion>PDF/X-4</pdfxid:GTS_PDFXVersion>");
    expect(pdf).toMatch(/\/ID \[<[0-9A-F]{32}> <[0-9A-F]{32}>\]/);
    // 100 × 50 mm, 3 mm bleed, an 8 mm band for the marks.
    expect(pdf).toContain("/MediaBox [0 0 345.8268 204.0945] /BleedBox [22.677 22.677 323.15 181.417] /TrimBox [31.181 31.181 314.646 172.913]");
    expect(pdf).toContain("/BaseFont /TestSans-Regular /Encoding /Identity-H");
    expect(pdf).toContain("[/Separation /All /DeviceCMYK");
    expect(pdf).not.toContain("DeviceRGB");
    expect(pdf).not.toContain("Helvetica");
    // Black type in black ink alone; switched off, it is built from four.
    expect(pdf).toContain("0 0 0 1 k\nBT");
    const rich = await textOf((await runExport(job(), settings({ pureBlack: false }))).blob);
    expect(rich).not.toContain("0 0 0 1 k\nBT");
    expect(rich).toMatch(/0\.\d+ 0\.\d+ 0\.\d+ (1|0\.9\d*) k\nBT/);
  });

  it("embeds a loaded press profile as it is, under its own name", async () => {
    const profile = writeProfile(BUILTIN_CONDITIONS[1]);
    const loaded = iccCondition(profile, "icc-1", "Uncoated press");
    const pdf = await textOf((await runExport(job(design(), { color: { ...color, condition: loaded } }), settings())).blob);
    expect(pdf).toContain(`/OutputConditionIdentifier (${loaded.name.replace(/[()]/g, "\\$&")})`);
    expect(pdf).not.toContain("(Custom)");
  });

  it("carries spot inks and the dieline, and trims at the cut", async () => {
    const red = { id: "red", name: "PANTONE 186 C", color: "#c8102e", kind: "spot" as const };
    const inked = addDieline(design({ spotInks: [red] }, [{ ...box, spots: [{ inkId: "red", part: "layer" }] } as LabelElement, title]), rectPath(5, 5, 90, 40), { ...DEFAULT_DIELINE, bleed: 2 }).design;
    const pdf = await textOf((await runExport(job(inked), settings({ marks: { crop: false, bleed: false, registration: false, colorBars: false } }))).blob);
    expect(pdf).toContain("[/Separation /PANTONE#20186#20C /DeviceCMYK");
    expect(pdf).toContain("[/Separation /CutContour /DeviceCMYK");
    expect(pdf).toContain("/MediaBox [0 0 266.4567 124.7244] /BleedBox [0 0 266.457 124.724] /TrimBox [5.669 5.669 260.787 119.055]");
    // Asked not to carry it, the label's own edge is the cut again.
    const without = await textOf((await runExport(job(inked), settings({ bleed: 0, marks: { crop: false, bleed: false, registration: false, colorBars: false } }, { dieline: false }))).blob);
    expect(without).not.toContain("CutContour");
    expect(without).toContain("/TrimBox [0 0 283.465 141.732]");
  });

  it("is not written when the preflight finds an error", async () => {
    await expect(runExport(job(design(), { color: undefined }), settings())).rejects.toThrow(ExportError);
    await expect(runExport(job(design(), { color: undefined }), settings())).rejects.toThrow(/CMYK output profile/);
    const gold = [
      { id: "a", name: "Gold", color: "#aa8800", kind: "spot" as const },
      { id: "b", name: "Gold", color: "#bb9900", kind: "spot" as const },
    ];
    const clash = design({ spotInks: gold }, [{ ...box, spots: [{ inkId: "a", part: "fill" }] } as LabelElement, { ...box, id: "c", spots: [{ inkId: "b", part: "fill" }] } as LabelElement]);
    await expect(runExport(job(clash), settings())).rejects.toThrow(/Spot ink names are used twice/);
  });

  it("writes a print sheet with the paper as its trim, and every artboard as a page of one file", async () => {
    const sheet = await runExport(job(), settings({}, { source: "sheet" }));
    const pdf = await textOf(sheet.blob);
    expect(pdf).toMatch(/\/MediaBox \[0 0 595\.2756 841\.8898\] \/TrimBox \[0 0 595\.276 841\.89\]/);
    expect(pdf).not.toContain("/BleedBox");

    const front = design({ id: "a", artboard: { documentId: "doc", name: "Front" } });
    const back = design({ id: "b", width: 80, artboard: { documentId: "doc", name: "Back" } }, [box]);
    const parts = [front, back].map((artboard) => ({ artboard, copy: 0, job: job(artboard, { artboards: [front, back] }) }));
    const both = await runArtboardExport("Jar label", parts as never, settings({ bleed: 0, marks: { crop: false, bleed: false, registration: false, colorBars: false } }));
    expect(both.pages).toBe(2);
    const doc = await textOf(both.blob);
    expect(doc).toContain("/Count 2");
    expect(doc).toContain("/Title (Jar label)");
    expect(doc.match(/\/S \/GTS_PDFX/g)).toHaveLength(1);
    expect(doc).toContain("/TrimBox [0 0 226.772 141.732]");
  });
});

describe("the estimate of a PDF/X-4", () => {
  it("measures the file, previews the page, and reports the preflight", async () => {
    const estimate = await estimateExport(job(design({ background: "#ffffff" }, [{ ...box, x: 0 }, title])), settings({ bleed: 3 }));
    expect(estimate?.measured).toBe(true);
    expect(estimate?.bytes).toBeGreaterThan(100_000);
    expect(estimate?.vector).toMatchObject({ vector: 2, raster: [], dropped: [] });
    expect(estimate?.press).toMatchObject({ page: { width: 122, height: 72 }, bleed: 3, fromDieline: false });
    expect(estimate?.press?.findings.map((f) => `${f.severity}:${f.code}`)).toEqual(["warning:model-profile", "warning:bleed", "info:fonts"]);
  });

  it("says what stops it rather than failing", async () => {
    const estimate = await estimateExport(job(design(), { color: undefined }), settings());
    expect(estimate).toMatchObject({ bytes: 0, preview: null });
    expect(estimate?.press?.findings.map((f) => `${f.severity}:${f.code}`)).toEqual(["error:condition"]);
  });
});
