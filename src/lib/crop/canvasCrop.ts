/**
 * The Crop tool on the canvas (the whole label), as in Photoshop: a crop box
 * with handles, an optional locked ratio, a straighten angle, and the design
 * that results. Everything here is pure geometry in label millimetres.
 *
 * Two coordinate ideas run through it:
 *
 * - The **stage** is everything there is to crop: the label plus whatever
 *   layers hang over its edges (hidden there by an earlier, non-destructive
 *   crop, say). The crop box may reach anywhere on the stage.
 * - Straightening turns the *content* by `angle` (degrees, clockwise) about
 *   a fixed `pivot`, while the crop box stays level on screen. The box must
 *   stay inside the turned stage.
 */
import { moveDesignExtras } from "../imageSize/scale";
import { cropSlices } from "../slices";
import type { Guide, LabelDesign, LabelElement } from "../../types";
import type { Rect } from "../imageEdit";
import type { Pt } from "../transform";
import { boxCorners } from "../transform";
import { isEffectivelyVisible } from "../layers";
import { mapPath } from "../paths/bezier";
import { asBoolean, asNumber, isRecord } from "../sanitize";
import type { Selection, SelectionSize } from "../selection/mask";
import { sampleGray, withData } from "../selection/mask";
import { tr } from "../../i18n";

/* -------------------------------------------------------------------------
 * Options
 * ---------------------------------------------------------------------- */

/** Aspect presets for the canvas crop. The value is the key stored in the tool's options. */
export const CANVAS_CROP_RATIOS: { label: string; value: string }[] = [
  { get label() { return tr("common.free"); }, value: "free" },
  { get label() { return tr("crop.canvasCrop.originalRatio"); }, value: "original" },
  { get label() { return tr("crop.canvasCrop.n11Square"); }, value: "1:1" },
  { label: "4 : 5 (8 : 10)", value: "4:5" },
  { label: "5 : 7", value: "5:7" },
  { label: "2 : 3 (4 : 6)", value: "2:3" },
  { label: "3 : 4", value: "3:4" },
  { label: "16 : 9", value: "16:9" },
  { get label() { return tr("crop.canvasCrop.custom"); }, value: "custom" },
];

export interface CropToolSettings {
  /** A key of CANVAS_CROP_RATIOS. */
  ratio: string;
  /** The Custom ratio, width : height. */
  customWidth: number;
  customHeight: number;
  /** Turn a preset on its side: 4 : 5 becomes 5 : 4. */
  swapped: boolean;
  /**
   * On: pixels outside the crop are thrown away. Off: nothing is deleted —
   * layers keep what hangs over the new edges, hidden, and the Crop tool (or
   * Image ▸ Reveal All) brings it back.
   */
  deletePixels: boolean;
}

export const DEFAULT_CROP_SETTINGS: CropToolSettings = {
  ratio: "free",
  customWidth: 3,
  customHeight: 2,
  swapped: false,
  deletePixels: false,
};

export const normalizeCropSettings = (value: unknown): CropToolSettings => {
  const d = DEFAULT_CROP_SETTINGS;
  if (!isRecord(value)) return { ...d };
  const side = (v: unknown, fallback: number) => {
    const n = asNumber(v, fallback);
    return n > 0 ? Math.min(Math.max(n, 0.01), 10000) : fallback;
  };
  return {
    ratio: typeof value.ratio === "string" && CANVAS_CROP_RATIOS.some((r) => r.value === value.ratio) ? value.ratio : d.ratio,
    customWidth: side(value.customWidth, d.customWidth),
    customHeight: side(value.customHeight, d.customHeight),
    swapped: asBoolean(value.swapped, d.swapped),
    deletePixels: asBoolean(value.deletePixels, d.deletePixels),
  };
};

/** The locked width : height the settings ask for on a label of this size, or null for a free crop. */
export const cropRatioOf = (s: CropToolSettings, label: { width: number; height: number }): number | null => {
  let ratio: number;
  if (s.ratio === "free") return null;
  if (s.ratio === "original") ratio = label.width / label.height;
  else if (s.ratio === "custom") ratio = s.customWidth / s.customHeight;
  else {
    const [w, h] = s.ratio.split(":").map(Number);
    ratio = w / h;
  }
  if (!(ratio > 0) || !Number.isFinite(ratio)) return null;
  return s.swapped ? 1 / ratio : ratio;
};

/* -------------------------------------------------------------------------
 * Small geometry
 * ---------------------------------------------------------------------- */

