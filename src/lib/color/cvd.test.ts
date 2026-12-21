import { describe, expect, it } from "vitest";
import type { Vec3 } from "./spaces";
import { parseHex, srgbToLab, toHex } from "./spaces";
import {
  DEFICIENCIES,
  LMS_TO_RGB,
  RGB_TO_LMS,
  VISIONS,
  contrastRatio,
  deltaE2000,
  dichromat,
  nextVision,
  oklabToLinear,
  simFor,
  simulate,
  simulateLinear,
  simulatePixels,
  srgbToOklab,
  visionSim,
} from "./cvd";
import { cssColorHex } from "./cssColor";
import { BUILTIN_CONDITIONS } from "./press";
import { buildProof, proofPixels } from "./proof";
import { DEFAULT_COLOR_PREFS, normalizeColorPrefs } from "./prefs";

const rgb = (hex: string) => parseHex(hex) as Vec3;
const lab = (c: Vec3) => srgbToLab(c[0], c[1], c[2]);
const lms = (lin: Vec3): Vec3 => {
  const m = RGB_TO_LMS;
  return [m[0] * lin[0] + m[1] * lin[1] + m[2] * lin[2], m[3] * lin[0] + m[4] * lin[1] + m[5] * lin[2], m[6] * lin[0] + m[7] * lin[1] + m[8] * lin[2]];
};
const fromLms = (q: Vec3): Vec3 => {
  const m = LMS_TO_RGB;
  return [m[0] * q[0] + m[1] * q[1] + m[2] * q[2], m[3] * q[0] + m[4] * q[1] + m[5] * q[2], m[6] * q[0] + m[7] * q[1] + m[8] * q[2]];
};
const close3 = (p: Vec3, q: Vec3, digits = 9) => p.forEach((v, i) => expect(v).toBeCloseTo(q[i], digits));
const MISSING: Record<string, number> = { protanopia: 0, deuteranopia: 1, tritanopia: 2 };
/** CIE 1931 chromaticities of the spectrum colours each deficiency still sees truly. */
const ANCHORS: Record<string, [number, number][]> = {
  protanopia: [[0.1096, 0.0868], [0.4788, 0.5202]],
  deuteranopia: [[0.1096, 0.0868], [0.4788, 0.5202]],
  tritanopia: [[0.0687, 0.2007], [0.73, 0.27]],
};
const XYZ_D65_TO_RGB: number[] = [3.2404542, -1.5371385, -0.4985314, -0.969266, 1.8760108, 0.041556, 0.0556434, -0.2040259, 1.0572252];
const linearOfXy = ([x, y]: [number, number]): Vec3 => {
  const X = x / y;
  const Z = (1 - x - y) / y;
  const m = XYZ_D65_TO_RGB;
  return [m[0] * X + m[1] + m[2] * Z, m[3] * X + m[4] + m[5] * Z, m[6] * X + m[7] + m[8] * Z];
};

