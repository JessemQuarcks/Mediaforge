/**
 * Image ▸ Mode ▸ Duotone: the design printed as a greyscale picture in one
 * to four inks — a monotone, duotone, tritone or quadtone — as a press has
 * always made a photograph richer than black alone can.
 *
 * Each ink is a process ink or one of the design's spot inks (see
 * `spots/inks.ts`), with a curve saying how much of it prints for each grey:
 * typically black carries the shadows and the colour the midtones. The
 * inks are real: every one is a plate in separations and a named colorant
 * in a press PDF (see `spots/plates.ts`, `export/render.ts` and
 * `vector/pdf.ts`), and nothing prints in any other ink. What the canvas
 * shows is those plates, laid over each other as the separations preview
 * lays them.
 *
 * Layers put in a spot ink of their own (a varnish, a solid logo colour)
 * keep it: the duotone is what would otherwise be process colour.
 */
import type { ColorMode, CurvePoint, Duotone, DuotoneInk, LabelDesign, ProcessInkName, SpotInk, SpotInkKind } from "../../types";
import { curveFn } from "../adjustments";
import { addInk, findInk, inkKey, inksOf } from "../spots/inks";
import { PROCESS_SCREEN, layInk } from "../spots/screen";
import { newId } from "../units";
import { tr } from "../../i18n";

export const MAX_DUOTONE_INKS = 4;
/** As Curves allows. */
export const MAX_CURVE_POINTS = 14;

export const PROCESS_INK_NAMES: ProcessInkName[] = ["cyan", "magenta", "yellow", "black"];

/** The separations' own names, as PDF and every RIP knows them. */
// i18n-ignore
const PROCESS_PLATE: Record<ProcessInkName, string> = { cyan: "Cyan", magenta: "Magenta", yellow: "Yellow", black: "Black" };

export const processInkLabel = (ink: ProcessInkName): string =>
  ink === "cyan" ? tr("common.cyan") : ink === "magenta" ? tr("common.magenta") : ink === "yellow" ? tr("common.yellow") : tr("common.black");

/** Every grey as that much ink. */
export const LINEAR_CURVE: CurvePoint[] = [
  [0, 0],
  [255, 255],
];

export const duotoneTypeLabel = (count: number): string =>
  count <= 1 ? tr("duotone.monotone") : count === 2 ? tr("duotone.duotone") : count === 3 ? tr("duotone.tritone") : tr("duotone.quadtone");

/* -------------------------------------------------------------------------
 * Curves
 * ---------------------------------------------------------------------- */

const byte = (v: number) => Math.round(Math.min(Math.max(v, 0), 255));

/**
 * A curve as it is kept: whole numbers in range, in order, no two points at
 * one darkness, and starting at paper — no ink where the picture is white,
 * so what is knocked out of the duotone stays bare.
 */
export const normalizeCurve = (value: unknown): CurvePoint[] => {
  const points: CurvePoint[] = [];
  if (Array.isArray(value)) {
    for (const raw of value) {
      if (!Array.isArray(raw) || raw.length < 2) continue;
      const [x, y] = raw as unknown[];
      if (typeof x !== "number" || typeof y !== "number" || !Number.isFinite(x) || !Number.isFinite(y)) continue;
      points.push([byte(x), byte(y)]);
    }
  }
  points.sort((a, b) => a[0] - b[0]);
  const out = points.filter((p, i) => i === 0 || p[0] > points[i - 1][0]).slice(0, MAX_CURVE_POINTS);
  if (out.length && out[0][0] === 0) out[0] = [0, 0];
  else out.unshift([0, 0]);
  if (out.length > MAX_CURVE_POINTS) out.length = MAX_CURVE_POINTS;
  if (out.length < 2) out.push([255, 255]);
  return out;
};

