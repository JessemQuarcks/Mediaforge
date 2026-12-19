/**
 * Putting the aligned photos together: each drawn through its warp onto the
 * panorama, their exposure and colour evened out, a seam found through each
 * overlap where the photos agree, the seams blended, and the result cropped
 * to the largest rectangle the photos fill.
 *
 * The result is a layer per photo with a layer mask, not one flat picture:
 * the masks do the blending, so a seam can be touched up by painting on
 * them. They are worked out so that the stack — each layer drawn over the
 * ones below through its mask — gives exactly the blend: with blend weights
 * w (summing to 1 wherever there are photos), layer k's mask is
 * w_k ÷ (w_1 + … + w_k), counting from the bottom.
 *
 * Pure: tested on photos made in the test.
 */
import type { Rgba } from "./features";
import { blurGray } from "./features";
import type { Alignment, Size, Warp } from "./align";
import { backward, forward } from "./align";
import type { Mat3 } from "./geometry";
import { inv3, solve } from "./geometry";
import { progressSpan, reportProgress } from "../jobs/progress";

export interface ComposeOptions {
  /** Find seams and blend across them through the layers' masks. Off: the layers are only stacked. */
  blend: boolean;
  /** Even out exposure and colour between the photos. */
  tones: boolean;
  /** Crop to the largest rectangle the photos fill, leaving no empty corners. */
  crop: boolean;
  /** The panorama's longer side, at most (px). */
  maxSide: number;
  /** The panorama's area, at most (px²). */
  maxArea?: number;
}

export interface GreyPlane {
  width: number;
  height: number;
  data: Uint8ClampedArray;
}

export interface PanoramaLayer {
  /** Which of the photos given this is. */
  index: number;
  /** Its top-left corner in the panorama (px). */
  x: number;
  y: number;
  img: Rgba;
  /** Its layer mask, stretched over the layer (smaller than the layer: blends are smooth). Null when not blending. */
  mask: GreyPlane | null;
}

export interface Composite {
  width: number;
  height: number;
  /** Bottom first. */
  layers: PanoramaLayer[];
  /** The colour gain each photo was given (R, G, B), for the record. */
  gains: [number, number, number][];
  cropped: boolean;
}

/** Seams and blends are worked out on a grid of at most this many cells along the longer side. */
const GRID_MAX = 1024;
/** The exposure field is smoothed on a grid of at most this many cells along the longer side. */
const LEVEL_MAX = 128;

interface Placed {
  index: number;
  warp: Warp;
  inverse: Mat3 | null;
  src: Rgba;
  /** Its cells on the whole grid, [x0, x1) × [y0, y1). */
  x0: number;
  y0: number;
  x1: number;
  y1: number;
  /** Over those cells: 1 where the photo fills the cell and every cell round it. */
  valid: Uint8Array;
  img?: Rgba;
}

/* ------------------------------------------------------------------ helpers */

/** The largest rectangle of set cells (the classic histogram method), or null where none is set. */
export const largestRectangle = (mask: Uint8Array, width: number, height: number): { x: number; y: number; width: number; height: number } | null => {
  const heights = new Int32Array(width);
  let best: { x: number; y: number; width: number; height: number } | null = null;
  let bestArea = 0;
  const stack: number[] = [];
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) heights[x] = mask[y * width + x] ? heights[x] + 1 : 0;
    stack.length = 0;
    for (let x = 0; x <= width; x += 1) {
      const h = x < width ? heights[x] : 0;
      while (stack.length && heights[stack[stack.length - 1]] >= h) {
        const top = stack.pop() as number;
        const hh = heights[top];
        const left = stack.length ? stack[stack.length - 1] + 1 : 0;
        const area = hh * (x - left);
        if (area > bestArea) {
          bestArea = area;
          best = { x: left, y: y - hh + 1, width: x - left, height: hh };
        }
      }
      stack.push(x);
    }
  }
  return best;
};

/** How far each set cell is from the nearest unset one (or the edge), in cells: a 3-4 chamfer, divided by 3. */
export const distanceInside = (mask: Uint8Array, width: number, height: number): Float32Array => {
  const big = 1e9;
  const d = new Float32Array(width * height);
  for (let i = 0; i < d.length; i += 1) d[i] = mask[i] ? big : 0;
  const at = (x: number, y: number) => (x < 0 || y < 0 || x >= width || y >= height ? 0 : d[y * width + x]);
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const i = y * width + x;
      if (!d[i]) continue;
      d[i] = Math.min(d[i], at(x - 1, y) + 3, at(x, y - 1) + 3, at(x - 1, y - 1) + 4, at(x + 1, y - 1) + 4);
    }
  }
  for (let y = height - 1; y >= 0; y -= 1) {
    for (let x = width - 1; x >= 0; x -= 1) {
      const i = y * width + x;
      if (!d[i]) continue;
      d[i] = Math.min(d[i], at(x + 1, y) + 3, at(x, y + 1) + 3, at(x + 1, y + 1) + 4, at(x - 1, y + 1) + 4);
    }
  }
  for (let i = 0; i < d.length; i += 1) d[i] /= 3;
  return d;
};