/** The smallest crop, mm (the smallest label there can be). */
export const MIN_CROP_MM = 1;

const r3 = (n: number) => Math.round(n * 1000) / 1000;
const r4 = (n: number) => Math.round(n * 10000) / 10000;

export const roundRect = (r: Rect): Rect => ({ x: r3(r.x), y: r3(r.y), width: r3(r.width), height: r3(r.height) });

export const sameRect = (a: Rect, b: Rect, eps = 0.002) =>
  Math.abs(a.x - b.x) < eps && Math.abs(a.y - b.y) < eps && Math.abs(a.width - b.width) < eps && Math.abs(a.height - b.height) < eps;

export const rectCenter = (r: Rect): Pt => ({ x: r.x + r.width / 2, y: r.y + r.height / 2 });

/** `p` turned by `deg` (clockwise on screen) about `pivot`. */
export const rotateAbout = (p: Pt, pivot: Pt, deg: number): Pt => {
  if (!deg) return p;
  const a = (deg * Math.PI) / 180;
  const c = Math.cos(a);
  const s = Math.sin(a);
  const dx = p.x - pivot.x;
  const dy = p.y - pivot.y;
  return { x: pivot.x + dx * c - dy * s, y: pivot.y + dx * s + dy * c };
};

const normDeg = (deg: number) => {
  const n = ((deg % 360) + 360) % 360;
  return r3(n > 180 ? n - 360 : n);
};

/* -------------------------------------------------------------------------
 * The stage
 * ---------------------------------------------------------------------- */

/**
 * Everything there is to crop, in label mm: the label itself, grown to take
 * in every visible layer that reaches past its edges. Equal to the label
 * when nothing does.
 */
/** How far a layer must reach past the label's edge to count as hanging over it, mm (about a pixel at print resolution). */
const STAGE_SLACK_MM = 0.1;

export const stageRect = (design: Pick<LabelDesign, "width" | "height" | "elements" | "groups">): Rect => {
  let x0 = 0;
  let y0 = 0;
  let x1 = design.width;
  let y1 = design.height;
  for (const el of design.elements) {
    if (!isEffectivelyVisible(el, design.groups)) continue;
    for (const p of boxCorners(el)) {
      if (!Number.isFinite(p.x) || !Number.isFinite(p.y)) continue;
      // A hair over the edge (a trimmed layer's last row of pixels) is not something hidden.
      if (p.x < x0 - STAGE_SLACK_MM) x0 = p.x;
      if (p.y < y0 - STAGE_SLACK_MM) y0 = p.y;
      if (p.x > x1 + STAGE_SLACK_MM) x1 = p.x;
      if (p.y > y1 + STAGE_SLACK_MM) y1 = p.y;
    }
  }
  // Whole hundredths, outwards, so a hair of rounding never hides an edge.
  const out = (v: number, up: boolean) => (up ? Math.ceil(v * 100 - 1e-6) : Math.floor(v * 100 + 1e-6)) / 100;
  const x = Math.min(0, out(x0, false));
  const y = Math.min(0, out(y0, false));
  return { x, y, width: Math.max(design.width, out(x1, true)) - x, height: Math.max(design.height, out(y1, true)) - y };
};

/** Whether layers reach past the label's edges (there is something for Reveal All to show). */
export const hasHiddenContent = (design: Pick<LabelDesign, "width" | "height" | "elements" | "groups">) =>
  !sameRect(stageRect(design), { x: 0, y: 0, width: design.width, height: design.height }, 0.005);

/* -------------------------------------------------------------------------
 * The crop box
 * ---------------------------------------------------------------------- */

/** The largest rectangle of `ratio` (width : height) centred inside `rect`. */
export const fitRatio = (rect: Rect, ratio: number | null): Rect => {
  if (!ratio || !(ratio > 0)) return rect;
  let w = rect.width;
  let h = w / ratio;
  if (h > rect.height) {
    h = rect.height;
    w = h * ratio;
  }
  return { x: rect.x + (rect.width - w) / 2, y: rect.y + (rect.height - h) / 2, width: w, height: h };
};

/**
 * Straighten's re-crop: the largest level rectangle of `ratio` (default:
 * `base`'s own proportions) that fits inside `base` once `base` is turned by
 * `angle` about its centre — so the crop never takes in the empty corners a
 * rotation leaves.
 */
