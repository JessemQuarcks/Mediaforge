/**
 * Style Transfer's built-in engine: a picture restyled after a reference
 * with no AI model at all — the floor everything else falls back to, and
 * what keeps a Style Transfer smart filter live as the layer changes.
 *
 * Given the reference's measured look (model.ts) it does, in order:
 *
 *  1. Simplify — the picture's fine detail gathered into still, brush-like
 *     areas with a soft Kuwahara filter (each pixel takes the calmest of
 *     the four neighbourhoods around it), as far as the Simplify slider says.
 *  2. Local contrast — the picture's contrast at three scales moved toward
 *     the reference's (crisp or soft, gritty or smooth).
 *  3. Colour — the picture's colours moved onto the reference's by the
 *     linear optimal-transport map between the two distributions
 *     (Monge–Kantorovich: it matches mean and covariance exactly, moving
 *     every colour as little as it can), then pulled toward the reference's
 *     palette as far as the reference is flat.
 *  4. Surface — the reference's relief (brush marks, grain, weave) laid
 *     over the picture, lightening and darkening it.
 *
 * It matches a look; it does not re-draw the picture in the reference's
 * strokes the way the neural models do. Strength scales every step, and at
 * 0 the picture comes back untouched.
 *
 * Everything large is worked out on a reduced copy (at most WORK_PX a side)
 * and read back per pixel, so a print-resolution layer costs one pass and
 * no full-size buffers. Pure and deterministic.
 */
import type { Pixels } from "../filters/noise";
import { fitPixels } from "../filters/blur";
import type { Rgb, StyleModel } from "./model";
import { ANALYSIS_PX, bandsOf, boxPlane, colourStats, luma, lumaPlane, mapSym3, mul3 } from "./model";

/** The reduced copy the large-scale work is done on: its longer side, at most. */
export const WORK_PX = 1200;

export interface BuiltInOptions {
  /** 0–1: how far the picture is pushed. */
  strength: number;
  /** 0–1: how much of the reference's surface is laid on. */
  texture: number;
  /** 0–1: how far detail is gathered into brush-like areas. */
  simplify: number;
  /** 0.25–4: the size of the reference's marks relative to the picture. */
  scale: number;
  /** Keep the picture's own colours. */
  preserveColor: boolean;
  seed: number;
}

/** A colour moved by an affine map: `m` (3×3) about `from`, onto `to`. */
export interface ColourMap {
  m: number[];
  from: Rgb;
  to: Rgb;
}

/**
 * The map that carries one colour distribution onto another: the linear
 * optimal-transport (Monge–Kantorovich) solution, A = Σc^-½ (Σc^½ Σs Σc^½)^½ Σc^-½.
 * A picture of next to one colour has no spread to map, so its covariance is
 * given a floor, and the map is kept from stretching colours more than `maxGain`×.
 */
export const colourTransfer = (content: { mean: Rgb; cov: number[] }, style: { mean: Rgb; cov: number[] }, maxGain = 3): ColourMap => {
  const reg = (cov: number[], eps: number) => cov.map((v, i) => (i % 4 === 0 ? v + eps : v));
  const c = reg(content.cov, 4e-4);
  const s = reg(style.cov, 1e-5);
  const cHalf = mapSym3(c, (v) => Math.sqrt(Math.max(v, 1e-9)));
  const cInvHalf = mapSym3(c, (v) => 1 / Math.sqrt(Math.max(v, 1e-9)));
  const mid = mapSym3(mul3(mul3(cHalf, s), cHalf), (v) => Math.sqrt(Math.max(v, 0)));
  const a = mul3(mul3(cInvHalf, mid), cInvHalf);
  // Symmetric up to rounding: made exactly so, and its gains limited.
  const sym = a.map((v, i) => (v + a[(i % 3) * 3 + Math.floor(i / 3)]) / 2);
  return { m: mapSym3(sym, (v) => Math.min(maxGain, Math.max(0, v))), from: content.mean, to: style.mean };
};

