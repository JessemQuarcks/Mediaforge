/**
 * Built-in "Select Subject": finds the main subject of a picture without the
 * AI server, so the command always works.
 *
 * It assumes what holds for most product and portrait shots: the picture's
 * edge shows mostly background. The colours along the edge are clustered
 * into a background model; whatever differs from every background colour by
 * more than an automatically chosen threshold is the subject. The decision is
 * made on a small copy of the picture (fast, and blind to noise), cleaned up
 * there — specks dropped, small holes filled — and then the edge is redrawn
 * at full resolution from the pixels' own colours.
 *
 * A segmentation model (BiRefNet, on the AI server) is much better on busy
 * backgrounds and hair; this is the fallback when it isn't running.
 */
import { rgbToLab } from "./colorRange";
import type { Rgba } from "./wand";

/** Longest side of the working copy, px. */
const WORK_PX = 192;
/** Background colours looked for along the edge. */
const CLUSTERS = 3;
/** A colour must cover this share of the edge to count as background (a subject cut off by one edge doesn't). */
const MIN_EDGE_SHARE = 0.12;
/** Smallest colour difference (ΔE) that can separate a subject from its background. */
const MIN_DELTA = 7;

interface BackgroundColor {
  l: number;
  a: number;
  b: number;
  /** How far the edge pixels of this colour stray from it, ΔE. */
  spread: number;
}

const bounds = (alpha: (i: number) => number, width: number, height: number) => {
  let x0 = width;
  let y0 = height;
  let x1 = -1;
  let y1 = -1;
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      if (alpha(y * width + x) < 128) continue;
      if (x < x0) x0 = x;
      if (x > x1) x1 = x;
      if (y < y0) y0 = y;
      if (y > y1) y1 = y;
    }
  }
  return x1 < 0 ? null : { x0, y0, x1: x1 + 1, y1: y1 + 1 };
};

/** Cluster the edge's colours (k-means, seeded farthest-first so the result is repeatable). */
const backgroundColors = (lab: Float32Array, samples: number[]): BackgroundColor[] => {
  const centres: number[][] = [];
  const mean = [0, 0, 0];
  for (const i of samples) for (let c = 0; c < 3; c += 1) mean[c] += lab[i * 3 + c] / samples.length;
  const d2 = (i: number, m: number[]) =>
    (lab[i * 3] - m[0]) ** 2 + (lab[i * 3 + 1] - m[1]) ** 2 + (lab[i * 3 + 2] - m[2]) ** 2;
  const nearest = (i: number) => {
    let best = 0;
    for (let k = 1; k < centres.length; k += 1) if (d2(i, centres[k]) < d2(i, centres[best])) best = k;
    return best;
  };
  centres.push(mean);
  while (centres.length < CLUSTERS) {
    let far = samples[0];
    let farD = -1;
    for (const i of samples) {
      const d = d2(i, centres[nearest(i)]);
      if (d > farD) [far, farD] = [i, d];
    }
    if (farD < 4) break; // The edge is one colour.
    centres.push([lab[far * 3], lab[far * 3 + 1], lab[far * 3 + 2]]);
  }
  const k = centres.length;
  let counts = new Array<number>(k).fill(0);
  let spreads = new Array<number>(k).fill(0);
  for (let round = 0; round < 8; round += 1) {
    const sums = centres.map(() => [0, 0, 0]);
    counts = new Array<number>(k).fill(0);
    spreads = new Array<number>(k).fill(0);
    for (const i of samples) {
      const c = nearest(i);
      counts[c] += 1;
      spreads[c] += d2(i, centres[c]);
      for (let ch = 0; ch < 3; ch += 1) sums[c][ch] += lab[i * 3 + ch];
    }
    for (let c = 0; c < k; c += 1) if (counts[c]) centres[c] = sums[c].map((s) => s / counts[c]);
  }
  const most = Math.max(...counts);
  return centres
    .map((m, c) => ({ l: m[0], a: m[1], b: m[2], spread: Math.sqrt(spreads[c] / Math.max(1, counts[c])), n: counts[c] }))
    .filter((c) => c.n === most || c.n >= samples.length * MIN_EDGE_SHARE);
};

/** How far a colour is from the nearest background colour, beyond that colour's own spread. */
const distance = (l: number, a: number, b: number, bg: BackgroundColor[]) => {
  let best = Infinity;
  for (const c of bg) {
    const d = Math.sqrt((l - c.l) ** 2 + (a - c.a) ** 2 + (b - c.b) ** 2) - c.spread;
    if (d < best) best = d;
  }
  return Math.max(0, best);
};

