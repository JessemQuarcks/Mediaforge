import { describe, expect, it } from "vitest";
import type { LabelDesign } from "../../types";
import { designColors, replaceColors } from "./designColors";
import { IccError, iccCondition, readIccHeader } from "./icc";
import { DEFAULT_COLOR_PREFS, normalizeColorPrefs } from "./prefs";
import { BUILTIN_CONDITIONS } from "./press";
import type { ProofSettings } from "./proof";
import { buildProof, checkColor, proofColor, proofPixels, separatePixels, settingsFor } from "./proof";
import type { Vec3 } from "./spaces";
import { WHITE, deltaE, labToXyz, parseHex, srgbToLab, srgbToXyz, toHex, xyzToLab, xyzToOklab, xyzToSrgb } from "./spaces";
import { WORKING_SPACE_NAME, srgbProfile } from "./srgbProfile";
import { profileOf } from "./testProfile";

const [coated, uncoated] = BUILTIN_CONDITIONS;
const STANDARD: ProofSettings = { intent: "relative", blackPoint: true, paper: false };
const rgb = (hex: string) => parseHex(hex) as Vec3;

describe("the working space", () => {
  it("puts white at L* 100 and black at 0, with greys neutral", () => {
    expect(srgbToLab(1, 1, 1)[0]).toBeCloseTo(100, 6);
    expect(srgbToLab(0, 0, 0)[0]).toBeCloseTo(0, 6);
    for (const v of [0.1, 0.5, 0.9]) {
      const [, a, b] = srgbToLab(v, v, v);
      expect(Math.hypot(a, b)).toBeLessThan(1e-6);
    }
  });

  it("gives the published L*a*b* of the sRGB primaries (D50)", () => {
    const near = (got: Vec3, want: Vec3) => expect(deltaE(got, want)).toBeLessThan(0.15);
    near(srgbToLab(1, 0, 0), [54.29, 80.81, 69.89]);
    near(srgbToLab(0, 1, 0), [87.82, -79.29, 80.99]);
    near(srgbToLab(0, 0, 1), [29.57, 68.3, -112.03]);
  });

  it("round-trips through XYZ and L*a*b*", () => {
    for (const hex of ["#000000", "#ffffff", "#336699", "#fe01a0", "#0a0b0c"]) {
      const [x, y, z] = srgbToXyz(...rgb(hex));
      const lab = xyzToLab(x, y, z);
      expect(toHex(xyzToSrgb(...labToXyz(...lab)))).toBe(hex);
    }
  });

  it("reads plain hex colours and nothing else", () => {
    expect(parseHex("#F80")).toEqual([1, 136 / 255, 0]);
    expect(parseHex("transparent")).toBeNull();
    expect(parseHex("#12345")).toBeNull();
    expect(parseHex("rgb(1,2,3)")).toBeNull();
  });
});

