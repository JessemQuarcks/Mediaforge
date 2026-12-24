/**
 * The colour vision check: places in a design where two colours that carry
 * meaning would look alike to someone with a colour vision deficiency.
 *
 * Colour carries meaning on a label in three ways, and those are the pairs
 * looked at — not every two colours in the design, most of which nobody
 * needs to tell apart:
 *
 *  - **Text on what is behind it** ("text"): the colour beneath the text's
 *    middle, worked out from the flat layers under it (and the label's
 *    background); text over a picture, a gradient or a blend mode is left
 *    alone, since its backdrop isn't one colour.
 *  - **Colour-coded layers** ("coded"): layers that are otherwise alike —
 *    shapes of one kind and about one size, type of one face and size — in
 *    different colours: then the colour is what tells them apart (a legend's
 *    swatches, traffic-light badges, a warning word set in red).
 *  - **Colours the data chooses** ("data"): the colours one layer can take
 *    from the data's rules (Labels from CSV ▸ Bind a layer to the data) —
 *    each colour stands for a category of record.
 *
 * A pair is flagged when it is clearly different in normal vision and the
 * difference all but disappears for one of the three viewers (see LIMITS):
 * that is a difference only colour carried. Differences are CIEDE2000, and
 * text additionally needs its contrast gone (under 3:1) to be flagged —
 * text that is still dark on light reads, whatever its hue.
 *
 * With a print condition proofed against, colours are compared as printed.
 * Each finding comes with a fix where one can be found near: the colour (of
 * the two) whose smallest change — lightness first, hue kept for everyone —
 * separates it for all three viewers.
 */
import type { DesignColorVision, LabelDesign, LabelElement, PrintData } from "../../types";
import type { Vec3 } from "./spaces";
import { parseHex, srgbToLab, toHex, toLinear } from "./spaces";
import type { Deficiency, VisionSim } from "./cvd";
import { DEFICIENCIES, contrastRatio, deltaE2000, oklabToLinear, simFor, simulate, srgbToOklab } from "./cvd";
import { cssColorHex } from "./cssColor";
import { isEffectivelyVisible } from "../layers";
import { isFillLayer } from "../adjustments";
import { layerHit } from "../hitTest";
import { outlineOf } from "../transform";
import { byCodeUnit } from "../sort";

export type PairKind = "text" | "coded" | "data";

/**
 * When a pair is flagged, in CIEDE2000: different by at least `meant` in
 * normal vision, and under `close` for a viewer ("hard to tell apart"),
 * under `same` ("look the same"). A fix separates by at least `fixed`.
 *
 * Colour-coded layers are seen side by side, where smaller differences are
 * told apart; a colour the data chooses is seen alone on each label (one
 * record's dot, not the legend's row), so it has to be recognisable by
 * itself, which takes about twice the difference.
 */
export const LIMITS: Record<PairKind, { meant: number; close: number; same: number; fixed: number }> = {
  text: { meant: 20, close: 15, same: 7, fixed: 20 },
  coded: { meant: 15, close: 10, same: 5, fixed: 15 },
  data: { meant: 20, close: 20, same: 10, fixed: 25 },
};

/** Text is still readable at this contrast ratio, whatever its colours (WCAG's floor for large type). */
export const READABLE_CONTRAST = 3;

export interface Place {
  id: string;
  name: string;
}

export interface VisionClash {
  vision: Deficiency;
  /** How different the two look to this viewer, CIEDE2000. */
  delta: number;
  /** The two as this viewer sees them, "#rrggbb". */
  a: string;
  b: string;
}

export interface VisionIssue {
  /** Stable across edits that keep the colours: what an Ignore remembers. */
  id: string;
  kind: PairKind;
  /** The two colours as designed, "#rrggbb". For text, `a` is the type and `b` what is behind it. */
  a: string;
  b: string;
  /** Where: the layers that use them in this way. */
  layers: Place[];
  /** How different they are in normal vision, CIEDE2000. */
  normal: number;
  /** The viewers who can't tell them apart, worst first. */
  clashes: VisionClash[];
  /** "same": they look the same to someone; "close": hard to tell apart. */
  level: "same" | "close";
  /** Text only: the contrast ratio in normal vision, and for the worst-off viewer. */
  contrast?: { normal: number; worst: number };
  /**
   * A colour to swap one of the two for, or null where none was found near.
   * `where` says where that colour is set: in the design (swapped wherever it
   * is used), or in the data's rules.
   */
  fix: { from: string; to: string; where: "design" | "data" } | null;
  /** "data" only: the colour comes straight from the file's cells, which the editor doesn't change. */
  fromCells?: boolean;
}

