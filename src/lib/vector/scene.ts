/**
 * A design as a vector scene: groups, paths, text and pictures in
 * millimetres, ready to be written as SVG (`svg.ts`) or as a vector PDF
 * (`pdf.ts`).
 *
 * Every layer becomes a named group carrying the layer's own transform, so
 * the file opens in a drawing program with the label's layers, their names
 * and their geometry intact. Shapes, pen paths, strokes, fills, type and
 * barcodes are written as what they are. A layer that can only be pixels —
 * a warp, a layer style, an effect, a smart filter, a pattern — is drawn by
 * the editor's own rasteriser and embedded as a picture in its place, alone:
 * the layers around it stay vectors. Adjustment layers and blending that
 * reads the pixels beneath flatten what lies under them, and nothing else.
 * The scene's report says which layers went which way, and why.
 */
import type { AdjustmentElement, BarcodeElement, CustomFont, ImageElement, LabelDesign, LabelElement, ShapeElement, SmartObjectElement, TextElement, Typography, VectorPath } from "../../types";
import { NO_BORDER } from "../defaults";
import { isAdjustmentLayer } from "../adjustments";
import { barcodeValue, barcodeView, BARCODE_FONT } from "../barcode";
import { gradientFillSpan, reverseGradient, sortedStops } from "../gradients";
import { cropOf, fullFrame, isCropped } from "../imageEdit";
import { ancestorChain, isEffectivelyVisible } from "../layers";
import { cssBlendMode, needsBackdrop } from "../layerStyle";
import { isMaskSrc } from "../masks";
import { formatNumber } from "../numbering";
import { mapPath, parsePathD, translatePath } from "../paths/bezier";
import { mergeComponents } from "../paths/boolean";
import { isSimpleRegion } from "../paths/region";
import { cropDesign } from "../crop/canvasCrop";
import { findInk, overprints, spotsOf, tintOf } from "../spots/inks";
import type { ToneInk } from "../duotone/model";
import { activeDuotone, withoutDuotoneLook } from "../duotone/model";
import type { Box, DielineStroke } from "../dieline/model";
import { bleedBox, clipBox, dielineStrokes, trimBox } from "../dieline/model";
import { dashFor, isOpenShape, isPathShape, shapePath } from "../shapes";
import { contentDesign, findSource } from "../smartObjects";
import { MM_PER_PT, isPathText, pathTextContent, pathTextLayout } from "../textLayout";
import { frameFlips, geometryMatrix, hasDistort, hasWarp, outlineOf } from "../transform";
import type { TextLine } from "./textLines";
import { layoutLines } from "./textLines";
import { effective } from "../typography";
import { spaceWidth } from "../type/measure";
import { tr } from "../../i18n";

/* -------------------------------------------------------------------------
 * The scene
 * ---------------------------------------------------------------------- */

/** An affine transform as SVG writes it: x' = a·x + c·y + e, y' = b·x + d·y + f. */
export type Mat = [number, number, number, number, number, number];

export const IDENTITY: Mat = [1, 0, 0, 1, 0, 0];
/** `outer` after `inner`: a point goes through `inner` first. */
export const multiply = (outer: Mat, inner: Mat): Mat => [
  outer[0] * inner[0] + outer[2] * inner[1],
  outer[1] * inner[0] + outer[3] * inner[1],
  outer[0] * inner[2] + outer[2] * inner[3],
  outer[1] * inner[2] + outer[3] * inner[3],
  outer[0] * inner[4] + outer[2] * inner[5] + outer[4],
  outer[1] * inner[4] + outer[3] * inner[5] + outer[5],
];
export const applyMat = (m: Mat, p: { x: number; y: number }) => ({ x: m[0] * p.x + m[2] * p.y + m[4], y: m[1] * p.x + m[3] * p.y + m[5] });
export const invertMat = (m: Mat): Mat | null => {
  const det = m[0] * m[3] - m[1] * m[2];
  if (Math.abs(det) < 1e-12) return null;
  return [m[3] / det, -m[1] / det, -m[2] / det, m[0] / det, (m[2] * m[5] - m[3] * m[4]) / det, (m[1] * m[4] - m[0] * m[5]) / det];
};
export const isIdentity = (m: Mat | undefined) => !m || m.every((v, i) => Math.abs(v - IDENTITY[i]) < 1e-9);

export interface GradientStopPaint {
  offset: number;
  color: string;
  /** 0–1. */
  opacity: number;
}

/**
 * A spot ink something prints in (see lib/spots): a format that has named
 * colorants writes the ink itself; any other shows `color` as it is.
 */
export interface SceneInk {
  /** The separation's name. "All" is the registration colour: every plate. */
  name: string;
  /** The solid ink as the screen shows it (#rrggbb): what stands in for it where there is no such plate. */
  color: string;
  /** 0–1. */
  tint: number;
  /** Lies over what is beneath instead of knocking it out. */
  overprint: boolean;
}

export type Paint =
  /** `ink`: printed in that spot ink. `cmyk`: these exact process values (0–1 each), where the format is written in process colour. */
  | { kind: "solid"; color: string; ink?: SceneInk; cmyk?: [number, number, number, number] }
  /** Linear: from (x1, y1) to (x2, y2). Radial: centred on (x1, y1), reaching (x2, y2). In the node's own units. */
  | { kind: "linear" | "radial"; stops: GradientStopPaint[]; x1: number; y1: number; x2: number; y2: number };

export interface Stroke {
  color: string;
  ink?: SceneInk;
  width: number;
  dash?: number[];
  cap: "butt" | "round";
  join: "round" | "miter";
}

/** What a path is, for a format with a word for it (SVG's <rect> and <ellipse>). The path itself is always there too. */
export type Primitive = { kind: "rect"; x: number; y: number; width: number; height: number; radius: number } | { kind: "ellipse"; cx: number; cy: number; rx: number; ry: number };

export interface ScenePath {
  type: "path";
  path: VectorPath;
  evenOdd?: boolean;
  fill?: Paint;
  stroke?: Stroke;
  primitive?: Primitive;
  /** Edges on whole device pixels where it is shown as pixels (barcodes). */
  crisp?: boolean;
}