/** The soft Kuwahara filter of a (reduced) picture: premultiplied R, G, B and alpha planes out. */
const kuwahara = (img: Pixels, radius: number) => {
  const { width: w, height: h, data: d } = img;
  const n = w * h;
  const planes = Array.from({ length: 6 }, () => new Float32Array(n));
  const [pr, pg, pb, pa, pl, pl2] = planes;
  for (let i = 0; i < n; i += 1) {
    const a = d[i * 4 + 3] / 255;
    const r = d[i * 4] / 255;
    const g = d[i * 4 + 1] / 255;
    const b = d[i * 4 + 2] / 255;
    const l = luma(r, g, b);
    pr[i] = r * a;
    pg[i] = g * a;
    pb[i] = b * a;
    pa[i] = a;
    pl[i] = l * a;
    pl2[i] = l * l * a;
  }
  // The mean over each quadrant is the centred box mean, read half a window away diagonally.
  const [mr, mg, mb, ma, ml, ml2] = planes.map((p) => boxPlane(p, w, h, radius));
  const out = [new Float32Array(n), new Float32Array(n), new Float32Array(n)];
  for (let y = 0; y < h; y += 1) {
    for (let x = 0; x < w; x += 1) {
      let sr = 0;
      let sg = 0;
      let sb = 0;
      let sw = 0;
      for (let q = 0; q < 4; q += 1) {
        const qx = Math.min(w - 1, Math.max(0, x + (q & 1 ? radius : -radius)));
        const qy = Math.min(h - 1, Math.max(0, y + (q & 2 ? radius : -radius)));
        const k = qy * w + qx;
        const a = ma[k];
        if (a < 1e-4) continue;
        const mean = ml[k] / a;
        const variance = Math.max(0, ml2[k] / a - mean * mean);
        // The calmest quadrant all but wins; the others still count, so areas meet softly.
        const v = variance + 2e-5;
        const wt = a / (v * v * v * v);
        sr += (mr[k] / a) * wt;
        sg += (mg[k] / a) * wt;
        sb += (mb[k] / a) * wt;
        sw += wt;
      }
      const i = y * w + x;
      if (sw > 0) {
        out[0][i] = sr / sw;
        out[1][i] = sg / sw;
        out[2][i] = sb / sw;
      } else {
        out[0][i] = d[i * 4] / 255;
        out[1][i] = d[i * 4 + 1] / 255;
        out[2][i] = d[i * 4 + 2] / 255;
      }
    }
  }
  return out;
};

/** How far each contrast band is scaled: toward the reference's, by strength, within limits that keep noise down. */
export const bandGains = (content: readonly number[], style: readonly number[], strength: number): [number, number, number] => {
  // Little above 1: more would lift noise in the fine band and draw halos round shapes in the coarse ones.
  const top = [1.3, 1.3, 1.2];
  return [0, 1, 2].map((j) => {
    if (content[j] < 1e-4) return 1;
    const g = Math.min(top[j], Math.max(0.4, style[j] / content[j]));
    return Math.pow(g, strength);
  }) as [number, number, number];
};

/** Where each of `n` output positions falls between two samples of a `size`-long axis: the two indices and the share of the second. */
const axis = (n: number, size: number, at: (i: number) => number, repeat = false) => {
  const i0 = new Int32Array(n);
  const i1 = new Int32Array(n);
  const t = new Float32Array(n);
  for (let i = 0; i < n; i += 1) {
    let f = at(i);
    // Repeating (a tile made to repeat without a seam), or held at the ends.
    if (repeat) f = ((f % size) + size) % size;
    else f = f < 0 ? 0 : f > size - 1 ? size - 1 : f;
    const lo = Math.min(size - 1, Math.floor(f));
    i0[i] = lo;
    i1[i] = lo + 1 < size ? lo + 1 : repeat ? 0 : lo;
    t[i] = f - lo;
  }
  return { i0, i1, t };
};

