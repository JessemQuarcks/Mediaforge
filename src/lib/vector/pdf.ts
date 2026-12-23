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
import { dielineOps, dielineResources, pdfBox } from "../dieline/pdf";
import { pdfPathOps } from "./pdfPath";
import { pdfName } from "../export/pdfName";
import { mixTransform } from "../export/files";
import type { ToneInk } from "../duotone/model";
import { toneColor, toneTable } from "../duotone/model";
import type { PressMeta, UsedGlyphs } from "../pdfx/embed";
import { embeddedFont, infoDictionary, pdfTextString, xmpPacket } from "../pdfx/embed";
import type { PressFont } from "../pdfx/sfnt";
import type { Mat, Scene, SceneCaps, SceneFont, SceneGroup, SceneImage, SceneInk, SceneNode, ScenePath, SceneText } from "./scene";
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

/** A picture as a press PDF holds it: its samples in the inks it prints in. */
export interface PressPicture {
  width: number;
  height: number;
  /** zlib-compressed samples: C M Y K, grey, one ink's amount (255 is solid), or several inks' amounts side by side, by what was asked for. */
  data: Uint8Array;
  /** Its transparency (one byte a pixel, zlib-compressed) when it has any. */
  alpha?: Uint8Array;
}

/**
 * What turns the scenes into a file for a press (PDF/X-4, see lib/pdfx):
 * colours as the output condition's process inks, spot inks as named
 * separations, type in embedded fonts, and the file saying what it was made
 * for. Without it the file is working-space RGB in the standard fonts.
 */
export interface PdfPress {
  /** A working-space colour (0–1 each) as C M Y K for the output condition. */
  cmyk: (r: number, g: number, b: number) => [number, number, number, number];
  /** The embedded font type is set in. Null: none (a scene built for the press never asks for one it hasn't). */
  font: (font: Pick<SceneFont, "family" | "weight" | "italic">) => PressFont | null;
  /**
   * Read a picture as process colour, as grey, as the amount of one ink (its
   * darkness), or — "inks", for a duotone — as the amount of each of several
   * inks: its darkness through each of `curves` (ink for every darkness,
   * 0–255), a byte per ink per pixel. Null when it can't be read.
   */
  picture: (href: string, as: "cmyk" | "gray" | "ink" | "inks", curves?: readonly Uint8Array[]) => Promise<PressPicture | null>;
  /** zlib, for the fonts and the profile. */
  compress: (bytes: Uint8Array) => Promise<Uint8Array>;
  /** The printing the file is made for, and its ICC profile (CMYK), which travels inside it. */
  intent: { identifier: string; info: string; registered: boolean; profile: Uint8Array };
  meta: PressMeta;
}

export interface VectorPdfOptions {
  /**
   * Read a picture (a data: URL). `gray`: without its colour. `tones`: as a
   * duotone shows it — R G B for each luma (0–255), 768 bytes. Null when it
   * can't be read: the picture is left out.
   */
  decode: (href: string, gray: boolean, tones?: Uint8Array) => Promise<PdfImageData | null>;
  /** The working space's ICC profile (sRGB), so the file says what its colours are. */
  profile?: Uint8Array;
  title?: string;
  /** Write for a press: see `PdfPress`. */
  press?: PdfPress;
}

