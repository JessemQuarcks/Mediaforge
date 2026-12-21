/**
 * The colours a picture is made of, the way a person would name them: the
 * biggest colour first, then the biggest one that is clearly a different
 * colour, and so on — a photo of a honey jar on a table against a green wall
 * gives the wall, the table, the honey, the jar's label, its lid.
 *
 * Each colour stands for its *neighbourhood*: the colours near enough to be
 * shades of it (lighter and darker count for less than a change of hue, see
 * `paletteDistance`). A colour is chosen for how much of the picture is
 * right round it that no colour chosen so far covers — so it is a colour the
 * picture has a lot of, not one halfway between two that it has — and then
 * its whole neighbourhood counts as covered. Once every clearly
 * different colour has a place, any places left go to the most telling
 * shades — so asking for more colours never leaves places empty while the
 * picture has more to give, but never spends them on a second wall green
 * while the lid has none.
 *
 * Every colour given is one the picture really has (the mean of a few
 * pixels that are the same colour), never a blend of two areas. Big areas
 * win by default; *Favour vivid colours* weights each pixel by how colourful
 * it is, so a small red berry can beat a large grey wall. The same picture
 * always gives the same colours: nothing is chosen at random.
 *
 * Pure data in, data out.
 */
import type { Vec3 } from "./spaces";
import { toHex, toLinear } from "./spaces";
import { linearToOklab } from "./oklch";

export interface Pixels {
  width: number;
  height: number;
  /** Row-major RGBA, as in ImageData. */
  data: Uint8ClampedArray;
}

export interface ExtractOptions {
  /** How many colours, 2–10. */
  count: number;
  /** Weight pixels by how colourful they are, so small vivid areas count. */
  vivid?: boolean;
}

export interface ExtractedColor {
  /** "#rrggbb": a colour the picture has. */
  color: string;
  /** The share of the picture's (visible) pixels nearer this colour than any other given, 0–1. */
  share: number;
  /** A pixel of it, so it can be shown where it is. */
  x: number;
  y: number;
}

export const MIN_COLORS = 2;
export const MAX_COLORS = 10;

/** At most this many pixels are looked at: plenty to find a picture's colours, few enough to do it as a slider moves. */
const SAMPLE = 90_000;
/** Bits kept of each channel when pixels are first gathered: 32 levels, 32 768 bins. */
const BITS = 5;
/**
 * More distinct colours than this, and the picture is gathered again more
 * coarsely (16 levels a channel): heavy grain or noise, where the fine bins
 * hold a pixel or two each and finding the colours would only be slower.
 */
const FINE_MAX = 8000;
/** Pixels less opaque than this are not part of the picture. */
const ALPHA_MIN = 128;

/**
 * Two colours closer than this (by `paletteDistance`) are shades of one
 * colour, for a palette: the lit and shaded sides of a wall, the light and
 * dark grain of a table. The finer passes that fill spare places halve it.
 */
export const DISTINCT = 0.07;
const PASSES = [DISTINCT, DISTINCT / 2, DISTINCT / 4];

/**
 * How different two colours are as colours of a palette. Lightness counts
 * for half: a lighter and a darker wood are shades of one colour, while a
 * dark green and a dark brown of the same lightness — hardly apart in plain
 * Oklab, where dark colours have little chroma — are two.
 */
export const paletteDistance = (p: Vec3, q: Vec3): number => Math.hypot((p[0] - q[0]) * 0.5, p[1] - q[1], p[2] - q[2]);

interface Bin {
  /** Its colour, cut to the bits kept (see `gather`). */
  key: number;
  count: number;
  /** The sums of its pixels' channels, 0–255, for their mean. */
  r: number;
  g: number;
  b: number;
  /** Where its first pixel is. */
  x: number;
  y: number;
  lab: Vec3;
  /** How much it counts: its count, times its colourfulness when vivid colours are favoured. */
  weight: number;
}

interface Gathered {
  bins: Bin[];
  /** Every how many pixels one was looked at, each way. */
  step: number;
  /** A pixel's bin key: its colour cut to the bits kept. */
  keyOf: (r: number, g: number, b: number) => number;
}

