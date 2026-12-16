import { describe, expect, it } from "vitest";
import {
  applyTone,
  DEFAULT_TONING,
  dodgeBurnRgb,
  luma,
  normalizeToning,
  rangeWeight,
  spongeRgb,
  toneRgba,
} from "./tone";
import type { ToneOp } from "./tone";

const close = (a: number, b: number, eps = 1e-9) => expect(Math.abs(a - b)).toBeLessThan(eps);
const chroma = ([r, g, b]: number[]) => Math.max(r, g, b) - Math.min(r, g, b);

describe("tonal ranges", () => {
  it("each range peaks at its own tone and fades out at the far end", () => {
    expect(rangeWeight("shadows", 0)).toBe(1);
    expect(rangeWeight("shadows", 1)).toBe(0);
    expect(rangeWeight("midtones", 0.5)).toBe(1);
    expect(rangeWeight("midtones", 0)).toBe(0);
    expect(rangeWeight("midtones", 1)).toBe(0);
    expect(rangeWeight("highlights", 1)).toBe(1);
    expect(rangeWeight("highlights", 0)).toBe(0);
    // Dark tones belong to the shadows more than the highlights, and the other way round.
    expect(rangeWeight("shadows", 0.2)).toBeGreaterThan(rangeWeight("highlights", 0.2));
    expect(rangeWeight("highlights", 0.8)).toBeGreaterThan(rangeWeight("shadows", 0.8));
  });
});

describe("dodge and burn", () => {
  it("Exposure is how far one stroke goes at the peak of the range", () => {
    const [d] = dodgeBurnRgb(true, "midtones", 0.3, false, 0.5, 0.5, 0.5);
    close(d, 0.5 + 0.3 * 0.5);
    const [b] = dodgeBurnRgb(false, "midtones", 0.3, false, 0.5, 0.5, 0.5);
    close(b, 0.5 - 0.3 * 0.5);
  });

  it("builds up stroke by stroke rather than going to white or black at once", () => {
    let v: [number, number, number] = [0.5, 0.5, 0.5];
    const steps: number[] = [];
    for (let i = 0; i < 4; i += 1) {
      v = dodgeBurnRgb(true, "midtones", 0.3, true, ...v);
      steps.push(v[0]);
    }
    for (let i = 1; i < steps.length; i += 1) expect(steps[i]).toBeGreaterThan(steps[i - 1]);
    expect(steps[0]).toBeLessThan(0.7);
    expect(steps[3]).toBeLessThan(1);
  });

  it("the range decides which tones move most", () => {
    const lift = (range: "shadows" | "highlights", tone: number) => dodgeBurnRgb(true, range, 0.5, true, tone, tone, tone)[0] - tone;
    expect(lift("shadows", 0.15)).toBeGreaterThan(lift("highlights", 0.15) * 5);
    const sink = (range: "shadows" | "highlights", tone: number) => tone - dodgeBurnRgb(false, range, 0.5, true, tone, tone, tone)[0];
    expect(sink("highlights", 0.85)).toBeGreaterThan(sink("shadows", 0.85) * 5);
  });

  it("Protect Tones keeps hue and saturation while the brightness changes", () => {
    const orange = [0.6, 0.35, 0.1] as const;
    const out = dodgeBurnRgb(false, "midtones", 0.4, true, ...orange);
    // Burning scales the colour: the channels keep their ratios.
    close(out[0] / out[1], orange[0] / orange[1], 1e-9);
    close(out[1] / out[2], orange[1] / orange[2], 1e-9);
    expect(luma(...out)).toBeLessThan(luma(...orange));
  });

  it("dodging a bright colour with Protect Tones stays in gamut and reaches the new brightness", () => {
    const yellow = [0.95, 0.85, 0.2] as const;
    const y0 = luma(...yellow);
    const out = dodgeBurnRgb(true, "highlights", 1, true, ...yellow);
    for (const c of out) {
      expect(c).toBeGreaterThanOrEqual(0);
      expect(c).toBeLessThanOrEqual(1);
    }
    close(luma(...out), y0 + rangeWeight("highlights", y0) * (1 - y0), 1e-6);
    // Still the same hue: red above green above blue.
    expect(out[0]).toBeGreaterThan(out[1]);
    expect(out[1]).toBeGreaterThan(out[2]);
  });

  it("without Protect Tones each channel is toned on its own, shifting the colour", () => {
    const orange = [0.6, 0.35, 0.1] as const;
    const out = dodgeBurnRgb(true, "shadows", 0.5, false, ...orange);
    // The blue channel, darkest, is lifted most: the ratios change.
    expect(out[2] - orange[2]).toBeGreaterThan(out[0] - orange[0]);
    expect(out[0] / out[2]).toBeLessThan(orange[0] / orange[2]);
  });

  it("leaves black alone when dodging highlights and white alone when burning shadows", () => {
    expect(dodgeBurnRgb(true, "highlights", 1, true, 0, 0, 0)).toEqual([0, 0, 0]);
    expect(dodgeBurnRgb(false, "shadows", 1, true, 1, 1, 1)).toEqual([1, 1, 1]);
  });
});