describe("the built-in print conditions", () => {
  it("print the standard's colours for paper and the solid inks", () => {
    // ISO 12647-2 gives these on the paper (L* 95, a* 0, b* −2); the model works relative to it.
    const absolute = (lab: Vec3): Vec3 => {
      const xyz = labToXyz(...lab);
      return xyzToLab((xyz[0] * coated.mediaWhite[0]) / WHITE[0], (xyz[1] * coated.mediaWhite[1]) / WHITE[1], (xyz[2] * coated.mediaWhite[2]) / WHITE[2]);
    };
    const solids: [number[], Vec3][] = [
      [[0, 0, 0, 0], [95, 0, -2]],
      [[1, 0, 0, 0], [55, -37, -50]],
      [[0, 1, 0, 0], [48, 74, -3]],
      [[0, 0, 1, 0], [89, -5, 93]],
      [[0, 0, 0, 1], [16, 0, 0]],
      [[0, 1, 1, 0], [47, 68, 48]],
      [[1, 0, 1, 0], [50, -65, 27]],
      [[1, 1, 0, 0], [24, 22, -46]],
    ];
    for (const [inks, lab] of solids) expect(deltaE(absolute(coated.toLab(inks)), lab)).toBeLessThan(0.01);
  });

  it("separate a printable colour so that it prints as asked", () => {
    for (const condition of BUILTIN_CONDITIONS) {
      for (const inks of [[0.2, 0.5, 0.1, 0], [0.6, 0.1, 0.7, 0.2], [0.3, 0.3, 0.3, 0.5], [0, 0.9, 0.8, 0.05]]) {
        const lab = condition.toLab(inks);
        const found = condition.toDevice(lab, "relative");
        expect(deltaE(condition.toLab(found), lab)).toBeLessThan(0.05);
        for (const v of found) expect(v).toBeGreaterThanOrEqual(0), expect(v).toBeLessThanOrEqual(1);
      }
    }
  });

  it("keep total ink under the limit, with black carrying the shadows", () => {
    const black = coated.toDevice([0, 0, 0], "relative");
    expect(black.reduce((a, b) => a + b, 0)).toBeLessThanOrEqual(3.3 + 1e-6);
    expect(black[3]).toBeGreaterThan(0.9);
    // A light tint needs no black at all.
    expect(coated.toDevice(coated.toLab([0.1, 0.05, 0.2, 0]), "relative")[3]).toBe(0);
    expect(uncoated.toDevice([0, 0, 0], "relative").reduce((a, b) => a + b, 0)).toBeLessThanOrEqual(3.0 + 1e-6);
  });

  it("bring an unprintable colour in without turning its hue", () => {
    // Hue as Oklab has it, where a blue losing chroma stays blue (in L*a*b* it would drift purple).
    const hue = (lab: Vec3) => {
      const ok = xyzToOklab(...labToXyz(...lab));
      return (Math.atan2(ok[2], ok[1]) * 180) / Math.PI;
    };
    for (const [r, g, b] of [[0, 0, 1], [1, 0, 0], [0, 1, 0], [1, 0, 1]]) {
      const asked = srgbToLab(r, g, b);
      const printed = coated.toLab(coated.toDevice(asked, "relative"));
      expect(Math.abs(hue(printed) - hue(asked))).toBeLessThan(16);
      expect(Math.hypot(printed[1], printed[2])).toBeLessThan(Math.hypot(asked[1], asked[2]));
    }
    // Blue comes out blue: more blue than red in it, as a press profile renders it.
    const blue = rgb(checkColor(coated, "#0000ff")!.nearest);
    expect(blue[2]).toBeGreaterThan(blue[0] * 2);
  });
});

describe("proofing a colour", () => {
  it("leaves what prints as it is, and says so", () => {
    for (const hex of ["#ffffff", "#000000", "#808080", "#b0503c", "#4a6741", "#d9c7a0"]) {
      const proofed = proofColor(coated, STANDARD, rgb(hex));
      expect(proofed.miss).toBeLessThan(coated.tolerance);
      expect(toHex(proofed.rgb)).toBe(hex);
      expect(checkColor(coated, hex)).toMatchObject({ inGamut: true, nearest: hex });
    }
  });

  it("flags the colours a press can't reach and offers one it can", () => {
    for (const hex of ["#ff0000", "#00ff00", "#0000ff", "#00ffff", "#ff00ff", "#ff6600"]) {
      const check = checkColor(coated, hex);
      expect(check?.inGamut).toBe(false);
      expect(check?.miss).toBeGreaterThan(5);
      // The colour offered is one that prints: pulling back once is enough.
      expect(checkColor(coated, check!.nearest)?.inGamut).toBe(true);
    }
    // Ink percentages come with it.
    const [c, m, y, k] = checkColor(coated, "#ff0000")!.device;
    expect([c, k]).toEqual([0, 0]);
    expect(m).toBeGreaterThanOrEqual(90);
    expect(y).toBeGreaterThanOrEqual(90);
    expect(checkColor(coated, "transparent")).toBeNull();
  });

  it("prints fewer colours on uncoated paper", () => {
    // A strong red that coated paper holds and uncoated does not.
    const hex = toHex(proofColor(coated, STANDARD, rgb("#ff0000")).rgb);
    expect(checkColor(coated, hex)?.inGamut).toBe(true);
    expect(checkColor(uncoated, hex)?.inGamut).toBe(false);
  });

  it("without black point compensation, loses the shadows the print can't hold", () => {
    const plain: ProofSettings = { ...STANDARD, blackPoint: false };
    // Darker than the print's black: out of reach, and it shows as the print's black (the screen's).
    expect(proofColor(coated, plain, rgb("#0a0a0a")).miss).toBeGreaterThan(coated.tolerance);
    for (const v of proofColor(coated, plain, rgb("#0a0a0a")).rgb) expect(v * 255).toBeLessThan(4);
    for (const v of proofColor(coated, plain, rgb("#000000")).rgb) expect(v * 255).toBeLessThan(4);
    // With it, shadow steps stay apart.
    expect(toHex(proofColor(coated, STANDARD, rgb("#0a0a0a")).rgb)).toBe("#0a0a0a");
  });

  it("shows the paper's own white and the ink's own black when asked", () => {
    const paper: ProofSettings = { ...STANDARD, paper: true };
    const white = srgbToLab(...proofColor(coated, paper, [1, 1, 1]).rgb);
    expect(deltaE(white, [95, 0, -2])).toBeLessThan(0.5);
    const black = srgbToLab(...proofColor(coated, paper, [0, 0, 0]).rgb);
    expect(black[0]).toBeGreaterThan(5);
    expect(black[0]).toBeLessThan(20);
  });

  it("falls back to an intent the condition has", () => {
    expect(settingsFor(coated, { intent: "perceptual", blackPoint: true, paper: true })).toEqual({ intent: "relative", blackPoint: true, paper: true });
  });
});