/** RGBA at (x, y) of a photo, between pixels by bilinear interpolation; false outside it. */
const sampleInto = (img: Rgba, x: number, y: number, out: Uint8ClampedArray, at: number): boolean => {
  const { width: w, height: h, data } = img;
  if (!(x >= -0.5 && y >= -0.5 && x <= w - 0.5 && y <= h - 0.5)) return false;
  const cx = x < 0 ? 0 : x > w - 1 ? w - 1 : x;
  const cy = y < 0 ? 0 : y > h - 1 ? h - 1 : y;
  const x0 = Math.floor(cx);
  const y0 = Math.floor(cy);
  const x1 = x0 + 1 < w ? x0 + 1 : x0;
  const y1 = y0 + 1 < h ? y0 + 1 : y0;
  const fx = cx - x0;
  const fy = cy - y0;
  const i00 = (y0 * w + x0) * 4;
  const i10 = (y0 * w + x1) * 4;
  const i01 = (y1 * w + x0) * 4;
  const i11 = (y1 * w + x1) * 4;
  for (let c = 0; c < 3; c += 1) {
    const a = data[i00 + c] + (data[i10 + c] - data[i00 + c]) * fx;
    const b = data[i01 + c] + (data[i11 + c] - data[i01 + c]) * fx;
    out[at + c] = a + (b - a) * fy;
  }
  out[at + 3] = 255;
  return true;
};

/* ------------------------------------------------------------------ exposure */

/**
 * One gain per photo and channel that makes the overlaps agree, pulled
 * gently towards 1 so the panorama as a whole keeps its exposure (Brown and
 * Lowe's gain compensation). `mean[i][j]` is photo i's mean in its overlap
 * with j, over `count[i][j]` samples.
 */
export const solveGains = (mean: number[][], count: number[][]): number[] => {
  const n = mean.length;
  const sigmaN = 10;
  // Brown and Lowe use 0.1; a looser pull lets a photo a stop off be brought all the way back.
  const sigmaG = 0.25;
  const A = new Float64Array(n * n);
  const b = new Float64Array(n);
  for (let i = 0; i < n; i += 1) {
    for (let j = 0; j < n; j += 1) {
      if (i === j || !count[i][j]) continue;
      const N = count[i][j];
      A[i * n + i] += N / (sigmaG * sigmaG) + (2 * N * mean[i][j] * mean[i][j]) / (sigmaN * sigmaN);
      A[i * n + j] -= (2 * N * mean[i][j] * mean[j][i]) / (sigmaN * sigmaN);
      b[i] += N / (sigmaG * sigmaG);
    }
    // A photo overlapping nothing keeps its exposure.
    if (A[i * n + i] === 0) {
      A[i * n + i] = 1;
      b[i] = 1;
    }
  }
  const g = solve(A, b, n);
  return Array.from({ length: n }, (_, i) => (g && Number.isFinite(g[i]) ? Math.min(2.5, Math.max(0.4, g[i])) : 1));
};

/* ------------------------------------------------------------------ seams */

/**
 * The cheapest path through a region, one cell per row (`vertical`) or per
 * column, stepping at most one cell sideways each time: dynamic
 * programming. Where the region breaks off, the path starts again. Returns,
 * per row (or column), the cell the seam crosses at, or -1.
 */
