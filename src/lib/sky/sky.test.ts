import { describe, expect, it } from "vitest";
import type { Gray, Rgba } from "../panorama/features";
import type { LabelDesign, LabelElement, RasterElement } from "../../types";
import { NO_BORDER } from "../defaults";
import { MAX_ELEMENTS } from "../storage";
import { fullFrame } from "../imageEdit";
import { detectSky, refineMask, shapeEdge, skyLine, resizeGray } from "./detect";
import { SKY_PRESETS, renderSky } from "./library";
import { NO_MATCH, composite, matchLighting } from "./match";
import { DEFAULT_FIT, lineInBox, placeSkyPixels, placeSkyReplacement, skyFrame } from "./place";
import type { SkyReplacement } from "./place";
import { ALL_SKY_HORIZON, findSky, pictureHorizon, resizeRgba } from "./index";

/* ---------- a synthetic outdoor photo, with the truth known ---------- */

/** Deterministic noise in 0–1. */
const noise = (x: number, y: number) => {
  let h = (x * 374761393 + y * 668265263) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967295;
};

interface Scene {
  img: Rgba;
  /** 1 = sky. */
  truth: Gray;
  /** Where the open horizon is (fraction of height). */
  horizon: number;
}

/**
 * Blue sky with a soft cloud over rolling textured grass, a dark tree
 * poking above the horizon on the left, and a blue car on the grass.
 */
const outdoor = (w = 240, h = 160): Scene => {
  const data = new Uint8ClampedArray(w * h * 4);
  const truth = new Float32Array(w * h);
  const horizon = 0.6;
  for (let y = 0; y < h; y += 1) {
    for (let x = 0; x < w; x += 1) {
      const fx = x / w;
      const fy = y / h;
      const hill = horizon + 0.04 * Math.sin(fx * Math.PI * 2) - 0.02;
      const tree = (fx - 0.18) ** 2 / 0.006 + (fy - 0.42) ** 2 / 0.03 < 1 || (Math.abs(fx - 0.18) < 0.015 && fy > 0.45);
      const car = fx > 0.6 && fx < 0.75 && fy > 0.78 && fy < 0.86;
      const sky = fy < hill && !tree;
      let r: number;
      let g: number;
      let b: number;
      if (sky) {
        const t = fy / hill;
        r = 70 + 120 * t;
        g = 120 + 100 * t;
        b = 215 + 30 * t;
        const cloud = Math.exp(-(((fx - 0.65) / 0.12) ** 2) - (((fy - 0.2) / 0.06) ** 2));
        r += (245 - r) * cloud;
        g += (245 - g) * cloud;
        b += (250 - b) * cloud;
      } else if (car) {
        r = 60;
        g = 110;
        b = 215;
      } else if (tree) {
        const n = noise(x, y) * 40;
        r = 30 + n;
        g = 60 + n;
        b = 25 + n * 0.5;
      } else {
        const n = noise(x, y) * 70;
        r = 60 + n;
        g = 110 + n;
        b = 40 + n * 0.4;
      }
      const i = (y * w + x) * 4;
      data[i] = r;
      data[i + 1] = g;
      data[i + 2] = b;
      data[i + 3] = 255;
      truth[y * w + x] = sky ? 1 : 0;
    }
  }
  return { img: { width: w, height: h, data }, truth: { width: w, height: h, data: truth }, horizon };
};

/** Intersection over union of two masks, thresholded at ½. */
const iou = (a: Gray, b: Gray) => {
  let inter = 0;
  let union = 0;
  for (let i = 0; i < a.data.length; i += 1) {
    const p = a.data[i] > 0.5;
    const q = b.data[i] > 0.5;
    if (p && q) inter += 1;
    if (p || q) union += 1;
  }
  return union ? inter / union : 1;
};

const meanIn = (m: Gray, w: number, x0: number, x1: number, y0: number, y1: number) => {
  let s = 0;
  let n = 0;
  for (let y = y0; y < y1; y += 1) for (let x = x0; x < x1; x += 1) {
    s += m.data[y * w + x];
    n += 1;
  }
  return s / n;
};

