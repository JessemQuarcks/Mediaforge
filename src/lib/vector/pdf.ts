/**
 * Vector scenes (`scene.ts`) written as a PDF whose pages are drawn, not
 * pictured: paths are path operators, type is type in the standard fonts,
 * and only what a scene already holds as a picture is an image. A press or
 * a cutter gets edges at its own resolution.
 *
 * Coordinates stay in millimetres from the page's top-left corner (one
 * matrix at the start of each page turns them into points from the bottom).
 * Opacity and blend modes are real: a group with either is a transparency
 * group, composited as a whole.
 */
import type { VectorPath } from "../../types";
import { isStraight, segments } from "../paths/bezier";
import type { Mat, Scene, SceneCaps, SceneFont, SceneGroup, SceneImage, SceneNode, ScenePath, SceneText } from "./scene";
import { applyMat, IDENTITY, invertMat, multiply, parseColor } from "./scene";

/* -------------------------------------------------------------------------
 * Type: the standard fonts
 * ---------------------------------------------------------------------- */

type Face = "Helvetica" | "Times" | "Courier";

// i18n-ignore: font names.
const FACES: Record<string, Face> = {
  arial: "Helvetica",
  helvetica: "Helvetica",
  "helvetica neue": "Helvetica",
  "liberation sans": "Helvetica",
  arimo: "Helvetica",
  "times new roman": "Times",
  times: "Times",
  "liberation serif": "Times",
  tinos: "Times",
  "courier new": "Courier",
  courier: "Courier",
  "liberation mono": "Courier",
  cousine: "Courier",
};

/**
 * The standard PDF font a family is drawn in, or null when there is none.
 * Only the families every reader has a metric-compatible face for (Arial is
 * cut to Helvetica's widths, Times New Roman to Times', Courier New to
 * Courier's), so lines measured in the editor fall where they were measured.
 */