/** Otsu's threshold: the cut that best splits the values into two groups. */
const otsu = (values: Float32Array, max: number) => {
  const bins = new Float64Array(256);
  for (let i = 0; i < values.length; i += 1) bins[Math.min(255, Math.floor((values[i] / max) * 255))] += 1;
  let total = 0;
  for (let i = 0; i < 256; i += 1) total += i * bins[i];
  let below = 0;
  let sumBelow = 0;
  let best = 0;
  let bestVar = -1;
  for (let i = 0; i < 256; i += 1) {
    below += bins[i];
    sumBelow += i * bins[i];
    const above = values.length - below;
    if (!below || !above) continue;
    const diff = sumBelow / below - (total - sumBelow) / above;
    const v = below * above * diff * diff;
    if (v > bestVar) [bestVar, best] = [v, i];
  }
  return ((best + 0.5) / 255) * max;
};

/** Label 4-connected areas of `on` pixels; returns the labels (0 = off) and each area's size. */
const components = (on: Uint8Array, width: number) => {
  const labels = new Int32Array(on.length);
  const sizes = [0];
  const stack: number[] = [];
  for (let start = 0; start < on.length; start += 1) {
    if (!on[start] || labels[start]) continue;
    const id = sizes.length;
    let n = 0;
    labels[start] = id;
    stack.push(start);
    while (stack.length) {
      const i = stack.pop() as number;
      n += 1;
      const x = i % width;
      const visit = (j: number) => {
        if (on[j] && !labels[j]) {
          labels[j] = id;
          stack.push(j);
        }
      };
      if (x > 0) visit(i - 1);
      if (x < width - 1) visit(i + 1);
      if (i >= width) visit(i - width);
      if (i < on.length - width) visit(i + width);
    }
    sizes.push(n);
  }
  return { labels, sizes };
};

/**
 * The main subject of `img` as a greyscale mask (255 = subject) of the same
 * size, or null when nothing stands out from the background.
 */
