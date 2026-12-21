/**
 * Edit ▸ Pattern Maker: a seamless repeating tile made from a picture (the
 * selection, a layer, or the whole label).
 *
 * In order:
 *
 *  1. **Spacing**: a transparent margin round the picture, so a motif (a
 *     logo, an icon) repeats with room between copies.
 *  2. **Even out lighting**: a picture photographed under uneven light is
 *     brighter on one side; repeated, that shows as a grid of light and dark
 *     tiles even when the edges meet. Each pixel is divided by the picture's
 *     large-scale brightness there.
 *  3. **Wrap-around blend**: each edge of the tile is blended into the
 *     picture it will actually meet in the repeat, so what leaves one side
 *     arrives at the other — along the path where the two pictures agree
 *     best (so a motif isn't left as a faint double), or as an even fade. In a half-drop the right-hand neighbour sits
 *     half a tile lower, so the right edge is blended into the left edge
 *     half a tile further down; in a brick repeat the same goes for the
 *     bottom edge. The blend uses the picture's own margin (as Seamless
 *     edges does in Edit ▸ Fill), so the tile comes out that much smaller.
 *     Mirrored edges meet their own reflection: they need no blend.
 *  4. **The repeat unit**: the repeat baked into one rectangle — a
 *     half-drop of ½ is two tiles across, a mirror both ways two by two —
 *     so the result repeats correctly laid edge to edge, as every pattern
 *     in the library is.
 *
 * Pure: no canvas, so it runs and is tested anywhere.
 */
import type { Rgba } from "./blend";
import { boxPlane } from "../stylize/model";

export type RepeatType = "grid" | "brick" | "halfDrop" | "mirror";
/**
 * How each edge strip goes from the neighbour's picture to the tile's own:
 * "seam" cuts along the path where the two agree best and feathers only a
 * few pixels either side of it, so a motif comes wholly from one or the
 * other (no faint double images); "fade" cross-fades evenly across the
 * whole strip — softest on even textures and gradients.
 */
export type BlendStyle = "seam" | "fade";
export type MirrorAxes = "across" | "down" | "both";

/** How far a brick row or a half-drop column is moved, as a fraction of a tile — the steps Illustrator offers. */
export const OFFSETS = ["1/2", "1/3", "2/3", "1/4", "3/4"] as const;
export type Offset = (typeof OFFSETS)[number];

export interface PatternMakerSettings {
  repeat: RepeatType;
  /** Brick and half-drop: how far each row (brick) or column (half-drop) moves along. */
  offset: Offset;
  /** Mirror: which neighbours are mirror images. */
  mirror: MirrorAxes;
  /** % of the picture's size added as transparent space round it (0–200). */
  spacing: number;
  /** % of the tile cross-faded into its neighbours at each edge (0–50). */
  blend: number;
  blendStyle: BlendStyle;
  /** Divide out the picture's large-scale brightness. */
  evenLighting: boolean;
}

export const DEFAULT_MAKER: PatternMakerSettings = { repeat: "grid", offset: "1/2", mirror: "both", spacing: 0, blend: 15, blendStyle: "seam", evenLighting: false };

/** The repeat unit is kept at most this many pixels along its longer side: the library lives in browser storage. */
export const UNIT_MAX_PX = 768;

export interface PatternSource {
  img: Rgba;
  /** Its size on the label, mm. */
  widthMm: number;
  heightMm: number;
}

export interface MadePattern {
  /** The repeat unit, ready to lay edge to edge. */
  img: Rgba;
  widthMm: number;
  heightMm: number;
  /** One tile inside the unit: how many across and down it holds (for drawing the repeat on the preview). */
  across: number;
  down: number;
}

export const offsetFraction = (o: Offset): { p: number; q: number } => {
  const [p, q] = o.split("/").map(Number);
  return { p, q };
};

