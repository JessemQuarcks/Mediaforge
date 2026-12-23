import { beforeEach, describe, expect, it } from "vitest";
import { deflateSync, inflateSync } from "node:zlib";
import type { LabelDesign, LabelElement, ShapeElement, TextElement } from "../../types";
import { DEFAULT_TYPOGRAPHY, createBlankDesign } from "../defaults";
import { iccCondition, readIccHeader } from "../color/icc";
import { BUILTIN_CONDITIONS } from "../color/press";
import { srgbProfile } from "../color/srgbProfile";
import { modelProfileName, writeProfile } from "../color/writeProfile";
import { DEFAULT_DIELINE, addDieline } from "../dieline/model";
import { DEFAULT_EXPORT, exportsPdfX, sanitizeSettings } from "../export/plan";
import type { PdfDoc, PdfPress, PressPicture } from "../vector/pdf";
import { pdfBytes, scenesToPdfDoc } from "../vector/pdf";
import type { Scene, SceneCaps, SceneGroup, SceneNode, ScenePath, SceneText } from "../vector/scene";
import { buildScene, rectPath } from "../vector/scene";
import { pressConverter } from "./color";
import { checkPdfX, outputProfileProblem } from "./conformance";
import { pdfDate, pdfTextString, toUnicodeMap, widthsArray, xmpDate } from "./embed";
import type { FontBook, LocalFont } from "./fonts";
import { __resetFontBook, buildFontBook, facesUsed, styleOf } from "./fonts";
import { REGISTRATION, duotoneBar, pressPage, printersMarks } from "./page";
import { DUOTONE_PRESETS, applyDuotonePreset, duotoneInks, enterDuotone, toneColor, toneTable } from "../duotone/model";
import { sceneToSvg } from "../vector/svg";
import { hasErrors, preflight, shortOfBleed } from "./preflight";
import { DEFAULT_PDFX, bleedAmount, normalizePdfx, pressGeometry } from "./settings";
import { FontError, covers, parseFont, simpleScript, woffToSfnt } from "./sfnt";
import { fontDataUrl, testAdvance, testFont } from "./testFont";

const NONE = { style: "none" as const, width: 0, color: "#000000", radius: 0 };
const geometry = { rotation: 0, visible: true };

const rect = (patch: Partial<ShapeElement> = {}): ShapeElement => ({ ...geometry, id: "box", name: "Box", type: "shape", x: 10, y: 5, width: 30, height: 20, fill: "#336699", border: NONE, ...patch });

const text = (patch: Partial<TextElement> = {}, typography: Partial<TextElement["typography"]> = {}): TextElement => ({
  ...geometry,
  id: "t",
  name: "Title",
  type: "text",
  textMode: "point",
  x: 5,
  y: 5,
  width: 60,
  height: 12,
  text: "Lime Juice",
  typography: { ...DEFAULT_TYPOGRAPHY, fontFamily: "Test Sans, sans-serif", fontSize: 12, color: "#000000", ...typography },
  ...patch,
});

const upload = (patch: Partial<NonNullable<LabelDesign["fonts"]>[number]> = {}, font = testFont()) => ({ id: "f1", family: "Test Sans", src: fontDataUrl(font), weight: "normal", style: "normal" as const, ...patch });

const label = (elements: LabelElement[], extra: Partial<LabelDesign> = {}): LabelDesign => ({
  ...createBlankDesign("Jar"),
  width: 100,
  height: 50,
  background: "#ffffff",
  border: NONE,
  elements,
  fonts: [upload()],
  ...extra,
});

const condition = BUILTIN_CONDITIONS[0];
const rendering = { intent: "relative" as const, blackPoint: true, paper: false };
const compress = async (bytes: Uint8Array) => new Uint8Array(deflateSync(bytes));

const pressFor = (book: FontBook, over: Partial<PdfPress> = {}): PdfPress => ({
  cmyk: pressConverter(condition, rendering, true),
  font: (f) => book.resolve(f),
  picture: async () => null,
  compress,
  intent: { identifier: "Custom", info: modelProfileName(condition), registered: false, profile: writeProfile(condition) },
  meta: { title: "Jar", created: new Date("2026-12-19T12:00:00Z"), creator: "Editor", producer: "Editor", id: "0123456789abcdef0123456789abcdef" },
  ...over,
});

const capsFor = (book: FontBook): SceneCaps => ({
  gradients: false,
  textOnPath: false,
  masks: false,
  cssColors: false,
  text: (font, value) => {
    const f = book.resolve(font);
    return !!f && !font.smallCaps && simpleScript(value) && covers(f, value);
  },
});

/** A design as a PDF/X-4 document, with the pieces it was made from. */
const write = async (design: LabelDesign, pdfx = DEFAULT_PDFX, over: Partial<PdfPress> = {}, sceneOpts: Partial<Parameters<typeof buildScene>[1]> = {}) => {
  const book = await buildFontBook([design]);
  const page = pressGeometry(design, pdfx, true);
  const scene = await buildScene(design, { number: 1, caps: capsFor(book), region: page.bleed, ...sceneOpts });
  const pressed = pressPage(scene, page, pdfx.marks, pdfx.markOffset);
  const press = pressFor(book, over);
  const doc = await scenesToPdfDoc([pressed], { decode: async () => null, press });
  return { doc, scene, pressed, book, press, page };
};

const latin1 = (bytes: Uint8Array) => Array.from(bytes, (b) => String.fromCharCode(b)).join("");
const bodies = (doc: PdfDoc) => doc.objects.map((o) => o.body).join("\n");
/** The page's drawing operators. */
const content = (doc: PdfDoc) => latin1(doc.objects.find((o) => o.stream && !/Filter|Type/.test(o.body))!.stream!);
const allNodes = (node: SceneNode, out: SceneNode[] = []): SceneNode[] => {
  out.push(node);
  if (node.type === "group") node.children.forEach((c) => allNodes(c, out));
  return out;
};
const paths = (scene: Scene) => allNodes(scene.root).filter((n): n is ScenePath => n.type === "path");

beforeEach(() => __resetFontBook());

/* ------------------------------------------------------------------------- */

describe("reading a font file", () => {
  it("finds its names, its measurements, and each character's glyph and advance", () => {
    const font = parseFont(testFont({ chars: " AB€", weight: 700, italic: true, name: "TestSans-BoldItalic" }));
    expect(font).toMatchObject({ name: "TestSans-BoldItalic", family: "Test Sans", flavor: "truetype", unitsPerEm: 1000, ascent: 750, descent: -250, capHeight: 700, weight: 700, italic: true, glyphs: 5 });
    expect(font.italicAngle).toBe(-12);
    expect([" ", "A", "B", "€"].map((c) => font.glyphOf(c.codePointAt(0) as number))).toEqual([1, 2, 3, 4]);
    expect(font.glyphOf("Z".charCodeAt(0))).toBe(0);
    expect(font.advanceOf(2)).toBe(testAdvance(2));
    // Past the last glyph: the last advance, as the table says.
    expect(font.advanceOf(99)).toBe(testAdvance(4));
    expect(covers(font, "AB A")).toBe(true);
    expect(covers(font, "ABC")).toBe(false);
  });

  it("refuses what can't be embedded, and says why", () => {
    const why = (bytes: Uint8Array) => {
      try {
        parseFont(bytes);
        return null;
      } catch (e) {
        return e instanceof FontError ? e.problem : "other";
      }
    };
    expect(why(testFont({ fsType: 2 }))).toBe("license");
    // Preview-and-print and editable embedding are allowed.
    expect(why(testFont({ fsType: 4 }))).toBeNull();
    expect(why(new TextEncoder().encode("ttcf\0\0\0\0\0\0\0\0\0\0"))).toBe("format");
    expect(why(new TextEncoder().encode("wOF2\0\0\0\0\0\0\0\0\0\0"))).toBe("format");
    expect(why(new Uint8Array(40))).toBe("format");
    expect(why(testFont().slice(0, 200))).toBe("damaged");
    const noGlyphs = testFont();
    noGlyphs.set(new TextEncoder().encode("xlyf"), 12 + 2 * 16);
    expect(why(noGlyphs)).toBe("format");
  });

  it("unwraps a WOFF file to the font inside", async () => {
    const sfnt = testFont();
    // A WOFF of it: every table deflated.
    const view = new DataView(sfnt.buffer);
    const count = view.getUint16(4);
    const tables = Array.from({ length: count }, (_, i) => {
      const rec = 12 + i * 16;
      const data = sfnt.subarray(view.getUint32(rec + 8), view.getUint32(rec + 8) + view.getUint32(rec + 12));
      return { tag: sfnt.subarray(rec, rec + 4), data, packed: new Uint8Array(deflateSync(data)) };
    });
    const size = 44 + count * 20 + tables.reduce((n, t) => n + ((t.packed.length + 3) & ~3), 0);
    const woff = new Uint8Array(size);
    const w = new DataView(woff.buffer);
    woff.set(new TextEncoder().encode("wOFF"));
    w.setUint32(4, 0x00010000);
    w.setUint32(8, size);
    w.setUint16(12, count);
    let at = 44 + count * 20;
    tables.forEach((t, i) => {
      const rec = 44 + i * 20;
      woff.set(t.tag, rec);
      w.setUint32(rec + 4, at);
      w.setUint32(rec + 8, t.packed.length);
      w.setUint32(rec + 12, t.data.length);
      woff.set(t.packed, at);
      at += (t.packed.length + 3) & ~3;
    });
    const back = await woffToSfnt(woff, async (d) => new Uint8Array(inflateSync(d)));
    expect(parseFont(back)).toMatchObject({ name: "TestSans-Regular", glyphs: 67 });
    expect(() => parseFont(woff)).toThrow(FontError);
  });

  it("knows which text it can set one glyph at a time", () => {
    expect(simpleScript("Lime & Juice — Ünïcode ß € Ωmega Жук 日本")).toBe(true);
    expect(simpleScript("مرحبا")).toBe(false);
    expect(simpleScript("שלום")).toBe(false);
    expect(simpleScript("नमस्ते")).toBe(false);
    expect(simpleScript("é")).toBe(false);
    expect(simpleScript("tab\there")).toBe(false);
    expect(simpleScript("😀")).toBe(false);
  });
});

