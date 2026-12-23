import { describe, expect, it } from "vitest";
import type { LabelDesign, LabelElement, ShapeElement, TextElement } from "../../types";
import { DEFAULT_TYPOGRAPHY, createBlankDesign } from "../defaults";
import { defaultStyle } from "../layerStyle";
import { normalizeDesign } from "../storage";
import { importSvg, parseTransform, placeImport, withFillRule } from "./importSvg";
import { PDF_CAPS, pdfText, scenesToPdf, standardFont, winAnsiEncodable } from "./pdf";
import type { SceneGroup, SceneNode } from "./scene";
import { buildScene, cropScene, drawnBounds, pageScene, parseColor } from "./scene";
import { idFrom, sceneToSvg } from "./svg";
import { parsePathD } from "../paths/bezier";

const NONE = { style: "none" as const, width: 0, color: "#000000", radius: 0 };
const geometry = { rotation: 0, visible: true };

const rect = (patch: Partial<ShapeElement> = {}): ShapeElement => ({ ...geometry, id: "box", name: "Box", type: "shape", x: 10, y: 5, width: 30, height: 20, fill: "#336699", border: NONE, ...patch });

const label = (elements: LabelElement[], extra: Partial<LabelDesign> = {}): LabelDesign => ({
  ...createBlankDesign("Jar & <Lid>"),
  width: 100,
  height: 50,
  background: "#ffffff",
  border: NONE,
  elements,
  ...extra,
});

const text = (patch: Partial<TextElement> = {}): TextElement => ({
  ...geometry,
  id: "t",
  name: "Title",
  type: "text",
  x: 5,
  y: 5,
  width: 60,
  height: 12,
  text: "Lime & Juice",
  typography: { ...DEFAULT_TYPOGRAPHY, fontSize: 12, color: "#112233" },
  ...patch,
});

const layers = (root: SceneGroup): SceneGroup[] => {
  const out: SceneGroup[] = [];
  const walk = (n: SceneNode) => {
    if (n.type !== "group") return;
    if (n.role === "layer") out.push(n);
    n.children.forEach(walk);
  };
  walk(root);
  return out;
};

const parse = (svg: string) => new DOMParser().parseFromString(svg, "image/svg+xml");

