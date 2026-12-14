/**
 * The working overlay: the Measure, Count and Note tools.
 *
 * Measurements, count markers and notes are kept on the design (so they are
 * saved, and undo works on them) but are not layers: the label never draws
 * them. The canvas shows them on top; a print or an export includes them
 * only when asked.
 *
 * Everything here is plain data and maths. What an annotation looks like is
 * worked out once, as a list of marks (`annotationMarks`), which the canvas
 * and the print sheet draw as SVG and an export draws on its canvas.
 */
import type { Annotations, CountMarker, LabelDesign, MeasureLine, NotePin, Unit } from "../../types";
import { asNumber, asString, isRecord } from "../sanitize";
import { fromMm, newId, round } from "../units";

export interface Pt {
  x: number;
  y: number;
}

export type AnnotationKind = "measure" | "count" | "note";

/** One annotation, by what it is and its id. */
export interface AnnotationRef {
  kind: AnnotationKind;
  id: string;
}

/** View ▸ Annotations. */
export interface AnnotationPrefs {
  show: boolean;
}

export const DEFAULT_ANNOTATION_PREFS: AnnotationPrefs = { show: true };

export const normalizeAnnotationPrefs = (value: unknown): AnnotationPrefs => ({
  show: isRecord(value) && typeof value.show === "boolean" ? value.show : DEFAULT_ANNOTATION_PREFS.show,
});

export const NO_ANNOTATIONS: Annotations = { measures: [], counts: [], notes: [] };

export const annotationsOf = (design: Pick<LabelDesign, "annotations">): Annotations => design.annotations ?? NO_ANNOTATIONS;

export const annotationCount = (a: Annotations): number => a.measures.length + a.counts.length + a.notes.length;

export const hasAnnotations = (design: Pick<LabelDesign, "annotations">): boolean => annotationCount(annotationsOf(design)) > 0;

/* ------------------------------------------------------------------ *
 * Reading saved annotations
 * ------------------------------------------------------------------ */

/** Annotations may sit off the label, but not absurdly far. */
const LIMIT_MM = 10000;
export const MAX_ANNOTATIONS = 2000;
export const MAX_NOTE_LENGTH = 2000;

const coord = (value: unknown): number | null => {
  const n = asNumber(value, Number.NaN);
  return Number.isFinite(n) ? round(Math.min(Math.max(n, -LIMIT_MM), LIMIT_MM), 3) : null;
};

const point = (value: unknown): Pt | null => {
  if (!isRecord(value)) return null;
  const x = coord(value.x);
  const y = coord(value.y);
  return x === null || y === null ? null : { x, y };
};

const idOf = (value: unknown) => (typeof value === "string" && value ? value.slice(0, 100) : newId());

/** Stored annotations, read defensively: broken entries are dropped. Null when there are none. */
export const normalizeAnnotations = (value: unknown): Annotations | null => {
  if (!isRecord(value)) return null;
  const list = (v: unknown) => (Array.isArray(v) ? v.slice(0, MAX_ANNOTATIONS).filter(isRecord) : []);
  const measures: MeasureLine[] = [];
  for (const raw of list(value.measures)) {
    const a = point(raw.a);
    const b = point(raw.b);
    if (!a || !b) continue;
    const c = point(raw.c);
    measures.push({ id: idOf(raw.id), a, b, ...(c ? { c } : {}) });
  }
  const counts: CountMarker[] = [];
  for (const raw of list(value.counts)) {
    const at = point(raw);
    if (at) counts.push({ id: idOf(raw.id), ...at });
  }
  const notes: NotePin[] = [];
  for (const raw of list(value.notes)) {
    const at = point(raw);
    if (at) notes.push({ id: idOf(raw.id), ...at, text: asString(raw.text, "", MAX_NOTE_LENGTH) });
  }
  const out = { measures, counts, notes };
  return annotationCount(out) ? out : null;
};

/* ------------------------------------------------------------------ *
 * Editing
 * ------------------------------------------------------------------ */

export const removeAnnotation = (a: Annotations, ref: AnnotationRef): Annotations =>
  ref.kind === "measure"
    ? { ...a, measures: a.measures.filter((m) => m.id !== ref.id) }
    : ref.kind === "count"
      ? { ...a, counts: a.counts.filter((c) => c.id !== ref.id) }
      : { ...a, notes: a.notes.filter((n) => n.id !== ref.id) };

/** Every annotation of one kind gone, or (`"all"`) every annotation. */
export const clearAnnotations = (a: Annotations, kind: AnnotationKind | "all"): Annotations => ({
  measures: kind === "measure" || kind === "all" ? [] : a.measures,
  counts: kind === "count" || kind === "all" ? [] : a.counts,
  notes: kind === "note" || kind === "all" ? [] : a.notes,
});

export const hasAnnotation = (a: Annotations, ref: AnnotationRef | null): boolean =>
  !!ref &&
  (ref.kind === "measure" ? a.measures : ref.kind === "count" ? a.counts : a.notes).some((x: { id: string }) => x.id === ref.id);