export const inscribedRect = (base: Rect, angle: number, ratio: number | null = null): Rect => {
  const a = (Math.abs(angle) * Math.PI) / 180;
  const c = Math.abs(Math.cos(a));
  const s = Math.abs(Math.sin(a));
  const k = ratio && ratio > 0 ? ratio : base.width / base.height;
  // A level w × h box sits inside the turned W × H one when its own turned
  // extents fit: w·c + h·s ≤ W and w·s + h·c ≤ H, with w = k·h.
  const h = Math.min(base.width / (k * c + s), base.height / (k * s + c));
  const w = k * h;
  const mid = rectCenter(base);
  return { x: mid.x - w / 2, y: mid.y - h / 2, width: w, height: h };
};

/** Whether the (level) crop box lies inside the stage once the stage's content is turned by `angle` about `pivot`. */
export const boxInStage = (box: Rect, stage: Rect, angle: number, pivot: Pt, eps = 0.005): boolean => {
  const corners: Pt[] = [
    { x: box.x, y: box.y },
    { x: box.x + box.width, y: box.y },
    { x: box.x + box.width, y: box.y + box.height },
    { x: box.x, y: box.y + box.height },
  ];
  return corners.every((p) => {
    // Where this corner sits on the content before it was turned.
    const q = rotateAbout(p, pivot, -angle);
    return q.x >= stage.x - eps && q.y >= stage.y - eps && q.x <= stage.x + stage.width + eps && q.y <= stage.y + stage.height + eps;
  });
};

const lerpRect = (a: Rect, b: Rect, t: number): Rect => ({
  x: a.x + (b.x - a.x) * t,
  y: a.y + (b.y - a.y) * t,
  width: a.width + (b.width - a.width) * t,
  height: a.height + (b.height - a.height) * t,
});

/**
 * As far from `from` towards `to` as stays valid. `from` must be valid; the
 * valid boxes are a convex set (a box inside a rectangle), so the way there
 * is valid up to one point and not beyond.
 */
export const limitBox = (from: Rect, to: Rect, valid: (r: Rect) => boolean): Rect => {
  if (valid(to)) return to;
  let lo = 0;
  let hi = 1;
  for (let i = 0; i < 20; i += 1) {
    const mid = (lo + hi) / 2;
    if (valid(lerpRect(from, to, mid))) lo = mid;
    else hi = mid;
  }
  return lerpRect(from, to, lo);
};

export interface ResizeOptions {
  /** Locked width : height, or null. */
  ratio: number | null;
  /** Resize about the box's centre (Alt). */
  fromCenter?: boolean;
  min?: number;
}

/**
 * Drag a handle of the crop box by (dx, dy). `hx`/`hy` say which edges the
 * handle moves (−1 left/top, 1 right/bottom, 0 neither). With a locked
 * ratio a corner keeps its opposite corner in place and an edge grows the
 * box evenly about its middle, as in Photoshop.
 */
export const resizeCropBox = (
  r: Rect,
  hx: -1 | 0 | 1,
  hy: -1 | 0 | 1,
  dx: number,
  dy: number,
  { ratio, fromCenter = false, min = MIN_CROP_MM }: ResizeOptions
): Rect => {
  let left = r.x;
  let top = r.y;
  let right = r.x + r.width;
  let bottom = r.y + r.height;
  const mid = rectCenter(r);

  if (hx === -1) left = Math.min(left + dx, right - min);
  if (hx === 1) right = Math.max(right + dx, left + min);
  if (hy === -1) top = Math.min(top + dy, bottom - min);
  if (hy === 1) bottom = Math.max(bottom + dy, top + min);
  if (fromCenter) {
    if (hx) {
      const half = Math.max(min / 2, hx === -1 ? mid.x - left : right - mid.x);
      left = mid.x - half;
      right = mid.x + half;
    }
    if (hy) {
      const half = Math.max(min / 2, hy === -1 ? mid.y - top : bottom - mid.y);
      top = mid.y - half;
      bottom = mid.y + half;
    }
  }
  if (!ratio || !(ratio > 0)) return { x: left, y: top, width: right - left, height: bottom - top };

  let w = right - left;
  let h = bottom - top;
  if (hx && hy) {
    // A corner: the side dragged further (for the ratio) leads.
    if (w / h > ratio) h = w / ratio;
    else w = h * ratio;
  } else if (hx) h = w / ratio;
  else w = h * ratio;
  if (w < min) {
    w = min;
    h = w / ratio;
  }
  if (h < min) {
    h = min;
    w = h * ratio;
  }
  // The fixed point: the centre, the opposite corner, or the middle of the opposite edge.
  const ax = fromCenter || !hx ? mid.x : hx === -1 ? r.x + r.width : r.x;
  const ay = fromCenter || !hy ? mid.y : hy === -1 ? r.y + r.height : r.y;
  const x = fromCenter || !hx ? ax - w / 2 : hx === -1 ? ax - w : ax;
  const y = fromCenter || !hy ? ay - h / 2 : hy === -1 ? ay - h : ay;
  return { x, y, width: w, height: h };
};