export const cheapestSeam = (cost: Float32Array, allowed: Uint8Array, width: number, height: number, vertical: boolean): Int32Array => {
  const rows = vertical ? height : width;
  const cols = vertical ? width : height;
  const at = (r: number, c: number) => (vertical ? r * width + c : c * width + r);
  const dp = new Float64Array(rows * cols).fill(Infinity);
  const from = new Int32Array(rows * cols).fill(-1);
  for (let r = 0; r < rows; r += 1) {
    let reachable = false;
    if (r > 0) {
      for (let c = 0; c < cols; c += 1) {
        if (!allowed[at(r, c)]) continue;
        let best = Infinity;
        let arg = -1;
        for (let dc = -1; dc <= 1; dc += 1) {
          const pc = c + dc;
          if (pc < 0 || pc >= cols) continue;
          const v = dp[(r - 1) * cols + pc];
          if (v < best) {
            best = v;
            arg = pc;
          }
        }
        if (arg >= 0) {
          dp[r * cols + c] = best + cost[at(r, c)];
          from[r * cols + c] = arg;
          reachable = true;
        }
      }
    }
    // The first row, or a row the last one can't reach: the seam starts afresh here.
    if (!reachable) for (let c = 0; c < cols; c += 1) if (allowed[at(r, c)]) dp[r * cols + c] = cost[at(r, c)];
  }
  const seam = new Int32Array(rows).fill(-1);
  let next = -1;
  for (let r = rows - 1; r >= 0; r -= 1) {
    if (next < 0) {
      // Start (or start again) at this row's cheapest end.
      let best = Infinity;
      for (let c = 0; c < cols; c += 1) {
        if (dp[r * cols + c] < best) {
          best = dp[r * cols + c];
          next = c;
        }
      }
      if (next < 0) continue;
    }
    seam[r] = next;
    next = from[r * cols + next];
  }
  return seam;
};

/* ------------------------------------------------------------------ the whole of it */