export const findSubject = (img: Rgba): Uint8ClampedArray | null => {
  const { width: W, height: H, data } = img;
  // Transparent pixels are background already; look for the subject among the rest.
  const box = bounds((i) => data[i * 4 + 3], W, H);
  if (!box) return null;
  const bw = box.x1 - box.x0;
  const bh = box.y1 - box.y0;
  const scale = Math.max(1, Math.max(bw, bh) / WORK_PX);
  const w = Math.max(1, Math.round(bw / scale));
  const h = Math.max(1, Math.round(bh / scale));

  // The working copy: each pixel the average of its block, in L*a*b*.
  const lab = new Float32Array(w * h * 3);
  const opaque = new Uint8Array(w * h);
  for (let y = 0; y < h; y += 1) {
    const sy0 = box.y0 + Math.floor((y * bh) / h);
    const sy1 = Math.max(sy0 + 1, box.y0 + Math.floor(((y + 1) * bh) / h));
    for (let x = 0; x < w; x += 1) {
      const sx0 = box.x0 + Math.floor((x * bw) / w);
      const sx1 = Math.max(sx0 + 1, box.x0 + Math.floor(((x + 1) * bw) / w));
      let r = 0;
      let g = 0;
      let b = 0;
      let a = 0;
      for (let sy = sy0; sy < sy1; sy += 1) {
        for (let sx = sx0; sx < sx1; sx += 1) {
          const i = (sy * W + sx) * 4;
          const al = data[i + 3];
          r += data[i] * al;
          g += data[i + 1] * al;
          b += data[i + 2] * al;
          a += al;
        }
      }
      const i = y * w + x;
      opaque[i] = a / ((sx1 - sx0) * (sy1 - sy0)) >= 128 ? 1 : 0;
      if (a > 0) lab.set(rgbToLab(Math.round(r / a), Math.round(g / a), Math.round(b / a)), i * 3);
    }
  }

  // Background colours, from a band along the edge.
  const band = Math.max(1, Math.round(Math.min(w, h) * 0.04));
  const edge: number[] = [];
  let edgeTotal = 0;
  for (let y = 0; y < h; y += 1) {
    for (let x = 0; x < w; x += 1) {
      if (x >= band && x < w - band && y >= band && y < h - band) continue;
      edgeTotal += 1;
      if (opaque[y * w + x]) edge.push(y * w + x);
    }
  }
  const full = (low: (i: number) => number) => {
    const out = new Uint8ClampedArray(W * H);
    for (let y = box.y0; y < box.y1; y += 1) {
      const ly = Math.min(h - 1, Math.floor(((y - box.y0) * h) / bh));
      for (let x = box.x0; x < box.x1; x += 1) {
        out[y * W + x] = low(ly * w + Math.min(w - 1, Math.floor(((x - box.x0) * w) / bw)));
      }
    }
    return out;
  };
  // A picture that is already cut out: what is opaque is the subject.
  if (edge.length < edgeTotal * 0.3) {
    const out = new Uint8ClampedArray(W * H);
    for (let i = 0; i < out.length; i += 1) out[i] = data[i * 4 + 3];
    return out;
  }
  const bg = backgroundColors(lab, edge);

  const dist = new Float32Array(w * h);
  let max = 0;
  for (let i = 0; i < dist.length; i += 1) {
    if (!opaque[i]) continue;
    dist[i] = distance(lab[i * 3], lab[i * 3 + 1], lab[i * 3 + 2], bg);
    if (dist[i] > max) max = dist[i];
  }
  if (max < MIN_DELTA) return null;
  const threshold = Math.max(MIN_DELTA, otsu(dist, max));

  // Subject pixels, minus specks: a pixel stays if most of its 3×3 neighbourhood agrees.
  const raw = new Uint8Array(w * h);
  for (let i = 0; i < raw.length; i += 1) raw[i] = dist[i] > threshold ? 1 : 0;
  const on = new Uint8Array(w * h);
  for (let y = 0; y < h; y += 1) {
    for (let x = 0; x < w; x += 1) {
      let n = 0;
      for (let dy = -1; dy <= 1; dy += 1) {
        for (let dx = -1; dx <= 1; dx += 1) {
          const xx = Math.min(w - 1, Math.max(0, x + dx));
          const yy = Math.min(h - 1, Math.max(0, y + dy));
          n += raw[yy * w + xx];
        }
      }
      on[y * w + x] = n >= 5 ? 1 : 0;
    }
  }

  // Keep the biggest area and any others of comparable size (several subjects).
  const fg = components(on, w);
  const biggest = Math.max(...fg.sizes);
  if (biggest < Math.max(4, w * h * 0.004)) return null;
  let area = 0;
  for (let i = 0; i < on.length; i += 1) {
    on[i] = on[i] && fg.sizes[fg.labels[i]] >= biggest * 0.2 ? 1 : 0;
    area += on[i];
  }
  if (area > w * h * 0.95) return null;

  // Fill holes: background-coloured areas enclosed by the subject (highlights, a white label on a jar).
  const off = new Uint8Array(w * h);
  for (let i = 0; i < off.length; i += 1) off[i] = on[i] ? 0 : 1;
  const holes = components(off, w);
  const open = new Uint8Array(holes.sizes.length);
  for (let x = 0; x < w; x += 1) {
    open[holes.labels[x]] = 1;
    open[holes.labels[(h - 1) * w + x]] = 1;
  }
  for (let y = 0; y < h; y += 1) {
    open[holes.labels[y * w]] = 1;
    open[holes.labels[y * w + w - 1]] = 1;
  }
  for (let i = 0; i < on.length; i += 1) {
    const id = holes.labels[i];
    if (id && !open[id] && holes.sizes[id] < area * 0.25) on[i] = 1;
  }

  if (scale === 1) return full((i) => (on[i] ? 255 : 0));

  // Back to full size. Away from the edge the working copy decides; near it,
  // each pixel's own colour does, so the outline is sharp and follows the picture.
  const soft = new Float32Array(w * h);
  for (let y = 0; y < h; y += 1) {
    for (let x = 0; x < w; x += 1) {
      let n = 0;
      for (let dy = -1; dy <= 1; dy += 1) {
        for (let dx = -1; dx <= 1; dx += 1) {
          n += on[Math.min(h - 1, Math.max(0, y + dy)) * w + Math.min(w - 1, Math.max(0, x + dx))];
        }
      }
      soft[y * w + x] = n / 9;
    }
  }
  const lo = threshold * 0.75;
  const hi = threshold * 1.25;
  const out = new Uint8ClampedArray(W * H);
  for (let y = box.y0; y < box.y1; y += 1) {
    const fy = Math.min(h - 1, Math.max(0, ((y - box.y0 + 0.5) * h) / bh - 0.5));
    const y0 = Math.floor(fy);
    const y1 = Math.min(h - 1, y0 + 1);
    const ty = fy - y0;
    for (let x = box.x0; x < box.x1; x += 1) {
      const fx = Math.min(w - 1, Math.max(0, ((x - box.x0 + 0.5) * w) / bw - 0.5));
      const x0 = Math.floor(fx);
      const x1 = Math.min(w - 1, x0 + 1);
      const tx = fx - x0;
      const m =
        (soft[y0 * w + x0] * (1 - tx) + soft[y0 * w + x1] * tx) * (1 - ty) +
        (soft[y1 * w + x0] * (1 - tx) + soft[y1 * w + x1] * tx) * ty;
      const i = y * W + x;
      if (m <= 0.02 || data[i * 4 + 3] < 8) continue;
      if (m >= 0.98) {
        out[i] = data[i * 4 + 3];
        continue;
      }
      const [l, a, b] = rgbToLab(data[i * 4], data[i * 4 + 1], data[i * 4 + 2]);
      const d = distance(l, a, b, bg);
      const t = Math.min(1, Math.max(0, (d - lo) / (hi - lo)));
      out[i] = Math.round(t * t * (3 - 2 * t) * data[i * 4 + 3]);
    }
  }
  return out;
};
