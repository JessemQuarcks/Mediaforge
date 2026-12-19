/**
 * Dielines: where a label is cut out of its sheet or web.
 *
 * A dieline is a path of the Paths panel marked as one (`DesignPath.dieline`),
 * so it is made the way any path is — traced from a shape or a selection, or
 * drawn with the pen — and edited with the same tools. What the mark adds is
 * what a finisher needs: a spot colour of its own, named as the press or the
 * cutter expects ("CutContour"), a hairline that overprints, and how far the
 * artwork has to run past the cut (the bleed).
 *
 * It is never part of the artwork: the rasteriser doesn't know it, so no
 * picture of the label, no process plate and no ink's plate carries it. The
 * canvas shows it as an overlay (View ▸ Dielines); a PDF and an SVG carry it
 * as a stroked path in its spot colour, over everything else (see
 * `dieline/pdf.ts`, `vector/svg.ts`).
 */
import type { DesignPath, Dieline, LabelDesign, VectorPath } from "../../types";
import { isRecord } from "../sanitize";
import { clonePath, pathBounds } from "../paths/bezier";
import { newId } from "../units";
import { tr } from "../../i18n";

/* -------------------------------------------------------------------------
 * Names and defaults
 * ---------------------------------------------------------------------- */

/**
 * The separation names finishing equipment looks for. They are matched to
 * the letter by a RIP, so they are offered as they are, never translated.
 */
// i18n-ignore: spot colour names, as presses and cutters know them.
export const DIELINE_NAMES: string[] = ["CutContour", "Dieline", "KissCut", "Thru-cut", "PerfCutContour", "Crease"];

export const MM_PER_POINT = 25.4 / 72;

export const MIN_DIELINE_WIDTH = 0.01;
export const MAX_DIELINE_WIDTH = 2;
export const MAX_BLEED = 25;

/** 100 % magenta, a quarter-point hairline, overprinting, with the bleed labels are usually given. */
export const DEFAULT_DIELINE: Dieline = {
  name: DIELINE_NAMES[0],
  color: "#ff00ff",
  width: Math.round(0.25 * MM_PER_POINT * 10000) / 10000,
  bleed: 2,
};

const HEX6 = /^#[0-9a-f]{6}$/i;

/** A separation's name as it can be written: no control characters, not too long, never empty. */
export const dielineName = (value: unknown): string => {
  // eslint-disable-next-line no-control-regex
  const name = typeof value === "string" ? value.replace(/[\u0000-\u001f\u007f]/g, "").trim().slice(0, 80).trim() : "";
  return name || DEFAULT_DIELINE.name;
};

const clampNumber = (value: unknown, min: number, max: number, fallback: number) =>
  typeof value === "number" && Number.isFinite(value) ? Math.min(max, Math.max(min, value)) : fallback;

/** A dieline's settings read from a save, or made from a form: every field within what can be written. Null for what isn't one. */
export const normalizeDieline = (value: unknown): Dieline | null => {
  if (!isRecord(value)) return null;
  const bleed = Math.round(clampNumber(value.bleed, 0, MAX_BLEED, 0) * 1000) / 1000;
  return {
    name: dielineName(value.name),
    color: typeof value.color === "string" && HEX6.test(value.color) ? value.color.toLowerCase() : DEFAULT_DIELINE.color,
    width: Math.round(clampNumber(value.width, MIN_DIELINE_WIDTH, MAX_DIELINE_WIDTH, DEFAULT_DIELINE.width) * 10000) / 10000,
    ...(value.overprint === false ? { overprint: false } : {}),
    ...(bleed > 0 ? { bleed } : {}),
  };
};

export const dielineOverprints = (dieline: Pick<Dieline, "overprint">): boolean => dieline.overprint !== false;

export const bleedOf = (dieline: Pick<Dieline, "bleed">): number => dieline.bleed ?? 0;

/** What makes two dielines one separation: their name, as a RIP compares it. */
export const dielineKey = (dieline: Pick<Dieline, "name">): string => dieline.name.trim().toLowerCase();

/**
 * The process colour that stands in for the spot colour where a device has
 * no such separation (C M Y K, 0–1): a PDF's alternate. Worked out plainly,
 * so that the usual pure magenta is exactly 0 1 0 0.
 */
export const dielineAlternate = (color: string): [number, number, number, number] => {
  const n = HEX6.test(color) ? parseInt(color.slice(1), 16) : 0xff00ff;
  const r = (n >> 16) / 255;
  const g = ((n >> 8) & 255) / 255;
  const b = (n & 255) / 255;
  const k = 1 - Math.max(r, g, b);
  if (k >= 1) return [0, 0, 0, 1];
  const part = (v: number) => Math.round(((1 - v - k) / (1 - k)) * 1000) / 1000;
  return [part(r), part(g), part(b), Math.round(k * 1000) / 1000];
};

