/**
 * Style Transfer's built-in styles.
 *
 * Each is a small reference picture painted here from numbers — brush
 * strokes, washes, hatching, halftone dots, paper fibre — never a copy of an
 * artwork, so they carry no licence and nothing has to be downloaded. A
 * preset is used exactly like a reference of the user's own: the built-in
 * engine measures its look, and an AI model is handed the same picture.
 *
 * Pure and deterministic: the same preset is the same pixels every time.
 */
import type { StylePresetId } from "../../types";
import type { Pixels } from "../filters/noise";
import { prng } from "../filters/noise";
import { tr } from "../../i18n";

/** Presets are painted at this size (square). */
export const PRESET_PX = 384;

type Rgb = [number, number, number];
const hex = (h: string): Rgb => [parseInt(h.slice(1, 3), 16), parseInt(h.slice(3, 5), 16), parseInt(h.slice(5, 7), 16)];

/** A float RGB picture to paint on. */
class Board {
  readonly d: Float32Array;
  constructor(
    readonly n: number,
    fill: Rgb
  ) {
    this.d = new Float32Array(n * n * 3);
    for (let i = 0; i < n * n; i += 1) this.d.set(fill, i * 3);
  }

  /** Blend `c` in at (x, y) by `a`. */
  dab(x: number, y: number, c: Rgb, a: number) {
    if (x < 0 || y < 0 || x >= this.n || y >= this.n || a <= 0) return;
    const i = (y * this.n + x) * 3;
    const k = a > 1 ? 1 : a;
    this.d[i] += (c[0] - this.d[i]) * k;
    this.d[i + 1] += (c[1] - this.d[i + 1]) * k;
    this.d[i + 2] += (c[2] - this.d[i + 2]) * k;
  }

  /** A stroke from (x0, y0) to (x1, y1), `width` px wide, with edges `soft` px soft. */
  stroke(x0: number, y0: number, x1: number, y1: number, width: number, c: Rgb, alpha = 1, soft = 1) {
    const half = width / 2;
    const dx = x1 - x0;
    const dy = y1 - y0;
    const len2 = dx * dx + dy * dy || 1e-6;
    const pad = half + soft;
    const xa = Math.max(0, Math.floor(Math.min(x0, x1) - pad));
    const xb = Math.min(this.n - 1, Math.ceil(Math.max(x0, x1) + pad));
    const ya = Math.max(0, Math.floor(Math.min(y0, y1) - pad));
    const yb = Math.min(this.n - 1, Math.ceil(Math.max(y0, y1) + pad));
    for (let y = ya; y <= yb; y += 1) {
      for (let x = xa; x <= xb; x += 1) {
        const t = Math.min(1, Math.max(0, ((x - x0) * dx + (y - y0) * dy) / len2));
        const dist = Math.hypot(x - (x0 + t * dx), y - (y0 + t * dy));
        const cover = Math.min(1, Math.max(0, (half + soft - dist) / Math.max(soft, 1e-3)));
        if (cover > 0) this.dab(x, y, c, cover * alpha);
      }
    }
  }

  disc(cx: number, cy: number, radius: number, c: Rgb, alpha = 1, soft = 1) {
    this.stroke(cx, cy, cx, cy, radius * 2, c, alpha, soft);
  }

  /** Every pixel through `f(r, g, b, x, y) -> [r, g, b]`. */
  map(f: (c: Rgb, x: number, y: number) => Rgb) {
    for (let y = 0; y < this.n; y += 1) {
      for (let x = 0; x < this.n; x += 1) {
        const i = (y * this.n + x) * 3;
        this.d.set(f([this.d[i], this.d[i + 1], this.d[i + 2]], x, y), i);
      }
    }
  }

  pixels(): Pixels {
    const data = new Uint8ClampedArray(this.n * this.n * 4);
    for (let i = 0; i < this.n * this.n; i += 1) {
      data[i * 4] = this.d[i * 3];
      data[i * 4 + 1] = this.d[i * 3 + 1];
      data[i * 4 + 2] = this.d[i * 3 + 2];
      data[i * 4 + 3] = 255;
    }
    return { width: this.n, height: this.n, data };
  }
}

/* ---------- noise ---------- */

