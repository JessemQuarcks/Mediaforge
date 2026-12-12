import { describe, expect, it } from "vitest";
import type { BarcodeElement, LabelDesign, LabelElement, NumberElement, TextElement } from "../../types";
import { DEFAULT_TYPOGRAPHY } from "../defaults";
import { applyRow } from "../printData";
import { duplicateItems } from "../layers";
import { normalizeDesign } from "../storage";
import {
  SYMBOLOGIES,
  barcodeUsesNumber,
  barcodeValue,
  barcodeView,
  barsPath,
  encodeBarcode,
  normalizeBarcodeFields,
  scanWarnings,
  standaloneBarcode,
  symbologyPatch,
} from "./index";
import { CODE128_PATTERNS, code128Values, ean13CheckDigit, encodeCode128, encodeEan13 } from "./linear";
import { liftedBarcodes, pictureReason } from "./print";
import { encodeQr, qrDataCodewords, qrMode, qrVersionFor } from "./qr";
import { checkRun, symbolWidth } from "./run";

/**
 * The encoders were checked against an independent decoder (zxing) when they
 * were written: every QR version at every error level, every Code 128
 * symbol and check value, every EAN-13 parity. The fingerprints and module
 * strings below are of symbols that read back correctly then, so a change
 * to what is drawn shows up here.
 */
