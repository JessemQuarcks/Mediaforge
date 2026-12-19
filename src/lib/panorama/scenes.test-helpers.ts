/**
 * Photos made for the panorama tests: a busy scene, photographed by a camera
 * turned on the spot (so the true geometry is known), and the merged layers
 * flattened back the way the editor draws them.
 */
import type { Rgba } from "./features";
import type { Composite } from "./compose";
import { seededRandom } from "./geometry";

/* ------------------------------------------------------------------ a scene to photograph */

/** A busy scene: a sky-to-ground gradient, and hundreds of coloured blocks and discs to find corners on. */
export const scene = (width: number, height: number, seed = 7): Rgba => {
  const random = seededRandom(seed);
  const data = new Uint8ClampedArray(width * height * 4);
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const i = (y * width + x) * 4;
      data[i] = 90 + (60 * y) / height;
      data[i + 1] = 120 + (40 * x) / width;
      data[i + 2] = 170 - (80 * y) / height;
      data[i + 3] = 255;
    }
  }
  const shapes = Math.round((width * height) / 900);
  for (let s = 0; s < shapes; s += 1) {
    const cx = random() * width;
    const cy = random() * height;
    const r = 3 + random() * 14;
    const colour = [random() * 255, random() * 255, random() * 255];
    const disc = random() < 0.4;
    for (let y = Math.max(0, Math.floor(cy - r)); y < Math.min(height, Math.ceil(cy + r)); y += 1) {
      for (let x = Math.max(0, Math.floor(cx - r)); x < Math.min(width, Math.ceil(cx + r)); x += 1) {
        if (disc && (x - cx) ** 2 + (y - cy) ** 2 > r * r) continue;
        const i = (y * width + x) * 4;
        data[i] = colour[0];
        data[i + 1] = colour[1];
        data[i + 2] = colour[2];
      }
    }
  }
  return { width, height, data };
};

const bilinear = (img: Rgba, x: number, y: number, c: number) => {
  const cx = Math.min(img.width - 1, Math.max(0, x));
  const cy = Math.min(img.height - 1, Math.max(0, y));
  const x0 = Math.floor(cx);
  const y0 = Math.floor(cy);
  const x1 = Math.min(img.width - 1, x0 + 1);
  const y1 = Math.min(img.height - 1, y0 + 1);
  const fx = cx - x0;
  const fy = cy - y0;
  const at = (xx: number, yy: number) => img.data[(yy * img.width + xx) * 4 + c];
  return (at(x0, y0) * (1 - fx) + at(x1, y0) * fx) * (1 - fy) + (at(x0, y1) * (1 - fx) + at(x1, y1) * fx) * fy;
};

/** A photo of the scene: each of its pixels shows the scene point `look` gives it, at `gain` exposure. */
export const photo = (world: Rgba, width: number, height: number, look: (x: number, y: number) => { x: number; y: number }, gain: [number, number, number] = [1, 1, 1]): Rgba => {
  const data = new Uint8ClampedArray(width * height * 4);
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const p = look(x, y);
      const i = (y * width + x) * 4;
      for (let c = 0; c < 3; c += 1) data[i + c] = bilinear(world, p.x, p.y, c) * gain[c];
      data[i + 3] = 255;
    }
  }
  return { width, height, data };
};

/**
 * A camera turned on the spot: the scene is a cylinder all round it, and
 * each photo looks `angle` radians round, with focal length `f`.
 */
export const turned = (world: Rgba, f: number, angle: number, width = 300, height = 220, gain?: [number, number, number]) =>
  photo(
    world,
    width,
    height,
    (x, y) => {
      const dx = x - width / 2;
      const theta = angle + Math.atan2(dx, f);
      return { x: world.width / 2 + theta * f, y: world.height / 2 + ((y - height / 2) * f) / Math.hypot(dx, f) };
    },
    gain
  );

/** Flattens the layers through their masks, as the editor draws them: each over the ones below. */
export const flatten = (c: Composite): { rgb: Float32Array; alpha: Float32Array } => {
  const rgb = new Float32Array(c.width * c.height * 3);
  const alpha = new Float32Array(c.width * c.height);
  for (const layer of c.layers) {
    for (let y = 0; y < layer.img.height; y += 1) {
      for (let x = 0; x < layer.img.width; x += 1) {
        const i = (y * layer.img.width + x) * 4;
        let m = 1;
        if (layer.mask) {
          const mx = ((x + 0.5) * layer.mask.width) / layer.img.width - 0.5;
          const my = ((y + 0.5) * layer.mask.height) / layer.img.height - 0.5;
          // Bilinear, as a browser stretches a mask.
          const cx = Math.min(layer.mask.width - 1, Math.max(0, mx));
          const cy = Math.min(layer.mask.height - 1, Math.max(0, my));
          const x0 = Math.floor(cx);
          const y0 = Math.floor(cy);
          const x1 = Math.min(layer.mask.width - 1, x0 + 1);
          const y1 = Math.min(layer.mask.height - 1, y0 + 1);
          const at = (xx: number, yy: number) => layer.mask!.data[yy * layer.mask!.width + xx] / 255;
          const fx = cx - x0;
          const fy = cy - y0;
          m = (at(x0, y0) * (1 - fx) + at(x1, y0) * fx) * (1 - fy) + (at(x0, y1) * (1 - fx) + at(x1, y1) * fx) * fy;
        }
        const a = (layer.img.data[i + 3] / 255) * m;
        if (a === 0) continue;
        const o = (layer.y + y) * c.width + layer.x + x;
        for (let k = 0; k < 3; k += 1) rgb[o * 3 + k] = rgb[o * 3 + k] * (1 - a) + layer.img.data[i + k] * a;
        alpha[o] = alpha[o] * (1 - a) + a;
      }
    }
  }
  return { rgb, alpha };
};

/** How different two layers look where both have pixels: mean of |ΔR| + |ΔG| + |ΔB| over 3. */
export const overlapDifference = (c: Composite, a: number, b: number): { diff: number; count: number } => {
  const A = c.layers[a];
  const B = c.layers[b];
  let sum = 0;
  let count = 0;
  for (let y = Math.max(A.y, B.y); y < Math.min(A.y + A.img.height, B.y + B.img.height); y += 1) {
    for (let x = Math.max(A.x, B.x); x < Math.min(A.x + A.img.width, B.x + B.img.width); x += 1) {
      const i = ((y - A.y) * A.img.width + x - A.x) * 4;
      const j = ((y - B.y) * B.img.width + x - B.x) * 4;
      if (A.img.data[i + 3] < 255 || B.img.data[j + 3] < 255) continue;
      // Clear of the photos' own edges, where resampling differs.
      sum += (Math.abs(A.img.data[i] - B.img.data[j]) + Math.abs(A.img.data[i + 1] - B.img.data[j + 1]) + Math.abs(A.img.data[i + 2] - B.img.data[j + 2])) / 3;
      count += 1;
    }
  }
  return { diff: count ? sum / count : Infinity, count };
};

