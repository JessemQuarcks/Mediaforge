/**
 * Style Transfer's settings: defaults, what a saved file may hold, how a
 * filter is named in the Layers panel — and the two fingerprints that say
 * whether an AI rendering kept in the settings is still the right picture.
 */
import type { StylePresetId, StyleRender, StyleSource, StyleTransferSettings } from "../../types";
import type { Pixels } from "../filters/noise";
import { STYLE_PRESETS, isStylePreset, stylePreset } from "./presets";
import { tr } from "../../i18n";

export const STRENGTH_DEFAULT = 60;
export const SCALE_MIN = 25;
export const SCALE_MAX = 400;

/** A reference is kept in the settings no larger than this (its longer side): a look needs no more. */
export const REFERENCE_PX = 512;
/** …and no heavier than this, as a data: URL. */
export const REFERENCE_MAX_CHARS = 1_500_000;
/** A rendering kept in the settings: the longer side an AI model is sent, and the most a saved one may weigh. */
export const RENDER_PX = 1536;
export const RENDER_MAX_CHARS = 12_000_000;

export const defaultStyleTransfer = (seed = 1): StyleTransferSettings => {
  const p = STYLE_PRESETS[0];
  return { kind: "styleTransfer", style: { type: "preset", preset: p.id }, strength: STRENGTH_DEFAULT, simplify: p.simplify, texture: p.texture, scale: 100, preserveColor: false, seed };
};

/** The settings switched to a built-in style, its own starting values with it. Any rendering is of another style: dropped. */
export const withPreset = (s: StyleTransferSettings, id: StylePresetId): StyleTransferSettings => {
  const p = stylePreset(id);
  const { render: _dropped, ...rest } = s;
  void _dropped;
  return { ...rest, style: { type: "preset", preset: p.id }, simplify: p.simplify, texture: p.texture, preserveColor: !!p.preserveColor };
};

export const styleName = (style: StyleSource): string => (style.type === "preset" ? stylePreset(style.preset).name : style.name || tr("stylize.reference"));

/** The filter's line in the Layers panel: "Oil paint · 60 %". */
export const styleTransferLabel = (s: StyleTransferSettings): string =>
  [
    styleName(s.style),
    `${s.strength} %`,
    ...(s.preserveColor ? [tr("stylize.coloursKept")] : []),
    ...(s.render ? [tr("stylize.renderedByModel", { model: s.render.model })] : []),
  ].join(" · ");

/* ---------- fingerprints ---------- */

/** A short, stable hash of a string (FNV-1a), as text. */
const hashText = (text: string): string => {
  let h = 0x811c9dc5;
  // A long data: URL is sampled, not read whole: its length and a spread of its characters tell two pictures apart.
  const step = Math.max(1, Math.floor(text.length / 4096));
  for (let i = 0; i < text.length; i += step) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return `${text.length.toString(36)}-${(h >>> 0).toString(36)}`;
};

/** Which reference a model works from: the same for the same style, whatever else is set. */
export const referenceKey = (style: StyleSource): string => (style.type === "preset" ? `preset:${style.preset}` : `ref:${hashText(style.src)}`);

/** What an AI rendering depends on besides the picture: the style, the size of its marks and the seed. */
export const styleKey = (s: Pick<StyleTransferSettings, "style" | "scale" | "seed">): string => `${referenceKey(s.style)}|${s.scale}|${s.seed >>> 0}`;

const SIG = 6;

/**
 * A picture's fingerprint: its colour, with its transparency, averaged over
 * a 6 × 6 grid. The same picture at another size has (nearly) the same one;
 * `pad` px on every side are not part of the picture.
 */