/** How many tiles the repeat unit holds across and down. */
export const unitShape = (s: Pick<PatternMakerSettings, "repeat" | "offset" | "mirror">): { across: number; down: number } => {
  const { q } = offsetFraction(s.offset);
  switch (s.repeat) {
    case "grid":
      return { across: 1, down: 1 };
    case "brick":
      return { across: 1, down: q };
    case "halfDrop":
      return { across: q, down: 1 };
    case "mirror":
      return { across: s.mirror === "down" ? 1 : 2, down: s.mirror === "across" ? 1 : 2 };
  }
};

/* -------------------------------------------------------------------------
 * Pixels
 * ---------------------------------------------------------------------- */

const blank = (width: number, height: number): Rgba => ({ width, height, data: new Uint8ClampedArray(width * height * 4) });

/** Bilinear resize with the edges held (the picture isn't periodic yet). Premultiplied, so a transparent pixel lends no colour. */
export const resizeClamp = (img: Rgba, width: number, height: number): Rgba => {
  if (img.width === width && img.height === height) return img;
  const out = blank(width, height);
  const sx = img.width / width;
  const sy = img.height / height;
  // Shrinking by more than half: average whole blocks first (so fine detail doesn't alias), leaving under 2× for the bilinear step.
  if (sx > 2 || sy > 2) return resizeClamp(boxDown(img, Math.max(1, Math.floor(sx)), Math.max(1, Math.floor(sy))), width, height);
  const d = img.data;
  for (let y = 0; y < height; y += 1) {
    const fy = Math.min(img.height - 1, Math.max(0, (y + 0.5) * sy - 0.5));
    const y0 = Math.floor(fy);
    const y1 = Math.min(img.height - 1, y0 + 1);
    const ty = fy - y0;
    for (let x = 0; x < width; x += 1) {
      const fx = Math.min(img.width - 1, Math.max(0, (x + 0.5) * sx - 0.5));
      const x0 = Math.floor(fx);
      const x1 = Math.min(img.width - 1, x0 + 1);
      const tx = fx - x0;
      const w = [(1 - tx) * (1 - ty), tx * (1 - ty), (1 - tx) * ty, tx * ty];
      const at = [(y0 * img.width + x0) * 4, (y0 * img.width + x1) * 4, (y1 * img.width + x0) * 4, (y1 * img.width + x1) * 4];
      let a = 0;
      const c = [0, 0, 0];
      for (let k = 0; k < 4; k += 1) {
        const ak = (d[at[k] + 3] / 255) * w[k];
        a += ak;
        for (let ch = 0; ch < 3; ch += 1) c[ch] += d[at[k] + ch] * ak;
      }
      const o = (y * width + x) * 4;
      if (a > 0) for (let ch = 0; ch < 3; ch += 1) out.data[o + ch] = c[ch] / a;
      out.data[o + 3] = a * 255;
    }
  }
  return out;
};

/**
 * A tile that repeats, resized so that it still repeats: sampled with
 * wrap-around, so its last column blends into its first and no seam is made
 * at the edges. Premultiplied. Shrinking only (for storage).
 */
export const resizeWrap = (img: Rgba, width: number, height: number): Rgba => {
  if (img.width === width && img.height === height) return img;
  const out = blank(width, height);
  const sx = img.width / width;
  const sy = img.height / height;
  // Each output pixel averages the source pixels it covers (a box), read round the edges.
  for (let y = 0; y < height; y += 1) {
    const y0 = y * sy;
    const y1 = (y + 1) * sy;
    for (let x = 0; x < width; x += 1) {
      const x0 = x * sx;
      const x1 = (x + 1) * sx;
      let a = 0;
      let area = 0;
      const c = [0, 0, 0];
      for (let yy = Math.floor(y0); yy < Math.ceil(y1); yy += 1) {
        const wy = Math.min(y1, yy + 1) - Math.max(y0, yy);
        if (wy <= 0) continue;
        const ry = mod(yy, img.height);
        for (let xx = Math.floor(x0); xx < Math.ceil(x1); xx += 1) {
          const wx = Math.min(x1, xx + 1) - Math.max(x0, xx);
          if (wx <= 0) continue;
          const i = (ry * img.width + mod(xx, img.width)) * 4;
          const k = wx * wy;
          const al = (img.data[i + 3] / 255) * k;
          a += al;
          area += k;
          for (let ch = 0; ch < 3; ch += 1) c[ch] += img.data[i + ch] * al;
        }
      }
      const o = (y * width + x) * 4;
      if (a > 0) for (let ch = 0; ch < 3; ch += 1) out.data[o + ch] = c[ch] / a;
      out.data[o + 3] = (a / Math.max(1e-9, area)) * 255;
    }
  }
  return out;
};