const flat = (w: number, h: number, rgb: [number, number, number]): Rgba => {
  const data = new Uint8ClampedArray(w * h * 4);
  for (let i = 0; i < w * h; i += 1) data.set([...rgb, 255], i * 4);
  return { width: w, height: h, data };
};

const solidMask = (w: number, h: number, v: number): Gray => ({ width: w, height: h, data: new Float32Array(w * h).fill(v) });

describe("finding the sky without the AI server", () => {
  const scene = outdoor();

  it("finds the sky, clouds included, and not the land", () => {
    const found = detectSky(scene.img);
    expect(found.found).toBe(true);
    const mask = resizeGray(found.mask, scene.img.width, scene.img.height);
    expect(iou(mask, scene.truth)).toBeGreaterThan(0.9);
    // The white cloud is sky.
    expect(meanIn(mask, 240, 150, 160, 28, 36)).toBeGreaterThan(0.7);
  });

  it("leaves out a tree against the sky and a blue car on the grass", () => {
    const mask = resizeGray(detectSky(scene.img).mask, 240, 160);
    // The tree's crown.
    expect(meanIn(mask, 240, 40, 48, 62, 72)).toBeLessThan(0.2);
    // The car is sky-blue but below the horizon, cut off from the sky.
    expect(meanIn(mask, 240, 150, 175, 128, 136)).toBeLessThan(0.1);
  });

  it("takes in the pale sky under a tree's crown, not just the sky above it", () => {
    // A crown high up (12–36 %), a thin trunk, the sky paling toward the horizon at 60 %.
    const w = 240;
    const h = 160;
    const data = new Uint8ClampedArray(w * h * 4);
    const truth = new Float32Array(w * h);
    for (let y = 0; y < h; y += 1) for (let x = 0; x < w; x += 1) {
      const fx = x / w;
      const fy = y / h;
      const crown = ((fx - 0.3) / 0.1) ** 2 + ((fy - 0.24) / 0.12) ** 2 < 1;
      const trunk = Math.abs(fx - 0.3) < 0.012 && fy > 0.3;
      const sky = fy < 0.6 && !crown && !trunk;
      const t = fy / 0.6;
      const n = noise(x, y);
      const c = sky ? [58 + 150 * t, 116 + 110 * t, 196 + 48 * t] : crown ? [36 + 40 * n, 70 + 40 * n, 31 + 20 * n] : trunk ? [74, 51, 32] : [79 + 60 * n, 125 + 60 * n, 58 + 24 * n];
      data.set([...c, 255], (y * w + x) * 4);
      truth[y * w + x] = sky ? 1 : 0;
    }
    const mask = resizeGray(detectSky({ width: w, height: h, data }).mask, w, h);
    // Under the crown, either side of the trunk, down to the horizon.
    expect(meanIn(mask, w, 52, 66, 64, 90)).toBeGreaterThan(0.8);
    expect(meanIn(mask, w, 80, 94, 64, 90)).toBeGreaterThan(0.8);
    expect(iou(mask, { width: w, height: h, data: truth })).toBeGreaterThan(0.9);
  });

  it("says when there is no sky", () => {
    const grass = outdoor().img;
    // Textured land everywhere.
    for (let i = 0; i < grass.width * grass.height; i += 1) {
      const n = noise(i, 7) * 90;
      grass.data.set([60 + n, 110 + n, 40 + n * 0.4], i * 4);
    }
    expect(detectSky(grass).found).toBe(false);
  });

  it("puts the horizon where the open land meets the sky", () => {
    const mask = resizeGray(detectSky(scene.img).mask, 240, 160);
    const line = skyLine(mask);
    expect(Math.abs(line.horizon - scene.horizon)).toBeLessThan(0.06);
    expect(line.lowest).toBeGreaterThanOrEqual(line.horizon);
    expect(line.coverage).toBeGreaterThan(0.4);
    expect(line.coverage).toBeLessThan(0.65);
    expect(line.solid).toBeGreaterThan(0.9);
  });

  it("follows the photo's own edge at full size", () => {
    const big = outdoor(480, 320);
    const coarse = detectSky(big.img).mask;
    const fine = refineMask(coarse, big.img);
    expect(fine.width).toBe(480);
    expect(iou(fine, big.truth)).toBeGreaterThan(iou(resizeGray(coarse, 480, 320), big.truth) - 0.01);
    expect(iou(fine, big.truth)).toBeGreaterThan(0.9);
  });
});

