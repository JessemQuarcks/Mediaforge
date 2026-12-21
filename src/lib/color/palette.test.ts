import { describe, expect, it } from "vitest";
import { hexToOklch, maxChroma, oklchToHex } from "./oklch";
import { parseHex } from "./spaces";
import type { HarmonySettings } from "./palette";
import {
  RULES,
  clearNudges,
  defaultHarmony,
  fromWheelHue,
  harmonyColors,
  hexToWheel,
  isNudged,
  moveSwatch,
  ruleInfo,
  setBase,
  setRule,
  setSwatchHex,
  setWheel,
  swatchPosition,
  toWheelHue,
  turnBetween,
  wheelAt,
  wheelPoint,
  wheelToHex,
} from "./palette";
import { colorAt, extractPalette } from "./extract";
import type { Pixels } from "./extract";

/** How far apart two hex colours are, per channel, 0–255. */
const off = (a: string, b: string) => {
  const p = parseHex(a)!;
  const q = parseHex(b)!;
  return Math.max(...p.map((v, i) => Math.abs(v - q[i]) * 255));
};
const hueOf = (hex: string, wheel: "artist" | "light" = "artist") => hexToWheel(hex, wheel)!.hue;
const lightOf = (hex: string) => hexToOklch(hex)!.l;

describe("OKLCH", () => {
  it("goes there and back for every kind of colour", () => {
    for (const hex of ["#000000", "#ffffff", "#ff0000", "#2f7d5b", "#123456", "#f0e68c", "#808080", "#0000ff"]) {
      const ok = hexToOklch(hex)!;
      expect(off(oklchToHex(ok), hex)).toBeLessThanOrEqual(1);
    }
    // Known values: sRGB red is L 0.628, C 0.258, h 29.2 in OKLCH.
    const red = hexToOklch("#ff0000")!;
    expect(red.l).toBeCloseTo(0.628, 2);
    expect(red.c).toBeCloseTo(0.258, 2);
    expect(red.h).toBeCloseTo(29.2, 0);
  });

  it("brings a colour the screen can't show in by its chroma alone", () => {
    // Very vivid at a middling lightness: far out of sRGB for most hues.
    const hex = oklchToHex({ l: 0.7, c: 0.4, h: 200 });
    const back = hexToOklch(hex)!;
    expect(back.l).toBeCloseTo(0.7, 2);
    expect(back.h).toBeCloseTo(200, 0);
    expect(back.c).toBeCloseTo(maxChroma(0.7, 200), 2);
  });
});

describe("the wheels", () => {
  it("puts the anchor colours every 60° on each, and turns hues there and back", () => {
    expect(hueOf("#ff0000")).toBeCloseTo(0, 0);
    expect(hueOf("#ff8000")).toBeCloseTo(60, 0);
    expect(hueOf("#ffff00")).toBeCloseTo(120, 0);
    expect(hueOf("#00ff00")).toBeCloseTo(180, 0);
    expect(hueOf("#0000ff")).toBeCloseTo(240, 0);
    expect(hueOf("#ffff00", "light")).toBeCloseTo(60, 0);
    expect(hueOf("#00ffff", "light")).toBeCloseTo(180, 0);
    for (const w of [0, 17, 90, 199.5, 300, 359]) {
      expect(toWheelHue(fromWheelHue(w, "artist"), "artist")).toBeCloseTo(w, 6);
      expect(toWheelHue(fromWheelHue(w, "light"), "light")).toBeCloseTo(w, 6);
    }
  });

  it("finds a colour's place and gives back the same colour from it", () => {
    // Pure primaries and secondaries too: they sit on the gamut's corners.
    for (const hex of ["#2f7d5b", "#c0392b", "#f4d03f", "#1b4f72", "#e8daef", "#7f7f7f", "#0000ff", "#ff0000", "#00ff00", "#ffff00", "#ff00ff", "#00ffff"]) {
      for (const wheel of ["artist", "light"] as const) {
        expect(off(wheelToHex(hexToWheel(hex, wheel)!, wheel), hex)).toBeLessThanOrEqual(1);
      }
    }
    // A grey sits at the centre and keeps the hue it is given.
    expect(hexToWheel("#808080", "artist", 77)).toMatchObject({ sat: 0, hue: 77 });
  });

  it("maps points of the disc to hue and colourfulness, red at the top and turning clockwise", () => {
    expect(wheelAt(0, -1)).toEqual({ hue: 0, sat: 1 });
    expect(wheelAt(1, 0)!.hue).toBeCloseTo(90);
    expect(wheelAt(0, 0.5)).toEqual({ hue: 180, sat: 0.5 });
    expect(wheelAt(3, 0)!.sat).toBe(1);
    expect(wheelAt(3, 0, false)).toBeNull();
    const p = wheelPoint(225, 0.8);
    expect(wheelAt(p.x, p.y)!.hue).toBeCloseTo(225);
    expect(wheelAt(p.x, p.y)!.sat).toBeCloseTo(0.8);
    expect(turnBetween(350, 10)).toBe(20);
    expect(turnBetween(10, 350)).toBe(-20);
  });
});

