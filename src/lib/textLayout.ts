/**
 * Text layout shared by the label render and the editor: the CSS a
 * typography turns into, the paragraphs a text breaks into, point text —
 * text placed with a click, which never wraps and whose box simply follows
 * what was typed — and type on a path.
 */
import type { CSSProperties } from "react";
import type { LabelDesign, LabelElement, Subpath, TextElement, TextPath, Typography, VectorPath } from "../types";
import { PX_PER_MM } from "./units";
import { isRecord } from "./sanitize";
import { cubicLength, flattenSubpath, mapSubpath, segment, segmentCount, splitCubic, subpathD } from "./paths/bezier";
import { normalizeVectorPath } from "./paths/normalize";
import { insertPoint, reverseSubpath } from "./paths/edit";
import { hyphenateText } from "./type/hyphenate";
import { spaceWidth } from "./type/measure";
import type { TabPart } from "./type/tabs";
import { layoutTabs } from "./type/tabs";
import { effective } from "./typography";

/** Millimetres in a point. */
export const MM_PER_PT = 25.4 / 72;

/**
 * Few fonts carry real small capitals, so the browser draws them from the
 * capitals. The app's root style turns font synthesis off; a layer that asks
 * for small caps turns just that part back on, on screen as on paper.
 */
const SMALL_CAPS: CSSProperties = { fontVariantCaps: "small-caps", fontSynthesisSmallCaps: "auto" };

const decoration = (t: Typography) =>
  [t.underline ? "underline" : "", t.strikethrough ? "line-through" : ""].filter(Boolean).join(" ") || "none";

/** Word spacing as CSS: the extra (or, below 100 %, the less) a word space takes, in points. */
const wordSpacingCss = (t: Typography): CSSProperties => {
  const percent = effective(t, "wordSpacing");
  if (percent === 100) return {};
  return { wordSpacing: `${Math.round((percent / 100 - 1) * spaceWidth(t) * 1000) / 1000}pt` };
};

export const typographyToCss = (t: Typography): CSSProperties => ({
  fontFamily: t.fontFamily,
  fontSize: `${t.fontSize}pt`,
  fontWeight: t.fontWeight,
  fontStyle: t.italic ? "italic" : "normal",
  textDecoration: decoration(t),
  color: t.color,
  textAlign: t.align,
  // A justified paragraph's last line (and the line before each break): aligned as asked, or justified too.
  ...(t.align === "justify" && t.alignLast ? { textAlignLast: t.alignLast } : {}),
  ...wordSpacingCss(t),
  // Words break only where hyphenation put its soft hyphens (see type/hyphenate.ts): never by the browser's own guess.
  hyphens: "manual",
  letterSpacing: `${t.letterSpacing}pt`,
  lineHeight: t.lineHeight,
  textTransform: t.textTransform,
  ...(t.smallCaps ? SMALL_CAPS : {}),
  justifyContent:
    t.verticalAlign === "top"
      ? "flex-start"
      : t.verticalAlign === "bottom"
        ? "flex-end"
        : "center",
});

/** One block of a text layer: the whole text, or one paragraph of it. */
export interface TextBlock {
  /** As drawn: soft hyphens where words may break. */
  text: string;
  style?: CSSProperties;
  /** A paragraph with tab stops: its runs of type and the spaces between them, in place of `text`. */
  parts?: TabPart[];
}

const pt = (n: number) => `${n}pt`;

/** The space a tab takes, as drawn: a fixed width, holding its leader if it has one. */
export const tabSpaceStyle = (part: Extract<TabPart, { kind: "tab" }>): CSSProperties => ({
  display: "inline-block",
  width: pt(part.width),
  boxSizing: "border-box",
  whiteSpace: "pre",
  textAlign: "left",
  textIndent: 0,
  ...(part.pad ? { paddingLeft: pt(part.pad) } : {}),
});

/**
 * What a text layer's box holds. Plain text is one block, exactly as typed.
 * Once a paragraph setting is in play (indents, space before or after, tab
 * stops) each line break starts a paragraph of its own, so the setting
 * applies to every one of them rather than to the layer as a whole. Words
 * get their soft hyphens here when the layer is hyphenated, and paragraphs
 * with tabs are arranged on their stops.
 */
