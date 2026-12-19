/**
 * Focus stacking: frames of one subject focused at different depths, made
 * into one picture that is sharp throughout — as a layer per frame with a
 * layer mask, so a halo or a ghost can be painted out by hand.
 *
 * 1. **Align** (`align.ts`, `direct.ts`). Each frame is brought onto the
 *    reference frame by a scale, a turn and a shift: placed by the features
 *    it shares with it, then corrected by comparing the pictures themselves.
 * 2. **Measure.** On a working grid no bigger than a layer mask, each
 *    frame's sharpness everywhere: how strongly brightness bends at a pixel
 *    (the sum-modified Laplacian), gathered over a small neighbourhood.
 * 3. **Choose.** Each frame's own noise level is taken off its measure
 *    first. Then each pixel takes the frame that is sharpest there — where
 *    that sharpness clears the **threshold**. Where it doesn't (a plain
 *    surface, a soft shadow: nothing to tell the frames apart by), the
 *    choice is the frame sharpest over a wider area around, and failing
 *    that a wider one still, so plain areas follow the detail near them
 *    instead of flickering between frames on noise. A low threshold lets
 *    every pixel choose for itself; a high one makes the choice in broad,
 *    smooth regions.
 * 4. **Blend.** The choice is feathered into a weight per frame, and the
 *    weights turned into layer masks that make the stack of layers come out
 *    as exactly that blend: a layer's mask is its weight as a share of its
 *    own and everything beneath it (so the bottom layer's is white).
 *
 * `stack` is the whole job, as the worker pool runs it; it pauses between
 * frames so it can be cancelled.
 */
import type { Gray, Rgba } from "../panorama/features";
import { blurGray, shrinkGray } from "../panorama/features";
import type { GreyPlane } from "../panorama/compose";
import { largestRectangle } from "../panorama/compose";
import { reportProgress } from "../jobs/progress";
import { MASK_MAX_PX } from "../masks";
import type { Similarity } from "./align";
import { IDENTITY, alignFrames, invertSimilarity } from "./align";

/** The most frames one stack is made from. */
export const MAX_FRAMES = 16;
/** Said by a stack with fewer than two frames, for the editor to put into words. */
export const TOO_FEW = "focus-stack:too-few";

export interface StackOptions {
  /** Line the frames up first. Off: they are taken as already aligned (shot on a rail, or aligned by hand). */
  align: boolean;
  /** 0–100: how sharp a spot has to be for a pixel to choose its own frame there. */
  threshold: number;
  /** The neighbourhood sharpness is gathered over, px on the working grid (1–20). */
  radius: number;
  /** How softly one frame gives way to the next, px on the working grid (0–30). */
  feather: number;
  /** Crop to the area every frame covers. */
  crop: boolean;
}

export const DEFAULT_STACK: StackOptions = { align: true, threshold: 15, radius: 3, feather: 3, crop: true };

export const normalizeStackOptions = (o: Partial<StackOptions>): StackOptions => {
  const num = (v: unknown, lo: number, hi: number, fallback: number) => (typeof v === "number" && Number.isFinite(v) ? Math.min(hi, Math.max(lo, v)) : fallback);
  return {
    align: o.align ?? DEFAULT_STACK.align,
    threshold: num(o.threshold, 0, 100, DEFAULT_STACK.threshold),
    radius: num(o.radius, 1, 20, DEFAULT_STACK.radius),
    feather: num(o.feather, 0, 30, DEFAULT_STACK.feather),
    crop: o.crop ?? DEFAULT_STACK.crop,
  };
};

export interface StackRequest extends StackOptions {
  /** The frames, in the order they were shot. */
  photos: Rgba[];
}

export interface StackLayer {
  /** Which of the frames given this is. */
  index: number;
  /** Its top-left corner in the result (px): always 0, 0 — every layer is the whole picture. */
  x: number;
  y: number;
  img: Rgba;
  /** Its layer mask, stretched over the layer. */
  mask: GreyPlane;
}

export interface StackResult {
  width: number;
  height: number;
  /** Bottom first: the frames in the order given. */
  layers: StackLayer[];
  /** Frames (by index) that could not be lined up and were used where they were. */
  unaligned: number[];
  /** The share of the picture each frame supplies, 0–1, by frame. */
  usage: number[];
  cropped: boolean;
}

/**
 * A long side, in px, each frame is read at: as much as a pixel layer
 * holds, less when there are so many frames that all of them at that size
 * would be more than a browser tab should be asked to hold.
 */
