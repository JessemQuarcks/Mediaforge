/**
 * An SVG file brought in as layers that can be edited: rectangles and
 * ellipses as shape layers, every other outline as a pen-path shape whose
 * anchors the path tools move, type as type, pictures as image layers, and
 * the file's named groups as layer groups.
 *
 * Geometry is read in the file's own units and placed in millimetres (a
 * file with a physical size comes in at that size; one in pixels at 96 to
 * the inch). Transforms are worked into the layers: a rectangle, ellipse,
 * line of type or picture that is only moved, scaled and turned keeps its
 * kind and takes the rotation; anything skewed becomes a path.
 *
 * What an editable layer can't hold is said in the report rather than
 * guessed at: clipping and masks are dropped, filters ignored, a gradient
 * becomes the colour at its middle.
 */
import type { AdjustmentElement, BlendMode, Border, DesignPath, GradientStop, ImageElement, LabelElement, LayerGroup, PathOp, ShapeElement, Subpath, TextElement, Typography, VectorPath } from "../../types";
import { DEFAULT_TYPOGRAPHY, NO_BORDER } from "../defaults";
import { flattenSubpath, insidePolygon, mapPath, parsePathD, pathBounds } from "../paths/bezier";
import { MAX_POINTS, MAX_SUBPATHS } from "../paths/normalize";
import { asImageSrc } from "../sanitize";
import { MM_PER_PT } from "../textLayout";
import { newId } from "../units";
import { normalizeDieline } from "../dieline/model";
import type { Mat } from "./scene";
import { IDENTITY, applyMat, multiply, parseColor } from "./scene";
import { tr } from "../../i18n";

export interface SvgImport {
  /** The file's own size, mm. */
  width: number;
  height: number;
  elements: LabelElement[];
  groups: LayerGroup[];
  /** A label written by this editor says what its paper and its border were. */
  background?: string;
  border?: Border;
  /** The dielines this editor wrote into the file (see `svg.ts`): paths to cut along, not layers. In the file's mm. */
  dielines?: DesignPath[];
  report: SvgImportReport;
}

export interface SvgImportReport {
  shapes: number;
  texts: number;
  images: number;
  /** What the file had that layers can't hold, by SVG name ("clipPath", "filter", "gradient", …), each once. */
  skipped: string[];
  /** Layers left out because the design was full. */
  overflow: number;
}

export interface SvgImportOptions {
  makeId?: () => string;
  /** The most layers to bring in. */
  maxElements?: number;
  /** The size point text takes, mm. Unset: estimated from its type size. */
  measureText?: (text: string, typography: Typography) => { width: number; height: number } | null;
  /**
   * Where the first line of point text sits in a box of this size: its left edge, width and baseline, mm. Unset
   * (or null): placed from the type size and an ordinary font's proportions.
   */
  firstLine?: (text: string, typography: Typography, width: number, height: number) => { x: number; width: number; baseline: number } | null;
  /** What to call a layer the file gave no name: by kind. */
  nameFor?: (kind: "rectangle" | "ellipse" | "path" | "line" | "text" | "image", index: number) => string;
}

const MM_PER_PX = 25.4 / 96;
const UNITS: Record<string, number> = { px: 1, "": 1, mm: 96 / 25.4, cm: 960 / 25.4, in: 96, pt: 96 / 72, pc: 16, q: 96 / 101.6 };

/** A length as user units (CSS px). Null for what isn't one (a percentage, nonsense). */
const length = (value: string | null | undefined): number | null => {
  const m = /^\s*([-+]?(?:\d+\.?\d*|\.\d+)(?:e[-+]?\d+)?)\s*([a-z]*)\s*$/i.exec(value ?? "");
  if (!m) return null;
  const k = UNITS[m[2].toLowerCase()];
  return k === undefined ? null : Number(m[1]) * k;
};

const num = (el: Element, name: string, fallback = 0): number => length(el.getAttribute(name)) ?? fallback;

/* -------------------------------------------------------------------------
 * Transforms
 * ---------------------------------------------------------------------- */

/** An SVG `transform` attribute as one matrix. */
export const parseTransform = (value: string | null | undefined): Mat => {
  let m: Mat = IDENTITY;
  for (const [, name, args] of (value ?? "").matchAll(/([a-zA-Z]+)\s*\(([^)]*)\)/g)) {
    const v = (args.match(/[-+]?(?:\d+\.?\d*|\.\d+)(?:e[-+]?\d+)?/gi) ?? []).map(Number);
    const rad = ((v[0] ?? 0) * Math.PI) / 180;
    let t: Mat | null = null;
    switch (name) {
      case "matrix":
        if (v.length === 6) t = v as Mat;
        break;
      case "translate":
        t = [1, 0, 0, 1, v[0] ?? 0, v[1] ?? 0];
        break;
      case "scale":
        t = [v[0] ?? 1, 0, 0, v[1] ?? v[0] ?? 1, 0, 0];
        break;
      case "rotate": {
        const r: Mat = [Math.cos(rad), Math.sin(rad), -Math.sin(rad), Math.cos(rad), 0, 0];
        t = v.length >= 3 ? multiply(multiply([1, 0, 0, 1, v[1], v[2]], r), [1, 0, 0, 1, -v[1], -v[2]]) : r;
        break;
      }
      case "skewX":
        t = [1, 0, Math.tan(rad), 1, 0, 0];
        break;
      case "skewY":
        t = [1, Math.tan(rad), 0, 1, 0, 0];
        break;
    }
    if (t && t.every(Number.isFinite)) m = multiply(m, t);
  }
  return m;
};

const scaleOf = (m: Mat) => Math.sqrt(Math.abs(m[0] * m[3] - m[1] * m[2]));

/** Moved, scaled and turned only: the axes stay at right angles, so a box stays a box. */
const keepsBoxes = (m: Mat) => {
  const lx = Math.hypot(m[0], m[1]);
  const ly = Math.hypot(m[2], m[3]);
  return lx > 1e-9 && ly > 1e-9 && Math.abs(m[0] * m[2] + m[1] * m[3]) < 1e-6 * lx * ly;
};

/* -------------------------------------------------------------------------
 * Style
 * ---------------------------------------------------------------------- */