export const textBlocks = (text: string, t: Typography): TextBlock[] => {
  const shift: CSSProperties | undefined = t.baselineShift
    ? { position: "relative", top: pt(-t.baselineShift) }
    : undefined;
  const tabbed = !!t.tabs?.length && text.includes("\t");
  const formatted = tabbed || !!(t.indentLeft || t.indentRight || t.indentFirst || t.spaceBefore || t.spaceAfter);
  if (!formatted) return [{ text: hyphenateText(text, t), style: shift }];
  const style: CSSProperties = {
    display: "block",
    ...shift,
    ...(t.indentLeft ? { marginLeft: pt(t.indentLeft) } : {}),
    ...(t.indentRight ? { marginRight: pt(t.indentRight) } : {}),
    ...(t.indentFirst ? { textIndent: pt(t.indentFirst) } : {}),
    ...(t.spaceBefore ? { marginTop: pt(t.spaceBefore) } : {}),
    ...(t.spaceAfter ? { marginBottom: pt(t.spaceAfter) } : {}),
  };
  return text.split("\n").map((line) => {
    if (tabbed && line.includes("\t")) {
      // On one line, its columns where the stops put them; justifying would move them again.
      const parts = layoutTabs(line, t, (t.indentLeft ?? 0) + (t.indentFirst ?? 0));
      return { text: line, parts, style: { ...style, whiteSpace: "pre", ...(t.align === "justify" ? { textAlign: "left", textAlignLast: "left" } : {}) } };
    }
    // A blank line is still a paragraph one line tall: a zero-width space holds it open.
    return { text: line ? hyphenateText(line, t) : "\u200b", style };
  });
};

/**
 * The blocks put into an element as the label draws them, for laying the
 * type out off-screen (measuring it, reading its lines back). Each run of a
 * tabbed paragraph, and each leader, is an element of its own: a line's
 * runs are read back separately.
 */
export const appendTextBlocks = (node: HTMLElement, blocks: readonly TextBlock[]): HTMLSpanElement[] =>
  blocks.map((block) => {
    const span = document.createElement("span");
    if (block.style) Object.assign(span.style, block.style);
    if (!block.parts) span.textContent = block.text;
    else
      for (const part of block.parts) {
        const run = document.createElement("span");
        if (part.kind === "text") run.textContent = part.text;
        else {
          Object.assign(run.style, tabSpaceStyle(part));
          run.dataset.tab = "";
          if (part.leader && part.count) run.textContent = part.leader.repeat(part.count);
        }
        span.appendChild(run);
      }
    node.appendChild(span);
    return span;
  });

export const isPathText = (el: LabelElement): el is TextElement & { textPath: TextPath } =>
  el.type === "text" && !!el.textPath;

export const isPointText = (el: LabelElement): el is TextElement & { textMode: "point" } =>
  el.type === "text" && el.textMode === "point" && !el.textPath;

const MAX_FONT_PT = 400;
const MIN_FONT_PT = 1;

/**
 * The size, in mm, point text takes when nothing wraps it. Null where text
 * cannot be measured (no DOM, or one without layout).
 */
export const measurePointText = (text: string, typography: Typography): { width: number; height: number } | null => {
  if (typeof document === "undefined" || !document.body) return null;
  const node = document.createElement("div");
  Object.assign(node.style, typographyToCss(typography), {
    position: "absolute",
    left: "-99999px",
    top: "0",
    visibility: "hidden",
    pointerEvents: "none",
    display: "flex",
    flexDirection: "column",
    whiteSpace: "pre",
    width: "max-content",
  });
  // An empty layer still stands one line tall.
  appendTextBlocks(node, textBlocks(text || " ", typography));
  document.body.appendChild(node);
  const rect = node.getBoundingClientRect();
  node.remove();
  if (!(rect.width > 0 && rect.height > 0)) return null;
  // Rounded up, so the box is never a hair narrower than the text.
  const up = (px: number) => Math.ceil((px / PX_PER_MM) * 100) / 100;
  return { width: up(rect.width), height: up(rect.height) };
};

/**
 * Keep point text and its box in step after an edit. Typing or restyling
 * resizes the box around the text, growing away from the aligned edge;
 * resizing the box (handles, Free Transform, the size fields) scales the
 * type instead, as Photoshop does.
 */