export const frameSide = (count: number, maxSide: number): number => {
  // About 50 megapixels of frames in all.
  const each = 50_000_000 / Math.max(1, count);
  return Math.round(Math.min(maxSide, Math.max(1000, Math.sqrt(each * 1.5))));
};

/* -------------------------------------------------------------------------
 * Warping
 * ---------------------------------------------------------------------- */

/** The four weights of a Catmull-Rom cubic for a point `t` of the way from the second sample to the third. */
const cubicWeights = (t: number, w: Float64Array) => {
  const t2 = t * t;
  const t3 = t2 * t;
  w[0] = (-t3 + 2 * t2 - t) / 2;
  w[1] = (3 * t3 - 5 * t2 + 2) / 2;
  w[2] = (-3 * t3 + 4 * t2 + t) / 2;
  w[3] = (t3 - t2) / 2;
};

/**
 * A frame redrawn on a `width` × `height` canvas through `toCanvas` (frame
 * px → canvas px); clear where the frame has nothing. Resampled with a
 * cubic: a frame that had to be moved should come out as crisp as one that
 * didn't, or the stack would be soft wherever it uses it.
 */
export const warpFrame = (src: Rgba, toCanvas: Similarity, width: number, height: number): Rgba => {
  const out = new Uint8ClampedArray(width * height * 4);
  const wx = new Float64Array(4);
  const wy = new Float64Array(4);
  const xs = new Int32Array(4);
  const ys = new Int32Array(4);
  const exact = toCanvas.a === 1 && toCanvas.b === 0 && Number.isInteger(toCanvas.tx) && Number.isInteger(toCanvas.ty);
  const inv = invertSimilarity(toCanvas);
  const { width: sw, height: sh, data } = src;
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const fx = inv.a * x - inv.b * y + inv.tx;
      const fy = inv.b * x + inv.a * y + inv.ty;
      const o = (y * width + x) * 4;
      if (exact) {
        const ix = Math.round(fx);
        const iy = Math.round(fy);
        if (ix < 0 || iy < 0 || ix >= sw || iy >= sh) continue;
        const i = (iy * sw + ix) * 4;
        out[o] = data[i];
        out[o + 1] = data[i + 1];
        out[o + 2] = data[i + 2];
        out[o + 3] = data[i + 3];
        continue;
      }
      // Half a pixel of grace at the edges, so a frame that fits exactly loses no border.
      if (fx < -0.5 || fy < -0.5 || fx > sw - 0.5 || fy > sh - 0.5) continue;
      const x1 = Math.floor(fx);
      const y1 = Math.floor(fy);
      cubicWeights(fx - x1, wx);
      cubicWeights(fy - y1, wy);
      for (let k = 0; k < 4; k += 1) {
        const xx = x1 - 1 + k;
        const yy = y1 - 1 + k;
        xs[k] = (xx < 0 ? 0 : xx >= sw ? sw - 1 : xx) * 4;
        ys[k] = (yy < 0 ? 0 : yy >= sh ? sh - 1 : yy) * sw * 4;
      }
      for (let c = 0; c < 4; c += 1) {
        let sum = 0;
        for (let j = 0; j < 4; j += 1) {
          const row = ys[j] + c;
          sum += wy[j] * (wx[0] * data[row + xs[0]] + wx[1] * data[row + xs[1]] + wx[2] * data[row + xs[2]] + wx[3] * data[row + xs[3]]);
        }
        // Clamped as it is stored: a cubic overshoots a little at a hard edge.
        out[o + c] = sum;
      }
    }
  }
  return { width, height, data: out };
};

/* -------------------------------------------------------------------------
 * Sharpness
 * ---------------------------------------------------------------------- */

/** A frame on the working grid: its brightness, and where it has anything at all (255) or not (0). */
interface Worked {
  gray: Gray;
  cover: Uint8Array;
}

const toWork = (img: Rgba, width: number, height: number): Worked => {
  const n = img.width * img.height;
  const luma = new Float32Array(n);
  const alpha = new Float32Array(n);
  const d = img.data;
  for (let i = 0; i < n; i += 1) {
    luma[i] = 0.299 * d[i * 4] + 0.587 * d[i * 4 + 1] + 0.114 * d[i * 4 + 2];
    alpha[i] = d[i * 4 + 3];
  }
  const gray = shrinkGray({ width: img.width, height: img.height, data: luma }, width, height);
  const a = shrinkGray({ width: img.width, height: img.height, data: alpha }, width, height);
  const cover = new Uint8Array(width * height);
  // Wholly there, or not counted: a half-covered cell is the frame's edge, not its picture.
  for (let i = 0; i < cover.length; i += 1) cover[i] = a.data[i] >= 254 ? 255 : 0;
  return { gray, cover };
};