/** The curve as a table: ink (0–255) for each darkness (0 is paper white, 255 black). */
export const curveLut = (curve: CurvePoint[]): Uint8Array => {
  const fn = curveFn(normalizeCurve(curve));
  const lut = new Uint8Array(256);
  for (let d = 1; d < 256; d += 1) lut[d] = byte(fn(d / 255) * 255);
  return lut;
};

/** How dark a pixel prints, 0–255: its Rec. 601 luma turned over, transparency read as paper. As `inkFromPixels` reads a spot plate. */
export const darknessOf = (r: number, g: number, b: number, a = 255): number => {
  const alpha = a / 255;
  return Math.round(255 - ((0.299 * r + 0.587 * g + 0.114 * b) * alpha + 255 * (1 - alpha)));
};

/* -------------------------------------------------------------------------
 * The inks, resolved
 * ---------------------------------------------------------------------- */

/** One ink of a duotone, with everything known about it. */
export interface ToneInk {
  /** As the design keeps it. */
  ref: DuotoneInk;
  process?: ProcessInkName;
  /** The design's spot ink, for a spot ink. */
  ink?: SpotInk;
  /** What tells plates apart: "process:black", or "spot:" and the ink's key. */
  key: string;
  /** The separation's name: in a PDF and at the press. */
  name: string;
  /** As the editor shows it (translated, for a process ink). */
  label: string;
  /** The solid ink on paper, as the screen shows it (sRGB, 0–255). */
  screen: [number, number, number];
  kind: SpotInkKind | "process";
  /** Ink (0–255) for each darkness (0–255). */
  lut: Uint8Array;
}

const hexBytes = (color: string): [number, number, number] => {
  const m = /^#([0-9a-f]{6})$/i.exec(color.trim());
  if (!m) return [128, 128, 128];
  const n = parseInt(m[1], 16);
  return [n >> 16, (n >> 8) & 255, n & 255];
};

type DuotoneSource = Pick<LabelDesign, "duotone" | "spotInks">;

