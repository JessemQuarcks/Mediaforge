/**
 * Content-Aware Scale (Edit ▸ Content-Aware Scale), as in Photoshop: a
 * picture made narrower or wider, shorter or taller, by taking out — or
 * putting in — "seams" through its least interesting parts (flat colour,
 * sky, background), so what matters keeps its shape.
 *
 * A seam is a path of pixels one wide, top to bottom, moving at most one
 * column from row to row. The cheapest seam is found by dynamic programming
 * over an energy that is low where nothing much happens:
 *
 *  - forward energy (Rubinstein, Shamir & Avidan 2008): what taking a pixel
 *    out would cost in new edges where its neighbours meet, which keeps
 *    straight lines straight much better than the gradient alone;
 *  - the colour and transparency gradient of the original, so edges between
 *    colours of equal brightness count too;
 *  - protection: a mask (an alpha channel, the selection) and, optionally,
 *    skin tones, which seams go around wherever they can.
 *
 * Shrinking takes the seams out one at a time, recording in which turn each
 * pixel went. With that record any narrower width is one pass over the
 * pixels — which is what lets the preview follow the handles. Growing
 * duplicates the first seams that would have been taken out (Avidan &
 * Shamir 2007), in stages of at most half the width, so nothing is just
 * stretched. Heights are widths of the picture turned on its side.
 *
 * Pure: the preview worker and the job pool run it as it is.
 */
import type { Pixels } from "../filters/noise";
import { resample } from "../imageSize/resample";
import { progressSpan, reportProgress } from "../jobs/progress";

export interface Planes {
  width: number;
  height: number;
  /** RGBA, row-major. */
  rgba: Uint8ClampedArray;
  /** A one-byte channel carried through the same seams (a layer mask). */
  extra?: Uint8ClampedArray | null;
  /** How strongly each pixel is protected, 0…1. Carried through the seams too. */
  protect?: Float32Array | null;
}

/** A pixel this protected is avoided unless every seam has to cross it. */
const PROTECT_WEIGHT = 4000;
/** How much the colour and transparency gradient adds to the forward energy. */
const COLOUR_WEIGHT = 0.35;
/** Growing adds at most this share of the width in one stage. */
const STAGE = 0.5;
/**
 * Seams taken from one pass over the energy: one at a time while the picture
 * is small (the best result), several side by side on big ones, where one at
 * a time would take many seconds.
 */
const ONE_AT_A_TIME_PX = 160_000;
const PIXELS_PER_EXTRA_SEAM = 60_000;
const seamsPerPass = (w: number, h: number) =>
  w * h <= ONE_AT_A_TIME_PX ? 1 : Math.max(1, Math.min(Math.floor(w / 24), Math.round((w * h) / PIXELS_PER_EXTRA_SEAM)));
/** Narrower than this, a picture is only resized. */
const MIN_CARVE = 3;
const KEPT = 0x7fffffff;

/** RGBA as one 32-bit word a pixel, for moving whole pixels at once (copied first if the bytes don't line up). */
const words = (rgba: Uint8ClampedArray): Uint32Array =>
  rgba.byteOffset % 4 === 0 ? new Uint32Array(rgba.buffer, rgba.byteOffset, rgba.length >> 2) : new Uint32Array(new Uint8ClampedArray(rgba).buffer);

/** How much like skin a colour is, 0…1 (a soft box in YCbCr, as skin detectors use). */
export const skinness = (r: number, g: number, b: number): number => {
  const y = 0.299 * r + 0.587 * g + 0.114 * b;
  if (y < 40) return 0;
  const cb = 128 - 0.168736 * r - 0.331264 * g + 0.5 * b;
  const cr = 128 + 0.5 * r - 0.418688 * g - 0.081312 * b;
  const off = (cb < 77 ? 77 - cb : cb > 127 ? cb - 127 : 0) + (cr < 133 ? 133 - cr : cr > 173 ? cr - 173 : 0);
  return off >= 12 ? 0 : 1 - off / 12;
};