/**
 * How strongly brightness bends at each pixel — |2c − l − r| + |2c − u − d|,
 * the sum-modified Laplacian, which answers to fine detail in any direction
 * and not to a smooth gradient. Nothing where the frame's own edge is in
 * reach: that edge is no detail of the subject.
 */
export const sharpness = (gray: Gray, cover?: Uint8Array): Gray => {
  const { width: w, height: h } = gray;
  const n = w * h;
  // A touch of blur first: single-pixel sensor noise bends brightness as sharply as detail does.
  let g = blurGray(gray, 0.7).data;
  if (cover) {
    // Blurred over the frame's own pixels only, so nothing of the emptiness beside it leaks in as an edge.
    const held = new Float32Array(n);
    const there = new Float32Array(n);
    for (let i = 0; i < n; i += 1) {
      there[i] = cover[i] ? 1 : 0;
      held[i] = cover[i] ? gray.data[i] : 0;
    }
    const sum = blurGray({ width: w, height: h, data: held }, 0.7).data;
    const share = blurGray({ width: w, height: h, data: there }, 0.7).data;
    g = new Float32Array(n);
    for (let i = 0; i < n; i += 1) g[i] = share[i] > 1e-3 ? sum[i] / share[i] : 0;
  }
  const out = new Float32Array(n);
  for (let y = 1; y < h - 1; y += 1) {
    for (let x = 1; x < w - 1; x += 1) {
      const i = y * w + x;
      if (cover && !(cover[i] && cover[i - 1] && cover[i + 1] && cover[i - w] && cover[i + w])) continue;
      const c = 2 * g[i];
      out[i] = Math.abs(c - g[i - 1] - g[i + 1]) + Math.abs(c - g[i - w] - g[i + w]);
    }
  }
  return { width: w, height: h, data: out };
};

/** A plane read at any point of a `width` × `height` grid it is a smaller copy of, bilinear. */
const upsampler = (small: Gray, width: number, height: number) => {
  const sx = small.width / width;
  const sy = small.height / height;
  const { width: w, height: h, data } = small;
  return (x: number, y: number): number => {
    const fx = Math.min(w - 1, Math.max(0, (x + 0.5) * sx - 0.5));
    const fy = Math.min(h - 1, Math.max(0, (y + 0.5) * sy - 0.5));
    const x0 = Math.floor(fx);
    const y0 = Math.floor(fy);
    const x1 = Math.min(w - 1, x0 + 1);
    const y1 = Math.min(h - 1, y0 + 1);
    const u = fx - x0;
    const v = fy - y0;
    return (data[y0 * w + x0] * (1 - u) + data[y0 * w + x1] * u) * (1 - v) + (data[y1 * w + x0] * (1 - u) + data[y1 * w + x1] * u) * v;
  };
};

/** The value below which `share` of the positive values of a plane lie (sampled: exactness is not the point). */
const percentile = (data: Float32Array, share: number): number => {
  const step = Math.max(1, Math.floor(data.length / 200_000));
  const values: number[] = [];
  for (let i = 0; i < data.length; i += step) if (data[i] > 0) values.push(data[i]);
  if (values.length === 0) return 0;
  values.sort((p, q) => p - q);
  return values[Math.min(values.length - 1, Math.floor(values.length * share))];
};

export interface Choice {
  width: number;
  height: number;
  /** For each pixel of the working grid, the frame chosen; 255 where no frame has anything. */
  label: Uint8Array;
  /** Where the choice was the pixel's own (its sharpness cleared the threshold): 1, else 0. */
  own: Uint8Array;
}

/**
 * Which frame each pixel takes (step 3 above). `measures` are the frames'
 * sharpness planes and `covers` where each frame has a picture at all, all
 * on one grid.
 */