/** The picture restyled after `model`. The same size, the same transparency. */
export const stylizeBuiltIn = (img: Pixels, model: StyleModel, o: BuiltInOptions): Pixels => {
  const strength = Math.min(1, Math.max(0, o.strength));
  if (strength <= 0 || img.width < 1 || img.height < 1) return img;
  const { width: W, height: H, data: src } = img;
  const texture = Math.min(1, Math.max(0, o.texture));
  const simplify = Math.min(1, Math.max(0, o.simplify));
  const scale = Math.min(4, Math.max(0.25, o.scale || 1));

  // The reduced copy: statistics, the simplified picture and the contrast bands come from it.
  const work = fitPixels(img, WORK_PX).img;
  const { width: w, height: h } = work;
  const kx = w / W;
  const ky = h / H;
  const side = Math.max(w, h);

  const simplifyAmount = Math.min(1, simplify * strength * 1.4);
  const radius = Math.max(1, Math.round(side * 0.007 * scale * (0.5 + simplify)));
  const flat = simplifyAmount > 0.01 ? kuwahara(work, radius) : null;

  const { l, a } = lumaPlane(work);
  const bands = bandsOf(l, a, w, h);
  const gain = bandGains(bands.rms, model.bands, strength);
  // The two coarser bands' change, ready to add; the finest is read against the first blur per pixel.
  const coarse = new Float32Array(w * h);
  for (let i = 0; i < coarse.length; i += 1) {
    coarse[i] = (gain[1] - 1) * (bands.blurred[0][i] - bands.blurred[1][i]) + (gain[2] - 1) * (bands.blurred[1][i] - bands.blurred[2][i]);
  }
  const g1 = bands.blurred[0];

  const colour = o.preserveColor ? null : colourTransfer(colourStats(work), model);
  const pull = o.preserveColor ? 0 : model.flatness * strength * 0.85;
  const palette = model.palette;

  // The surface, at the reference's size relative to the picture (the reference's longer side
  // across the picture's, at 100 %), repeating beyond it, and started somewhere by the seed.
  const amount = texture * Math.min(1, strength * 1.5) * 1.6;
  const tk = ANALYSIS_PX / (Math.max(W, H) * scale);
  const ou = ((o.seed >>> 0) % 977) * 1.37;
  const ov = ((o.seed >>> 0) % 613) * 2.11;

  // Where every column and row of the picture falls on the reduced copy, and on the tile: worked out once.
  const ax = axis(W, w, (x) => (x + 0.5) * kx - 0.5);
  const ay = axis(H, h, (y) => (y + 0.5) * ky - 0.5);
  const tu = axis(W, model.tileWidth, (x) => x * tk + ou, true);
  const tv = axis(H, model.tileHeight, (y) => y * tk + ov, true);
  const tile = model.tile;
  const tw = model.tileWidth;
  const f0 = flat ? flat[0] : null;
  const f1 = flat ? flat[1] : null;
  const f2 = flat ? flat[2] : null;
  const pc = palette.map((p) => p.color);
  const pwt = palette.map((p) => p.weight);
  const m = colour ? colour.m : null;

  const out = new Uint8ClampedArray(src.length);
  for (let y = 0; y < H; y += 1) {
    const r0 = ay.i0[y] * w;
    const r1 = ay.i1[y] * w;
    const ty = ay.t[y];
    const v0 = tv.i0[y] * tw;
    const v1 = tv.i1[y] * tw;
    const tty = tv.t[y];
    for (let x = 0; x < W; x += 1) {
      const i = (y * W + x) * 4;
      const alpha = src[i + 3];
      out[i + 3] = alpha;
      if (alpha === 0) continue;
      const x0 = ax.i0[x];
      const x1 = ax.i1[x];
      const tx = ax.t[x];
      // Bilinear weights on the reduced copy, shared by every plane read from it.
      const w00 = (1 - tx) * (1 - ty);
      const w10 = tx * (1 - ty);
      const w01 = (1 - tx) * ty;
      const w11 = tx * ty;
      const a00 = r0 + x0;
      const a10 = r0 + x1;
      const a01 = r1 + x0;
      const a11 = r1 + x1;
      let r = src[i] / 255;
      let g = src[i + 1] / 255;
      let b = src[i + 2] / 255;
      const own = 0.299 * r + 0.587 * g + 0.114 * b;

      // 1. Simplify.
      if (f0 && f1 && f2) {
        r += (f0[a00] * w00 + f0[a10] * w10 + f0[a01] * w01 + f0[a11] * w11 - r) * simplifyAmount;
        g += (f1[a00] * w00 + f1[a10] * w10 + f1[a01] * w01 + f1[a11] * w11 - g) * simplifyAmount;
        b += (f2[a00] * w00 + f2[a10] * w10 + f2[a01] * w01 + f2[a11] * w11 - b) * simplifyAmount;
      }

      // 2. Local contrast: the fine band of what detail is left, and the coarser two.
      const fine = (own - (g1[a00] * w00 + g1[a10] * w10 + g1[a01] * w01 + g1[a11] * w11)) * (1 - simplifyAmount);
      const dl = (gain[0] - 1) * fine + coarse[a00] * w00 + coarse[a10] * w10 + coarse[a01] * w01 + coarse[a11] * w11;
      r += dl;
      g += dl;
      b += dl;

      // 3. Colour.
      if (colour && m) {
        const dr = r - colour.from[0];
        const dg = g - colour.from[1];
        const db = b - colour.from[2];
        r += (colour.to[0] + m[0] * dr + m[1] * dg + m[2] * db - r) * strength;
        g += (colour.to[1] + m[3] * dr + m[4] * dg + m[5] * db - g) * strength;
        b += (colour.to[2] + m[6] * dr + m[7] * dg + m[8] * db - b) * strength;
        if (pull > 0.01) {
          let pr = 0;
          let pg = 0;
          let pb = 0;
          let pw = 0;
          for (let p = 0; p < pc.length; p += 1) {
            const c = pc[p];
            const d2 = (r - c[0]) * (r - c[0]) + (g - c[1]) * (g - c[1]) + (b - c[2]) * (b - c[2]);
            // Near colours count far more: each pixel goes toward its own palette colour, not their average.
            const fall = 1 / (1 + d2 * 60);
            const wt = pwt[p] * fall * fall * fall * fall + 1e-9;
            pr += c[0] * wt;
            pg += c[1] * wt;
            pb += c[2] * wt;
            pw += wt;
          }
          r += (pr / pw - r) * pull;
          g += (pg / pw - g) * pull;
          b += (pb / pw - b) * pull;
        }
      }

      // 4. Surface.
      if (amount > 0.005) {
        const u0 = tu.i0[x];
        const u1 = tu.i1[x];
        const ttx = tu.t[x];
        const top = tile[v0 + u0] * (1 - ttx) + tile[v0 + u1] * ttx;
        const bottom = tile[v1 + u0] * (1 - ttx) + tile[v1 + u1] * ttx;
        const t = 1 + amount * (top * (1 - tty) + bottom * tty);
        r *= t;
        g *= t;
        b *= t;
      }

      out[i] = r * 255 + 0.5;
      out[i + 1] = g * 255 + 0.5;
      out[i + 2] = b * 255 + 0.5;
    }
  }
  return { width: W, height: H, data: out };
};

/**
 * `result` with the colours of `original` back in it: only its lightness is
 * kept (Preserve colours, for a rendering that changed them). Same sizes.
 */
export const keepColours = (original: Pixels, result: Pixels): Pixels => {
  const out = new Uint8ClampedArray(result.data.length);
  const o = original.data;
  const r = result.data;
  for (let i = 0; i < out.length; i += 4) {
    const dl = luma(r[i], r[i + 1], r[i + 2]) - luma(o[i], o[i + 1], o[i + 2]);
    out[i] = o[i] + dl;
    out[i + 1] = o[i + 1] + dl;
    out[i + 2] = o[i + 2] + dl;
    out[i + 3] = r[i + 3];
  }
  return { width: result.width, height: result.height, data: out };
};