describe("no rim of the old sky", () => {
  /** Sky paling toward a wavy hill at 60 %, a tree crown hanging in it with sky beneath. */
  const scene = (w: number, h: number) => {
    const data = new Uint8ClampedArray(w * h * 4);
    const truth = new Uint8Array(w * h);
    for (let y = 0; y < h; y += 1) for (let x = 0; x < w; x += 1) {
      const fx = x / w;
      const fy = y / h;
      const crown = ((fx - 0.3) / 0.1) ** 2 + ((fy - 0.3) / 0.14) ** 2 < 1;
      const hill = fy > 0.6 + 0.03 * Math.sin(fx * 9);
      const sky = !crown && !hill;
      const t = Math.min(1, fy / 0.6);
      const n = noise(x, y);
      const c = sky ? [58 + 150 * t, 116 + 110 * t, 196 + 48 * t] : crown ? [36 + 30 * n, 70 + 30 * n, 31 + 15 * n] : [79 + 60 * n, 125 + 60 * n, 58 + 24 * n];
      data.set([...c, 255], (y * w + x) * 4);
      truth[y * w + x] = sky ? 1 : 0;
    }
    return { img: { width: w, height: h, data } as Rgba, truth };
  };
  /** Pixels 2–8 px from the true edge: how much of the sky side is sky, and of the other side. */
  const nearEdge = (mask: Gray, truth: Uint8Array) => {
    const { width: w, height: h } = mask;
    const d = new Float32Array(w * h).fill(1e9);
    for (let y = 0; y < h; y += 1) for (let x = 0; x < w; x += 1) {
      const k = y * w + x;
      if ((x > 0 && truth[k - 1] !== truth[k]) || (y > 0 && truth[k - w] !== truth[k])) d[k] = 0;
    }
    for (let y = 0; y < h; y += 1) for (let x = 0; x < w; x += 1) {
      const k = y * w + x;
      if (x > 0) d[k] = Math.min(d[k], d[k - 1] + 1);
      if (y > 0) d[k] = Math.min(d[k], d[k - w] + 1);
    }
    for (let y = h - 1; y >= 0; y -= 1) for (let x = w - 1; x >= 0; x -= 1) {
      const k = y * w + x;
      if (x < w - 1) d[k] = Math.min(d[k], d[k + 1] + 1);
      if (y < h - 1) d[k] = Math.min(d[k], d[k + w] + 1);
    }
    const sums = [0, 0, 0, 0];
    for (let k = 0; k < w * h; k += 1) if (d[k] >= 2 && d[k] <= 8) {
      sums[truth[k] ? 0 : 2] += mask.data[k];
      sums[truth[k] ? 1 : 3] += 1;
    }
    return { sky: sums[0] / sums[1], land: sums[2] / sums[3] };
  };

  it("takes the sky right up to the trees and the hill at full size", () => {
    // The layer mask's size for a 96 mm photo; found on the photo as the dialog reads it.
    const { img, truth } = scene(1134, 756);
    const fine = refineMask(detectSky(scene(400, 267).img).mask, img);
    const edge = nearEdge(fine, truth);
    // Next to the edge, the new sky shows fully (no pale rim of the old one)…
    expect(edge.sky).toBeGreaterThan(0.97);
    // …and the trees and hill keep their own pixels.
    expect(edge.land).toBeLessThan(0.06);
  });
});