/** Average each `fx` × `fy` block (premultiplied). */
const boxDown = (img: Rgba, fx: number, fy: number): Rgba => {
  const width = Math.max(1, Math.floor(img.width / fx));
  const height = Math.max(1, Math.floor(img.height / fy));
  const out = blank(width, height);
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      let a = 0;
      const c = [0, 0, 0];
      for (let yy = y * fy; yy < (y + 1) * fy; yy += 1) {
        for (let xx = x * fx; xx < (x + 1) * fx; xx += 1) {
          const i = (yy * img.width + xx) * 4;
          const al = img.data[i + 3] / 255;
          a += al;
          for (let ch = 0; ch < 3; ch += 1) c[ch] += img.data[i + ch] * al;
        }
      }
      const o = (y * width + x) * 4;
      if (a > 0) for (let ch = 0; ch < 3; ch += 1) out.data[o + ch] = c[ch] / a;
      out.data[o + 3] = (a / (fx * fy)) * 255;
    }
  }
  return out;
};

/** A transparent margin of `left`/`top`… px round the picture. */
const pad = (img: Rgba, px: number, py: number): Rgba => {
  if (px <= 0 && py <= 0) return img;
  const out = blank(img.width + 2 * px, img.height + 2 * py);
  for (let y = 0; y < img.height; y += 1) out.data.set(img.data.subarray(y * img.width * 4, (y + 1) * img.width * 4), ((y + py) * out.width + px) * 4);
  return out;
};

/**
 * The picture with its large-scale brightness divided out: each pixel
 * scaled by the picture's average brightness over its local brightness
 * (a blur a sixth of the picture wide), within 0.5–2× so deep shadows and
 * highlights aren't blown. Transparent parts don't count.
 */
export const evenLighting = (img: Rgba): Rgba => {
  const { width: w, height: h, data: d } = img;
  const n = w * h;
  const lum = new Float32Array(n);
  const alpha = new Float32Array(n);
  let sum = 0;
  let weight = 0;
  for (let i = 0; i < n; i += 1) {
    const a = d[i * 4 + 3] / 255;
    const l = (0.299 * d[i * 4] + 0.587 * d[i * 4 + 1] + 0.114 * d[i * 4 + 2]) / 255;
    lum[i] = l * a;
    alpha[i] = a;
    sum += l * a;
    weight += a;
  }
  if (weight < 1) return img;
  const mean = sum / weight;
  const r = Math.max(1, Math.round(Math.max(w, h) / 12));
  const blur = (p: Float32Array) => boxPlane(boxPlane(boxPlane(p, w, h, r), w, h, r), w, h, r);
  const L = blur(lum);
  const A = blur(alpha);
  const out = new Uint8ClampedArray(d);
  for (let i = 0; i < n; i += 1) {
    if (A[i] < 1e-3) continue;
    const local = L[i] / A[i];
    const k = Math.min(2, Math.max(0.5, local > 1e-3 ? mean / local : 1));
    out[i * 4] = d[i * 4] * k;
    out[i * 4 + 1] = d[i * 4 + 1] * k;
    out[i * 4 + 2] = d[i * 4 + 2] * k;
  }
  return { width: w, height: h, data: out };
};

/* -------------------------------------------------------------------------
 * The wrap-around blend
 * ---------------------------------------------------------------------- */

export interface Lattice {
  /** How the strips are blended (default "fade"). */
  style?: BlendStyle;
  /** px of the picture cross-faded across the left/right edges, and the top/bottom ones (0: none). */
  ox: number;
  oy: number;
  /** Half-drop: how far down the right-hand neighbour sits, px of the finished tile. */
  drop: number;
  /** Brick: how far right the neighbour below sits, px of the finished tile. */
  brick: number;
}