/** A PDF as it is about to be written: its objects (the first is number 1), and what its trailer points at. */
export interface PdfDoc {
  version: "1.4" | "1.6";
  objects: { body: string; stream?: Uint8Array }[];
  root: number;
  info?: number;
  /** 32 hex digits. */
  id?: string;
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

/** Overprint for stroke and fill, each as asked, in the mode that leaves the other plates alone where this one has no ink. */
const overprintState = (stroke: boolean, fill: boolean) => `<< /Type /ExtGState /OP ${stroke} /op ${fill} /OPM 1 >>`;

/** A colour's painting operators, for filling and for stroking. */
interface PaintOps {
  fill: string;
  stroke: string;
  /** 0–1. */
  a: number;
  overprint: boolean;
}

/**
 * The scenes as a PDF document, a page each, every page the scene's own
 * size: its objects, ready to be checked (`lib/pdfx/conformance.ts`) and
 * written (`pdfBytes`).
 */
export const scenesToPdfDoc = async (scenes: Scene[], opts: VectorPdfOptions): Promise<PdfDoc> => {
  const { press } = opts;
  const objects: PdfDoc["objects"] = [];
  /** A new object's number. Its content can be filled in later. */
  const add = (body = "", stream?: Uint8Array) => objects.push({ body, stream });
  const set = (id: number, body: string, stream?: Uint8Array) => (objects[id - 1] = { body, stream });

  const catalogId = add();
  const pagesId = add();
  const resourcesId = add();
  const profileId = !press && opts.profile ? add(`<< /N 3 /Alternate /DeviceRGB /Length ${opts.profile.length} >>`, opts.profile) : 0;
  const rgbSpace = profileId ? `[/ICCBased ${profileId} 0 R]` : "/DeviceRGB";
  const deviceSpace = press ? "/DeviceCMYK" : "/DeviceRGB";

  const fonts = new Map<string, { name: string; id: number }>();
  const pressFonts = new Map<PressFont, { name: string; id: number; used: UsedGlyphs }>();
  const states = new Map<string, { name: string; body: string }>();
  const inkSpaces = new Map<string, { name: string; body: string; alternate: number[] }>();
  const xobjects: { name: string; id: number }[] = [];
  const images = new Map<string, { name: string; width: number; height: number } | null>();

  const fontRef = (base: string) => {
    let hit = fonts.get(base);
    if (!hit) {
      hit = { name: `F${fonts.size + 1}`, id: add(`<< /Type /Font /Subtype /Type1 /BaseFont /${base} /Encoding /WinAnsiEncoding >>`) };
      fonts.set(base, hit);
    }
    return hit.name;
  };
  const pressFontRef = (font: PressFont) => {
    let hit = pressFonts.get(font);
    if (!hit) {
      // Written once every page is drawn: only then is it known which glyphs are used.
      hit = { name: `F${pressFonts.size + 1}`, id: add(), used: new Map() };
      pressFonts.set(font, hit);
    }
    return hit;
  };
  const stateRef = (body: string) => {
    let hit = states.get(body);
    if (!hit) {
      hit = { name: `GS${states.size + 1}`, body };
      states.set(body, hit);
    }
    return hit.name;
  };
  /** A spot ink's colour space: a separation of its name, with the process colour that stands in for it. */
  const inkSpace = (ink: SceneInk) => {
    const key = ink.name.trim().toLowerCase();
    let hit = inkSpaces.get(key);
    if (!hit) {
      // i18n-ignore: the registration colour's own name.
      const all = key === "all";
      const c = parseColor(ink.color) ?? { r: 0, g: 0, b: 0, a: 1 };
      const alternate = all || !press ? [1, 1, 1, 1] : press.cmyk(c.r, c.g, c.b);
      hit = {
        alternate,
        name: `CS${inkSpaces.size + 1}`,
        // i18n-ignore: PDF names.
        body: `[/Separation ${all ? "/All" : pdfName(ink.name)} /DeviceCMYK << /FunctionType 2 /Domain [0 1] /C0 [0 0 0 0] /C1 [${alternate.map(f).join(" ")}] /N 1 >>]`,
      };
      inkSpaces.set(key, hit);
    }
    return hit;
  };

  /**
   * A duotone's colour space, for a press: a DeviceN of its inks by name —
   * the process inks it uses among them — shown through each ink's share of
   * process colour where a reader has no such plates.
   */
  const toneSpaces = new Map<string, { name: string; body: string }>();
  const toneSpace = (inks: readonly ToneInk[]) => {
    const key = inks.map((i) => i.key).join("\u0001");
    let hit = toneSpaces.get(key);
    if (!hit) {
      const spots = inks.filter((i) => !i.process);
      const sceneInk = (i: ToneInk): SceneInk => ({ name: i.name, color: `#${i.screen.map((v) => v.toString(16).padStart(2, "0")).join("")}`, tint: 1, overprint: false });
      const alternates = inks.map((i) => {
        if (i.process) return [i.process === "cyan" ? 1 : 0, i.process === "magenta" ? 1 : 0, i.process === "yellow" ? 1 : 0, i.process === "black" ? 1 : 0];
        return inkSpace(sceneInk(i)).alternate;
      });
      const code = ascii(mixTransform(alternates));
      const fn = add(`<< /FunctionType 4 /Domain [${inks.map(() => "0 1").join(" ")}] /Range [0 1 0 1 0 1 0 1] /Length ${code.length} >>`, code);
      // i18n-ignore: PDF names.
      const colorants = spots.map((i) => `${pdfName(i.name)} ${inkSpace(sceneInk(i)).body}`).join(" ");
      // i18n-ignore: PDF names. The process space is named whole, whichever of its inks the duotone prints in.
      const process = inks.some((i) => i.process) ? " /Process << /ColorSpace /DeviceCMYK /Components [/Cyan /Magenta /Yellow /Black] >>" : "";
      hit = {
        name: `CT${toneSpaces.size + 1}`,
        // i18n-ignore: PDF names.
        body: `[/DeviceN [${inks.map((i) => pdfName(i.name)).join(" ")}] /DeviceCMYK ${fn} 0 R << /Subtype /NChannel /Colorants << ${colorants} >>${process} >>]`,
      };
      toneSpaces.set(key, hit);
    }
    return hit;
  };
  const toneTables = new Map<readonly ToneInk[], Uint8Array>();
  const tonesOf = (inks: readonly ToneInk[]) => {
    let hit = toneTables.get(inks);
    if (!hit) toneTables.set(inks, (hit = toneTable(inks)));
    return hit;
  };

  const imageRef = async (href: string, gray: boolean, duotone: readonly ToneInk[] | null) => {
    const key = `${duotone ? `d${duotone.map((i) => i.key).join(",")}` : gray ? "g" : "c"}|${href}`;
    if (!images.has(key)) {
      const data = await (duotone ? opts.decode(href, true, tonesOf(duotone)) : opts.decode(href, gray)).catch(() => null);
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
        images.set(key, { name, width: data.width, height: data.height });
      }
    }
    return images.get(key) ?? null;
  };

