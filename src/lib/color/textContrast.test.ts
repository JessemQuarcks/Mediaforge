import { describe, expect, it } from "vitest";
import { AA_NORMAL_TEXT, passesNormalText, shownRatio, textContrast } from "./textContrast";

/** Ratios worked out by hand from the WCAG 2 formula, to two decimals rounded down. */
describe("a colour's contrast as text", () => {
  it("is measured against white and against black", () => {
    const shown = (color: string) => {
      const c = textContrast(color)!;
      return [shownRatio(c.onWhite), shownRatio(c.onBlack)];
    };
    expect(shown("#000000")).toEqual([21, 1]);
    expect(shown("#ffffff")).toEqual([1, 21]);
    expect(shown("#767676")).toEqual([4.54, 4.62]);
    expect(shown("#777777")).toEqual([4.47, 4.68]);
    expect(shown("#ff0000")).toEqual([3.99, 5.25]);
    expect(shown("#3b82f6")).toEqual([3.67, 5.7]);
  });

  it("reads any colour the editor takes, and nothing that isn't one", () => {
    expect(textContrast("red")).toEqual(textContrast("#ff0000"));
    expect(textContrast("#f00")).toEqual(textContrast("#ff0000"));
    expect(textContrast("rgb(255 0 0)")).toEqual(textContrast("#ff0000"));
    expect(textContrast("3B82F6")?.hex).toBe("#3b82f6");
    for (const notYet of ["", "#", "#12", "#12345", "transparent", "linear-gradient(red, blue)"]) expect(textContrast(notYet)).toBeNull();
  });
});

describe("pass or fail for normal text", () => {
  it("passes at 4.5:1 and above (WCAG AA)", () => {
    expect(AA_NORMAL_TEXT).toBe(4.5);
    expect(passesNormalText(4.5)).toBe(true);
    expect(passesNormalText(21)).toBe(true);
    expect(passesNormalText(4.49)).toBe(false);
    expect(passesNormalText(1)).toBe(false);
  });

  it("never rounds up into a pass: what is shown and the verdict always agree", () => {
    // #777777 on white is 4.478…: shown as 4.47, not 4.48 or 4.5.
    expect(shownRatio(4.4781)).toBe(4.47);
    expect(shownRatio(4.4999)).toBe(4.49);
    expect(passesNormalText(4.4999)).toBe(false);
    // Floating-point noise isn't a real shortfall: black on white is 21:1, not 20.99.
    expect(shownRatio(20.999999999999996)).toBe(21);
    for (let r = 4.4; r < 4.6; r += 0.0007) expect(passesNormalText(r)).toBe(shownRatio(r) >= 4.5);
  });
});