export interface SceneFont {
  /** A CSS font-family list. */
  family: string;
  /** mm. */
  size: number;
  weight: number;
  italic: boolean;
  underline: boolean;
  strike: boolean;
  /** mm. */
  letterSpacing: number;
  smallCaps: boolean;
  /** mm a word space takes beyond (or, negative, short of) the font's own: Paragraph ▸ Word spacing. Unset: none. */
  wordSpacing?: number;
}

export interface SceneLine {
  text: string;
  /** Where the line is anchored (its start, middle or end, by the text's anchor), and its baseline. */
  x: number;
  y: number;
  /** How wide the line was measured to be; unset where text can't be measured. */
  width?: number;
  /** Spread to exactly `width` (a justified line). */
  justify?: boolean;
}

export interface SceneText {
  type: "text";
  font: SceneFont;
  color: string;
  ink?: SceneInk;
  anchor: "start" | "middle" | "end";
  lines: SceneLine[];
}

export interface SceneTextPath {
  type: "textPath";
  font: SceneFont;
  color: string;
  anchor: "start" | "middle" | "end";
  path: VectorPath;
  text: string;
  /** Percent of the path's length. */
  startOffset: number;
  /** mm across the path. */
  dy: number;
}

export interface SceneImage {
  type: "image";
  /** A data: URL — the file stands alone. */
  href: string;
  x: number;
  y: number;
  width: number;
  height: number;
  fit: "fill" | "contain" | "cover";
  /** Printed as a monotone in this ink: the picture's darkness is the ink. */
  ink?: SceneInk;
}

export interface SceneGroup {
  type: "group";
  name?: string;
  /** A layer of the design, one of its layer groups, or structure inside a layer. */
  role?: "layer" | "group";
  /** What kind of layer it was ("shape", "text", …), kept in the file for the way back. */
  layerType?: string;
  /** The label's own paper or border rather than a layer of it. */
  part?: "background" | "border";
  matrix?: Mat;
  /** 0–1. */
  opacity?: number;
  /** A CSS mix-blend-mode. */
  blend?: string;
  clip?: { path: VectorPath; evenOdd?: boolean };
  /** A luminance mask: a greyscale picture, white showing the group. */
  mask?: SceneImage;
  /** Shown without colour (Image ▸ Mode ▸ Grayscale). */
  gray?: boolean;
  /**
   * Printed as a duotone in these inks (Image ▸ Mode ▸ Duotone): everything
   * inside that is not in a spot ink of its own is its grey, through each
   * ink's curve. What is inside is in its own colours — the look is the
   * group's to give, once.
   */
  duotone?: ToneInk[];
  children: SceneNode[];
}

export type SceneNode = SceneGroup | ScenePath | SceneText | SceneTextPath | SceneImage;

/** Why a layer was embedded as a picture. */
export type RasterReason =
  | "warp"
  | "distort"
  | "style"
  | "effects"
  | "filters"
  | "gradient"
  | "pattern"
  | "mask"
  | "font"
  | "textOnPath"
  | "color"
  | "adjustment"
  | "blending";

export interface SceneReport {
  /** Layers written as vectors. */
  vector: number;
  /** Layers embedded as pictures, and why. */
  raster: { name: string; reason: RasterReason }[];
  /** Layers that could not be drawn at all (no rasteriser here). */
  dropped: string[];
  /** Layers in a spot ink that are written in process colour all the same (a picture of a layer has no plates). Unset: none. */
  spotLost?: { name: string; ink: string }[];
}

export interface Scene {
  name: string;
  /** mm. */
  width: number;
  height: number;
  root: SceneGroup;
  /** The design's uploaded fonts its type uses, to travel with the file. */
  fonts: CustomFont[];
  report: SceneReport;
  /**
   * Where the page is cut: paths over everything else, in the page's own
   * millimetres, each written as a stroke in a spot colour of its name.
   * No part of `root`: nothing that clips, fades or greys the artwork
   * touches them.
   */
  dielines?: DielineStroke[];
  /** The box the dielines cut the page down to, and that box with its bleed (both within the page). */
  trim?: Box;
  bleed?: Box;
}

/** What the format being written can hold; anything it can't is embedded as a picture. */
export interface SceneCaps {
  gradients: boolean;
  textOnPath: boolean;
  /** Pixel masks, as luminance masks over vector content. */
  masks: boolean;
  /** Any CSS colour (false: only those `parseColor` reads). */
  cssColors: boolean;
  /** Whether this type can be written as type (font, characters, alignment). Unset: always. */
  text?: (font: SceneFont, text: string, justified: boolean) => boolean;
}

export const SVG_CAPS: SceneCaps = { gradients: true, textOnPath: true, masks: true, cssColors: true };

export interface SceneOptions {
  /** The serial number the label shows. */
  number: number;
  caps?: SceneCaps;
  /**
   * Draw a design as a picture: with `transparent`, trimmed to what it
   * draws, on nothing; otherwise the whole label on its paper. Positions are
   * mm on the label. Unset (or null back): there is no rasteriser here, and
   * the layer is left out and reported.
   */
  rasterize?: (design: LabelDesign, number: number, transparent: boolean) => Promise<Omit<SceneImage, "type" | "fit"> | null>;
  /** A picture's address as a data: URL. Unset: addresses are kept as they are. */
  inline?: (src: string) => Promise<string>;
  /** Break a text layer into its lines. Unset: measured in the page where there is one. */
  lines?: (el: TextElement | Extract<LabelElement, { type: "number" }>, text: string) => TextLine[];
  /** Leave the design's dielines out (layers exported on their own, or an export that was asked not to carry them). */
  noDielines?: boolean;
  /**
   * The part of the label's plane the scene shows, mm from the label's
   * top-left corner — the label and its bleed, which reaches past its edges.
   * The scene is that size; what hangs over the label's edge shows in it, the
   * paper colour fills it, and the label's rounded corners cut nothing
   * (the die does that). Unset: the label itself.
   */
  region?: Box;
}

/* -------------------------------------------------------------------------
 * Colours
 * ---------------------------------------------------------------------- */

const NAMED: Record<string, string> = { black: "#000000", white: "#ffffff", red: "#ff0000", green: "#008000", blue: "#0000ff", gray: "#808080", grey: "#808080" };