describe("a design as a vector scene", () => {
  it("writes each layer as a named group with its own transform, in its layer group", async () => {
    const design = label(
      [
        rect({ rotation: 30, border: { style: "solid", width: 1, color: "#ff0000", radius: 2 } }),
        rect({ id: "dot", name: "Dot", shape: "ellipse", x: 50, y: 10, width: 10, height: 10, fill: "#00aa00", groupId: "g1", opacity: 50 }),
        text({ groupId: "g1" }),
        rect({ id: "ghost", name: "Hidden", visible: false }),
      ],
      { groups: [{ id: "g1", name: "Front", visible: true, collapsed: false }] }
    );
    const scene = await buildScene(design, { number: 1 });
    expect(scene.report).toEqual({ vector: 3, raster: [], dropped: [] });
    const [box, dot, title] = layers(scene.root);
    expect(box.name).toBe("Box");
    // Turned 30° about the box's centre (25, 15).
    const c = Math.cos(Math.PI / 6);
    const s = Math.sin(Math.PI / 6);
    expect(box.matrix!.slice(0, 4).map((v) => +v.toFixed(4))).toEqual([c, s, -s, c].map((v) => +v.toFixed(4)));
    expect(box.matrix![4]).toBeCloseTo(25 - 15 * c + 10 * s, 3);
    expect(dot.opacity).toBe(0.5);
    expect(title.children[0]).toMatchObject({ type: "text", color: "#112233", anchor: "start", lines: [{ text: "Lime & Juice" }] });
    // Background, the box, then the group holding the other two.
    const top = scene.root.children as SceneGroup[];
    expect(top.map((n) => n.name)).toEqual(["Background", "Box", "Front"]);
    expect(top[2].children).toHaveLength(2);
  });

  it("is real SVG: shapes as shapes, type as type, names kept three ways", async () => {
    const design = label([rect({ border: { style: "dashed", width: 1, color: "#ff0000", radius: 2 } }), rect({ id: "dot", name: "Dot 1", shape: "ellipse", x: 50, y: 10, width: 10, height: 10 }), text({ rotation: 90 })]);
    const svg = sceneToSvg(await buildScene(design, { number: 1 }));
    const doc = parse(svg);
    expect(doc.getElementsByTagName("parsererror")).toHaveLength(0);
    const root = doc.documentElement;
    expect(root.getAttribute("width")).toBe("100mm");
    expect(root.getAttribute("viewBox")).toBe("0 0 100 50");
    expect(doc.getElementsByTagName("title")[0].textContent).toBe("Jar & <Lid>");
    const box = doc.getElementById("Box")!;
    expect(box.getAttribute("data-name")).toBe("Box");
    expect(box.getAttribute("inkscape:label")).toBe("Box");
    expect(box.getAttribute("transform")).toBe("translate(10 5)");
    // The fill to the edge, the dashed border inside it.
    const [fill, stroke] = Array.from(box.getElementsByTagName("rect"));
    expect(fill.getAttribute("fill")).toBe("#336699");
    expect(fill.getAttribute("rx")).toBe("2");
    expect(stroke.getAttribute("stroke")).toBe("#ff0000");
    expect(stroke.getAttribute("stroke-dasharray")).toBe("3 2");
    expect(stroke.getAttribute("x")).toBe("0.5");
    expect(doc.getElementById("Dot_1")!.getElementsByTagName("ellipse")).toHaveLength(1);
    const type = doc.getElementById("Title")!;
    expect(type.getAttribute("transform")).toMatch(/^matrix\(0 1 -1 0 /);
    expect(type.getElementsByTagName("tspan")[0].textContent).toBe("Lime & Juice");
    expect(type.getElementsByTagName("text")[0].getAttribute("font-family")).toBe("Arial, Helvetica, sans-serif");
    expect(svg).not.toContain("<image");
    expect(svg).not.toContain("foreignObject");
  });

  it("embeds only the layer that must be pixels, and says why", async () => {
    const shadowed = rect({ id: "s", name: "Shadowed", layerStyle: { dropShadow: defaultStyle("dropShadow"), blendMode: "multiply" } });
    const design = label([rect(), shadowed, rect({ id: "top", name: "Top", x: 60 })]);
    const asked: LabelDesign[] = [];
    const scene = await buildScene(design, {
      number: 1,
      rasterize: async (d, _n, transparent) => {
        asked.push(d);
        expect(transparent).toBe(true);
        return { href: "data:image/png;base64,AAAA", x: 9, y: 4, width: 33, height: 24 };
      },
    });
    expect(scene.report).toEqual({ vector: 2, raster: [{ name: "Shadowed", reason: "style" }], dropped: [] });
    // Drawn alone, on nothing, without its blend mode — that goes on the picture.
    expect(asked).toHaveLength(1);
    expect(asked[0].elements.map((e) => e.id)).toEqual(["s"]);
    expect(asked[0].background).toBe("transparent");
    expect(asked[0].elements[0].layerStyle?.blendMode).toBeUndefined();
    const picture = layers(scene.root)[1];
    expect(picture).toMatchObject({ name: "Shadowed", blend: "multiply", children: [{ type: "image", x: 9, y: 4, width: 33, height: 24 }] });
    expect(sceneToSvg(scene)).toContain('style="mix-blend-mode:multiply"');
    // With no rasteriser the layer is reported, not silently lost.
    expect((await buildScene(design, { number: 1 })).report.dropped).toEqual(["Shadowed"]);
  });

  it("flattens what lies under an adjustment layer, and nothing above it", async () => {
    const adjust = { ...geometry, id: "adj", name: "Levels", type: "adjustment", x: 0, y: 0, width: 100, height: 50, adjustment: { kind: "brightnessContrast", brightness: 10, contrast: 0, legacy: false } } as LabelElement;
    const design = label([rect(), adjust, rect({ id: "top", name: "Top", x: 60 })]);
    const scene = await buildScene(design, { number: 1, rasterize: async (d, _n, transparent) => (transparent ? null : { href: "data:image/png;base64,AAAA", x: 0, y: 0, width: d.width, height: d.height }) });
    expect(scene.report.raster.map((r) => [r.name, r.reason])).toEqual([["Box", "adjustment"], ["Levels", "adjustment"]]);
    expect(layers(scene.root).map((l) => l.name)).toEqual(["Box + Levels", "Top"]);
  });

  it("resolves a pen shape's holes into one outline", async () => {
    const outer = parsePathD("M0 0 H1 V1 H0 Z").subpaths[0];
    const hole = { ...parsePathD("M0.25 0.25 H0.75 V0.75 H0.25 Z").subpaths[0], op: "subtract" as const };
    const design = label([rect({ shape: "path", path: { subpaths: [outer, hole] } })]);
    const svg = sceneToSvg(await buildScene(design, { number: 1 }));
    const path = parse(svg).getElementById("Box")!.getElementsByTagName("path")[0];
    expect(path.getAttribute("fill-rule")).toBe("evenodd");
    // Two loops, in millimetres of the 30 × 20 box.
    expect(path.getAttribute("d")!.match(/M/g)).toHaveLength(2);
    expect(path.getAttribute("d")).toContain("7.5 5");
    expect(svg).not.toContain("<mask");
  });

  it("trims layers exported on their own to what they draw", async () => {
    const turned = rect({ rotation: 90, border: { style: "solid", width: 1, color: "#000000", radius: 0 } });
    const design = label([turned], { background: "transparent" });
    const scene = await buildScene(design, { number: 1 });
    // 30 × 20 about (25, 15), turned a quarter: 20 × 30. (A box's border is inside it; only a pen path's stroke overhangs.)
    const box = drawnBounds(scene, design.elements)!;
    expect(box).toEqual({ x: 15, y: 0, width: 20, height: 30 });
    const svg = sceneToSvg(cropScene(scene, box.x, box.y, box.width, box.height));
    expect(svg).toContain('width="20mm" height="30mm" viewBox="0 0 20 30"');
    expect(svg).toContain('transform="translate(-15 0)"');
    expect(drawnBounds(scene, [])).toBeNull();
  });

  it("lays labels out on a sheet, each at its place", async () => {
    const one = await buildScene(label([rect()]), { number: 1 });
    const page = pageScene("Sheet", 210, 297, [{ scene: one, x: 10, y: 10 }, { scene: one, x: 114, y: 10 }]);
    const svg = sceneToSvg(page);
    expect(svg).toContain('width="210mm"');
    expect(svg.match(/transform="translate\(114 10\)"/g)).toHaveLength(1);
    // The same layer twice: ids stay unique.
    expect(svg).toContain('id="Box"');
    expect(svg).toContain('id="Box_2"');
    expect(page.report.vector).toBe(2);
  });
});

describe("names and colours", () => {
  it("makes ids XML takes", () => {
    expect(idFrom("PANTONE 186 C")).toBe("PANTONE_186_C");
    expect(idFrom("1st layer")).toBe("layer_1st_layer");
    expect(idFrom("Größe")).toMatch(/^Gro/);
  });

  it("reads the colours layers are written in", () => {
    expect(parseColor("#f00")).toEqual({ r: 1, g: 0, b: 0, a: 1 });
    expect(parseColor("rgba(0, 128, 255, 0.5)")).toMatchObject({ r: 0, a: 0.5 });
    expect(parseColor("linear-gradient(red, blue)")).toBeNull();
  });
});

describe("a vector PDF", () => {
  const body = (parts: Uint8Array[]) => parts.map((p) => Array.from(p, (b) => String.fromCharCode(b)).join("")).join("");

  it("draws paths and sets type, with opacity as a transparency group", async () => {
    const design = label([rect({ rotation: 30, opacity: 50, border: { style: "solid", width: 1, color: "#ff0000", radius: 0 } }), text()]);
    const scene = await buildScene(design, { number: 1, caps: PDF_CAPS, lines: () => [{ text: "Lime & Juice", x: 0, width: 25, baseline: 4, last: true }] });
    expect(scene.report.vector).toBe(2);
    const pdf = body(await scenesToPdf([scene], { decode: async () => null }));
    expect(pdf.startsWith("%PDF-1.4\n")).toBe(true);
    // 100 × 50 mm, in points.
    expect(pdf).toContain("/MediaBox [0 0 283.4646 141.7323]");
    expect(pdf).toContain("2.8346 0 0 -2.8346 0 141.7323 cm");
    expect(pdf).toContain("0.2 0.4 0.6 rg");
    expect(pdf).toContain("1 0 0 RG 1 w");
    expect(pdf).toMatch(/0\.5 0\.5 m 29\.5 0\.5 l 29\.5 19\.5 l 0\.5 19\.5 l h\nB/);
    expect(pdf).toContain("/Subtype /Form");
    expect(pdf).toContain("/ca 0.5 /CA 0.5");
    expect(pdf).toContain("/BaseFont /Helvetica /Encoding /WinAnsiEncoding");
    expect(pdf).toContain("1 0 0 -1 0 4 Tm (Lime & Juice) Tj");
    expect(pdf).not.toContain("/Subtype /Image");
    // Every object where the cross-reference table says it is.
    const xref = Number(/startxref\n(\d+)\n%%EOF/.exec(pdf)![1]);
    const table = pdf.slice(xref).split("\n");
    const count = Number(table[1].split(" ")[1]);
    for (let id = 1; id < count; id += 1) {
      const at = Number(table[2 + id].slice(0, 10));
      expect(pdf.slice(at, at + `${id} 0 obj`.length)).toBe(`${id} 0 obj`);
    }
  });

  it("keeps type as type only in fonts every reader has, and pictures the rest", async () => {
    expect(standardFont({ family: "Arial, Helvetica, sans-serif", weight: 700, italic: true })).toBe("Helvetica-BoldOblique");
    expect(standardFont({ family: "'Times New Roman', Times, serif", weight: 400, italic: true })).toBe("Times-Italic");
    expect(standardFont({ family: "Georgia, serif", weight: 400, italic: false })).toBeNull();
    expect(winAnsiEncodable("Café – 5 €")).toBe(true);
    expect(winAnsiEncodable("日本")).toBe(false);
    expect(pdfText("a(b)\\ é")).toBe("(a\\(b\\)\\\\ \\351)");
    const fancy = text({ typography: { ...DEFAULT_TYPOGRAPHY, fontFamily: "Georgia, serif" } });
    const scene = await buildScene(label([fancy]), { number: 1, caps: PDF_CAPS, rasterize: async () => ({ href: "data:image/png;base64,AAAA", x: 5, y: 5, width: 20, height: 4 }) });
    expect(scene.report.raster).toEqual([{ name: "Title", reason: "font" }]);
    const pdf = body(await scenesToPdf([scene], { decode: async () => ({ width: 2, height: 1, rgb: new Uint8Array([1, 2, 3]), alpha: new Uint8Array([4]) }) }));
    expect(pdf).toContain("/Subtype /Image /Width 2 /Height 1 /BitsPerComponent 8 /ColorSpace /DeviceRGB /Filter /FlateDecode /SMask");
    expect(pdf).toContain("20 0 0 -4 5 9 cm /Im1 Do");
  });
});

describe("SVG import", () => {
  let n = 0;
  const makeId = () => `id${(n += 1)}`;
  const read = (svg: string) => importSvg(svg, { makeId })!;

  it("is not fooled by what isn't SVG", () => {
    expect(importSvg("<html><body/></html>")).toBeNull();
    expect(importSvg("not xml at all <")).toBeNull();
  });

  it("brings rectangles and ellipses in as shape layers, at the file's physical size", () => {
    const out = read(
      `<svg xmlns="http://www.w3.org/2000/svg" width="100mm" height="50mm" viewBox="0 0 200 100">
        <rect id="Panel" x="20" y="10" width="60" height="40" rx="4" fill="#336699" stroke="#ff0000" stroke-width="2"/>
        <circle cx="150" cy="50" r="20" fill="rgb(0, 170, 0)" opacity="0.5"/>
      </svg>`
    );
    expect(out).toMatchObject({ width: 100, height: 50, report: { shapes: 2, texts: 0, images: 0, skipped: [] } });
    const [panel, dot] = out.elements as ShapeElement[];
    // Half a millimetre to the unit; the 1 mm stroke straddles the outline, the layer's border sits inside its box.
    expect(panel).toMatchObject({ type: "shape", name: "Panel", x: 9.5, y: 4.5, width: 31, height: 21, rotation: 0, fill: "#336699", border: { style: "solid", width: 1, color: "#ff0000", radius: 2.5 } });
    expect(panel.shape).toBeUndefined();
    expect(dot).toMatchObject({ shape: "ellipse", name: "Ellipse 1", x: 65, y: 15, width: 20, height: 20, fill: "#00aa00", opacity: 50 });
  });

  it("works transforms in: a turned rectangle stays a rectangle, a skewed one becomes a path", () => {
    const out = read(
      `<svg xmlns="http://www.w3.org/2000/svg" width="100mm" height="100mm" viewBox="0 0 100 100">
        <g transform="translate(50 50)"><rect x="-10" y="-5" width="20" height="10" transform="rotate(90) scale(2)"/></g>
        <rect width="10" height="10" transform="skewX(45)"/>
      </svg>`
    );
    const [turned, skewed] = out.elements as ShapeElement[];
    expect(turned).toMatchObject({ x: 30, y: 40, width: 40, height: 20, rotation: 90, fill: "#000000" });
    expect(turned.shape).toBeUndefined();
    expect(skewed).toMatchObject({ shape: "path", x: 0, y: 0, width: 20, height: 10 });
    expect(skewed.path!.subpaths[0].points).toHaveLength(4);
    expect(parseTransform("translate(10,20) scale(2)")).toEqual([2, 0, 0, 2, 10, 20]);
  });

  it("reads paths as editable outlines, holes cut by the file's fill rule", () => {
    const out = read(
      `<svg xmlns="http://www.w3.org/2000/svg" width="96" height="96">
        <path id="ring" fill-rule="evenodd" fill="#ff0000" d="M0 0 H96 V96 H0 Z M24 24 H72 V72 H24 Z"/>
        <polyline points="0,0 48,48 96,0" fill="none" stroke="black" stroke-width="4" stroke-dasharray="4 2"/>
        <line x1="0" y1="48" x2="96" y2="48" stroke="#00f"/>
      </svg>`
    );
    const [ring, zig, line] = out.elements as ShapeElement[];
    expect(out.width).toBeCloseTo(25.4, 3);
    expect(ring).toMatchObject({ shape: "path", name: "ring", x: 0, y: 0, width: 25.4, height: 25.4, fill: "#ff0000" });
    expect(ring.path!.subpaths.map((sp) => sp.op)).toEqual(["combine", "subtract"]);
    expect(ring.path!.subpaths[1].points[0]).toEqual({ x: 0.25, y: 0.25 });
    expect(zig).toMatchObject({ fill: "none", border: { style: "dashed", color: "#000000" } });
    expect(zig.border.width).toBeCloseTo(4 * (25.4 / 96), 2);
    expect(zig.path!.subpaths[0].closed).toBe(false);
    // A hairline still has a box to pick up, the line through its middle.
    expect(line).toMatchObject({ name: "Line 1", fill: "none", height: 0.5, border: { color: "#0000ff" } });
    expect(line.path!.subpaths[0].points.map((p) => p.y)).toEqual([0.5, 0.5]);
    // The same two loops wound the same way fill solid under nonzero: no hole.
    expect(withFillRule(parsePathD("M0 0 H96 V96 H0 Z M24 24 H72 V72 H24 Z"), "nonzero").subpaths.map((sp) => sp.op)).toEqual(["combine", "combine"]);
    expect(withFillRule(parsePathD("M0 0 H96 V96 H0 Z M24 24 V72 H72 V24 Z"), "nonzero").subpaths.map((sp) => sp.op)).toEqual(["combine", "subtract"]);
  });

  it("follows style sheets and inheritance, as drawing programs write them", () => {
    const out = read(
      `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 96 96">
        <defs><style>.cls-1{fill:#e4002b;}.cls-2{fill:none;stroke:#231f20;stroke-miterlimit:10;stroke-width:2px;} rect{opacity:.5}</style></defs>
        <g id="Layer_x20_1" fill="#00ff00"><rect class="cls-1" width="48" height="48"/><rect class="cls-2" x="48" width="48" height="48"/><rect y="48" width="48" height="48" style="fill: navy"/><path d="M48 48h48v48z"/></g>
      </svg>`
    );
    const [a, b, c, d] = out.elements as ShapeElement[];
    expect(a).toMatchObject({ fill: "#e4002b", opacity: 50 });
    expect(b).toMatchObject({ fill: "none", border: { color: "#231f20", style: "solid" } });
    expect(c.fill).toBe("#000080");
    expect(d.fill).toBe("#00ff00");
    expect(out.groups).toEqual([expect.objectContaining({ name: "Layer 1" })]);
    expect(out.elements.every((e) => e.groupId === out.groups[0].id)).toBe(true);
  });

  it("brings type in as type, and pictures as image layers", () => {
    const out = read(
      `<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" width="96" height="96">
        <text x="48" y="20" font-family="Georgia" font-size="12" font-weight="bold" text-anchor="middle" fill="#123456"><tspan x="48" y="20">Lime</tspan><tspan x="48" y="38">Juice</tspan></text>
        <image x="10" y="50" width="20" height="10" xlink:href="data:image/png;base64,AAAA"/>
        <image x="0" y="0" width="5" height="5" href="logo.png"/>
        <foreignObject width="10" height="10"/>
      </svg>`
    );
    const [type, picture] = out.elements;
    expect(type).toMatchObject({ type: "text", text: "Lime\nJuice", textMode: "point", rotation: 0 });
    expect((type as TextElement).typography).toMatchObject({ fontFamily: "Georgia", fontWeight: 700, align: "center", color: "#123456", lineHeight: 1.5 });
    // 12 px is 9 pt.
    expect((type as TextElement).typography.fontSize).toBe(9);
    // Centred on x = 48 px.
    expect(type.x + type.width / 2).toBeCloseTo(48 * (25.4 / 96), 3);
    expect(picture).toMatchObject({ type: "image", src: "data:image/png;base64,AAAA", fit: "contain" });
    expect(out.report).toMatchObject({ texts: 1, images: 1, skipped: ["image", "foreignobject"] });
  });

  it("says what it had to leave out, and stops at a full design", () => {
    const out = importSvg(
      `<svg xmlns="http://www.w3.org/2000/svg" width="96" height="96">
        <defs><linearGradient id="g"><stop offset="0" stop-color="#ff0000"/><stop offset="1" style="stop-color:#0000ff"/></linearGradient><clipPath id="c"><rect width="5" height="5"/></clipPath></defs>
        <circle r="5" fill="url(#g)" clip-path="url(#c)"/><rect width="10" height="10"/><rect width="10" height="10"/>
      </svg>`,
      { makeId, maxElements: 2 }
    )!;
    expect(out.elements).toHaveLength(2);
    // A gradient on anything but a plain rectangle: the colour at its middle.
    expect((out.elements[0] as ShapeElement).fill).toBe("#ff0000");
    expect(out.report).toMatchObject({ shapes: 2, overflow: 1, skipped: ["clipPath", "gradient"] });
  });

  it("keeps a gradient on a plain rectangle as a gradient fill layer", () => {
    const out = read(
      `<svg xmlns="http://www.w3.org/2000/svg" width="96" height="48">
        <defs><linearGradient id="g" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#ff0000"/><stop offset="100%" stop-color="#0000ff" stop-opacity="0.5"/></linearGradient>
        <radialGradient id="r" gradientUnits="userSpaceOnUse" cx="48" cy="24" r="24" xlink:href="#g" xmlns:xlink="http://www.w3.org/1999/xlink"/></defs>
        <rect id="Sky" width="96" height="48" fill="url(#g)" style="mix-blend-mode:multiply"/><rect x="0" y="0" width="96" height="48" fill="url(#r)"/>
      </svg>`
    );
    expect(out.report.skipped).toEqual([]);
    const [sky, sun] = out.elements;
    expect(sky).toMatchObject({
      type: "adjustment",
      name: "Sky",
      x: 0,
      y: 0,
      width: 25.4,
      height: 12.7,
      layerStyle: { blendMode: "multiply" },
      adjustment: { kind: "gradientFill", style: "linear", line: { x1: 0, y1: 0, x2: 0, y2: 1 }, gradient: { stops: [{ offset: 0, color: "#ff0000" }, { offset: 1, color: "#0000ff", opacity: 50 }] } },
    });
    // Centred, reaching the right edge; its stops are the gradient's it points at.
    expect(sun).toMatchObject({ adjustment: { style: "radial", line: { x1: 0.5, y1: 0.5, x2: 0.75, y2: 0.5 } } });
  });

  it("puts a drawing on a label at its own size, or shrunk to fit", () => {
    const small = read(`<svg xmlns="http://www.w3.org/2000/svg" width="20mm" height="10mm" viewBox="0 0 20 10"><rect width="20" height="10" stroke="red" stroke-width="1"/></svg>`);
    expect(placeImport(small, { width: 100, height: 50 })[0]).toMatchObject({ x: 39.5, y: 19.5, width: 21, height: 11 });
    const big = read(`<svg xmlns="http://www.w3.org/2000/svg" width="200mm" height="50mm" viewBox="0 0 200 50"><rect width="200" height="50" stroke="red" stroke-width="2"/></svg>`);
    expect(placeImport(big, { width: 100, height: 50 })[0]).toMatchObject({ x: -0.5, y: 12, width: 101, height: 26, border: { width: 1 } });
  });

  it("gets back the layers a label was exported with", async () => {
    const hole = { subpaths: [parsePathD("M0 0 H1 V1 H0 Z").subpaths[0], { ...parsePathD("M0.25 0.25 H0.75 V0.75 H0.25 Z").subpaths[0], op: "subtract" as const }] };
    const design = label(
      [
        rect({ rotation: 30, border: { style: "solid", width: 1, color: "#ff0000", radius: 2 } }),
        rect({ id: "dot", name: "Dot", shape: "ellipse", x: 50, y: 10, width: 10, height: 12, fill: "#00aa00", opacity: 50, groupId: "g1" }),
        rect({ id: "ring", name: "Ring", shape: "path", path: hole, x: 70, y: 20, width: 20, height: 20, groupId: "g1" }),
        text({ groupId: "g1" }),
      ],
      { groups: [{ id: "g1", name: "Front", visible: true, collapsed: false }], background: "#fffbe6", border: { style: "solid", width: 0.6, color: "#333333", radius: 0 } }
    );
    const fade = { ...geometry, id: "fade", name: "Fade", type: "adjustment", x: 0, y: 40, width: 100, height: 10, layerStyle: { blendMode: "screen" }, adjustment: { kind: "gradientFill", gradient: { stops: [{ offset: 0, color: "#ffcc00" }, { offset: 1, color: "#ff3300" }] }, style: "linear", angle: 0, scale: 100, reverse: false } } as LabelElement;
    const back = read(sceneToSvg(await buildScene({ ...design, elements: [...design.elements, fade] }, { number: 1 })));
    expect(back).toMatchObject({ width: 100, height: 50, background: "#fffbe6", border: { style: "solid", width: 0.6, color: "#333333", radius: 0.3 }, report: { shapes: 4, texts: 1, skipped: [] } });
    // The gradient is still a gradient, running the way it ran, blending as it blended.
    expect(back.elements[4]).toMatchObject({ type: "adjustment", name: "Fade", x: 0, y: 40, width: 100, height: 10, layerStyle: { blendMode: "screen" }, adjustment: { kind: "gradientFill", style: "linear", line: { x1: 0, y1: 0.5, x2: 1, y2: 0.5 } } });
    const [box, dot, ring, title] = back.elements;
    expect(box).toMatchObject({ type: "shape", name: "Box", x: 10, y: 5, width: 30, height: 20, rotation: 30, fill: "#336699", border: { style: "solid", width: 1, color: "#ff0000", radius: 2 } });
    expect(dot).toMatchObject({ shape: "ellipse", name: "Dot", x: 50, y: 10, width: 10, height: 12, opacity: 50 });
    expect(ring).toMatchObject({ shape: "path", name: "Ring", x: 70, y: 20, width: 20, height: 20 });
    expect((ring as ShapeElement).path!.subpaths.map((sp) => sp.op)).toEqual(["combine", "subtract"]);
    expect(title).toMatchObject({ type: "text", name: "Title", text: "Lime & Juice" });
    expect(back.groups).toEqual([expect.objectContaining({ name: "Front" })]);
    expect([dot, ring, title].every((e) => e.groupId === back.groups[0].id)).toBe(true);
    // And what comes back is a design the editor saves and loads as it is.
    const saved = normalizeDesign({ ...design, elements: back.elements, groups: back.groups })!;
    expect(saved.elements.map((e) => e.name)).toEqual(["Box", "Dot", "Ring", "Title", "Fade"]);
    expect(saved.elements[4]).toMatchObject({ type: "adjustment", adjustment: { kind: "gradientFill" } });
  });
});

describe("importSvg: a drawing with more shapes than fit", () => {
  it("stops reading at the limit, and still counts what didn't fit", () => {
    const svg = '<svg xmlns="http://www.w3.org/2000/svg" width="100" height="50">' + '<rect width="1" height="1"/>'.repeat(30) + '<g><rect width="1" height="1"/><circle r="1"/><g><path d="M0 0L1 1"/></g></g></svg>';
    const out = importSvg(svg, { maxElements: 10 })!;
    expect(out.elements).toHaveLength(10);
    expect(out.report.overflow).toBe(23);
  });

  it("is quick about a drawing far over the limit", () => {
    const svg = '<svg xmlns="http://www.w3.org/2000/svg" width="100" height="50">' + '<rect width="1" height="1" style="fill:red;stroke:blue"/>'.repeat(40_000) + "</svg>";
    const t = performance.now();
    const out = importSvg(svg, { maxElements: 200 })!;
    expect(out.elements).toHaveLength(200);
    expect(out.report.overflow).toBe(39_800);
    expect(performance.now() - t).toBeLessThan(3000);
  });
});