export interface VisionCheckOptions {
  /** How strong a deficiency to check for, 0–1 (1: the full dichromacy). */
  severity: number;
  /** The colours as printed, when checking against a print condition: "#rrggbb" → "#rrggbb". */
  printed?: (hex: string) => string;
  /** Names the `printed` function, for keeping results (a different condition is a different key). */
  printKey?: string;
  /** The data the design is printed from, if any. */
  data?: PrintData | null;
  /** Issue ids to leave out. */
  ignored?: readonly string[];
}

/* -------------------------------------------------------------------------
 * Colours, as compared
 * ---------------------------------------------------------------------- */

const hexOf = (value: unknown): string | null => {
  if (typeof value !== "string") return null;
  const rgb = parseHex(value);
  return rgb ? toHex(rgb) : null;
};

interface Seen {
  rgb: Vec3;
  lab: Vec3;
}

/** A colour as one viewer sees it, worked out once per check. */
class Viewer {
  private cache = new Map<string, Seen>();
  constructor(
    readonly sim: VisionSim | null,
    private readonly printed: ((hex: string) => string) | undefined
  ) {}

  see(hex: string): Seen {
    let s = this.cache.get(hex);
    if (!s) {
      const shown = parseHex(this.printed ? this.printed(hex) : hex) ?? [0, 0, 0];
      const rgb = this.sim ? simulate(this.sim, shown) : shown;
      s = { rgb, lab: srgbToLab(rgb[0], rgb[1], rgb[2]) };
      this.cache.set(hex, s);
    }
    return s;
  }

  delta(a: string, b: string) {
    return deltaE2000(this.see(a).lab, this.see(b).lab);
  }

  contrast(a: string, b: string) {
    return contrastRatio(this.see(a).rgb, this.see(b).rgb);
  }
}

/* -------------------------------------------------------------------------
 * Meaningful pairs
 * ---------------------------------------------------------------------- */

interface Pair {
  kind: PairKind;
  a: string;
  b: string;
  layers: Place[];
  /** Other colours of the same set, which a fix must stay clear of too. */
  set: string[];
  /** "data": which colours only come from the file's cells. */
  cellsOnly?: Set<string>;
}

const place = (el: LabelElement): Place => ({ id: el.id, name: el.name });

const mix = (top: Vec3, under: Vec3, alpha: number): Vec3 => [top[0] * alpha + under[0] * (1 - alpha), top[1] * alpha + under[1] * (1 - alpha), top[2] * alpha + under[2] * (1 - alpha)];

const opacityOf = (el: LabelElement) => Math.min(1, Math.max(0, (el.opacity ?? 100) / 100));

/** Mixed with what is beneath in a way a flat colour can't stand for: a blend mode, a mask, a fill that isn't one colour. */
const notFlat = (el: LabelElement) => (!!el.layerStyle?.blendMode && el.layerStyle.blendMode !== "normal") || !!el.mask?.enabled || !!el.vectorMask;

/**
 * The colour a point of the label shows beneath layer `below` (exclusive):
 * the flat layers under it composited down to the label's background. Null
 * where it isn't one colour (a picture, a gradient, a blend mode, a mask).
 */
