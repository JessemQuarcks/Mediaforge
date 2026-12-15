import { afterEach, describe, expect, it } from "vitest";
import { getFormatLocale, setLocale } from "./index";
import { decimalMark, fixed, formatCount, formatDate, formatNumber, formatTime, numberText, parseNumber } from "./format";

afterEach(() => setLocale("auto", { remember: false }));

describe("numbers", () => {
  it("are written with the locale's decimal mark and otherwise as they are", async () => {
    expect([decimalMark(), numberText(12.5), numberText(1234), fixed(2, 1), fixed(12.345, 2), formatNumber(12.3456), formatNumber(12.5, 0), formatNumber(7)]).toEqual([".", "12.5", "1234", "2.0", "12.35", "12.346", "13", "7"]);
    await setLocale("de");
    expect([decimalMark(), numberText(12.5), numberText(1234), fixed(2, 1), fixed(12.345, 2), formatNumber(12.3456), formatNumber(12.5, 0), formatNumber(7)]).toEqual([",", "12,5", "1234", "2,0", "12,35", "12,346", "13", "7"]);
    expect(numberText(-0.25)).toBe("-0,25");
  });

  it("are grouped only as quantities", async () => {
    expect(formatCount(12500)).toBe("12,500");
    await setLocale("de");
    expect(formatCount(12500)).toBe("12.500");
  });

  it("are read back with either mark", async () => {
    const read = (texts: string[]) => texts.map(parseNumber);
    expect(read(["12.5", "12", " 7 ", "-3.25", ".5", "5.", "1,234.5", "1,234", "1e3", "−4"])).toEqual([12.5, 12, 7, -3.25, 0.5, 5, 1234.5, 1234, 1000, -4]);
    expect(read(["", "abc", "12,5", "1,23", "1.2.3", "12 mm", "--1", "1,2,3"]).every(Number.isNaN)).toBe(true);
    await setLocale("de");
    // A comma is the decimal mark; a point may be one too, unless it reads as thousands.
    expect(read(["12,5", "12.5", "12", "0,25", ",5", "1.234,5", "1.234", "1.234.567", "1.5", "-3,25", "1 234,5", "1’234,5"])).toEqual([12.5, 12.5, 12, 0.25, 0.5, 1234.5, 1234, 1234567, 1.5, -3.25, 1234.5, 1234.5]);
    expect(read(["", "abc", "1,2,3", "12,5,", "1.2.3", "12 mm"]).every(Number.isNaN)).toBe(true);
  });

  it("round-trip through text in either language", async () => {
    for (const locale of ["en", "de"] as const) {
      await setLocale(locale, { remember: false });
      for (const n of [0, 1, -1, 0.1, 12.5, 62.125, 1234.5, 0.001, 99999]) expect(parseNumber(numberText(n)), `${n} in ${locale}`).toBe(n);
    }
  });
});

describe("dates and times", () => {
  const at = new Date(2026, 11, 8, 14, 5, 9);
  it("follow the editor's language, not whatever the browser defaults to", async () => {
    expect(formatDate(at, { year: true })).toMatch(/Dec/);
    expect(formatDate(at)).toMatch(/^(8 Dec|Dec 8)$/);
    expect(formatTime(at)).toMatch(/05/);
    expect(formatTime(at, { seconds: true })).toMatch(/05.09/);
    await setLocale("de");
    expect(getFormatLocale()).toBe("de");
    expect(formatDate(at, { year: true })).toBe("8. Dez. 2026");
    expect(formatDate(at)).toBe("8. Dez.");
    expect(formatTime(at)).toBe("14:05");
    expect(formatTime(at, { seconds: true })).toBe("14:05:09");
  });
});