describe("proofing pictures", () => {
  it("matches the exact answer between grid points, marks what won't print and leaves transparency alone", async () => {
    const table = await buildProof(coated, STANDARD);
    expect(table).not.toBeNull();
    const colours = ["#ffffff", "#000000", "#7f7f7f", "#b0503c", "#ff0000", "#1234ee", "#33cc99", "#f7e011"];
    const data = new Uint8ClampedArray(colours.length * 4 + 4);
    colours.forEach((hex, i) => data.set([...rgb(hex).map((v) => Math.round(v * 255)), 255], i * 4));
    data.set([255, 0, 0, 0], colours.length * 4); // fully transparent red
    const proofed = new Uint8ClampedArray(data);
    const flagged = proofPixels(proofed, table!, { proof: true, gamut: false, warning: [1, 2, 3] });
    colours.forEach((hex, i) => {
      const exact = proofColor(coated, STANDARD, rgb(hex)).rgb.map((v) => v * 255);
      for (let ch = 0; ch < 3; ch += 1) expect(Math.abs(proofed[i * 4 + ch] - exact[ch])).toBeLessThanOrEqual(6);
      expect(proofed[i * 4 + 3]).toBe(255);
    });
    // Neutrals stay exactly neutral; white stays white.
    expect([...proofed.slice(0, 3)]).toEqual([255, 255, 255]);
    expect(proofed[8]).toBe(proofed[9]);
    expect(proofed[9]).toBe(proofed[10]);
    expect([...proofed.slice(colours.length * 4)]).toEqual([255, 0, 0, 0]);
    expect(flagged).toBe(colours.filter((hex) => !checkColor(coated, hex)!.inGamut).length);

    // The warning alone: working colours, with the unprintable ones painted over.
    const warned = new Uint8ClampedArray(data);
    proofPixels(warned, table!, { proof: false, gamut: true, warning: [1, 2, 3] });
    colours.forEach((hex, i) => {
      const want = checkColor(coated, hex)!.inGamut ? [...data.slice(i * 4, i * 4 + 3)] : [1, 2, 3];
      expect([...warned.slice(i * 4, i * 4 + 3)]).toEqual(want);
    });
  }, 30_000);

  it("separates pixels into inks, on paper where they are transparent", async () => {
    const table = (await buildProof(coated, STANDARD))!;
    const data = new Uint8ClampedArray([255, 255, 255, 255, 255, 0, 0, 255, 0, 0, 0, 255, 0, 0, 0, 0]);
    const inks = separatePixels(data, table);
    expect(inks).toHaveLength(16);
    expect([...inks.slice(0, 4)]).toEqual([0, 0, 0, 0]);
    expect([inks[4], inks[7]]).toEqual([0, 0]); // red is magenta over yellow
    expect(inks[5]).toBeGreaterThan(230);
    expect(inks[6]).toBeGreaterThan(230);
    expect(inks[11]).toBeGreaterThan(230); // black is mostly the black ink…
    expect(inks[8] + inks[9] + inks[10] + inks[11]).toBeLessThanOrEqual(Math.round(3.3 * 255) + 2); // …within the ink limit
    // Transparent black is bare paper.
    expect([...inks.slice(12, 16)]).toEqual([0, 0, 0, 0]);
  }, 30_000);
});

