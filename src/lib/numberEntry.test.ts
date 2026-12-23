import { describe, expect, it } from "vitest";
import type { NumberRules } from "./numberEntry";
import { canBecomeNumber, fit, highestOf, lowestOf, numberInPaste, readTyped, settle, stepFrom, stepSizeOf, wouldAdjust } from "./numberEntry";

const size: NumberRules = { min: 0, max: 500, step: 0.1, integer: false, minExclusive: true };
const percent: NumberRules = { min: 0, max: 100, step: 1, integer: true };
const offset: NumberRules = { min: -200, max: 200, step: 0.5, integer: false };

describe("what can be typed", () => {
  it("takes only what could become a number in the field", () => {
    for (const ok of ["", "1", "12", "12.", "12.5", ".5", "0"]) expect(canBecomeNumber(ok, size)).toBe(true);
    for (const bad of ["a", "12a", "1e3", "1.2.3", " 12", "12 ", "+3", "-1", "--", "12,5", "Infinity", "NaN", "0x10"]) expect(canBecomeNumber(bad, size)).toBe(false);
  });

  it("takes a minus only where the range goes below zero, and a point only where it isn't whole numbers", () => {
    expect(canBecomeNumber("-", offset)).toBe(true);
    expect(canBecomeNumber("-12.5", offset)).toBe(true);
    expect(canBecomeNumber("1-", offset)).toBe(false);
    expect(canBecomeNumber("12.", percent)).toBe(false);
    expect(canBecomeNumber("-1", percent)).toBe(false);
  });

  it("takes a comma as the decimal mark where the language writes one, and a point too", () => {
    expect(canBecomeNumber("12,5", size, ",")).toBe(true);
    expect(canBecomeNumber("12.5", size, ",")).toBe(true);
    expect(canBecomeNumber("12,5,1", size, ",")).toBe(false);
    expect(readTyped("12,5", ",")).toBe(12.5);
    expect(readTyped("12.5", ",")).toBe(12.5);
    // A German thousands point, as the Languages section of the README promises.
    expect(readTyped("1.234", ",")).toBe(1234);
    expect(readTyped("1.234", ".")).toBe(1.234);
  });

  it("refuses absurd lengths", () => {
    expect(canBecomeNumber("1".repeat(25), size)).toBe(false);
  });
});

describe("what is committed", () => {
  it("clamps into range, and keeps a size above zero", () => {
    expect(lowestOf(size)).toBe(0.1);
    expect(settle("9000", 10, size)).toBe(500);
    expect(settle("0", 10, size)).toBe(0.1);
    expect(settle("-5", 10, offset)).toBe(-5);
    expect(settle("-500", 10, offset)).toBe(-200);
    expect(settle("12.5", 10, size)).toBe(12.5);
    // Above an exclusive minimum is fine, however close.
    expect(settle("0.05", 10, size)).toBe(0.05);
    expect(settle("0.5", 10, { ...size, step: 1 })).toBe(0.5);
  });

  it("rounds a whole-number field", () => {
    expect(settle("49.6", 10, { ...percent })).toBe(50);
    expect(fit(33.4, percent)).toBe(33);
  });

  it("puts the value back when what was typed isn't a number", () => {
    for (const nothing of ["", "-", ".", "-."]) expect(settle(nothing, 42, offset)).toBe(42);
  });

  it("says before Enter when it will set something else", () => {
    expect(wouldAdjust("9000", size)).toEqual({ to: 500, why: "max" });
    expect(wouldAdjust("0", size)).toEqual({ to: 0.1, why: "min" });
    expect(wouldAdjust("49.6", { ...percent, integer: true })).toEqual({ to: 50, why: "whole" });
    expect(wouldAdjust("12", size)).toBeNull();
    expect(wouldAdjust("-", offset)).toBeNull();
  });

  it("never lets a range turn upside down", () => {
    expect(highestOf({ min: 10, max: 5, step: 1, integer: true })).toBe(10);
    expect(fit(100, { min: 10, max: 5, step: 1, integer: true })).toBe(10);
  });
});

describe("stepping", () => {
  it("steps by the step, ten with Shift, a tenth with Alt, and stays in range", () => {
    expect(stepFrom(10, 1, "normal", size)).toBe(10.1);
    expect(stepFrom(10, -1, "big", size)).toBe(9);
    expect(stepFrom(10, 1, "small", size)).toBe(10.01);
    expect(stepFrom(499.95, 1, "normal", size)).toBe(500);
    expect(stepFrom(0.15, -1, "big", size)).toBe(0.1);
    expect(stepFrom(99, 1, "big", percent)).toBe(100);
  });

  it("adds up without floating-point noise", () => {
    let v = 0.1;
    for (let i = 0; i < 2; i += 1) v = stepFrom(v, 1, "normal", size);
    expect(v).toBe(0.3);
  });

  it("takes Alt as fine only where there is anything finer than a whole number", () => {
    expect(stepSizeOf({ shiftKey: true, altKey: false }, size)).toBe("big");
    expect(stepSizeOf({ shiftKey: false, altKey: true }, size)).toBe("small");
    expect(stepSizeOf({ shiftKey: false, altKey: true }, percent)).toBe("normal");
  });
});

describe("pasting", () => {
  it("takes the first number in what is pasted", () => {
    expect(numberInPaste("12.5 mm", size)).toBe("12.5");
    expect(numberInPaste("Width: 30", size)).toBe("30");
    expect(numberInPaste("  1 000  ", percent)).toBe("1000");
    expect(numberInPaste("−3,5", offset)).toBe("-3.5");
    expect(numberInPaste("12.5", size, ",")).toBe("12,5");
    expect(numberInPaste("hello", size)).toBeNull();
  });

  it("fits what is pasted to the kind of number the field holds", () => {
    expect(numberInPaste("49.6%", percent)).toBe("50");
    expect(numberInPaste("-20", percent)).toBe("0");
  });
});