/** A CSS colour as r, g, b (0–1) and alpha. Null for what isn't a plain colour (or is none at all). */
export const parseColor = (value: string): { r: number; g: number; b: number; a: number } | null => {
  const v = (NAMED[value.trim().toLowerCase()] ?? value).trim();
  const hex = /^#([0-9a-f]{3,4}|[0-9a-f]{6}|[0-9a-f]{8})$/i.exec(v);
  if (hex) {
    const h = hex[1].length <= 4 ? hex[1].replace(/./g, "$&$&") : hex[1];
    const n = (i: number) => parseInt(h.slice(i, i + 2), 16) / 255;
    return { r: n(0), g: n(2), b: n(4), a: h.length === 8 ? n(6) : 1 };
  }
  const fn = /^rgba?\(\s*([\d.]+%?)[\s,]+([\d.]+%?)[\s,]+([\d.]+%?)(?:[\s,/]+([\d.]+%?))?\s*\)$/i.exec(v);
  if (fn) {
    const c = (s: string) => Math.min(1, Math.max(0, s.endsWith("%") ? parseFloat(s) / 100 : parseFloat(s) / 255));
    const a = fn[4] === undefined ? 1 : Math.min(1, Math.max(0, fn[4].endsWith("%") ? parseFloat(fn[4]) / 100 : parseFloat(fn[4])));
    return { r: c(fn[1]), g: c(fn[2]), b: c(fn[3]), a };
  }
  return null;
};

const paints = (value: string | undefined) => !!value && value !== "none" && value !== "transparent";

/* -------------------------------------------------------------------------
 * Geometry
 * ---------------------------------------------------------------------- */

const r4 = (n: number) => Math.round(n * 1e4) / 1e4;

/** A rectangle (rounded with `radius`) as a path. */
export const rectPath = (x: number, y: number, width: number, height: number, radius = 0): VectorPath => {
  const w = Math.max(width, 0);
  const h = Math.max(height, 0);
  const r = Math.max(0, Math.min(radius, w / 2, h / 2));
  if (r <= 0) {
    return { subpaths: [{ closed: true, op: "combine", points: [{ x, y }, { x: x + w, y }, { x: x + w, y: y + h }, { x, y: y + h }] }] };
  }
  const d =
    `M${r4(x + r)} ${r4(y)} H${r4(x + w - r)} A${r4(r)} ${r4(r)} 0 0 1 ${r4(x + w)} ${r4(y + r)} V${r4(y + h - r)} A${r4(r)} ${r4(r)} 0 0 1 ${r4(x + w - r)} ${r4(y + h)} ` +
    `H${r4(x + r)} A${r4(r)} ${r4(r)} 0 0 1 ${r4(x)} ${r4(y + h - r)} V${r4(y + r)} A${r4(r)} ${r4(r)} 0 0 1 ${r4(x + r)} ${r4(y)} Z`;
  return parsePathD(d);
};

const rectNode = (x: number, y: number, width: number, height: number, radius: number, paint: Pick<ScenePath, "fill" | "stroke">): ScenePath => ({
  type: "path",
  path: rectPath(x, y, width, height, radius),
  primitive: { kind: "rect", x, y, width, height, radius: Math.max(0, Math.min(radius, width / 2, height / 2)) },
  ...paint,
});

const toMat = (m: number[]): Mat => [m[0], m[3], m[1], m[4], m[2], m[5]];

/** The layer's box-local millimetres → the label's, when that is affine (no perspective). */
const layerMatrix = (el: LabelElement): Mat | null => {
  const m = geometryMatrix(el, frameFlips(el));
  if (Math.abs(m[6]) > 1e-9 || Math.abs(m[7]) > 1e-9) return null;
  return toMat(m);
};

/* -------------------------------------------------------------------------
 * Layers
 * ---------------------------------------------------------------------- */

interface Context {
  design: LabelDesign;
  opts: SceneOptions;
  caps: SceneCaps;
  report: SceneReport;
  fonts: Set<CustomFont>;
  /** Smart object sources being drawn around this stack. */
  chain: string[];
  /** The rasteriser for this stack: at the top it draws the scene's whole region, bleed and all. */
  rasterize: SceneOptions["rasterize"];
}

/** The inks a layer's parts print in. */
interface LayerInks {
  layer?: SceneInk;
  fill?: SceneInk;
  stroke?: SceneInk;
}

const NO_INKS: LayerInks = {};

const inksOfLayer = (el: LabelElement, design: Pick<LabelDesign, "spotInks">): LayerInks => {
  const spots = spotsOf(el);
  if (!spots.length) return NO_INKS;
  const out: LayerInks = {};
  for (const a of spots) {
    const ink = findInk(design, a.inkId);
    if (ink) out[a.part] = { name: ink.name.trim(), color: ink.color, tint: tintOf(a) / 100, overprint: overprints(ink) };
  }
  return out;
};

/** A layer in a spot ink is being written as a picture, or as something that carries no ink: said in the report. */
const loseInks = (el: LabelElement, ctx: Context) => {
  const inks = inksOfLayer(el, ctx.design);
  const names = [...new Set([inks.layer, inks.fill, inks.stroke].flatMap((i) => (i ? [i.name] : [])))];
  if (names.length) (ctx.report.spotLost ??= []).push(...names.map((ink) => ({ name: el.name, ink })));
};

const solid = (color: string, ink?: SceneInk): Paint => ({ kind: "solid", color, ...(ink ? { ink } : {}) });

const strokeOf = (style: string, width: number, color: string, round = false, ink?: SceneInk): Stroke => {
  const dash = dashFor(style, width);
  return {
    color,
    ...(ink ? { ink } : {}),
    width,
    ...(dash ? { dash: dash.split(" ").map(Number) } : {}),
    cap: style === "dotted" || round ? "round" : "butt",
    join: "round",
  };
};