  /** A picture for the press: process colour, grey (a design in greyscale), a monotone in a spot ink, or a duotone in its inks. */
  const pressImageRef = async (p: PdfPress, href: string, gray: boolean, ink: SceneInk | undefined, duotone: readonly ToneInk[] | null) => {
    const tones = ink ? null : duotone;
    const as = ink ? "ink" : tones ? "inks" : gray ? "gray" : "cmyk";
    const key = `${as}|${ink ? `${ink.name.trim().toLowerCase()}@${ink.tint}` : tones ? tones.map((i) => i.key).join(",") : ""}|${href}`;
    if (!images.has(key)) {
      const data = await (tones ? p.picture(href, "inks", tones.map((i) => i.lut)) : p.picture(href, as)).catch(() => null);
      if (!data) images.set(key, null);
      else {
        const size = `/Width ${data.width} /Height ${data.height} /BitsPerComponent 8`;
        const mask = data.alpha ? add(`<< /Type /XObject /Subtype /Image ${size} /ColorSpace /DeviceGray /Filter /FlateDecode /Length ${data.alpha.length} >>`, data.alpha) : 0;
        // A tint of the ink scales the picture's samples: the darkest is that much ink.
        const space = ink ? `${inkSpace(ink).body}${ink.tint < 1 ? ` /Decode [0 ${f(ink.tint)}]` : ""}` : tones ? toneSpace(tones).body : gray ? "/DeviceGray" : "/DeviceCMYK";
        const id = add(`<< /Type /XObject /Subtype /Image ${size} /ColorSpace ${space} /Filter /FlateDecode${mask ? ` /SMask ${mask} 0 R` : ""} /Length ${data.data.length} >>`, data.data);
        const name = `Im${xobjects.length + 1}`;
        xobjects.push({ name, id });
        images.set(key, { name, width: data.width, height: data.height });
      }
    }
    return images.get(key) ?? null;
  };

