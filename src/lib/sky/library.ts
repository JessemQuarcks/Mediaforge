/**
 * The built-in skies: painted from numbers, not shipped as photos, so they
 * cost nothing to download, carry no licence and come out at any size.
 * Each is a gradient from zenith to horizon, optionally with a sun glow,
 * clouds projected onto a plane (so they shrink and flatten toward the
 * horizon, as real ones do) or stars. Below the horizon the haze carries on,
 * so a sky lowered a little never shows an edge.
 *
 * Pure and deterministic: the same sky, seed and size give the same pixels.
 */
import type { Rgba } from "../panorama/features";
import { tr } from "../../i18n";

export type SkyPresetId = "clear" | "fair" | "golden" | "sunset" | "twilight" | "overcast" | "stormy" | "night";

/** Where a built-in sky's horizon is, as a fraction of its height from the top. */
export const PRESET_HORIZON = 0.75;

/** The built-in skies' shape: 16:10, wide enough for most photos. */
export const PRESET_ASPECT = 1.6;

type Rgb = [number, number, number];

interface Look {
  /** Colours from the zenith (0) to the horizon (1). */
  stops: { at: number; color: Rgb }[];
  /** Sun position (fractions of width / height) and glow colour, if it shows. */
  sun?: { x: number; y: number; color: Rgb; size: number; disc: boolean };
  clouds?: {
    /** 0–1: how much of the sky they cover. */
    cover: number;
    /** Lit tops and shaded undersides. */
    light: Rgb;
    shade: Rgb;
    /** 0–1: how solid they are. */
    opacity: number;
    /** Stretch along the horizon: > 1 for streaky sunset clouds. */
    stretch: number;
    /** How big, relative to the frame. */
    scale: number;
  };
  stars?: number;
}

const hex = (h: string): Rgb => [parseInt(h.slice(1, 3), 16), parseInt(h.slice(3, 5), 16), parseInt(h.slice(5, 7), 16)];

const LOOKS: Record<SkyPresetId, Look> = {
  clear: {
    stops: [
      { at: 0, color: hex("#2b63b8") },
      { at: 0.55, color: hex("#5b93d6") },
      { at: 1, color: hex("#d4e6f5") },
    ],
    sun: { x: 0.78, y: 0.18, color: hex("#fffbe8"), size: 0.18, disc: false },
  },
  fair: {
    stops: [
      { at: 0, color: hex("#2f6cc0") },
      { at: 0.6, color: hex("#6aa2dc") },
      { at: 1, color: hex("#cfe2f3") },
    ],
    clouds: { cover: 0.42, light: hex("#ffffff"), shade: hex("#9aa9bd"), opacity: 0.95, stretch: 1.4, scale: 1 },
  },
  golden: {
    stops: [
      { at: 0, color: hex("#4f74ad") },
      { at: 0.5, color: hex("#a9a6b4") },
      { at: 0.85, color: hex("#f5c287") },
      { at: 1, color: hex("#ffd9a0") },
    ],
    sun: { x: 0.3, y: 0.78, color: hex("#ffe2a8"), size: 0.35, disc: true },
    clouds: { cover: 0.3, light: hex("#ffd8a6"), shade: hex("#7d7390"), opacity: 0.85, stretch: 2.2, scale: 1.1 },
  },
  sunset: {
    stops: [
      { at: 0, color: hex("#25295e") },
      { at: 0.4, color: hex("#7a3d78") },
      { at: 0.72, color: hex("#e0606a") },
      { at: 1, color: hex("#ffa448") },
    ],
    sun: { x: 0.62, y: 0.9, color: hex("#ffcc66"), size: 0.4, disc: true },
    clouds: { cover: 0.36, light: hex("#ff9a6a"), shade: hex("#3c2a4e"), opacity: 0.9, stretch: 3.2, scale: 1.2 },
  },
  twilight: {
    stops: [
      { at: 0, color: hex("#0c1736") },
      { at: 0.55, color: hex("#33467a") },
      { at: 0.85, color: hex("#9a7fa0") },
      { at: 1, color: hex("#e8a77c") },
    ],
    stars: 0.5,
  },
  overcast: {
    stops: [
      { at: 0, color: hex("#8c959f") },
      { at: 1, color: hex("#d6dade") },
    ],
    clouds: { cover: 0.95, light: hex("#dfe2e6"), shade: hex("#7e8791"), opacity: 0.55, stretch: 1.6, scale: 1.6 },
  },
  stormy: {
    stops: [
      { at: 0, color: hex("#2c343d") },
      { at: 0.7, color: hex("#56606b") },
      { at: 1, color: hex("#9aa2a8") },
    ],
    clouds: { cover: 0.85, light: hex("#a8b0b8"), shade: hex("#20262d"), opacity: 0.9, stretch: 1.8, scale: 1.3 },
  },
  night: {
    stops: [
      { at: 0, color: hex("#03061a") },
      { at: 0.75, color: hex("#0e1a3a") },
      { at: 1, color: hex("#27365a") },
    ],
    stars: 1,
  },
};