describe("shaping the edge", () => {
  // A hard edge halfway down.
  const half: Gray = { width: 100, height: 100, data: Float32Array.from({ length: 10000 }, (_, i) => (Math.floor(i / 100) < 50 ? 1 : 0)) };
  const total = (m: Gray) => m.data.reduce((s, v) => s + v, 0);
  const soft = (m: Gray) => m.data.filter((v) => v > 0.05 && v < 0.95).length;

  it("takes in more sky to the right, less to the left", () => {
    expect(total(shapeEdge(half, 60, 0))).toBeGreaterThan(total(half) + 100);
    expect(total(shapeEdge(half, -60, 0))).toBeLessThan(total(half) - 100);
    expect(shapeEdge(half, 0, 0)).toBe(half);
  });

  it("fades the edge without moving it", () => {
    const faded = shapeEdge(half, 0, 60);
    expect(soft(faded)).toBeGreaterThan(soft(half));
    expect(Math.abs(total(faded) - total(half))).toBeLessThan(60);
  });

  it("looks the same at any size", () => {
    const big: Gray = resizeGray(half, 400, 400);
    const a = shapeEdge(half, 50, 30);
    const b = resizeGray(shapeEdge(big, 50, 30), 100, 100);
    expect(Math.abs(total(a) - total(b)) / total(a)).toBeLessThan(0.03);
  });
});

describe("the built-in skies", () => {
  const mean = (img: Rgba) => {
    const s = [0, 0, 0];
    for (let i = 0; i < img.width * img.height; i += 1) for (let c = 0; c < 3; c += 1) s[c] += img.data[i * 4 + c];
    return s.map((v) => v / (img.width * img.height));
  };

  it("paints every preset, the same every time", () => {
    for (const p of SKY_PRESETS) {
      const a = renderSky(p.id, 64, 40, 3);
      expect(a.width).toBe(64);
      expect(a.height).toBe(40);
      expect(a.data).toEqual(renderSky(p.id, 64, 40, 3).data);
      expect(p.name).toBeTruthy();
    }
  });

  it("differ as their names say", () => {
    const [cr, , cb] = mean(renderSky("clear", 80, 50));
    const [sr, , sb] = mean(renderSky("sunset", 80, 50));
    const night = mean(renderSky("night", 80, 50));
    expect(cb).toBeGreaterThan(cr);
    expect(sr - sb).toBeGreaterThan(cr - cb);
    expect(night[0] + night[1] + night[2]).toBeLessThan(150);
  });

  it("draw new clouds for a new seed", () => {
    expect(renderSky("fair", 64, 40, 1).data).not.toEqual(renderSky("fair", 64, 40, 2).data);
  });

  it("are all sky down to their horizon, and haze below it", () => {
    // Cloud edges, glows and stars are not taken for land, at any size or seed.
    const misread: string[] = [];
    for (const p of SKY_PRESETS) for (const seed of [1, 3, 7]) for (const [w, h] of [[160, 100], [480, 300], [640, 400]]) {
      if (pictureHorizon(renderSky(p.id, w, h, seed)) !== ALL_SKY_HORIZON) misread.push(`${p.id} ${w}×${h} seed ${seed}`);
    }
    expect(misread).toEqual([]);
  });

  it("finds the horizon of a sky picture with land in it", () => {
    expect(Math.abs(pictureHorizon(outdoor().img) - 0.6)).toBeLessThan(0.06);
    // Green fields, sand and dark land, smooth or rough, under a clear sky down to 0.6.
    const land = (w: number, amp: number, base: [number, number, number]): Rgba => {
      const h = Math.round(w * 0.66);
      const data = new Uint8ClampedArray(w * h * 4);
      for (let y = 0; y < h; y += 1) for (let x = 0; x < w; x += 1) {
        const t = y / h / 0.6;
        const n = noise(x, y) * amp;
        data.set(t < 1 ? [70 + 120 * t, 120 + 100 * t, 215 + 30 * t, 255] : [base[0] + n, base[1] + n, base[2] + n * 0.4, 255], (y * w + x) * 4);
      }
      return { width: w, height: h, data };
    };
    for (const [amp, base] of [[20, [60, 110, 40]], [70, [60, 110, 40]], [25, [200, 180, 140]], [20, [30, 30, 30]]] as const) {
      for (const w of [240, 640]) expect(Math.abs(pictureHorizon(land(w, amp, [...base])) - 0.6)).toBeLessThan(0.03);
    }
  });
});

