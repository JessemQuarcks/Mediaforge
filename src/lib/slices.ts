/**
 * Slices: rectangles that cut a design into separate pictures on export —
 * one wide layout exported as the slides of a carousel, say.
 *
 * Slices are kept on the design (so they are saved and undo works on them)
 * but are not layers: the label never draws them. The Slice tool draws and
 * edits them; File ▸ Export image or PDF… writes one image (or one PDF page)
 * per slice.
 *
 * Slices are numbered in reading order — top to bottom, left to right — from
 * where they are, not from when they were drawn, so the slides of a
 * carousel come out in the order they are laid out. Plain data and maths.
 */
import type { Guide, LabelDesign, Slice } from "../types";
import { asNumber, asString, isRecord } from "./sanitize";
import { newId, round } from "./units";

export const MAX_SLICES = 200;
/** The smallest slice side, mm. */
export const MIN_SLICE_MM = 1;
export const SLICE_NAME_MAX = 60;

/** View ▸ Slices. */
export interface SlicePrefs {
  show: boolean;
}

export const DEFAULT_SLICE_PREFS: SlicePrefs = { show: true };

export const normalizeSlicePrefs = (value: unknown): SlicePrefs => ({
  show: isRecord(value) && typeof value.show === "boolean" ? value.show : DEFAULT_SLICE_PREFS.show,
});

const NONE: Slice[] = [];

export const slicesOf = (design: Pick<LabelDesign, "slices">): Slice[] => design.slices ?? NONE;

/** The design with these slices (none: the field is left off, so older saves round-trip unchanged). */
export const withSlices = (design: LabelDesign, slices: Slice[]): LabelDesign => {
  const { slices: _old, ...rest } = design;
  void _old;
  return slices.length ? { ...rest, slices } : rest;
};

const r3 = (n: number) => round(n, 3);

/** A rectangle kept on the label, at least MIN_SLICE_MM a side (or the label's side, if smaller). */
export const clampToLabel = (r: { x: number; y: number; width: number; height: number }, label: { width: number; height: number }) => {
  const axis = (start: number, size: number, extent: number) => {
    const min = Math.min(MIN_SLICE_MM, extent);
    let a = Math.min(Math.max(start, 0), extent);
    let b = Math.min(Math.max(start + size, 0), extent);
    if (b - a < min) {
      // Too thin once on the label: grow it back from the side that has room.
      if (a + min <= extent) b = a + min;
      else a = Math.max(0, b - min);
    }
    return [r3(a), r3(b - a)];
  };
  const [x, width] = axis(r.x, r.width, label.width);
  const [y, height] = axis(r.y, r.height, label.height);
  return { x, y, width, height };
};

/* ------------------------------------------------------------------ *
 * Order and names
 * ------------------------------------------------------------------ */

/**
 * The slices in reading order: by rows, top to bottom, and left to right in
 * a row. Slices whose tops are within a quarter of the shorter one's height
 * are on the same row — so a row stays a row when drawn by hand a hair out
 * of line.
 */
export const readingOrder = (slices: Slice[]): Slice[] => {
  const rows: Slice[][] = [];
  for (const s of [...slices].sort((a, b) => a.y - b.y || a.x - b.x)) {
    const row = rows[rows.length - 1];
    const lead = row?.[0];
    if (lead && Math.abs(s.y - lead.y) <= Math.min(lead.height, s.height) / 4) row.push(s);
    else rows.push([s]);
  }
  return rows.flatMap((row) => row.sort((a, b) => a.x - b.x || a.y - b.y));
};

/** How a slice's number is written: 01, 02… (three digits past 99). */
export const sliceNumber = (index: number, count: number) => String(index + 1).padStart(Math.max(2, String(count).length), "0");

/** What a slice is called: its own name, else its number. */
export const sliceLabel = (slice: Slice, index: number, count: number) => slice.name || sliceNumber(index, count);