/* ------------------------------------------------------------------ *
 * Measuring
 * ------------------------------------------------------------------ */

export const distance = (a: Pt, b: Pt): number => Math.hypot(b.x - a.x, b.y - a.y);

/**
 * The angle of the line from `a` to `b`, in degrees from the horizontal:
 * anticlockwise is positive, as on a protractor, from -180 (exclusive) to 180.
 */
export const lineAngle = (a: Pt, b: Pt): number => {
  if (a.x === b.x && a.y === b.y) return 0;
  // Screen y runs down; angles are read with y up.
  const deg = (Math.atan2(a.y - b.y, b.x - a.x) * 180) / Math.PI;
  return deg === -180 ? 180 : deg;
};

/** The angle at `vertex` between the lines to `b` and to `c`: 0 to 180 degrees. */
export const angleBetween = (vertex: Pt, b: Pt, c: Pt): number => {
  const ux = b.x - vertex.x;
  const uy = b.y - vertex.y;
  const vx = c.x - vertex.x;
  const vy = c.y - vertex.y;
  const lu = Math.hypot(ux, uy);
  const lv = Math.hypot(vx, vy);
  if (lu === 0 || lv === 0) return 0;
  return (Math.acos(Math.min(1, Math.max(-1, (ux * vx + uy * vy) / (lu * lv)))) * 180) / Math.PI;
};

export interface MeasureReadout {
  /** mm, a to b. */
  length: number;
  /** Degrees from the horizontal, anticlockwise positive. */
  angle: number;
  /** mm across and down, unsigned. */
  width: number;
  height: number;
  /** With a second segment: its length (mm) and the angle between the two. */
  length2?: number;
  between?: number;
}

export const measureReadout = (m: MeasureLine): MeasureReadout => ({
  length: distance(m.a, m.b),
  angle: lineAngle(m.a, m.b),
  width: Math.abs(m.b.x - m.a.x),
  height: Math.abs(m.b.y - m.a.y),
  ...(m.c ? { length2: distance(m.a, m.c), between: angleBetween(m.a, m.b, m.c) } : {}),
});

/** A length in the design's unit: "42.5 mm", "4.25 cm". */
export const formatLength = (mm: number, unit: Unit): string => `${round(fromMm(mm, unit), unit === "cm" ? 3 : 2)} ${unit}`;

export const formatAngle = (deg: number): string => `${round(deg, 1) || 0}°`;

/** `p` moved onto the nearest multiple of 45° from `anchor`, as far along it as `p` reaches. */
export const constrainAngle = (anchor: Pt, p: Pt): Pt => {
  const dx = p.x - anchor.x;
  const dy = p.y - anchor.y;
  if (dx === 0 && dy === 0) return p;
  const step = Math.PI / 4;
  const angle = Math.round(Math.atan2(dy, dx) / step) * step;
  const ux = Math.cos(angle);
  const uy = Math.sin(angle);
  const along = dx * ux + dy * uy;
  return { x: round(anchor.x + ux * along, 3), y: round(anchor.y + uy * along, 3) };
};

/** What a measurement's points snap to. */
export interface PointSnap {
  /** Vertical and horizontal lines (guides, the label's edges and centre), mm. */
  xs: number[];
  ys: number[];
  /** How close counts, mm. */
  tol: number;
  /** The grid's spacing, mm; 0 when Snap to grid is off. */
  grid: number;
}

const snapAxis = (v: number, lines: number[], tol: number, grid: number): number => {
  let best: number | null = null;
  for (const l of lines) {
    if (Math.abs(l - v) <= tol && (best === null || Math.abs(l - v) < Math.abs(best - v))) best = l;
  }
  if (best !== null) return best;
  return grid > 0 ? Math.round(v / grid) * grid : v;
};

/** A point pulled onto a nearby guide or label edge on each axis, else onto the grid. */
export const snapPoint = (p: Pt, snap: PointSnap | null): Pt =>
  snap
    ? { x: round(snapAxis(p.x, snap.xs, snap.tol, snap.grid), 3), y: round(snapAxis(p.y, snap.ys, snap.tol, snap.grid), 3) }
    : { x: round(p.x, 3), y: round(p.y, 3) };

/* ------------------------------------------------------------------ *
 * What they look like
 * ------------------------------------------------------------------ */

/** Sizes of the marks, in screen px at 100 % (they do not grow with zoom). */
export const MARK = {
  /** Count marker radius. */
  count: 9,
  /** Note pin: half its side. */
  note: 8,
  /** Measurement end point radius. */
  end: 2.5,
  /** The angle arc's radius. */
  arc: 18,
  font: 11,
  /** Line height of note text beside its pin. */
  lineHeight: 14,
} as const;

export const MARK_COLORS = {
  measure: "#d6177f",
  count: "#0b6bcb",
  note: "#ffd43b",
  ink: "#16181d",
  halo: "#ffffff",
} as const;

/**
 * One thing to draw. Positions (`at`, `a`, `b`) are label mm; offsets and
 * sizes are mark px (see `MARK`), so marks keep their size at any zoom.
 */