/** A new crop box dragged out from `a` to `b`, held to `ratio` if there is one. */
export const boxFromDrag = (a: Pt, b: Pt, ratio: number | null): Rect => {
  let w = Math.abs(b.x - a.x);
  let h = Math.abs(b.y - a.y);
  if (ratio && ratio > 0) {
    if (w / Math.max(h, 1e-9) > ratio) h = w / ratio;
    else w = h * ratio;
  }
  return { x: b.x < a.x ? a.x - w : a.x, y: b.y < a.y ? a.y - h : a.y, width: w, height: h };
};

/* -------------------------------------------------------------------------
 * Straighten
 * ---------------------------------------------------------------------- */

/** The furthest the content can be straightened either way, degrees. */
export const MAX_STRAIGHTEN = 45;

/**
 * How far to turn the content (degrees, clockwise) so a line drawn from `a`
 * to `b` becomes level — or upright, when it is nearer to vertical. Never
 * more than 45° either way.
 */
export const straightenAngle = (a: Pt, b: Pt): number => {
  if (Math.hypot(b.x - a.x, b.y - a.y) < 1e-6) return 0;
  let deg = (Math.atan2(b.y - a.y, b.x - a.x) * 180) / Math.PI;
  // Which way the line was drawn doesn't matter, and nor does which axis it is nearest.
  while (deg > 45) deg -= 90;
  while (deg <= -45) deg += 90;
  return r3(-deg);
};

export const clampAngle = (deg: number) => (Number.isFinite(deg) ? r3(Math.min(Math.max(deg, -MAX_STRAIGHTEN), MAX_STRAIGHTEN)) : 0);

/* -------------------------------------------------------------------------
 * The session
 * ---------------------------------------------------------------------- */

/** A canvas crop in progress, in the label's current millimetres. */
export interface CanvasCropDraft {
  box: Rect;
  /** How far the content is turned (straighten), degrees clockwise. */
  angle: number;
  /** What the content turns about. */
  pivot: Pt;
  /** The crop before it was straightened: what Straighten re-crops inside. */
  base: Rect;
}

export const labelRect = (design: Pick<LabelDesign, "width" | "height">): Rect => ({ x: 0, y: 0, width: design.width, height: design.height });

/** The crop a session starts from: `rect` (the whole label, usually), level. */
export const startDraft = (rect: Rect): CanvasCropDraft => ({ box: rect, angle: 0, pivot: rectCenter(rect), base: rect });

/** Whether applying the draft would change anything. */
export const draftChanges = (draft: CanvasCropDraft, design: Pick<LabelDesign, "width" | "height">) =>
  Math.abs(draft.angle) > 1e-4 || !sameRect(draft.box, labelRect(design));

/**
 * Set the straighten angle: the content turns about the middle of the crop
 * as it was before any straightening, and the box becomes the largest one
 * (of the locked ratio, or the crop's own proportions) that still shows no
 * empty corner.
 */
export const straightenDraft = (draft: CanvasCropDraft, angle: number, ratio: number | null, stage: Rect): CanvasCropDraft => {
  const next = clampAngle(angle);
  // Starting to straighten: remember the crop as it stands.
  const base = Math.abs(draft.angle) < 1e-4 ? draft.box : draft.base;
  const pivot = rectCenter(base);
  if (Math.abs(next) < 1e-4) return { box: fitRatio(base, ratio), angle: 0, pivot, base };
  const fitted = inscribedRect(base, next, ratio);
  // The base may sit against the stage's edge: never past it.
  const point: Rect = { x: pivot.x - MIN_CROP_MM / 2, y: pivot.y - MIN_CROP_MM / 2, width: MIN_CROP_MM, height: MIN_CROP_MM };
  const box = boxInStage(point, stage, next, pivot) ? limitBox(point, fitted, (r) => boxInStage(r, stage, next, pivot)) : fitted;
  return { box, angle: next, pivot, base };
};

/* -------------------------------------------------------------------------
 * Applying it
 * ---------------------------------------------------------------------- */

