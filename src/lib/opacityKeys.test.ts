import { beforeAll, describe, expect, it } from "vitest";
import { DIGIT_PAIR_MS, opacityFromDigits, plainDigit } from "./opacityKeys";
import { breakGesture, currentGesture, digitPair, installGestureTracking } from "./gesture";

/** Opacity from the number keys: what a digit means, alone and as the second of a quick pair. */

const ev = (key: string, over: Partial<Record<"code" | "ctrlKey" | "metaKey" | "altKey" | "shiftKey", string | boolean>> = {}) =>
  ({ key, code: "", ctrlKey: false, metaKey: false, altKey: false, shiftKey: false, ...over }) as Parameters<typeof plainDigit>[0];

describe("opacityFromDigits", () => {
  it("one digit is tens of percent, and 0 is 100%", () => {
    expect([1, 2, 5, 9].map((d) => opacityFromDigits(d))).toEqual([10, 20, 50, 90]);
    expect(opacityFromDigits(0)).toBe(100);
  });

  it("two digits are the exact figure", () => {
    expect(opacityFromDigits(5, 4)).toBe(45);
    expect(opacityFromDigits(7, 0)).toBe(7);
    expect(opacityFromDigits(0, 0)).toBe(0);
    expect(opacityFromDigits(9, 9)).toBe(99);
    expect(opacityFromDigits(0, 5)).toBe(50);
  });
});

describe("plainDigit", () => {
  it("is the digit of a number key pressed on its own, top row or number pad", () => {
    expect(plainDigit(ev("5", { code: "Digit5" }))).toBe("5");
    expect(plainDigit(ev("0", { code: "Numpad0" }))).toBe("0");
    expect(plainDigit(ev("7"))).toBe("7");
  });

  it("goes by the key's place where the layout puts a symbol on the number row", () => {
    expect(plainDigit(ev("(", { code: "Digit5" }))).toBe("5");
  });

  it("is nothing with Ctrl, ⌘, Alt or Shift, or for any other key", () => {
    for (const mod of ["ctrlKey", "metaKey", "altKey", "shiftKey"] as const) expect(plainDigit(ev("5", { code: "Digit5", [mod]: true }))).toBeNull();
    expect(plainDigit(ev("a", { code: "KeyA" }))).toBeNull();
    expect(plainDigit(ev("ArrowUp"))).toBeNull();
    expect(plainDigit(ev("F5", { code: "F5" }))).toBeNull();
  });
});

describe("two digits typed quickly", () => {
  beforeAll(() => installGestureTracking());
  const key = (k: string, init: KeyboardEventInit = {}) => window.dispatchEvent(new KeyboardEvent("keydown", { key: k, bubbles: true, ...init }));
  const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

  it("pair up: the second knows the first, and is the same gesture (one undo step)", () => {
    key("v");
    key("4");
    expect(digitPair()).toBeNull();
    const g = currentGesture().gesture;
    key("5");
    expect(digitPair()).toBe("4");
    expect(currentGesture()).toMatchObject({ gesture: g, run: true });
  });

  it("start over at the third digit", () => {
    key("v");
    key("4");
    key("5");
    const g = currentGesture().gesture;
    key("6");
    expect(digitPair()).toBeNull();
    expect(currentGesture().gesture).toBe(g + 1);
    key("7");
    expect(digitPair()).toBe("6");
  });

  it("don't pair when the second comes too late", async () => {
    key("v");
    key("4");
    const g = currentGesture().gesture;
    await wait(DIGIT_PAIR_MS + 60);
    key("5");
    expect(digitPair()).toBeNull();
    expect(currentGesture().gesture).toBe(g + 1);
  });

  it("don't pair across anything else: another key, a click, an undo, a digit with Ctrl", () => {
    for (const between of [() => key("v"), () => window.dispatchEvent(new Event("pointerdown")), () => window.dispatchEvent(new Event("pointerup")), breakGesture, () => key("5", { ctrlKey: true })]) {
      key("4");
      between();
      window.dispatchEvent(new Event("pointerup"));
      key("5");
      expect(digitPair()).toBeNull();
    }
  });

  it("pair through Shift pressed and let go in between, and ignore a key held down", () => {
    key("v");
    key("4");
    key("4", { repeat: true });
    key("Shift");
    key("5");
    expect(digitPair()).toBe("4");
  });
});