describe("ICC profiles", () => {
  const bytes = profileOf(coated, "Test Coated");
  const icc = iccCondition(bytes, "icc-1");

  it("reads a press profile: its name, its paper, its tables", () => {
    expect(readIccHeader(bytes)).toMatchObject({ version: "2.1", deviceClass: "prtr", space: "CMYK", pcs: "Lab ", name: "Test Coated" });
    expect(icc).toMatchObject({ id: "icc-1", name: "Test Coated", kind: "icc", space: "cmyk", intents: ["relative", "perceptual"] });
    expect(icc.profile).toBe(bytes);
    icc.mediaWhite.forEach((v, i) => expect(v).toBeCloseTo(coated.mediaWhite[i], 4));
  });

  it("gives the colours the tables hold, and those between them", () => {
    // On the grid: exact to the table's 16 bits.
    for (const inks of [[0, 0, 0, 0], [1, 0, 0, 0], [0.5, 0.5, 0, 0], [1, 1, 1, 1], [0, 0.5, 1, 0.5]]) {
      expect(deltaE(icc.toLab(inks), coated.toLab(inks))).toBeLessThan(0.02);
    }
    // Between grid points: close.
    expect(deltaE(icc.toLab([0.3, 0.6, 0.2, 0.1]), coated.toLab([0.3, 0.6, 0.2, 0.1]))).toBeLessThan(2);
  });

  it("proofs as the condition it was made from", () => {
    for (const hex of ["#ffffff", "#808080", "#b0503c", "#4a6741"]) {
      const check = checkColor(icc, hex);
      expect(check?.inGamut).toBe(true);
      expect(check?.nearest).toBe(hex);
    }
    for (const hex of ["#ff0000", "#0000ff", "#00ff00"]) {
      const check = checkColor(icc, hex);
      expect(check?.inGamut).toBe(false);
      expect(deltaE(srgbToLab(...rgb(check!.nearest)), srgbToLab(...rgb(checkColor(coated, hex)!.nearest)))).toBeLessThan(4);
    }
  });

  it("refuses what is no printer's profile, saying why", () => {
    expect(() => iccCondition(new Uint8Array(200), "x")).toThrow(IccError);
    expect(() => iccCondition(new Uint8Array(200), "x")).toThrow(/not an ICC profile/);
    // The working space's own profile is a screen's: nothing to proof.
    expect(() => iccCondition(srgbProfile(), "x")).toThrow(/screen or a working space/);
    // Cut short.
    expect(() => iccCondition(bytes.slice(0, bytes.length - 100), "x")).toThrow(/damaged/);
    // A newer table layout.
    const newer = new Uint8Array(bytes);
    const view = new DataView(newer.buffer);
    for (let i = 0; i < view.getUint32(128); i += 1) {
      const at = view.getUint32(132 + i * 12 + 4);
      if (String.fromCharCode(...newer.slice(at, at + 4)) === "mft2") newer.set([0x6d, 0x41, 0x42, 0x20], at);
    }
    expect(() => iccCondition(newer, "x")).toThrow(/version 4/);
  });
});