type Style = Record<string, string>;

/** The properties that pass from an element to what is inside it. */
const INHERITED = new Set([
  "fill", "fill-opacity", "fill-rule", "stroke", "stroke-width", "stroke-opacity", "stroke-dasharray", "stroke-linecap", "color", "visibility",
  "font-family", "font-size", "font-weight", "font-style", "text-anchor", "letter-spacing", "text-decoration", "font-variant",
]);
const OWN = new Set(["opacity", "display", "clip-path", "mask", "filter", "mix-blend-mode"]);

interface Rule {
  tag?: string;
  cls?: string;
  id?: string;
  /** Tags lowest, then classes, then ids. */
  weight: number;
  decls: Style;
}

const declarations = (text: string): Style => {
  const out: Style = {};
  for (const part of text.split(";")) {
    const at = part.indexOf(":");
    if (at <= 0) continue;
    const name = part.slice(0, at).trim().toLowerCase();
    const value = part.slice(at + 1).replace(/!important/i, "").trim();
    if (value && (INHERITED.has(name) || OWN.has(name))) out[name] = value;
  }
  return out;
};

/** The file's style sheets, as far as drawing programs write them: tag, class and id selectors. */
const rulesOf = (root: Element): Rule[] => {
  const rules: Rule[] = [];
  for (const sheet of Array.from(root.querySelectorAll("style"))) {
    const css = (sheet.textContent ?? "").replace(/\/\*[\s\S]*?\*\//g, "");
    for (const [, selectors, body] of css.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
      const decls = declarations(body);
      if (Object.keys(decls).length === 0) continue;
      for (const selector of selectors.split(",")) {
        const m = /^\s*([a-zA-Z][\w-]*)?(?:\.([\w-]+))?(?:#([\w-]+))?\s*$/.exec(selector);
        if (!m || (!m[1] && !m[2] && !m[3])) continue;
        rules.push({ tag: m[1]?.toLowerCase(), cls: m[2], id: m[3], weight: m[3] ? 2 : m[2] ? 1 : 0, decls });
      }
    }
  }
  // Stable: rules of one weight apply in the order written.
  return rules.map((r, i) => ({ r, i })).sort((a, b) => a.r.weight - b.r.weight || a.i - b.i).map((x) => x.r);
};

const tagOf = (el: Element) => (el.localName || el.nodeName).toLowerCase();

/** An element's child elements, in order. (Walked, not copied from the live collection: linear in every DOM.) */
const kids = (el: Element): Element[] => {
  const out: Element[] = [];
  for (let c = el.firstElementChild; c; c = c.nextElementSibling) out.push(c);
  return out;
};
/** A node's child nodes, text included, in order. */
const nodesOf = (node: Node): ChildNode[] => {
  const out: ChildNode[] = [];
  for (let c = node.firstChild; c; c = c.nextSibling) out.push(c);
  return out;
};

const ownStyle = (el: Element, rules: Rule[]): Style => {
  const out: Style = {};
  for (const attr of Array.from(el.attributes)) {
    const name = attr.name.toLowerCase();
    if (INHERITED.has(name) || OWN.has(name)) out[name] = attr.value.trim();
  }
  const classes = (el.getAttribute("class") ?? "").split(/\s+/).filter(Boolean);
  const id = el.getAttribute("id");
  const tag = tagOf(el);
  for (const rule of rules) {
    if (rule.tag && rule.tag !== tag) continue;
    if (rule.cls && !classes.includes(rule.cls)) continue;
    if (rule.id && rule.id !== id) continue;
    Object.assign(out, rule.decls);
  }
  return Object.assign(out, declarations(el.getAttribute("style") ?? ""));
};

const inherit = (parent: Style, own: Style): Style => {
  const out: Style = {};
  for (const [k, v] of Object.entries(parent)) if (INHERITED.has(k)) out[k] = v;
  for (const [k, v] of Object.entries(own)) if (v !== "inherit") out[k] = v;
  return out;
};

const share = (value: string | undefined): number => {
  if (value === undefined) return 1;
  const v = value.trim().endsWith("%") ? parseFloat(value) / 100 : parseFloat(value);
  return Number.isFinite(v) ? Math.min(1, Math.max(0, v)) : 1;
};

const hex2 = (v: number) => Math.round(Math.min(1, Math.max(0, v)) * 255).toString(16).padStart(2, "0");

// i18n-ignore: CSS colour keywords.
const KEYWORDS: Record<string, string> = {
  silver: "#c0c0c0", maroon: "#800000", purple: "#800080", fuchsia: "#ff00ff", magenta: "#ff00ff", lime: "#00ff00", olive: "#808000", yellow: "#ffff00", navy: "#000080", teal: "#008080",
  aqua: "#00ffff", cyan: "#00ffff", orange: "#ffa500", pink: "#ffc0cb", brown: "#a52a2a", gold: "#ffd700", darkgray: "#a9a9a9", darkgrey: "#a9a9a9", lightgray: "#d3d3d3", lightgrey: "#d3d3d3",
};

/** A paint as the colour a layer keeps ("#rrggbb", or the CSS as written when it is something else) and its alpha. */
const colourOf = (value: string): { color: string; alpha: number } => {
  const parsed = parseColor(KEYWORDS[value.trim().toLowerCase()] ?? value);
  if (!parsed) return { color: value.trim().slice(0, 100), alpha: 1 };
  return { color: `#${hex2(parsed.r)}${hex2(parsed.g)}${hex2(parsed.b)}`, alpha: parsed.a };
};

/* -------------------------------------------------------------------------
 * Paths
 * ---------------------------------------------------------------------- */

const signedArea = (poly: { x: number; y: number }[]) => {
  let a = 0;
  for (let i = 0; i < poly.length; i += 1) {
    const p = poly[i];
    const q = poly[(i + 1) % poly.length];
    a += p.x * q.y - q.x * p.y;
  }
  return a / 2;
};

/**
 * A path's components given the operations that draw the area its fill rule
 * says: the holes of a compound path subtract, islands inside them add back.
 * Outer components come first, so each hole follows what it is cut from.
 */
export const withFillRule = (path: VectorPath, rule: "nonzero" | "evenodd"): VectorPath => {
  const subs = path.subpaths.filter((sp) => sp.points.length >= 2);
  if (subs.length <= 1 || subs.length > 400) return { subpaths: subs };
  const polys = subs.map((sp) => flattenSubpath({ ...sp, closed: true }, 0.1));
  const sign = polys.map((p) => Math.sign(signedArea(p)));
  const info = subs.map((sp, i) => {
    const probe = polys[i][0];
    let depth = 0;
    let winding = 0;
    polys.forEach((other, j) => {
      if (j === i || other.length < 3 || !insidePolygon(probe, other)) return;
      depth += 1;
      winding += sign[j];
    });
    const hole = rule === "evenodd" ? depth % 2 === 1 : depth > 0 && winding + sign[i] === 0;
    return { sp, depth, op: (hole ? "subtract" : "combine") as PathOp };
  });
  return { subpaths: info.sort((a, b) => a.depth - b.depth).map(({ sp, op }) => ({ ...sp, op })) };
};

/** A path cut into pieces a layer can hold: each outer component with the holes that follow it. */
const pieces = (path: VectorPath): VectorPath[] => {
  const total = path.subpaths.reduce((n, sp) => n + sp.points.length, 0);
  if (path.subpaths.length <= MAX_SUBPATHS && total <= MAX_POINTS) return [path];
  const out: VectorPath[] = [];
  let current: Subpath[] = [];
  let points = 0;
  const flush = () => {
    if (current.length) out.push({ subpaths: current });
    current = [];
    points = 0;
  };
  for (const sp of path.subpaths) {
    if (sp.points.length > MAX_POINTS) continue;
    if (current.length >= MAX_SUBPATHS || points + sp.points.length > MAX_POINTS) flush();
    // A piece never starts with a hole: it would have nothing to cut.
    current.push(current.length === 0 && sp.op === "subtract" ? { ...sp, op: "combine" } : sp);
    points += sp.points.length;
  }
  flush();
  return out;
};

const round = (v: number, places = 3) => {
  const k = 10 ** places;
  return Math.round(v * k) / k;
};

/** The smallest box a layer is given, mm: a hairline still has something to pick up. */
const MIN_BOX = 0.5;

/* -------------------------------------------------------------------------
 * Reading
 * ---------------------------------------------------------------------- */

const BLENDS: BlendMode[] = ["darken", "multiply", "color-burn", "lighten", "screen", "color-dodge", "plus-lighter", "overlay", "soft-light", "hard-light", "difference", "exclusion", "hue", "saturation", "color", "luminosity"];

interface Walk {
  ctm: Mat;
  style: Style;
  opacity: number;
  /** How the layer blends with what is beneath (its own, or the group's it is in). */
  blend?: BlendMode;
  groupId?: string;
  depth: number;
}

const SKIP = new Set(["defs", "symbol", "clippath", "mask", "pattern", "marker", "lineargradient", "radialgradient", "style", "title", "desc", "metadata", "script", "filter", "namedview"]);

/** A name from the file's id, as drawing programs write them: Illustrator spells odd characters `_x20_`. */
const readable = (id: string) =>
  id
    .replace(/_x([0-9A-Fa-f]{2,4})_/g, (_, code: string) => String.fromCharCode(parseInt(code, 16)))
    .replace(/_/g, " ")
    .replace(/\s+/g, " ")
    .trim();

const nameOf = (el: Element): string => {
  const title = kids(el).find((c) => tagOf(c) === "title")?.textContent?.trim();
  const given = el.getAttribute("data-name") ?? el.getAttribute("inkscape:label") ?? title;
  if (given?.trim()) return given.trim().slice(0, 120);
  const id = el.getAttribute("id");
  // Generated ids ("path1234", "svg_7") name nothing.
  return id && !/^(path|rect|circle|ellipse|line|polyline|polygon|text|tspan|image|use|g|svg|layer)?[_-]?\d*$/i.test(id) ? readable(id).slice(0, 120) : "";
};

const DEFAULT_NAMES = {
  get rectangle() { return tr("shapes.rectangle"); },
  get ellipse() { return tr("shapes.ellipse"); },
  get path() { return tr("common.path"); },
  get line() { return tr("shapes.line"); },
  get text() { return tr("common.text"); },
  get image() { return tr("common.image"); },
};

/**
 * Read an SVG document into layers. Null when the text is not an SVG file.
 */
export const importSvg = (source: string, opts: SvgImportOptions = {}): SvgImport | null => {
  if (typeof DOMParser === "undefined") return null;
  let doc: Document;
  try {
    doc = new DOMParser().parseFromString(source, "image/svg+xml");
  } catch {
    return null;
  }
  const root = doc.documentElement;
  if (!root || tagOf(root) !== "svg" || doc.getElementsByTagName("parsererror").length > 0) return null;

  const makeId = opts.makeId ?? newId;
  const max = opts.maxElements ?? 200;
  const rules = rulesOf(root);
  const report: SvgImportReport = { shapes: 0, texts: 0, images: 0, skipped: [], overflow: 0 };
  const skip = (what: string) => {
    if (!report.skipped.includes(what)) report.skipped.push(what);
  };
  const elements: LabelElement[] = [];
  const groups: LayerGroup[] = [];
  const counts: Record<string, number> = {};
  const fallbackName = (kind: keyof typeof DEFAULT_NAMES) => {
    counts[kind] = (counts[kind] ?? 0) + 1;
    return opts.nameFor?.(kind, counts[kind]) ?? `${DEFAULT_NAMES[kind]} ${counts[kind]}`;
  };
  const push = (el: LabelElement): boolean => {
    if (elements.length >= max) {
      report.overflow += 1;
      return false;
    }
    elements.push(el);
    return true;
  };

  /* ---------- the page ---------- */

  const box = (root.getAttribute("viewBox") ?? "").split(/[\s,]+/).map(Number);
  const viewBox = box.length === 4 && box.every(Number.isFinite) && box[2] > 0 && box[3] > 0 ? box : null;
  const widthPx = length(root.getAttribute("width")) ?? viewBox?.[2] ?? 300;
  const heightPx = length(root.getAttribute("height")) ?? viewBox?.[3] ?? 150;
  const width = Math.max(0.1, widthPx * MM_PER_PX);
  const height = Math.max(0.1, heightPx * MM_PER_PX);
  let page: Mat = [MM_PER_PX, 0, 0, MM_PER_PX, 0, 0];
  if (viewBox) {
    // The drawing is fitted into the page whole, centred, as a browser does.
    const k = Math.min(width / viewBox[2], height / viewBox[3]);
    page = [k, 0, 0, k, (width - viewBox[2] * k) / 2 - viewBox[0] * k, (height - viewBox[3] * k) / 2 - viewBox[1] * k];
  }

  /* ---------- paints ---------- */

  const byId = new Map<string, Element>();
  for (const el of Array.from(root.querySelectorAll("*"))) {
    const id = el.getAttribute("id");
    if (id && !byId.has(id)) byId.set(id, el);
  }
  const href = (el: Element) => el.getAttribute("href") ?? el.getAttribute("xlink:href") ?? el.getAttributeNS("http://www.w3.org/1999/xlink", "href") ?? "";

  /** A gradient's colour at its middle: the one flat colour nearest the look of it. */
  const gradientColour = (el: Element, seen = 0): string | null => {
    const stops = kids(el).filter((c) => tagOf(c) === "stop");
    if (stops.length === 0) {
      const next = byId.get(href(el).replace(/^#/, ""));
      return next && seen < 5 ? gradientColour(next, seen + 1) : null;
    }
    const mid = stops[Math.floor((stops.length - 1) / 2)];
    return /stop-color\s*:\s*([^;]+)/i.exec(mid.getAttribute("style") ?? "")?.[1]?.trim() ?? mid.getAttribute("stop-color") ?? "#000000";
  };

  const paint = (value: string | undefined, fallback: string, style: Style): { color: string; alpha: number } | null => {
    const v = (value ?? fallback).trim();
    if (!v || v === "none" || v === "transparent") return null;
    if (/^currentcolor$/i.test(v)) return colourOf(style.color ?? "#000000");
    const ref = /^url\(\s*["']?#([^"')]+)["']?\s*\)\s*(.*)$/i.exec(v);
    if (ref) {
      const target = byId.get(ref[1]);
      const kind = target ? tagOf(target) : "";
      if (target && (kind === "lineargradient" || kind === "radialgradient")) {
        skip("gradient");
        return colourOf(gradientColour(target) ?? "#000000");
      }
      skip(kind || "paint");
      return ref[2] && ref[2] !== "none" ? colourOf(ref[2]) : null;
    }
    return colourOf(v);
  };

  interface Look {
    fill: string;
    border: Border;
    opacity: number;
    strokeWidth: number;
  }

  /** How a shape is painted: its fill, its stroke as a border (in mm under `ctm`) and what is left as the layer's opacity. */
  const look = (w: Walk): Look | null => {
    const fill = paint(w.style.fill, "#000000", w.style);
    const stroke = paint(w.style.stroke, "none", w.style);
    const strokeWidth = stroke ? Math.max(0, (length(w.style["stroke-width"]) ?? 1) * scaleOf(w.ctm)) : 0;
    const stroked = !!stroke && strokeWidth > 0;
    if (!fill && !stroked) return null;
    const fillAlpha = fill ? fill.alpha * share(w.style["fill-opacity"]) : 1;
    // With no stroke the fill's own transparency is simply the layer's; with one, it stays in the colour.
    const layerAlpha = w.opacity * (stroked ? 1 : fillAlpha);
    let fillColour = fill ? fill.color : "none";
    if (fill && stroked && fillAlpha < 1) {
      const c = parseColor(fill.color);
      if (c) fillColour = `rgba(${Math.round(c.r * 255)}, ${Math.round(c.g * 255)}, ${Math.round(c.b * 255)}, ${round(fillAlpha, 3)})`;
    }
    const dash = (w.style["stroke-dasharray"] ?? "none").trim();
    const dashes = dash === "none" ? [] : dash.split(/[\s,]+/).map(parseFloat).filter(Number.isFinite);
    const dotted = dashes.length > 0 && w.style["stroke-linecap"] === "round" && dashes[0] <= 0.01;
    return {
      fill: fillColour,
      border: stroked ? { style: dotted ? "dotted" : dashes.some((d) => d > 0) ? "dashed" : "solid", width: round(strokeWidth, 3), color: stroke.color, radius: 0 } : { ...NO_BORDER },
      opacity: layerAlpha,
      strokeWidth: stroked ? strokeWidth : 0,
    };
  };

  const base = (name: string, w: Walk, opacity: number) => ({
    id: makeId(),
    name,
    visible: true,
    ...(w.groupId ? { groupId: w.groupId } : {}),
    ...(opacity < 0.999 ? { opacity: round(opacity * 100, 1) } : {}),
    ...(w.blend ? { layerStyle: { blendMode: w.blend } } : {}),
  });

  const degrees = (m: Mat) => {
    const d = (Math.atan2(m[1], m[0]) * 180) / Math.PI;
    return round(Math.abs(d) < 1e-6 ? 0 : d, 2);
  };

  /* ---------- gradients ---------- */

  const fraction = (value: string | null, fallback: number) => {
    if (value === null) return fallback;
    const v = value.trim();
    return v.endsWith("%") ? parseFloat(v) / 100 : (length(v) ?? fallback);
  };

  /** A gradient's stops, following `href` to the gradient that has them. */
  const stopsOf = (el: Element, seen = 0): GradientStop[] => {
    const stops = kids(el).filter((c) => tagOf(c) === "stop");
    if (stops.length === 0) {
      const next = byId.get(href(el).replace(/^#/, ""));
      return next && seen < 5 ? stopsOf(next, seen + 1) : [];
    }
    return stops.map((stop) => {
      const inline = stop.getAttribute("style") ?? "";
      const c = colourOf(/stop-color\s*:\s*([^;]+)/i.exec(inline)?.[1]?.trim() ?? stop.getAttribute("stop-color") ?? "#000000");
      const alpha = c.alpha * share(/stop-opacity\s*:\s*([^;]+)/i.exec(inline)?.[1] ?? stop.getAttribute("stop-opacity") ?? undefined);
      return { offset: Math.min(1, Math.max(0, fraction(stop.getAttribute("offset"), 0))), color: c.color, ...(alpha < 0.999 ? { opacity: round(alpha * 100, 1) } : {}) };
    });
  };

  /**
   * A plain rectangle filled with a gradient, as a gradient fill layer: the
   * gradient stays a gradient, its stops and its line there to edit. False
   * when the rectangle is anything else (it is then a shape).
   */
  const gradientFill = (el: Element, x: number, y: number, w: number, h: number, walk: Walk): boolean => {
    const ref = /^url\(\s*["']?#([^"')]+)["']?\s*\)/i.exec((walk.style.fill ?? "").trim());
    const target = ref ? byId.get(ref[1]) : undefined;
    const kind = target ? tagOf(target) : "";
    if (!target || (kind !== "lineargradient" && kind !== "radialgradient") || !(w > 0 && h > 0)) return false;
    // A stroked rectangle is a shape; a gradient that repeats or reflects has no fill layer to be.
    const spread = target.getAttribute("spreadMethod") ?? "pad";
    if (paint(walk.style.stroke, "none", walk.style) || spread !== "pad") return false;
    const stops = stopsOf(target);
    if (stops.length < 2 || !stops.every((s) => /^#[0-9a-f]{6}$/i.test(s.color))) return false;
    const own = (name: string): string | null => {
      for (let g: Element | undefined = target, k = 0; g && k < 5; g = byId.get(href(g).replace(/^#/, "")), k += 1) if (g.hasAttribute(name)) return g.getAttribute(name);
      return null;
    };
    const user = own("gradientUnits") === "userSpaceOnUse";
    const turn = parseTransform(own("gradientTransform"));
    // The gradient's two points, as fractions of the rectangle.
    const at = (px: number, py: number) => {
      const p = applyMat(turn, { x: px, y: py });
      return user ? { x: (p.x - x) / w, y: (p.y - y) / h } : p;
    };
    let a: { x: number; y: number };
    let b: { x: number; y: number };
    if (kind === "lineargradient") {
      a = at(fraction(own("x1"), 0), fraction(own("y1"), 0));
      b = at(fraction(own("x2"), user ? x + w : 1), fraction(own("y2"), 0));
    } else {
      const cx = fraction(own("cx"), user ? x + w / 2 : 0.5);
      const cy = fraction(own("cy"), user ? y + h / 2 : 0.5);
      a = at(cx, cy);
      b = at(cx + fraction(own("r"), user ? w / 2 : 0.5), cy);
    }
    const sx = Math.hypot(walk.ctm[0], walk.ctm[1]);
    const sy = Math.hypot(walk.ctm[2], walk.ctm[3]);
    const centre = applyMat(walk.ctm, { x: x + w / 2, y: y + h / 2 });
    const layer: AdjustmentElement = {
      ...base(nameOf(el) || fallbackName("rectangle"), walk, walk.opacity * share(walk.style["fill-opacity"])),
      type: "adjustment",
      x: round(centre.x - (w * sx) / 2),
      y: round(centre.y - (h * sy) / 2),
      width: round(w * sx),
      height: round(h * sy),
      rotation: degrees(walk.ctm),
      adjustment: {
        kind: "gradientFill",
        gradient: { stops },
        style: kind === "lineargradient" ? "linear" : "radial",
        angle: 0,
        scale: 100,
        reverse: false,
        line: { x1: round(a.x, 4), y1: round(a.y, 4), x2: round(b.x, 4), y2: round(b.y, 4) },
      },
    };
    if (push(layer)) report.shapes += 1;
    return true;
  };

  /* ---------- shapes ---------- */

  /** A rectangle or ellipse that is still one after its transform: a shape layer of its kind, turned as the file turns it. */
  const boxShape = (el: Element, kind: "rectangle" | "ellipse", x: number, y: number, w: number, h: number, radius: number, walk: Walk): boolean => {
    const paintOf = look(walk);
    if (!paintOf || !(w > 0 && h > 0)) return true;
    const sx = Math.hypot(walk.ctm[0], walk.ctm[1]);
    const sy = Math.hypot(walk.ctm[2], walk.ctm[3]);
    const centre = applyMat(walk.ctm, { x: x + w / 2, y: y + h / 2 });
    // The border is drawn inside a layer's box; a stroke straddles the outline. The box grows by half of it.
    const grow = paintOf.strokeWidth;
    const bw = w * sx + grow;
    const bh = h * sy + grow;
    const shape: ShapeElement = {
      ...base(nameOf(el) || fallbackName(kind), walk, paintOf.opacity),
      type: "shape",
      ...(kind === "ellipse" ? { shape: "ellipse" as const } : {}),
      x: round(centre.x - bw / 2),
      y: round(centre.y - bh / 2),
      width: round(Math.max(bw, 0.01)),
      height: round(Math.max(bh, 0.01)),
      rotation: degrees(walk.ctm),
      fill: paintOf.fill,
      border: { ...paintOf.border, radius: kind === "rectangle" && radius > 0 ? round(radius * Math.min(sx, sy) + grow / 2, 3) : 0 },
    };
    if (push(shape)) report.shapes += 1;
    return true;
  };

  /** Any outline, as a pen-path shape in its bounding box. */
  const pathShape = (el: Element, d: string, kind: "path" | "line", walk: Walk, closedFill = true) => {
    const paintOf = look(closedFill ? walk : { ...walk, style: { ...walk.style, fill: "none" } });
    if (!paintOf) return;
    const rule = walk.style["fill-rule"] === "evenodd" ? "evenodd" : "nonzero";
    const placed = mapPath(parsePathD(d), (p) => applyMat(walk.ctm, p));
    const whole = paintOf.fill === "none" ? { subpaths: placed.subpaths.filter((sp) => sp.points.length >= 2) } : withFillRule(placed, rule);
    if (whole.subpaths.length === 0) return;
    const parts = pieces(whole);
    if (parts.length === 0) return skip("path");
    const name = nameOf(el) || fallbackName(kind);
    parts.forEach((part, i) => {
      const b = pathBounds(part);
      if (!b) return;
      const bw = Math.max(b.width, MIN_BOX);
      const bh = Math.max(b.height, MIN_BOX);
      const bx = b.x - (bw - b.width) / 2;
      const by = b.y - (bh - b.height) / 2;
      const shape: ShapeElement = {
        ...base(parts.length > 1 ? `${name} ${i + 1}` : name, walk, paintOf.opacity),
        type: "shape",
        shape: "path",
        x: round(bx),
        y: round(by),
        width: round(bw),
        height: round(bh),
        rotation: 0,
        fill: paintOf.fill,
        border: paintOf.border,
        path: mapPath(part, (p) => ({ x: round((p.x - bx) / bw, 5), y: round((p.y - by) / bh, 5) })),
      };
      if (push(shape)) report.shapes += 1;
    });
  };

  const rectD = (x: number, y: number, w: number, h: number, r: number) =>
    r > 0
      ? `M${x + r} ${y} H${x + w - r} A${r} ${r} 0 0 1 ${x + w} ${y + r} V${y + h - r} A${r} ${r} 0 0 1 ${x + w - r} ${y + h} H${x + r} A${r} ${r} 0 0 1 ${x} ${y + h - r} V${y + r} A${r} ${r} 0 0 1 ${x + r} ${y} Z`
      : `M${x} ${y} H${x + w} V${y + h} H${x} Z`;
  const ellipseD = (cx: number, cy: number, rx: number, ry: number) => `M${cx - rx} ${cy} A${rx} ${ry} 0 1 0 ${cx + rx} ${cy} A${rx} ${ry} 0 1 0 ${cx - rx} ${cy} Z`;
  const pointsD = (el: Element, close: boolean) => {
    const v = (el.getAttribute("points") ?? "").match(/[-+]?(?:\d+\.?\d*|\.\d+)(?:e[-+]?\d+)?/gi) ?? [];
    const pairs: string[] = [];
    for (let i = 0; i + 1 < v.length; i += 2) pairs.push(`${v[i]} ${v[i + 1]}`);
    return pairs.length >= 2 ? `M${pairs.join(" L")}${close ? " Z" : ""}` : "";
  };

  /* ---------- type ---------- */

  const text = (el: Element, walk: Walk) => {
    const preserve = (el.getAttribute("xml:space") ?? "") === "preserve";
    const clean = (s: string) => (preserve ? s.replace(/[\n\t\r]/g, " ") : s.replace(/\s+/g, " "));
    interface Row {
      text: string;
      y: number;
    }
    const rows: Row[] = [];
    let x0: number | null = length(el.getAttribute("x")?.split(/[\s,]+/)[0]);
    let y = length(el.getAttribute("y")?.split(/[\s,]+/)[0]) ?? 0;
    let first: Style | null = null;
    let row: Row | null = null;
    const read = (node: Element, style: Style) => {
      for (const child of nodesOf(node)) {
        if (child.nodeType === 3) {
          const s = clean(child.textContent ?? "");
          if (!s) continue;
          if (!row) rows.push((row = { text: "", y }));
          row.text += s;
          if (s.trim()) first ??= style;
        } else if (child.nodeType === 1) {
          const span = child as Element;
          const kind = tagOf(span);
          if (kind !== "tspan" && kind !== "textpath" && kind !== "a") continue;
          if (kind === "textpath") skip("textPath");
          const ny = length(span.getAttribute("y")?.split(/[\s,]+/)[0]);
          const nx = length(span.getAttribute("x")?.split(/[\s,]+/)[0]);
          const dy = length(span.getAttribute("dy")?.split(/[\s,]+/)[0]) ?? 0;
          // A span that sets where it starts is a line of its own.
          if ((ny !== null && Math.abs(ny - y) > 1e-6) || (nx !== null && Math.abs(dy) > 1e-6)) row = null;
          if (ny !== null) y = ny;
          y += dy;
          if (nx !== null) x0 ??= nx;
          read(span, inherit(style, ownStyle(span, rules)));
        }
      }
    };
    read(el, walk.style);
    const lines = rows.map((r) => ({ ...r, text: preserve ? r.text : r.text.trim() })).filter((r) => r.text !== "");
    if (lines.length === 0) return;
    const style: Style = first ?? walk.style;
    const scale = scaleOf(walk.ctm);
    const sizeMm = Math.max(0.2, (length(style["font-size"]) ?? 16) * scale);
    const colour = paint(style.fill, "#000000", style) ?? { color: "#000000", alpha: 1 };
    const weight = style["font-weight"] === "bold" ? 700 : style["font-weight"] === "normal" ? 400 : Math.min(900, Math.max(100, Math.round((parseFloat(style["font-weight"] ?? "400") || 400) / 100) * 100));
    const anchor = style["text-anchor"] === "middle" ? "center" : style["text-anchor"] === "end" ? "right" : "left";
    const gap = lines.length > 1 ? Math.abs(lines[lines.length - 1].y - lines[0].y) / (lines.length - 1) : 0;
    const lineHeight = gap > 0 ? round(Math.min(5, Math.max(0.5, (gap * scale) / sizeMm)), 3) : 1.2;
    const typography: Typography = {
      ...DEFAULT_TYPOGRAPHY,
      fontFamily: (style["font-family"] ?? DEFAULT_TYPOGRAPHY.fontFamily).replace(/[<>;{}]/g, "").slice(0, 200) || DEFAULT_TYPOGRAPHY.fontFamily,
      fontSize: round(Math.min(400, Math.max(1, sizeMm / MM_PER_PT)), 2),
      fontWeight: weight,
      italic: /italic|oblique/i.test(style["font-style"] ?? ""),
      underline: /underline/i.test(style["text-decoration"] ?? ""),
      ...(/line-through/i.test(style["text-decoration"] ?? "") ? { strikethrough: true } : {}),
      ...(/small-caps/i.test(style["font-variant"] ?? "") ? { smallCaps: true } : {}),
      color: colour.color,
      align: anchor,
      verticalAlign: "top",
      letterSpacing: round(((length(style["letter-spacing"]) ?? 0) * scale) / MM_PER_PT, 3),
      lineHeight,
    };
    const content = lines.map((l) => l.text).join("\n");
    const leading = sizeMm * lineHeight;
    const measured = opts.measureText?.(content, typography) ?? null;
    const longest = Math.max(...lines.map((l) => l.text.length));
    const w = measured?.width ?? Math.max(sizeMm, longest * sizeMm * 0.55);
    const h = measured?.height ?? lines.length * leading;
    // From the first line's anchor to the box: across by the alignment, up by where a line's baseline sits in it.
    const line = opts.firstLine?.(content, typography, w, h) ?? null;
    const ox = line ? -(anchor === "left" ? line.x : anchor === "center" ? line.x + line.width / 2 : line.x + line.width) : anchor === "left" ? 0 : anchor === "center" ? -w / 2 : -w;
    const oy = line ? -line.baseline : -((leading - sizeMm * 1.117) / 2 + sizeMm * 0.905);
    const at = applyMat(walk.ctm, { x: x0 ?? 0, y: lines[0].y });
    const angle = Math.atan2(walk.ctm[1], walk.ctm[0]);
    const cx = at.x + (ox + w / 2) * Math.cos(angle) - (oy + h / 2) * Math.sin(angle);
    const cy = at.y + (ox + w / 2) * Math.sin(angle) + (oy + h / 2) * Math.cos(angle);
    const layer: TextElement = {
      ...base(nameOf(el) || content.replace(/\s+/g, " ").slice(0, 40) || fallbackName("text"), walk, walk.opacity * colour.alpha * share(style["fill-opacity"])),
      type: "text",
      x: round(cx - w / 2),
      y: round(cy - h / 2),
      width: round(w),
      height: round(h),
      rotation: degrees(walk.ctm),
      text: content,
      typography,
      textMode: "point",
    };
    if (push(layer)) report.texts += 1;
  };

  /* ---------- pictures ---------- */

  const image = (el: Element, walk: Walk) => {
    const src = asImageSrc(href(el));
    // A picture beside the file on someone's disk can't be followed from here.
    if (!src || !/^(data:|https?:)/i.test(src)) return skip("image");
    const w = num(el, "width");
    const h = num(el, "height");
    if (!(w > 0 && h > 0)) return;
    const sx = Math.hypot(walk.ctm[0], walk.ctm[1]);
    const sy = Math.hypot(walk.ctm[2], walk.ctm[3]);
    if (!keepsBoxes(walk.ctm)) skip("skew");
    const centre = applyMat(walk.ctm, { x: num(el, "x") + w / 2, y: num(el, "y") + h / 2 });
    const mirrored = walk.ctm[0] * walk.ctm[3] - walk.ctm[1] * walk.ctm[2] < 0;
    const layer: ImageElement = {
      ...base(nameOf(el) || fallbackName("image"), walk, walk.opacity),
      type: "image",
      x: round(centre.x - (w * sx) / 2),
      y: round(centre.y - (h * sy) / 2),
      width: round(w * sx),
      height: round(h * sy),
      rotation: degrees(walk.ctm),
      ...(mirrored ? { flipY: true } : {}),
      src,
      fit: (el.getAttribute("preserveAspectRatio") ?? "").trim().startsWith("none") ? "fill" : /slice/.test(el.getAttribute("preserveAspectRatio") ?? "") ? "cover" : "contain",
    };
    if (push(layer)) report.images += 1;
  };

  /* ---------- the tree ---------- */

  let background: string | undefined;
  let border: Border | undefined;
  const dielines: DesignPath[] = [];

  /** Shapes that would become layers. */
  const SHAPES = new Set(["rect", "circle", "ellipse", "line", "polyline", "polygon", "path", "text", "image"]);
  const visit = (el: Element, parent: Walk) => {
    const kind = tagOf(el);
    if (SKIP.has(kind) || parent.depth > 40) return;
    // Full: the rest are only counted, not read (reading thousands more would freeze the page for nothing).
    if (elements.length >= max) {
      if (SHAPES.has(kind)) report.overflow += 1;
      else for (const child of Array.from(el.querySelectorAll("*"))) if (SHAPES.has(tagOf(child))) report.overflow += 1;
      return;
    }
    const own = ownStyle(el, rules);
    if (own.display === "none" || (own.visibility ?? parent.style.visibility) === "hidden") return;
    for (const feature of ["clip-path", "mask", "filter"]) if (own[feature] && own[feature] !== "none") skip(feature === "clip-path" ? "clipPath" : feature);
    const walk: Walk = {
      ctm: multiply(parent.ctm, parseTransform(el.getAttribute("transform"))),
      style: inherit(parent.style, own),
      opacity: parent.opacity * share(own.opacity),
      blend: BLENDS.find((b) => b === own["mix-blend-mode"]) ?? parent.blend,
      groupId: parent.groupId,
      depth: parent.depth + 1,
    };
    switch (kind) {
      case "g":
      case "a":
      case "svg":
      case "switch": {
        // What this editor wrote as the label's own paper and border is the design's, not a layer.
        // A dieline this editor wrote is where the label is cut, never artwork: it comes back as a path.
        if (el.getAttribute("data-dieline") === "true") {
          const spot = el.getAttribute("data-spot-color") ?? nameOf(el);
          for (const child of kids(el)) {
            const d = tagOf(child) === "path" ? child.getAttribute("d") : null;
            if (!d || dielines.length >= 20) continue;
            const settings = normalizeDieline({
              name: spot,
              color: child.getAttribute("stroke"),
              width: (length(child.getAttribute("stroke-width")) ?? 0) * scaleOf(walk.ctm),
              overprint: el.getAttribute("data-overprint") !== "false",
              bleed: (length(el.getAttribute("data-bleed")) ?? 0) * scaleOf(walk.ctm),
            });
            const path = mapPath(parsePathD(d), (p) => applyMat(walk.ctm, p));
            if (settings && path.subpaths.length) dielines.push({ id: makeId(), name: settings.name, path, dieline: settings });
          }
          return;
        }
        const part = el.getAttribute("data-label-part");
        if (part === "background") {
          const rect = kids(el).find((c) => tagOf(c) === "rect");
          const fill = rect ? paint(inherit(walk.style, ownStyle(rect, rules)).fill, "#000000", walk.style) : null;
          if (fill) background = fill.color;
          return;
        }
        if (part === "border") {
          const rect = kids(el).find((c) => tagOf(c) === "rect");
          const drawn = rect ? look({ ...walk, style: inherit(walk.style, ownStyle(rect, rules)) }) : null;
          // The border sits inside the label's edge: its corner is half its width further out than the line's.
          if (rect && drawn && drawn.strokeWidth > 0) border = { ...drawn.border, radius: round((length(rect.getAttribute("rx")) ?? 0) * scaleOf(walk.ctm) + drawn.strokeWidth / 2) };
          return;
        }
        const inner: Walk = kind === "svg" && el !== root ? { ...walk, ctm: multiply(walk.ctm, [1, 0, 0, 1, num(el, "x"), num(el, "y")]) } : walk;
        const name = el === root ? "" : nameOf(el);
        const before = elements.length;
        const groupsBefore = groups.length;
        const group: LayerGroup | null = name && groups.length < 100 ? { id: makeId(), name, visible: true, collapsed: false, ...(parent.groupId ? { parentId: parent.groupId } : {}) } : null;
        if (group) groups.push(group);
        const children = kind === "switch" ? kids(el).slice(0, 1) : kids(el);
        for (const child of children) visit(child, group ? { ...inner, groupId: group.id } : inner);
        if (group) {
          const added = elements.length - before;
          const nested = groups.length - groupsBefore - 1;
          if (added <= 1 && nested === 0) {
            // A group of one layer is that layer, under the group's name.
            groups.splice(groupsBefore, 1);
            if (added === 1) {
              const only = elements[before];
              elements[before] = { ...only, name: group.name, groupId: parent.groupId } as LabelElement;
              if (!parent.groupId) delete (elements[before] as { groupId?: string }).groupId;
            }
          }
        }
        return;
      }
      case "use": {
        const target = byId.get(href(el).replace(/^#/, ""));
        if (!target) return;
        const moved: Walk = { ...walk, ctm: multiply(walk.ctm, [1, 0, 0, 1, num(el, "x"), num(el, "y")]) };
        if (tagOf(target) === "symbol") for (const child of kids(target)) visit(child, moved);
        else visit(target, moved);
        return;
      }
      case "rect": {
        const w = num(el, "width");
        const h = num(el, "height");
        const rx = length(el.getAttribute("rx")) ?? length(el.getAttribute("ry")) ?? 0;
        const r = Math.max(0, Math.min(rx, w / 2, h / 2));
        if (keepsBoxes(walk.ctm) && r === 0 && gradientFill(el, num(el, "x"), num(el, "y"), w, h, walk)) return;
        if (keepsBoxes(walk.ctm)) boxShape(el, "rectangle", num(el, "x"), num(el, "y"), w, h, r, walk);
        else if (w > 0 && h > 0) pathShape(el, rectD(num(el, "x"), num(el, "y"), w, h, r), "path", walk);
        return;
      }
      case "circle":
      case "ellipse": {
        const rx = kind === "circle" ? num(el, "r") : num(el, "rx");
        const ry = kind === "circle" ? num(el, "r") : num(el, "ry");
        if (!(rx > 0 && ry > 0)) return;
        if (keepsBoxes(walk.ctm)) boxShape(el, "ellipse", num(el, "cx") - rx, num(el, "cy") - ry, rx * 2, ry * 2, 0, walk);
        else pathShape(el, ellipseD(num(el, "cx"), num(el, "cy"), rx, ry), "path", walk);
        return;
      }
      case "line":
        return pathShape(el, `M${num(el, "x1")} ${num(el, "y1")} L${num(el, "x2")} ${num(el, "y2")}`, "line", walk, false);
      case "polyline":
      case "polygon": {
        const d = pointsD(el, kind === "polygon");
        if (d) pathShape(el, d, "path", walk);
        return;
      }
      case "path": {
        const d = el.getAttribute("d");
        if (d) pathShape(el, d, "path", walk);
        return;
      }
      case "text":
        return text(el, walk);
      case "image":
        return image(el, walk);
      default:
        skip(kind);
    }
  };

  visit(root, { ctm: page, style: {}, opacity: 1, depth: 0 });
  return { width: round(width, 3), height: round(height, 3), elements, groups, ...(background ? { background } : {}), ...(border ? { border } : {}), ...(dielines.length ? { dielines } : {}), report };
};

/* -------------------------------------------------------------------------
 * Placing
 * ---------------------------------------------------------------------- */

/** Layers moved by (dx, dy) mm after being scaled by `k` about the origin: strokes, corners and type scale with them. */
export const transformLayers = (elements: LabelElement[], k: number, dx: number, dy: number): LabelElement[] =>
  elements.map((el): LabelElement => {
    const moved = { ...el, x: round(el.x * k + dx), y: round(el.y * k + dy), width: round(el.width * k), height: round(el.height * k) };
    if (k === 1) return moved as LabelElement;
    if (moved.type === "shape") return { ...moved, border: { ...moved.border, width: round(moved.border.width * k, 3), radius: round(moved.border.radius * k, 3) } };
    if (moved.type === "text" || moved.type === "number") return { ...moved, typography: { ...moved.typography, fontSize: round(Math.min(400, Math.max(1, moved.typography.fontSize * k)), 2) } };
    return moved as LabelElement;
  });

/**
 * Where an imported drawing goes on a label: at its own size when it fits
 * (a file the size of the label lands exactly where it was drawn), shrunk
 * to fit when it doesn't, centred on the label or on `at`.
 */
export const placeImport = (imported: Pick<SvgImport, "width" | "height" | "elements">, label: { width: number; height: number }, at?: { x: number; y: number }): LabelElement[] => {
  const k = Math.min(1, label.width / imported.width, label.height / imported.height);
  const cx = at?.x ?? label.width / 2;
  const cy = at?.y ?? label.height / 2;
  return transformLayers(imported.elements, k, cx - (imported.width * k) / 2, cy - (imported.height * k) / 2);
};