/** The picture's pixels, a sample of them if it is big, gathered by colour. */
const gather = (img: Pixels, vivid: boolean, bits = BITS): Gathered => {
  const { width, height, data } = img;
  const step = Math.max(1, Math.ceil(Math.sqrt((width * height) / SAMPLE)));
  const bins = new Map<number, Bin>();
  const shift = 8 - bits;
  for (let y = 0; y < height; y += step) {
    for (let x = 0; x < width; x += step) {
      const k = (y * width + x) * 4;
      if (data[k + 3] < ALPHA_MIN) continue;
      const r = data[k];
      const g = data[k + 1];
      const b = data[k + 2];
      const key = ((r >> shift) << (2 * bits)) | ((g >> shift) << bits) | (b >> shift);
      const bin = bins.get(key);
      if (bin) {
        bin.count += 1;
        bin.r += r;
        bin.g += g;
        bin.b += b;
      } else bins.set(key, { key, count: 1, r, g, b, x, y, lab: [0, 0, 0], weight: 0 });
    }
  }
  if (bins.size > FINE_MAX && bits > 4) return gather(img, vivid, 4);
  const out = [...bins.values()];
  const keyOf = (r: number, g: number, b: number) => ((r >> shift) << (2 * bits)) | ((g >> shift) << bits) | (b >> shift);
  for (const bin of out) {
    const lin = [bin.r, bin.g, bin.b].map((v) => toLinear(v / bin.count / 255));
    bin.lab = linearToOklab(lin[0], lin[1], lin[2]);
    const chroma = Math.hypot(bin.lab[1], bin.lab[2]);
    // Greys still count for something, so a picture with nothing vivid in it still gives its colours.
    bin.weight = vivid ? bin.count * (0.08 + chroma * 6) ** 2 : bin.count;
  }
  return { bins: out, step, keyOf };
};

/**
 * Where to show each chosen colour on the picture: a pixel of exactly that
 * colour inside an area of it — its neighbours left, right, above and below
 * nearer that colour than any other chosen — the middle one of those, so
 * the dot sits in the area rather than on its edge or in a corner. Where a
 * colour has no such pixel (a thin line of it), its first pixel.
 */
const placeDots = (img: Pixels, g: Gathered, chosen: number[], groupOfKey: Map<number, number>): { x: number; y: number }[] => {
  const { width, height, data } = img;
  const { step, keyOf, bins } = g;
  const chosenKey = new Map(chosen.map((c, j) => [bins[c].key, j]));
  const groupAt = (x: number, y: number): number => {
    if (x < 0 || y < 0 || x >= width || y >= height) return -1;
    const k = (y * width + x) * 4;
    if (data[k + 3] < ALPHA_MIN) return -1;
    return groupOfKey.get(keyOf(data[k], data[k + 1], data[k + 2])) ?? -1;
  };
  // Twice over the sample: count each colour's inside pixels, then take the middle one.
  const inside = (visit: (j: number, x: number, y: number) => void) => {
    for (let y = 0; y < height; y += step) {
      for (let x = 0; x < width; x += step) {
        const k = (y * width + x) * 4;
        if (data[k + 3] < ALPHA_MIN) continue;
        const j = chosenKey.get(keyOf(data[k], data[k + 1], data[k + 2]));
        if (j === undefined) continue;
        if (groupAt(x - step, y) === j && groupAt(x + step, y) === j && groupAt(x, y - step) === j && groupAt(x, y + step) === j) visit(j, x, y);
      }
    }
  };
  const counts = chosen.map(() => 0);
  inside((j) => (counts[j] += 1));
  const seen = chosen.map(() => 0);
  const at = chosen.map((c) => ({ x: bins[c].x, y: bins[c].y }));
  inside((j, x, y) => {
    if (seen[j] === Math.floor(counts[j] / 2)) at[j] = { x, y };
    seen[j] += 1;
  });
  return at;
};

const meanHex = (bin: Bin): string => toHex([bin.r / bin.count / 255, bin.g / bin.count / 255, bin.b / bin.count / 255]);

/** The bins near each bin (within `radius`, by `paletteDistance`), found through a grid of that size. */
const neighbourhoods = (bins: Bin[], radius: number): ((i: number, visit: (j: number) => void) => void) => {
  // Lightness at half, as `paletteDistance` counts it.
  const at = bins.map((b) => [b.lab[0] * 0.5, b.lab[1], b.lab[2]]);
  const cell = (v: number) => Math.floor(v / radius);
  // Cells by number: lightness (halved) runs 0–0.5 and a, b about ±0.5, so a few hundred cells a side at most.
  const key = (x: number, y: number, z: number) => ((x + 512) * 1024 + (y + 512)) * 1024 + (z + 512);
  const grid = new Map<number, number[]>();
  at.forEach((p, i) => {
    const k = key(cell(p[0]), cell(p[1]), cell(p[2]));
    const list = grid.get(k);
    if (list) list.push(i);
    else grid.set(k, [i]);
  });
  const r2 = radius * radius;
  return (i, visit) => {
    const p = at[i];
    const cx = cell(p[0]);
    const cy = cell(p[1]);
    const cz = cell(p[2]);
    for (let dx = -1; dx <= 1; dx += 1)
      for (let dy = -1; dy <= 1; dy += 1)
        for (let dz = -1; dz <= 1; dz += 1) {
          const list = grid.get(key(cx + dx, cy + dy, cz + dz));
          if (!list) continue;
          for (const j of list) {
            const q = at[j];
            const d0 = p[0] - q[0];
            const d1 = p[1] - q[1];
            const d2 = p[2] - q[2];
            if (d0 * d0 + d1 * d1 + d2 * d2 < r2) visit(j);
          }
        }
  };
};