describe("the fonts a design is set in", () => {
  it("are found among the uploaded ones, by family, weight and slant", async () => {
    const bold = upload({ id: "f2", weight: "bold" }, testFont({ weight: 700, name: "TestSans-Bold" }));
    const design = label([text(), text({ id: "b" }, { fontWeight: 700 }), text({ id: "i" }, { italic: true }), text({ id: "x" }, { fontFamily: "Nowhere, sans-serif" })], { fonts: [upload(), bold] });
    const book = await buildFontBook([design]);
    expect(book.faces.map((f) => [f.weight, f.italic, f.font?.name ?? f.miss])).toEqual([
      [400, false, "TestSans-Regular"],
      [700, false, "TestSans-Bold"],
      // The family is there, but not slanted: a browser fakes it, a font file doesn't hold it.
      [400, true, "style"],
      [400, false, "missing"],
    ]);
    expect(book.resolve({ family: "Test Sans, sans-serif", weight: 700, italic: false })?.name).toBe("TestSans-Bold");
    expect(book.resolve({ family: "Nowhere, sans-serif", weight: 400, italic: false })).toBeNull();
    expect(book.faces[0]).toMatchObject({ source: "uploaded", found: "test sans" });
  });

  it("take a variable font's range, and say what is wrong with a file", async () => {
    const range = await buildFontBook([label([text({}, { fontWeight: 800 })], { fonts: [upload({ weight: "100 900" })] })]);
    expect(range.faces[0].font?.name).toBe("TestSans-Regular");
    const locked = await buildFontBook([label([text()], { fonts: [upload({}, testFont({ fsType: 2 }))] })]);
    expect(locked.faces[0].miss).toBe("license");
    const broken = await buildFontBook([label([text()], { fonts: [upload({ src: "data:font/ttf;base64,AAAA" })] })]);
    expect(broken.faces[0].miss).toBe("damaged");
    // A real variable font draws, in a PDF, at its default weight only: asked for bold, it is not embedded as regular.
    const flexible = [upload({ weight: "100 900" }, testFont({ variable: true }))];
    expect((await buildFontBook([label([text({}, { fontWeight: 700 })], { fonts: flexible })])).faces[0]).toMatchObject({ miss: "variable" });
    expect((await buildFontBook([label([text()], { fonts: flexible })])).faces[0].font?.variable).toBe(true);
  });

  it("are read from this computer's fonts where the family isn't uploaded", async () => {
    const file = (bytes: Uint8Array) => ({ arrayBuffer: async () => bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) }) as unknown as Blob;
    const installed: LocalFont[] = [
      { family: "Arial", fullName: "Arial", postscriptName: "ArialMT", style: "Regular", blob: async () => file(testFont({ name: "ArialMT", family: "Arial" })) },
      { family: "Arial", fullName: "Arial Bold", postscriptName: "Arial-BoldMT", style: "Bold", blob: async () => file(testFont({ name: "Arial-BoldMT", family: "Arial", weight: 700 })) },
      { family: "Arial", fullName: "Arial Narrow", postscriptName: "ArialNarrow", style: "Narrow", blob: async () => file(testFont({ name: "ArialNarrow" })) },
    ];
    const design = label([text({}, { fontFamily: "Arial, Helvetica, sans-serif" }), text({ id: "b" }, { fontFamily: "Arial, Helvetica, sans-serif", fontWeight: 600 }), text({ id: "i" }, { fontFamily: "Arial", italic: true })], { fonts: [] });
    const book = await buildFontBook([design], { localFonts: installed });
    expect(book.faces.map((f) => f.font?.name ?? f.miss)).toEqual(["ArialMT", "Arial-BoldMT", "style"]);
    expect(book.faces[0].source).toBe("local");
    // Without them (a browser that can't read installed fonts, here): nothing to embed.
    const none = await buildFontBook([design]);
    expect(none.faces.every((f) => f.miss === "missing")).toBe(true);
    expect(styleOf("Semibold Italic")).toEqual({ weight: 600, italic: true });
    expect(styleOf("Regular")).toEqual({ weight: 400, italic: false });
  });

  it("include the type inside smart objects and under barcodes", () => {
    const faces = facesUsed([
      {
        elements: [{ ...geometry, id: "bc", name: "Code", type: "barcode", x: 0, y: 0, width: 30, height: 15 } as unknown as LabelElement, text({ visible: false }, { fontFamily: "Hidden" })],
        smartObjects: [{ id: "s", name: "S", width: 10, height: 10, elements: [text({}, { fontFamily: "Inner Sans", fontWeight: 700 })] }],
      },
    ]);
    expect(faces).toEqual([
      { family: "Arial, Helvetica, sans-serif", weight: 400, italic: false },
      { family: "Inner Sans", weight: 700, italic: false },
    ]);
  });
});

describe("a profile written from a built-in condition", () => {
  const profile = writeProfile(condition);

  it("is a CMYK output profile that says it is a model", () => {
    expect(readIccHeader(profile)).toMatchObject({ version: "2.4", deviceClass: "prtr", space: "CMYK", pcs: "Lab ", name: modelProfileName(condition) });
    expect(modelProfileName(condition)).toMatch(/\(model\)$/);
    expect(outputProfileProblem(profile)).toBeNull();
    // The same bytes each time: a file's profile and its check are one object.
    expect(writeProfile(condition)).toBe(profile);
  });

  it("reads back as the condition it was written from", () => {
    const back = iccCondition(profile, "x");
    expect(back.space).toBe("cmyk");
    expect(back.intents).toEqual(["relative", "perceptual", "saturation"]);
    for (const cmyk of [[0, 0, 0, 0], [1, 0, 0, 0], [0, 1, 1, 0], [0.5, 0.4, 0.4, 0.1], [0, 0, 0, 1]]) {
      const want = condition.toLab(cmyk);
      const got = back.toLab(cmyk);
      expect(Math.hypot(want[0] - got[0], want[1] - got[1], want[2] - got[2])).toBeLessThan(1.5);
    }
  });

  it("is not what an RGB or a screen profile passes for", () => {
    expect(outputProfileProblem(srgbProfile())).toMatch(/CMYK output/);
    expect(outputProfileProblem(new Uint8Array(200))).toMatch(/not an ICC profile/);
  });
});