/** A box with a CSS border: the fill to the box's edge, the border inside it. */
const boxNodes = (width: number, height: number, fill: string | undefined, border: { style: string; width: number; color: string; radius: number }, inks: LayerInks = NO_INKS): SceneNode[] => {
  const fillInk = inks.fill ?? inks.layer;
  const strokeInk = inks.stroke ?? inks.layer;
  const stroked = border.style !== "none" && border.width > 0;
  const bw = stroked ? Math.min(border.width, width / 2, height / 2) : 0;
  const out: SceneNode[] = [];
  const filled = paints(fill);
  if (!stroked) {
    if (filled) out.push(rectNode(0, 0, width, height, border.radius, { fill: solid(fill as string, fillInk) }));
    return out;
  }
  const ring = (inset: number, w: number, withFill: boolean): ScenePath =>
    rectNode(inset, inset, width - inset * 2, height - inset * 2, Math.max(0, border.radius - inset), {
      ...(withFill && filled ? { fill: solid(fill as string, fillInk) } : {}),
      stroke: strokeOf(border.style, w, border.color, false, strokeInk),
    });
  if (border.style === "double" && bw >= 0.3) {
    // Two lines, each a third of the width, as a browser draws it.
    if (filled) out.push(rectNode(0, 0, width, height, border.radius, { fill: solid(fill as string, fillInk) }));
    out.push(ring(bw / 6, bw / 3, false), ring((bw * 5) / 6, bw / 3, false));
    return out;
  }
  // Dashes show the fill between them: it is laid under the border whole.
  if (filled && (border.style === "dashed" || border.style === "dotted")) {
    out.push(rectNode(0, 0, width, height, border.radius, { fill: solid(fill as string, fillInk) }), ring(bw / 2, bw, false));
    return out;
  }
  out.push(ring(bw / 2, bw, true));
  return out;
};

const shapeNodes = (el: ShapeElement, inks: LayerInks = NO_INKS): SceneNode[] | null => {
  const kind = el.shape ?? "rectangle";
  if (!isPathShape(el)) return boxNodes(el.width, el.height, el.fill, el.border, inks);
  const fillInk = inks.fill ?? inks.layer;
  const strokeInk = inks.stroke ?? inks.layer;
  const stroked = el.border.style !== "none" && el.border.width > 0;
  const filled = paints(el.fill);
  if (kind === "path") {
    const local = mapPath(el.path ?? { subpaths: [] }, (p) => ({ x: p.x * el.width, y: p.y * el.height }));
    const out: SceneNode[] = [];
    const allOpen = local.subpaths.every((sp) => !sp.closed);
    if (filled) {
      // Components combine through their operations: resolved to one outline, holes and all.
      const area = isSimpleRegion(local) ? { subpaths: local.subpaths.map((sp) => ({ ...sp, closed: true })) } : mergeComponents(local);
      if (!area) return null;
      const outlineIsArea = isSimpleRegion(local) && local.subpaths.every((sp) => sp.closed);
      // One closed component: the fill and the stroke are one path.
      if (outlineIsArea && stroked) return [{ type: "path", path: area, evenOdd: true, fill: solid(el.fill, fillInk), stroke: strokeOf(el.border.style, el.border.width, el.border.color, false, strokeInk) }];
      out.push({ type: "path", path: area, evenOdd: true, fill: solid(el.fill, fillInk) });
    }
    if (stroked || (allOpen && !filled)) {
      out.push({ type: "path", path: local, stroke: stroked ? strokeOf(el.border.style, el.border.width, el.border.color, false, strokeInk) : strokeOf("solid", 0.3, "#000000") });
    }
    return out;
  }
  const open = isOpenShape(kind);
  const width = stroked ? el.border.width : open ? 0.5 : 0;
  const d = shapePath(kind, el.width, el.height, { inset: width / 2, sides: el.sides, innerRadius: el.innerRadius, cornerRadius: el.border.radius });
  const node: ScenePath = { type: "path", path: parsePathD(d) };
  if (!open && filled) node.fill = solid(el.fill, fillInk);
  if (width > 0) node.stroke = strokeOf(stroked ? el.border.style : "solid", width, stroked ? el.border.color : filled ? el.fill : "#000000", open, stroked ? strokeInk : filled ? fillInk : undefined);
  if (kind === "ellipse") {
    node.primitive = { kind: "ellipse", cx: el.width / 2, cy: el.height / 2, rx: Math.max(0.005, el.width / 2 - width / 2), ry: Math.max(0.005, el.height / 2 - width / 2) };
  }
  return node.fill || node.stroke ? [node] : [];
};

const fontOf = (el: TextElement | Extract<LabelElement, { type: "number" }>): SceneFont => {
  const t = el.typography;
  return {
    family: t.fontFamily,
    size: t.fontSize * MM_PER_PT,
    weight: t.fontWeight,
    italic: t.italic,
    underline: t.underline,
    strike: !!t.strikethrough,
    letterSpacing: t.letterSpacing * MM_PER_PT,
    smallCaps: !!t.smallCaps,
    ...(effective(t, "wordSpacing") !== 100 ? { wordSpacing: r4((effective(t, "wordSpacing") / 100 - 1) * spaceWidth(t) * MM_PER_PT) } : {}),
  };
};

/**
 * The characters a type layer is set in, for asking whether a font can set
 * them: its text, less the tabs that become space between its columns, and
 * with what is drawn that isn't typed — the hyphen of a hyphenated line, the
 * tab stops' leaders.
 */
const glyphsNeeded = (text: string, t: Typography): string => {
  let out = t.tabs?.length ? text.replace(/\t/g, "") : text;
  if (t.hyphenate) out += "-";
  for (const stop of t.tabs ?? []) if (stop.leader) out += stop.leader;
  return out;
};

const ANCHORS = { left: "start", center: "middle", right: "end", justify: "start" } as const;

const textOf = (el: LabelElement, number: number): string => (el.type === "text" ? el.text : el.type === "number" ? formatNumber(number, el) : "");