describe("matching the foreground's light", () => {
  const w = 40;
  const h = 40;
  const blue = flat(w, h, [110, 160, 230]);
  const sunset = flat(w, h, [240, 130, 70]);
  const dusk = flat(w, h, [30, 40, 70]);
  const skyMask = solidMask(w, h, 0);
  for (let i = 0; i < w * 20; i += 1) skyMask.data[i] = 1;

  it("changes nothing for the same sky, or at strength 0", () => {
    const same = matchLighting(blue, skyMask, blue, 100);
    expect(same.density).toBe(0);
    expect(same.exposure).toBe(0);
    expect(matchLighting(blue, skyMask, sunset, 0)).toEqual(NO_MATCH);
  });

  it("warms the foreground under a sunset", () => {
    const m = matchLighting(blue, skyMask, sunset, 60);
    expect(m.density).toBeGreaterThan(3);
    const [r, , b] = [1, 3, 5].map((k) => parseInt(m.color.slice(k, k + 2), 16));
    expect(r).toBeGreaterThan(b);
    expect(m.color).toMatch(/^#[0-9a-f]{6}$/);
  });

  it("darkens it under a darker sky, more at a higher strength", () => {
    const some = matchLighting(blue, skyMask, dusk, 40);
    const more = matchLighting(blue, skyMask, dusk, 100);
    expect(some.exposure).toBeLessThan(0);
    expect(more.exposure).toBeLessThan(some.exposure);
    expect(more.exposure).toBeGreaterThanOrEqual(-2);
  });

  it("matches colour only when the photo has hardly any sky", () => {
    const m = matchLighting(blue, solidMask(w, h, 0), sunset, 80);
    expect(m.exposure).toBe(0);
    expect(m.density).toBeGreaterThan(0);
  });

  it("previews the sky where the mask is and the adjusted photo elsewhere", () => {
    const photo = flat(w, h, [128, 128, 128]);
    const out = composite(photo, skyMask, sunset, { color: "#ffffff", density: 0, exposure: -1 });
    expect([...out.data.slice(0, 3)]).toEqual([240, 130, 70]);
    const below = (30 * w + 5) * 4;
    expect(out.data[below]).toBeLessThan(128);
    // The Photo Filter keeps the brightness and shifts the colour.
    const warm = composite(photo, solidMask(w, h, 0), sunset, { color: "#ff8800", density: 40, exposure: 0 });
    expect(warm.data[0]).toBeGreaterThan(warm.data[2]);
    expect(Math.abs(0.299 * warm.data[0] + 0.587 * warm.data[1] + 0.114 * warm.data[2] - 128)).toBeLessThan(3);
    // Mask view: the sky in a red wash.
    const view = composite(photo, skyMask, sunset, NO_MATCH, "mask");
    expect(view.data[0]).toBeGreaterThan(view.data[1]);
  });
});

describe("fitting the sky behind the photo", () => {
  const box = { width: 100, height: 60 };

  it("lines the horizons up and covers the top and the width", () => {
    const sky = { aspect: 1.6, horizon: 0.86 };
    const line = { horizon: 0.55, lowest: 0.6 };
    const f = skyFrame(box, sky, line);
    expect(f.y + sky.horizon * f.height).toBeCloseTo(line.horizon * box.height, 6);
    expect(f.y).toBeLessThanOrEqual(1e-9);
    expect(f.x).toBeLessThanOrEqual(1e-9);
    expect(f.x + f.width).toBeGreaterThanOrEqual(box.width - 1e-9);
    expect(f.width / f.height).toBeCloseTo(1.6, 6);
    // Down past the lowest sky in the photo.
    expect(f.y + f.height).toBeGreaterThanOrEqual(line.lowest * box.height);
  });

  it("moves the horizon, scales and slides as asked", () => {
    const sky = { aspect: 1.6, horizon: 0.86 };
    const line = { horizon: 0.5, lowest: 0.5 };
    const raised = skyFrame(box, sky, line, { ...DEFAULT_FIT, offsetY: -10 });
    expect(raised.y + 0.86 * raised.height).toBeCloseTo(0.4 * box.height, 6);
    const big = skyFrame(box, sky, line, { ...DEFAULT_FIT, scale: 200 });
    expect(big.width).toBeCloseTo(skyFrame(box, sky, line).width * 2, 6);
    const left = skyFrame(box, sky, line, { ...DEFAULT_FIT, scale: 200, offsetX: -100 });
    const right = skyFrame(box, sky, line, { ...DEFAULT_FIT, scale: 200, offsetX: 100 });
    // Slid left, its right edge comes to the box's; slid right, its left edge does.
    expect(left.x + left.width).toBeCloseTo(box.width, 6);
    expect(right.x).toBeCloseTo(0, 6);
  });

  it("is no bigger than it has to be", () => {
    // The photo from the editor: 96 × 64 mm, its horizon at 62 %, the lowest sky at 64 %.
    const photo = { width: 96, height: 64 };
    const f = skyFrame(photo, { aspect: 1.6, horizon: 0.75 }, { horizon: 0.62, lowest: 0.64 });
    const least = Math.max(photo.width / 1.6, (0.62 * photo.height) / 0.75);
    expect(f.height).toBeLessThanOrEqual(least * 1.25 + 1e-9);
  });

  it("doesn't blow up a picture whose horizon is at its very bottom", () => {
    const f = skyFrame(box, { aspect: 1.5, horizon: 1 }, { horizon: 0.5, lowest: 0.9 });
    expect(f.height).toBeLessThan(box.height * 4);
  });

  it("draws the sky into the photo's pixels, mirrored inside its frame", () => {
    const sky: Rgba = { width: 2, height: 1, data: new Uint8ClampedArray([255, 0, 0, 255, 0, 0, 255, 255]) };
    const frame = { x: 0, y: 0, width: 10, height: 10 };
    const plain = placeSkyPixels(sky, frame, false, 10, 10, 10, 10);
    const flipped = placeSkyPixels(sky, frame, true, 10, 10, 10, 10);
    expect(plain.data[0]).toBe(255);
    expect(flipped.data[0]).toBe(0);
    expect(flipped.data[2]).toBe(255);
  });

  it("turns a line over an image's uncropped frame into one over its visible box", () => {
    const frame = { x: 0, y: 0, width: 100, height: 100 };
    const box = { x: 0, y: 20, width: 100, height: 60 };
    expect(lineInBox({ horizon: 0.5, lowest: 0.8 }, frame, box)).toEqual({ horizon: 0.5, lowest: 1 });
  });
});

describe("the sky replacement as layers", () => {
  const photo: RasterElement = { id: "photo", type: "raster", name: "Photo", x: 10, y: 5, width: 80, height: 50, rotation: 0, visible: true, groupId: "g", src: "data:image/png;base64,AAAA", pxWidth: 800, pxHeight: 500 };
  const under: LabelElement = { id: "bg", type: "shape", name: "Back", x: 0, y: 0, width: 100, height: 60, rotation: 0, visible: true, fill: "#fff", border: { ...NO_BORDER } } as LabelElement;
  const over: LabelElement = { ...under, id: "top", name: "Top" } as LabelElement;
  const design: LabelDesign = { id: "d", name: "D", width: 100, height: 60, unit: "mm", background: "#fff", border: { ...NO_BORDER }, elements: [under, photo, over], groups: [{ id: "g", name: "G", visible: true, collapsed: false }] };
  const replacement: SkyReplacement = {
    photoId: "photo",
    mask: { src: "data:image/png;base64,MASK", pxWidth: 400, pxHeight: 250 },
    sky: { src: "data:image/webp;base64,SKY", name: "Sky – Sunset", frame: { x: -10, y: -20, width: 100, height: 62.5 }, flip: true },
    match: { color: "#ff8800", density: 20, exposure: -0.4 },
    names: { colour: "Foreground colour", lighting: "Foreground lighting" },
  };
  let n = 0;
  const ids = () => `id${(n += 1)}`;

  it("puts the sky behind the photo, the mask on it and the adjustments clipped above it", () => {
    const placed = placeSkyReplacement(design, replacement, ids);
    expect(placed).not.toBeNull();
    const els = placed!.design.elements;
    expect(els.map((e) => e.name)).toEqual(["Back", "Sky – Sunset", "Photo", "Foreground colour", "Foreground lighting", "Top"]);
    const [, sky, masked, colour, lighting] = els;
    expect(masked.mask).toEqual({ src: "data:image/png;base64,MASK", pxWidth: 400, pxHeight: 250, enabled: true });
    // The photo's pixels are left alone.
    expect((masked as RasterElement).src).toBe(photo.src);
    expect(colour).toMatchObject({ type: "adjustment", clip: true, adjustment: { kind: "photoFilter", color: "#ff8800", density: 20, preserveLuminosity: true } });
    expect(lighting).toMatchObject({ type: "adjustment", clip: true, adjustment: { kind: "exposure", exposure: -0.4, offset: 0, gamma: 1 } });
    // All in the photo's group.
    expect(els.slice(1, 5).every((e) => e.groupId === "g")).toBe(true);
    expect(sky).toMatchObject({ type: "image", flipX: true, src: "data:image/webp;base64,SKY" });
  });

  it("crops the sky to the photo's box, its frame where it was fitted", () => {
    const sky = placeSkyReplacement(design, replacement, ids)!.design.elements[1];
    if (sky.type !== "image") throw new Error("not an image");
    // Visible: the part of the frame inside the photo's box.
    expect(sky.x).toBeCloseTo(10, 4);
    expect(sky.y).toBeCloseTo(5, 4);
    expect(sky.width).toBeCloseTo(80, 4);
    expect(sky.height).toBeCloseTo(42.5, 4);
    const frame = fullFrame(sky);
    expect(frame.x).toBeCloseTo(0, 3);
    expect(frame.y).toBeCloseTo(-15, 3);
    expect(frame.width).toBeCloseTo(100, 3);
    expect(frame.height).toBeCloseTo(62.5, 3);
  });

  it("refuses when the photo is gone or there is no room for three more layers", () => {
    expect(placeSkyReplacement(design, { ...replacement, photoId: "nope" }, ids)).toBeNull();
    const full = { ...design, elements: [...design.elements, ...Array.from({ length: MAX_ELEMENTS - 4 }, (_, i) => ({ ...under, id: `x${i}` }) as LabelElement)] };
    expect(placeSkyReplacement(full, replacement, ids)).toBeNull();
  });
});

describe("asking the AI server first", () => {
  const scene = outdoor();

  it("uses the built-in finder when no model can find the sky", async () => {
    const out = await findSky(scene.img, { can: () => false, run: async () => { throw new Error("not called"); } });
    expect(out.method).toBe("builtIn");
    expect(out.found).toBe(true);
    expect(out.aiFailed).toBeUndefined();
  });

  it("stands in when the server fails, and says so", async () => {
    const out = await findSky(scene.img, { can: () => true, run: async () => { throw new Error("boom"); } });
    expect(out.method).toBe("builtIn");
    expect(out.aiFailed).toBe(true);
    expect(out.found).toBe(true);
  });

  it("believes the server when it finds no sky", async () => {
    const out = await findSky(scene.img, { can: () => true, run: async () => ({ mask: "", found: false }) as never });
    expect(out.method).toBe("ai");
    expect(out.found).toBe(false);
  });

  it("stops when cancelled", async () => {
    const run = async () => {
      throw new DOMException("Cancelled", "AbortError");
    };
    await expect(findSky(scene.img, { can: () => true, run })).rejects.toThrow("Cancelled");
  });
});

describe("resampling", () => {
  it("resizes a picture to exactly the size asked", () => {
    const img = flat(7, 5, [10, 20, 30]);
    const out = resizeRgba(img, 20, 13);
    expect(out.width).toBe(20);
    expect(out.height).toBe(13);
    expect([...out.data.slice(0, 4)]).toEqual([10, 20, 30, 255]);
  });
});