/** Where a point of the old label lands on the cropped one. */
export const cropMap = (draft: Pick<CanvasCropDraft, "box" | "angle" | "pivot">) => {
  const { box, angle, pivot } = draft;
  return (p: Pt): Pt => {
    const q = rotateAbout(p, pivot, angle);
    return { x: q.x - box.x, y: q.y - box.y };
  };
};

/** The other way: where a point of the cropped label came from on the old one. */
export const cropUnmap = (draft: Pick<CanvasCropDraft, "box" | "angle" | "pivot">) => {
  const { box, angle, pivot } = draft;
  return (p: Pt): Pt => rotateAbout({ x: p.x + box.x, y: p.y + box.y }, pivot, -angle);
};

const moveElement = (el: LabelElement, map: (p: Pt) => Pt, angle: number): LabelElement => {
  // A layer turns about its own centre, so turning the document is moving
  // that centre and adding the angle.
  const c = map({ x: el.x + el.width / 2, y: el.y + el.height / 2 });
  const x = r4(c.x - el.width / 2);
  const y = r4(c.y - el.height / 2);
  const rotation = angle ? normDeg(el.rotation + angle) : el.rotation;
  return x === el.x && y === el.y && rotation === el.rotation ? el : ({ ...el, x, y, rotation } as LabelElement);
};

/**
 * The design cropped to the draft: the label takes the box's size and
 * everything on it — layers, guides, saved paths — moves (and, straightened,
 * turns) to stay where it was in the picture. Nothing is deleted: what now
 * hangs over the edges is simply hidden by them. (Guides stay level; alpha
 * channels and the selection are pixels, moved by `cropGray`.) Annotations
 * and animation frames move with the artwork too.
 */
export const cropDesign = (design: LabelDesign, draft: Pick<CanvasCropDraft, "box" | "angle" | "pivot">): LabelDesign => {
  const map = cropMap(draft);
  const { box, angle } = draft;
  const elements = design.elements.map((el) => moveElement(el, map, angle));
  const next: LabelDesign = {
    ...design,
    width: r3(Math.max(MIN_CROP_MM, box.width)),
    height: r3(Math.max(MIN_CROP_MM, box.height)),
    elements,
  };
  if (design.annotations || design.animation) Object.assign(next, moveDesignExtras(design, map, design.elements, elements));
  if (design.guides?.length) {
    next.guides = design.guides.map(
      (g): Guide => ({ ...g, position: r3(g.position - (g.orientation === "vertical" ? box.x : box.y)) })
    );
  }
  if (design.slices?.length) {
    // Slices are rectangles on the label: they move with the artwork and keep to the new edges. (A straightened crop keeps them level, like guides.)
    const kept = cropSlices(design.slices, { x: box.x, y: box.y, width: next.width, height: next.height });
    if (kept.length) next.slices = kept;
    else delete next.slices;
  }
  if (design.paths?.length) {
    next.paths = design.paths.map((p) => ({ ...p, path: mapPath(p.path, (pt) => {
      const q = map(pt);
      return { x: r4(q.x), y: r4(q.y) };
    }) }));
  }
  return next;
};

/**
 * A grey picture laid over the old label (a selection, an alpha channel) as
 * it lies over the cropped one: every new pixel reads the old picture where
 * it came from. Outside the old label there is nothing: 0.
 */
export const cropGray = (
  data: Uint8ClampedArray,
  from: { width: number; height: number },
  /** The old label's size, mm. */
  fromMm: { width: number; height: number },
  to: SelectionSize,
  unmap: (p: Pt) => Pt
): Uint8ClampedArray => {
  const out = new Uint8ClampedArray(to.width * to.height);
  const sx = from.width / fromMm.width;
  const sy = from.height / fromMm.height;
  for (let y = 0; y < to.height; y += 1) {
    for (let x = 0; x < to.width; x += 1) {
      const p = unmap({ x: (x + 0.5) / to.pxPerMm, y: (y + 0.5) / to.pxPerMm });
      out[y * to.width + x] = Math.round(sampleGray(data, from.width, from.height, p.x * sx - 0.5, p.y * sy - 0.5));
    }
  }
  return out;
};

/** The pixel selection as it lies over the cropped label. */
export const cropSelection = (sel: Selection, to: SelectionSize, unmap: (p: Pt) => Pt): Selection =>
  withData(to, cropGray(sel.data, sel, { width: sel.width / sel.pxPerMm, height: sel.height / sel.pxPerMm }, to, unmap));