/** What forward energy compares: brightness, with transparent pixels a flat mid-grey. */
const intensityOf = (rgba: Uint8ClampedArray, n: number): Float32Array => {
  const out = new Float32Array(n);
  for (let p = 0, i = 0; p < n; p += 1, i += 4) {
    const a = rgba[i + 3];
    const y = 0.299 * rgba[i] + 0.587 * rgba[i + 1] + 0.114 * rgba[i + 2];
    out[p] = (y * a + 128 * (255 - a)) / 255;
  }
  return out;
};

/** The energy every seam through a pixel pays whatever its neighbours: colour edges, protection, skin. */
const staticEnergy = (planes: Planes, skin: boolean): Float32Array => {
  const { width: W, height: H, rgba, protect } = planes;
  const out = new Float32Array(W * H);
  for (let y = 0; y < H; y += 1) {
    const up = y > 0 ? y - 1 : y;
    const down = y < H - 1 ? y + 1 : y;
    for (let x = 0; x < W; x += 1) {
      const p = y * W + x;
      const l = (y * W + (x > 0 ? x - 1 : x)) * 4;
      const r = (y * W + (x < W - 1 ? x + 1 : x)) * 4;
      const u = (up * W + x) * 4;
      const d = (down * W + x) * 4;
      let g = 0;
      for (let c = 0; c < 4; c += 1) g += Math.abs(rgba[r + c] - rgba[l + c]) + Math.abs(rgba[d + c] - rgba[u + c]);
      let e = g * COLOUR_WEIGHT;
      if (protect) e += protect[p] * PROTECT_WEIGHT;
      if (skin && rgba[p * 4 + 3] > 0) e += skinness(rgba[p * 4], rgba[p * 4 + 1], rgba[p * 4 + 2]) * PROTECT_WEIGHT;
      out[p] = e;
    }
  }
  return out;
};

/**
 * Vertical seams through one picture: carved lazily, as deep as anyone has
 * asked, and kept — so asking again for any width is quick.
 */
export class SeamCarver {
  readonly width: number;
  readonly height: number;
  private readonly planes: Planes;
  private readonly skin: boolean;
  /** In which turn each pixel was carved out (KEPT: not yet). */
  private readonly order: Int32Array;
  /** Seams carved so far. */
  private depth = 0;
  /** The pixels still in, each row packed to the left (stride `width`). */
  private live = 0;
  private intensity: Float32Array | null = null;
  private energy: Float32Array | null = null;
  private column: Int32Array | null = null;
  private cost: Float64Array | null = null;
  private step: Int8Array | null = null;
  /** Which pass last claimed each pixel for a seam. */
  private claim: Int32Array | null = null;
  private passes = 0;
  /** The next stage of growing, built on this picture grown by a stage. */
  private grown: SeamCarver | null = null;

  constructor(planes: Planes, skin = false) {
    this.planes = planes;
    this.skin = skin;
    this.width = planes.width;
    this.height = planes.height;
    this.live = planes.width;
    this.order = new Int32Array(planes.width * planes.height).fill(KEPT);
  }

  /** Seams this picture can give: all but one column. */
  get capacity(): number {
    return Math.max(0, this.width - 1);
  }

  private prepare() {
    if (this.intensity) return;
    const { width: W, height: H } = this;
    this.intensity = intensityOf(this.planes.rgba, W * H);
    this.energy = staticEnergy(this.planes, this.skin);
    this.column = new Int32Array(W * H);
    for (let y = 0; y < H; y += 1) for (let x = 0; x < W; x += 1) this.column[y * W + x] = x;
    this.cost = new Float64Array(W * H);
    this.step = new Int8Array(W * H);
    this.claim = new Int32Array(W * H);
  }

  /** Carve until `k` seams have been found. */
  ensure(k: number) {
    const want = Math.min(k, this.capacity);
    if (this.depth >= want) return;
    this.prepare();
    const from = this.depth;
    while (this.depth < want) {
      this.carvePass(Math.min(want - this.depth, seamsPerPass(this.live, this.height)));
      reportProgress((this.depth - from) / (want - from));
    }
    if (this.depth >= this.capacity) {
      // Nothing more to carve: let the working buffers go.
      this.intensity = this.energy = this.cost = null;
      this.column = this.claim = null;
      this.step = null;
    }
  }