const colourBeneath = (design: LabelDesign, below: number, p: { x: number; y: number }): { rgb: Vec3; layers: LabelElement[] } | null => {
  const stack: { rgb: Vec3; alpha: number; el: LabelElement }[] = [];
  for (let i = below - 1; i >= 0; i -= 1) {
    const el = design.elements[i];
    if (!isEffectivelyVisible(el, design.groups)) continue;
    // Adjustment layers change the colours under them: what is seen then isn't any colour of the design.
    if (el.type === "adjustment" && !isFillLayer(el)) return null;
    if (el.type === "text" || el.type === "number" || el.type === "barcode") continue;
    if (!layerHit(el, p)) continue;
    if (notFlat(el)) return null;
    let colour: string | null = null;
    if (el.type === "shape") {
      if (el.fill === "none") continue;
      colour = hexOf(el.fill);
    } else if (el.type === "adjustment" && el.adjustment.kind === "solidColor") colour = hexOf(el.adjustment.color);
    if (!colour) return null;
    const alpha = opacityOf(el);
    stack.push({ rgb: parseHex(colour) as Vec3, alpha, el });
    if (alpha >= 0.999) break;
  }
  // The label itself: its background, or the paper where it has none. A background that isn't one colour (a gradient) is unknown.
  const opaque = stack.length > 0 && stack[stack.length - 1].alpha >= 0.999;
  const background = hexOf(design.background) ?? (!design.background || design.background === "transparent" ? "#ffffff" : null);
  if (!opaque && !background) return null;
  let rgb: Vec3 = parseHex(background ?? "#ffffff") as Vec3;
  for (let i = stack.length - 1; i >= 0; i -= 1) rgb = mix(stack[i].rgb, rgb, stack[i].alpha);
  return { rgb, layers: stack.map((s) => s.el) };
};

const centreOf = (el: LabelElement) => {
  const pts = outlineOf(el);
  return { x: pts.reduce((s, p) => s + p.x, 0) / pts.length, y: pts.reduce((s, p) => s + p.y, 0) / pts.length };
};

/** Each visible piece of type against what is behind its middle. */
const textPairs = (design: LabelDesign): Pair[] => {
  const pairs = new Map<string, Pair>();
  design.elements.forEach((el, index) => {
    if ((el.type !== "text" && el.type !== "number") || !isEffectivelyVisible(el, design.groups) || notFlat(el)) return;
    const own = hexOf(el.typography.color);
    if (!own) return;
    const beneath = colourBeneath(design, index, centreOf(el));
    if (!beneath) return;
    const b = toHex(beneath.rgb);
    // See-through type shows partly what is behind it.
    const a = toHex(mix(parseHex(own) as Vec3, beneath.rgb, opacityOf(el)));
    if (a === b) return;
    const key = `${a}|${b}`;
    const found = pairs.get(key) ?? { kind: "text" as const, a, b, layers: [], set: [] };
    for (const l of [el, ...beneath.layers]) if (!found.layers.some((p) => p.id === l.id)) found.layers.push(place(l));
    pairs.set(key, found);
  });
  return [...pairs.values()];
};

/** A shape's colour: its fill, or the stroke for the kinds that are only a stroke. */
const shapeColour = (el: Extract<LabelElement, { type: "shape" }>) =>
  el.shape === "line" || el.shape === "arrow" ? hexOf(el.border?.color) : el.fill === "none" ? null : hexOf(el.fill);

interface CodedSet {
  key: string;
  width: number;
  height: number;
  members: { el: LabelElement; colour: string }[];
}

/** Layers that are alike but for their colour. */
const codedSets = (design: LabelDesign): CodedSet[] => {
  const sets: CodedSet[] = [];
  const area = design.width * design.height;
  for (const el of design.elements) {
    if (!isEffectivelyVisible(el, design.groups) || notFlat(el)) continue;
    let key: string;
    let colour: string | null;
    if (el.type === "shape") {
      // A shape that fills most of the label is its background, not a code.
      if (el.width * el.height > area * 0.5) continue;
      key = `shape:${el.shape ?? "rectangle"}`;
      colour = shapeColour(el);
    } else if (el.type === "text" || el.type === "number") {
      const t = el.typography;
      key = `type:${t.fontFamily}|${t.fontSize}|${t.fontWeight}|${t.italic}`;
      colour = hexOf(t.color);
    } else continue;
    if (!colour) continue;
    // Type is alike by its face and size; shapes by their kind and size (within a quarter).
    const near = (p: number, q: number) => Math.abs(p - q) <= 0.25 * Math.max(p, q);
    const set = sets.find((s) => s.key === key && (el.type !== "shape" || (near(s.width, el.width) && near(s.height, el.height))));
    if (set) set.members.push({ el, colour });
    else sets.push({ key, width: el.width, height: el.height, members: [{ el, colour }] });
  }
  return sets.filter((s) => s.members.length > 1 && new Set(s.members.map((m) => m.colour)).size > 1);
};

const pairsOf = (kind: PairKind, colours: string[], layersFor: (a: string, b: string) => Place[], cellsOnly?: Set<string>): Pair[] => {
  const out: Pair[] = [];
  for (let i = 0; i < colours.length; i += 1) {
    for (let j = i + 1; j < colours.length; j += 1) out.push({ kind, a: colours[i], b: colours[j], layers: layersFor(colours[i], colours[j]), set: colours, cellsOnly });
  }
  return out;
};