const textNodes = (el: TextElement | Extract<LabelElement, { type: "number" }>, ctx: Context, ink?: SceneInk): SceneNode[] => {
  const font = fontOf(el);
  const color = el.typography.color;
  if (isPathText(el)) {
    const layout = pathTextLayout(el);
    if (!layout) return [];
    return [{ type: "textPath", font, color, anchor: layout.anchor, path: parsePathD(layout.d), text: layout.text, startOffset: layout.startOffset, dy: layout.dy }];
  }
  const text = textOf(el, ctx.opts.number);
  const measured = (ctx.opts.lines ?? layoutLines)(el, text);
  const anchor = ANCHORS[el.typography.align];
  const justify = el.typography.align === "justify";
  // "Justify all lines": the last line of each paragraph is spread as well.
  const justifyAll = justify && el.typography.alignLast === "justify";
  const lines: SceneLine[] = measured
    .filter((line) => line.text.trim() !== "")
    .map((line) => ({
      text: pathTextContent(line.text, el.typography),
      x: r4(anchor === "start" ? line.x : anchor === "middle" ? line.x + line.width / 2 : line.x + line.width),
      y: r4(line.baseline),
      ...(line.width > 0 ? { width: r4(line.width) } : {}),
      ...(justify && (!line.last || justifyAll) && line.width > 0 ? { justify: true } : {}),
    }));
  return lines.length ? [{ type: "text", font, color, ...(ink ? { ink } : {}), anchor, lines }] : [];
};

const barcodeNodes = (el: BarcodeElement, ctx: Context, ink?: SceneInk): SceneNode[] => {
  const view = barcodeView(el, barcodeValue(el, ctx.design.elements, ctx.opts.number));
  // A code that can't be made never reaches paper as a wrong or half-drawn one.
  if (!view.ok) return [];
  const { layout } = view;
  const bars: VectorPath = {
    subpaths: layout.bars.map((b) => ({
      closed: true,
      op: "combine" as const,
      points: [{ x: b.x, y: b.y }, { x: b.x + b.w, y: b.y }, { x: b.x + b.w, y: b.y + b.h }, { x: b.x, y: b.y + b.h }],
    })),
  };
  const font: SceneFont = { family: BARCODE_FONT, size: 0, weight: 400, italic: false, underline: false, strike: false, letterSpacing: 0, smallCaps: false };
  return [
    {
      type: "group",
      // Everything is in whole modules, stretched over the layer's box.
      matrix: [el.width / layout.width, 0, 0, el.height / layout.height, 0, 0],
      children: [
        // The quiet zone is paper: an ink that overprints leaves what is beneath to show there.
        ...(ink?.overprint ? [] : [{ ...rectNode(layout.area.x, layout.area.y, layout.area.w, layout.area.h, 0, { fill: solid("#ffffff") }), crisp: true }]),
        { type: "path", path: bars, fill: solid(ink ? ink.color : "#000000", ink), crisp: true },
        ...layout.texts.map((t): SceneText => ({ type: "text", font: { ...font, size: t.size }, color: ink ? ink.color : "#000000", ...(ink ? { ink } : {}), anchor: t.anchor, lines: [{ text: t.text, x: t.x, y: t.y }] })),
      ],
    },
  ];
};

const inlined = async (src: string, ctx: Context) => (ctx.opts.inline && !src.startsWith("data:") ? ctx.opts.inline(src) : src);

const imageNodes = async (el: ImageElement, ctx: Context, ink?: SceneInk): Promise<SceneNode[]> => {
  // An image with no source is a layout slot: it never reaches the file.
  if (!el.src) return [];
  const frame = fullFrame(el);
  const fx = frame.x - el.x;
  const fy = frame.y - el.y;
  const picture: SceneImage = { type: "image", href: await inlined(el.src, ctx), x: fx, y: fy, width: frame.width, height: frame.height, fit: el.fit, ...(ink ? { ink } : {}) };
  const flipped = el.flipX || el.flipY;
  const masks = maskParts(el, { x: fx, y: fy, width: frame.width, height: frame.height });
  const inner: SceneNode =
    flipped || masks.mask || masks.clip
      ? {
          type: "group",
          // The picture mirrors inside its frame, its masks with it.
          ...(flipped
            ? { matrix: [el.flipX ? -1 : 1, 0, 0, el.flipY ? -1 : 1, el.flipX ? 2 * fx + frame.width : 0, el.flipY ? 2 * fy + frame.height : 0] as Mat }
            : {}),
          ...masks,
          children: [picture],
        }
      : picture;
  // The box is the cropped region: what lies outside it is cut off.
  return isCropped(cropOf(el)) || el.fit === "cover" ? [{ type: "group", clip: { path: rectPath(0, 0, el.width, el.height) }, children: [inner] }] : [inner];
};

/** A layer's masks over `frame` (in the layer's own millimetres): the vector mask as a clip, the pixel mask as a luminance mask. */
const maskParts = (el: LabelElement, frame: { x: number; y: number; width: number; height: number }): Pick<SceneGroup, "clip" | "mask"> => {
  const out: Pick<SceneGroup, "clip" | "mask"> = {};
  if (el.vectorMask?.enabled) {
    const local = mapPath(el.vectorMask.path, (p) => ({ x: frame.x + p.x * frame.width, y: frame.y + p.y * frame.height }));
    const area = isSimpleRegion(local) ? { subpaths: local.subpaths.map((sp) => ({ ...sp, closed: true })) } : mergeComponents(local);
    if (area) out.clip = { path: area, evenOdd: true };
  }
  if (el.mask?.enabled && isMaskSrc(el.mask.src)) out.mask = { type: "image", href: el.mask.src, ...frame, fit: "fill" };
  return out;
};

const fillNodes = (el: AdjustmentElement, ctx: Context, ink?: SceneInk): SceneNode[] | null => {
  const a = el.adjustment;
  if (a.kind === "solidColor") return [rectNode(0, 0, el.width, el.height, 0, { fill: solid(a.color, ink) })];
  // Anything else a fill paints has colours of its own: the ink is not carried.
  if (ink) loseInks(el, ctx);
  if (a.kind === "gradientFill" && (a.style === "linear" || a.style === "radial") && ctx.caps.gradients) {
    const span = gradientFillSpan(a, el.width, el.height);
    const stops = sortedStops(a.reverse ? reverseGradient(a.gradient) : a.gradient).map((s) => ({ offset: Math.min(1, Math.max(0, s.offset)), color: s.color, opacity: (s.opacity ?? 100) / 100 }));
    return [rectNode(0, 0, el.width, el.height, 0, { fill: { kind: a.style, stops, x1: r4(span.ax), y1: r4(span.ay), x2: r4(span.bx), y2: r4(span.by) } })];
  }
  return null;
};

