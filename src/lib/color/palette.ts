/**
 * Colour schemes from one colour: complementary, analogous, triadic, split
 * complementary, square and monochromatic, each as five swatches, laid out
 * on a colour wheel whose points can be nudged.
 *
 * The rules turn hues on a wheel. Which colour is opposite which depends on
 * the wheel: on a painter's red–yellow–blue wheel red faces green and blue
 * faces orange; on the red–green–blue wheel of light red faces cyan and blue
 * faces yellow. Both are offered; the painter's is the default, as it is in
 * most design tools. Lightness and colourfulness are worked in OKLCH, so
 * a scheme's colours are as light as they were meant to be whatever their
 * hue, and none falls outside what the screen can show: a swatch's
 * colourfulness (`sat`) is a share of the most its lightness and hue allow.
 *
 * Pure data in, data out.
 */
import { hexToOklch, maxChroma, oklchToHex } from "./oklch";
import { tr } from "../../i18n";

export type HarmonyRule = "complementary" | "analogous" | "triadic" | "split" | "square" | "monochromatic";
export type WheelKind = "artist" | "light";

/** A colour as the wheel shows it. */
export interface WheelColor {
  /** Degrees round the wheel, 0 = red, clockwise. */
  hue: number;
  /**
   * 0 = grey at the centre, 1 = as vivid as this lightness and hue can be,
   * at the rim. A few colours on the very corners of the gamut — pure blue —
   * lie a little past where the rest of their hue's line leaves the screen,
   * and are a little over 1 (shown at the rim); anything past what a hue
   * can show comes back as the most it can.
   */
  sat: number;
  /** OKLCH lightness, 0–1. */
  light: number;
}

/** How far a swatch has been moved from where its rule puts it. */
export interface Nudge {
  /** Degrees round the wheel. */
  hue: number;
  sat: number;
  light: number;
}

export interface HarmonySettings {
  base: WheelColor;
  rule: HarmonyRule;
  /** Degrees between neighbouring hues, for the rules that have a spread (see `RULES`). */
  spread: number;
  wheel: WheelKind;
  /** One per swatch (missing = not nudged). */
  nudges: (Nudge | undefined)[];
}

/** Where a rule puts one swatch, from the base colour. */
interface Point {
  /** Degrees round the wheel from the base, as a function of the spread. */
  turn: (spread: number) => number;
  /** Lighter or darker than the base: a share of the way to the lightest or darkest a swatch goes. */
  tone?: { toward: "light" | "dark"; by: number };
  /** The base's colourfulness times this. */
  sat?: number;
}

const at = (deg: number) => () => deg;
const LIGHT = (by: number) => ({ toward: "light" as const, by });
const DARK = (by: number) => ({ toward: "dark" as const, by });

export interface RuleInfo {
  rule: HarmonyRule;
  label: string;
  /** The spread a rule has, if any: where it starts and how far it goes. */
  spread?: { initial: number; min: number; max: number };
  points: Point[];
}

/** Every rule gives five swatches; the first is always the base colour itself. */
export const RULES: RuleInfo[] = [
  {
    rule: "complementary",
    get label() { return tr("palette.ruleComplementary"); },
    points: [{ turn: at(0) }, { turn: at(0), tone: DARK(0.45) }, { turn: at(0), tone: LIGHT(0.55), sat: 0.6 }, { turn: at(180) }, { turn: at(180), tone: LIGHT(0.5), sat: 0.7 }],
  },
  {
    rule: "analogous",
    get label() { return tr("palette.ruleAnalogous"); },
    spread: { initial: 30, min: 5, max: 60 },
    points: [{ turn: at(0) }, { turn: (s) => -s }, { turn: (s) => s }, { turn: (s) => -2 * s }, { turn: (s) => 2 * s }],
  },
  {
    rule: "triadic",
    get label() { return tr("palette.ruleTriadic"); },
    points: [{ turn: at(0) }, { turn: at(120) }, { turn: at(240) }, { turn: at(0), tone: LIGHT(0.5), sat: 0.6 }, { turn: at(0), tone: DARK(0.45) }],
  },
  {
    rule: "split",
    get label() { return tr("palette.ruleSplit"); },
    spread: { initial: 30, min: 10, max: 75 },
    points: [{ turn: at(0) }, { turn: (s) => 180 - s }, { turn: (s) => 180 + s }, { turn: at(0), tone: LIGHT(0.5), sat: 0.6 }, { turn: at(0), tone: DARK(0.45) }],
  },
  {
    rule: "square",
    get label() { return tr("palette.ruleSquare"); },
    points: [{ turn: at(0) }, { turn: at(90) }, { turn: at(180) }, { turn: at(270) }, { turn: at(0), tone: LIGHT(0.55), sat: 0.6 }],
  },
  {
    rule: "monochromatic",
    get label() { return tr("palette.ruleMonochromatic"); },
    points: [
      { turn: at(0) },
      { turn: at(0), tone: DARK(0.35) },
      { turn: at(0), tone: DARK(0.7), sat: 0.85 },
      { turn: at(0), tone: LIGHT(0.4), sat: 0.75 },
      { turn: at(0), tone: LIGHT(0.75), sat: 0.45 },
    ],
  },
];