/* -------------------------------------------------------------------------
 * The design's dielines
 * ---------------------------------------------------------------------- */

export type DielinePath = DesignPath & { dieline: Dieline };

/** Whether a path has anything to cut along: a component of at least two anchors. */
const drawable = (path: VectorPath) => path.subpaths.some((sp) => sp.points.length > 1);

export const isDieline = (path: DesignPath): path is DielinePath => !!path.dieline && !path.work;

/** The design's dielines that have a line to them, in the order of the Paths panel. */
export const dielinesOf = (design: Pick<LabelDesign, "paths">): DielinePath[] => (design.paths ?? []).filter((p): p is DielinePath => isDieline(p) && drawable(p.path));

export const hasDielines = (design: Pick<LabelDesign, "paths">): boolean => dielinesOf(design).length > 0;

/** A dieline as it is drawn anywhere: its line, in millimetres on whatever it is drawn on, and how. */
export interface DielineStroke {
  name: string;
  color: string;
  /** mm. */
  width: number;
  overprint: boolean;
  /** How far the artwork runs past it, mm: nothing a line shows, but said where the format has a place for it. */
  bleed: number;
  path: VectorPath;
}

/** The components worth drawing: one anchor alone is no line. */
const lines = (path: VectorPath): VectorPath => ({ subpaths: path.subpaths.filter((sp) => sp.points.length > 1) });

export const dielineStrokes = (design: Pick<LabelDesign, "paths">): DielineStroke[] =>
  dielinesOf(design).map((p) => ({ name: p.dieline.name, color: p.dieline.color, width: p.dieline.width, overprint: dielineOverprints(p.dieline), bleed: bleedOf(p.dieline), path: lines(p.path) }));

/** The separations the design's dielines make, one per name, in the order first met. */
export const dielineSeparations = (designs: readonly Pick<LabelDesign, "paths">[]): Dieline[] => {
  const seen = new Map<string, Dieline>();
  for (const design of designs) for (const p of dielinesOf(design)) if (!seen.has(dielineKey(p.dieline))) seen.set(dielineKey(p.dieline), p.dieline);
  return [...seen.values()];
};

/* -------------------------------------------------------------------------
 * Marking paths
 * ---------------------------------------------------------------------- */

const withPaths = (design: LabelDesign, paths: DesignPath[]): LabelDesign => {
  const { paths: _old, ...rest } = design;
  void _old;
  return paths.length ? { ...rest, paths } : (rest as LabelDesign);
};

/** The settings a new dieline of this design starts with: those of the one it already has, else the defaults. */
export const nextDieline = (design: Pick<LabelDesign, "paths">): Dieline => {
  const last = (design.paths ?? []).filter(isDieline).pop();
  return last ? { ...last.dieline } : { ...DEFAULT_DIELINE };
};

/**
 * The design with a path marked as a dieline (or, with null, an ordinary
 * path again). Marking the Work Path saves it: a dieline is kept.
 */
export const setDieline = (design: LabelDesign, pathId: string, dieline: Dieline | null, savedName?: string): LabelDesign => {
  const paths = design.paths ?? [];
  if (!paths.some((p) => p.id === pathId)) return design;
  const settings = dieline ? normalizeDieline(dieline) : null;
  return withPaths(
    design,
    paths.map((p) => {
      if (p.id !== pathId) return p;
      const { dieline: _was, work, ...plain } = p;
      void _was;
      if (!settings) return work ? { ...plain, work } : plain;
      return { ...plain, ...(work && savedName ? { name: savedName } : {}), dieline: settings };
    })
  );
};

/** A name like "Dieline 2" no path of the design has yet. */
export const nextDielinePathName = (design: Pick<LabelDesign, "paths">): string => {
  const used = new Set((design.paths ?? []).map((p) => p.name));
  const base = tr("dieline.model.dieline");
  if (!used.has(base)) return base;
  for (let i = 2; ; i += 1) if (!used.has(`${base} ${i}`)) return `${base} ${i}`;
};

/** The design with a new dieline along `path` (label mm), and the new path's id. */
export const addDieline = (design: LabelDesign, path: VectorPath, dieline: Dieline = nextDieline(design), id: string = newId()): { design: LabelDesign; id: string } => {
  const entry: DesignPath = { id, name: nextDielinePathName(design), path: clonePath(path), dieline: normalizeDieline(dieline) ?? { ...DEFAULT_DIELINE } };
  return { design: withPaths(design, [...(design.paths ?? []), entry]), id };
};

/* -------------------------------------------------------------------------
 * Trim and bleed
 * ---------------------------------------------------------------------- */

export interface Box {
  x: number;
  y: number;
  width: number;
  height: number;
}