export const fitPointText = (prev: LabelDesign, next: LabelDesign): LabelDesign => {
  if (prev.elements === next.elements) return next;
  const before = new Map(prev.elements.map((e) => [e.id, e]));
  let changed = false;
  const elements = next.elements.map((el) => {
    if (isPathText(el)) {
      const scaled = scalePathText(before.get(el.id), el);
      if (scaled !== el) changed = true;
      return scaled;
    }
    if (!isPointText(el)) return el;
    const was = before.get(el.id);
    // A new layer arrives already fitted by whoever placed it.
    if (!was || was === el || was.type !== "text") return el;
    const edited = was.text !== el.text || was.typography !== el.typography || was.textMode !== el.textMode;
    const rw = was.width > 0 ? el.width / was.width : 1;
    const rh = was.height > 0 ? el.height / was.height : 1;
    const resized = Math.abs(rw - 1) > 1e-6 || Math.abs(rh - 1) > 1e-6;
    if (!edited && !resized) return el;
    let typography = el.typography;
    if (!edited) {
      const ratio = Math.abs(rw - 1) > 1e-6 ? rw : rh;
      const fontSize = Math.min(MAX_FONT_PT, Math.max(MIN_FONT_PT, Math.round(typography.fontSize * ratio * 100) / 100));
      typography = { ...typography, fontSize };
    }
    const size = measurePointText(el.text, typography);
    if (!size) return el;
    let x = el.x;
    if (edited) {
      const spare = el.width - size.width;
      if (typography.align === "center") x += spare / 2;
      else if (typography.align === "right") x += spare;
    }
    changed = true;
    return { ...el, typography, x: Math.round(x * 1000) / 1000, width: size.width, height: size.height };
  });
  return changed ? { ...next, elements } : next;
};

/* -------------------------------------------------------------------------
 * Type on a path
 * ---------------------------------------------------------------------- */

/** A type layer's path, read back from a save: null unless it can carry type. */
export const normalizeTextPath = (value: unknown): TextPath | undefined => {
  if (!isRecord(value)) return undefined;
  const path = normalizeVectorPath(value.path);
  if (!path) return undefined;
  const out: TextPath = { path };
  if (typeof value.offset === "number" && Number.isFinite(value.offset)) {
    out.offset = Math.min(100, Math.max(0, value.offset));
  }
  if (value.flip === true) out.flip = true;
  return out;
};

/** The component the type runs along: the first that has a segment. */
export const typeSubpath = (path: VectorPath): { sub: number; subpath: Subpath } | null => {
  const sub = path.subpaths.findIndex((sp) => segmentCount(sp) > 0);
  return sub < 0 ? null : { sub, subpath: path.subpaths[sub] };
};

/** How far along a component a point on it lies, 0–100 percent of its length. */
export const offsetAlong = (sp: Subpath, seg: number, t: number): number => {
  const n = segmentCount(sp);
  let before = 0;
  let total = 0;
  for (let i = 0; i < n; i += 1) {
    const c = segment(sp, i);
    const len = cubicLength(c);
    total += len;
    if (i < seg) before += len;
    else if (i === seg) before += len * Math.min(1, Math.max(0, t));
  }
  return total > 0 ? Math.round((before / total) * 1000) / 10 : 0;
};

/** A component's length, in whatever units its points are in. */
export const subpathLength = (sp: Subpath): number => {
  let total = 0;
  for (let i = 0; i < segmentCount(sp); i += 1) total += cubicLength(segment(sp, i));
  return total;
};

/** Where `percent` of the way along a component falls: the segment, and the parameter on it. */
const locate = (sp: Subpath, percent: number): { seg: number; t: number } => {
  const n = segmentCount(sp);
  const lens = Array.from({ length: n }, (_, i) => cubicLength(segment(sp, i)));
  const total = lens.reduce((a, b) => a + b, 0);
  let left = (Math.min(100, Math.max(0, percent)) / 100) * total;
  for (let i = 0; i < n; i += 1) {
    if (left <= lens[i] || i === n - 1) {
      if (lens[i] <= 0) return { seg: i, t: 0 };
      // The parameter is not the distance: halve towards the one whose first part is as long as wanted.
      const c = segment(sp, i);
      let lo = 0;
      let hi = 1;
      for (let k = 0; k < 24; k += 1) {
        const mid = (lo + hi) / 2;
        if (cubicLength(splitCubic(c, mid)[0]) < left) lo = mid;
        else hi = mid;
      }
      return { seg: i, t: (lo + hi) / 2 };
    }
    left -= lens[i];
  }
  return { seg: 0, t: 0 };
};