describe("schemes", () => {
  const base = "#c0392b"; // a brick red

  it("gives five colours for every rule, the base colour first and as it was", () => {
    for (const { rule } of RULES) {
      const colors = harmonyColors(defaultHarmony(base, rule));
      expect(colors).toHaveLength(5);
      expect(off(colors[0], base)).toBeLessThanOrEqual(1);
      for (const c of colors) expect(c).toMatch(/^#[0-9a-f]{6}$/);
    }
  });

  it("complementary: red's complement on the painter's wheel is green, on the wheel of light cyan", () => {
    const artist = harmonyColors(defaultHarmony("#ff0000", "complementary", "artist"));
    expect(hueOf(artist[3])).toBeCloseTo(180, 0);
    expect(hueOf(artist[3], "light")).toBeCloseTo(120, -1);
    const light = harmonyColors(defaultHarmony("#ff0000", "complementary", "light"));
    expect(hueOf(light[3], "light")).toBeCloseTo(180, 0);
    // Blue faces orange on the painter's wheel, yellow on the other.
    expect(hueOf(harmonyColors(defaultHarmony("#0000ff", "complementary", "artist"))[3])).toBeCloseTo(60, 0);
    expect(hueOf(harmonyColors(defaultHarmony("#0000ff", "complementary", "light"))[3], "light")).toBeCloseTo(60, 0);
  });

  it("triadic hues are a third of the way round; square a quarter; split either side of the complement", () => {
    const s = defaultHarmony(base, "triadic");
    expect(turnBetween(s.base.hue, swatchPosition(s, 1).hue)).toBeCloseTo(120);
    expect(turnBetween(s.base.hue, swatchPosition(s, 2).hue)).toBeCloseTo(-120);
    const sq = defaultHarmony(base, "square");
    expect([1, 2, 3].map((i) => turnBetween(sq.base.hue, swatchPosition(sq, i).hue))).toEqual([90, 180, -90].map((v) => expect.closeTo(v, 6)));
    const split = { ...defaultHarmony(base, "split"), spread: 40 };
    expect(turnBetween(split.base.hue, swatchPosition(split, 1).hue)).toBeCloseTo(140);
    expect(turnBetween(split.base.hue, swatchPosition(split, 2).hue)).toBeCloseTo(-140);
  });

  it("analogous neighbours are the spread apart, either side", () => {
    const s = { ...defaultHarmony(base, "analogous"), spread: 20 };
    const turns = [1, 2, 3, 4].map((i) => turnBetween(s.base.hue, swatchPosition(s, i).hue));
    expect(turns).toEqual([-20, 20, -40, 40].map((v) => expect.closeTo(v, 6)));
    expect(ruleInfo("analogous").spread).toMatchObject({ initial: 30 });
    expect(ruleInfo("triadic").spread).toBeUndefined();
  });

  it("keeps the turned hues as light as the base: equal lightness, not HSL's yellow-is-brighter", () => {
    const colors = harmonyColors(defaultHarmony("#2f6db5", "square"));
    for (const c of colors.slice(0, 4)) expect(lightOf(c)).toBeCloseTo(lightOf(colors[0]), 1);
  });

  it("monochromatic: one hue, darker and lighter", () => {
    const colors = harmonyColors(defaultHarmony(base, "monochromatic"));
    const lights = colors.map(lightOf);
    expect(lights[1]).toBeLessThan(lights[0]);
    expect(lights[2]).toBeLessThan(lights[1]);
    expect(lights[3]).toBeGreaterThan(lights[0]);
    expect(lights[4]).toBeGreaterThan(lights[3]);
    for (const c of colors) expect(Math.abs(turnBetween(hueOf(base), hueOf(c)))).toBeLessThan(4);
  });

  it("never makes a colour the screen can't show, however vivid the base", () => {
    for (const { rule } of RULES) {
      for (const hex of harmonyColors({ ...defaultHarmony("#00ff00", rule), base: { hue: 200, sat: 1, light: 0.85 } })) {
        const ok = hexToOklch(hex)!;
        expect(ok.c).toBeLessThanOrEqual(maxChroma(ok.l, ok.h) + 0.003);
      }
    }
  });
});

describe("nudging", () => {
  const start = (): HarmonySettings => defaultHarmony("#c0392b", "triadic");

  it("dragging the base turns the whole scheme with it", () => {
    const s = start();
    const turned = moveSwatch(s, 0, { hue: s.base.hue + 30 });
    for (const i of [1, 2]) expect(turnBetween(swatchPosition(s, i).hue, swatchPosition(turned, i).hue)).toBeCloseTo(30);
    expect(isNudged(turned)).toBe(false);
  });

  it("dragging another swatch moves only it, and it keeps its place relative to the base after that", () => {
    const s = start();
    const was = harmonyColors(s);
    const p = swatchPosition(s, 1);
    const nudged = moveSwatch(s, 1, { hue: p.hue + 15, sat: 0.3 });
    const now = harmonyColors(nudged);
    expect(now[0]).toBe(was[0]);
    expect(now[2]).toBe(was[2]);
    expect(now[1]).not.toBe(was[1]);
    expect(swatchPosition(nudged, 1)).toMatchObject({ hue: expect.closeTo(p.hue + 15, 6), sat: expect.closeTo(0.3, 6) });
    expect(isNudged(nudged)).toBe(true);
    // The base turns: the nudged swatch turns with it, 15° past where the rule puts it.
    const turned = setBase(nudged, { ...nudged.base, hue: nudged.base.hue + 40 });
    expect(turnBetween(swatchPosition(turned, 0).hue, swatchPosition(turned, 1).hue)).toBeCloseTo(135);
    // Reset puts it back on the rule.
    expect(harmonyColors(clearNudges(nudged))).toEqual(was);
  });

  it("a swatch given a colour as hex takes exactly that colour", () => {
    const s = setSwatchHex(start(), 2, "#3d9970");
    expect(off(harmonyColors(s)[2], "#3d9970")).toBeLessThanOrEqual(1);
    const based = setSwatchHex(start(), 0, "#0074d9");
    expect(off(harmonyColors(based)[0], "#0074d9")).toBeLessThanOrEqual(1);
  });

  it("a lightness nudge changes the swatch's lightness and nothing else", () => {
    const s = start();
    const p = swatchPosition(s, 1);
    const lighter = moveSwatch(s, 1, { light: p.light + 0.15 });
    expect(lightOf(harmonyColors(lighter)[1])).toBeCloseTo(p.light + 0.15, 2);
    expect(swatchPosition(lighter, 1).hue).toBeCloseTo(p.hue);
  });

  it("a new rule starts clean with its own spread; the other wheel keeps the base colour", () => {
    const nudged = moveSwatch(start(), 1, { hue: 10 });
    const analogous = setRule(nudged, "analogous");
    expect(analogous.nudges).toEqual([]);
    expect(analogous.spread).toBe(30);
    const light = setWheel(start(), "light");
    expect(off(harmonyColors(light)[0], harmonyColors(start())[0])).toBeLessThanOrEqual(1);
    expect(light.wheel).toBe("light");
  });
});

describe("extracting a picture's colours", () => {
  /** A picture of stripes: each [colour, how many columns wide]. */
  const stripes = (parts: [string, number][], height = 20, alpha = 255): Pixels => {
    const width = parts.reduce((n, [, w]) => n + w, 0);
    const data = new Uint8ClampedArray(width * height * 4);
    let x0 = 0;
    for (const [hex, w] of parts) {
      const rgb = parseHex(hex)!.map((v) => Math.round(v * 255));
      for (let y = 0; y < height; y += 1) for (let x = x0; x < x0 + w; x += 1) data.set([...rgb, alpha], (y * width + x) * 4);
      x0 += w;
    }
    return { width, height, data };
  };

  it("finds the colours a picture is made of, the largest first, with their shares and where they are", () => {
    const img = stripes([["#1f4e79", 50], ["#f2c14e", 30], ["#c0392b", 20]]);
    const found = extractPalette(img, { count: 3 });
    expect(found.map((f) => f.color)).toEqual(["#1f4e79", "#f2c14e", "#c0392b"]);
    expect(found.map((f) => f.share)).toEqual([0.5, 0.3, 0.2].map((v) => expect.closeTo(v, 6)));
    // Each is shown at a pixel of its own colour.
    for (const f of found) expect(colorAt(img, f.x, f.y, 0)).toBe(f.color);
  });

  it("stands for each group by a colour the picture really has, not a blend of them", () => {
    // Two near reds and a blue: asked for two, the reds are one group, shown by one of the reds.
    const img = stripes([["#d0302a", 30], ["#c83a30", 30], ["#2050a0", 40]]);
    const found = extractPalette(img, { count: 2 });
    expect(found).toHaveLength(2);
    expect(["#d0302a", "#c83a30"]).toContain(found[0].color);
    expect(found[0].share).toBeCloseTo(0.6);
    expect(found[1].color).toBe("#2050a0");
  });

  it("favouring vivid colours lets a small bright area beat a large dull one", () => {
    // Kraft paper, dark wood and a sage label, with a small red berry.
    const img = stripes([["#d8cfc0", 40], ["#3e2f22", 30], ["#7a8a6a", 20], ["#e6194b", 5]]);
    const plain = extractPalette(img, { count: 3 });
    expect(plain.map((f) => f.color)).toEqual(["#d8cfc0", "#3e2f22", "#7a8a6a"]);
    const vivid = extractPalette(img, { count: 3, vivid: true });
    expect(vivid.map((f) => f.color)).toContain("#e6194b");
    // Shares are still of the picture, whatever the weighting.
    expect(vivid.reduce((n, f) => n + f.share, 0)).toBeCloseTo(1);
  });

  it("gives fewer colours than asked when the picture has fewer, and none when it is all transparent", () => {
    expect(extractPalette(stripes([["#ffffff", 10], ["#000000", 10]]), { count: 6 }).map((f) => f.color).sort()).toEqual(["#000000", "#ffffff"]);
    expect(extractPalette(stripes([["#ff0000", 10]], 10, 0), { count: 5 })).toEqual([]);
    // Transparent pixels are not part of the picture.
    const half = stripes([["#ff0000", 10]], 10, 0);
    half.data.set([0, 128, 0, 255], 0);
    expect(extractPalette(half, { count: 3 })).toEqual([expect.objectContaining({ color: "#008000", share: 1 })]);
  });

  it("spends its places on colours that are really different, not on shades of one big area", () => {
    // A wall lit from one side (five shades of sage), dark wood, and a small dark-green lid — about as light as the wood.
    const img = stripes([["#a8b797", 30], ["#9fae8c", 30], ["#96a583", 30], ["#8d9c7a", 30], ["#849371", 30], ["#5c3b22", 60], ["#324c3d", 8]]);
    const found = extractPalette(img, { count: 3 }).map((f) => f.color);
    expect(found).toHaveLength(3);
    // One sage (whichever shade is commonest near the middle), the wood, and the lid.
    expect(found.filter((c) => ["#a8b797", "#9fae8c", "#96a583", "#8d9c7a", "#849371"].includes(c))).toHaveLength(1);
    expect(found).toContain("#5c3b22");
    expect(found).toContain("#324c3d");
    // With room to spare and nothing else different left, shades of the wall fill it rather than leaving places empty.
    const more = extractPalette(img, { count: 6 }).map((f) => f.color);
    expect(more.length).toBeGreaterThan(3);
    expect(more).toEqual(expect.arrayContaining(found));
  });

  it("gives the same colours every time for the same picture, and copes with a big one by sampling it", () => {
    const img = stripes([["#264653", 400], ["#2a9d8f", 300], ["#e9c46a", 200], ["#f4a261", 100], ["#e76f51", 100]], 300);
    const a = extractPalette(img, { count: 5 });
    const b = extractPalette(img, { count: 5 });
    expect(a).toEqual(b);
    expect(a.map((f) => f.color).sort()).toEqual(["#264653", "#2a9d8f", "#e76f51", "#e9c46a", "#f4a261"]);
  });

  it("copes with a picture full of grain: still as many colours as asked, the same each time", () => {
    const W = 400;
    const H = 300;
    const data = new Uint8ClampedArray(W * H * 4);
    let seed = 7;
    const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
    // Left half a noisy teal, right half a noisy orange.
    for (let i = 0; i < W * H; i += 1) {
      const right = i % W >= W / 2;
      const base = right ? [230, 120, 30] : [20, 130, 140];
      data.set([...base.map((v) => v + (rnd() - 0.5) * 90), 255], i * 4);
    }
    const img = { width: W, height: H, data };
    const found = extractPalette(img, { count: 4 });
    expect(found).toHaveLength(4);
    expect(extractPalette(img, { count: 4 })).toEqual(found);
    // The two halves are the two biggest colours: a teal and an orange.
    const hues = found.slice(0, 2).map((f) => hexToWheel(f.color, "light")!.hue);
    expect(hues.some((h) => h > 150 && h < 210)).toBe(true);
    expect(hues.some((h) => h > 15 && h < 50)).toBe(true);
  });

  it("reads the colour at a point, averaging round it, and nothing off the picture", () => {
    const img = stripes([["#000000", 2], ["#ffffff", 2]], 3);
    expect(colorAt(img, 0, 1, 0)).toBe("#000000");
    expect(colorAt(img, 3, 1, 0)).toBe("#ffffff");
    // Across the edge: a mix.
    expect(colorAt(img, 1.6, 1, 1)).toBe("#aaaaaa");
    expect(colorAt(img, -1, 0)).toBeNull();
    expect(colorAt(img, 4, 0)).toBeNull();
  });
});