export interface SkyPreset {
  id: SkyPresetId;
  name: string;
}

/** The built-in skies, in the order they are offered. */
export const SKY_PRESETS: SkyPreset[] = [
  { id: "clear", get name() { return tr("sky.presets.clear"); } },
  { id: "fair", get name() { return tr("sky.presets.fair"); } },
  { id: "golden", get name() { return tr("sky.presets.golden"); } },
  { id: "sunset", get name() { return tr("sky.presets.sunset"); } },
  { id: "twilight", get name() { return tr("sky.presets.twilight"); } },
  { id: "overcast", get name() { return tr("sky.presets.overcast"); } },
  { id: "stormy", get name() { return tr("sky.presets.stormy"); } },
  { id: "night", get name() { return tr("sky.presets.night"); } },
];

export const isSkyPreset = (id: string): id is SkyPresetId => id in LOOKS;

/* ---------- noise ---------- */

const hash = (x: number, y: number, seed: number) => {
  let h = (x * 374761393 + y * 668265263 + seed * 2147483647) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  h ^= h >>> 16;
  return (h >>> 0) / 4294967295;
};

const valueNoise = (x: number, y: number, seed: number) => {
  const xi = Math.floor(x);
  const yi = Math.floor(y);
  const xf = x - xi;
  const yf = y - yi;
  const u = xf * xf * (3 - 2 * xf);
  const v = yf * yf * (3 - 2 * yf);
  const a = hash(xi, yi, seed);
  const b = hash(xi + 1, yi, seed);
  const c = hash(xi, yi + 1, seed);
  const d = hash(xi + 1, yi + 1, seed);
  return a + (b - a) * u + (c - a) * v + (a - b - c + d) * u * v;
};

const fbm = (x: number, y: number, seed: number, octaves = 5) => {
  let sum = 0;
  let amp = 0.5;
  let f = 1;
  for (let o = 0; o < octaves; o += 1) {
    sum += amp * valueNoise(x * f, y * f, seed + o * 17);
    f *= 2.03;
    amp *= 0.5;
  }
  return sum / (1 - Math.pow(0.5, octaves));
};

/* ---------- painting ---------- */

const gradientAt = (stops: Look["stops"], t: number): Rgb => {
  if (t <= stops[0].at) return stops[0].color;
  for (let i = 1; i < stops.length; i += 1) {
    if (t <= stops[i].at) {
      const a = stops[i - 1];
      const b = stops[i];
      const k = (t - a.at) / (b.at - a.at || 1);
      return [a.color[0] + (b.color[0] - a.color[0]) * k, a.color[1] + (b.color[1] - a.color[1]) * k, a.color[2] + (b.color[2] - a.color[2]) * k];
    }
  }
  return stops[stops.length - 1].color;
};