const smooth = (i: number, overlap: number) => {
  if (i >= overlap) return 1;
  // (Only called inside a strip, so overlap > 0 here.)
  const t = (i + 0.5) / overlap;
  return t * t * (3 - 2 * t);
};

const mod = (v: number, n: number) => ((v % n) + n) % n;

/** Premultiplied float RGBA: what the blend passes work in. */
interface Plane {
  width: number;
  height: number;
  data: Float32Array;
}

const toPlane = (img: Rgba): Plane => {
  const data = new Float32Array(img.data.length);
  for (let i = 0; i < data.length; i += 4) {
    const a = img.data[i + 3] / 255;
    data[i] = img.data[i] * a;
    data[i + 1] = img.data[i + 1] * a;
    data[i + 2] = img.data[i + 2] * a;
    data[i + 3] = a;
  }
  return { width: img.width, height: img.height, data };
};

const fromPlane = (p: Plane): Rgba => {
  const out = blank(p.width, p.height);
  for (let i = 0; i < p.data.length; i += 4) {
    const a = p.data[i + 3];
    if (a > 0) {
      out.data[i] = p.data[i] / a;
      out.data[i + 1] = p.data[i + 1] / a;
      out.data[i + 2] = p.data[i + 2] / a;
    }
    out.data[i + 3] = a * 255;
  }
  return out;
};

/**
 * The weights across a strip `n` px wide for each of `m` lines: how much of
 * the tile's own picture shows at each place (0 at the tile's edge, where
 * the neighbour's picture is, 1 at the strip's far side). `cost(line, i)`
 * is how much the two pictures differ there.
 *
 * "fade" is a smooth ramp across the whole strip. "seam" finds the path —
 * one place per line, moving at most one pixel from line to line — where
 * the two differ least in all (dynamic programming, as in Efros & Freeman's
 * image quilting), and ramps only over a few pixels either side of it. The
 * path keeps a feather's width from both ends of the strip, so the tile's
 * edge is still all neighbour and the strip's far side all tile.
 *
 * `cyclic`: the last line is next to the first in the repeat (the strip
 * runs the whole way round the tile), so the path must end beside where it
 * began, or the cut would jump there. It is found again with its start
 * pinned where the free path started, and its end kept within a pixel.
 */
const stripWeights = (n: number, m: number, style: BlendStyle, cost: (line: number, i: number) => number, cyclic = false): Float32Array => {
  const out = new Float32Array(m * n);
  if (style === "fade" || n < 6) {
    for (let j = 0; j < m; j += 1) for (let i = 0; i < n; i += 1) out[j * n + i] = smooth(i, n);
    return out;
  }
  const feather = Math.max(2, Math.round(n / 6));
  const lo = feather;
  const hi = n - 1 - feather;
  const span = hi - lo + 1;
  const costs = new Float64Array(m * span);
  for (let j = 0; j < m; j += 1) for (let i = 0; i < span; i += 1) costs[j * span + i] = cost(j, lo + i);
  // The cheapest path (one place per line, at most a pixel's move between lines), optionally starting at `start`
  // and ending within a pixel of it.
  const cheapest = (start: number | null): Int32Array => {
    const acc = new Float64Array(m * span);
    const from = new Int8Array(m * span);
    for (let i = 0; i < span; i += 1) acc[i] = start === null || i === start ? costs[i] : Infinity;
    for (let j = 1; j < m; j += 1) {
      for (let i = 0; i < span; i += 1) {
        let best = acc[(j - 1) * span + i];
        let step = 0;
        if (i > 0 && acc[(j - 1) * span + i - 1] < best) (best = acc[(j - 1) * span + i - 1]), (step = -1);
        if (i < span - 1 && acc[(j - 1) * span + i + 1] < best) (best = acc[(j - 1) * span + i + 1]), (step = 1);
        acc[j * span + i] = best + costs[j * span + i];
        from[j * span + i] = step;
      }
    }
    let at = -1;
    for (let i = 0; i < span; i += 1) {
      if (start !== null && Math.abs(i - start) > 1) continue;
      if (at < 0 || acc[(m - 1) * span + i] < acc[(m - 1) * span + at]) at = i;
    }
    const path = new Int32Array(m);
    for (let j = m - 1; j >= 0; j -= 1) {
      path[j] = at;
      at += from[j * span + at];
    }
    return path;
  };
  let path = cheapest(null);
  if (cyclic && m > 2) path = cheapest(path[0]);
  for (let j = 0; j < m; j += 1) path[j] += lo;
  for (let j = 0; j < m; j += 1) {
    const c = path[j];
    for (let i = 0; i < n; i += 1) {
      const t = Math.min(1, Math.max(0, (i - c + feather + 0.5) / (2 * feather)));
      out[j * n + i] = t * t * (3 - 2 * t);
    }
  }
  return out;
};