/**
 * A closed component started again `percent` of the way round it: the same
 * shape, with its seam — where it begins and ends — somewhere else. Type
 * cannot run over a path's seam, so the seam is put where the type is not.
 */
export const reseam = (sp: Subpath, percent: number): Subpath => {
  const at = ((percent % 100) + 100) % 100;
  if (!sp.closed || sp.points.length < 2 || at < 1e-6 || at > 100 - 1e-6) return sp;
  // Only the shape matters here: the Curvature Pen's points are taken as they stand, not fitted again.
  const plain: Subpath = { ...sp, points: sp.points.map(({ auto: _a, ...p }) => (void _a, p)) };
  const { seg, t } = locate(plain, at);
  const n = plain.points.length;
  let points = plain.points;
  let first: number;
  if (t < 1e-4) first = seg;
  else if (t > 1 - 1e-4) first = (seg + 1) % n;
  else {
    const split = insertPoint({ subpaths: [plain] }, 0, seg, t);
    points = split.path.subpaths[0].points;
    first = split.index;
  }
  return first === 0 ? { ...plain, points } : { ...plain, points: [...points.slice(first), ...points.slice(0, first)] };
};

/**
 * A closed component running clockwise as it is seen (y down), so that type
 * set along it stands on its outside, reading the right way up at the top —
 * as type set round a circle is expected to. Open paths are left as drawn.
 */
export const outward = (sp: Subpath): Subpath => {
  if (!sp.closed || sp.points.length < 2) return sp;
  const poly = flattenSubpath(sp, 0.05);
  let area = 0;
  for (let i = 0; i < poly.length; i += 1) {
    const a = poly[i];
    const b = poly[(i + 1) % poly.length];
    area += a.x * b.y - b.x * a.y;
  }
  return area < 0 ? reverseSubpath({ subpaths: [sp] }, 0).subpaths[0] : sp;
};

const ANCHOR_OFFSET = { left: 0, center: 50, right: 100, justify: 0 } as const;
const ANCHOR = { left: "start", center: "middle", right: "end", justify: "start" } as const;