const codedPairs = (design: LabelDesign): Pair[] =>
  codedSets(design).flatMap((s) => {
    const colours = [...new Set(s.members.map((m) => m.colour))].sort(byCodeUnit);
    return pairsOf("coded", colours, (a, b) => s.members.filter((m) => m.colour === a || m.colour === b).map((m) => place(m.el)));
  });

/** At most this many colours are read from a column's cells. */
const MAX_CELL_COLOURS = 24;

/** The colours each colour binding can give its layer. */
const dataPairs = (design: LabelDesign, data: PrintData | null | undefined): Pair[] => {
  if (!data || data.designId !== design.id) return [];
  const out: Pair[] = [];
  for (const binding of data.bindings ?? []) {
    if (binding.property !== "color") continue;
    const el = design.elements.find((e) => e.id === binding.layerId);
    if (!el || !isEffectivelyVisible(el, design.groups)) continue;
    const ruled = new Set<string>();
    const add = (value: string | undefined | null, to: Set<string>) => {
      const hex = cssColorHex(value ?? null);
      if (hex) to.add(hex);
    };
    for (const rule of binding.rules) add(rule.result, ruled);
    add(binding.otherwise, ruled);
    for (const row of Object.values(data.overrides ?? {})) add(row[`${binding.layerId}:color`], ruled);
    const designed = el.type === "text" || el.type === "number" ? el.typography.color : el.type === "shape" ? el.fill : el.type === "adjustment" && el.adjustment.kind === "solidColor" ? el.adjustment.color : null;
    add(designed, ruled);
    const cells = new Set<string>();
    if (binding.column !== undefined && binding.column >= 0) {
      for (const row of data.rows) {
        add(row[binding.column], cells);
        if (cells.size >= MAX_CELL_COLOURS) break;
      }
    }
    const colours = [...new Set([...ruled, ...cells])].sort(byCodeUnit);
    if (colours.length < 2) continue;
    const cellsOnly = new Set([...cells].filter((c) => !ruled.has(c)));
    out.push(...pairsOf("data", colours, () => [place(el)], cellsOnly));
  }
  return out;
};

/* -------------------------------------------------------------------------
 * A fix
 * ---------------------------------------------------------------------- */

const LIGHTNESS_STEPS = Array.from({ length: 22 }, (_, i) => (i + 1) * 0.03).flatMap((d) => [d, -d]);
const CHROMA = [1, 0.85, 1.15, 0.7, 0.5];
const HUE = [0, 8, -8, 16, -16];

const inside = (lin: Vec3) => lin.every((v) => v >= -1e-4 && v <= 1 + 1e-4);

/**
 * Oklab lightness L, chroma C and hue h (radians) as linear sRGB — with the
 * chroma brought down, keeping lightness and hue, until it fits (a light
 * colour can't be as vivid as a mid one). Null if even grey doesn't fit.
 */
const fitted = (L: number, C: number, h: number): Vec3 | null => {
  const at = (c: number) => oklabToLinear([L, c * Math.cos(h), c * Math.sin(h)]);
  const full = at(C);
  if (inside(full)) return full;
  if (!inside(at(0))) return null;
  let lo = 0;
  let hi = C;
  for (let i = 0; i < 14; i += 1) {
    const mid = (lo + hi) / 2;
    if (inside(at(mid))) lo = mid;
    else hi = mid;
  }
  return at(lo);
};

/**
 * The colour nearest `from` (CIEDE2000, normal vision) that, for every
 * viewer, stands at least `fixed` apart from each of `others` — and, for
 * type, keeps a readable contrast with `others[0]` for everyone. Lightness
 * is moved first, then chroma and hue a little; the result is inside sRGB.
 */