/** Put the aligned photos together. `photos` are the photos given, in that order; `alignment.members` index them. */
export const compose = (photos: readonly Rgba[], alignment: Alignment, options: ComposeOptions): Composite => {
  const sizes: Size[] = photos.map((p) => ({ width: p.width, height: p.height }));

  /* ----- the panorama's extent and scale */
  const outline = (warp: Warp, size: Size) => {
    const pts: { x: number; y: number }[] = [];
    const n = 24;
    for (let k = 0; k <= n; k += 1) {
      const t = k / n;
      for (const [x, y] of [
        [t * size.width, 0],
        [t * size.width, size.height],
        [0, t * size.height],
        [size.width, t * size.height],
      ]) {
        const p = forward(warp, x, y);
        if (p && Number.isFinite(p.x) && Number.isFinite(p.y)) pts.push(p);
      }
    }
    return pts;
  };
  const outlines = alignment.members.map((m, k) => outline(alignment.warps[k], sizes[m]));
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const pts of outlines) {
    for (const p of pts) {
      minX = Math.min(minX, p.x);
      minY = Math.min(minY, p.y);
      maxX = Math.max(maxX, p.x);
      maxY = Math.max(maxY, p.y);
    }
  }
  const spanX = Math.max(1, maxX - minX);
  const spanY = Math.max(1, maxY - minY);
  const maxArea = options.maxArea ?? 16_000_000;
  const scale = Math.min(1, options.maxSide / Math.max(spanX, spanY), Math.sqrt(maxArea / (spanX * spanY)));
  const G = Math.max(1, Math.ceil((Math.max(spanX, spanY) * scale) / GRID_MAX));
  const gw = Math.max(1, Math.ceil((spanX * scale) / G));
  const gh = Math.max(1, Math.ceil((spanY * scale) / G));
  /** Panorama px → the photo's own pixels. */
  const toPhoto = (p: Placed, X: number, Y: number) => backward(p.warp, X / scale + minX, Y / scale + minY, p.inverse);

  /* ----- where each photo lies on the grid */
  const placed: Placed[] = alignment.members.map((index, k) => {
    const warp = alignment.warps[k];
    let x0 = gw;
    let y0 = gh;
    let x1 = 0;
    let y1 = 0;
    for (const p of outlines[k]) {
      const gx = ((p.x - minX) * scale) / G;
      const gy = ((p.y - minY) * scale) / G;
      x0 = Math.min(x0, Math.floor(gx));
      y0 = Math.min(y0, Math.floor(gy));
      x1 = Math.max(x1, Math.ceil(gx));
      y1 = Math.max(y1, Math.ceil(gy));
    }
    x0 = Math.max(0, x0);
    y0 = Math.max(0, y0);
    x1 = Math.min(gw, Math.max(x1, x0 + 1));
    y1 = Math.min(gh, Math.max(y1, y0 + 1));
    const p: Placed = { index, warp, inverse: warp.kind === "homography" ? inv3(warp.H) : null, src: photos[index], x0, y0, x1, y1, valid: new Uint8Array(0) };
    // Which grid corners the photo covers; a cell is filled where all four are.
    const w = x1 - x0;
    const h = y1 - y0;
    const corner = new Uint8Array((w + 1) * (h + 1));
    const size = sizes[index];
    for (let vy = 0; vy <= h; vy += 1) {
      for (let vx = 0; vx <= w; vx += 1) {
        const q = toPhoto(p, (x0 + vx) * G, (y0 + vy) * G);
        corner[vy * (w + 1) + vx] = q && q.x >= 0 && q.y >= 0 && q.x <= size.width - 1 && q.y <= size.height - 1 ? 1 : 0;
      }
    }
    const full = new Uint8Array(w * h);
    for (let y = 0; y < h; y += 1) {
      for (let x = 0; x < w; x += 1) {
        full[y * w + x] = cellCovered(corner, w, x, y);
      }
    }
    // And every cell round it, so the blend never leans on a cell the photo only partly fills.
    const valid = new Uint8Array(w * h);
    for (let y = 0; y < h; y += 1) {
      for (let x = 0; x < w; x += 1) {
        let all = 1;
        for (let dy = -1; dy <= 1 && all; dy += 1) {
          for (let dx = -1; dx <= 1; dx += 1) {
            const xx = x + dx;
            const yy = y + dy;
            if (xx < 0 || yy < 0 || xx >= w || yy >= h || !full[yy * w + xx]) {
              all = 0;
              break;
            }
          }
        }
        valid[y * w + x] = all;
      }
    }
    p.valid = valid;
    return p;
  });
  const isValid = (p: Placed, gx: number, gy: number) =>
    gx >= p.x0 && gy >= p.y0 && gx < p.x1 && gy < p.y1 && p.valid[(gy - p.y0) * (p.x1 - p.x0) + (gx - p.x0)] === 1;

  /* ----- the frame: the whole grid, or the largest rectangle the photos fill */
  let fx0 = 0;
  let fy0 = 0;
  let fx1 = gw;
  let fy1 = gh;
  let cropped = false;
  if (options.crop) {
    const union = new Uint8Array(gw * gh);
    for (const p of placed) {
      for (let y = p.y0; y < p.y1; y += 1) for (let x = p.x0; x < p.x1; x += 1) if (isValid(p, x, y)) union[y * gw + x] = 1;
    }
    const rect = largestRectangle(union, gw, gh);
    if (rect && rect.width * rect.height > 0) {
      fx0 = rect.x;
      fy0 = rect.y;
      fx1 = rect.x + rect.width;
      fy1 = rect.y + rect.height;
      cropped = fx0 > 0 || fy0 > 0 || fx1 < gw || fy1 < gh;
    }
  }
  const fw = fx1 - fx0;
  const fh = fy1 - fy0;

  /* ----- each photo drawn through its warp, inside the frame */
  const layerBox = (p: Placed) => ({ x0: Math.max(p.x0, fx0), y0: Math.max(p.y0, fy0), x1: Math.min(p.x1, fx1), y1: Math.min(p.y1, fy1) });
  const inFrame = placed.filter((p) => {
    const b = layerBox(p);
    return b.x1 > b.x0 && b.y1 > b.y0;
  });
  progressSpan(0, 0.45, () => {
    inFrame.forEach((p, k) => {
      const b = layerBox(p);
      const w = (b.x1 - b.x0) * G;
      const h = (b.y1 - b.y0) * G;
      const data = new Uint8ClampedArray(w * h * 4);
      for (let y = 0; y < h; y += 1) {
        const Y = b.y0 * G + y + 0.5;
        for (let x = 0; x < w; x += 1) {
          const q = toPhoto(p, b.x0 * G + x + 0.5, Y);
          if (q) sampleInto(p.src, q.x - 0.5, q.y - 0.5, data, (y * w + x) * 4);
        }
        if ((y & 31) === 0) reportProgress((k + y / h) / inFrame.length);
      }
      p.img = { width: w, height: h, data };
    });
  });

  /** A photo's colour at the centre of a grid cell, as drawn. */
  const colourAt = (p: Placed, gx: number, gy: number, out: Float32Array) => {
    const b = layerBox(p);
    const img = p.img as Rgba;
    const x = (gx - b.x0) * G + (G >> 1);
    const y = (gy - b.y0) * G + (G >> 1);
    const i = (y * img.width + x) * 4;
    out[0] = img.data[i];
    out[1] = img.data[i + 1];
    out[2] = img.data[i + 2];
    return img.data[i + 3] > 0;
  };

  /* ----- exposure and colour: a gain per photo and channel */
  const gains: [number, number, number][] = inFrame.map(() => [1, 1, 1]);
  if (options.tones && inFrame.length > 1) {
    progressSpan(0.45, 0.5, () => {
      const n = inFrame.length;
      const sums = Array.from({ length: 3 }, () => Array.from({ length: n }, () => new Float64Array(n)));
      const count = Array.from({ length: n }, () => new Array<number>(n).fill(0));
      const ca = new Float32Array(3);
      const cb = new Float32Array(3);
      for (let i = 0; i < n; i += 1) {
        for (let j = i + 1; j < n; j += 1) {
          const a = inFrame[i];
          const b = inFrame[j];
          const x0 = Math.max(layerBox(a).x0, layerBox(b).x0);
          const x1 = Math.min(layerBox(a).x1, layerBox(b).x1);
          const y0 = Math.max(layerBox(a).y0, layerBox(b).y0);
          const y1 = Math.min(layerBox(a).y1, layerBox(b).y1);
          for (let y = y0; y < y1; y += 1) {
            for (let x = x0; x < x1; x += 1) {
              if (!isValid(a, x, y) || !isValid(b, x, y)) continue;
              colourAt(a, x, y, ca);
              colourAt(b, x, y, cb);
              // Clipped highlights say nothing about exposure.
              if (Math.max(ca[0], ca[1], ca[2], cb[0], cb[1], cb[2]) >= 250) continue;
              for (let c = 0; c < 3; c += 1) {
                sums[c][i][j] += ca[c];
                sums[c][j][i] += cb[c];
              }
              count[i][j] += 1;
              count[j][i] += 1;
            }
          }
        }
      }
      for (let c = 0; c < 3; c += 1) {
        const mean = Array.from({ length: n }, (_, i) => Array.from({ length: n }, (_, j) => (count[i][j] ? sums[c][i][j] / count[i][j] : 0)));
        // In units of a full-resolution pixel's worth of samples.
        const g = solveGains(mean, count.map((r) => r.map((v) => v * G * G)));
        g.forEach((v, i) => (gains[i][c] = v));
      }
      // The typical photo keeps its exposure and colour; the odd one out is brought to it (not everything halfway).
      for (let c = 0; c < 3; c += 1) {
        const sorted = gains.map((g) => g[c]).sort((a, b) => a - b);
        const median = sorted.length % 2 ? sorted[(sorted.length - 1) / 2] : (sorted[sorted.length / 2 - 1] + sorted[sorted.length / 2]) / 2;
        if (median > 0) gains.forEach((g) => (g[c] /= median));
      }
      inFrame.forEach((p, i) => {
        const [gr, gg, gb] = gains[i];
        if (gr === 1 && gg === 1 && gb === 1) return;
        const d = (p.img as Rgba).data;
        for (let k = 0; k < d.length; k += 4) {
          d[k] = d[k] * gr;
          d[k + 1] = d[k + 1] * gg;
          d[k + 2] = d[k + 2] * gb;
        }
      });
    });
  }

  /* ----- seams: who shows where */
  const label = new Int16Array(fw * fh).fill(-1);
  const masks: (GreyPlane | null)[] = inFrame.map(() => null);
  if (options.blend && inFrame.length > 1) {
    progressSpan(0.5, 0.75, () => {
      // First guess: each cell to the photo it lies deepest inside.
      const depth = inFrame.map((p) => distanceInside(p.valid, p.x1 - p.x0, p.y1 - p.y0));
      for (let y = 0; y < fh; y += 1) {
        for (let x = 0; x < fw; x += 1) {
          const gx = x + fx0;
          const gy = y + fy0;
          let best = 0;
          let arg = -1;
          inFrame.forEach((p, k) => {
            if (!isValid(p, gx, gy)) return;
            const d = depth[k][(gy - p.y0) * (p.x1 - p.x0) + (gx - p.x0)];
            if (d > best) {
              best = d;
              arg = k;
            }
          });
          label[y * fw + x] = arg;
        }
      }
      reportProgress(0.2);

      // Then, through each overlap, the seam along which the two photos look most alike.
      const centre = inFrame.map((p) => ({ x: (p.x0 + p.x1) / 2 - fx0, y: (p.y0 + p.y1) / 2 - fy0 }));
      const ca = new Float32Array(3);
      const cb = new Float32Array(3);
      /** Where two photos' boxes meet, in frame cells: the only place a seam between them can run. */
      const meeting = (a: Placed, b: Placed) => {
        const A = layerBox(a);
        const B = layerBox(b);
        return { x0: Math.max(A.x0, B.x0) - fx0, y0: Math.max(A.y0, B.y0) - fy0, x1: Math.min(A.x1, B.x1) - fx0, y1: Math.min(A.y1, B.y1) - fy0 };
      };
      const pairs: { i: number; j: number; cells: number }[] = [];
      for (let i = 0; i < inFrame.length; i += 1) {
        for (let j = i + 1; j < inFrame.length; j += 1) {
          const m = meeting(inFrame[i], inFrame[j]);
          let cells = 0;
          for (let y = m.y0; y < m.y1; y += 1) {
            for (let x = m.x0; x < m.x1; x += 1) {
              const k = y * fw + x;
              if ((label[k] === i || label[k] === j) && isValid(inFrame[i], x + fx0, y + fy0) && isValid(inFrame[j], x + fx0, y + fy0)) cells += 1;
            }
          }
          if (cells >= 16) pairs.push({ i, j, cells });
        }
      }
      pairs.sort((a, b) => b.cells - a.cells);
      pairs.forEach(({ i, j }, done) => {
        const A = inFrame[i];
        const B = inFrame[j];
        const m = meeting(A, B);
        const ow = m.x1 - m.x0;
        const oh = m.y1 - m.y0;
        // Worked on the meeting box alone; x and y below are within it.
        const allowed = new Uint8Array(ow * oh);
        const cost = new Float32Array(ow * oh);
        let rx0 = ow;
        let ry0 = oh;
        let rx1 = -1;
        let ry1 = -1;
        for (let y = 0; y < oh; y += 1) {
          for (let x = 0; x < ow; x += 1) {
            const f = (y + m.y0) * fw + x + m.x0;
            if (label[f] !== i && label[f] !== j) continue;
            const gx = x + m.x0 + fx0;
            const gy = y + m.y0 + fy0;
            if (!isValid(A, gx, gy) || !isValid(B, gx, gy)) continue;
            colourAt(A, gx, gy, ca);
            colourAt(B, gx, gy, cb);
            allowed[y * ow + x] = 1;
            cost[y * ow + x] = Math.abs(ca[0] - cb[0]) + Math.abs(ca[1] - cb[1]) + Math.abs(ca[2] - cb[2]) + 1;
            rx0 = Math.min(rx0, x);
            ry0 = Math.min(ry0, y);
            rx1 = Math.max(rx1, x);
            ry1 = Math.max(ry1, y);
          }
        }
        if (rx1 < 0) return;
        // The seam runs along the overlap's longer side; each photo keeps the side it lies on.
        const vertical = ry1 - ry0 >= rx1 - rx0;
        const seam = cheapestSeam(cost, allowed, ow, oh, vertical);
        const aFirst = vertical ? centre[i].x <= centre[j].x : centre[i].y <= centre[j].y;
        for (let y = ry0; y <= ry1; y += 1) {
          for (let x = rx0; x <= rx1; x += 1) {
            if (!allowed[y * ow + x]) continue;
            const cut = seam[vertical ? y : x];
            if (cut < 0) continue;
            const before = (vertical ? x : y) <= cut;
            label[(y + m.y0) * fw + x + m.x0] = before === aFirst ? i : j;
          }
        }
        reportProgress(0.2 + (0.6 * (done + 1)) / pairs.length);
      });

      // Blend weights: each photo's share, feathered across the seams and kept to where it has pixels.
      const sigma = Math.max(0.75, 0.004 * Math.max(fw, fh));
      const weight = inFrame.map((p, k) => {
        const b = layerBox(p);
        const w = b.x1 - b.x0;
        const h = b.y1 - b.y0;
        const own = new Float32Array(w * h);
        for (let y = 0; y < h; y += 1) for (let x = 0; x < w; x += 1) own[y * w + x] = label[(y + b.y0 - fy0) * fw + (x + b.x0 - fx0)] === k ? 1 : 0;
        const soft = blurGray({ width: w, height: h, data: own }, sigma).data;
        for (let y = 0; y < h; y += 1) for (let x = 0; x < w; x += 1) if (!isValid(p, x + b.x0, y + b.y0)) soft[y * w + x] = 0;
        return soft;
      });
      const total = new Float32Array(fw * fh);
      inFrame.forEach((p, k) => {
        const b = layerBox(p);
        const w = b.x1 - b.x0;
        for (let y = b.y0; y < b.y1; y += 1) for (let x = b.x0; x < b.x1; x += 1) total[(y - fy0) * fw + (x - fx0)] += weight[k][(y - b.y0) * w + (x - b.x0)];
      });
      // Masks, bottom up: w_k ÷ (w_1 + … + w_k), so the stack adds up to the blend.
      const below = new Float32Array(fw * fh);
      inFrame.forEach((p, k) => {
        const b = layerBox(p);
        const w = b.x1 - b.x0;
        const h = b.y1 - b.y0;
        const data = new Uint8ClampedArray(w * h);
        for (let y = 0; y < h; y += 1) {
          for (let x = 0; x < w; x += 1) {
            const f = (y + b.y0 - fy0) * fw + (x + b.x0 - fx0);
            const wk = total[f] > 0 ? weight[k][y * w + x] / total[f] : 0;
            below[f] += wk;
            data[y * w + x] = below[f] > 1e-4 ? Math.round((255 * wk) / below[f]) : 255;
          }
        }
        masks[k] = { width: w, height: h, data };
      });
      reportProgress(1);
    });
  }

  /* ----- what exposure difference is left, smoothed away from each seam */
  if (options.tones && options.blend && inFrame.length > 1) {
    progressSpan(0.75, 1, () => level(inFrame, label, { fx0, fy0, fw, fh, G }, layerBox, isValid, colourAt));
  }

  return {
    width: fw * G,
    height: fh * G,
    layers: inFrame.map((p, k) => {
      const b = layerBox(p);
      return { index: p.index, x: (b.x0 - fx0) * G, y: (b.y0 - fy0) * G, img: p.img as Rgba, mask: masks[k] };
    }),
    gains,
    cropped,
  };
};