/** Type on a path is one line: its capitalisation applied, line breaks read as spaces. */
export const pathTextContent = (text: string, t: Typography): string => {
  const line = text.replace(/\s*\n\s*/g, " ");
  switch (t.textTransform) {
    case "uppercase":
      return line.toUpperCase();
    case "lowercase":
      return line.toLowerCase();
    case "capitalize":
      return line.replace(/(^|[\s\-(["'[])(\p{L})/gu, (_, lead: string, letter: string) => lead + letter.toUpperCase());
    default:
      return line;
  }
};

export interface PathTextLayout {
  /** The path, in mm from the layer box's top-left corner. */
  d: string;
  text: string;
  anchor: "start" | "middle" | "end";
  /** Percent of the path's length. */
  startOffset: number;
  /** mm, across the path: negative lifts the type off it. */
  dy: number;
  /** In mm, for an SVG whose user unit is the millimetre. */
  style: CSSProperties;
}

/** Everything the SVG that draws type on a path needs, or null when the path cannot carry type. */
export const pathTextLayout = (el: TextElement & { textPath: TextPath }): PathTextLayout | null => {
  const found = typeSubpath(el.textPath.path);
  if (!found) return null;
  const t = el.typography;
  const w = Math.max(el.width, 1e-6);
  const h = Math.max(el.height, 1e-6);
  // In mm, where lengths along the path are what they are on the label.
  const drawn = mapSubpath(found.subpath, (p) => ({ x: p.x * w, y: p.y * h }));
  // Flipping reverses the path: the type runs back along it, on its other side.
  const flip = !!el.textPath.flip;
  let sp = flip ? reverseSubpath({ subpaths: [drawn] }, 0).subpaths[0] : drawn;
  // A chosen anchor stays at the same spot on the path whichever way the type runs.
  const chosen = el.textPath.offset;
  let startOffset: number = chosen === undefined ? ANCHOR_OFFSET[t.align] : flip ? 100 - chosen : chosen;
  const anchor = ANCHOR[t.align];
  if (sp.closed && flip && chosen !== undefined) {
    // A closed path turned round begins at what was its last anchor, not its
    // first: the anchor's place is counted back from there.
    const total = subpathLength(drawn);
    const last = cubicLength(segment(drawn, segmentCount(drawn) - 1));
    const back = total > 0 ? (1 - last / total) * 100 - chosen : 0;
    startOffset = ((back % 100) + 100) % 100;
  }
  if (sp.closed) {
    // Round a closed path the type runs on past where the path began: the
    // seam goes to the far side of the anchor, where the type gets to last.
    sp = reseam(sp, anchor === "middle" ? startOffset + 50 : startOffset);
    startOffset = anchor === "middle" ? 50 : anchor === "end" ? 100 : 0;
  }
  return {
    d: subpathD(sp),
    text: pathTextContent(el.text, t),
    anchor,
    startOffset,
    dy: -(t.baselineShift ?? 0) * MM_PER_PT,
    style: {
      fontFamily: t.fontFamily,
      fontSize: `${t.fontSize * MM_PER_PT}px`,
      fontWeight: t.fontWeight,
      fontStyle: t.italic ? "italic" : "normal",
      textDecoration: decoration(t),
      letterSpacing: `${t.letterSpacing * MM_PER_PT}px`,
      fill: t.color,
      whiteSpace: "pre",
      ...(t.smallCaps ? SMALL_CAPS : {}),
    },
  };
};

/**
 * How much path the type has, and how much it needs, in mm. Null where type
 * cannot be measured (no DOM, or one without layout).
 */
export const pathTextFit = (el: TextElement & { textPath: TextPath }): { room: number; needs: number } | null => {
  const found = typeSubpath(el.textPath.path);
  if (!found) return null;
  const w = Math.max(el.width, 1e-6);
  const h = Math.max(el.height, 1e-6);
  const sp = mapSubpath(found.subpath, (p) => ({ x: p.x * w, y: p.y * h }));
  const length = subpathLength(sp);
  const t = el.typography;
  const size = measurePointText(pathTextContent(el.text, t), { ...t, textTransform: "none" });
  if (!size) return null;
  let room = length;
  if (!sp.closed) {
    const flip = !!el.textPath.flip;
    const chosen = el.textPath.offset;
    const at = (chosen === undefined ? ANCHOR_OFFSET[t.align] : flip ? 100 - chosen : chosen) / 100;
    const anchor = ANCHOR[t.align];
    room = length * (anchor === "middle" ? 2 * Math.min(at, 1 - at) : anchor === "end" ? at : 1 - at);
  }
  return { room, needs: size.width };
};

/**
 * Resizing a path-type layer's box (handles, Free Transform, the size
 * fields) stretches its path with it; the type scales along, as Photoshop
 * scales it. Editing the path itself also moves the box, but leaves the type
 * the size it was.
 */
const scalePathText = (was: LabelElement | undefined, el: TextElement & { textPath: TextPath }): LabelElement => {
  if (!was || was === el || was.type !== "text" || !was.textPath) return el;
  if (was.textPath !== el.textPath || was.typography !== el.typography || was.text !== el.text) return el;
  const rw = was.width > 0 ? el.width / was.width : 1;
  const rh = was.height > 0 ? el.height / was.height : 1;
  if (Math.abs(rw - 1) <= 1e-6 && Math.abs(rh - 1) <= 1e-6) return el;
  // A near-flat path has a sliver of a box one way; the long side is the honest measure.
  const ratio = was.width >= was.height ? rw : rh;
  if (!(ratio > 0) || Math.abs(ratio - 1) <= 1e-6) return el;
  const fontSize = Math.min(MAX_FONT_PT, Math.max(MIN_FONT_PT, Math.round(el.typography.fontSize * ratio * 100) / 100));
  return fontSize === el.typography.fontSize ? el : { ...el, typography: { ...el.typography, fontSize } };
};