const findFix = (from: string, others: string[], kind: PairKind, viewers: Viewer[]): string | null => {
  const start = parseHex(from);
  if (!start) return null;
  const limit = LIMITS[kind];
  const [L, a, b] = srgbToOklab(start);
  const C = Math.hypot(a, b);
  const h = Math.atan2(b, a);
  const startLab = srgbToLab(start[0], start[1], start[2]);
  let best: { hex: string; cost: number } | null = null;
  for (const dh of HUE) {
    for (const k of CHROMA) {
      for (const dL of LIGHTNESS_STEPS) {
        if (L + dL <= 0 || L + dL >= 1) continue;
        const lin = fitted(L + dL, C * k, h + (dh * Math.PI) / 180);
        if (!lin) continue;
        const enc = lin.map((v) => {
          const c = Math.min(1, Math.max(0, v));
          return c <= 0.0031308 ? c * 12.92 : 1.055 * c ** (1 / 2.4) - 0.055;
        }) as Vec3;
        const hex = toHex(enc);
        const cost = deltaE2000(startLab, srgbToLab(enc[0], enc[1], enc[2]));
        if (best && cost >= best.cost) continue;
        const ok = viewers.every((v) => others.every((o) => v.delta(hex, o) >= limit.fixed) && (kind !== "text" || v.contrast(hex, others[0]) >= READABLE_CONTRAST));
        if (ok) best = { hex, cost };
      }
    }
  }
  return best?.hex ?? null;
};

/* -------------------------------------------------------------------------
 * The check
 * ---------------------------------------------------------------------- */

/** The most findings a design remembers as ignored. */
export const MAX_IGNORED = 200;