  /** One pass over the energy, taking out up to `count` seams that don't touch. */
  private carvePass(count: number) {
    const W = this.width;
    const H = this.height;
    const w = this.live;
    const I = this.intensity!;
    const E = this.energy!;
    const col = this.column!;
    const M = this.cost!;
    const dir = this.step!;
    const claim = this.claim!;

    for (let j = 0; j < w; j += 1) {
      const l = I[j > 0 ? j - 1 : j];
      const r = I[j < w - 1 ? j + 1 : j];
      M[j] = E[j] + Math.abs(r - l);
    }
    for (let i = 1; i < H; i += 1) {
      const row = i * W;
      const prev = row - W;
      if (w === 1) {
        M[row] = M[prev] + E[row];
        dir[row] = 0;
        continue;
      }
      // The two edge columns have one neighbour fewer: done apart, so the loop between needs no checks.
      {
        const R = I[row + 1];
        const L = I[row];
        const cu = Math.abs(R - L);
        const up = M[prev] + cu;
        const right = M[prev + 1] + cu + Math.abs(I[prev] - R);
        if (right < up) {
          M[row] = right + E[row];
          dir[row] = 1;
        } else {
          M[row] = up + E[row];
          dir[row] = 0;
        }
      }
      for (let j = 1; j < w - 1; j += 1) {
        const k = row + j;
        const p = prev + j;
        const L = I[k - 1];
        const R = I[k + 1];
        const U = I[p];
        const cu = Math.abs(R - L);
        let best = M[p] + cu;
        let d = 0;
        const left = M[p - 1] + cu + Math.abs(U - L);
        if (left < best) {
          best = left;
          d = -1;
        }
        const right = M[p + 1] + cu + Math.abs(U - R);
        if (right < best) {
          best = right;
          d = 1;
        }
        M[k] = best + E[k];
        dir[k] = d;
      }
      {
        const k = row + w - 1;
        const p = prev + w - 1;
        const L = I[k - 1];
        const cu = Math.abs(I[k] - L);
        const up = M[p] + cu;
        const left = M[p - 1] + cu + Math.abs(I[p] - L);
        if (left < up) {
          M[k] = left + E[k];
          dir[k] = -1;
        } else {
          M[k] = up + E[k];
          dir[k] = 0;
        }
      }
    }

    const last = (H - 1) * W;
    const pass = (this.passes += 1);
    let taken = 0;
    if (count === 1) {
      let j = 0;
      for (let x = 1; x < w; x += 1) if (M[last + x] < M[last + j]) j = x;
      this.take(j, pass);
      taken = 1;
    } else {
      // The cheapest ends first; a seam that runs into one already taken this pass is left for the next.
      const ends = Array.from({ length: w }, (_, x) => x).sort((a, b) => M[last + a] - M[last + b]);
      const path = new Int32Array(H);
      const tries = Math.min(w, count * 16);
      for (let t = 0; t < tries && taken < count; t += 1) {
        let j = ends[t];
        let clear = true;
        for (let i = H - 1; i >= 0; i -= 1) {
          const k = i * W + j;
          if (claim[k] === pass) {
            clear = false;
            break;
          }
          path[i] = j;
          j += dir[k];
        }
        if (!clear) continue;
        for (let i = 0; i < H; i += 1) claim[i * W + path[i]] = pass;
        this.record(path);
        taken += 1;
      }
    }

    // Close each row up over what was taken.
    for (let i = 0; i < H; i += 1) {
      const row = i * W;
      let o = row;
      for (let k = row; k < row + w; k += 1) {
        if (claim[k] === pass) continue;
        if (o !== k) {
          I[o] = I[k];
          E[o] = E[k];
          col[o] = col[k];
        }
        o += 1;
      }
    }
    this.live = w - taken;
  }

  /** Follow the cheapest seam up from column `j` of the bottom row, and claim it. */
  private take(j: number, pass: number) {
    const W = this.width;
    const dir = this.step!;
    const claim = this.claim!;
    const path = new Int32Array(this.height);
    for (let i = this.height - 1; i >= 0; i -= 1) {
      const k = i * W + j;
      path[i] = j;
      claim[k] = pass;
      j += dir[k];
    }
    this.record(path);
  }