export const cleanSliceName = (v: unknown): string =>
  typeof v === "string"
    ? v
        // Control characters and the characters file systems refuse.
        // eslint-disable-next-line no-control-regex
        .replace(/[\u0000-\u001f\u007f\\/:*?"<>|]/g, " ")
        .replace(/\s+/g, " ")
        .trim()
        .slice(0, SLICE_NAME_MAX)
        .trim()
    : "";

/* ------------------------------------------------------------------ *
 * Making slices
 * ------------------------------------------------------------------ */

const edges = (start: number, size: number, parts: number) => Array.from({ length: parts + 1 }, (_, i) => r3(start + (size * i) / parts));

/**
 * `rect` cut into `across` × `down` equal pieces, in reading order. Each
 * piece starts exactly where the one before it ends, so the pieces tile the
 * rectangle with no gap or overlap — across a carousel's slides, artwork
 * that runs over a cut lines up.
 */
export const divideRect = (rect: { x: number; y: number; width: number; height: number }, across: number, down: number): Slice[] => {
  const a = Math.max(1, Math.min(50, Math.round(across)));
  const d = Math.max(1, Math.min(50, Math.round(down)));
  const xs = edges(rect.x, rect.width, a);
  const ys = edges(rect.y, rect.height, d);
  const out: Slice[] = [];
  for (let j = 0; j < d; j += 1) {
    for (let i = 0; i < a; i += 1) {
      out.push({ id: newId(), x: xs[i], y: ys[j], width: r3(xs[i + 1] - xs[i]), height: r3(ys[j + 1] - ys[j]) });
    }
  }
  return out;
};

/**
 * Divide the slice `id` into pieces, or — with no id — the whole label,
 * replacing every slice there is. A divided slice's name carries on as
 * "name 1", "name 2"…
 */
export const divideSlices = (design: LabelDesign, id: string | null, across: number, down: number): Slice[] => {
  const slices = slicesOf(design);
  const target = id ? slices.find((s) => s.id === id) : undefined;
  if (!target) return divideRect({ x: 0, y: 0, width: design.width, height: design.height }, across, down).slice(0, MAX_SLICES);
  const pieces = divideRect(target, across, down).map((p, i) => (target.name ? { ...p, name: cleanSliceName(`${target.name} ${i + 1}`) } : p));
  const at = slices.indexOf(target);
  return [...slices.slice(0, at), ...pieces, ...slices.slice(at + 1)].slice(0, MAX_SLICES);
};

/**
 * Slices from the guides: the label cut along every guide that crosses it,
 * one slice to each cell. Null when no guide crosses the label.
 */
export const slicesFromGuides = (design: Pick<LabelDesign, "width" | "height" | "guides">): Slice[] | null => {
  const cuts = (orientation: Guide["orientation"], extent: number) => {
    const inside = (design.guides ?? [])
      .filter((g) => g.orientation === orientation && g.position > MIN_SLICE_MM / 2 && g.position < extent - MIN_SLICE_MM / 2)
      .map((g) => r3(g.position));
    // Guides closer together than a slice can be are one cut.
    const sorted = [...new Set([0, ...inside, r3(extent)])].sort((a, b) => a - b);
    return sorted.filter((v, i) => i === 0 || i === sorted.length - 1 || v - sorted[i - 1] >= MIN_SLICE_MM);
  };
  const xs = cuts("vertical", design.width);
  const ys = cuts("horizontal", design.height);
  if (xs.length <= 2 && ys.length <= 2) return null;
  const out: Slice[] = [];
  for (let j = 0; j + 1 < ys.length; j += 1) {
    for (let i = 0; i + 1 < xs.length; i += 1) {
      out.push({ id: newId(), x: xs[i], y: ys[j], width: r3(xs[i + 1] - xs[i]), height: r3(ys[j + 1] - ys[j]) });
    }
  }
  return out.slice(0, MAX_SLICES);
};

/* ------------------------------------------------------------------ *
 * Moving with the label
 * ------------------------------------------------------------------ */

/** Slices after the label was cropped to `box` (mm, on the old label): they move with the artwork, and are kept on the new label. */
export const cropSlices = (slices: Slice[], box: { x: number; y: number; width: number; height: number }): Slice[] =>
  slices.flatMap((s) => {
    const x0 = Math.max(s.x - box.x, 0);
    const y0 = Math.max(s.y - box.y, 0);
    const x1 = Math.min(s.x + s.width - box.x, box.width);
    const y1 = Math.min(s.y + s.height - box.y, box.height);
    // Cropped away altogether: gone.
    if (x1 - x0 < MIN_SLICE_MM / 2 || y1 - y0 < MIN_SLICE_MM / 2) return [];
    return [{ ...s, ...clampToLabel({ x: x0, y: y0, width: x1 - x0, height: y1 - y0 }, box) }];
  });

/* ------------------------------------------------------------------ *
 * Reading saved slices
 * ------------------------------------------------------------------ */

/** Stored slices, read defensively: broken entries are dropped, the rest kept on the label. */
export const normalizeSlices = (value: unknown, label: { width: number; height: number }): Slice[] => {
  if (!Array.isArray(value)) return [];
  const seen = new Set<string>();
  const out: Slice[] = [];
  for (const raw of value) {
    if (out.length >= MAX_SLICES) break;
    if (!isRecord(raw)) continue;
    const [x, y, width, height] = [raw.x, raw.y, raw.width, raw.height].map((v) => asNumber(v, Number.NaN));
    if (![x, y, width, height].every(Number.isFinite) || width <= 0 || height <= 0) continue;
    // Wholly off the label: nothing to export.
    if (x >= label.width || y >= label.height || x + width <= 0 || y + height <= 0) continue;
    let id = asString(raw.id, "", 100) || newId();
    if (seen.has(id)) id = newId();
    seen.add(id);
    const name = cleanSliceName(raw.name);
    out.push({ id, ...(name ? { name } : {}), ...clampToLabel({ x, y, width, height }, label) });
  }
  return out;
};