const resolve = (design: DuotoneSource): ToneInk[] => {
  const out: ToneInk[] = [];
  const seen = new Set<string>();
  for (const ref of design.duotone?.inks ?? []) {
    if (out.length >= MAX_DUOTONE_INKS) break;
    if (ref.process && PROCESS_INK_NAMES.includes(ref.process)) {
      const key = `process:${ref.process}`;
      if (seen.has(key)) continue;
      seen.add(key);
      out.push({ ref, process: ref.process, key, name: PROCESS_PLATE[ref.process], label: processInkLabel(ref.process), screen: PROCESS_SCREEN[ref.process], kind: "process", lut: curveLut(ref.curve) });
      continue;
    }
    const ink = ref.inkId ? findInk(design, ref.inkId) : undefined;
    if (!ink) continue;
    // Inks of one name are one plate: the second would print over the first.
    const key = `spot:${inkKey(ink)}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({ ref, ink, key, name: ink.name.trim(), label: ink.name.trim(), screen: hexBytes(ink.color), kind: ink.kind, lut: curveLut(ref.curve) });
  }
  return out;
};

const resolved = new WeakMap<object, { inks: SpotInk[] | undefined; out: ToneInk[] }>();

/** The duotone's inks in print order, whatever the mode: those whose ink the design still has. */
export const duotoneInks = (design: DuotoneSource): ToneInk[] => {
  const duo = design.duotone;
  if (!duo) return [];
  const hit = resolved.get(duo);
  if (hit && hit.inks === design.spotInks) return hit.out;
  const out = resolve(design);
  resolved.set(duo, { inks: design.spotInks, out });
  return out;
};

type ModeSource = DuotoneSource & Pick<LabelDesign, "colorMode">;

/** Whether the design is in Duotone mode with inks to print in. */
export const isDuotone = (design: ModeSource | null | undefined): boolean => !!design && design.colorMode?.model === "duotone" && duotoneInks(design).length > 0;

/** The inks the design prints in as a duotone; null when it isn't one. */
export const activeDuotone = (design: ModeSource | null | undefined): ToneInk[] | null => (design && isDuotone(design) ? duotoneInks(design) : null);

/** Whether the duotone the design is printed as uses this spot ink. */
export const duotoneUsesInk = (design: ModeSource, inkId: string): boolean => {
  const ink = findInk(design, inkId);
  return !!ink && !!activeDuotone(design)?.some((t) => t.ink && inkKey(t.ink) === inkKey(ink));
};

/**
 * The design as its plates are drawn from: out of Duotone mode, in its own
 * colours. The inks are worked out from that picture's greys; drawn in the
 * mode, it would already be the look of the inks, and be mapped twice.
 */
export const withoutDuotoneLook = <T extends Pick<LabelDesign, "colorMode">>(design: T): T => {
  if (design.colorMode?.model !== "duotone") return design;
  const { colorMode: _mode, ...rest } = design;
  void _mode;
  return rest as T;
};

/* -------------------------------------------------------------------------
 * The look on screen
 * ---------------------------------------------------------------------- */

/** What the inks print for one darkness (0–255), over white paper: sRGB, 0–1 each. */
export const toneColor = (inks: readonly ToneInk[], darkness: number): [number, number, number] => {
  const rgb: [number, number, number] = [1, 1, 1];
  const d = byte(darkness);
  for (const ink of inks) layInk(rgb, ink.lut[d] / 255, ink.screen, ink.kind);
  return rgb;
};

/** The look as a table: R G B bytes for each luma (0 is black, 255 white), 768 in all. */
export const toneTable = (inks: readonly ToneInk[]): Uint8Array => {
  const out = new Uint8Array(768);
  for (let y = 0; y < 256; y += 1) {
    const rgb = toneColor(inks, 255 - y);
    out[y * 3] = Math.round(rgb[0] * 255);
    out[y * 3 + 1] = Math.round(rgb[1] * 255);
    out[y * 3 + 2] = Math.round(rgb[2] * 255);
  }
  return out;
};

const FILTER_STEPS = 64;

/**
 * The SVG filter that shows a picture as the duotone prints it: grey by
 * luma, then each channel through the inks' table. Built from numbers only.
 */
export const duotoneFilter = (id: string, inks: readonly ToneInk[]): string => {
  const table = (c: number) =>
    Array.from({ length: FILTER_STEPS + 1 }, (_, i) => String(Math.round(toneColor(inks, 255 - (i * 255) / FILTER_STEPS)[c] * 10000) / 10000)).join(" ");
  return (
    `<filter id="${id.replace(/[^a-zA-Z0-9_-]/g, "_")}" x="0" y="0" width="100%" height="100%" color-interpolation-filters="sRGB">` +
    `<feColorMatrix type="matrix" values="0.299 0.587 0.114 0 0 0.299 0.587 0.114 0 0 0.299 0.587 0.114 0 0 0 0 0 1 0"/>` +
    `<feComponentTransfer><feFuncR type="table" tableValues="${table(0)}"/><feFuncG type="table" tableValues="${table(1)}"/><feFuncB type="table" tableValues="${table(2)}"/></feComponentTransfer>` +
    `</filter>`
  );
};

/** The tones from paper to the darkest grey as a CSS gradient, for a ramp in the editor. */
export const toneRampCss = (inks: readonly ToneInk[], steps = 16): string => {
  const stops = Array.from({ length: steps + 1 }, (_, i) => {
    const [r, g, b] = toneColor(inks, (i * 255) / steps);
    return `rgb(${Math.round(r * 255)},${Math.round(g * 255)},${Math.round(b * 255)}) ${Math.round((i / steps) * 100)}%`;
  });
  return `linear-gradient(to right, ${stops.join(", ")})`;
};

/* -------------------------------------------------------------------------
 * Editing
 * ---------------------------------------------------------------------- */

const cleanInk = (ink: DuotoneInk): DuotoneInk =>
  ink.process ? { process: ink.process, curve: normalizeCurve(ink.curve) } : { inkId: ink.inkId, curve: normalizeCurve(ink.curve) };

/** The design with these as its duotone's inks (those it has, each once, four at most). The mode is left as it is. */
export const withDuotoneInks = (design: LabelDesign, inks: readonly DuotoneInk[]): LabelDesign => {
  const next = { ...design, duotone: { inks: inks.map(cleanInk) } };
  const kept = resolve(next).map((t) => t.ref);
  if (!kept.length) {
    const { duotone: _old, ...rest } = next;
    void _old;
    return rest as LabelDesign;
  }
  return { ...next, duotone: { inks: kept } };
};

/** A monotone in black: what a design becomes when it is put in Duotone mode with no duotone set up. */
export const defaultDuotone = (): Duotone => ({ inks: [{ process: "black", curve: LINEAR_CURVE.map((p) => [...p] as CurvePoint) }] });

/** The colours new duotone inks start in, in turn. */
const NEW_INK_COLORS = ["#d9482b", "#1f5fa8", "#c9a227"];

/**
 * The duotone with one ink more: black if it has none, otherwise a new spot
 * ink of the design, on a curve that leaves the shadows to the others.
 */
export const addDuotoneInk = (design: LabelDesign): LabelDesign => {
  const now = duotoneInks(design);
  if (now.length >= MAX_DUOTONE_INKS) return design;
  const refs = now.map((t) => t.ref);
  if (!now.some((t) => t.process === "black")) return withDuotoneInks(design, [{ process: "black", curve: LINEAR_CURVE }, ...refs]);
  const taken = new Set(inksOf(design).map((i) => i.color.toLowerCase()));
  const color = NEW_INK_COLORS.find((c) => !taken.has(c)) ?? NEW_INK_COLORS[now.length % NEW_INK_COLORS.length];
  const ink: SpotInk = { id: newId(), name: freeName(design, tr("spots.inks.newSpotName")), color, kind: "spot" };
  return withDuotoneInks(addInk(design, ink), [...refs, { inkId: ink.id, curve: [[0, 0], [128, 150], [255, 235]] }]);
};

const freeName = (design: Pick<LabelDesign, "spotInks">, base: string): string => {
  const taken = new Set(inksOf(design).map((i) => inkKey(i)));
  if (!taken.has(base.toLowerCase())) return base;
  for (let n = 2; ; n += 1) if (!taken.has(`${base} ${n}`.toLowerCase())) return `${base} ${n}`;
};

/** The duotone with exactly `count` inks (1–4): the last ones dropped, or new ones added. */
export const withInkCount = (design: LabelDesign, count: number): LabelDesign => {
  const n = Math.min(Math.max(Math.round(count), 1), MAX_DUOTONE_INKS);
  let out = design;
  const now = duotoneInks(out);
  if (now.length > n) return withDuotoneInks(out, now.slice(0, n).map((t) => t.ref));
  for (let guard = 0; duotoneInks(out).length < n && guard < MAX_DUOTONE_INKS; guard += 1) out = addDuotoneInk(out);
  return out;
};

/** The design in Duotone mode, with a duotone to print (a black monotone, if none was set up). */
export const enterDuotone = (design: LabelDesign, depth: ColorMode["depth"] = design.colorMode?.depth ?? 8): Pick<LabelDesign, "colorMode" | "duotone"> => ({
  colorMode: { model: "duotone", depth },
  duotone: duotoneInks(design).length ? { inks: duotoneInks(design).map((t) => t.ref) } : defaultDuotone(),
});

/* -------------------------------------------------------------------------
 * Presets
 * ---------------------------------------------------------------------- */

export interface PresetInk {
  process?: ProcessInkName;
  /** A spot ink: its name (the design's ink of that name is used, or one is added), how it shows, and what it is. */
  name?: string;
  color?: string;
  kind?: SpotInkKind;
  curve: CurvePoint[];
}

export interface DuotonePreset {
  id: string;
  label: string;
  inks: PresetInk[];
}

/** Black holding the shadows and the detail, light in the highlights. */
const SHADOW_BLACK: CurvePoint[] = [[0, 0], [64, 26], [128, 84], [192, 166], [255, 255]];
/** Black for a tritone or quadtone: later still. */
const DEEP_BLACK: CurvePoint[] = [[0, 0], [96, 20], [176, 104], [255, 255]];
/** A colour carrying the midtones, short of solid in the shadows. */
const MIDTONE: CurvePoint[] = [[0, 0], [64, 84], [128, 158], [192, 208], [255, 236]];
/** A light ink that fills the highlights early and then holds. */
const HIGHLIGHT: CurvePoint[] = [[0, 0], [48, 92], [128, 170], [255, 204]];

const copy = (curve: CurvePoint[]): CurvePoint[] => curve.map((p) => [...p] as CurvePoint);
const black = (curve: CurvePoint[]): PresetInk => ({ process: "black", curve });

/** Starting points, as a printer's swatch book of duotones gives them. The ink names are plain ones: rename each to the ink the print shop runs. */
export const DUOTONE_PRESETS: DuotonePreset[] = [
  {
    id: "warm-red",
    get label() { return tr("duotone.presets.blackWarmRed"); },
    inks: [black(SHADOW_BLACK), { get name() { return tr("duotone.inks.warmRed"); }, color: "#d9482b", curve: MIDTONE }],
  },
  {
    id: "sepia",
    get label() { return tr("duotone.presets.sepia"); },
    inks: [black(SHADOW_BLACK), { get name() { return tr("duotone.inks.sepiaBrown"); }, color: "#9a6a3c", curve: [[0, 0], [64, 96], [128, 172], [255, 242]] }],
  },
  {
    id: "cool-blue",
    get label() { return tr("duotone.presets.blackCoolBlue"); },
    inks: [black(SHADOW_BLACK), { get name() { return tr("duotone.inks.processBlue"); }, color: "#1f77c9", curve: MIDTONE }],
  },
  {
    id: "forest",
    get label() { return tr("duotone.presets.blackGreen"); },
    inks: [black(SHADOW_BLACK), { get name() { return tr("duotone.inks.forestGreen"); }, color: "#2f7d4f", curve: MIDTONE }],
  },
  {
    id: "gold",
    get label() { return tr("duotone.presets.blackGold"); },
    inks: [black(SHADOW_BLACK), { get name() { return tr("duotone.inks.gold"); }, color: "#b8975a", kind: "metallic", curve: [[0, 0], [64, 110], [160, 196], [255, 224]] }],
  },
  {
    id: "navy-orange",
    get label() { return tr("duotone.presets.navyOrange"); },
    inks: [
      { get name() { return tr("duotone.inks.navy"); }, color: "#1b365d", curve: [[0, 0], [64, 40], [128, 120], [255, 255]] },
      { get name() { return tr("duotone.inks.orange"); }, color: "#f47b20", curve: [[0, 0], [64, 120], [128, 176], [255, 150]] },
    ],
  },
  {
    id: "cyanotype",
    get label() { return tr("duotone.presets.cyanotype"); },
    inks: [{ get name() { return tr("duotone.inks.prussianBlue"); }, color: "#1d4e89", curve: [[0, 0], [128, 138], [255, 255]] }],
  },
  {
    id: "warm-tritone",
    get label() { return tr("duotone.presets.warmTritone"); },
    inks: [
      black(DEEP_BLACK),
      { get name() { return tr("duotone.inks.sepiaBrown"); }, color: "#9a6a3c", curve: MIDTONE },
      { get name() { return tr("duotone.inks.straw"); }, color: "#ecc66a", curve: HIGHLIGHT },
    ],
  },
  {
    id: "cool-tritone",
    get label() { return tr("duotone.presets.coolTritone"); },
    inks: [
      black(DEEP_BLACK),
      { get name() { return tr("duotone.inks.slateBlue"); }, color: "#4f6d8f", curve: MIDTONE },
      { get name() { return tr("duotone.inks.paleBlue"); }, color: "#a9cbe6", curve: HIGHLIGHT },
    ],
  },
  {
    id: "quadtone",
    get label() { return tr("duotone.presets.neutralQuadtone"); },
    inks: [
      black(DEEP_BLACK),
      { get name() { return tr("duotone.inks.darkGrey"); }, color: "#55585a", curve: [[0, 0], [96, 70], [176, 170], [255, 214]] },
      { get name() { return tr("duotone.inks.warmGrey"); }, color: "#a39a8f", curve: MIDTONE },
      { get name() { return tr("duotone.inks.lightGrey"); }, color: "#d2cdc4", curve: HIGHLIGHT },
    ],
  },
];

/**
 * The design with the preset as its duotone: each spot ink is the design's
 * own of that name, or added to it. The mode is left as it is.
 */
export const applyDuotonePreset = (design: LabelDesign, preset: DuotonePreset): LabelDesign => {
  let out = design;
  const refs: DuotoneInk[] = [];
  for (const p of preset.inks) {
    if (p.process) {
      refs.push({ process: p.process, curve: copy(p.curve) });
      continue;
    }
    const name = (p.name ?? "").trim() || tr("spots.inks.newSpotName");
    let ink = inksOf(out).find((i) => inkKey(i) === name.toLowerCase());
    if (!ink) {
      ink = { id: newId(), name, color: p.color ?? "#d9482b", kind: p.kind ?? "spot" };
      out = addInk(out, ink);
    }
    refs.push({ inkId: ink.id, curve: copy(p.curve) });
  }
  return withDuotoneInks(out, refs);
};

/** The preset the design's duotone is, unchanged since it was chosen; null otherwise. */
export const matchingPreset = (design: DuotoneSource): DuotonePreset | null => {
  const now = duotoneInks(design);
  const same = (a: CurvePoint[], b: CurvePoint[]) => a.length === b.length && a.every((p, i) => p[0] === b[i][0] && p[1] === b[i][1]);
  return (
    DUOTONE_PRESETS.find(
      (preset) =>
        preset.inks.length === now.length &&
        preset.inks.every((p, i) => {
          const t = now[i];
          const ink = p.process ? t.process === p.process : !!t.ink && inkKey(t.ink) === (p.name ?? "").trim().toLowerCase();
          return ink && same(normalizeCurve(p.curve), normalizeCurve(t.ref.curve));
        })
    ) ?? null
  );
};

/* -------------------------------------------------------------------------
 * Reading saved designs
 * ---------------------------------------------------------------------- */

/** A saved duotone: inks the design has, each once, four at most. Undefined when nothing is left of it. */
export const normalizeDuotone = (value: unknown, spotInks: readonly SpotInk[] | undefined): Duotone | undefined => {
  if (!value || typeof value !== "object") return undefined;
  const raw = (value as { inks?: unknown }).inks;
  if (!Array.isArray(raw)) return undefined;
  const refs: DuotoneInk[] = [];
  for (const item of raw.slice(0, 16)) {
    if (!item || typeof item !== "object") continue;
    const r = item as Record<string, unknown>;
    if (typeof r.process === "string" && PROCESS_INK_NAMES.includes(r.process as ProcessInkName)) refs.push({ process: r.process as ProcessInkName, curve: normalizeCurve(r.curve) });
    else if (typeof r.inkId === "string" && r.inkId) refs.push({ inkId: r.inkId.slice(0, 100), curve: normalizeCurve(r.curve) });
  }
  const kept = resolve({ duotone: { inks: refs }, spotInks: spotInks ? [...spotInks] : undefined }).map((t) => t.ref);
  return kept.length ? { inks: kept } : undefined;
};