export const chooseFrames = (measures: readonly Gray[], covers: readonly Uint8Array[], options: Pick<StackOptions, "threshold" | "radius">): Choice => {
  const { width: w, height: h } = measures[0];
  const n = w * h;
  const sigma = Math.max(0.5, options.radius / 2);
  // Three reaches: the neighbourhood itself, about six times it, and about twenty-four times it.
  const best = [new Float32Array(n).fill(-1), new Float32Array(n).fill(-1), new Float32Array(n).fill(-1)];
  const label = [new Uint8Array(n).fill(255), new Uint8Array(n).fill(255), new Uint8Array(n).fill(255)];
  const w1 = Math.max(4, Math.round(w / 4));
  const h1 = Math.max(4, Math.round(h / 4));
  const w2 = Math.max(2, Math.round(w / 16));
  const h2 = Math.max(2, Math.round(h / 16));
  measures.forEach((m, f) => {
    const near = blurGray(m, sigma).data;
    // What the frame measures where it has no detail at all — its noise — is taken off: a frame that
    // is noisier (one that was not resampled, say) must not win every plain area on its noise alone.
    const floor = percentile(near, 0.15);
    const mid = upsampler(blurGray(shrinkGray(m, w1, h1), sigma * 1.5), w, h);
    const far = upsampler(blurGray(shrinkGray(m, w2, h2), sigma * 1.5), w, h);
    const cover = covers[f];
    for (let y = 0; y < h; y += 1) {
      for (let x = 0; x < w; x += 1) {
        const i = y * w + x;
        if (!cover[i]) continue;
        const v = [Math.max(0, near[i] - floor), Math.max(0, mid(x, y) - floor), Math.max(0, far(x, y) - floor)];
        for (let level = 0; level < 3; level += 1) {
          // The first frame to reach a value keeps it: ties — and areas with nothing in any frame — go to the earlier frame, in the end the base.
          if (v[level] > best[level][i]) {
            best[level][i] = v[level];
            label[level][i] = f;
          }
        }
      }
    }
    reportProgress((f + 1) / measures.length);
  });
  // The threshold is a share of how sharp this stack's sharp parts are, so one setting suits a soft stack and a crisp one.
  const scale = percentile(best[0], 0.95);
  const t = (options.threshold / 100) * scale;
  const out = new Uint8Array(n);
  const own = new Uint8Array(n);
  for (let i = 0; i < n; i += 1) {
    if (label[0][i] === 255) {
      out[i] = 255;
      continue;
    }
    if (best[0][i] >= t) {
      out[i] = label[0][i];
      own[i] = 1;
    } else if (best[1][i] >= t / 2) out[i] = label[1][i];
    else out[i] = label[2][i];
    // A wider reach may have chosen a frame that has nothing just here.
    if (!covers[out[i]][i]) out[i] = label[0][i];
  }
  return { width: w, height: h, label: out, own };
};

/* -------------------------------------------------------------------------
 * Masks
 * ---------------------------------------------------------------------- */

/**
 * The layer masks (bottom frame first) that make the stacked layers come
 * out as the chosen frames, feathered into each other: each frame's weight
 * is its part of the choice, softened, and its mask that weight as a share
 * of its own and all beneath it. Also each frame's share of the picture.
 */
export const stackMasks = (choice: Choice, covers: readonly Uint8Array[], feather: number): { masks: GreyPlane[]; usage: number[] } => {
  const { width: w, height: h, label } = choice;
  const n = w * h;
  const count = covers.length;
  const below = new Float32Array(n);
  const total = new Float32Array(n);
  const weights: Float32Array[] = [];
  for (let f = 0; f < count; f += 1) {
    const mine = new Float32Array(n);
    for (let i = 0; i < n; i += 1) mine[i] = label[i] === f ? 1 : 0;
    const soft = feather > 0 ? blurGray({ width: w, height: h, data: mine }, feather / 2).data : mine;
    const cover = covers[f];
    // A frame gives nothing where it has nothing.
    for (let i = 0; i < n; i += 1) {
      if (!cover[i]) soft[i] = 0;
      total[i] += soft[i];
    }
    weights.push(soft);
  }
  const masks: GreyPlane[] = [];
  const usage: number[] = [];
  let covered = 0;
  for (let i = 0; i < n; i += 1) if (total[i] > 0) covered += 1;
  for (let f = 0; f < count; f += 1) {
    const weight = weights[f];
    const data = new Uint8ClampedArray(n);
    let share = 0;
    for (let i = 0; i < n; i += 1) {
      below[i] += weight[i];
      if (total[i] > 0) share += weight[i] / total[i];
      // The bottom layer is the base: white throughout, so painting an upper mask black always shows something.
      data[i] = f === 0 ? 255 : below[i] > 1e-6 ? Math.round((weight[i] / below[i]) * 255) : 0;
    }
    masks.push({ width: w, height: h, data });
    usage.push(covered ? share / covered : 0);
  }
  return { masks, usage };
};