  /** Note that the pixels on `path` (a column per row, as things stand now) went this turn. */
  private record(path: Int32Array) {
    const W = this.width;
    const col = this.column!;
    const turn = this.depth;
    for (let i = 0; i < this.height; i += 1) this.order[i * W + col[i * W + path[i]]] = turn;
    this.depth += 1;
  }

  /** The picture `k` seams narrower. */
  private shrink(k: number): Planes {
    this.ensure(k);
    const { width: W, height: H, planes, order } = this;
    const w = W - k;
    const rgba = new Uint8ClampedArray(w * H * 4);
    const src32 = words(planes.rgba);
    const out32 = new Uint32Array(rgba.buffer);
    const extra = planes.extra ? new Uint8ClampedArray(w * H) : null;
    const protect = planes.protect ? new Float32Array(w * H) : null;
    for (let y = 0; y < H; y += 1) {
      let o = y * w;
      const row = y * W;
      for (let x = 0; x < W; x += 1) {
        const p = row + x;
        if (order[p] < k) continue;
        out32[o] = src32[p];
        if (extra) extra[o] = planes.extra![p];
        if (protect) protect[o] = planes.protect![p];
        o += 1;
      }
    }
    return { width: w, height: H, rgba, extra, protect };
  }

  /** The picture `k` seams wider: the first `k` seams it would give, each doubled (k ≤ capacity). */
  private grow(k: number): Planes {
    this.ensure(k);
    const { width: W, height: H, planes, order } = this;
    const w = W + k;
    const src = planes.rgba;
    const rgba = new Uint8ClampedArray(w * H * 4);
    const extra = planes.extra ? new Uint8ClampedArray(w * H) : null;
    const protect = planes.protect ? new Float32Array(w * H) : null;
    for (let y = 0; y < H; y += 1) {
      let o = y * w;
      const row = y * W;
      for (let x = 0; x < W; x += 1) {
        const p = row + x;
        const i = p * 4;
        rgba[o * 4] = src[i];
        rgba[o * 4 + 1] = src[i + 1];
        rgba[o * 4 + 2] = src[i + 2];
        rgba[o * 4 + 3] = src[i + 3];
        if (extra) extra[o] = planes.extra![p];
        if (protect) protect[o] = planes.protect![p];
        o += 1;
        if (order[p] >= k) continue;
        // The copy sits between the pixel and its right-hand neighbour, as their average.
        const q = x < W - 1 ? p + 1 : p;
        const n = q * 4;
        rgba[o * 4] = (src[i] + src[n] + 1) >> 1;
        rgba[o * 4 + 1] = (src[i + 1] + src[n + 1] + 1) >> 1;
        rgba[o * 4 + 2] = (src[i + 2] + src[n + 2] + 1) >> 1;
        rgba[o * 4 + 3] = (src[i + 3] + src[n + 3] + 1) >> 1;
        if (extra) extra[o] = (planes.extra![p] + planes.extra![q] + 1) >> 1;
        if (protect) protect[o] = planes.protect![p];
        o += 1;
      }
    }
    return { width: w, height: H, rgba, extra, protect };
  }

  /** The picture at `target` columns. */
  resizeTo(target: number): Planes {
    const t = Math.max(1, Math.round(target));
    const W = this.width;
    if (t === W) return this.planes;
    if (W < MIN_CARVE || this.height < 2) return resizePlanes(this.planes, t, this.height);
    if (t < W) return this.shrink(W - t);
    const stage = Math.max(1, Math.min(this.capacity, Math.floor(W * STAGE)));
    if (t - W <= stage) return this.grow(t - W);
    // Further than one stage reaches: grow by a stage, then carry on from that picture.
    if (!this.grown) {
      const first = progressSpan(0, stage / (t - W), () => this.grow(stage));
      this.grown = new SeamCarver(first, this.skin);
    }
    const grown = this.grown;
    return progressSpan(stage / (t - W), 1, () => grown.resizeTo(t));
  }
}