/** How different two premultiplied pixels are (squared, colour and coverage). */
const pixelCost = (d: Float32Array, a: number, b: number) => {
  let e = 0;
  for (let c = 0; c < 3; c += 1) {
    const v = d[a + c] - d[b + c];
    e += v * v;
  }
  const al = (d[a + 3] - d[b + 3]) * 255;
  return e + al * al;
};

/**
 * Left and right edges: `ox` px narrower, its first `ox` columns going from
 * the left neighbour's overhang (columns `w`… of the picture) into its own.
 * The neighbour sits `drop` rows lower, so its row for row `y` is `y + drop`.
 */
const blendAcross = (src: Plane, ox: number, drop: number, style: BlendStyle, cyclic: boolean): Plane => {
  const { width: W, height: H, data } = src;
  const w = W - ox;
  const neighbourRow = (y: number) => mod(y + drop, H);
  const t = stripWeights(ox, H, style, (y, x) => pixelCost(data, (y * W + x) * 4, (neighbourRow(y) * W + x + w) * 4), cyclic);
  const out = new Float32Array(w * H * 4);
  for (let y = 0; y < H; y += 1) {
    const ny = neighbourRow(y);
    for (let x = 0; x < w; x += 1) {
      const a = (y * W + x) * 4;
      const o = (y * w + x) * 4;
      if (x >= ox) {
        out[o] = data[a];
        out[o + 1] = data[a + 1];
        out[o + 2] = data[a + 2];
        out[o + 3] = data[a + 3];
        continue;
      }
      const k = t[y * ox + x];
      const b = (ny * W + x + w) * 4;
      for (let c = 0; c < 4; c += 1) out[o + c] = data[a + c] * k + data[b + c] * (1 - k);
    }
  }
  return { width: w, height: H, data: out };
};

/** Top and bottom edges, the same way: the neighbour above sits `brick` columns to the left, so its column for `x` is `x + brick`. */
const blendDown = (src: Plane, oy: number, brick: number, style: BlendStyle, cyclic: boolean): Plane => {
  const { width: W, height: H, data } = src;
  const h = H - oy;
  const neighbourCol = (x: number) => mod(x + brick, W);
  const t = stripWeights(oy, W, style, (x, y) => pixelCost(data, (y * W + x) * 4, ((y + h) * W + neighbourCol(x)) * 4), cyclic);
  const out = new Float32Array(W * h * 4);
  for (let y = 0; y < h; y += 1) {
    for (let x = 0; x < W; x += 1) {
      const a = (y * W + x) * 4;
      if (y >= oy) {
        out[a] = data[a];
        out[a + 1] = data[a + 1];
        out[a + 2] = data[a + 2];
        out[a + 3] = data[a + 3];
        continue;
      }
      const k = t[x * oy + y];
      const b = ((y + h) * W + neighbourCol(x)) * 4;
      for (let c = 0; c < 4; c += 1) out[a + c] = data[a + c] * k + data[b + c] * (1 - k);
    }
  }
  return { width: W, height: h, data: out };
};