const union = (boxes: Box[]): Box | null => {
  if (!boxes.length) return null;
  const x0 = Math.min(...boxes.map((b) => b.x));
  const y0 = Math.min(...boxes.map((b) => b.y));
  const x1 = Math.max(...boxes.map((b) => b.x + b.width));
  const y1 = Math.max(...boxes.map((b) => b.y + b.height));
  return { x: x0, y: y0, width: x1 - x0, height: y1 - y0 };
};

const r3 = (n: number) => Math.round(n * 1000) / 1000;

/** The box the dielines cut the label down to (label mm): a PDF's trim box. Null without a dieline. */
export const trimBox = (design: Pick<LabelDesign, "paths">): Box | null =>
  union(dielinesOf(design).flatMap((p) => pathBounds(lines(p.path)) ?? []));

/** The trim box grown by each dieline's bleed: where the artwork has to reach. Null without a dieline. */
export const bleedBox = (design: Pick<LabelDesign, "paths">): Box | null =>
  union(
    dielinesOf(design).flatMap((p) => {
      const b = pathBounds(lines(p.path));
      const by = bleedOf(p.dieline);
      return b ? [{ x: b.x - by, y: b.y - by, width: b.width + by * 2, height: b.height + by * 2 }] : [];
    })
  );

/** A box cut down to a page of this size; null when nothing of it is on the page. */
export const clipBox = (box: Box, width: number, height: number): Box | null => {
  const x0 = Math.max(0, box.x);
  const y0 = Math.max(0, box.y);
  const x1 = Math.min(width, box.x + box.width);
  const y1 = Math.min(height, box.y + box.height);
  return x1 - x0 > 1e-6 && y1 - y0 > 1e-6 ? { x: r3(x0), y: r3(y0), width: r3(x1 - x0), height: r3(y1 - y0) } : null;
};

export interface Overrun {
  left: number;
  top: number;
  right: number;
  bottom: number;
}

/**
 * How far the bleed runs off the label on each side, mm: the label is all
 * the artwork there is, so past its edge there is nothing to bleed. Null
 * when the label holds all of it (or there is no dieline).
 */
export const bleedOverrun = (design: Pick<LabelDesign, "paths" | "width" | "height">): Overrun | null => {
  const box = bleedBox(design);
  if (!box) return null;
  const over: Overrun = {
    left: r3(Math.max(0, -box.x)),
    top: r3(Math.max(0, -box.y)),
    right: r3(Math.max(0, box.x + box.width - design.width)),
    bottom: r3(Math.max(0, box.y + box.height - design.height)),
  };
  return over.left > 0.001 || over.top > 0.001 || over.right > 0.001 || over.bottom > 0.001 ? over : null;
};

/* -------------------------------------------------------------------------
 * What a finisher would send back
 * ---------------------------------------------------------------------- */

// i18n-ignore: the process separations' names, and the two a PDF keeps for itself.
const RESERVED = new Set(["cyan", "magenta", "yellow", "black", "all", "none"]);

/** What is wrong with one dieline, as sentences; none when it is fit to cut. */
export const dielineProblems = (design: Pick<LabelDesign, "paths" | "spotInks" | "width" | "height">, path: DielinePath): string[] => {
  const out: string[] = [];
  const key = dielineKey(path.dieline);
  if (RESERVED.has(key)) out.push(tr("dieline.model.nameIsAProcessPlate", { name: path.dieline.name }));
  else if ((design.spotInks ?? []).some((ink) => ink.name.trim().toLowerCase() === key)) out.push(tr("dieline.model.nameIsAlsoASpotInk", { name: path.dieline.name }));
  if (lines(path.path).subpaths.some((sp) => !sp.closed)) out.push(tr("dieline.model.thePathIsOpen"));
  const b = pathBounds(lines(path.path));
  if (b && (b.x < -0.001 || b.y < -0.001 || b.x + b.width > design.width + 0.001 || b.y + b.height > design.height + 0.001)) out.push(tr("dieline.model.theCutRunsOffTheLabel"));
  else if (b && bleedOf(path.dieline) > 0) {
    const by = bleedOf(path.dieline);
    const short = Math.max(by - b.x, by - b.y, b.x + b.width + by - design.width, b.y + b.height + by - design.height);
    if (short > 0.001) out.push(tr("dieline.model.theBleedRunsOffTheLabel", { amount: r3(Math.min(short, by)) }));
  }
  return out;
};

/* -------------------------------------------------------------------------
 * View ▸ Dielines
 * ---------------------------------------------------------------------- */

export interface DielinePrefs {
  /** Show the dielines (and their bleed) over the canvas. */
  show: boolean;
}

export const DEFAULT_DIELINE_PREFS: DielinePrefs = { show: true };

export const normalizeDielinePrefs = (value: unknown): DielinePrefs => ({
  show: isRecord(value) && typeof value.show === "boolean" ? value.show : DEFAULT_DIELINE_PREFS.show,
});