export type Mark =
  | { kind: "line"; a: Pt; b: Pt }
  | { kind: "end"; at: Pt }
  /** Part of a circle round `at`, from angle `from` to `to` (radians, y down), the short way. */
  | { kind: "arc"; at: Pt; from: number; to: number }
  /** Text centred `dx`, `dy` px from `at`. */
  | { kind: "label"; at: Pt; dx: number; dy: number; text: string }
  | { kind: "count"; id: string; at: Pt; text: string }
  /** A note's pin; `lines` is its text, wrapped, when the text is to be shown beside it. */
  | { kind: "note"; id: string; at: Pt; lines: string[] };

/** Roughly how wide `text` draws, px: enough to keep a label clear of its line. */
const textWidth = (text: string) => text.length * MARK.font * 0.55;

/** A label beside the middle of a segment, on the side that faces up. */
const segmentLabel = (a: Pt, b: Pt, text: string): Mark => {
  const len = distance(a, b) || 1;
  let nx = (b.y - a.y) / len;
  let ny = -(b.x - a.x) / len;
  if (ny > 0 || (ny === 0 && nx < 0)) {
    nx = -nx;
    ny = -ny;
  }
  // Far enough out that the text's box (not just its centre) clears the line.
  const out = 6 + Math.abs(nx) * (textWidth(text) / 2) + Math.abs(ny) * (MARK.font / 2);
  return { kind: "label", at: { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 }, dx: nx * out, dy: ny * out, text };
};

/** The difference between two angles, from -π (exclusive) to π. */
export const sweepOf = (from: number, to: number): number => {
  let d = (to - from) % (2 * Math.PI);
  if (d > Math.PI) d -= 2 * Math.PI;
  if (d <= -Math.PI) d += 2 * Math.PI;
  return d;
};

const measureMarks = (m: MeasureLine, unit: Unit): Mark[] => {
  const r = measureReadout(m);
  const marks: Mark[] = [{ kind: "line", a: m.a, b: m.b }];
  if (!m.c) {
    marks.push({ kind: "end", at: m.a }, { kind: "end", at: m.b });
    if (r.length > 0) marks.push(segmentLabel(m.a, m.b, `${formatLength(r.length, unit)} · ${formatAngle(r.angle)}`));
    return marks;
  }
  marks.push({ kind: "line", a: m.a, b: m.c }, { kind: "end", at: m.a }, { kind: "end", at: m.b }, { kind: "end", at: m.c });
  if (r.length > 0) marks.push(segmentLabel(m.a, m.b, formatLength(r.length, unit)));
  if (r.length2) marks.push(segmentLabel(m.a, m.c, formatLength(r.length2, unit)));
  if (r.length > 0 && r.length2) {
    const from = Math.atan2(m.b.y - m.a.y, m.b.x - m.a.x);
    const to = Math.atan2(m.c.y - m.a.y, m.c.x - m.a.x);
    const mid = from + sweepOf(from, to) / 2;
    const text = formatAngle(r.between ?? 0);
    const out = MARK.arc + 6 + Math.abs(Math.cos(mid)) * (textWidth(text) / 2) + Math.abs(Math.sin(mid)) * (MARK.font / 2);
    marks.push({ kind: "arc", at: m.a, from, to }, { kind: "label", at: m.a, dx: Math.cos(mid) * out, dy: Math.sin(mid) * out, text });
  }
  return marks;
};

/** Note text broken into lines of at most `width` characters, at most `maxLines` of them. */
export const wrapNote = (text: string, width = 34, maxLines = 6): string[] => {
  const lines: string[] = [];
  for (const para of text.split(/\r?\n/)) {
    let line = "";
    for (const word of para.split(/\s+/).filter(Boolean)) {
      let w = word;
      while (w.length > width) {
        if (line) {
          lines.push(line);
          line = "";
        }
        lines.push(w.slice(0, width));
        w = w.slice(width);
      }
      if (!line) line = w;
      else if (line.length + 1 + w.length <= width) line += ` ${w}`;
      else {
        lines.push(line);
        line = w;
      }
    }
    if (line) lines.push(line);
  }
  if (lines.length <= maxLines) return lines;
  const kept = lines.slice(0, maxLines);
  kept[maxLines - 1] = `${kept[maxLines - 1].slice(0, width - 1)}…`;
  return kept;
};

/**
 * Everything to draw for these annotations, bottom first. `noteText` writes
 * each note's text beside its pin — for paper and exports, where a pin
 * cannot be clicked open.
 */
export const annotationMarks = (a: Annotations, unit: Unit, opts: { noteText?: boolean } = {}): Mark[] => [
  ...a.measures.flatMap((m) => measureMarks(m, unit)),
  ...a.counts.map((c, i): Mark => ({ kind: "count", id: c.id, at: { x: c.x, y: c.y }, text: String(i + 1) })),
  ...a.notes.map((n): Mark => ({ kind: "note", id: n.id, at: { x: n.x, y: n.y }, lines: opts.noteText ? wrapNote(n.text) : [] })),
];