  /**
   * How a colour is painted: in the working space (grey where the label
   * is), or — for a press — in its spot ink, in the process values given
   * for it, in grey, or converted to the output condition's process inks.
   * Inside a duotone, a colour is its grey through each ink's curve: as the
   * look of those inks in the working space, or — for a press — as that
   * much of each ink by name, and of no other.
   */
  const paint = (color: string, st: Pick<State, "gray" | "duotone">, ink?: SceneInk, cmyk?: readonly number[]): PaintOps => {
    const { gray, duotone } = st;
    const c = parseColor(color) ?? { r: 0, g: 0, b: 0, a: 1 };
    const y = 0.299 * c.r + 0.587 * c.g + 0.114 * c.b;
    const darkness = Math.round(255 * (1 - Math.min(Math.max(y, 0), 1)));
    if (!press) {
      const shown = duotone ? toneColor(duotone, darkness) : gray ? [y, y, y] : [c.r, c.g, c.b];
      const ops = shown.map(f).join(" ");
      return { fill: `${ops} rg`, stroke: `${ops} RG`, a: c.a, overprint: false };
    }
    if (ink) {
      const space = inkSpace(ink).name;
      return { fill: `/${space} cs ${f(ink.tint)} scn`, stroke: `/${space} CS ${f(ink.tint)} SCN`, a: c.a, overprint: ink.overprint };
    }
    if (duotone && !cmyk) {
      const space = toneSpace(duotone).name;
      const tints = duotone.map((i) => f(i.lut[darkness] / 255)).join(" ");
      return { fill: `/${space} cs ${tints} scn`, stroke: `/${space} CS ${tints} SCN`, a: c.a, overprint: false };
    }
    if (gray && !cmyk) return { fill: `${f(y)} g`, stroke: `${f(y)} G`, a: c.a, overprint: false };
    const ops = (cmyk ?? press.cmyk(c.r, c.g, c.b)).map(f).join(" ");
    return { fill: `${ops} k`, stroke: `${ops} K`, a: c.a, overprint: false };
  };

  interface State {
    /** Millimetres here → millimetres on the page. */
    ctm: Mat;
    gray: boolean;
    /** The inks everything here prints in, inside a duotone. */
    duotone: readonly ToneInk[] | null;
    page: { width: number; height: number };
  }

  const drawPath = (node: ScenePath, st: State): string => {
    const fill = node.fill?.kind === "solid" ? paint(node.fill.color, st, node.fill.ink, node.fill.cmyk) : null;
    const stroke = node.stroke ? paint(node.stroke.color, st, node.stroke.ink) : null;
    if (!fill && !stroke) return "";
    const ops: string[] = ["q"];
    if ((fill && fill.a < 1) || (stroke && stroke.a < 1)) ops.push(`/${stateRef(`<< /ca ${f(fill?.a ?? 1)} /CA ${f(stroke?.a ?? 1)} >>`)} gs`);
    if (fill?.overprint || stroke?.overprint) ops.push(`/${stateRef(overprintState(!!stroke?.overprint, !!fill?.overprint))} gs`);
    if (fill) ops.push(fill.fill);
    if (stroke && node.stroke) {
      ops.push(`${stroke.stroke} ${f(node.stroke.width)} w ${node.stroke.cap === "round" ? 1 : 0} J ${node.stroke.join === "round" ? 1 : 0} j`);
      if (node.stroke.dash) ops.push(`[${node.stroke.dash.map(f).join(" ")}] 0 d`);
    }
    ops.push(pdfPathOps(node.path));
    ops.push(fill && stroke ? (node.evenOdd ? "B*" : "B") : fill ? (node.evenOdd ? "f*" : "f") : "S");
    ops.push("Q");
    return ops.join("\n");
  };