export const ruleInfo = (rule: HarmonyRule): RuleInfo => RULES.find((r) => r.rule === rule) ?? RULES[0];

/** How far past the rim a colour's colourfulness may be kept (see `WheelColor.sat`). */
const SAT_MAX = 1.5;

/** The lightest and darkest a swatch goes: near white and near black, never quite either. */
const LIGHTEST = 0.97;
const DARKEST = 0.18;

/* -------------------------------------------------------------------------
 * The wheels
 * ---------------------------------------------------------------------- */

/**
 * Where colours sit on each wheel, every 60°: on the painter's wheel red,
 * orange, yellow, green, blue and violet; on the wheel of light red,
 * yellow, green, cyan, blue and magenta. Between them the wheel runs evenly
 * in OKLCH hue.
 */
const ANCHORS: Record<WheelKind, string[]> = {
  artist: ["#ff0000", "#ff8000", "#ffff00", "#00ff00", "#0000ff", "#8000ff"],
  light: ["#ff0000", "#ffff00", "#00ff00", "#00ffff", "#0000ff", "#ff00ff"],
};

/** Each wheel's anchors as OKLCH hues, rising (each past the one before it, round the circle). */
const anchorHues = (() => {
  const out = {} as Record<WheelKind, number[]>;
  for (const kind of Object.keys(ANCHORS) as WheelKind[]) {
    const hues = ANCHORS[kind].map((hex) => hexToOklch(hex)!.h);
    for (let i = 1; i < hues.length; i += 1) while (hues[i] <= hues[i - 1]) hues[i] += 360;
    out[kind] = hues;
  }
  return out;
})();

const wrap = (deg: number) => ((deg % 360) + 360) % 360;
/** -180…180: the short way round from one angle to another. */
export const turnBetween = (from: number, to: number) => {
  const d = wrap(to - from);
  return d > 180 ? d - 360 : d;
};

/** An OKLCH hue → degrees round the wheel. */
export const toWheelHue = (okHue: number, wheel: WheelKind): number => {
  const hues = anchorHues[wheel];
  let h = okHue;
  while (h < hues[0]) h += 360;
  while (h >= hues[0] + 360) h -= 360;
  for (let i = 0; i < 6; i += 1) {
    const from = hues[i];
    const to = i < 5 ? hues[i + 1] : hues[0] + 360;
    if (h >= from && h < to) return wrap(60 * i + (60 * (h - from)) / (to - from));
  }
  return 0;
};

/** Degrees round the wheel → an OKLCH hue. */
export const fromWheelHue = (wheelHue: number, wheel: WheelKind): number => {
  const hues = anchorHues[wheel];
  const w = wrap(wheelHue);
  const i = Math.min(5, Math.floor(w / 60));
  const from = hues[i];
  const to = i < 5 ? hues[i + 1] : hues[0] + 360;
  return wrap(from + ((w - 60 * i) / 60) * (to - from));
};

/** The colour at a point of the wheel. */
export const wheelToHex = (c: WheelColor, wheel: WheelKind): string => {
  const h = fromWheelHue(c.hue, wheel);
  const l = Math.min(LIGHTEST + 0.02, Math.max(0.02, c.light));
  return oklchToHex({ l, c: Math.min(SAT_MAX, Math.max(0, c.sat)) * maxChroma(l, h), h });
};

/** Where a colour sits on the wheel. A grey keeps `hueIfGrey`, having no hue of its own. */
export const hexToWheel = (hex: string, wheel: WheelKind, hueIfGrey = 0): WheelColor | null => {
  const ok = hexToOklch(hex);
  if (!ok) return null;
  const most = maxChroma(ok.l, ok.h);
  const sat = ok.c < 1e-4 || most <= 0 ? 0 : Math.min(SAT_MAX, ok.c / most);
  return { hue: sat === 0 ? hueIfGrey : toWheelHue(ok.h, wheel), sat, light: ok.l };
};

/* -------------------------------------------------------------------------
 * Schemes
 * ---------------------------------------------------------------------- */

/**
 * The colour a new scheme starts from: the selected layer's, else the
 * foreground colour if it has a hue — a scheme from black or white is all
 * greys — else a green to start somewhere.
 */
export const paletteStart = (layerColor: string | null | undefined, foreground: string | null | undefined): string => {
  if (layerColor && /^#[0-9a-f]{6}$/i.test(layerColor)) return layerColor;
  const fg = foreground && /^#[0-9a-f]{6}$/i.test(foreground) ? hexToOklch(foreground) : null;
  return fg && fg.c > 0.03 ? (foreground as string) : DEFAULT_BASE;
};

const DEFAULT_BASE = "#2f7d5b";

export const defaultHarmony = (baseHex = DEFAULT_BASE, rule: HarmonyRule = "complementary", wheel: WheelKind = "artist"): HarmonySettings => ({
  base: hexToWheel(baseHex, wheel) ?? { hue: 150, sat: 0.6, light: 0.5 },
  rule,
  spread: ruleInfo(rule).spread?.initial ?? 30,
  wheel,
  nudges: [],
});

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));