const fnv = (m: Uint8Array) => {
  let h = 0x811c9dc5;
  for (const v of m) {
    h ^= v;
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h.toString(16).padStart(8, "0");
};
const bits = (m: Uint8Array) => [...m].join("");

const text = (id: string, value: string, over: Partial<TextElement> = {}): TextElement => ({
  id,
  type: "text",
  name: id,
  x: 0,
  y: 0,
  width: 40,
  height: 8,
  rotation: 0,
  visible: true,
  text: value,
  typography: { ...DEFAULT_TYPOGRAPHY },
  ...over,
});
const serial = (id: string, over: Partial<NumberElement> = {}): NumberElement => ({
  id,
  type: "number",
  name: id,
  x: 0,
  y: 10,
  width: 40,
  height: 8,
  rotation: 0,
  visible: true,
  prefix: "GH",
  suffix: "",
  padTo: 5,
  typography: { ...DEFAULT_TYPOGRAPHY },
  ...over,
});
const code = (over: Partial<BarcodeElement> = {}): BarcodeElement => ({
  id: "code",
  type: "barcode",
  name: "QR Code",
  x: 60,
  y: 10,
  width: 20,
  height: 20,
  rotation: 0,
  visible: true,
  symbology: "qr",
  value: "hello",
  quietZone: 4,
  ...over,
});
const design = (elements: LabelElement[], over: Partial<LabelDesign> = {}): LabelDesign => ({
  id: "d1",
  name: "D",
  width: 100,
  height: 60,
  unit: "mm",
  background: "#ffffff",
  border: { style: "none", width: 0, color: "#000000", radius: 0 },
  elements,
  ...over,
});

describe("QR Code", () => {
  it("picks the densest mode that holds the value", () => {
    expect(qrMode("0123456789")).toBe("numeric");
    expect(qrMode("HELLO WORLD $%*+-./:")).toBe("alphanumeric");
    expect(qrMode("hello")).toBe("byte");
    expect(qrMode("Grüße")).toBe("byte");
  });

  it("knows what each version holds (the standard's capacities)", () => {
    expect(["L", "M", "Q", "H"].map((l) => qrDataCodewords(1, l as "L"))).toEqual([19, 16, 13, 9]);
    expect(["L", "M", "Q", "H"].map((l) => qrDataCodewords(40, l as "L"))).toEqual([2956, 2334, 1666, 1276]);
    expect(qrDataCodewords(7, "Q")).toBe(88);
    // 17 bytes fit version 1-L; 18 need version 2.
    expect(qrVersionFor("a".repeat(17), "L")).toBe(1);
    expect(qrVersionFor("a".repeat(18), "L")).toBe(2);
    expect(qrVersionFor("1".repeat(41), "L")).toBe(1);
    expect(qrVersionFor("a".repeat(2953), "L")).toBe(40);
    expect(qrVersionFor("a".repeat(2954), "L")).toBeNull();
    expect(encodeQr("a".repeat(3000), "L")).toBeNull();
  });

  it("draws the three finder patterns and the timing lines", () => {
    const qr = encodeQr("GH00001", "M")!;
    expect(qr.size).toBe(21);
    const at = (x: number, y: number) => qr.modules[y * qr.size + x];
    for (const [ox, oy] of [[0, 0], [14, 0], [0, 14]]) {
      // A 7 × 7 ring, a light ring, a 3 × 3 core.
      expect([0, 1, 2, 3, 4, 5, 6].map((i) => at(ox + i, oy))).toEqual([1, 1, 1, 1, 1, 1, 1]);
      expect([0, 1, 2, 3, 4, 5, 6].map((i) => at(ox + i, oy + 1))).toEqual([1, 0, 0, 0, 0, 0, 1]);
      expect([0, 1, 2, 3, 4, 5, 6].map((i) => at(ox + i, oy + 3))).toEqual([1, 0, 1, 1, 1, 0, 1]);
    }
    expect([8, 9, 10, 11, 12].map((i) => at(i, 6))).toEqual([1, 0, 1, 0, 1]);
    // The module that is always dark.
    expect(at(8, qr.size - 8)).toBe(1);
  });

  it("encodes the same symbols it did when they were read back by a decoder", () => {
    const cases: [string, "L" | "M" | "Q" | "H", number, string][] = [
      ["GH00001", "M", 1, "a5b9b549"],
      ["https://example.com", "M", 2, "4a1cfa41"],
      ["49627", "H", 1, "b41bef57"],
      ["HELLO WORLD", "Q", 1, "f584476d"],
      ["Grüße ✓", "L", 1, "dd88c70d"],
    ];
    for (const [value, level, version, print] of cases) {
      const qr = encodeQr(value, level)!;
      expect([value, qr.version, fnv(qr.modules)]).toEqual([value, version, print]);
    }
  });

  it("grows a version at a time as the value gets longer, with alignment patterns from version 2", () => {
    const sizes = [10, 30, 60, 120, 400].map((n) => encodeQr("x".repeat(n), "M")!.size);
    expect(sizes).toEqual([...sizes].sort((a, b) => a - b));
    expect(new Set(sizes).size).toBe(5);
    // Version 7 (45 modules): alignment centres at 6, 22 and 38 — the one at (22, 22) is dark.
    const v7 = encodeQr("x".repeat(110), "M")!;
    expect(v7.version).toBe(7);
    expect(v7.modules[22 * 45 + 22]).toBe(1);
    expect(v7.modules[22 * 45 + 23]).toBe(0);
    expect(v7.modules[22 * 45 + 24]).toBe(1);
  });
});

describe("Code 128", () => {
  it("has 107 distinct patterns of 11 modules (the stop: 13)", () => {
    expect(CODE128_PATTERNS).toHaveLength(107);
    expect(new Set(CODE128_PATTERNS).size).toBe(107);
    CODE128_PATTERNS.forEach((p, i) => expect([...p].reduce((s, d) => s + Number(d), 0)).toBe(i === 106 ? 13 : 11));
  });

  it("uses set C for runs of digits worth the switch, set B otherwise", () => {
    expect(code128Values("A")).toEqual([104, 33]);
    expect(code128Values("1234")).toEqual([105, 12, 34]);
    expect(code128Values("12")).toEqual([105, 12]);
    expect(code128Values("123")).toEqual([104, 17, 18, 19]);
    // Four digits at the end: an odd run leaves its first digit in set B.
    expect(code128Values("GH00123")).toEqual([104, 39, 40, 16, 99, 1, 23]);
    // Fewer than six in the middle isn't worth two switches.
    expect(code128Values("A1234B")).toEqual([104, 33, 17, 18, 19, 20, 34]);
    expect(code128Values("A123456B")).toEqual([104, 33, 99, 12, 34, 56, 100, 34]);
    expect(code128Values("naïve")).toBeNull();
    expect(code128Values("a\nb")).toBeNull();
  });

  it("encodes the same bars it did when they were read back by a decoder", () => {
    const of = (v: string) => {
      const r = encodeCode128(v);
      return r.ok ? bits(r.code.modules) : r.error;
    };
    expect(of("A")).toBe("1101001000010100011000100010110001100011101011");
    expect(of("1234")).toBe("110100111001011001110010001011000100100111101100011101011");
    expect(of("GH00123")).toBe("11010010000110100010001100010100010011101100101110111101100110110011101101110110110111101100011101011");
    expect(of("LOT-2291/A")).toHaveLength(145);
  });

  it("says what is wrong with a value it can't hold", () => {
    expect(encodeCode128("")).toMatchObject({ ok: false });
    const br = encodeCode128("a\nb");
    expect(br.ok ? "" : br.error).toMatch(/line break/);
    const acc = encodeCode128("café");
    expect(acc.ok ? "" : acc.error).toMatch(/“é”/);
    expect(encodeCode128("x".repeat(81))).toMatchObject({ ok: false });
  });
});

describe("EAN-13", () => {
  it("works out the check digit of real barcodes", () => {
    expect(ean13CheckDigit("590123412345")).toBe(7);
    expect(ean13CheckDigit("400638133393")).toBe(1);
    expect(ean13CheckDigit("978020137962")).toBe(4);
  });

  it("is 95 modules: guards, six digits, centre, six digits, guards", () => {
    const r = encodeEan13("590123412345");
    if (!r.ok) throw new Error(r.error);
    expect(bits(r.code.modules)).toBe("10100010110100111011001100100110111101001110101010110011011011001000010101110010011101000100101");
    expect(r.code.text).toBe("5901234123457");
    const guards = bits(r.code.guards!);
    expect(guards.slice(0, 3) + guards.slice(45, 50) + guards.slice(92)).toBe("11111111111");
    expect([...guards].filter((g) => g === "1")).toHaveLength(11);
    // All thirteen digits give the same bars.
    const full = encodeEan13("5901234123457");
    expect(full.ok && bits(full.code.modules)).toBe(bits(r.code.modules));
  });

  it("never pads, cuts or corrects a number: a wrong one is an error", () => {
    const wrong = encodeEan13("5901234123450");
    expect(wrong.ok ? "" : wrong.error).toMatch(/must be 7, not 0/);
    const short = encodeEan13("49627");
    expect(short.ok ? "" : short.error).toMatch(/12 digits.*has 5/);
    expect(encodeEan13("59012341234X")).toMatchObject({ ok: false, error: "EAN-13 holds digits only." });
    expect(encodeEan13("")).toMatchObject({ ok: false });
  });
});

describe("a barcode's value", () => {
  it("is what was typed, unless it is tied to something", () => {
    expect(barcodeValue(code(), [], 7)).toEqual({ ok: true, value: "hello" });
    expect(barcodeUsesNumber(code(), [])).toBe(false);
  });

  it("tied to the serial number, it is that label's number, formatted", () => {
    const el = code({ valueFrom: { kind: "serial", prefix: "SN-", suffix: "", padTo: 4 } });
    expect(barcodeValue(el, [], 7)).toEqual({ ok: true, value: "SN-0007" });
    expect(barcodeValue(el, [], 12345)).toEqual({ ok: true, value: "SN-12345" });
    expect(barcodeUsesNumber(el, [])).toBe(true);
  });

  it("tied to a serial-number layer, it is exactly what that layer prints", () => {
    const layers = [serial("sn")];
    const el = code({ valueFrom: { kind: "layer", id: "sn" } });
    expect(barcodeValue(el, layers, 42)).toEqual({ ok: true, value: "GH00042" });
    expect(barcodeUsesNumber(el, layers)).toBe(true);
  });

  it("tied to a text layer, it follows the text — as printed, capitals and all", () => {
    const el = code({ valueFrom: { kind: "layer", id: "t" } });
    expect(barcodeValue(el, [text("t", "lot-22")], 1)).toEqual({ ok: true, value: "lot-22" });
    expect(barcodeValue(el, [text("t", "lot-23")], 1)).toEqual({ ok: true, value: "lot-23" });
    const upper = text("t", "lot-22", { typography: { ...DEFAULT_TYPOGRAPHY, textTransform: "uppercase" } });
    expect(barcodeValue(el, [upper], 1)).toEqual({ ok: true, value: "LOT-22" });
    expect(barcodeValue(el, [text("t", "a\nb")], 1)).toEqual({ ok: true, value: "a\nb" });
    expect(barcodeUsesNumber(el, [text("t", "x")])).toBe(false);
  });

  it("follows a CSV row: the cell that fills its layer is what it encodes", () => {
    const d = design([text("t", "placeholder"), serial("sn"), code({ id: "a", valueFrom: { kind: "layer", id: "t" } }), code({ id: "b", valueFrom: { kind: "layer", id: "sn" } })]);
    const row = applyRow(d, { t: 0, sn: 1 }, ["Apricot jam", "B-77"]);
    const [a, b] = row.elements.filter((e): e is BarcodeElement => e.type === "barcode");
    expect(barcodeValue(a, row.elements, 3)).toEqual({ ok: true, value: "Apricot jam" });
    // A serial-number layer given a column shows the cell, and so does the code.
    expect(barcodeValue(b, row.elements, 3)).toEqual({ ok: true, value: "B-77" });
  });

  it("says so when the layer it was tied to is gone", () => {
    const el = code({ valueFrom: { kind: "layer", id: "gone" } });
    const v = barcodeValue(el, [], 1);
    expect(v.ok).toBe(false);
    expect(barcodeView(el, v)).toMatchObject({ ok: false, value: null });
  });

  it("carries its value on a thumbnail, redrawing only when the value changes", () => {
    const el = code({ valueFrom: { kind: "layer", id: "sn" } });
    const layers = [serial("sn")];
    const one = standaloneBarcode(el, layers, 1);
    expect(one).toMatchObject({ value: "GH00001" });
    expect(one.valueFrom).toBeUndefined();
    expect(standaloneBarcode(el, layers, 1)).toBe(one);
    expect(standaloneBarcode(el, layers, 2)).toMatchObject({ value: "GH00002" });
    const typed = code();
    expect(standaloneBarcode(typed, layers, 1)).toBe(typed);
  });

  it("a code copied with its layer is tied to the copy", () => {
    const state = { elements: [text("t", "x"), code({ valueFrom: { kind: "layer", id: "t" } })] as LabelElement[], groups: [] };
    let n = 0;
    const both = duplicateItems(state, ["t", "code"], () => `new${(n += 1)}`);
    const copies = both.elements.filter((e) => e.id.startsWith("new"));
    const copiedText = copies.find((e) => e.type === "text")!;
    const copiedCode = copies.find((e): e is BarcodeElement => e.type === "barcode")!;
    expect(copiedCode.valueFrom).toEqual({ kind: "layer", id: copiedText.id });
    // Copied alone, it goes on reading the original.
    const alone = duplicateItems(state, ["code"], () => "solo");
    expect((alone.elements.find((e) => e.id === "solo") as BarcodeElement).valueFrom).toEqual({ kind: "layer", id: "t" });
  });
});

describe("layout", () => {
  const view = (el: BarcodeElement, value = el.value) => {
    const v = barcodeView(el, { ok: true, value });
    if (!v.ok) throw new Error(v.error);
    return v;
  };

  it("fits a QR Code and its quiet zone in the box, square and centred", () => {
    const v = view(code({ width: 30, height: 20, quietZone: 4 }));
    const { layout } = v;
    // Version 1: 21 modules + 4 each side = 29 across the 20 mm height.
    expect(layout.moduleMm).toBeCloseTo(20 / 29);
    expect(layout.area).toMatchObject({ w: 29, h: 29 });
    expect(layout.area.y).toBeCloseTo(0);
    expect(layout.area.x * layout.moduleMm).toBeCloseTo(5);
    // Every module edge is a whole number of modules from the area's corner.
    for (const b of layout.bars) {
      expect(Number.isInteger(b.w)).toBe(true);
      expect(b.x - layout.area.x).toBeCloseTo(Math.round(b.x - layout.area.x), 9);
      expect(b.y - layout.area.y).toBeCloseTo(Math.round(b.y - layout.area.y), 9);
    }
    const dark = layout.bars.reduce((n, b) => n + b.w * b.h, 0);
    expect(dark).toBe([...encodeQr("hello", "M")!.modules].filter(Boolean).length);
  });

  it("the quiet zone is clear margin: more of it means smaller modules", () => {
    const a = view(code({ quietZone: 4 })).layout;
    const b = view(code({ quietZone: 8 })).layout;
    const none = view(code({ quietZone: 0 })).layout;
    expect(b.moduleMm).toBeLessThan(a.moduleMm);
    expect(none.moduleMm).toBeCloseTo(20 / 21);
    expect(Math.min(...a.bars.map((r) => r.x))).toBeCloseTo(4);
    expect(Math.min(...none.bars.map((r) => r.x))).toBeCloseTo(0);
  });

  it("stretches a linear code across the box, the value in a band underneath", () => {
    const el = code({ symbology: "code128", value: "A", width: 33, height: 12, quietZone: 10 });
    const { layout } = view(el);
    // 46 modules + 10 each side.
    expect(layout.width).toBe(66);
    expect(layout.moduleMm).toBeCloseTo(0.5);
    expect(layout.bars[0]).toMatchObject({ x: 10, y: 0, w: 2 });
    expect(layout.bars.every((b) => Number.isInteger(b.x) && Number.isInteger(b.w))).toBe(true);
    expect(layout.texts).toHaveLength(1);
    expect(layout.texts[0]).toMatchObject({ text: "A", anchor: "middle", x: 33 });
    expect(layout.bars[0].h).toBeLessThan(layout.height);
    // Without the text the bars fill the height.
    const bare = view({ ...el, showText: false }).layout;
    expect(bare.texts).toEqual([]);
    expect(bare.bars[0].h).toBeCloseTo(bare.height);
    expect(barsPath(layout.bars).startsWith("M10 0h2v")).toBe(true);
  });

  it("gives EAN-13 its longer guard bars and digits in three groups", () => {
    const { layout } = view(code({ symbology: "ean13", value: "590123412345", width: 38.6, height: 22, quietZone: 11 }));
    expect(layout.width).toBe(117);
    const heights = [...new Set(layout.bars.map((b) => b.h))].sort((a, b) => a - b);
    expect(heights).toHaveLength(2);
    expect(layout.bars.filter((b) => b.h === heights[1]).map((b) => b.x)).toEqual([11, 13, 11 + 46, 11 + 48, 11 + 92, 11 + 94]);
    expect(layout.texts.map((t) => t.text)).toEqual(["5", "901234", "123457"]);
  });

  it("warns when a code is too fine, short of quiet zone or too squat to scan", () => {
    const fine = code({ symbology: "ean13", value: "590123412345", width: 20, height: 20, quietZone: 11 });
    expect(scanWarnings(fine, view(fine).layout).join(" ")).toMatch(/narrowest bar is 0\.17 mm.*at least 30\.89 mm wide/);
    const tight = code({ quietZone: 1 });
    expect(scanWarnings(tight, view(tight).layout).join(" ")).toMatch(/quiet zone of 4 modules; this has 1/);
    const squat = code({ symbology: "code128", value: "ABC", width: 40, height: 4, quietZone: 10 });
    expect(scanWarnings(squat, view(squat).layout).join(" ")).toMatch(/tall/);
    const tiny = code({ width: 5, height: 5 });
    expect(scanWarnings(tiny, view(tiny).layout).join(" ")).toMatch(/at least 7\.25 mm square/);
    const good = code({ symbology: "ean13", value: "590123412345", width: 38.6, height: 22, quietZone: 11 });
    expect(scanWarnings(good, view(good).layout)).toEqual([]);
    expect(scanWarnings(code(), view(code()).layout)).toEqual([]);
  });

  it("remembers what it has encoded", () => {
    expect(encodeBarcode("qr", "same value", "M")).toBe(encodeBarcode("qr", "same value", "M"));
    expect(encodeBarcode("qr", "same value", "H")).not.toBe(encodeBarcode("qr", "same value", "M"));
    expect(encodeBarcode("qr", "")).toMatchObject({ ok: false });
  });

  it("lays every kind out at its default size without a warning", () => {
    for (const def of SYMBOLOGIES) {
      const el = code({ symbology: def.id, value: def.sample, quietZone: def.minQuiet, ...def.size });
      const v = view(el);
      expect([def.id, scanWarnings(el, v.layout)]).toEqual([def.id, []]);
      expect(symbolWidth(el, def.sample)).toEqual({ ok: true, modules: v.layout.modules.across });
    }
  });
});

describe("changing kind and stored layers", () => {
  it("swaps a square for a strip about the same centre, with the new kind's quiet zone", () => {
    const qr = code({ name: "QR Code", value: "https://example.com", lockAspect: true });
    const patch = symbologyPatch(qr, "ean13", { width: 100, height: 60 });
    expect(patch).toMatchObject({ symbology: "ean13", quietZone: 11, name: "EAN-13", value: "590123412345", width: 38.6, height: 22, lockAspect: undefined });
    expect(patch.x! + patch.width! / 2).toBeCloseTo(70);
    // A value and name of the user's own are kept, and two linear kinds keep the box.
    const mine = code({ symbology: "code128", name: "SKU", value: "4006381333931", width: 50, height: 15, quietZone: 12 });
    expect(symbologyPatch(mine, "ean13", { width: 100, height: 60 })).toEqual({ symbology: "ean13" });
    expect(symbologyPatch(mine, "qr", { width: 100, height: 60 })).toMatchObject({ width: 20, height: 20, lockAspect: true });
  });

  it("reads stored fields defensively", () => {
    expect(normalizeBarcodeFields({})).toEqual({ symbology: "qr", value: "", quietZone: 4 });
    expect(normalizeBarcodeFields({ symbology: "pdf417", value: 5, quietZone: 999, errorLevel: "Z", showText: "no", valueFrom: { kind: "layer" } })).toEqual({ symbology: "qr", value: "", quietZone: 40 });
    expect(normalizeBarcodeFields({ symbology: "code128", value: "A1", quietZone: 12, showText: false, valueFrom: { kind: "serial", prefix: "X", padTo: 99 } })).toEqual({
      symbology: "code128",
      value: "A1",
      quietZone: 12,
      showText: false,
      valueFrom: { kind: "serial", prefix: "X", suffix: "", padTo: 12 },
    });
    expect(normalizeBarcodeFields({ symbology: "ean13" }).quietZone).toBe(11);
  });

  it("round-trips through a saved design", () => {
    const el = code({ errorLevel: "H", valueFrom: { kind: "layer", id: "t" }, lockAspect: true });
    const back = normalizeDesign(JSON.parse(JSON.stringify(design([text("t", "x"), el]))));
    expect(back?.elements[1]).toEqual(el);
  });
});

describe("a print run's codes", () => {
  it("passes a run whose codes all encode", () => {
    const d = design([serial("sn"), code({ valueFrom: { kind: "layer", id: "sn" } })]);
    expect(checkRun(d, { startNumber: 1, count: 500, gap: 2 })).toEqual({ checked: 500, invalid: 0, fine: 0, first: null });
    // A typed code is the same on every label: checked once.
    expect(checkRun(design([code()]), { startNumber: 1, count: 500, gap: 2 }).checked).toBe(1);
    expect(checkRun(design([text("t", "x")]), { startNumber: 1, count: 5, gap: 2 }).checked).toBe(0);
  });

  it("finds the labels where a tied EAN-13 stops being twelve digits", () => {
    const ean = code({ name: "EAN", symbology: "ean13", width: 38.6, height: 22, quietZone: 11, valueFrom: { kind: "serial", prefix: "59012341", suffix: "", padTo: 4 } });
    // 9998, 9999 are fine; 10000 makes thirteen digits with the wrong check digit.
    const r = checkRun(design([ean]), { startNumber: 9998, count: 4, gap: 2 });
    expect(r).toMatchObject({ checked: 4, invalid: 2, fine: 0 });
    expect(r.first).toMatchObject({ number: 10000, layer: "EAN" });
  });

  it("finds the rows of a CSV a Code 128 can't hold", () => {
    const d = design([text("t", "x"), code({ name: "SKU", symbology: "code128", width: 60, height: 14, quietZone: 10, valueFrom: { kind: "layer", id: "t" } })]);
    const print = { startNumber: 1, count: 1, gap: 2, data: { fileName: "f.csv", designId: "d1", columns: ["sku"], rows: [["A-1"], ["Crème"], ["B-2"], [""]], mapping: { t: 0 } } };
    const r = checkRun(d, print);
    expect(r).toMatchObject({ checked: 4, invalid: 2 });
    expect(r.first).toMatchObject({ number: 2, layer: "SKU" });
  });

  it("finds the labels where a longer value makes the code too fine", () => {
    // 10 mm square: version 1 is 0.34 mm a module; a longer value needs version 3 (0.27 mm) — still fine; version 5 isn't.
    const d = design([text("t", "x"), code({ width: 8, height: 8, valueFrom: { kind: "layer", id: "t" } })]);
    const print = { startNumber: 1, count: 1, gap: 2, data: { fileName: "f.csv", designId: "d1", columns: ["v"], rows: [["short"], ["x".repeat(90)]], mapping: { t: 0 } } };
    const r = checkRun(d, print);
    expect(r).toMatchObject({ checked: 2, invalid: 0, fine: 1 });
    expect(r.first?.number).toBe(2);
    expect(r.first?.message).toMatch(/finer than the 0\.25 mm QR Code scans at/);
  });
});

describe("staying vector on paper", () => {
  const gray = { colorMode: { model: "grayscale" as const, depth: 8 as const } };

  it("prints as vectors by default, and in Grayscale mode when nothing touches the code", () => {
    const d = design([text("t", "x"), code()]);
    expect(pictureReason(d, d.elements[1] as BarcodeElement)).toBeNull();
    expect(liftedBarcodes(d).size).toBe(0);
    const g = design([text("t", "x"), code()], gray);
    expect([...liftedBarcodes(g)]).toEqual(["code"]);
    expect(pictureReason(g, g.elements[1] as BarcodeElement)).toBeNull();
  });

  it("stays in the grey picture when lifting it would change what covers what", () => {
    // A layer above that overlaps the code.
    const covered = design([code(), text("logo", "x", { x: 65, y: 15, width: 5, height: 5 })], gray);
    expect(liftedBarcodes(covered).size).toBe(0);
    expect(pictureReason(covered, covered.elements[0] as BarcodeElement)).toMatch(/Grayscale/);
    // A layer above that doesn't touch it, or a layer beneath it, is no obstacle.
    const clear = design([text("under", "x", { x: 55, y: 5, width: 40, height: 40 }), code(), text("aside", "x", { x: 0, y: 0, width: 20, height: 5 })], gray);
    expect([...liftedBarcodes(clear)]).toEqual(["code"]);
    // Hidden layers cover nothing.
    const hidden = design([code(), text("logo", "x", { x: 65, y: 15, width: 5, height: 5, visible: false })], gray);
    expect(liftedBarcodes(hidden).size).toBe(1);
    // Its own transparency or blend mode would show the grey beneath differently.
    expect(liftedBarcodes(design([code({ opacity: 50 })], gray)).size).toBe(0);
    expect(liftedBarcodes(design([code({ layerStyle: { blendMode: "multiply" } })], gray)).size).toBe(0);
  });

  it("says what turns a code into a picture", () => {
    const adj = { id: "adj", type: "adjustment", name: "Levels", x: 0, y: 0, width: 100, height: 60, rotation: 0, visible: true, adjustment: { kind: "brightnessContrast", brightness: 10, contrast: 0, legacy: false } } as LabelElement;
    const under = design([code(), adj]);
    expect(pictureReason(under, under.elements[0] as BarcodeElement)).toMatch(/adjustment layer “Levels” above it/);
    // An adjustment beneath the code doesn't reach it; nor does a hidden one, or one clipped to another layer.
    const over = design([adj, code()]);
    expect(pictureReason(over, over.elements[1] as BarcodeElement)).toBeNull();
    const off = design([code(), { ...adj, visible: false }]);
    expect(pictureReason(off, off.elements[0] as BarcodeElement)).toBeNull();
    const clipped = design([code(), text("t", "x"), { ...adj, clip: true } as LabelElement]);
    expect(pictureReason(clipped, clipped.elements[0] as BarcodeElement)).toBeNull();
    const styled = design([code({ layerStyle: { colorOverlay: { enabled: true, color: "#ff0000", opacity: 100, blendMode: "normal" } } })]);
    expect(pictureReason(styled, styled.elements[0] as BarcodeElement)).toBe("its layer style");
    // A blend mode or opacity alone stays vector.
    const blended = design([code({ opacity: 60, layerStyle: { blendMode: "multiply" } })]);
    expect(pictureReason(blended, blended.elements[0] as BarcodeElement)).toBeNull();
  });
});