/* -------------------------------------------------------------------------
 * The whole job
 * ---------------------------------------------------------------------- */

const cropRgba = (img: Rgba, x: number, y: number, width: number, height: number): Rgba => {
  const out = new Uint8ClampedArray(width * height * 4);
  for (let row = 0; row < height; row += 1) {
    const from = ((y + row) * img.width + x) * 4;
    out.set(img.data.subarray(from, from + width * 4), row * width * 4);
  }
  return { width, height, data: out };
};

const cropPlane = (plane: GreyPlane, x: number, y: number, width: number, height: number): GreyPlane => {
  const data = new Uint8ClampedArray(width * height);
  for (let row = 0; row < height; row += 1) data.set(plane.data.subarray((y + row) * plane.width + x, (y + row) * plane.width + x + width), row * width);
  return { width, height, data };
};

export const stack = async (req: StackRequest, checkpoint: () => Promise<void> = async () => {}): Promise<StackResult> => {
  const { photos } = req;
  const count = photos.length;
  if (count < 2) throw new Error(TOO_FEW);
  const options = normalizeStackOptions(req);

  /* ---------- 1. align ---------- */
  let reference = Math.floor((count - 1) / 2);
  let transforms: Similarity[] = photos.map(() => IDENTITY);
  let unaligned: number[] = [];
  if (options.align) {
    ({ reference, transforms, unaligned } = await alignFrames(photos, async (done, of) => {
      reportProgress((0.32 * done) / of);
      await checkpoint();
    }));
  }
  const width = photos[reference].width;
  const height = photos[reference].height;
  // A frame of another size that isn't being matched is simply stretched over the reference.
  const placed = transforms.map((t, i) =>
    !options.align && (photos[i].width !== width || photos[i].height !== height) ? { a: width / photos[i].width, b: 0, tx: (width / photos[i].width - 1) / 2, ty: (width / photos[i].width - 1) / 2 } : t
  );
  reportProgress(0.32);

  /* ---------- 2. warp and measure ---------- */
  const k = Math.min(1, MASK_MAX_PX / Math.max(width, height));
  const gw = Math.max(8, Math.round(width * k));
  const gh = Math.max(8, Math.round(height * k));
  const frames: Rgba[] = [];
  const measures: Gray[] = [];
  const covers: Uint8Array[] = [];
  for (let i = 0; i < count; i += 1) {
    await checkpoint();
    const frame = warpFrame(photos[i], placed[i], width, height);
    const worked = toWork(frame, gw, gh);
    frames.push(frame);
    covers.push(worked.cover);
    measures.push(sharpness(worked.gray, worked.cover));
    reportProgress(0.32 + (0.33 * (i + 1)) / count);
  }

  /* ---------- 3. choose, 4. blend ---------- */
  await checkpoint();
  const choice = chooseFrames(measures, covers, options);
  measures.length = 0;
  reportProgress(0.8);
  await checkpoint();
  const { masks, usage } = stackMasks(choice, covers, options.feather);
  reportProgress(0.92);

  /* ---------- crop to what every frame covers ---------- */
  let box = { x: 0, y: 0, width: gw, height: gh };
  let cropped = false;
  if (options.crop) {
    const common = new Uint8Array(gw * gh);
    for (let i = 0; i < common.length; i += 1) common[i] = covers.every((c) => c[i]) ? 1 : 0;
    const rect = largestRectangle(common, gw, gh);
    // Only a real crop: a frame that covers all but a hair is left whole.
    if (rect && rect.width >= 8 && rect.height >= 8 && (rect.width < gw || rect.height < gh)) {
      box = rect;
      cropped = true;
    }
  }
  const px = { x: Math.round(box.x / k), y: Math.round(box.y / k), width: Math.min(width, Math.round(box.width / k)), height: Math.min(height, Math.round(box.height / k)) };
  px.width = Math.min(px.width, width - px.x);
  px.height = Math.min(px.height, height - px.y);
  const layers: StackLayer[] = frames.map((img, index) => ({
    index,
    x: 0,
    y: 0,
    img: cropped ? cropRgba(img, px.x, px.y, px.width, px.height) : img,
    mask: cropped ? cropPlane(masks[index], box.x, box.y, box.width, box.height) : masks[index],
  }));
  reportProgress(1);
  return { width: cropped ? px.width : width, height: cropped ? px.height : height, layers, unaligned, usage, cropped };
};