/** The picture on its side: columns become rows. */
export const transposePlanes = (p: Planes): Planes => {
  const { width: W, height: H } = p;
  const src32 = words(p.rgba);
  const rgba = new Uint8ClampedArray(W * H * 4);
  const out32 = new Uint32Array(rgba.buffer);
  const extra = p.extra ? new Uint8ClampedArray(W * H) : null;
  const protect = p.protect ? new Float32Array(W * H) : null;
  for (let y = 0; y < H; y += 1) {
    for (let x = 0; x < W; x += 1) {
      const from = y * W + x;
      const to = x * H + y;
      out32[to] = src32[from];
      if (extra) extra[to] = p.extra![from];
      if (protect) protect[to] = p.protect![from];
    }
  }
  return { width: H, height: W, rgba, extra, protect };
};

/** Plainly resized, every channel: the part of the change that isn't content-aware. */
export const resizePlanes = (p: Planes, width: number, height: number): Planes => {
  const w = Math.max(1, Math.round(width));
  const h = Math.max(1, Math.round(height));
  if (w === p.width && h === p.height) return p;
  const img = resample({ width: p.width, height: p.height, data: p.rgba }, w, h, "bilinear");
  let extra: Uint8ClampedArray | null = null;
  if (p.extra) {
    // The mask rides in the red channel of a picture of its own.
    const grey = new Uint8ClampedArray(p.width * p.height * 4);
    for (let i = 0; i < p.extra.length; i += 1) {
      grey[i * 4] = p.extra[i];
      grey[i * 4 + 3] = 255;
    }
    const scaled = resample({ width: p.width, height: p.height, data: grey }, w, h, "bilinear");
    extra = new Uint8ClampedArray(w * h);
    for (let i = 0; i < extra.length; i += 1) extra[i] = scaled.data[i * 4];
  }
  return { width: w, height: h, rgba: img.data, extra, protect: null };
};

/**
 * One picture, ready to be scaled to any size: the seams down its columns
 * found once, and those along its rows found for the width last asked for.
 */
export class ContentAwareScaler {
  private readonly columns: SeamCarver;
  private rows: { width: number; carver: SeamCarver } | null = null;

  constructor(
    private readonly source: Planes,
    private readonly skin = false
  ) {
    this.columns = new SeamCarver(source, skin);
  }

  get width() {
    return this.source.width;
  }

  get height() {
    return this.source.height;
  }

  /**
   * The picture at `width` × `height` px. `amount` (0…1) is how much of the
   * change is content-aware, as Photoshop's Amount: the rest is a plain resize.
   */
  resize(width: number, height: number, amount = 1): Pixels & { extra: Uint8ClampedArray | null } {
    const W = this.source.width;
    const H = this.source.height;
    const tw = Math.max(1, Math.round(width));
    const th = Math.max(1, Math.round(height));
    const a = Math.min(1, Math.max(0, amount));
    const cw = Math.max(1, Math.round(W + (tw - W) * a));
    const ch = Math.max(1, Math.round(H + (th - H) * a));
    // The work each direction will take, roughly, to share the progress bar fairly.
    const across = Math.abs(cw - W) * H;
    const down = Math.abs(ch - H) * cw;
    const split = across + down > 0 ? across / (across + down) : 1;

    let out = progressSpan(0, split, () => this.columns.resizeTo(cw));
    if (ch !== H) {
      if (!this.rows || this.rows.width !== cw) this.rows = { width: cw, carver: new SeamCarver(transposePlanes(out), this.skin) };
      const carver = this.rows.carver;
      out = transposePlanes(progressSpan(split, 1, () => carver.resizeTo(ch)));
    }
    out = resizePlanes(out, tw, th);
    // Never hand out the source's own buffers: the caller may give them away.
    const rgba = out.rgba === this.source.rgba ? new Uint8ClampedArray(out.rgba) : out.rgba;
    const extra = out.extra && out.extra === this.source.extra ? new Uint8ClampedArray(out.extra) : out.extra ?? null;
    return { width: out.width, height: out.height, data: rgba, extra };
  }
}