const hasStyleEffects = (el: LabelElement): boolean => {
  const s = el.layerStyle;
  return !!s && !!(s.dropShadow?.enabled || s.innerShadow?.enabled || s.outerGlow?.enabled || s.innerGlow?.enabled || s.bevel?.enabled || s.satin?.enabled || s.colorOverlay?.enabled || s.gradientOverlay?.enabled || s.patternOverlay?.enabled || s.strokes?.some((k) => k.enabled) || s.blendIf);
};

const smartFiltered = (el: SmartObjectElement) => el.filtersEnabled !== false && (!!el.filters?.some((f) => f.enabled) || !!el.graph);

/** The colours a layer is drawn in, for a format that can't write every CSS colour. */
const coloursOf = (el: LabelElement): string[] => {
  switch (el.type) {
    case "shape":
      return [el.fill, el.border.style !== "none" && el.border.width > 0 ? el.border.color : ""].filter(paints);
    case "text":
    case "number":
      return [el.typography.color];
    case "adjustment":
      return el.adjustment.kind === "solidColor" ? [el.adjustment.color] : [];
    default:
      return [];
  }
};

/** Why this layer can't be written as vectors, or null when it can. */
const rasterReason = (el: LabelElement, ctx: Context): RasterReason | null => {
  if (hasWarp(el)) return "warp";
  if (hasDistort(el) && !layerMatrix(el)) return "distort";
  if (hasStyleEffects(el)) return "style";
  if ("effects" in el && el.effects?.some((e) => e.enabled)) return "effects";
  if (el.type === "smart" && smartFiltered(el)) return "filters";
  if (el.type === "adjustment") {
    const a = el.adjustment;
    if (a.kind === "patternFill") return "pattern";
    // Blended point by point: only a picture holds it.
    if (a.kind === "freeformGradient") return "gradient";
    if (a.kind === "gradientFill" && !(ctx.caps.gradients && (a.style === "linear" || a.style === "radial"))) return "gradient";
  }
  if (!ctx.caps.masks && el.mask?.enabled && isMaskSrc(el.mask.src)) return "mask";
  if (el.vectorMask?.enabled && !isSimpleRegion(el.vectorMask.path) && !mergeComponents(el.vectorMask.path)) return "mask";
  if (el.type === "shape" && el.shape === "path" && paints(el.fill) && el.path && !isSimpleRegion(el.path) && !mergeComponents(el.path)) return "mask";
  if (!ctx.caps.cssColors && coloursOf(el).some((c) => !parseColor(c))) return "color";
  if (el.type === "barcode" && ctx.caps.text) {
    // The digits under a code are type like any other: where they can't be set, the layer is a picture.
    const view = barcodeView(el, barcodeValue(el, ctx.design.elements, ctx.opts.number));
    const font: SceneFont = { family: BARCODE_FONT, size: 1, weight: 400, italic: false, underline: false, strike: false, letterSpacing: 0, smallCaps: false };
    if (view.ok && view.layout.texts.some((t) => !ctx.caps.text?.(font, t.text, false))) return "font";
  }
  if (el.type === "text" || el.type === "number") {
    if (isPathText(el)) return ctx.caps.textOnPath ? null : "textOnPath";
    if (ctx.caps.text && !ctx.caps.text(fontOf(el), glyphsNeeded(pathTextContent(textOf(el, ctx.opts.number), el.typography), el.typography), el.typography.align === "justify")) return "font";
  }
  return null;
};

const blendOf = (el: LabelElement) => cssBlendMode(el.layerStyle?.blendMode);

/** These layers alone, as a picture, in a group named for `el`. */
const rasterLayer = async (el: LabelElement, alone: LabelElement[], reason: RasterReason, ctx: Context): Promise<SceneNode | null> => {
  // The blend mode composites with the layers beneath: it goes on the picture, not into it.
  const plain = alone.map((e) => (e === el && e.layerStyle?.blendMode ? ({ ...e, layerStyle: { ...e.layerStyle, blendMode: undefined } } as LabelElement) : e));
  const solo: LabelDesign = { ...ctx.design, background: "transparent", border: { ...NO_BORDER }, elements: plain.map((e) => ({ ...e, groupId: undefined })), groups: [] };
  const picture = ctx.rasterize ? await ctx.rasterize(solo, ctx.opts.number, true) : null;
  if (!picture) {
    if (!ctx.rasterize) ctx.report.dropped.push(el.name);
    // Drawn, and nothing there: an empty layer, not a failure.
    return null;
  }
  ctx.report.raster.push({ name: el.name, reason });
  loseInks(el, ctx);
  return { type: "group", role: "layer", layerType: el.type, name: el.name, ...(blendOf(el) ? { blend: blendOf(el) } : {}), children: [{ type: "image", fit: "fill", ...picture }] };
};