/** What a saved file may hold for the check: ignored findings' ids, nothing else. */
export const normalizeColorVision = (value: unknown): DesignColorVision | null => {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const raw = (value as { ignored?: unknown }).ignored;
  if (!Array.isArray(raw)) return null;
  const ignored = [...new Set(raw.filter((id): id is string => typeof id === "string" && /^(text|coded|data):#[0-9a-f]{6}:#[0-9a-f]{6}$/.test(id)))].slice(0, MAX_IGNORED);
  return ignored.length ? { ignored } : null;
};

const issueId = (kind: PairKind, a: string, b: string) => (kind === "text" ? `text:${a}:${b}` : `${kind}:${[a, b].sort(byCodeUnit).join(":")}`);

const cache = new WeakMap<LabelDesign, Map<string, VisionIssue[]>>();
const dataIds = new WeakMap<object, number>();
let lastDataId = 0;

/** The pairs that look alike, worst first. */
export const checkVision = (design: LabelDesign, options: VisionCheckOptions): VisionIssue[] => {
  const severity = Math.min(1, Math.max(0, options.severity));
  let dataId = 0;
  if (options.data) {
    dataId = dataIds.get(options.data) ?? 0;
    if (!dataId) dataIds.set(options.data, (dataId = lastDataId += 1));
  }
  const key = `${Math.round(severity * 100)}|${options.printed ? (options.printKey ?? "print") : ""}|${dataId}`;
  let byKey = cache.get(design);
  let all = byKey?.get(key);
  if (!all) {
    all = runCheck(design, severity, options);
    if (!byKey) cache.set(design, (byKey = new Map()));
    if (byKey.size > 8) byKey.clear();
    byKey.set(key, all);
  }
  const ignored = new Set(options.ignored ?? []);
  return ignored.size ? all.filter((i) => !ignored.has(i.id)) : all;
};

const runCheck = (design: LabelDesign, severity: number, options: VisionCheckOptions): VisionIssue[] => {
  const normal = new Viewer(null, options.printed);
  const viewers = DEFICIENCIES.map((d) => new Viewer(simFor(d, severity), options.printed));
  const issues = new Map<string, VisionIssue>();
  const pairs = [...textPairs(design), ...codedPairs(design), ...dataPairs(design, options.data)];
  for (const pair of pairs) {
    const limit = LIMITS[pair.kind];
    const base = normal.delta(pair.a, pair.b);
    if (base < limit.meant) continue;
    const clashes: VisionClash[] = [];
    for (const v of viewers) {
      const delta = v.delta(pair.a, pair.b);
      if (delta >= limit.close) continue;
      // Type that keeps its contrast is still read, whatever its hue.
      if (pair.kind === "text" && v.contrast(pair.a, pair.b) >= READABLE_CONTRAST) continue;
      clashes.push({ vision: (v.sim as VisionSim).deficiency, delta, a: toHex(v.see(pair.a).rgb), b: toHex(v.see(pair.b).rgb) });
    }
    if (!clashes.length) continue;
    clashes.sort((p, q) => p.delta - q.delta);
    const id = issueId(pair.kind, pair.a, pair.b);
    const prior = issues.get(id);
    if (prior) {
      for (const l of pair.layers) if (!prior.layers.some((p) => p.id === l.id)) prior.layers.push(l);
      continue;
    }
    issues.set(id, {
      id,
      kind: pair.kind,
      a: pair.a,
      b: pair.b,
      layers: [...pair.layers],
      normal: base,
      clashes,
      level: clashes[0].delta < limit.same ? "same" : "close",
      ...(pair.kind === "text"
        ? { contrast: { normal: normal.contrast(pair.a, pair.b), worst: Math.min(...viewers.map((v) => v.contrast(pair.a, pair.b))) } }
        : {}),
      fix: fixFor(pair, viewers),
      ...(pair.kind === "data" && pair.cellsOnly?.has(pair.a) && pair.cellsOnly.has(pair.b) ? { fromCells: true } : {}),
    });
  }
  return [...issues.values()].sort((p, q) => (p.level === q.level ? p.clashes[0].delta - q.clashes[0].delta : p.level === "same" ? -1 : 1));
};

/** Which of the pair to move, and to what: the smaller change that works. Type moves before its backdrop (which other things share). */
const fixFor = (pair: Pair, viewers: Viewer[]): VisionIssue["fix"] => {
  const where = pair.kind === "data" ? ("data" as const) : ("design" as const);
  const movable = (hex: string) => !(pair.kind === "data" && pair.cellsOnly?.has(hex));
  const tryMove = (move: string, keep: string) => {
    if (!movable(move)) return null;
    const others = [keep, ...pair.set.filter((c) => c !== move && c !== keep)];
    const to = findFix(move, others, pair.kind, viewers);
    if (!to) return null;
    const startLab = parseHex(move) as Vec3;
    const toLab = parseHex(to) as Vec3;
    return { from: move, to, where, cost: deltaE2000(srgbToLab(...startLab), srgbToLab(...toLab)) };
  };
  if (pair.kind === "text") {
    const fix = tryMove(pair.a, pair.b) ?? tryMove(pair.b, pair.a);
    return fix ? { from: fix.from, to: fix.to, where } : null;
  }
  const options = [tryMove(pair.a, pair.b), tryMove(pair.b, pair.a)].filter((f): f is NonNullable<typeof f> => !!f);
  if (!options.length) return null;
  const best = options.reduce((p, q) => (q.cost < p.cost ? q : p), options[0]);
  return { from: best.from, to: best.to, where };
};

/** How light a colour is, 0–1 (for saying "lighter" or "darker"). */
export const lightness = (hex: string): number => {
  const rgb = parseHex(hex);
  return rgb ? 0.2126 * toLinear(rgb[0]) + 0.7152 * toLinear(rgb[1]) + 0.0722 * toLinear(rgb[2]) : 0;
};

/**
 * The data with a colour of one layer's rules swapped for another (rules'
 * results, the fallback and single-record overrides). Cells of the file are
 * not touched. The same data back when nothing changes.
 */
export const replaceDataColor = (data: PrintData, layerIds: readonly string[], from: string, to: string): PrintData => {
  const layers = new Set(layerIds);
  const swap = (value: string | undefined) => (value !== undefined && cssColorHex(value) === from ? to : value);
  let changed = false;
  const bindings = (data.bindings ?? []).map((b) => {
    if (b.property !== "color" || !layers.has(b.layerId)) return b;
    const rules = b.rules.map((r) => {
      const result = swap(r.result) as string;
      if (result === r.result) return r;
      changed = true;
      return { ...r, result };
    });
    const otherwise = swap(b.otherwise);
    if (otherwise !== b.otherwise) changed = true;
    return rules.some((r, i) => r !== b.rules[i]) || otherwise !== b.otherwise ? { ...b, rules, ...(otherwise !== undefined ? { otherwise } : {}) } : b;
  });
  let overrides = data.overrides;
  if (overrides) {
    const next: NonNullable<PrintData["overrides"]> = {};
    for (const [row, values] of Object.entries(overrides)) {
      const copy = { ...values };
      for (const id of layers) {
        const k = `${id}:color`;
        if (k in copy && cssColorHex(copy[k]) === from) {
          copy[k] = to;
          changed = true;
        }
      }
      next[row] = copy;
    }
    overrides = next;
  }
  return changed ? { ...data, bindings, ...(overrides ? { overrides } : {}) } : data;
};