/**
 * A tile `ox` × `oy` px smaller than the picture, whose edges meet the
 * neighbours the lattice puts beside it without a seam: each edge strip is
 * faded from the neighbour's overhang (the picture's own margin past the
 * tile) into the tile's own picture.
 *
 * The two directions are blended one after the other, the straight one
 * first: a half-drop is blended down (its columns are straight) and then
 * across, against the down-blended picture as far down as the drop puts
 * the neighbour; a brick the other way round. Then every seam is faded
 * against exactly what lies next to it in the repeat — including where a
 * shifted neighbour's edge falls inside the other strip.
 */
export const blendForLattice = (img: Rgba, lattice: Lattice): Rgba => {
  const ox = Math.max(0, Math.min(Math.floor(img.width / 2), Math.round(lattice.ox)));
  const oy = Math.max(0, Math.min(Math.floor(img.height / 2), Math.round(lattice.oy)));
  if (ox === 0 && oy === 0) return img;
  const w = img.width - ox;
  const h = img.height - oy;
  const drop = mod(Math.round(lattice.drop), h);
  const brick = mod(Math.round(lattice.brick), w);
  const plane = toPlane(img);
  const style = lattice.style ?? "fade";
  // The second pass runs the whole way round the finished tile (its last line meets its first): its cut must close.
  const tile = drop
    ? blendAcross(blendDown(plane, oy, 0, style, false), ox, drop, style, oy > 0)
    : blendDown(blendAcross(plane, ox, 0, style, false), oy, brick, style, ox > 0);
  return fromPlane(tile);
};

/* -------------------------------------------------------------------------
 * The repeat unit
 * ---------------------------------------------------------------------- */

/** Copy `tile` into `unit` at (x0, y0), wrapping round the unit's edges, mirrored as asked. */
const place = (unit: Rgba, tile: Rgba, x0: number, y0: number, flipX = false, flipY = false) => {
  const { width: tw, height: th } = tile;
  for (let y = 0; y < th; y += 1) {
    const sy = flipY ? th - 1 - y : y;
    const uy = mod(y0 + y, unit.height);
    for (let x = 0; x < tw; x += 1) {
      const sx = flipX ? tw - 1 - x : x;
      const ux = mod(x0 + x, unit.width);
      const s = (sy * tw + sx) * 4;
      const o = (uy * unit.width + ux) * 4;
      unit.data[o] = tile.data[s];
      unit.data[o + 1] = tile.data[s + 1];
      unit.data[o + 2] = tile.data[s + 2];
      unit.data[o + 3] = tile.data[s + 3];
    }
  }
};

/** The repeat baked into one rectangle that tiles edge to edge. */
export const bakeUnit = (tile: Rgba, s: Pick<PatternMakerSettings, "repeat" | "offset" | "mirror">): Rgba => {
  const { across, down } = unitShape(s);
  const { width: w, height: h } = tile;
  const unit = blank(w * across, h * down);
  const { p, q } = offsetFraction(s.offset);
  switch (s.repeat) {
    case "grid":
      return tile;
    case "brick":
      for (let r = 0; r < down; r += 1) place(unit, tile, Math.round((r * p * w) / q), r * h);
      return unit;
    case "halfDrop":
      for (let c = 0; c < across; c += 1) place(unit, tile, c * w, Math.round((c * p * h) / q));
      return unit;
    case "mirror":
      for (let r = 0; r < down; r += 1) for (let c = 0; c < across; c += 1) place(unit, tile, c * w, r * h, c % 2 === 1, r % 2 === 1);
      return unit;
  }
};

/* -------------------------------------------------------------------------
 * All together
 * ---------------------------------------------------------------------- */

/** A size `n` nudged to the nearest multiple of `q` (at least `q`). */
const multipleOf = (n: number, q: number) => Math.max(q, Math.round(n / q) * q);