describe("colours for the press", () => {
  it("are the condition's inks, paper for white, and black ink alone for black when asked", () => {
    const pure = pressConverter(condition, rendering, true);
    const built = pressConverter(condition, rendering, false);
    expect(pure(1, 1, 1)).toEqual([0, 0, 0, 0]);
    expect(pure(0, 0, 0)).toEqual([0, 0, 0, 1]);
    const rich = built(0, 0, 0);
    expect(rich[3]).toBeGreaterThan(0.8);
    expect(rich[0] + rich[1] + rich[2]).toBeGreaterThan(1);
    const red = pure(1, 0, 0);
    expect(red[0]).toBeLessThan(0.1);
    expect(red[1]).toBeGreaterThan(0.85);
    expect(red[2]).toBeGreaterThan(0.85);
    expect(pure(1, 0, 0)).toBe(red);
  });
});

describe("the press page", () => {
  it("is the label, its bleed, and a band for the marks", () => {
    const design = label([]);
    const pdfx = { ...DEFAULT_PDFX, bleed: 3 };
    const g = pressGeometry(design, pdfx, true);
    expect(g).toEqual({ trim: { x: 0, y: 0, width: 100, height: 50 }, bleed: { x: -3, y: -3, width: 106, height: 56 }, margin: 8, fromDieline: false });
    expect(bleedAmount(g)).toBe(3);
    const bare = pressGeometry(design, { ...pdfx, bleed: 0, marks: { crop: false, bleed: false, registration: false, colorBars: false } }, true);
    expect(bare.margin).toBe(0);
    expect(bare.bleed).toEqual(bare.trim);
  });

  it("is cut where the dieline cuts, with the dieline's bleed", () => {
    const design = addDieline(label([]), rectPath(5, 5, 90, 40), { ...DEFAULT_DIELINE, bleed: 2 }).design;
    const g = pressGeometry(design, { ...DEFAULT_PDFX, bleed: 9 }, true);
    expect(g).toMatchObject({ trim: { x: 5, y: 5, width: 90, height: 40 }, bleed: { x: 3, y: 3, width: 94, height: 44 }, fromDieline: true });
    // The export leaves the dieline out: the label's own edge is the cut.
    expect(pressGeometry(design, { ...DEFAULT_PDFX, bleed: 9 }, false)).toMatchObject({ trim: { x: 0, y: 0 }, bleed: { x: -9, y: -9 }, fromDieline: false });
  });

  it("draws its marks in the registration colour, clear of the bleed", () => {
    const trim = { x: 11, y: 11, width: 100, height: 50 };
    const bleed = { x: 8, y: 8, width: 106, height: 56 };
    const all = { crop: true, bleed: true, registration: true, colorBars: true };
    const marks = printersMarks(trim, bleed, all, 2) as ScenePath[];
    // 8 crop + 8 bleed lines, 4 targets of 3 strokes each, and the patches.
    const strokes = marks.filter((m) => m.stroke);
    expect(strokes).toHaveLength(8 + 8 + 12);
    expect(strokes.every((m) => m.stroke?.ink === REGISTRATION && m.stroke.width === 0.0882)).toBe(true);
    const patches = marks.filter((m) => m.fill);
    expect(patches.length).toBeGreaterThan(4);
    expect(patches[0].fill).toMatchObject({ kind: "solid", cmyk: [1, 0, 0, 0] });
    expect(patches[3].fill).toMatchObject({ cmyk: [0, 0, 0, 1] });
    // Nothing drawn inside the bleed.
    for (const m of marks) {
      for (const sp of m.path.subpaths) {
        const inside = sp.points.every((p) => p.x > bleed.x + 0.01 && p.x < bleed.x + bleed.width - 0.01 && p.y > bleed.y + 0.01 && p.y < bleed.y + bleed.height - 0.01);
        expect(inside).toBe(false);
      }
    }
    // A crop mark lies along the trim's top edge, starting 2 mm outside the bleed.
    expect(strokes[0].path.subpaths[0].points).toEqual([{ x: 1, y: 11 }, { x: 6, y: 11 }]);
    expect(printersMarks(trim, trim, { ...all, crop: false, registration: false, colorBars: false }, 2)).toEqual([]);
  });

  it("is built over the bleed: what hangs over the label's edge shows, and so does the paper colour", async () => {
    const design = label([rect({ x: -10, y: 0, width: 40, height: 50 })], { background: "#fff3d6", border: { style: "none", width: 0, color: "#000000", radius: 6 } });
    const page = pressGeometry(design, { ...DEFAULT_PDFX, bleed: 3 }, true);
    const scene = await buildScene(design, { number: 1, region: page.bleed });
    expect(scene).toMatchObject({ width: 106, height: 56 });
    // The region is the clip (not the label's rounded corners), and the scene's origin its corner.
    expect(scene.root.matrix).toEqual([1, 0, 0, 1, 3, 3]);
    expect(scene.root.clip?.path.subpaths[0].points.map((p) => [p.x, p.y])).toEqual([[-3, -3], [103, -3], [103, 53], [-3, 53]]);
    const background = (scene.root.children[0] as SceneGroup).children[0] as ScenePath;
    expect(background.primitive).toMatchObject({ kind: "rect", x: -3, y: -3, width: 106, height: 56 });
    const pressed = pressPage(scene, page, DEFAULT_PDFX.marks, 2);
    expect(pressed).toMatchObject({ width: 122, height: 72, trim: { x: 11, y: 11, width: 100, height: 50 }, bleed: { x: 8, y: 8, width: 106, height: 56 } });
  });

  it("has pictures drawn over the whole bleed, and put back where they belong", async () => {
    const seen: { width: number; height: number; x: number }[] = [];
    const design = label([rect({ x: -10, layerStyle: { dropShadow: { enabled: true, color: "#000000", opacity: 50, angle: 120, distance: 1, spread: 0, size: 1, blendMode: "multiply" } } as never })]);
    const scene = await buildScene(design, {
      number: 1,
      region: { x: -3, y: -3, width: 106, height: 56 },
      rasterize: async (d) => {
        seen.push({ width: d.width, height: d.height, x: d.elements[0].x });
        return { href: "data:image/png;base64,AAAA", x: 0, y: 2, width: 30, height: 20 };
      },
    });
    // The picture's canvas is the region; the layer sits 3 mm further in on it.
    expect(seen).toEqual([{ width: 106, height: 56, x: -7 }]);
    const picture = allNodes(scene.root).find((n) => n.type === "image");
    expect(picture).toMatchObject({ x: -3, y: -1, width: 30, height: 20 });
  });
});

describe("spot inks in a scene", () => {
  const inks = [
    { id: "red", name: "PANTONE 186 C", color: "#c8102e", kind: "spot" as const },
    { id: "gloss", name: "Gloss", color: "#e9e3c8", kind: "varnish" as const },
  ];

  it("travel with the fill, the stroke or the whole layer they are given to", async () => {
    const design = label(
      [
        rect({ id: "a", name: "Fill", border: { style: "solid", width: 1, color: "#000000", radius: 0 }, spots: [{ inkId: "red", part: "fill", tint: 40 }] }),
        rect({ id: "b", name: "Stroke", shape: "ellipse", border: { style: "solid", width: 1, color: "#c8102e", radius: 0 }, spots: [{ inkId: "red", part: "stroke" }] }),
        rect({ id: "c", name: "Whole", spots: [{ inkId: "gloss", part: "layer" }] }),
        text({ spots: [{ inkId: "red", part: "layer" }] }),
      ],
      { spotInks: inks }
    );
    const book = await buildFontBook([design]);
    const scene = await buildScene(design, { number: 1, caps: capsFor(book), lines: () => [{ text: "Lime Juice", x: 0, width: 0, baseline: 4, last: true }] });
    const [a, b, c] = paths(scene).slice(1);
    expect(a.fill).toMatchObject({ ink: { name: "PANTONE 186 C", tint: 0.4, overprint: false, color: "#c8102e" } });
    expect(a.stroke?.ink).toBeUndefined();
    expect(b.stroke?.ink).toMatchObject({ name: "PANTONE 186 C", tint: 1 });
    expect((b.fill as { ink?: unknown }).ink).toBeUndefined();
    // Varnish overprints unless told otherwise.
    expect(c.fill).toMatchObject({ ink: { name: "Gloss", overprint: true } });
    expect(allNodes(scene.root).find((n) => n.type === "text")).toMatchObject({ ink: { name: "PANTONE 186 C" } });
    expect(scene.report.spotLost).toBeUndefined();
  });

  it("are reported lost where the layer has to be a picture, or holds layers of its own", async () => {
    const design = label(
      [
        rect({ name: "Shadowed", spots: [{ inkId: "red", part: "layer" }], layerStyle: { dropShadow: { enabled: true, color: "#000000", opacity: 50, angle: 120, distance: 1, spread: 0, size: 1, blendMode: "multiply" } } as never }),
        { ...geometry, id: "s", name: "Badge", type: "smart", sourceId: "src", x: 50, y: 5, width: 20, height: 20, spots: [{ inkId: "gloss", part: "layer" }] } as unknown as LabelElement,
      ],
      { spotInks: inks, smartObjects: [{ id: "src", name: "Badge", width: 20, height: 20, elements: [rect({ x: 0, y: 0, width: 20, height: 20 })] }] }
    );
    const scene = await buildScene(design, { number: 1, rasterize: async () => ({ href: "data:image/png;base64,AAAA", x: 0, y: 0, width: 1, height: 1 }) });
    expect(scene.report.spotLost).toEqual([
      { name: "Shadowed", ink: "PANTONE 186 C" },
      { name: "Badge", ink: "Gloss" },
    ]);
  });
});