  /** Where a line starts, by the text's anchor and the line's width. */
  const lineStart = (anchor: SceneText["anchor"], at: number, width: number) => (anchor === "start" ? at : anchor === "middle" ? at - width / 2 : at - width);

  const drawText = (node: SceneText, st: State): string => {
    const colour = paint(node.color, st, node.ink);
    const size = node.font.size;
    const ops: string[] = ["q"];
    if (colour.a < 1) ops.push(`/${stateRef(`<< /ca ${f(colour.a)} /CA ${f(colour.a)} >>`)} gs`);
    if (colour.overprint) ops.push(`/${stateRef(overprintState(false, true))} gs`);
    const rules: string[] = [];
    const rule = (x: number, y: number, width: number) => rules.push(`${f(x)} ${f(y)} ${f(width)} ${f(size * 0.06)} re f`);
    const decorate = (x: number, y: number, width: number) => {
      if (node.font.underline) rule(x, y + size * 0.09, width);
      if (node.font.strike) rule(x, y - size * 0.3, width);
    };
    const embedded = press ? press.font(node.font) : null;
    if (press) {
      // Never the standard fonts: a press file carries every font it uses.
      if (!embedded) return "";
      const entry = pressFontRef(embedded);
      ops.push(colour.fill, "BT", `/${entry.name} ${f(size)} Tf`);
      const spacing = node.font.letterSpacing;
      for (const line of node.lines) {
        const chars = [...line.text];
        const glyphs = chars.map((ch) => {
          const glyph = embedded.glyphOf(ch.codePointAt(0) as number);
          if (!entry.used.has(glyph)) entry.used.set(glyph, ch);
          return glyph;
        });
        if (glyphs.length === 0) continue;
        const natural = (glyphs.reduce((sum, g) => sum + embedded.advanceOf(g), 0) / embedded.unitsPerEm) * size;
        const spaces = chars.filter((ch) => ch === " ").length;
        // Word spacing (Paragraph ▸ Word spacing) is room after each space, as the browser gives it.
        let gap = node.font.wordSpacing ?? 0;
        let width = natural + spacing * glyphs.length + gap * spaces;
        let tracking = spacing;
        if (line.width !== undefined && line.width > 0) {
          if (line.justify && spaces > 0) gap = (line.width - natural - spacing * glyphs.length) / spaces;
          else {
            // The browser kerns, a little; spread over the line, the difference ends it exactly where it ended on screen.
            const fitted = (line.width - natural - gap * spaces) / glyphs.length;
            if (Math.abs(fitted - spacing) <= size * 0.03) tracking = fitted;
          }
          width = line.width;
        }
        const x = lineStart(node.anchor, line.x, width);
        const code = (g: number) => g.toString(16).toUpperCase().padStart(4, "0");
        let shown = "<";
        chars.forEach((ch, i) => {
          shown += code(glyphs[i]);
          // A justified line's extra room goes after its spaces.
          if (gap && ch === " " && i < chars.length - 1) shown += `> ${f((-gap / size) * 1000)} <`;
        });
        // The page runs downwards; type is turned the right way up where it is set.
        ops.push(`${f(tracking)} Tc 1 0 0 -1 ${f(x)} ${f(line.y)} Tm [${shown}>] TJ`);
        decorate(x, line.y, width);
      }
      ops.push("ET", ...rules, "Q");
      return ops.join("\n");
    }
    const base = standardFont(node.font) ?? "Helvetica";
    ops.push(colour.fill, "BT", `/${fontRef(base)} ${f(size)} Tf`);
    if (node.font.letterSpacing) ops.push(`${f(node.font.letterSpacing)} Tc`);
    for (const line of node.lines) {
      const width = line.width ?? helveticaWidth(line.text, size, node.font.letterSpacing);
      const x = lineStart(node.anchor, line.x, width);
      // The page runs downwards; type is turned the right way up where it is set.
      ops.push(`1 0 0 -1 ${f(x)} ${f(line.y)} Tm ${pdfText(line.text)} Tj`);
      decorate(x, line.y, width);
    }
    ops.push("ET", ...rules, "Q");
    return ops.join("\n");
  };