/** Whether all four corners of a cell are covered. */
const cellCovered = (corner: Uint8Array, w: number, x: number, y: number) =>
  corner[y * (w + 1) + x] & corner[y * (w + 1) + x + 1] & corner[(y + 1) * (w + 1) + x] & corner[(y + 1) * (w + 1) + x + 1];

/**
 * Seam levelling: a smooth correction per photo that meets its neighbour
 * half-way along each seam and fades out away from it, so that what the
 * gains could not even out (vignetting, a sky brighter at one end) does not
 * show as a step. Solved on a coarse grid (Gauss–Seidel), then added to the
 * photos' pixels.
 */
const level = (
  layers: Placed[],
  label: Int16Array,
  frame: { fx0: number; fy0: number; fw: number; fh: number; G: number },
  layerBox: (p: Placed) => { x0: number; y0: number; x1: number; y1: number },
  isValid: (p: Placed, gx: number, gy: number) => boolean,
  colourAt: (p: Placed, gx: number, gy: number, out: Float32Array) => boolean
) => {
  const { fx0, fy0, fw, fh, G } = frame;
  const F = Math.max(1, Math.ceil(Math.max(fw, fh) / LEVEL_MAX));
  const cw = Math.ceil(fw / F);
  const ch = Math.ceil(fh / F);
  const n = layers.length;
  // Each photo's mean colour per coarse cell, and whether it fills the cell.
  const colour = layers.map(() => new Float32Array(cw * ch * 3));
  const filled = layers.map(() => new Uint8Array(cw * ch));
  const owner = Array.from({ length: n }, () => new Uint8Array(cw * ch));
  const c3 = new Float32Array(3);
  layers.forEach((p, k) => {
    const counts = new Uint16Array(cw * ch);
    const cells = new Uint16Array(cw * ch);
    for (let y = 0; y < fh; y += 1) {
      for (let x = 0; x < fw; x += 1) {
        const c = Math.floor(y / F) * cw + Math.floor(x / F);
        cells[c] += 1;
        if (label[y * fw + x] === k) owner[k][c] = 1;
        if (!isValid(p, x + fx0, y + fy0)) continue;
        colourAt(p, x + fx0, y + fy0, c3);
        colour[k][c * 3] += c3[0];
        colour[k][c * 3 + 1] += c3[1];
        colour[k][c * 3 + 2] += c3[2];
        counts[c] += 1;
      }
    }
    for (let c = 0; c < cw * ch; c += 1) {
      if (counts[c] === 0) continue;
      colour[k][c * 3] /= counts[c];
      colour[k][c * 3 + 1] /= counts[c];
      colour[k][c * 3 + 2] /= counts[c];
      filled[k][c] = counts[c] >= cells[c] * 0.75 ? 1 : 0;
    }
  });
  // Where two photos meet: a seam runs between them through this cell or the next.
  const meets: { c: number; a: number; b: number }[] = [];
  for (let a = 0; a < n; a += 1) {
    for (let b = a + 1; b < n; b += 1) {
      for (let cy = 0; cy < ch; cy += 1) {
        for (let cx = 0; cx < cw; cx += 1) {
          const c = cy * cw + cx;
          if (!filled[a][c] || !filled[b][c]) continue;
          let near = false;
          for (let dy = -1; dy <= 1 && !near; dy += 1) {
            for (let dx = -1; dx <= 1; dx += 1) {
              const x = cx + dx;
              const y = cy + dy;
              if (x < 0 || y < 0 || x >= cw || y >= ch) continue;
              const q = y * cw + x;
              // Both photos show around here: that is a seam.
              if (owner[a][q] && (owner[b][c] || owner[b][q])) near = true;
              if (owner[b][q] && (owner[a][c] || owner[a][q])) near = true;
              if (near) break;
            }
          }
          if (!near) continue;
          // A big difference is a thing that moved between the shots, not exposure: leave it to the seam.
          const diff = Math.abs(colour[a][c * 3] - colour[b][c * 3]) + Math.abs(colour[a][c * 3 + 1] - colour[b][c * 3 + 1]) + Math.abs(colour[a][c * 3 + 2] - colour[b][c * 3 + 2]);
          if (diff < 120) meets.push({ c, a, b });
        }
      }
    }
  }
  if (meets.length === 0) return;
  const byCell = Array.from({ length: n }, () => new Map<number, number[]>());
  for (const m of meets) {
    byCell[m.a].set(m.c, [...(byCell[m.a].get(m.c) ?? []), m.b]);
    byCell[m.b].set(m.c, [...(byCell[m.b].get(m.c) ?? []), m.a]);
  }
  // The correction over each photo's whole coarse extent: smooth everywhere, pinned at the seams.
  const box = layers.map((p) => {
    const b = layerBox(p);
    return {
      x0: Math.floor((b.x0 - fx0) / F),
      y0: Math.floor((b.y0 - fy0) / F),
      x1: Math.min(cw, Math.ceil((b.x1 - fx0) / F)),
      y1: Math.min(ch, Math.ceil((b.y1 - fy0) / F)),
    };
  });
  const field = layers.map(() => new Float32Array(cw * ch * 3));
  const lambda = 1;
  const mu = 0.002;
  const sweeps = 300;
  for (let s = 0; s < sweeps; s += 1) {
    for (let k = 0; k < n; k += 1) {
      const { x0, y0, x1, y1 } = box[k];
      const fk = field[k];
      for (let y = y0; y < y1; y += 1) {
        for (let x = x0; x < x1; x += 1) {
          const c = y * cw + x;
          let wsum = mu;
          let s0 = 0;
          let s1 = 0;
          let s2 = 0;
          for (const [xx, yy] of [
            [x - 1, y],
            [x + 1, y],
            [x, y - 1],
            [x, y + 1],
          ]) {
            if (xx < x0 || yy < y0 || xx >= x1 || yy >= y1) continue;
            const q = (yy * cw + xx) * 3;
            s0 += lambda * fk[q];
            s1 += lambda * fk[q + 1];
            s2 += lambda * fk[q + 2];
            wsum += lambda;
          }
          const others = byCell[k].get(c);
          if (others) {
            for (const o of others) {
              const i = c * 3;
              s0 += colour[o][i] + field[o][i] - colour[k][i];
              s1 += colour[o][i + 1] + field[o][i + 1] - colour[k][i + 1];
              s2 += colour[o][i + 2] + field[o][i + 2] - colour[k][i + 2];
              wsum += 1;
            }
          }
          fk[c * 3] = s0 / wsum;
          fk[c * 3 + 1] = s1 / wsum;
          fk[c * 3 + 2] = s2 / wsum;
        }
      }
    }
    if ((s & 15) === 0) reportProgress((s / sweeps) * 0.7);
  }
  // Added to each photo's pixels, read between coarse cells.
  layers.forEach((p, k) => {
    const b = layerBox(p);
    const img = p.img as Rgba;
    const fk = field[k];
    const bx = box[k];
    const cellPx = F * G;
    for (let y = 0; y < img.height; y += 1) {
      const fy = ((b.y0 - fy0) * G + y + 0.5) / cellPx - 0.5;
      const yA = Math.min(bx.y1 - 1, Math.max(bx.y0, Math.floor(fy)));
      const yB = Math.min(bx.y1 - 1, yA + 1);
      const ty = Math.min(1, Math.max(0, fy - yA));
      for (let x = 0; x < img.width; x += 1) {
        const i = (y * img.width + x) * 4;
        if (img.data[i + 3] === 0) continue;
        const fx = ((b.x0 - fx0) * G + x + 0.5) / cellPx - 0.5;
        const xA = Math.min(bx.x1 - 1, Math.max(bx.x0, Math.floor(fx)));
        const xB = Math.min(bx.x1 - 1, xA + 1);
        const tx = Math.min(1, Math.max(0, fx - xA));
        for (let ch3 = 0; ch3 < 3; ch3 += 1) {
          const a = fk[(yA * cw + xA) * 3 + ch3] + (fk[(yA * cw + xB) * 3 + ch3] - fk[(yA * cw + xA) * 3 + ch3]) * tx;
          const bb = fk[(yB * cw + xA) * 3 + ch3] + (fk[(yB * cw + xB) * 3 + ch3] - fk[(yB * cw + xA) * 3 + ch3]) * tx;
          img.data[i + ch3] = img.data[i + ch3] + a + (bb - a) * ty;
        }
      }
      if ((y & 63) === 0) reportProgress(0.7 + (0.3 * (k + y / img.height)) / layers.length);
    }
  });
};