describe("a PDF/X-4 document", () => {
  const inks = [
    { id: "red", name: "PANTONE 186 C", color: "#c8102e", kind: "spot" as const },
    { id: "gloss", name: "Gloss", color: "#e9e3c8", kind: "varnish" as const },
  ];

  it("is PDF 1.6 with an identifier, an output intent carrying the profile, and metadata that agree", async () => {
    const { doc, press } = await write(label([rect(), text()]));
    const bytes = latin1(pdfBytes(doc).reduce((all, p) => new Uint8Array([...all, ...p]), new Uint8Array()));
    expect(bytes.startsWith("%PDF-1.6\n")).toBe(true);
    expect(bytes).toContain("/ID [<0123456789ABCDEF0123456789ABCDEF> <0123456789ABCDEF0123456789ABCDEF>]");
    expect(bytes).toMatch(/trailer\n<< \/Size \d+ \/Root 1 0 R \/Info \d+ 0 R \/ID/);
    const all = bodies(doc);
    expect(all).toMatch(/\/OutputIntents \[<< \/Type \/OutputIntent \/S \/GTS_PDFX \/OutputConditionIdentifier \(Custom\) \/Info \(Coated paper.*\\\(model\\\)\) \/DestOutputProfile \d+ 0 R >>\]/);
    expect(all).toContain("/Title (Jar) /Creator (Editor) /Producer (Editor) /CreationDate (D:20261219120000Z) /ModDate (D:20261219120000Z) /Trapped /False /GTS_PDFXVersion (PDF/X-4)");
    const xmp = new TextDecoder().decode(doc.objects.find((o) => /\/Type \/Metadata/.test(o.body))!.stream!);
    expect(xmp).toContain("<pdfxid:GTS_PDFXVersion>PDF/X-4</pdfxid:GTS_PDFXVersion>");
    expect(xmp).toContain("<xmp:CreateDate>2026-12-19T12:00:00Z</xmp:CreateDate>");
    expect(xmp).toContain("<pdf:Trapped>False</pdf:Trapped>");
    // The profile inside is the one given, deflated.
    const icc = doc.objects.find((o) => /\/N 4 \/Alternate \/DeviceCMYK/.test(o.body))!;
    expect(new Uint8Array(inflateSync(icc.stream!))).toEqual(press.intent.profile);
    expect(checkPdfX(doc, press.intent.profile)).toEqual([]);
  });

  it("paints in the condition's process inks: no RGB anywhere, black in black ink", async () => {
    const { doc } = await write(label([rect({ fill: "#ff0000", border: { style: "solid", width: 0.5, color: "#000000", radius: 0 } }), rect({ id: "g", x: 50, opacity: 50, layerStyle: { blendMode: "multiply" } })]));
    const ops = content(doc);
    expect(ops).not.toMatch(/(^|\s)(rg|RG)(\s|$)/);
    expect(bodies(doc)).not.toContain("DeviceRGB");
    expect(ops).toMatch(/0(\.0\d+)? 0\.9\d+ (0\.9\d+|1) 0 k/);
    expect(ops).toContain("0 0 0 1 K 0.5 w");
    // The paper is no ink at all.
    expect(ops).toContain("0 0 0 0 k");
    // A blended, see-through layer is a transparency group, composited in process colour.
    expect(bodies(doc)).toContain("/Group << /S /Transparency /CS /DeviceCMYK /I true >>");
    expect(bodies(doc)).toContain("/BM /Multiply");
    expect(bodies(doc)).toMatch(/\/Type \/Page [^\n]*\/Group << \/S \/Transparency \/CS \/DeviceCMYK >>/);
  });

  it("keeps spot inks as separations, at their tints, overprinting where the ink does", async () => {
    const design = label(
      [
        rect({ id: "a", spots: [{ inkId: "red", part: "fill", tint: 40 }], border: { style: "solid", width: 1, color: "#00ff00", radius: 0 } }),
        rect({ id: "b", x: 50, spots: [{ inkId: "gloss", part: "layer" }] }),
      ],
      { spotInks: inks }
    );
    const { doc, press } = await write(design);
    const all = bodies(doc);
    const alt = press.cmyk(0xc8 / 255, 0x10 / 255, 0x2e / 255).join(" ");
    expect(all).toContain(`/CS1 [/Separation /PANTONE#20186#20C /DeviceCMYK << /FunctionType 2 /Domain [0 1] /C0 [0 0 0 0] /C1 [${alt}] /N 1 >>]`);
    expect(all).toContain("/CS2 [/Separation /Gloss /DeviceCMYK");
    const ops = content(doc);
    // The fill in the ink at 40 %, its stroke in process colour, knocking out.
    expect(ops).toMatch(/q\n\/CS1 cs 0\.4 scn\n[\d. ]+ K 1 w/);
    // The varnish lies over what is beneath: overprint for its fill, and only then.
    expect(ops).toMatch(/\/GS\d+ gs\n\/CS2 cs 1 scn/);
    expect(all).toContain("<< /Type /ExtGState /OP false /op true /OPM 1 >>");
    expect(ops.match(/\/GS\d+ gs/g)).toHaveLength(1);
    expect(checkPdfX(doc, press.intent.profile)).toEqual([]);
  });

  it("says where the page is trimmed and bled, and draws the marks on every plate", async () => {
    const pdfx = { ...DEFAULT_PDFX, bleed: 3, marks: { crop: true, bleed: true, registration: true, colorBars: true } };
    const { doc } = await write(label([rect()]), pdfx);
    const page = doc.objects.find((o) => /\/Type \/Page /.test(o.body))!.body;
    // 122 × 72 mm; the bleed 8 mm in, the trim 11 mm in.
    expect(page).toContain("/MediaBox [0 0 345.8268 204.0945] /BleedBox [22.677 22.677 323.15 181.417] /TrimBox [31.181 31.181 314.646 172.913]");
    expect(bodies(doc)).toContain("[/Separation /All /DeviceCMYK << /FunctionType 2 /Domain [0 1] /C0 [0 0 0 0] /C1 [1 1 1 1] /N 1 >>]");
    const ops = content(doc);
    expect(ops).toMatch(/\/CS\d+ CS 1 SCN 0\.0882 w/);
    // The colour bar's first patch: cyan alone, exactly.
    expect(ops).toContain("1 0 0 0 k");
    // Without bleed or marks, the page is the label and still says where it is trimmed.
    const bare = await write(label([rect()]), { ...DEFAULT_PDFX, bleed: 0, marks: { crop: false, bleed: false, registration: false, colorBars: false } });
    expect(bare.doc.objects.find((o) => /\/Type \/Page /.test(o.body))!.body).toContain("/MediaBox [0 0 283.4646 141.7323] /BleedBox [0 0 283.465 141.732] /TrimBox [0 0 283.465 141.732]");
  });

  it("carries the dieline as the trim, a path in its own separation over the artwork", async () => {
    const design = addDieline(label([rect()]), rectPath(5, 5, 90, 40), { ...DEFAULT_DIELINE, bleed: 2 }).design;
    const { doc, press } = await write(design, { ...DEFAULT_PDFX, marks: { crop: false, bleed: false, registration: false, colorBars: false } });
    // The page is the bleed (94 × 44 mm); the cut 2 mm inside it.
    expect(doc.objects.find((o) => /\/Type \/Page /.test(o.body))!.body).toContain("/MediaBox [0 0 266.4567 124.7244] /BleedBox [0 0 266.457 124.724] /TrimBox [5.669 5.669 260.787 119.055]");
    expect(content(doc)).toMatch(/\/GSdie gs\n\/CSdie1 CS 1 SCN 0\.0882 w 0 J 1 j \[\] 0 d\n2 2 m 92 2 l 92 42 l 2 42 l h\nS/);
    expect(checkPdfX(doc, press.intent.profile)).toEqual([]);
  });

  it("sets type in the embedded font, by glyph, where the browser put it", async () => {
    const design = label([text(), text({ id: "r", y: 20 }, { align: "right", underline: true }), text({ id: "j", y: 35 }, { letterSpacing: 2 })]);
    const size = 12 * (25.4 / 72);
    const plain = parseFont(testFont());
    const natural = ([..."Lime Juice"].reduce((n, c) => n + plain.advanceOf(plain.glyphOf(c.charCodeAt(0))), 0) / 1000) * size;
    // The browser's line came out a hair wider than the advances add up to: its kerning.
    const measured = Math.round((natural + 0.2) * 1e4) / 1e4;
    const lines = (el: { id: string }) => [el.id === "r" ? { text: "Lime Juice", x: 20, width: measured, baseline: 4, last: true } : { text: "Lime Juice", x: 0, width: 0, baseline: 4, last: true }];
    const { doc, book, press } = await write(design, DEFAULT_PDFX, {}, { lines: lines as never });
    const font = book.resolve({ family: "Test Sans, sans-serif", weight: 400, italic: false })!;
    const codes = [..."Lime Juice"].map((c) => font.glyphOf(c.charCodeAt(0)).toString(16).toUpperCase().padStart(4, "0")).join("");
    const ops = content(doc);
    // Never the standard fonts, never a literal string.
    expect(ops).not.toMatch(/Tj|Helvetica/);
    expect(ops).toContain(`/F1 ${Math.round(size * 1e4) / 1e4} Tf\n0 Tc 1 0 0 -1 0 4 Tm [<${codes}>] TJ`);
    // Right-aligned: it ends where the browser's line ended, the kerning's difference spread over it.
    expect(ops).toContain(`0.02 Tc 1 0 0 -1 20 4 Tm [<${codes}>] TJ`);
    expect(ops).toContain(`20 4.381 ${measured} 0.254 re f`);
    // Letter spacing is the type's own, in millimetres.
    expect(ops).toContain(`${Math.round(2 * (25.4 / 72) * 1e4) / 1e4} Tc 1 0 0 -1 0 4 Tm`);

    const all = bodies(doc);
    expect(all).toContain("/Type /Font /Subtype /Type0 /BaseFont /TestSans-Regular /Encoding /Identity-H");
    expect(all).toMatch(/\/Subtype \/CIDFontType2 \/BaseFont \/TestSans-Regular \/CIDSystemInfo << \/Registry \(Adobe\) \/Ordering \(Identity\) \/Supplement 0 >> \/FontDescriptor \d+ 0 R \/DW 1000 \/W \[[\d [\]]+\] \/CIDToGIDMap \/Identity/);
    expect(all).toMatch(/\/Type \/FontDescriptor \/FontName \/TestSans-Regular \/Flags 4 \/FontBBox \[0 -200 1000 800\] \/ItalicAngle 0 \/Ascent 750 \/Descent -250 \/CapHeight 700 \/StemV \d+ \/FontFile2 \d+ 0 R/);
    // The whole font program is inside.
    const file = doc.objects.find((o) => /\/Length1 /.test(o.body))!;
    expect(new Uint8Array(inflateSync(file.stream!))).toEqual(font.bytes);
    // And the glyphs lead back to the text.
    const map = latin1(doc.objects.find((o) => o.stream && latin1(o.stream).includes("begincmap"))!.stream!);
    expect(map).toContain(`<${font.glyphOf(76).toString(16).toUpperCase().padStart(4, "0")}> <004C>`);
    expect(checkPdfX(doc, press.intent.profile)).toEqual([]);
  });

  it("spreads a justified line over its spaces", async () => {
    const design = label([text({ textMode: undefined, text: "a b c" }, { align: "justify" })]);
    const { doc, book } = await write(design, DEFAULT_PDFX, {}, { lines: (() => [{ text: "a b c", x: 0, width: 50, baseline: 4, last: false }]) as never });
    const font = book.resolve({ family: "Test Sans, sans-serif", weight: 400, italic: false })!;
    const size = 12 * (25.4 / 72);
    const natural = ([..."a b c"].reduce((n, c) => n + font.advanceOf(font.glyphOf(c.charCodeAt(0))), 0) / 1000) * size;
    const gap = Math.round(((-(50 - natural) / 2 / size) * 1000) * 1e4) / 1e4;
    expect(content(doc)).toContain(`> ${gap} <`);
    expect(content(doc).match(/> -[\d.]+ </g)).toHaveLength(2);
  });

  it("leaves type it can't set to be a picture, never to the standard fonts", async () => {
    const design = label([text({ name: "Arabic", text: "مرحبا" }), text({ id: "m", name: "Elsewhere" }, { fontFamily: "Nowhere" }), text({ id: "z", name: "Uncovered", text: "Zürich ∑" })]);
    const { doc, scene } = await write(design, DEFAULT_PDFX, {}, { rasterize: async () => ({ href: "data:image/png;base64,AAAA", x: 0, y: 0, width: 10, height: 5 }) });
    expect(scene.report.raster).toEqual([
      { name: "Arabic", reason: "font" },
      { name: "Elsewhere", reason: "font" },
      { name: "Uncovered", reason: "font" },
    ]);
    expect(bodies(doc)).not.toMatch(/\/Subtype \/Type1|Helvetica/);
  });

  it("writes pictures in process colour, in grey, or as one ink's amount", async () => {
    const asked: string[] = [];
    const picture = async (_href: string, as: "cmyk" | "gray" | "ink" | "inks"): Promise<PressPicture> => {
      asked.push(as);
      return { width: 2, height: 1, data: new Uint8Array([1, 2, 3]), ...(as === "cmyk" ? { alpha: new Uint8Array([4]) } : {}) };
    };
    const image = (patch: Record<string, unknown>) => ({ ...geometry, id: "i", name: "Photo", type: "image", src: "data:image/png;base64,AAAA", fit: "fill", x: 0, y: 0, width: 20, height: 10, ...patch }) as unknown as LabelElement;
    const inked = label([image({}), image({ id: "k", spots: [{ inkId: "red", part: "layer", tint: 60 }] }), image({ id: "v", spots: [{ inkId: "gloss", part: "layer" }] })], { spotInks: inks });
    const { doc, press } = await write(inked, DEFAULT_PDFX, { picture });
    expect(asked).toEqual(["cmyk", "ink", "ink"]);
    const all = bodies(doc);
    expect(all).toMatch(/\/Subtype \/Image \/Width 2 \/Height 1 \/BitsPerComponent 8 \/ColorSpace \/DeviceCMYK \/Filter \/FlateDecode \/SMask \d+ 0 R/);
    // A monotone: the picture's darkness is the ink, scaled to the tint.
    expect(all).toMatch(/\/ColorSpace \[\/Separation \/PANTONE#20186#20C \/DeviceCMYK <<[^>]*>>\] \/Decode \[0 0\.6\] \/Filter \/FlateDecode/);
    // The varnished picture overprints.
    expect(content(doc)).toMatch(/\/GS\d+ gs\n20 0 0 -10 [\d.]+ [\d.]+ cm \/Im3 Do/);
    expect(checkPdfX(doc, press.intent.profile)).toEqual([]);

    asked.length = 0;
    const grey = await write(label([image({}), rect({ fill: "#808080" })], { colorMode: { model: "grayscale" } as never }), DEFAULT_PDFX, { picture });
    expect(asked).toEqual(["gray"]);
    expect(bodies(grey.doc)).toMatch(/\/ColorSpace \/DeviceGray \/Filter \/FlateDecode \/Length 3/);
    expect(content(grey.doc)).toContain("0.502 g");
    expect(checkPdfX(grey.doc, grey.press.intent.profile)).toEqual([]);
  });
});

describe("paragraph settings in a PDF/X-4 document", () => {
  const lines = (count: number) => (() => Array.from({ length: count }, (_, i) => ({ text: "a b c", x: 0, width: 50, baseline: 4 + i * 5, last: i === count - 1 }))) as never;

  it("spreads the last line too when every line is justified", async () => {
    const justified = await write(label([text({ textMode: undefined, text: "a b c\na b c" }, { align: "justify" })]), DEFAULT_PDFX, {}, { lines: lines(2) });
    expect(content(justified.doc).match(/> -[\d.]+ </g)).toHaveLength(2);
    const all = await write(label([text({ textMode: undefined, text: "a b c\na b c" }, { align: "justify", alignLast: "justify" })]), DEFAULT_PDFX, {}, { lines: lines(2) });
    expect(content(all.doc).match(/> -[\d.]+ </g)).toHaveLength(4);
    expect(checkPdfX(all.doc, all.press.intent.profile)).toEqual([]);
  });

  it("gives word spacing to every space, as the browser does", async () => {
    const { doc, scene } = await write(label([text({ textMode: undefined, text: "a b c" }, { wordSpacing: 150 })]), DEFAULT_PDFX, {}, { lines: (() => [{ text: "a b c", x: 0, width: 0, baseline: 4, last: true }]) as never });
    const font = allNodes(scene.root).find((n) => n.type === "text") as SceneText;
    expect(font.font.wordSpacing).toBeGreaterThan(0);
    // Room after each of the two spaces, in thousandths of an em, against the run.
    expect(content(doc).match(/> -[\d.]+ </g)).toHaveLength(2);
  });
});

describe("a duotone in a PDF/X-4 document", () => {
  const image = (patch: Record<string, unknown> = {}) => ({ ...geometry, id: "i", name: "Photo", type: "image", src: "data:image/png;base64,AAAA", fit: "fill", x: 0, y: 0, width: 20, height: 10, ...patch }) as unknown as LabelElement;
  /** Black and a warm red, in Duotone mode. */
  const duotoned = (elements: LabelElement[], extra: Partial<LabelDesign> = {}): LabelDesign => {
    const design = applyDuotonePreset(label(elements, extra), DUOTONE_PRESETS.find((p) => p.id === "warm-red")!);
    return { ...design, ...enterDuotone(design) };
  };

  it("paints shapes and type in its inks by name, and in no other ink", async () => {
    const design = duotoned([rect({ fill: "#808080", border: { style: "solid", width: 0.5, color: "#000000", radius: 0 } }), text()]);
    const { doc, press, scene } = await write(design);
    const [black, red] = duotoneInks(design);
    // The scene's layers are in their own colours; the root says what they print in.
    const root = (scene.root as SceneGroup).duotone!;
    expect(root.map((i) => i.name)).toEqual(["Black", "Warm Red"]);
    expect(scene.report.raster).toEqual([]);

    const ops = content(doc);
    const tint = (v: number) => String(Math.round((v / 255) * 1e4) / 1e4);
    // Mid grey: that much of each ink, through its curve. Black type and a black stroke: both inks at the end of theirs.
    expect(ops).toContain(`/CT1 cs ${tint(black.lut[127])} ${tint(red.lut[127])} scn`);
    expect(ops).toContain(`/CT1 CS 1 ${tint(red.lut[255])} SCN 0.5 w`);
    expect(ops).toMatch(new RegExp(`/CT1 cs 1 ${tint(red.lut[255]).replace(".", "\\.")} scn\nBT`));
    // White paper is no ink.
    expect(ops).toContain("/CT1 cs 0 0 scn");
    // Nothing is painted in process colour, grey or RGB.
    expect(ops).not.toMatch(/(^|\s)(k|K|g|G|rg|RG)(\s|$)/);

    const all = bodies(doc);
    expect(all).toMatch(
      /\/CT1 \[\/DeviceN \[\/Black \/Warm#20Red\] \/DeviceCMYK \d+ 0 R << \/Subtype \/NChannel \/Colorants << \/Warm#20Red \[\/Separation \/Warm#20Red \/DeviceCMYK <<[^>]*>>\] >> \/Process << \/ColorSpace \/DeviceCMYK \/Components \[\/Cyan \/Magenta \/Yellow \/Black\] >> >>\]/
    );
    expect(all).toMatch(/\/FunctionType 4 \/Domain \[0 1 0 1\] \/Range \[0 1 0 1 0 1 0 1\]/);
    expect(checkPdfX(doc, press.intent.profile)).toEqual([]);
  });

  it("writes pictures as its inks' amounts, each through its curve", async () => {
    const asked: { as: string; curves: number }[] = [];
    const picture: PdfPress["picture"] = async (_href, as, curves) => {
      asked.push({ as, curves: curves?.length ?? 0 });
      return { width: 2, height: 1, data: new Uint8Array([1, 2, 3, 4]) };
    };
    const design = duotoned([image()]);
    const { doc, press } = await write(design, DEFAULT_PDFX, { picture });
    expect(asked).toEqual([{ as: "inks", curves: 2 }]);
    expect(bodies(doc)).toMatch(/\/Subtype \/Image \/Width 2 \/Height 1 \/BitsPerComponent 8 \/ColorSpace \[\/DeviceN \[\/Black \/Warm#20Red\] \/DeviceCMYK \d+ 0 R <<.*>>\] \/Filter \/FlateDecode \/Length 4/);
    expect(checkPdfX(doc, press.intent.profile)).toEqual([]);
  });

  it("leaves layers in a spot ink of their own in that ink", async () => {
    const base = duotoned([rect({ fill: "#808080" })]);
    const gloss = { id: "gloss", name: "Gloss", color: "#e9e3c8", kind: "varnish" as const };
    const red = base.spotInks![0];
    const design: LabelDesign = {
      ...base,
      spotInks: [...base.spotInks!, gloss],
      elements: [...base.elements, rect({ id: "logo", x: 50, spots: [{ inkId: red.id, part: "layer" }] }), rect({ id: "coat", x: 60, spots: [{ inkId: "gloss", part: "layer" }] })],
    };
    const { doc, press } = await write(design);
    const ops = content(doc);
    // The logo is solid red on the red plate — the same separation the duotone names — and the varnish its own, overprinting.
    expect(ops).toMatch(/\/CS\d+ cs 1 scn/);
    const all = bodies(doc);
    expect(all).toMatch(/\/CS\d+ \[\/Separation \/Warm#20Red \/DeviceCMYK/);
    expect(all).toMatch(/\/CS\d+ \[\/Separation \/Gloss \/DeviceCMYK/);
    expect(checkPdfX(doc, press.intent.profile)).toEqual([]);
  });

  it("has a colour bar of its own inks, so the bar adds no plate", async () => {
    const design = duotoned([rect()]);
    const bar = duotoneBar(duotoneInks(design));
    expect(bar).toHaveLength(4);
    expect(bar[0]).toMatchObject({ kind: "solid", cmyk: [0, 0, 0, 1] });
    expect(bar[1]).toMatchObject({ kind: "solid", ink: { name: "Warm Red", tint: 1 } });
    expect(bar[2]).toMatchObject({ cmyk: [0, 0, 0, 0.5] });
    expect(bar[3]).toMatchObject({ ink: { name: "Warm Red", tint: 0.5 } });
    const page = pressGeometry(design, DEFAULT_PDFX, true);
    const marks = printersMarks({ x: 10, y: 10, width: 100, height: 50 }, { x: 7, y: 7, width: 106, height: 56 }, { crop: false, bleed: false, registration: false, colorBars: true }, 2, bar);
    expect(marks.map((m) => (m as ScenePath).fill)).toEqual(bar);
    // On the page: black and the red, never cyan, magenta or yellow.
    const book = await buildFontBook([design]);
    const scene = await buildScene(design, { number: 1, caps: capsFor(book), region: page.bleed });
    const pdfx = { ...DEFAULT_PDFX, marks: { ...DEFAULT_PDFX.marks, colorBars: true } };
    const press = pressFor(book);
    const doc = await scenesToPdfDoc([pressPage(scene, pressGeometry(design, pdfx, true), pdfx.marks, pdfx.markOffset, bar)], { decode: async () => null, press });
    const ops = content(doc);
    expect(ops).toContain("0 0 0 1 k");
    expect(ops).toContain("0 0 0 0.5 k");
    expect(ops).not.toMatch(/(^|\n)(1|0\.5) 0 0 0 k/);
    expect(checkPdfX(doc, press.intent.profile)).toEqual([]);
  });

  it("shows as its inks' look where a file has no inks: an RGB PDF and an SVG", async () => {
    const design = duotoned([rect({ fill: "#808080" }), image({ x: 50 })]);
    const book = await buildFontBook([design]);
    const scene = await buildScene(design, { number: 1, caps: capsFor(book) });
    const tones: (Uint8Array | undefined)[] = [];
    const doc = await scenesToPdfDoc([scene], {
      decode: async (_href, _gray, table) => {
        tones.push(table);
        return { width: 1, height: 1, rgb: new Uint8Array([9]) };
      },
    });
    const [r, g, b] = toneColor(duotoneInks(design), 127);
    const f = (v: number) => String(Math.round(v * 1e4) / 1e4);
    expect(content(doc)).toContain(`${f(r)} ${f(g)} ${f(b)} rg`);
    // The picture is read through the same tones: a table of R G B for every grey.
    expect(tones).toHaveLength(1);
    expect(tones[0]).toEqual(toneTable(duotoneInks(design)));
    const svg = sceneToSvg(scene);
    expect(svg).toMatch(/<filter id="duotone\d+"[^>]*><feColorMatrix type="matrix"/);
    expect(svg).toMatch(/<g[^>]* filter="url\(#duotone\d+\)"/);
    // The layers inside are in their own colours: the filter gives the look once.
    expect(svg).toContain('fill="#808080"');
  });
});

describe("the check before a PDF/X-4 file is written", () => {
  const good = async () => write(label([rect(), text()]));
  const rules = (doc: PdfDoc, profile: Uint8Array) => checkPdfX(doc, profile).map((v) => v.rule);
  const change = (doc: PdfDoc, find: RegExp, edit: (body: string) => string): PdfDoc => ({ ...doc, objects: doc.objects.map((o) => (find.test(o.body) ? { ...o, body: edit(o.body) } : o)) });

  it("passes what the writer makes", async () => {
    const { doc, press } = await good();
    expect(checkPdfX(doc, press.intent.profile)).toEqual([]);
  });

  it("catches a file that isn't what it claims", async () => {
    const { doc, press } = await good();
    const profile = press.intent.profile;
    expect(rules({ ...doc, version: "1.4" }, profile)).toEqual(["version"]);
    expect(rules({ ...doc, id: undefined }, profile)).toEqual(["id"]);
    expect(rules(change(doc, /\/Trapped/, (b) => b.replace("/Trapped /False", "")), profile)).toEqual(["trapped"]);
    expect(rules(change(doc, /\/ModDate/, (b) => b.replace("/ModDate (D:2026", "/ModDate (D:2027")), profile)).toEqual(["metadata-sync"]);
    expect(rules(change(doc, /\/Type \/Catalog/, (b) => b.replace(/\/Metadata \d+ 0 R/, "")), profile)).toEqual(["metadata"]);
    expect(rules(change(doc, /\/Type \/Catalog/, (b) => b.replace("/S /GTS_PDFX", "/S /GTS_PDFA1")), profile)).toEqual(["output-intent"]);
    expect(rules(change(doc, /\/Type \/Catalog/, (b) => b.replace(/\/DestOutputProfile \d+ 0 R/, "")), profile)).toEqual(["output-profile"]);
    expect(rules(doc, srgbProfile())).toEqual(["output-profile"]);
    const xmpless = { ...doc, objects: doc.objects.map((o) => (/\/Type \/Metadata/.test(o.body) ? { ...o, stream: new TextEncoder().encode(new TextDecoder().decode(o.stream).replace("PDF/X-4", "PDF/X-1a")) } : o)) };
    expect(rules(xmpless, profile)).toEqual(["version-id"]);
  });

  it("catches a page without its boxes, or with boxes that don't nest", async () => {
    const { doc, press } = await good();
    const profile = press.intent.profile;
    const page = /\/Type \/Page /;
    expect(rules(change(doc, page, (b) => b.replace(/ \/TrimBox \[[^\]]*\]/, "")), profile)).toEqual(["page-boxes"]);
    expect(rules(change(doc, page, (b) => b.replace("/TrimBox [", "/ArtBox [0 0 1 1] /TrimBox [")), profile)).toEqual(["page-boxes"]);
    expect(rules(change(doc, page, (b) => b.replace(/\/TrimBox \[[^\]]*\]/, "/TrimBox [-5 0 100 100]")), profile)).toEqual(["page-boxes"]);
    expect(rules(change(doc, page, (b) => b.replace(/\/BleedBox \[[^\]]*\]/, "/BleedBox [0 0 9999 300]")), profile)).toEqual(["page-boxes"]);
  });

  it("catches RGB, a font that isn't inside, and what a press file may not hold", async () => {
    const { doc, press } = await good();
    const profile = press.intent.profile;
    expect(rules(change(doc, /\/Type \/Page /, (b) => b.replace("/CS /DeviceCMYK", "/CS /DeviceRGB")), profile)).toEqual(["forbidden"]);
    const painted = { ...doc, objects: doc.objects.map((o) => (o.stream && !/Filter|Type/.test(o.body) ? { ...o, stream: new TextEncoder().encode(`${latin1(o.stream)}\n1 0 0 rg\n`) } : o)) };
    expect(rules(painted, profile)).toEqual(["rgb"]);
    expect(rules(change(doc, /\/Type \/FontDescriptor/, (b) => b.replace(/\/FontFile2 \d+ 0 R/, "")), profile)).toEqual(["font"]);
    const standard = { ...doc, objects: [...doc.objects, { body: "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>" }] };
    expect(checkPdfX(standard, profile)).toEqual([{ rule: "font", message: "The font Helvetica is not embedded." }]);
    for (const name of ["JavaScript", "LZWDecode", "Encrypt", "TR"]) {
      expect(rules({ ...doc, objects: [...doc.objects, { body: `<< /${name} 1 >>` }] }, profile)).toEqual(["forbidden"]);
    }
    // The page's own /TrimBox and /Type are not the transfer function's /TR.
    expect(rules({ ...doc, objects: [...doc.objects, { body: "<< /TrimBox [0 0 1 1] >>" }] }, profile)).toEqual([]);
    // Nor is an ink or a font that happens to be called by a keyword.
    const named = { body: "<< /A [/Separation /PS /DeviceCMYK << /FunctionType 2 /Domain [0 1] /C0 [0 0 0 0] /C1 [0 1 0 0] /N 1 >>] /FontName /JS /BaseFont /TR >>" };
    expect(rules({ ...doc, objects: [...doc.objects, named] }, profile)).toEqual([]);
    const rgbImage = { ...doc, objects: [...doc.objects, { body: "<< /Type /XObject /Subtype /Image /Width 1 /Height 1 /BitsPerComponent 8 /ColorSpace /DeviceRGB /Length 3 >>", stream: new Uint8Array(3) }] };
    expect(rules(rgbImage, profile)).toEqual(["forbidden", "image"]);
  });

  it("catches one separation name standing for two colours", async () => {
    const { doc, press } = await good();
    const twice = {
      ...doc,
      objects: [
        ...doc.objects,
        { body: "<< /A [/Separation /CutContour /DeviceCMYK << /FunctionType 2 /Domain [0 1] /C0 [0 0 0 0] /C1 [0 1 0 0] /N 1 >>] >>" },
        { body: "<< /B [/Separation /CutContour /DeviceCMYK << /FunctionType 2 /Domain [0 1] /C0 [0 0 0 0] /C1 [1 0 0 0] /N 1 >>] >>" },
      ],
    };
    expect(checkPdfX(twice, press.intent.profile)).toEqual([{ rule: "separation", message: "The separation “CutContour” stands for two different colours." }]);
  });
});

describe("preflight", () => {
  const book = async (design: LabelDesign, local: FontBook["local"] = "unsupported"): Promise<FontBook> => ({ ...(await buildFontBook([design])), local });
  const run = (design: LabelDesign, over: Partial<Parameters<typeof preflight>[0]> = {}) =>
    preflight({ designs: [design], condition, geometry: [pressGeometry(design, DEFAULT_PDFX, true)], withDieline: true, ...over });
  const codes = (design: LabelDesign, over: Partial<Parameters<typeof preflight>[0]> = {}) => run(design, over).map((f) => `${f.severity}:${f.code}`);

  it("stops without a CMYK condition, and says a model is a model", () => {
    const design = label([rect()], { background: "#112233" });
    expect(codes(design, { condition: undefined })).toEqual(["error:condition"]);
    expect(codes(design, { condition: { ...condition, space: "rgb" } })).toEqual(["error:condition"]);
    expect(hasErrors(run(design, { condition: undefined }))).toBe(true);
    expect(codes(design)).toEqual(["warning:model-profile"]);
    // A loaded profile is the press's own: nothing to say.
    expect(codes(design, { condition: iccCondition(writeProfile(condition), "icc") })).toEqual([]);
    expect(hasErrors(run(design))).toBe(false);
  });

  it("stops on ink names that would share a plate", () => {
    const inks = [
      { id: "a", name: "Gold", color: "#aa8800", kind: "spot" as const },
      { id: "b", name: "gold ", color: "#bb9900", kind: "metallic" as const },
    ];
    const used = label([rect({ spots: [{ inkId: "a", part: "layer" }] }), rect({ id: "c", spots: [{ inkId: "b", part: "layer" }] })], { spotInks: inks, background: "#112233" });
    expect(run(used).find((f) => f.code === "ink-names")).toMatchObject({ severity: "error" });
    // Inks nothing prints in are no plates at all.
    expect(codes(label([rect()], { spotInks: inks, background: "#112233" }))).toEqual(["warning:model-profile"]);
    const cut = addDieline(label([rect({ spots: [{ inkId: "a", part: "layer" }] })], { spotInks: [inks[0]], background: "#112233" }), rectPath(5, 5, 90, 40), { ...DEFAULT_DIELINE, name: "Gold" }).design;
    expect(run(cut, { geometry: [pressGeometry(cut, DEFAULT_PDFX, true)] }).find((f) => f.code === "dieline-name")).toMatchObject({ severity: "error" });
    // Left out of the export, the dieline's name clashes with nothing.
    expect(run(cut, { withDieline: false }).some((f) => f.code === "dieline-name")).toBe(false);
  });

  it("says what type will be a picture, and why, by what the browser can read", async () => {
    // Two weights of one missing family that both count as bold: one name, said once.
    const design = label([text({}, { fontFamily: "Arial" }), text({ id: "b6" }, { fontFamily: "Verdana", fontWeight: 600 }), text({ id: "b7" }, { fontFamily: "Verdana", fontWeight: 700 }), text({ id: "i" }, { italic: true }), text({ id: "ok" })], { background: "#112233" });
    const find = async (local: FontBook["local"]) => run(design, { book: await book(design, local) }).filter((f) => f.code.startsWith("font"));
    expect((await find("unsupported")).map((f) => `${f.severity}:${f.code}`)).toEqual(["warning:font-missing", "warning:font-style", "info:fonts"]);
    expect((await find("unsupported"))[0].message).toMatch(/No font file here.*: Arial, Verdana Bold\. .*upload the fonts/);
    // Where the browser can ask for them, the export will: a note, not a warning.
    expect((await find("prompt")).map((f) => `${f.severity}:${f.code}`)).toEqual(["warning:font-style", "info:font-ask", "info:fonts"]);
    expect((await find("denied"))[0].message).toMatch(/refused/);
    expect((await find("unsupported"))[2].message).toBe("1 font embedded: TestSans-Regular.");
    expect((await find("unsupported"))[0].message).toContain(": Arial, Verdana Bold. ");
  });

  it("says which spot layers print in process colour, and stops on layers that can't be drawn", () => {
    const design = label([rect()], { background: "#112233" });
    const found = run(design, { report: { vector: 1, raster: [], dropped: ["Photo"], spotLost: [{ name: "Badge", ink: "Gold" }, { name: "Seal", ink: "Gold" }] } });
    expect(found.map((f) => `${f.severity}:${f.code}`)).toEqual(["error:dropped", "warning:model-profile", "warning:spot-process"]);
    expect(found[2].message).toMatch(/Badge, Seal are in the spot ink Gold/);
  });

  it("finds artwork that stops at the cut instead of running into the bleed", () => {
    const page = pressGeometry(label([]), { ...DEFAULT_PDFX, bleed: 3 }, true);
    const flush = rect({ name: "Flush", x: 0, y: 0, width: 100, height: 20 });
    const bled = rect({ name: "Bled", x: -3, y: 30, width: 106, height: 23 });
    const inside = rect({ name: "Inside", x: 20, y: 10, width: 20, height: 10 });
    const short = rect({ name: "Short", x: 60, y: 30, width: 41, height: 10 });
    expect(shortOfBleed({ elements: [flush, bled, inside, short], background: "#ffffff" }, page)).toEqual(["Flush", "Short"]);
    expect(shortOfBleed({ elements: [flush], background: "#ffffff" }, { ...page, bleed: page.trim })).toEqual([]);
    const design = label([flush]);
    expect(codes(design, { geometry: [page] })).toEqual(["warning:model-profile", "warning:bleed"]);
    // A paper colour fills the bleed whatever the layers do.
    expect(codes(label([flush], { background: "#ffeecc" }), { geometry: [page] })).toEqual(["warning:model-profile"]);
    expect(codes(design, { geometry: [{ ...page, bleed: page.trim }] })).toEqual(["warning:model-profile", "info:no-bleed"]);
  });

  it("flags pictures too coarse for print", () => {
    const design = label([rect()], { background: "#112233" });
    const found = run(design, { pictures: [{ name: "Logo", ppi: 72.4 }, { name: "Photo", ppi: 300 }] });
    expect(found.filter((f) => f.code === "resolution").map((f) => f.message)).toEqual(["Logo is only 72 ppi at the size it prints (under 150): it will look soft."]);
  });
});

describe("the settings", () => {
  it("are read back checked", () => {
    expect(normalizePdfx(null)).toEqual(DEFAULT_PDFX);
    expect(normalizePdfx({ enabled: true, bleed: 99, marks: { crop: false, colorBars: true, registration: "yes" }, markOffset: -4, pureBlack: false })).toEqual({
      enabled: true,
      bleed: 25,
      marks: { crop: false, bleed: false, registration: false, colorBars: true },
      markOffset: 0,
      pureBlack: false,
    });
    expect(sanitizeSettings({ pdfx: { enabled: true, bleed: 2 } }).pdfx).toMatchObject({ enabled: true, bleed: 2 });
  });

  it("make a PDF/X-4 only of a PDF of the whole label or its sheets", () => {
    const on = { ...DEFAULT_EXPORT, format: "pdf" as const, pdfx: { ...DEFAULT_PDFX, enabled: true } };
    expect(DEFAULT_EXPORT.pdfx.enabled).toBe(false);
    expect(exportsPdfX(on)).toBe(true);
    expect(exportsPdfX({ ...on, source: "sheet" })).toBe(true);
    expect(exportsPdfX({ ...on, source: "selection" })).toBe(false);
    expect(exportsPdfX({ ...on, source: "slices" })).toBe(false);
    expect(exportsPdfX({ ...on, format: "png" })).toBe(false);
    expect(exportsPdfX({ ...on, pdfx: DEFAULT_PDFX })).toBe(false);
  });
});

describe("strings, dates and font tables", () => {
  it("writes text plainly where it can, and as UTF-16 where it can't", () => {
    expect(pdfTextString("Jar (50 ml) \\ lid")).toBe("(Jar \\(50 ml\\) \\\\ lid)");
    expect(pdfTextString("Tést")).toBe("<FEFF005400E900730074>");
    expect(pdfTextString("a\nb")).toBe("(a b)");
  });

  it("writes one moment the way each place wants it", () => {
    const at = new Date("2026-03-04T05:06:07Z");
    expect(pdfDate(at)).toBe("D:20260304050607Z");
    expect(xmpDate(at)).toBe("2026-03-04T05:06:07Z");
  });

  it("lists the widths of the glyphs used, runs together, and each glyph's text", () => {
    const font = parseFont(testFont({ chars: "ABCDE" }));
    const used = new Map([
      [1, "A"],
      [2, "B"],
      [3, "C"],
      [5, "E"],
    ]);
    expect(widthsArray(font, used)).toBe(`[1 [${testAdvance(1)} ${testAdvance(2)} ${testAdvance(3)}] 5 [${testAdvance(5)}]]`);
    const map = toUnicodeMap(new Map([...used, [0, "?"], [7, "😀"]]));
    expect(map).toContain("5 beginbfchar\n<0001> <0041>\n<0002> <0042>\n<0003> <0043>\n<0005> <0045>\n<0007> <D83DDE00>\nendbfchar");
    expect(map).toContain("1 begincodespacerange\n<0000> <FFFF>\nendcodespacerange");
  });
});
