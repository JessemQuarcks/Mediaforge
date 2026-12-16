/**
 * The toning tools: Dodge, Burn and Sponge.
 *
 * They paint with the brush engine like the other retouching tools: a stroke
 * lays down coverage (0–1) with the brush's tip, size, hardness, flow,
 * spacing, airbrush and dynamics. Where the coverage is full, a pixel moves
 * the whole way to `toneRgba`'s result; elsewhere it moves that share of the
 * way. That result is one stroke's worth of change at the tool's Exposure
 * (or Strength), never all the way to white, black or grey, so the effect
 * builds up stroke by stroke rather than taking the area out in one go.
 *
 * - Dodge lightens and Burn darkens, mostly in the tonal Range picked
 *   (Shadows, Midtones or Highlights). Protect Tones changes the brightness
 *   and keeps the colour's hue and saturation; off, each channel is toned on
 *   its own, which shifts colours as Photoshop's does.
 * - Sponge pushes saturation up or down, keeping brightness and hue.
 *   Vibrance goes easy on colours that are already near where the stroke is
 *   pushing them (saturated ones when saturating, muted ones when
 *   desaturating), so saturating doesn't clip.
 *
 * Everything here is pure, so it is tested without a canvas.
 */
import { tr } from "../../i18n";

export type ToneRange = "shadows" | "midtones" | "highlights";

export const TONE_RANGES: { value: ToneRange; label: string }[] = [
  { value: "shadows", get label() { return tr("common.shadows"); } },
  { value: "midtones", get label() { return tr("common.midtones"); } },
  { value: "highlights", get label() { return tr("common.highlights"); } },
];

export type SpongeMode = "desaturate" | "saturate";

export const SPONGE_MODES: { value: SpongeMode; label: string }[] = [
  { value: "desaturate", get label() { return tr("adjustments.desaturate"); } },
  { value: "saturate", get label() { return tr("tone.saturate"); } },
];

export interface DodgeBurnSettings {
  range: ToneRange;
  /** 1–100: how far one stroke goes, % of the way to white (Dodge) or black (Burn) at the peak of the range. */
  exposure: number;
  /** Change brightness only, keeping hue and saturation. */
  protectTones: boolean;
}

export interface SpongeSettings {
  mode: SpongeMode;
  /** 1–100: how much one stroke changes saturation. 100 desaturates to grey, or doubles the colour. */
  strength: number;
  /** Go easy on colours that are already near where the stroke pushes them. */
  vibrance: boolean;
}

export interface ToningSettings {
  dodge: DodgeBurnSettings;
  burn: DodgeBurnSettings;
  sponge: SpongeSettings;
}

export const DEFAULT_DODGE_BURN: DodgeBurnSettings = { range: "midtones", exposure: 30, protectTones: true };
export const DEFAULT_SPONGE: SpongeSettings = { mode: "desaturate", strength: 30, vibrance: true };

export const DEFAULT_TONING: ToningSettings = {
  dodge: { ...DEFAULT_DODGE_BURN },
  burn: { ...DEFAULT_DODGE_BURN },
  sponge: { ...DEFAULT_SPONGE },
};

export type ToningTool = "dodge" | "burn" | "sponge";

/** What one stroke of a toning tool does, at full coverage. */
export type ToneOp =
  | { kind: "dodge" | "burn"; settings: DodgeBurnSettings }
  | { kind: "sponge"; settings: SpongeSettings };

export const toneOp = (tool: ToningTool, toning: ToningSettings): ToneOp =>
  tool === "sponge" ? { kind: "sponge", settings: toning.sponge } : { kind: tool, settings: toning[tool] };

/* ---------- the maths ---------- */

/** Rec. 709 luma of 0–1 channels. */
export const luma = (r: number, g: number, b: number) => 0.2126 * r + 0.7152 * g + 0.0722 * b;

const clamp01 = (n: number) => (n < 0 ? 0 : n > 1 ? 1 : n);

/**
 * How much a tone (0–1) belongs to a range, 0–1. Each peaks at 1 — black,
 * middle grey, white — and fades smoothly to nothing at the other end, so
 * strokes never leave a hard edge in the tones.
 */
export const rangeWeight = (range: ToneRange, x: number): number => {
  const t = clamp01(x);
  if (range === "shadows") return (1 - t) * (1 - t);
  if (range === "highlights") return t * t;
  return 4 * t * (1 - t);
};

/** One channel value (0–1) moved `amount` (0–1) of the way to white (dodge) or black (burn). */
const toneValue = (dodge: boolean, v: number, amount: number) => (dodge ? v + amount * (1 - v) : v - amount * v);

/**
 * Dodge or burn one 0–1 RGB colour by `exposure` (0–1). Protecting tones,
 * the brightness changes and the colour is scaled to match, pulled towards
 * grey only as far as it must be to stay in gamut; otherwise each channel is
 * toned by its own value.
 */
export const dodgeBurnRgb = (
  dodge: boolean,
  range: ToneRange,
  exposure: number,
  protectTones: boolean,
  r: number,
  g: number,
  b: number
): [number, number, number] => {
  if (!protectTones) {
    return [
      toneValue(dodge, r, exposure * rangeWeight(range, r)),
      toneValue(dodge, g, exposure * rangeWeight(range, g)),
      toneValue(dodge, b, exposure * rangeWeight(range, b)),
    ];
  }
  const y = luma(r, g, b);
  const y2 = toneValue(dodge, y, exposure * rangeWeight(range, y));
  if (y <= 1e-6) return [y2, y2, y2];
  const k = y2 / y;
  let out: [number, number, number] = [r * k, g * k, b * k];
  const max = Math.max(...out);
  if (max > 1 && max > y2) {
    // Too bright for the colour to stay as it is: keep the hue and the new brightness, lose some colour.
    const s = (1 - y2) / (max - y2);
    out = out.map((c) => y2 + (c - y2) * s) as [number, number, number];
  }
  return [clamp01(out[0]), clamp01(out[1]), clamp01(out[2])];
};