export const pictureSignature = (img: Pixels, pad = 0): string => {
  const w = Math.max(1, img.width - 2 * pad);
  const h = Math.max(1, img.height - 2 * pad);
  const sums = new Float64Array(SIG * SIG * 5);
  for (let y = 0; y < h; y += 1) {
    const cy = Math.min(SIG - 1, Math.floor((y / h) * SIG));
    for (let x = 0; x < w; x += 1) {
      const i = ((y + pad) * img.width + x + pad) * 4;
      const k = (cy * SIG + Math.min(SIG - 1, Math.floor((x / w) * SIG))) * 5;
      const a = img.data[i + 3] / 255;
      sums[k] += img.data[i] * a;
      sums[k + 1] += img.data[i + 1] * a;
      sums[k + 2] += img.data[i + 2] * a;
      sums[k + 3] += img.data[i + 3];
      sums[k + 4] += 1;
    }
  }
  let out = "";
  for (let c = 0; c < SIG * SIG; c += 1) {
    const n = Math.max(1, sums[c * 5 + 4]);
    for (let j = 0; j < 4; j += 1) out += Math.round(sums[c * 5 + j] / n).toString(16).padStart(2, "0");
  }
  return out;
};

/** How far apart two fingerprints are: 0 the same picture, 255 opposite. Infinity when they can't be compared. */
export const signatureDistance = (a: string, b: string): number => {
  if (a.length !== b.length || a.length !== SIG * SIG * 8) return Infinity;
  let sum = 0;
  for (let i = 0; i < a.length; i += 2) sum += Math.abs(parseInt(a.slice(i, i + 2), 16) - parseInt(b.slice(i, i + 2), 16));
  return sum / (a.length / 2);
};

/** Fingerprints this close are the same picture (resampling moves them by a level or two). */
export const SAME_PICTURE = 6;

/** Whether a kept rendering is of these settings (the style, its mark size and seed). The picture is checked when it is drawn. */
export const renderFits = (s: StyleTransferSettings): s is StyleTransferSettings & { render: StyleRender } => !!s.render && s.render.styleKey === styleKey(s);

/** How much of a kept rendering shows: all of it at the strength it was made at, less below; above it, all there is. */
export const renderFade = (s: StyleTransferSettings & { render: StyleRender }): number => (s.render.strength > 0 ? Math.min(1, s.strength / s.render.strength) : 0);

/* ---------- what a saved file may hold ---------- */

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const within = (v: unknown, fallback: number, lo: number, hi: number) => (typeof v === "number" && Number.isFinite(v) ? Math.min(hi, Math.max(lo, v)) : fallback);
/** Only pictures embedded in the settings: nothing is ever fetched from elsewhere. */
const isPictureUrl = (v: unknown, max: number): v is string => typeof v === "string" && v.length <= max && /^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/=]+$/.test(v);

export const normalizeStyleTransfer = (value: unknown): StyleTransferSettings => {
  const base = defaultStyleTransfer();
  if (!isRecord(value)) return base;
  const raw = isRecord(value.style) ? value.style : {};
  let style: StyleSource = base.style;
  if (raw.type === "preset" && isStylePreset(raw.preset)) style = { type: "preset", preset: raw.preset };
  else if (raw.type === "reference" && isPictureUrl(raw.src, REFERENCE_MAX_CHARS)) style = { type: "reference", name: typeof raw.name === "string" ? raw.name.slice(0, 120) : "", src: raw.src };
  const out: StyleTransferSettings = {
    kind: "styleTransfer",
    style,
    strength: Math.round(within(value.strength, STRENGTH_DEFAULT, 0, 100)),
    simplify: Math.round(within(value.simplify, base.simplify, 0, 100)),
    texture: Math.round(within(value.texture, base.texture, 0, 100)),
    scale: Math.round(within(value.scale, 100, SCALE_MIN, SCALE_MAX)),
    preserveColor: value.preserveColor === true,
    seed: Math.max(1, Math.round(within(value.seed, 1, 1, 0xffffffff)) >>> 0),
  };
  const r = value.render;
  if (isRecord(r) && isPictureUrl(r.src, RENDER_MAX_CHARS) && typeof r.styleKey === "string" && typeof r.signature === "string" && /^[0-9a-f]{0,400}$/.test(r.signature)) {
    out.render = {
      src: r.src,
      width: Math.round(within(r.width, 1, 1, 8192)),
      height: Math.round(within(r.height, 1, 1, 8192)),
      model: typeof r.model === "string" ? r.model.slice(0, 80) : "",
      strength: Math.round(within(r.strength, STRENGTH_DEFAULT, 0, 100)),
      styleKey: r.styleKey.slice(0, 200),
      signature: r.signature,
    };
  }
  return out;
};