const usesFont = (el: LabelElement, ctx: Context) => {
  if (el.type !== "text" && el.type !== "number") return;
  const wanted = el.typography.fontFamily.split(",").map((f) => f.trim().replace(/^["']|["']$/g, "").toLowerCase());
  for (const font of ctx.design.fonts ?? []) if (wanted.includes(font.family.trim().toLowerCase())) ctx.fonts.add(font);
};

const vectorLayer = async (el: LabelElement, ctx: Context): Promise<SceneNode | null> => {
  const matrix = layerMatrix(el) ?? IDENTITY;
  let children: SceneNode[] | null;
  let clip: SceneGroup["clip"];
  const inks = inksOfLayer(el, ctx.design);
  switch (el.type) {
    case "shape":
      children = shapeNodes(el, inks);
      break;
    case "text":
    case "number": {
      children = textNodes(el, ctx, inks.layer);
      usesFont(el, ctx);
      // Paragraph type is cut off at its box, where it runs past it.
      const text = children.find((n): n is SceneText => n.type === "text");
      if (text && !(el.type === "text" && el.textMode === "point") && text.lines.some((l) => l.y > el.height + 0.01 || l.y < 0)) clip = { path: rectPath(0, 0, el.width, el.height) };
      break;
    }
    case "barcode":
      children = barcodeNodes(el, ctx, inks.layer);
      break;
    case "image":
      children = await imageNodes(el, ctx, inks.layer);
      break;
    case "raster":
      children = el.src ? [{ type: "image", href: el.src, x: 0, y: 0, width: el.width, height: el.height, fit: "fill", ...(inks.layer ? { ink: inks.layer } : {}) }] : [];
      break;
    case "adjustment":
      children = fillNodes(el, ctx, inks.layer);
      break;
    case "smart": {
      const source = findSource(ctx.design.smartObjects, el.sourceId);
      if (!source || ctx.chain.includes(source.id)) return null;
      // Its contents are layers of their own, in their own colours.
      loseInks(el, ctx);
      const content = contentDesign(source, ctx.design);
      // Inside, pictures are drawn on the contents' own canvas.
      const inner = await stack(content, { ...ctx, design: content, chain: [...ctx.chain, source.id], rasterize: ctx.opts.rasterize });
      children = [{ type: "group", matrix: [el.width / source.width, 0, 0, el.height / source.height, 0, 0], clip: { path: rectPath(0, 0, source.width, source.height) }, children: inner }];
      break;
    }
  }
  if (!children || children.length === 0) return null;
  // Images carry their masks on the picture inside the frame; everything else is masked as a whole box.
  const masks = el.type === "image" ? {} : maskParts(el, { x: 0, y: 0, width: el.width, height: el.height });
  if (masks.clip && clip) children = [{ type: "group", clip, children }];
  const opacity = ((el.opacity ?? 100) / 100) * ((el.layerStyle?.fillOpacity ?? 100) / 100);
  ctx.report.vector += 1;
  return {
    type: "group",
    role: "layer",
    layerType: el.type,
    name: el.name,
    // Finer than positions: a rotation's sines and cosines multiply out over the whole box.
    ...(isIdentity(matrix) ? {} : { matrix: matrix.map((v) => Math.round(v * 1e7) / 1e7) as Mat }),
    ...(opacity < 1 ? { opacity: r4(opacity) } : {}),
    ...(blendOf(el) ? { blend: blendOf(el) } : {}),
    ...(masks.clip ?? clip ? { clip: masks.clip ?? clip } : {}),
    ...(masks.mask ? { mask: masks.mask } : {}),
    children,
  };
};

/** A design's layers, bottom to top, inside its layer groups. */
const stack = async (design: LabelDesign, ctx: Context): Promise<SceneNode[]> => {
  const groups = design.groups ?? [];
  const els = design.elements;
  const shown = (e: LabelElement) => isEffectivelyVisible(e, groups);
  const adjusts = (e: LabelElement) => isAdjustmentLayer(e);
  // The last layer that changes or reads everything beneath it: all of that is one picture.
  let flat = -1;
  els.forEach((e, i) => {
    if (shown(e) && ((adjusts(e) && !(e as AdjustmentElement).clip) || (!adjusts(e) && needsBackdrop(e.layerStyle)))) flat = i;
  });
  while (flat >= 0 && flat + 1 < els.length && adjusts(els[flat + 1]) && (els[flat + 1] as AdjustmentElement).clip) flat += 1;

  const placed: { node: SceneNode; groupId?: string }[] = [];
  if (flat >= 0) {
    const under = els.slice(0, flat + 1);
    const picture = ctx.rasterize ? await ctx.rasterize({ ...design, border: { ...NO_BORDER }, elements: under }, ctx.opts.number, false) : null;
    for (const e of under.filter(shown)) {
      loseInks(e, { ...ctx, design });
      if (!picture) ctx.report.dropped.push(e.name);
      else ctx.report.raster.push({ name: e.name, reason: adjusts(e) ? "adjustment" : needsBackdrop(e.layerStyle) ? "blending" : "adjustment" });
    }
    if (picture) placed.push({ node: { type: "group", role: "layer", layerType: "flattened", name: under.filter(shown).map((e) => e.name).join(" + "), children: [{ type: "image", fit: "fill", ...picture }] } });
  }
  for (let i = flat + 1; i < els.length; i += 1) {
    const el = els[i];
    if (!shown(el) || adjusts(el)) continue;
    // Adjustments clipped to this layer change it alone: they are drawn into its picture.
    const clipped: LabelElement[] = [];
    for (let k = i + 1; k < els.length && adjusts(els[k]) && (els[k] as AdjustmentElement).clip; k += 1) if (shown(els[k])) clipped.push(els[k]);
    const reason = clipped.length ? "adjustment" : rasterReason(el, { ...ctx, design });
    const node = reason ? await rasterLayer(el, [el, ...clipped], reason, { ...ctx, design }) : await vectorLayer(el, { ...ctx, design });
    if (node) placed.push({ node, groupId: el.groupId });
  }

  // Into the layer groups: members of a group are next to each other in the stack.
  const root: SceneNode[] = [];
  const open: { id: string; node: SceneGroup }[] = [];
  for (const { node, groupId } of placed) {
    const chain = ancestorChain(groupId, groups).reverse();
    let keep = 0;
    while (keep < open.length && keep < chain.length && open[keep].id === chain[keep]) keep += 1;
    open.length = keep;
    for (let k = keep; k < chain.length; k += 1) {
      const group: SceneGroup = { type: "group", role: "group", name: groups.find((g) => g.id === chain[k])?.name ?? "", children: [] };
      (open.length ? open[open.length - 1].node.children : root).push(group);
      open.push({ id: chain[k], node: group });
    }
    (open.length ? open[open.length - 1].node.children : root).push(node);
  }
  return root;
};

/**
 * The design as a vector scene. The label's paper, its layers in their
 * groups, and its border, in millimetres from its top-left corner.
 */
export const buildScene = async (given: LabelDesign, opts: SceneOptions): Promise<Scene> => {
  // A duotone's layers are built (and, where they must be, drawn as pictures) in their own colours: the root gives them the inks.
  const duotone = activeDuotone(given);
  const design = duotone ? withoutDuotoneLook(given) : given;
  const report: SceneReport = { vector: 0, raster: [], dropped: [] };
  const fonts = new Set<CustomFont>();
  const region = opts.region;
  const whole = opts.rasterize;
  // Over a region, a picture is drawn on a canvas of that region, and put back where it belongs on the label.
  const rasterize: SceneOptions["rasterize"] =
    whole && region
      ? async (d, n, transparent) => {
          const picture = await whole(cropDesign(d, { box: region, angle: 0, pivot: { x: 0, y: 0 } }), n, transparent);
          return picture && { ...picture, x: picture.x + region.x, y: picture.y + region.y };
        }
      : whole;
  const ctx: Context = { design, opts, caps: opts.caps ?? SVG_CAPS, report, fonts, chain: [], rasterize };
  const children: SceneNode[] = [];
  const radius = design.border.radius;
  const area = region ?? { x: 0, y: 0, width: design.width, height: design.height };
  if (paints(design.background)) {
    children.push({ type: "group", name: tr("common.background"), part: "background", children: [rectNode(area.x, area.y, area.width, area.height, 0, { fill: solid(design.background) })] });
  }
  children.push(...(await stack(design, ctx)));
  if (design.border.style !== "none" && design.border.width > 0) {
    children.push({ type: "group", name: tr("properties.border"), part: "border", children: boxNodes(design.width, design.height, undefined, design.border) });
  }
  const dielines = opts.noDielines ? [] : dielineStrokes(design);
  const trim = dielines.length ? trimBox(design) : null;
  const bleed = dielines.length ? bleedBox(design) : null;
  // On the scene: the region's corner is its origin.
  const shift = (box: Box): Box => ({ ...box, x: box.x - area.x, y: box.y - area.y });
  const trimmed = trim && clipBox(shift(trim), area.width, area.height);
  const bled = bleed && clipBox(shift(bleed), area.width, area.height);
  return {
    name: design.name,
    width: area.width,
    height: area.height,
    root: {
      type: "group",
      ...(region
        ? // Everything in the region shows, and nothing past it.
          { matrix: [1, 0, 0, 1, -region.x, -region.y] as Mat, clip: { path: rectPath(region.x, region.y, region.width, region.height) } }
        : // The label's rounded corners cut everything on it.
          radius > 0
          ? { clip: { path: rectPath(0, 0, design.width, design.height, radius) } }
          : {}),
      ...(design.colorMode?.model === "grayscale" ? { gray: true } : {}),
      ...(duotone ? { duotone } : {}),
      children,
    },
    fonts: [...fonts],
    report,
    ...(dielines.length ? { dielines: region ? dielines.map((d) => ({ ...d, path: translatePath(d.path, -region.x, -region.y) })) : dielines } : {}),
    ...(trimmed ? { trim: trimmed } : {}),
    ...(bled ? { bleed: bled } : {}),
  };
};

/** The part of a scene inside a rectangle (mm), as a scene of that size: layers exported on their own, trimmed to what they draw. */
export const cropScene = (scene: Scene, x: number, y: number, width: number, height: number): Scene => {
  // A piece of the label is artwork alone: where the whole label is cut says nothing about it.
  const { dielines: _dielines, trim: _trim, bleed: _bleed, ...rest } = scene;
  void _dielines;
  void _trim;
  void _bleed;
  return { ...rest, width, height, root: { type: "group", matrix: [1, 0, 0, 1, -x, -y], children: [scene.root] } };
};

/**
 * The box (mm on the label) these layers draw in: their outlines as
 * transformed, a stroke's overhang, and whatever a picture embedded for one
 * of them covers (a shadow reaches past its layer). Null when they draw nothing.
 */
export const drawnBounds = (scene: Scene, layers: LabelElement[]): { x: number; y: number; width: number; height: number } | null => {
  const xs: number[] = [];
  const ys: number[] = [];
  for (const el of layers) {
    // A pen path's stroke straddles its outline; every other border is inside the layer's box.
    const pad = el.type === "shape" && el.shape === "path" && el.border.style !== "none" ? el.border.width / 2 : 0;
    for (const p of outlineOf(el)) {
      xs.push(p.x - pad, p.x + pad);
      ys.push(p.y - pad, p.y + pad);
    }
  }
  const pictures = (node: SceneNode) => {
    if (node.type !== "group") return;
    const only = node.children.length === 1 ? node.children[0] : null;
    if (node.role === "layer" && !node.matrix && only?.type === "image") {
      xs.push(only.x, only.x + only.width);
      ys.push(only.y, only.y + only.height);
    }
    node.children.forEach(pictures);
  };
  pictures(scene.root);
  if (xs.length === 0) return null;
  const x0 = Math.max(0, Math.min(...xs));
  const y0 = Math.max(0, Math.min(...ys));
  const x1 = Math.min(scene.width, Math.max(...xs));
  const y1 = Math.min(scene.height, Math.max(...ys));
  return x1 - x0 > 0.01 && y1 - y0 > 0.01 ? { x: r4(x0), y: r4(y0), width: r4(x1 - x0), height: r4(y1 - y0) } : null;
};

/** Scenes laid out on one page (a print sheet): each at its place, cut to its own box. */
export const pageScene = (name: string, width: number, height: number, placed: { scene: Scene; x: number; y: number }[]): Scene => ({
  name,
  width,
  height,
  root: {
    type: "group",
    children: placed.map(({ scene, x, y }) => ({
      type: "group" as const,
      name: scene.name,
      matrix: [1, 0, 0, 1, x, y] as Mat,
      clip: { path: rectPath(0, 0, scene.width, scene.height) },
      children: [scene.root],
    })),
  },
  fonts: [...new Set(placed.flatMap((p) => p.scene.fonts))],
  // Every label's cut, where the label lies on the sheet.
  ...(placed.some((p) => p.scene.dielines?.length)
    ? { dielines: placed.flatMap(({ scene, x, y }) => (scene.dielines ?? []).map((d) => ({ ...d, path: translatePath(d.path, x, y) }))) }
    : {}),
  report: {
    vector: placed.reduce((n, p) => n + p.scene.report.vector, 0),
    raster: placed.flatMap((p) => p.scene.report.raster),
    dropped: placed.flatMap((p) => p.scene.report.dropped),
    ...(placed.some((p) => p.scene.report.spotLost?.length) ? { spotLost: placed.flatMap((p) => p.scene.report.spotLost ?? []) } : {}),
  },
});