describe("simulating colour vision deficiencies (Brettel, Viénot & Mollon 1997)", () => {
  it("leaves white, black and every grey as they are", () => {
    for (const d of DEFICIENCIES) {
      const sim = visionSim(d);
      close3(simulateLinear(sim, [1, 1, 1]), [1, 1, 1]);
      close3(simulateLinear(sim, [0, 0, 0]), [0, 0, 0]);
      for (const v of [0.05, 0.3, 0.7]) close3(simulateLinear(sim, [v, v, v]), [v, v, v]);
    }
  });

  it("shows the two spectral colours each deficiency still sees truly as everyone sees them", () => {
    for (const d of DEFICIENCIES) {
      const sim = visionSim(d);
      for (const xy of ANCHORS[d]) {
        // Unclipped: spectral colours lie outside sRGB.
        const anchor = linearOfXy(xy);
        close3(simulateLinear(sim, anchor), anchor, 5);
      }
    }
  });

  it("collapses a confusion line — colours that differ only in the missing cone's signal — to one colour", () => {
    for (const d of DEFICIENCIES) {
      const sim = visionSim(d);
      for (const base of [rgb("#3a7d44"), rgb("#c0392b"), rgb("#2e86c1")]) {
        const lin = base.map((v) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4)) as Vec3;
        const q = lms(lin);
        const shifted: Vec3 = [...q];
        shifted[MISSING[d]] *= 1.15;
        close3(simulateLinear(sim, fromLms(shifted)), simulateLinear(sim, lin), 9);
      }
    }
  });

  it("changes nothing the second time (what a dichromat sees, they see as it is)", () => {
    for (const d of DEFICIENCIES) {
      const sim = visionSim(d);
      for (const c of [[0.8, 0.1, 0.1], [0.1, 0.6, 0.2], [0.2, 0.3, 0.9], [0.9, 0.8, 0.1]] as Vec3[]) {
        const once = simulateLinear(sim, c);
        close3(simulateLinear(sim, once), once, 9);
      }
    }
  });

  it("joins its two half-planes where they meet: one colour, whichever side's map is used", () => {
    for (const d of DEFICIENCIES) {
      const m = dichromat(d);
      // A point on the plane between the sides: white plus some of the missing cone's axis.
      const q = lms([0.4, 0.4, 0.4]);
      q[MISSING[d]] *= 1.3;
      const p = fromLms(q);
      const apply = (mat: number[]): Vec3 => [mat[0] * p[0] + mat[1] * p[1] + mat[2] * p[2], mat[3] * p[0] + mat[4] * p[1] + mat[5] * p[2], mat[6] * p[0] + mat[7] * p[1] + mat[8] * p[2]];
      expect(Math.abs(m.side[0] * p[0] + m.side[1] * p[1] + m.side[2] * p[2])).toBeLessThan(1e-9);
      close3(apply(m.first), apply(m.second), 9);
    }
  });

  it("gives the published Brettel 1997 sRGB matrices (libDaltonLens)", () => {
    // From libDaltonLens (public domain), the reference implementation of this model for sRGB.
    const want: Record<string, [number[], number[], number]> = {
      protanopia: [[0.14115, 1.16782, -0.30897, 0.10495, 0.8573, 0.03776, 0.00431, -0.00586, 1.00155], [0.1451, 1.20165, -0.34675, 0.10447, 0.85316, 0.04237, 0.00429, -0.00603, 1.00174], 1e-3],
      deuteranopia: [[0.36198, 0.86755, -0.22953, 0.26099, 0.64512, 0.09389, -0.01975, 0.02686, 0.99289], [0.37009, 0.8854, -0.25549, 0.25767, 0.63782, 0.10451, -0.0195, 0.02741, 0.99209], 1e-3],
      // Its tritan anchors are read a little differently; within 0.015.
      tritanopia: [[0.93678, 0.18979, -0.12657, 0.06154, 0.81526, 0.1232, -0.37562, 1.12767, 0.24796], [1.01277, 0.13548, -0.14826, -0.01243, 0.86812, 0.14431, 0.07589, 0.805, 0.11911], 0.015],
    };
    for (const d of DEFICIENCIES) {
      const m = dichromat(d);
      const [first, second, tol] = want[d];
      first.forEach((v, i) => expect(Math.abs(m.first[i] - v)).toBeLessThan(tol));
      second.forEach((v, i) => expect(Math.abs(m.second[i] - v)).toBeLessThan(tol));
    }
  });

  it("brings together the colours each deficiency is known to confuse — and keeps apart those it isn't", () => {
    const seen = (d: (typeof DEFICIENCIES)[number], a: string, b: string) => deltaE2000(lab(simulate(visionSim(d), rgb(a))), lab(simulate(visionSim(d), rgb(b))));
    const normal = (a: string, b: string) => deltaE2000(lab(rgb(a)), lab(rgb(b)));
    // Protanopes see reds darker: a bright red looks like a dark olive green to them — but not to deuteranopes.
    expect(normal("#e74c3c", "#556b2f")).toBeGreaterThan(40);
    expect(seen("protanopia", "#e74c3c", "#556b2f")).toBeLessThan(5);
    expect(seen("deuteranopia", "#e74c3c", "#556b2f")).toBeGreaterThan(15);
    // Deuteranopes confuse a red with a green of its own lightness — which protanopes tell apart.
    expect(normal("#c0392b", "#5a7d2a")).toBeGreaterThan(40);
    expect(seen("deuteranopia", "#c0392b", "#5a7d2a")).toBeLessThan(5);
    expect(seen("protanopia", "#c0392b", "#5a7d2a")).toBeGreaterThan(12);
    // Blue and yellow stay apart for both.
    for (const d of ["protanopia", "deuteranopia"] as const) expect(seen(d, "#1f4fbf", "#f2c94c")).toBeGreaterThan(40);
    // Blue–yellow: a blue-green and a blue of like lightness.
    expect(seen("tritanopia", "#3b8bb0", "#4f7bd8")).toBeLessThan(seen("deuteranopia", "#3b8bb0", "#4f7bd8"));
    expect(seen("tritanopia", "#c8553d", "#6f9a3a")).toBeGreaterThan(20);
  });

  it("mixes in normal vision below full severity, smoothly", () => {
    const red = rgb("#d62728");
    expect(simulate(visionSim("deuteranopia", 0), red).map((v) => Math.round(v * 255))).toEqual(red.map((v) => Math.round(v * 255)));
    const far = (s: number) => deltaE2000(lab(red), lab(simulate(visionSim("deuteranopia", s), red)));
    expect(far(0.3)).toBeGreaterThan(0);
    expect(far(0.6)).toBeGreaterThan(far(0.3));
    expect(far(1)).toBeGreaterThan(far(0.6));
    // Kept, to the percent.
    expect(simFor("deuteranopia", 0.6)).toBe(simFor("deuteranopia", 0.601));
    expect(simFor("normal")).toBeNull();
  });

  it("steps through the visions in turn", () => {
    expect(VISIONS.map(nextVision)).toEqual(["protanopia", "deuteranopia", "tritanopia", "normal"]);
  });
});