/**
 * The colours, in the order they are chosen (see the top of the file): up to
 * `k` bins. The first `n` of them are the same whatever `k` is.
 */
const choose = (bins: Bin[], k: number): number[] => {
  const chosen: number[] = [];
  for (const radius of PASSES) {
    if (chosen.length >= k) break;
    const near = neighbourhoods(bins, radius);
    // How much is right round a colour: within half the radius.
    const close = neighbourhoods(bins, radius / 2);
    // Covered: a shade of a colour already chosen — within this pass's radius of one.
    const covered = new Uint8Array(bins.length);
    for (const c of chosen) near(c, (j) => (covered[j] = 1));
    // Each bin's score: the weight of the uncovered bins right round it.
    const score = new Float64Array(bins.length);
    for (let i = 0; i < bins.length; i += 1) {
      if (covered[i]) continue;
      close(i, (j) => {
        if (!covered[j]) score[i] += bins[j].weight;
      });
    }
    while (chosen.length < k) {
      let best = -1;
      for (let i = 0; i < bins.length; i += 1) {
        if (covered[i] || score[i] <= 0) continue;
        // Ties: the heavier bin itself, then the one met first in the picture.
        if (best < 0 || score[i] > score[best] || (score[i] === score[best] && bins[i].weight > bins[best].weight)) best = i;
      }
      if (best < 0) break;
      // The place with the most colour round it can sit a little off the colour itself — towards a neighbouring
      // area whose edge it also takes in. The colour given is the commonest one right there.
      let pick = best;
      close(best, (j) => {
        if (!covered[j] && bins[j].count > bins[pick].count) pick = j;
      });
      chosen.push(pick);
      // What it covers no longer counts towards anything else.
      near(pick, (j) => {
        if (covered[j]) return;
        covered[j] = 1;
        close(j, (i) => {
          score[i] -= bins[j].weight;
        });
      });
    }
  }
  return chosen;
};

/**
 * The picture's main colours, the largest share first. Fewer than asked for
 * only when the picture has fewer colours; none when it has no visible pixels.
 */
export const extractPalette = (img: Pixels, options: ExtractOptions): ExtractedColor[] => {
  const k = Math.round(Math.min(MAX_COLORS, Math.max(MIN_COLORS, options.count)));
  const gathered = gather(img, !!options.vivid);
  const { bins } = gathered;
  if (bins.length === 0) return [];
  const chosen = choose(bins, k);
  // Every pixel is counted with the colour given that it is nearest.
  const pixels = bins.reduce((n, b) => n + b.count, 0);
  const counts = chosen.map(() => 0);
  const groupOfKey = new Map<number, number>();
  for (const bin of bins) {
    let best = 0;
    let d = Infinity;
    chosen.forEach((c, j) => {
      const dj = paletteDistance(bin.lab, bins[c].lab);
      if (dj < d) {
        d = dj;
        best = j;
      }
    });
    counts[best] += bin.count;
    groupOfKey.set(bin.key, best);
  }
  const dots = placeDots(img, gathered, chosen, groupOfKey);
  const results = chosen.map((c, j) => ({ color: meanHex(bins[c]), share: counts[j] / pixels, x: dots[j].x, y: dots[j].y }));
  // Two bins that came out the same colour are one.
  const merged: ExtractedColor[] = [];
  for (const r of results) {
    const same = merged.find((m) => m.color === r.color);
    if (same) same.share += r.share;
    else merged.push({ ...r });
  }
  return merged.sort((a, b) => b.share - a.share || (a.color < b.color ? -1 : 1));
};

/** The colour at a point of the picture, averaged over the pixels round it (a hard edge gives one side's colour, not a blend). Null off the picture or where it is transparent. */
export const colorAt = (img: Pixels, x: number, y: number, radius = 1): string | null => {
  const cx = Math.round(x);
  const cy = Math.round(y);
  if (cx < 0 || cy < 0 || cx >= img.width || cy >= img.height) return null;
  let r = 0;
  let g = 0;
  let b = 0;
  let n = 0;
  for (let dy = -radius; dy <= radius; dy += 1) {
    for (let dx = -radius; dx <= radius; dx += 1) {
      const px = cx + dx;
      const py = cy + dy;
      if (px < 0 || py < 0 || px >= img.width || py >= img.height) continue;
      const k = (py * img.width + px) * 4;
      if (img.data[k + 3] < ALPHA_MIN) continue;
      r += img.data[k];
      g += img.data[k + 1];
      b += img.data[k + 2];
      n += 1;
    }
  }
  return n ? toHex([r / n / 255, g / n / 255, b / n / 255]) : null;
};