const hash = (x: number, y: number, seed: number) => {
  let h = (x * 374761393 + y * 668265263 + seed * 362437) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967295;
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

/** Fractal noise, 0–1. */
const fbm = (x: number, y: number, seed: number, octaves = 4) => {
  let sum = 0;
  let amp = 0.5;
  let f = 1;
  for (let o = 0; o < octaves; o += 1) {
    sum += amp * valueNoise(x * f, y * f, seed + o * 31);
    f *= 2.1;
    amp *= 0.5;
  }
  return sum / (1 - Math.pow(0.5, octaves));
};

const mix = (a: Rgb, b: Rgb, t: number): Rgb => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
const pick = <T,>(list: readonly T[], r: number): T => list[Math.min(list.length - 1, Math.floor(r * list.length))];

/* ---------- the painters ---------- */

const N = PRESET_PX;

/** Thick, short strokes following a swirling flow: oil laid on with a loaded brush. */
const oilPaint = (): Pixels => {
  const rand = prng(11);
  const b = new Board(N, hex("#1d3a6e"));
  const colours = ["#16305f", "#274f96", "#3f79b8", "#e9b949", "#f3dc8a", "#c9792c", "#0f2246", "#7fa7c9"].map(hex);
  const flow = (x: number, y: number) => fbm(x / 120, y / 120, 5, 3) * Math.PI * 4;
  for (let i = 0; i < 2600; i += 1) {
    const x = rand() * N;
    const y = rand() * N;
    const a = flow(x, y) + (rand() - 0.5) * 0.5;
    const len = 10 + rand() * 20;
    // Lighter paint where the light catches: brighter strokes go on last.
    const c = pick(colours, Math.pow(rand(), i < 1500 ? 0.8 : 1.4));
    b.stroke(x, y, x + Math.cos(a) * len, y + Math.sin(a) * len, 3.5 + rand() * 4, mix(c, [255, 255, 255], rand() * 0.08), 0.92, 0.8);
  }
  return b.pixels();
};

/** Soft washes that pool darker at their edges, on grained paper. */
const watercolor = (): Pixels => {
  const b = new Board(N, hex("#f6f1e6"));
  const colours = ["#8fbfd6", "#f0b9a8", "#b9d8a6", "#e8d48a", "#b7a6d6", "#f7efe2"].map(hex);
  b.map((_, x, y) => {
    const u = x / 90;
    const v = y / 90;
    // Washes: regions of the noise, each its own colour, darker along their borders.
    const region = fbm(u, v, 3, 3);
    const band = region * colours.length * 1.6;
    const c = colours[Math.floor(band) % colours.length];
    const edge = Math.abs(band - Math.round(band));
    const pooled = mix(c, [70, 80, 110], Math.max(0, 0.22 - edge) * 1.3);
    const wet = fbm(x / 26, y / 26, 9, 3);
    const grain = (hash(x, y, 4) - 0.5) * 9 + (fbm(x / 3, y / 3, 6, 2) - 0.5) * 10;
    const out = mix(pooled, [246, 241, 230], 0.18 + wet * 0.25);
    return [out[0] + grain, out[1] + grain, out[2] + grain];
  });
  return b.pixels();
};

/** Dark pen hatching, crossing where it is darkest, on off-white paper. */
const inkSketch = (): Pixels => {
  const rand = prng(23);
  const b = new Board(N, hex("#f4f0e6"));
  const ink = hex("#23262e");
  for (let i = 0; i < 1500; i += 1) {
    const x = rand() * N;
    const y = rand() * N;
    const tone = fbm(x / 110, y / 110, 8, 3);
    // More, and crossing, hatches in the darker regions.
    if (rand() > 1.25 - tone * 1.4) continue;
    const dir = (tone > 0.55 && rand() > 0.5 ? -0.9 : 0.7) + (rand() - 0.5) * 0.25;
    const len = 14 + rand() * 26;
    b.stroke(x, y, x + Math.cos(dir) * len, y + Math.sin(dir) * len, 0.9 + rand() * 0.9, ink, 0.55 + rand() * 0.35, 0.6);
  }
  b.map((c, x, y) => {
    const tooth = (fbm(x / 2.5, y / 2.5, 12, 2) - 0.5) * 12;
    return [c[0] + tooth, c[1] + tooth, c[2] + tooth];
  });
  return b.pixels();
};

/** Flat blocks of a few bold colours, with halftone dots. */
const popPoster = (): Pixels => {
  const b = new Board(N, hex("#f7e03c"));
  const colours = ["#f7e03c", "#e8322c", "#1f6fd1", "#111111", "#ffffff"].map(hex);
  b.map((_, x, y) => {
    const cell = fbm(x / 130, y / 130, 17, 2);
    const c = colours[Math.floor(cell * colours.length * 1.9) % colours.length];
    // Halftone: dots on a 45° screen, larger where the tone is darker.
    const s = 9;
    const rx = (x + y) / Math.SQRT2;
    const ry = (x - y) / Math.SQRT2;
    const dx = ((rx % s) + s) % s - s / 2;
    const dy = ((ry % s) + s) % s - s / 2;
    const dot = Math.hypot(dx, dy) < s * (0.16 + 0.22 * fbm(x / 70, y / 70, 21, 2)) ? 1 : 0;
    return dot && c !== colours[3] ? mix(c, colours[3], 0.85) : c;
  });
  return b.pixels();
};

/** A faded print: warm paper, lifted blacks, a teal and orange cast, film grain and a few scratches. */
const vintagePrint = (): Pixels => {
  const rand = prng(31);
  const b = new Board(N, hex("#d9c7a3"));
  b.map((_, x, y) => {
    const t = fbm(x / 140, y / 140, 27, 3);
    const c = mix(hex("#4e6b6f"), hex("#e2b77e"), t);
    const faded = mix(c, hex("#d9c7a3"), 0.35);
    const grain = (hash(x, y, 33) - 0.5) * 34;
    const vignette = 1 - 0.25 * Math.pow(Math.hypot(x / N - 0.5, y / N - 0.5) * 1.6, 2);
    return [(faded[0] + grain) * vignette, (faded[1] + grain) * vignette, (faded[2] + grain * 0.9) * vignette];
  });
  for (let i = 0; i < 14; i += 1) {
    const x = rand() * N;
    b.stroke(x, rand() * N, x + (rand() - 0.5) * 6, rand() * N, 0.7, [240, 232, 210], 0.35, 0.5);
  }
  return b.pixels();
};

/** Soft chalk strokes that skip over the tooth of toned paper. */
const pastelChalk = (): Pixels => {
  const rand = prng(41);
  const b = new Board(N, hex("#cdbfae"));
  const colours = ["#f2a7b5", "#a8d0e6", "#f6d98b", "#b8dcb0", "#d4b5e0", "#fff6ea", "#e88f6f"].map(hex);
  const tooth = (x: number, y: number) => fbm(x / 2.2, y / 2.2, 44, 2);
  for (let i = 0; i < 1300; i += 1) {
    const x = rand() * N;
    const y = rand() * N;
    const a = fbm(x / 150, y / 150, 47, 2) * Math.PI * 2 + (rand() - 0.5) * 0.6;
    const len = 18 + rand() * 30;
    const c = pick(colours, rand());
    const width = 6 + rand() * 7;
    // Chalk only catches the raised grain of the paper: dabbed along the stroke, each dab thinned by the tooth.
    const steps = Math.ceil(len / 2);
    for (let s = 0; s <= steps; s += 1) {
      const px = x + (Math.cos(a) * len * s) / steps;
      const py = y + (Math.sin(a) * len * s) / steps;
      for (let k = 0; k < 10; k += 1) {
        const ox = Math.round(px + (rand() - 0.5) * width);
        const oy = Math.round(py + (rand() - 0.5) * width);
        b.dab(ox, oy, c, tooth(ox, oy) > 0.42 ? 0.5 : 0.06);
      }
    }
  }
  return b.pixels();
};

/** Two inks, coral and navy, overprinted on cream stock with the grain of a stencil printer. */
const duotone = (): Pixels => {
  const b = new Board(N, hex("#f3ead8"));
  const coral = hex("#ef5b4c");
  const navy = hex("#23305e");
  b.map((c, x, y) => {
    const a = fbm(x / 120, y / 120, 51, 3);
    const n = fbm(x / 95 + 7, y / 95 - 3, 57, 3);
    const speck = hash(x, y, 59);
    let out = c;
    // Each ink is printed where its screen says, thinned by the grain; where both print, they multiply.
    if (a > 0.5 && speck > 0.16) out = [out[0] * (coral[0] / 255), out[1] * (coral[1] / 255), out[2] * (coral[2] / 255)];
    if (n > 0.52 && hash(x, y, 61) > 0.2) out = [out[0] * (navy[0] / 255), out[1] * (navy[1] / 255), out[2] * (navy[2] / 255)];
    return out;
  });
  return b.pixels();
};

/** Brown kraft paper: long fibres, flecks and a soft mottle. */
const kraftPaper = (): Pixels => {
  const rand = prng(71);
  const b = new Board(N, hex("#b8915f"));
  b.map((c, x, y) => {
    const mottle = (fbm(x / 60, y / 60, 73, 3) - 0.5) * 30;
    const fine = (hash(x, y, 77) - 0.5) * 16;
    return [c[0] + mottle + fine, c[1] + mottle * 0.9 + fine, c[2] + mottle * 0.7 + fine];
  });
  for (let i = 0; i < 900; i += 1) {
    const x = rand() * N;
    const y = rand() * N;
    const a = rand() * Math.PI;
    const len = 6 + rand() * 22;
    const light = rand() > 0.45;
    b.stroke(x, y, x + Math.cos(a) * len, y + Math.sin(a) * len, 0.7 + rand() * 0.6, light ? [222, 190, 140] : [120, 88, 52], 0.3 + rand() * 0.3, 0.5);
  }
  return b.pixels();
};

/** Neutral linen canvas: a plain weave, lit from one side. A surface to lay over a picture's own colours. */
const linenCanvas = (): Pixels => {
  const b = new Board(N, hex("#d8d2c4"));
  b.map((c, x, y) => {
    const p = 4;
    // Over-and-under: warp and weft threads take turns on top, each rounded and a little uneven.
    const u = (x + (fbm(x / 40, y / 40, 81, 2) - 0.5) * 2) / p;
    const v = (y + (fbm(x / 40, y / 40, 83, 2) - 0.5) * 2) / p;
    const over = (Math.floor(u) + Math.floor(v)) % 2 === 0;
    const round = over ? Math.sin((u % 1) * Math.PI) : Math.sin((v % 1) * Math.PI);
    const shade = (round - 0.6) * 46 + (over ? 6 : -6) + (hash(x, y, 87) - 0.5) * 8;
    return [c[0] + shade, c[1] + shade, c[2] + shade * 0.95];
  });
  return b.pixels();
};

export interface StylePreset {
  id: StylePresetId;
  name: string;
  /** Where the sliders start for it, 0–100. */
  simplify: number;
  texture: number;
  /** A surface rather than a look: starts with Preserve colours on. */
  preserveColor?: boolean;
}

const PAINTERS: Record<StylePresetId, () => Pixels> = { oilPaint, watercolor, inkSketch, popPoster, vintagePrint, pastelChalk, duotone, kraftPaper, linenCanvas };

/** The built-in styles, in the order they are offered. */
export const STYLE_PRESETS: StylePreset[] = [
  { id: "oilPaint", get name() { return tr("stylize.presets.oilPaint"); }, simplify: 75, texture: 70 },
  { id: "watercolor", get name() { return tr("stylize.presets.watercolor"); }, simplify: 60, texture: 40 },
  { id: "inkSketch", get name() { return tr("stylize.presets.inkSketch"); }, simplify: 25, texture: 85 },
  { id: "popPoster", get name() { return tr("stylize.presets.popPoster"); }, simplify: 85, texture: 35 },
  { id: "vintagePrint", get name() { return tr("stylize.presets.vintagePrint"); }, simplify: 0, texture: 55 },
  { id: "pastelChalk", get name() { return tr("stylize.presets.pastelChalk"); }, simplify: 50, texture: 85 },
  { id: "duotone", get name() { return tr("stylize.presets.duotone"); }, simplify: 65, texture: 55 },
  { id: "kraftPaper", get name() { return tr("stylize.presets.kraftPaper"); }, simplify: 0, texture: 90 },
  { id: "linenCanvas", get name() { return tr("stylize.presets.linenCanvas"); }, simplify: 0, texture: 100, preserveColor: true },
];

export const STYLE_PRESET_IDS = STYLE_PRESETS.map((p) => p.id);

export const isStylePreset = (id: unknown): id is StylePresetId => typeof id === "string" && id in PAINTERS;

export const stylePreset = (id: StylePresetId): StylePreset => STYLE_PRESETS.find((p) => p.id === id) ?? STYLE_PRESETS[0];

const painted = new Map<StylePresetId, Pixels>();

/** A preset's reference picture (painted once, then kept). */
export const presetReference = (id: StylePresetId): Pixels => {
  let px = painted.get(id);
  if (!px) {
    px = PAINTERS[id]();
    painted.set(id, px);
  }
  return px;
};