describe("simulating pictures", () => {
  it("gives each pixel what the single-colour simulation gives, keeping transparency", () => {
    const colours = ["#d62728", "#2ca02c", "#1f77b4", "#ffbf00", "#7f7f7f", "#ffffff"];
    const data = new Uint8ClampedArray(colours.length * 4);
    colours.forEach((hex, i) => data.set([...rgb(hex).map((v) => v * 255), i === 3 ? 0 : 200], i * 4));
    const sim = visionSim("protanopia");
    simulatePixels(data, sim);
    colours.forEach((hex, i) => {
      if (i === 3) {
        // A transparent pixel is left alone.
        expect([...data.slice(i * 4, i * 4 + 4)]).toEqual([255, 191, 0, 0]);
        return;
      }
      const want = simulate(sim, rgb(hex)).map((v) => v * 255);
      for (let c = 0; c < 3; c += 1) expect(Math.abs(data[i * 4 + c] - want[c])).toBeLessThanOrEqual(1);
      expect(data[i * 4 + 3]).toBe(200);
    });
  });

  it("shows the print as the viewer sees it when proofing, and keeps the gamut warning its own colour", async () => {
    const [coated] = BUILTIN_CONDITIONS;
    const table = await buildProof(coated, { intent: "relative", blackPoint: true, paper: false });
    const vision = visionSim("deuteranopia");
    const hexes = ["#cc3344", "#00ff00"];
    const make = () => {
      const d = new Uint8ClampedArray(8);
      hexes.forEach((h, i) => d.set([...rgb(h).map((v) => v * 255), 255], i * 4));
      return d;
    };
    const printed = make();
    proofPixels(printed, table, { proof: true, gamut: false, warning: [0, 0, 0] });
    const both = make();
    proofPixels(both, table, { proof: true, gamut: false, warning: [0, 0, 0], vision });
    // Print first, then the viewer: what the viewer sees of the print.
    const wanted = simulate(vision, [printed[0] / 255, printed[1] / 255, printed[2] / 255]).map((v) => v * 255);
    for (let c = 0; c < 3; c += 1) expect(Math.abs(both[c] - wanted[c])).toBeLessThanOrEqual(1.5);
    // Pure green won't print on coated stock: with the warning on it is painted the warning colour, unsimulated.
    const warned = make();
    proofPixels(warned, table, { proof: true, gamut: true, warning: [255, 0, 255], vision });
    expect([...warned.slice(4, 7)]).toEqual([255, 0, 255]);
    // Without a print to show, only the vision is applied: no table needed.
    const alone = make();
    proofPixels(alone, null, { proof: false, gamut: false, warning: [0, 0, 0], vision });
    const want = simulate(vision, rgb("#cc3344")).map((v) => v * 255);
    for (let c = 0; c < 3; c += 1) expect(Math.abs(alone[c] - want[c])).toBeLessThanOrEqual(1);
  });
});