  const drawImage = async (node: SceneImage, st: State): Promise<string> => {
    const picture = press ? await pressImageRef(press, node.href, st.gray, node.ink, st.duotone) : await imageRef(node.href, st.gray, st.duotone);
    if (!picture) return "";
    let { x, y, width, height } = node;
    let clip = "";
    if (node.fit !== "fill" && picture.width > 0 && picture.height > 0) {
      const sx = node.width / picture.width;
      const sy = node.height / picture.height;
      const s = node.fit === "contain" ? Math.min(sx, sy) : Math.max(sx, sy);
      width = picture.width * s;
      height = picture.height * s;
      x = node.x + (node.width - width) / 2;
      y = node.y + (node.height - height) / 2;
      if (node.fit === "cover") clip = `${f(node.x)} ${f(node.y)} ${f(node.width)} ${f(node.height)} re W n\n`;
    }
    // An ink that overprints leaves the other plates as they are under the picture.
    const over = press && node.ink?.overprint ? `/${stateRef(overprintState(true, true))} gs\n` : "";
    return `q\n${clip}${over}${f(width)} 0 0 ${f(-height)} ${f(x)} ${f(y + height)} cm /${picture.name} Do\nQ`;
  };

  const drawGroup = async (g: SceneGroup, st: State): Promise<string> => {
    const inner: State = { ...st, ctm: g.matrix ? multiply(st.ctm, g.matrix) : st.ctm, gray: st.gray || !!g.gray, duotone: g.duotone ?? st.duotone };
    const ops: string[] = ["q"];
    if (g.matrix) ops.push(`${g.matrix.map(f).join(" ")} cm`);
    if (g.clip) ops.push(`${pdfPathOps(g.clip.path)} ${g.clip.evenOdd ? "W*" : "W"} n`);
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
          `/Group << /S /Transparency /CS ${deviceSpace} /I true >> /Resources ${resourcesId} 0 R /Length ${stream.length} >>`,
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

  // Every page shares the resources: one separation per dieline name in the whole file.
  const dielines = dielineResources(scenes.flatMap((scene) => scene.dielines ?? []));

  const pageIds: number[] = [];
  for (const scene of scenes) {
    const w = scene.width * PT_PER_MM;
    const h = scene.height * PT_PER_MM;
    const body = await draw(scene.root, { ctm: IDENTITY, gray: false, duotone: null, page: { width: scene.width, height: scene.height } });
    // The dielines last, over everything and outside every group: each a stroke in its own separation.
    const cut = scene.dielines?.length ? dielineOps(scene.dielines, dielines) : "";
    const stream = ascii(`${f(PT_PER_MM)} 0 0 ${f(-PT_PER_MM)} 0 ${f(h)} cm\n${body}\n${cut ? `${cut}\n` : ""}`);
    const contentId = add(`<< /Length ${stream.length} >>`, stream);
    // A press page always says where it is trimmed: the whole page, when nothing says otherwise.
    const trim = scene.trim ?? (press ? { x: 0, y: 0, width: scene.width, height: scene.height } : undefined);
    const boxes = `${scene.bleed ? ` /BleedBox ${pdfBox(scene.bleed, scene.height)}` : ""}${trim ? ` /TrimBox ${pdfBox(trim, scene.height)}` : ""}`;
    pageIds.push(
      add(
        `<< /Type /Page /Parent ${pagesId} 0 R /MediaBox [0 0 ${f(w)} ${f(h)}]${boxes} /Resources ${resourcesId} 0 R /Contents ${contentId} 0 R` +
          ` /Group << /S /Transparency /CS ${deviceSpace} >> >>`
      )
    );
  }

  if (press) for (const [font, entry] of pressFonts) set(entry.id, await embeddedFont(font, entry.used, add, press.compress));

  const dict = (entries: string[]) => (entries.length ? `<< ${entries.join(" ")} >>` : "<< >>");
  const spaces = [...dielines.colorSpaces, ...[...inkSpaces.values(), ...toneSpaces.values()].map((v) => `/${v.name} ${v.body}`)];
  set(
    resourcesId,
    `<< /Font ${dict([...[...fonts.values()], ...[...pressFonts.values()]].map((v) => `/${v.name} ${v.id} 0 R`))} /XObject ${dict(xobjects.map((v) => `/${v.name} ${v.id} 0 R`))} ` +
      `/ExtGState ${dict([...[...states.values()].map((v) => `/${v.name} ${v.body}`), ...dielines.states])}` +
      `${spaces.length ? ` /ColorSpace ${dict(spaces)}` : ""} >>`
  );
  set(pagesId, `<< /Type /Pages /Kids [${pageIds.map((id) => `${id} 0 R`).join(" ")}] /Count ${pageIds.length} >>`);

  if (press) {
    const { intent, meta } = press;
    const icc = await press.compress(intent.profile);
    const iccId = add(`<< /N 4 /Alternate /DeviceCMYK /Filter /FlateDecode /Length ${icc.length} >>`, icc);
    const xmp = xmpPacket(meta);
    const xmpId = add(`<< /Type /Metadata /Subtype /XML /Length ${xmp.length} >>`, xmp);
    const infoId = add(infoDictionary(meta));
    set(
      catalogId,
      `<< /Type /Catalog /Pages ${pagesId} 0 R /OutputIntents [<< /Type /OutputIntent /S /GTS_PDFX /OutputConditionIdentifier ${pdfTextString(intent.identifier)} ` +
        `/Info ${pdfTextString(intent.info)}${intent.registered ? " /RegistryName (http://www.color.org)" : ""} /DestOutputProfile ${iccId} 0 R >>] /Metadata ${xmpId} 0 R >>`
    );
    return { version: "1.6", objects, root: catalogId, info: infoId, id: meta.id.toUpperCase() };
  }

  const intent = profileId ? ` /OutputIntents [<< /Type /OutputIntent /S /GTS_PDFA1 /OutputConditionIdentifier (sRGB IEC61966-2.1) /DestOutputProfile ${profileId} 0 R >>]` : "";
  set(catalogId, `<< /Type /Catalog /Pages ${pagesId} 0 R${intent} >>`);
  return { version: "1.4", objects, root: catalogId };
};

/** A document's bytes, in pieces ready for `new Blob(parts)`: its objects, the table of where each is, and the trailer. */
export const pdfBytes = (doc: PdfDoc): Uint8Array[] => {
  const parts: Uint8Array[] = [];
  const offsets: number[] = [];
  let length = 0;
  const push = (part: Uint8Array | string) => {
    const p = typeof part === "string" ? ascii(part) : part;
    parts.push(p);
    length += p.length;
  };
  push(`%PDF-${doc.version}\n`);
  push(new Uint8Array([0x25, 0xe2, 0xe3, 0xcf, 0xd3, 0x0a]));
  doc.objects.forEach((object, i) => {
    offsets[i + 1] = length;
    push(`${i + 1} 0 obj\n${object.body}\n`);
    if (object.stream) {
      push("stream\n");
      push(object.stream);
      push("\nendstream\n");
    }
    push("endobj\n");
  });
  const count = doc.objects.length + 1;
  const xref = length;
  push(`xref\n0 ${count}\n0000000000 65535 f \n`);
  for (let id = 1; id < count; id += 1) push(`${String(offsets[id]).padStart(10, "0")} 00000 n \n`);
  push(`trailer\n<< /Size ${count} /Root ${doc.root} 0 R${doc.info ? ` /Info ${doc.info} 0 R` : ""}${doc.id ? ` /ID [<${doc.id}> <${doc.id}>]` : ""} >>\nstartxref\n${xref}\n%%EOF\n`);
  return parts;
};

/**
 * A PDF of the scenes, a page each, every page the scene's own size.
 * Returned in pieces, ready for `new Blob(parts)`.
 */
export const scenesToPdf = async (scenes: Scene[], opts: VectorPdfOptions): Promise<Uint8Array[]> => pdfBytes(await scenesToPdfDoc(scenes, opts));