const smooth = (a: number, b: number, v: number) => {
  const t = Math.min(1, Math.max(0, (v - a) / (b - a)));
  return t * t * (3 - 2 * t);
};

/**
 * A built-in sky, `width` × `height` px. `seed` varies the clouds and stars;
 * the light (colours, sun) is the preset's own.
 */
export const renderSky = (id: SkyPresetId, width: number, height: number, seed = 1): Rgba => {
  const look = LOOKS[id];
  const data = new Uint8ClampedArray(width * height * 4);
  const aspect = width / height;
  const horizon = PRESET_HORIZON;
  for (let py = 0; py < height; py += 1) {
    const y = (py + 0.5) / height;
    // 0 at the zenith (top), 1 at the horizon; haze below it.
    const t = Math.min(1, y / horizon);
    const base = gradientAt(look.stops, t);
    // Depth into the cloud plane: far away near the horizon.
    const above = Math.max(0.004, horizon - y);
    const depth = 1 / (above + 0.06);
    for (let px = 0; px < width; px += 1) {
      const x = (px + 0.5) / width;
      let r = base[0];
      let g = base[1];
      let b = base[2];
      if (look.sun) {
        const dx = (x - look.sun.x) * aspect;
        const dy = y - look.sun.y;
        const d = Math.sqrt(dx * dx + dy * dy);
        const glow = Math.exp(-(d * d) / (look.sun.size * look.sun.size)) * 0.7;
        const disc = look.sun.disc ? smooth(0.03, 0.022, d) : 0;
        const k = Math.min(1, glow + disc);
        r += (look.sun.color[0] - r) * k;
        g += (look.sun.color[1] - g) * k;
        b += (look.sun.color[2] - b) * k;
      }
      if (look.clouds) {
        const c = look.clouds;
        const u = ((x - 0.5) * aspect * depth * 0.35) / (c.scale * c.stretch);
        const v = (depth * 0.9) / c.scale;
        const n = fbm(u * 3, v * 3, seed);
        const density = smooth(1 - c.cover, 1 - c.cover + 0.28, n);
        // Thinner, hazier toward the horizon.
        const fadeNear = smooth(0.0, 0.12, above);
        const a = density * c.opacity * fadeNear;
        if (a > 0.001) {
          // Light from above: tops lit, undersides shaded.
          const lit = fbm(u * 3, v * 3 - 0.08, seed);
          const shade = Math.min(1, Math.max(0, 0.5 + (lit - n) * 6));
          const cr = c.light[0] * shade + c.shade[0] * (1 - shade);
          const cg = c.light[1] * shade + c.shade[1] * (1 - shade);
          const cb = c.light[2] * shade + c.shade[2] * (1 - shade);
          r += (cr - r) * a;
          g += (cg - g) * a;
          b += (cb - b) * a;
        }
      }
      if (look.stars && y < horizon) {
        const cell = 2.5;
        const sx = Math.floor(px / cell);
        const sy = Math.floor(py / cell);
        const h = hash(sx, sy, seed + 99);
        if (h > 1 - 0.006 * look.stars) {
          const twinkle = hash(sx, sy, seed + 7);
          const k = (0.4 + 0.6 * twinkle) * (1 - t * 0.8);
          r += (255 - r) * k;
          g += (255 - g) * k;
          b += (250 - b) * k;
        }
      }
      if (y > horizon) {
        // Haze below the horizon: the horizon colour, a touch darker as it goes.
        const k = Math.min(1, (y - horizon) / (1 - horizon)) * 0.12;
        r *= 1 - k;
        g *= 1 - k;
        b *= 1 - k;
      }
      const i = (py * width + px) * 4;
      data[i] = r;
      data[i + 1] = g;
      data[i + 2] = b;
      data[i + 3] = 255;
    }
  }
  return { width, height, data };
};