/** The seamless repeat unit for a picture and the maker's settings. */
export const makePattern = (source: PatternSource, s: PatternMakerSettings): MadePattern => {
  const { across, down } = unitShape(s);
  const spacing = Math.min(200, Math.max(0, s.spacing)) / 100;
  // Spacing first: half on each side.
  let img = pad(source.img, Math.round((source.img.width * spacing) / 2), Math.round((source.img.height * spacing) / 2));
  const widthMm = source.widthMm * (img.width / source.img.width);
  const heightMm = source.heightMm * (img.height / source.img.height);
  // Small enough that the unit fits the library's limit.
  const k = Math.min(1, UNIT_MAX_PX / Math.max(img.width * across, img.height * down));
  if (k < 1) img = resizeClamp(img, Math.max(2, Math.round(img.width * k)), Math.max(2, Math.round(img.height * k)));
  if (s.evenLighting) img = evenLighting(img);

  const share = Math.min(50, Math.max(0, s.blend)) / 100;
  const mirrorX = s.repeat === "mirror" && s.mirror !== "down";
  const mirrorY = s.repeat === "mirror" && s.mirror !== "across";
  let ox = mirrorX ? 0 : Math.round(img.width * share);
  let oy = mirrorY ? 0 : Math.round(img.height * share);
  // A brick or half-drop moves by a fraction of the tile: the tile is made an exact multiple of its steps, so the repeat closes.
  const { p, q } = offsetFraction(s.offset);
  const qx = s.repeat === "brick" ? q : 1;
  const qy = s.repeat === "halfDrop" ? q : 1;
  if (qx > 1 || qy > 1) {
    const w = multipleOf(img.width - ox, qx);
    const h = multipleOf(img.height - oy, qy);
    const W = w + ox;
    const H = h + oy;
    // A pixel or two of resampling: the picture keeps its size on the label.
    if (W !== img.width || H !== img.height) img = resizeClamp(img, W, H);
  }
  ox = Math.min(ox, Math.floor(img.width / 2));
  oy = Math.min(oy, Math.floor(img.height / 2));
  const w = img.width - ox;
  const h = img.height - oy;
  const tile = blendForLattice(img, {
    style: s.blendStyle,
    ox,
    oy,
    drop: s.repeat === "halfDrop" ? (h * p) / q : 0,
    brick: s.repeat === "brick" ? (w * p) / q : 0,
  });
  // The blend overlaps neighbours: each tile covers that much less of the label.
  const tileWmm = widthMm * (tile.width / img.width);
  const tileHmm = heightMm * (tile.height / img.height);
  return { img: bakeUnit(tile, s), widthMm: tileWmm * across, heightMm: tileHmm * down, across, down };
};

/* -------------------------------------------------------------------------
 * Checking a seam
 * ---------------------------------------------------------------------- */

/**
 * How much a tile's edges jump where it meets itself, laid edge to edge:
 * the mean colour step across the wrap-around seams, over the mean step
 * between neighbouring pixels anywhere else. About 1: the seam is no
 * different from the rest of the picture; well above 1, it shows.
 */
export const seamScore = (img: Rgba): number => {
  const { width: w, height: h, data: d } = img;
  const step = (i: number, j: number) => {
    const a = d[i + 3] / 255;
    const b = d[j + 3] / 255;
    return (Math.abs(d[i] * a - d[j] * b) + Math.abs(d[i + 1] * a - d[j + 1] * b) + Math.abs(d[i + 2] * a - d[j + 2] * b)) / 3 + Math.abs(d[i + 3] - d[j + 3]) / 3;
  };
  let seam = 0;
  let seamN = 0;
  let inside = 0;
  let insideN = 0;
  for (let y = 0; y < h; y += 1) {
    for (let x = 0; x < w; x += 1) {
      const i = (y * w + x) * 4;
      const right = (y * w + ((x + 1) % w)) * 4;
      const below = (((y + 1) % h) * w + x) * 4;
      const sx = step(i, right);
      const sy = step(i, below);
      if (x === w - 1) {
        seam += sx;
        seamN += 1;
      } else {
        inside += sx;
        insideN += 1;
      }
      if (y === h - 1) {
        seam += sy;
        seamN += 1;
      } else {
        inside += sy;
        insideN += 1;
      }
    }
  }
  const mean = inside / Math.max(1, insideN);
  return seam / Math.max(1, seamN) / Math.max(0.5, mean);
};