describe("sponge", () => {
  const muted = [0.55, 0.45, 0.4] as const;
  const vivid = [0.9, 0.2, 0.1] as const;

  it("desaturates towards the grey of the same brightness", () => {
    const out = spongeRgb("desaturate", 0.3, false, ...muted);
    close(luma(...out), luma(...muted), 1e-9);
    close(chroma(out), chroma([...muted]) * 0.7, 1e-9);
    const grey = spongeRgb("desaturate", 1, false, ...muted);
    close(grey[0], grey[1]);
    close(grey[1], grey[2]);
  });

  it("saturates keeping brightness, and stops at the edge of the gamut", () => {
    const out = spongeRgb("saturate", 0.3, false, ...muted);
    close(luma(...out), luma(...muted), 1e-9);
    expect(chroma(out)).toBeGreaterThan(chroma([...muted]));
    const pushed = spongeRgb("saturate", 1, false, ...vivid);
    for (const c of pushed) {
      expect(c).toBeGreaterThanOrEqual(0);
      expect(c).toBeLessThanOrEqual(1);
    }
    close(luma(...pushed), luma(...vivid), 1e-6);
  });

  it("Vibrance goes easy on colours already near where the stroke pushes them", () => {
    const gain = (c: readonly [number, number, number], vibrance: boolean) => chroma(spongeRgb("saturate", 0.3, vibrance, ...c)) / chroma([...c]);
    // Saturating: the vivid colour moves less than the muted one.
    expect(gain(vivid, true)).toBeLessThan(gain(muted, true));
    expect(gain(muted, true)).toBeLessThan(gain(muted, false));
    // Desaturating: the muted colour moves less.
    const loss = (c: readonly [number, number, number]) => 1 - chroma(spongeRgb("desaturate", 0.3, true, ...c)) / chroma([...c]);
    expect(loss(muted)).toBeLessThan(loss(vivid));
  });

  it("leaves greys as they are, so a mask is never changed", () => {
    expect(spongeRgb("saturate", 1, false, 0.4, 0.4, 0.4)).toEqual([0.4, 0.4, 0.4]);
    expect(spongeRgb("desaturate", 1, false, 0.4, 0.4, 0.4)).toEqual([0.4, 0.4, 0.4]);
  });
});

describe("a stroke over pixels", () => {
  const px = (...rgba: number[]) => new Uint8ClampedArray(rgba);
  const dodge: ToneOp = { kind: "dodge", settings: { range: "midtones", exposure: 50, protectTones: true } };

  it("toneRgba is the full-strength stroke: opaque, so the target's alpha can be kept", () => {
    const full = toneRgba(px(128, 128, 128, 40), dodge);
    expect(full[3]).toBe(255);
    expect(full[0]).toBeGreaterThan(128);
    expect(full[0]).toBeLessThan(255);
  });

  it("matches the per-colour maths, with or without Protect Tones", () => {
    const base = px(200, 120, 40, 255);
    for (const protectTones of [true, false]) {
      const op: ToneOp = { kind: "burn", settings: { range: "shadows", exposure: 40, protectTones } };
      const expected = dodgeBurnRgb(false, "shadows", 0.4, protectTones, 200 / 255, 120 / 255, 40 / 255).map((c) => Math.round(c * 255));
      expect(Array.from(toneRgba(base, op).slice(0, 3))).toEqual(expected);
    }
    const sponge: ToneOp = { kind: "sponge", settings: { mode: "saturate", strength: 60, vibrance: false } };
    const expected = spongeRgb("saturate", 0.6, false, 200 / 255, 120 / 255, 40 / 255).map((c) => Math.round(c * 255));
    expect(Array.from(toneRgba(base, sponge).slice(0, 3))).toEqual(expected);
  });

  it("each pixel moves its coverage's share of the way, and keeps its alpha", () => {
    const base = px(100, 100, 100, 255, 100, 100, 100, 255, 100, 100, 100, 60);
    const full = px(200, 200, 200, 255, 200, 200, 200, 255, 200, 200, 200, 255);
    const out = applyTone(base, full, new Uint8ClampedArray([0, 255, 128]));
    expect(Array.from(out.slice(0, 4))).toEqual([100, 100, 100, 255]);
    expect(Array.from(out.slice(4, 8))).toEqual([200, 200, 200, 255]);
    expect(out[8]).toBe(150);
    expect(out[11]).toBe(60);
  });
});

describe("stored settings", () => {
  it("fill in what is missing and keep values in range", () => {
    expect(normalizeToning(null)).toEqual(DEFAULT_TONING);
    expect(
      normalizeToning({
        dodge: { range: "highlights", exposure: 250, protectTones: false },
        burn: { range: "nope", exposure: 0.2 },
        sponge: { mode: "saturate", strength: 42.4, vibrance: "yes" },
      })
    ).toEqual({
      dodge: { range: "highlights", exposure: 100, protectTones: false },
      burn: { range: "midtones", exposure: 1, protectTones: true },
      sponge: { mode: "saturate", strength: 42, vibrance: true },
    });
  });
});