export const standardFont = (font: Pick<SceneFont, "family" | "weight" | "italic">): string | null => {
  const first = font.family.split(",")[0].trim().replace(/^["']|["']$/g, "").toLowerCase();
  const face = FACES[first];
  if (!face) return null;
  const bold = font.weight >= 600;
  // i18n-ignore
  if (face === "Times") return bold ? (font.italic ? "Times-BoldItalic" : "Times-Bold") : font.italic ? "Times-Italic" : "Times-Roman";
  // i18n-ignore
  const slant = font.italic ? "Oblique" : "";
  // i18n-ignore
  return `${face}${bold || slant ? "-" : ""}${bold ? "Bold" : ""}${slant}`;
};

/** Windows-1252 (WinAnsiEncoding) for the characters outside Latin-1 it has. */
const CP1252: Record<string, number> = {
  "€": 0x80, "‚": 0x82, "ƒ": 0x83, "„": 0x84, "…": 0x85, "†": 0x86, "‡": 0x87, "ˆ": 0x88, "‰": 0x89, "Š": 0x8a, "‹": 0x8b, "Œ": 0x8c, "Ž": 0x8e,
  "‘": 0x91, "’": 0x92, "“": 0x93, "”": 0x94, "•": 0x95, "–": 0x96, "—": 0x97, "˜": 0x98, "™": 0x99, "š": 0x9a, "›": 0x9b, "œ": 0x9c, "ž": 0x9e, "Ÿ": 0x9f,
};

const byteOf = (ch: string): number | null => {
  const code = ch.charCodeAt(0);
  if (ch.length !== 1) return null;
  if ((code >= 0x20 && code <= 0x7e) || (code >= 0xa0 && code <= 0xff)) return code;
  return CP1252[ch] ?? null;
};

/** Whether every character has a place in the standard fonts' encoding. */
export const winAnsiEncodable = (text: string): boolean => [...text].every((ch) => byteOf(ch) !== null);

/** Text as a PDF string in WinAnsiEncoding. */
export const pdfText = (text: string): string => {
  let out = "(";
  for (const ch of text) {
    const b = byteOf(ch) ?? 0x3f;
    if (b === 0x28 || b === 0x29 || b === 0x5c) out += `\\${String.fromCharCode(b)}`;
    else if (b >= 0x20 && b <= 0x7e) out += String.fromCharCode(b);
    else out += `\\${b.toString(8).padStart(3, "0")}`;
  }
  return `${out})`;
};

/** Helvetica's advance widths for ASCII 32–126, in thousandths of the size: for type that was never measured (a barcode's digits). */
const HELVETICA = [
  278, 278, 355, 556, 556, 889, 667, 191, 333, 333, 389, 584, 278, 333, 278, 278, 556, 556, 556, 556, 556, 556, 556, 556, 556, 556, 278, 278, 584, 584, 584, 556, 1015, 667, 667, 722, 722, 667, 611, 778,
  722, 278, 500, 667, 556, 833, 722, 778, 667, 778, 722, 667, 611, 722, 667, 944, 667, 667, 611, 278, 278, 278, 469, 556, 333, 556, 556, 500, 556, 556, 278, 556, 556, 222, 222, 500, 222, 833, 556, 556,
  556, 556, 333, 500, 278, 556, 500, 722, 500, 500, 500, 334, 260, 334, 584,
];

const helveticaWidth = (text: string, size: number, spacing: number) =>
  [...text].reduce((sum, ch) => sum + ((HELVETICA[ch.charCodeAt(0) - 32] ?? 556) / 1000) * size + spacing, 0);

/** What a vector PDF can hold as vectors; a scene built with these embeds the rest as pictures. */
export const PDF_CAPS: SceneCaps = {
  gradients: false,
  textOnPath: false,
  masks: false,
  cssColors: false,
  text: (font, text, justified) => !!standardFont(font) && !font.smallCaps && !justified && winAnsiEncodable(text),
};

/* -------------------------------------------------------------------------
 * Pictures
 * ---------------------------------------------------------------------- */

/** A picture's samples, as a PDF stores them. */
export interface PdfImageData {
  width: number;
  height: number;
  /** A baseline RGB JPEG, as it is. */
  jpeg?: Uint8Array;
  /** Or R G B bytes, zlib-compressed … */
  rgb?: Uint8Array;
  /** … with its transparency (one byte a pixel, zlib-compressed) when it has any. */
  alpha?: Uint8Array;
}

export interface VectorPdfOptions {
  /** Read a picture (a data: URL). `gray`: without its colour. Null when it can't be read: the picture is left out. */
  decode: (href: string, gray: boolean) => Promise<PdfImageData | null>;
  /** The working space's ICC profile (sRGB), so the file says what its colours are. */
  profile?: Uint8Array;
  title?: string;
}

/* -------------------------------------------------------------------------
 * Writing
 * ---------------------------------------------------------------------- */

const f = (v: number) => {
  const r = Math.round(v * 1e4) / 1e4;
  return Object.is(r, -0) || Math.abs(r) < 1e-9 ? "0" : String(r);
};

const ascii = (text: string): Uint8Array => {
  const out = new Uint8Array(text.length);
  for (let i = 0; i < text.length; i += 1) out[i] = text.charCodeAt(i) & 0xff;
  return out;
};

const PT_PER_MM = 72 / 25.4;

/** CSS blend modes by their PDF names. */
const BLEND: Record<string, string> = {
  // i18n-ignore
  multiply: "Multiply", screen: "Screen", overlay: "Overlay", darken: "Darken", lighten: "Lighten", "color-dodge": "ColorDodge", "color-burn": "ColorBurn", "hard-light": "HardLight",
  // i18n-ignore
  "soft-light": "SoftLight", difference: "Difference", exclusion: "Exclusion", hue: "Hue", saturation: "Saturation", color: "Color", luminosity: "Luminosity",
};

const pathOps = (path: VectorPath): string => {
  const ops: string[] = [];
  for (const sp of path.subpaths) {
    if (sp.points.length === 0) continue;
    ops.push(`${f(sp.points[0].x)} ${f(sp.points[0].y)} m`);
    const all = segments(sp);
    all.forEach((c, i) => {
      // Closing the path draws the last straight side.
      if (sp.closed && i === all.length - 1 && isStraight(c)) return;
      if (isStraight(c)) ops.push(`${f(c[3].x)} ${f(c[3].y)} l`);
      else ops.push(`${f(c[1].x)} ${f(c[1].y)} ${f(c[2].x)} ${f(c[2].y)} ${f(c[3].x)} ${f(c[3].y)} c`);
    });
    if (sp.closed) ops.push("h");
  }
  return ops.join(" ");
};

/**
 * A PDF of the scenes, a page each, every page the scene's own size.
 * Returned in pieces, ready for `new Blob(parts)`.
 */
export const scenesToPdf = async (scenes: Scene[], opts: VectorPdfOptions): Promise<Uint8Array[]> => {
  const objects: { body: string; stream?: Uint8Array }[] = [];
  /** A new object's number. Its content can be filled in later. */
  const add = (body = "", stream?: Uint8Array) => objects.push({ body, stream });
  const set = (id: number, body: string, stream?: Uint8Array) => (objects[id - 1] = { body, stream });

  const catalogId = add();
  const pagesId = add();
  const resourcesId = add();
  const profileId = opts.profile ? add(`<< /N 3 /Alternate /DeviceRGB /Length ${opts.profile.length} >>`, opts.profile) : 0;
  const rgbSpace = profileId ? `[/ICCBased ${profileId} 0 R]` : "/DeviceRGB";

  const fonts = new Map<string, { name: string; id: number }>();
  const states = new Map<string, { name: string; body: string }>();
  const xobjects: { name: string; id: number }[] = [];
  const images = new Map<string, { name: string; data: PdfImageData } | null>();

  const fontRef = (base: string) => {
    let hit = fonts.get(base);
    if (!hit) {
      hit = { name: `F${fonts.size + 1}`, id: add(`<< /Type /Font /Subtype /Type1 /BaseFont /${base} /Encoding /WinAnsiEncoding >>`) };
      fonts.set(base, hit);
    }
    return hit.name;
  };
  const stateRef = (body: string) => {
    let hit = states.get(body);
    if (!hit) {
      hit = { name: `GS${states.size + 1}`, body };
      states.set(body, hit);
    }
    return hit.name;
  };
  const imageRef = async (href: string, gray: boolean) => {
    const key = `${gray ? "g" : "c"}|${href}`;
    if (!images.has(key)) {
      const data = await opts.decode(href, gray).catch(() => null);
      if (!data || !(data.jpeg || data.rgb)) images.set(key, null);
      else {
        const size = `/Width ${data.width} /Height ${data.height} /BitsPerComponent 8`;
        const mask = data.alpha ? add(`<< /Type /XObject /Subtype /Image ${size} /ColorSpace /DeviceGray /Filter /FlateDecode /Length ${data.alpha.length} >>`, data.alpha) : 0;
        const bytes = (data.jpeg ?? data.rgb) as Uint8Array;
        const id = add(
          `<< /Type /XObject /Subtype /Image ${size} /ColorSpace ${rgbSpace} /Filter ${data.jpeg ? "/DCTDecode" : "/FlateDecode"}${mask ? ` /SMask ${mask} 0 R` : ""} /Length ${bytes.length} >>`,
          bytes
        );
        const name = `Im${xobjects.length + 1}`;
        xobjects.push({ name, id });
        images.set(key, { name, data });
      }
    }
    return images.get(key) ?? null;
  };

  /** A colour's operands, in grey where the label is. */
  const rgb = (color: string, gray: boolean) => {
    const c = parseColor(color) ?? { r: 0, g: 0, b: 0, a: 1 };
    if (!gray) return { ops: `${f(c.r)} ${f(c.g)} ${f(c.b)}`, a: c.a };
    const y = 0.299 * c.r + 0.587 * c.g + 0.114 * c.b;
    return { ops: `${f(y)} ${f(y)} ${f(y)}`, a: c.a };
  };

  interface State {
    /** Millimetres here → millimetres on the page. */
    ctm: Mat;
    gray: boolean;
    page: { width: number; height: number };
  }

  const drawPath = (node: ScenePath, st: State): string => {
    const fill = node.fill?.kind === "solid" ? rgb(node.fill.color, st.gray) : null;
    const stroke = node.stroke ? rgb(node.stroke.color, st.gray) : null;
    if (!fill && !stroke) return "";
    const ops: string[] = ["q"];
    if ((fill && fill.a < 1) || (stroke && stroke.a < 1)) ops.push(`/${stateRef(`<< /ca ${f(fill?.a ?? 1)} /CA ${f(stroke?.a ?? 1)} >>`)} gs`);
    if (fill) ops.push(`${fill.ops} rg`);
    if (stroke && node.stroke) {
      ops.push(`${stroke.ops} RG ${f(node.stroke.width)} w ${node.stroke.cap === "round" ? 1 : 0} J ${node.stroke.join === "round" ? 1 : 0} j`);
      if (node.stroke.dash) ops.push(`[${node.stroke.dash.map(f).join(" ")}] 0 d`);
    }
    ops.push(pathOps(node.path));
    ops.push(fill && stroke ? (node.evenOdd ? "B*" : "B") : fill ? (node.evenOdd ? "f*" : "f") : "S");
    ops.push("Q");
    return ops.join("\n");
  };

  const drawText = (node: SceneText, st: State): string => {
    const base = standardFont(node.font) ?? "Helvetica";
    const colour = rgb(node.color, st.gray);
    const size = node.font.size;
    const ops: string[] = ["q"];
    if (colour.a < 1) ops.push(`/${stateRef(`<< /ca ${f(colour.a)} /CA ${f(colour.a)} >>`)} gs`);
    ops.push(`${colour.ops} rg`, "BT", `/${fontRef(base)} ${f(size)} Tf`);
    if (node.font.letterSpacing) ops.push(`${f(node.font.letterSpacing)} Tc`);
    const rules: string[] = [];
    for (const line of node.lines) {
      const width = line.width ?? helveticaWidth(line.text, size, node.font.letterSpacing);
      const x = node.anchor === "start" ? line.x : node.anchor === "middle" ? line.x - width / 2 : line.x - width;
      // The page runs downwards; type is turned the right way up where it is set.
      ops.push(`1 0 0 -1 ${f(x)} ${f(line.y)} Tm ${pdfText(line.text)} Tj`);
      const rule = (dy: number) => rules.push(`${f(x)} ${f(line.y + dy)} ${f(width)} ${f(size * 0.06)} re f`);
      if (node.font.underline) rule(size * 0.09);
      if (node.font.strike) rule(-size * 0.3);
    }
    ops.push("ET", ...rules, "Q");
    return ops.join("\n");
  };

  const drawImage = async (node: SceneImage, st: State): Promise<string> => {
    const picture = await imageRef(node.href, st.gray);
    if (!picture) return "";
    let { x, y, width, height } = node;
    let clip = "";
    if (node.fit !== "fill" && picture.data.width > 0 && picture.data.height > 0) {
      const sx = node.width / picture.data.width;
      const sy = node.height / picture.data.height;
      const s = node.fit === "contain" ? Math.min(sx, sy) : Math.max(sx, sy);
      width = picture.data.width * s;
      height = picture.data.height * s;
      x = node.x + (node.width - width) / 2;
      y = node.y + (node.height - height) / 2;
      if (node.fit === "cover") clip = `${f(node.x)} ${f(node.y)} ${f(node.width)} ${f(node.height)} re W n\n`;
    }
    return `q\n${clip}${f(width)} 0 0 ${f(-height)} ${f(x)} ${f(y + height)} cm /${picture.name} Do\nQ`;
  };

  const drawGroup = async (g: SceneGroup, st: State): Promise<string> => {
    const inner: State = { ...st, ctm: g.matrix ? multiply(st.ctm, g.matrix) : st.ctm, gray: st.gray || !!g.gray };
    const ops: string[] = ["q"];
    if (g.matrix) ops.push(`${g.matrix.map(f).join(" ")} cm`);
    if (g.clip) ops.push(`${pathOps(g.clip.path)} ${g.clip.evenOdd ? "W*" : "W"} n`);
    const parts: string[] = [];
    for (const child of g.children) {
      const drawn = await draw(child, inner);
      if (drawn) parts.push(drawn);
    }
    const body = parts.join("\n");
    const opacity = g.opacity !== undefined && g.opacity < 1 ? g.opacity : 1;
    const blend = g.blend ? BLEND[g.blend] : undefined;
    if (opacity < 1 || blend) {
      // Composited as a whole: its own layers neither show through each other nor blend one by one.
      const back = invertMat(inner.ctm) ?? IDENTITY;
      const corners = [{ x: 0, y: 0 }, { x: st.page.width, y: 0 }, { x: st.page.width, y: st.page.height }, { x: 0, y: st.page.height }].map((p) => applyMat(back, p));
      const xs = corners.map((p) => p.x);
      const ys = corners.map((p) => p.y);
      const stream = ascii(body);
      const id = add(
        `<< /Type /XObject /Subtype /Form /BBox [${f(Math.min(...xs))} ${f(Math.min(...ys))} ${f(Math.max(...xs))} ${f(Math.max(...ys))}] ` +
          `/Group << /S /Transparency /CS /DeviceRGB /I true >> /Resources ${resourcesId} 0 R /Length ${stream.length} >>`,
        stream
      );
      const name = `Fm${xobjects.length + 1}`;
      xobjects.push({ name, id });
      ops.push(`/${stateRef(`<< /ca ${f(opacity)} /CA ${f(opacity)}${blend ? ` /BM /${blend}` : ""} >>`)} gs /${name} Do`);
    } else if (body) ops.push(body);
    ops.push("Q");
    return ops.join("\n");
  };

  const draw = async (node: SceneNode, st: State): Promise<string> => {
    switch (node.type) {
      case "group":
        return drawGroup(node, st);
      case "path":
        return drawPath(node, st);
      case "text":
        return drawText(node, st);
      case "image":
        return drawImage(node, st);
      default:
        // Type on a path has no place here: a scene built for PDF never holds any.
        return "";
    }
  };

  const pageIds: number[] = [];
  for (const scene of scenes) {
    const w = scene.width * PT_PER_MM;
    const h = scene.height * PT_PER_MM;
    const body = await draw(scene.root, { ctm: IDENTITY, gray: false, page: { width: scene.width, height: scene.height } });
    const stream = ascii(`${f(PT_PER_MM)} 0 0 ${f(-PT_PER_MM)} 0 ${f(h)} cm\n${body}\n`);
    const contentId = add(`<< /Length ${stream.length} >>`, stream);
    pageIds.push(
      add(
        `<< /Type /Page /Parent ${pagesId} 0 R /MediaBox [0 0 ${f(w)} ${f(h)}] /Resources ${resourcesId} 0 R /Contents ${contentId} 0 R` +
          ` /Group << /S /Transparency /CS /DeviceRGB >> >>`
      )
    );
  }

  const dict = (entries: string[]) => (entries.length ? `<< ${entries.join(" ")} >>` : "<< >>");
  set(
    resourcesId,
    `<< /Font ${dict([...fonts.values()].map((v) => `/${v.name} ${v.id} 0 R`))} /XObject ${dict(xobjects.map((v) => `/${v.name} ${v.id} 0 R`))} ` +
      `/ExtGState ${dict([...states.values()].map((v) => `/${v.name} ${v.body}`))} >>`
  );
  set(pagesId, `<< /Type /Pages /Kids [${pageIds.map((id) => `${id} 0 R`).join(" ")}] /Count ${pageIds.length} >>`);
  const intent = profileId ? ` /OutputIntents [<< /Type /OutputIntent /S /GTS_PDFA1 /OutputConditionIdentifier (sRGB IEC61966-2.1) /DestOutputProfile ${profileId} 0 R >>]` : "";
  set(catalogId, `<< /Type /Catalog /Pages ${pagesId} 0 R${intent} >>`);

  const parts: Uint8Array[] = [];
  const offsets: number[] = [];
  let length = 0;
  const push = (part: Uint8Array | string) => {
    const p = typeof part === "string" ? ascii(part) : part;
    parts.push(p);
    length += p.length;
  };
  push("%PDF-1.4\n");
  push(new Uint8Array([0x25, 0xe2, 0xe3, 0xcf, 0xd3, 0x0a]));
  objects.forEach((object, i) => {
    offsets[i + 1] = length;
    push(`${i + 1} 0 obj\n${object.body}\n`);
    if (object.stream) {
      push("stream\n");
      push(object.stream);
      push("\nendstream\n");
    }
    push("endobj\n");
  });
  const count = objects.length + 1;
  const xref = length;
  push(`xref\n0 ${count}\n0000000000 65535 f \n`);
  for (let id = 1; id < count; id += 1) push(`${String(offsets[id]).padStart(10, "0")} 00000 n \n`);
  push(`trailer\n<< /Size ${count} /Root ${catalogId} 0 R >>\nstartxref\n${xref}\n%%EOF\n`);
  return parts;
};