describe("the working space's profile", () => {
  const profile = srgbProfile();
  const view = new DataView(profile.buffer);
  const tag = (sig: string) => {
    for (let i = 0; i < view.getUint32(128); i += 1) {
      const at = 132 + i * 12;
      if (String.fromCharCode(...profile.slice(at, at + 4)) === sig) return { offset: view.getUint32(at + 4), size: view.getUint32(at + 8) };
    }
    throw new Error(`no ${sig}`);
  };

  it("is a well-formed version 2 RGB display profile named sRGB", () => {
    expect(view.getUint32(0)).toBe(profile.length);
    expect(profile.length % 4).toBe(0);
    expect(readIccHeader(profile)).toMatchObject({ version: "2.1", deviceClass: "mntr", space: "RGB ", pcs: "XYZ ", name: WORKING_SPACE_NAME });
    for (const sig of ["desc", "cprt", "wtpt", "rXYZ", "gXYZ", "bXYZ", "rTRC", "gTRC", "bTRC"]) {
      const { offset, size } = tag(sig);
      expect(offset % 4).toBe(0);
      expect(offset + size).toBeLessThanOrEqual(profile.length);
    }
    // The same bytes every time: files written twice are identical.
    expect(srgbProfile()).toBe(profile);
  });

  it("carries the working space's colorants and tone curve", () => {
    const xyz = (sig: string) => [0, 4, 8].map((o) => view.getInt32(tag(sig).offset + 8 + o) / 65536);
    const sum = [0, 1, 2].map((i) => xyz("rXYZ")[i] + xyz("gXYZ")[i] + xyz("bXYZ")[i]);
    sum.forEach((v, i) => expect(v).toBeCloseTo(WHITE[i], 3));
    const curve = tag("rTRC").offset;
    expect(tag("gTRC").offset).toBe(curve);
    expect(view.getUint32(curve + 8)).toBe(1024);
    expect(view.getUint16(curve + 12)).toBe(0);
    expect(view.getUint16(curve + 12 + 1023 * 2)).toBe(65535);
    // Mid-grey (0.5 encoded) is 21.4 % light.
    expect(view.getUint16(curve + 12 + 512 * 2) / 65535).toBeCloseTo(0.2140, 2);
  });
});

describe("a design's colours", () => {
  const design = {
    id: "d",
    name: "#ff0000",
    width: 50,
    height: 30,
    unit: "mm",
    background: "#FF0000",
    border: { style: "solid", width: 1, color: "#00f", radius: 0 },
    elements: [
      { id: "a", type: "text", name: "A", text: "#00ff00", color: "#ff0000", visible: true, effects: [{ type: "shadow", color: "#123456" }] },
      { id: "b", type: "shape", name: "B", fill: "#abcdef", visible: false },
      { id: "c", type: "image", name: "C", src: "data:image/png;base64,AAAA", visible: true, mesh: [1, 2, 3] },
    ],
    smartObjects: [{ id: "s", name: "S", width: 10, height: 10, elements: [{ id: "x", type: "shape", fill: "#0000ff", visible: true }] }],
    guides: [{ id: "g", orientation: "vertical", position: 5, color: "#00ffff" }],
  } as unknown as LabelDesign;

  it("are found wherever they are used, on visible layers, and never in text or names", () => {
    expect(designColors(design)).toEqual([
      { hex: "#0000ff", count: 2 },
      { hex: "#ff0000", count: 2 },
      { hex: "#123456", count: 1 },
    ]);
  });

  it("are swapped everywhere at once, copying only what changes", () => {
    const next = replaceColors(design, new Map([["#ff0000", "#e31018"]]));
    expect(next.background).toBe("#e31018");
    expect((next.elements[0] as unknown as { color: string; text: string }).color).toBe("#e31018");
    expect((next.elements[0] as unknown as { text: string }).text).toBe("#00ff00");
    expect(next.name).toBe("#ff0000");
    expect(next.elements[2]).toBe(design.elements[2]);
    expect(next.smartObjects).toBe(design.smartObjects);
    expect(next.border).toBe(design.border);
    expect(replaceColors(design, new Map([["#999999", "#888888"]]))).toBe(design);
    expect(replaceColors(design, new Map())).toBe(design);
    // Short hex is the same colour.
    expect(replaceColors(design, new Map([["#0000ff", "#2c4a9a"]])).border.color).toBe("#2c4a9a");
  });
});

describe("colour preferences", () => {
  it("fall back to the defaults for anything unusable", () => {
    expect(normalizeColorPrefs(undefined)).toEqual(DEFAULT_COLOR_PREFS);
    expect(normalizeColorPrefs({ proof: "yes", intent: "absolute", conditionId: 7, warningColor: "red" })).toEqual(DEFAULT_COLOR_PREFS);
    expect(normalizeColorPrefs({ proof: true, gamutWarning: true, conditionId: "icc-9", intent: "perceptual", blackPoint: false, paper: true, warningColor: "#FF00AA" })).toEqual({
      proof: true,
      gamutWarning: true,
      conditionId: "icc-9",
      intent: "perceptual",
      blackPoint: false,
      paper: true,
      warningColor: "#ff00aa",
      // A save from before View ▸ Color Vision: normal vision, full severity.
      vision: "normal",
      visionSeverity: 100,
    });
  });
});