describe("telling colours apart", () => {
  it("measures CIEDE2000 as Sharma, Wu & Dalal's test data says", () => {
    const pairs: [Vec3, Vec3, number][] = [
      [[50, 2.6772, -79.7751], [50, 0, -82.7485], 2.0425],
      [[50, 3.1571, -77.2803], [50, 0, -82.7485], 2.8615],
      [[50, 2.8361, -74.02], [50, 0, -82.7485], 3.4412],
      [[50, -1.3802, -84.2814], [50, 0, -82.7485], 1.0],
      [[50, 0, 0], [50, -1, 2], 2.3669],
      [[50, 2.5, 0], [73, 25, -18], 27.1492],
      [[50, 2.5, 0], [61, -5, 29], 22.8977],
      [[50, 2.5, 0], [56, -27, -3], 31.903],
      [[50, 2.5, 0], [58, 24, 15], 19.4535],
      [[50, 2.5, 0], [50, 3.1736, 0.5854], 1.0],
      [[60.2574, -34.0099, 36.2677], [60.4626, -34.1751, 39.4387], 1.2644],
      [[90.8027, -2.0831, 1.441], [91.1528, -1.6435, 0.0447], 1.4441],
    ];
    for (const [p, q, want] of pairs) {
      expect(deltaE2000(p, q)).toBeCloseTo(want, 4);
      expect(deltaE2000(q, p)).toBeCloseTo(want, 4);
    }
    expect(deltaE2000([40, 10, 10], [40, 10, 10])).toBe(0);
  });

  it("gives WCAG contrast ratios", () => {
    expect(contrastRatio([0, 0, 0], [1, 1, 1])).toBeCloseTo(21, 6);
    expect(contrastRatio([1, 1, 1], [1, 1, 1])).toBe(1);
    expect(contrastRatio(rgb("#777777"), [1, 1, 1])).toBeCloseTo(4.48, 2);
  });

  it("round-trips through Oklab", () => {
    for (const hex of ["#000000", "#ffffff", "#d62728", "#1f77b4", "#2ca02c"]) {
      const lin = oklabToLinear(srgbToOklab(rgb(hex)));
      const enc = lin.map((v) => (v <= 0.0031308 ? v * 12.92 : 1.055 * Math.max(0, v) ** (1 / 2.4) - 0.055)) as Vec3;
      expect(toHex(enc)).toBe(hex);
    }
  });
});

describe("reading CSS colours", () => {
  it("reads names, hex, rgb() and hsl() as #rrggbb", () => {
    expect(cssColorHex("green")).toBe("#008000");
    expect(cssColorHex(" Rebecca Purple ")).toBe("#663399");
    expect(cssColorHex("#2A5")).toBe("#22aa55");
    expect(cssColorHex("#22aa55cc")).toBe("#22aa55");
    expect(cssColorHex("22aa55")).toBe("#22aa55");
    expect(cssColorHex("rgb(255, 0, 128)")).toBe("#ff0080");
    expect(cssColorHex("rgb(100% 0% 50% / 0.5)")).toBe("#ff0080");
    expect(cssColorHex("hsl(120, 100%, 25%)")).toBe("#008000");
    expect(cssColorHex("hsl(0deg 100% 50%)")).toBe("#ff0000");
  });

  it("reads nothing else", () => {
    for (const v of ["transparent", "", "notacolour", "#12", "rgb(1,2)", "linear-gradient(red, blue)", "123", null, undefined]) expect(cssColorHex(v)).toBeNull();
  });
});

describe("colour vision preferences", () => {
  it("start in normal vision at full severity, and keep only what is valid", () => {
    expect(DEFAULT_COLOR_PREFS).toMatchObject({ vision: "normal", visionSeverity: 100 });
    expect(normalizeColorPrefs({ vision: "deuteranopia", visionSeverity: 60 })).toMatchObject({ vision: "deuteranopia", visionSeverity: 60 });
    expect(normalizeColorPrefs({ vision: "achromatopsia", visionSeverity: 3 })).toMatchObject({ vision: "normal", visionSeverity: 10 });
    expect(normalizeColorPrefs({ visionSeverity: 250 }).visionSeverity).toBe(100);
    expect(normalizeColorPrefs({ visionSeverity: "x" }).visionSeverity).toBe(100);
  });
});