/** Where the rule alone puts swatch `i`, before any nudge. */
export const rulePosition = (s: HarmonySettings, i: number): WheelColor => {
  const point = ruleInfo(s.rule).points[i] ?? { turn: at(0) };
  const { base } = s;
  let light = base.light;
  if (point.tone?.toward === "light") light += (LIGHTEST - light) * point.tone.by;
  if (point.tone?.toward === "dark") light -= (light - DARKEST) * point.tone.by;
  return { hue: wrap(base.hue + point.turn(s.spread)), sat: clamp(base.sat * (point.sat ?? 1), 0, SAT_MAX), light: clamp(light, 0.02, LIGHTEST + 0.02) };
};

/** Where swatch `i` sits, nudges and all. */
export const swatchPosition = (s: HarmonySettings, i: number): WheelColor => {
  const p = rulePosition(s, i);
  const n = i === 0 ? undefined : s.nudges[i];
  if (!n) return p;
  return { hue: wrap(p.hue + n.hue), sat: clamp(p.sat + n.sat, 0, SAT_MAX), light: clamp(p.light + n.light, 0.02, LIGHTEST + 0.02) };
};

/** The scheme's five colours, the base first. */
export const harmonyColors = (s: HarmonySettings): string[] => ruleInfo(s.rule).points.map((_, i) => wheelToHex(swatchPosition(s, i), s.wheel));

/** A different base colour, the rule, spread and nudges kept. */
export const setBase = (s: HarmonySettings, base: WheelColor): HarmonySettings => ({ ...s, base: { hue: wrap(base.hue), sat: clamp(base.sat, 0, SAT_MAX), light: clamp(base.light, 0.02, LIGHTEST + 0.02) } });

/** A different rule: its own spread, and no nudges (they belonged to the old rule's swatches). */
export const setRule = (s: HarmonySettings, rule: HarmonyRule): HarmonySettings =>
  rule === s.rule ? s : { ...s, rule, spread: ruleInfo(rule).spread?.initial ?? s.spread, nudges: [] };

/** The other wheel: every colour stays the colour it is, its place on the wheel follows. */
export const setWheel = (s: HarmonySettings, wheel: WheelKind): HarmonySettings => {
  if (wheel === s.wheel) return s;
  const base = hexToWheel(wheelToHex(s.base, s.wheel), wheel, s.base.hue) ?? s.base;
  return { ...s, wheel, base: { ...base, sat: s.base.sat, light: s.base.light }, nudges: [] };
};

/**
 * Swatch `i` moved to `to` — dragged on the wheel, given a new lightness, or
 * typed in. The base colour moves the whole scheme; any other swatch is
 * nudged on its own, and the nudge stays as the base or the spread change.
 */
export const moveSwatch = (s: HarmonySettings, i: number, to: Partial<WheelColor>): HarmonySettings => {
  const now = swatchPosition(s, i);
  const next: WheelColor = { hue: to.hue ?? now.hue, sat: to.sat ?? now.sat, light: to.light ?? now.light };
  if (i === 0) return setBase(s, next);
  const p = rulePosition(s, i);
  const nudges = [...s.nudges];
  const n: Nudge = { hue: turnBetween(p.hue, next.hue), sat: next.sat - p.sat, light: next.light - p.light };
  nudges[i] = Math.abs(n.hue) < 1e-6 && Math.abs(n.sat) < 1e-6 && Math.abs(n.light) < 1e-6 ? undefined : n;
  return { ...s, nudges };
};

/** Swatch `i` set to a colour given as hex. */
export const setSwatchHex = (s: HarmonySettings, i: number, hex: string): HarmonySettings => {
  const w = hexToWheel(hex, s.wheel, swatchPosition(s, i).hue);
  return w ? moveSwatch(s, i, w) : s;
};

export const isNudged = (s: HarmonySettings): boolean => s.nudges.some(Boolean);

export const clearNudges = (s: HarmonySettings): HarmonySettings => (isNudged(s) ? { ...s, nudges: [] } : s);

/** A point of the wheel's disc (−1…1 each way from its centre, y down) → hue and colourfulness. Null outside it. */
export const wheelAt = (x: number, y: number, clampToRim = true): { hue: number; sat: number } | null => {
  const r = Math.hypot(x, y);
  if (r > 1 && !clampToRim) return null;
  return { hue: wrap((Math.atan2(x, -y) * 180) / Math.PI), sat: Math.min(1, r) };
};

/** Where a hue and colourfulness sit on the wheel's disc (−1…1, y down). */
export const wheelPoint = (hue: number, sat: number): { x: number; y: number } => ({
  x: Math.sin((hue * Math.PI) / 180) * sat,
  y: -Math.cos((hue * Math.PI) / 180) * sat,
});