/**
 * Saturate or desaturate one 0–1 RGB colour by `strength` (0–1), keeping
 * its brightness (luma) and hue: the colour moves away from or towards the
 * grey of the same brightness. Saturating stops at the edge of the gamut.
 */
export const spongeRgb = (
  mode: SpongeMode,
  strength: number,
  vibrance: boolean,
  r: number,
  g: number,
  b: number
): [number, number, number] => {
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  if (max - min < 1e-6) return [r, g, b];
  const sat = max <= 0 ? 0 : (max - min) / max;
  // Vibrance: as much as there is room left to go.
  const room = vibrance ? (mode === "saturate" ? 1 - sat : sat) : 1;
  const amount = strength * room;
  const y = luma(r, g, b);
  let f = mode === "saturate" ? 1 + amount : 1 - amount;
  if (f > 1) {
    // No channel past 0 or 1: the colour is as vivid as it can be at this brightness.
    for (const c of [r, g, b]) {
      if (c > y) f = Math.min(f, (1 - y) / (c - y));
      else if (c < y) f = Math.min(f, y / (y - c));
    }
  }
  return [clamp01(y + (r - y) * f), clamp01(y + (g - y) * f), clamp01(y + (b - y) * f)];
};

/**
 * One full-coverage stroke of `op` over RGBA pixels (straight alpha, 0–255).
 * The result's alpha is 255 throughout: it is the colour each pixel is
 * moving towards, laid over the target without touching the target's own
 * transparency.
 */
export const toneRgba = (data: Uint8ClampedArray, op: ToneOp): Uint8ClampedArray => {
  const out = new Uint8ClampedArray(data.length);
  // A 256-entry table per channel when channels are toned on their own.
  let lut: Uint8ClampedArray | null = null;
  if (op.kind !== "sponge" && !op.settings.protectTones) {
    lut = new Uint8ClampedArray(256);
    const e = op.settings.exposure / 100;
    for (let v = 0; v < 256; v += 1) {
      lut[v] = Math.round(toneValue(op.kind === "dodge", v / 255, e * rangeWeight(op.settings.range, v / 255)) * 255);
    }
  }
  for (let i = 0; i < data.length; i += 4) {
    out[i + 3] = 255;
    if (lut) {
      out[i] = lut[data[i]];
      out[i + 1] = lut[data[i + 1]];
      out[i + 2] = lut[data[i + 2]];
      continue;
    }
    const r = data[i] / 255;
    const g = data[i + 1] / 255;
    const b = data[i + 2] / 255;
    const [r2, g2, b2] =
      op.kind === "sponge"
        ? spongeRgb(op.settings.mode, op.settings.strength / 100, op.settings.vibrance, r, g, b)
        : dodgeBurnRgb(op.kind === "dodge", op.settings.range, op.settings.exposure / 100, true, r, g, b);
    out[i] = Math.round(r2 * 255);
    out[i + 1] = Math.round(g2 * 255);
    out[i + 2] = Math.round(b2 * 255);
  }
  return out;
};

/**
 * A stroke's result: each pixel moved its coverage's share (0–255) of the
 * way from `base` to `full` (see toneRgba), its alpha kept. The canvas does
 * the same while painting; this is the reference it is tested against.
 */
export const applyTone = (base: Uint8ClampedArray, full: Uint8ClampedArray, cov: Uint8ClampedArray): Uint8ClampedArray => {
  const out = new Uint8ClampedArray(base);
  for (let p = 0; p < cov.length; p += 1) {
    const c = cov[p] / 255;
    if (!c) continue;
    const i = p * 4;
    for (let k = 0; k < 3; k += 1) out[i + k] = Math.round(base[i + k] + (full[i + k] - base[i + k]) * c);
  }
  return out;
};

/* ---------- normalising stored settings ---------- */

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const percent = (v: unknown, fallback: number) => (typeof v === "number" && Number.isFinite(v) ? Math.round(Math.min(100, Math.max(1, v))) : fallback);
const oneOf = <T extends string>(v: unknown, values: readonly { value: T }[], fallback: T): T =>
  values.some((o) => o.value === v) ? (v as T) : fallback;

const normalizeDodgeBurn = (value: unknown): DodgeBurnSettings => {
  const d = DEFAULT_DODGE_BURN;
  if (!isRecord(value)) return { ...d };
  return {
    range: oneOf(value.range, TONE_RANGES, d.range),
    exposure: percent(value.exposure, d.exposure),
    protectTones: typeof value.protectTones === "boolean" ? value.protectTones : d.protectTones,
  };
};

const normalizeSponge = (value: unknown): SpongeSettings => {
  const d = DEFAULT_SPONGE;
  if (!isRecord(value)) return { ...d };
  return {
    mode: oneOf(value.mode, SPONGE_MODES, d.mode),
    strength: percent(value.strength, d.strength),
    vibrance: typeof value.vibrance === "boolean" ? value.vibrance : d.vibrance,
  };
};

export const normalizeToning = (value: unknown): ToningSettings => {
  const v = isRecord(value) ? value : {};
  return { dodge: normalizeDodgeBurn(v.dodge), burn: normalizeDodgeBurn(v.burn), sponge: normalizeSponge(v.sponge) };
};
