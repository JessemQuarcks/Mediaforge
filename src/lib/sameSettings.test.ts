import { describe, expect, it } from "vitest";
import { sameSettings } from "./sameSettings";

/** What a "Reset to defaults" button asks: is there anything to reset? */
describe("sameSettings", () => {
  it("compares what the settings hold, not which object holds them", () => {
    expect(sameSettings({ kind: "blur", radius: 2, on: true }, { on: true, radius: 2, kind: "blur" })).toBe(true);
    expect(sameSettings({ radius: 2 }, { radius: 3 })).toBe(false);
    expect(sameSettings({ mode: "a" }, { mode: "b" })).toBe(false);
    expect(sameSettings({ on: true }, { on: false })).toBe(false);
  });

  it("goes all the way down, through nested settings and lists in order", () => {
    const a = { marks: { crop: true, bleed: 3 }, curve: [[0, 0], [255, 255]] };
    expect(sameSettings(a, { marks: { crop: true, bleed: 3 }, curve: [[0, 0], [255, 255]] })).toBe(true);
    expect(sameSettings(a, { marks: { crop: true, bleed: 2 }, curve: [[0, 0], [255, 255]] })).toBe(false);
    expect(sameSettings(a, { marks: { crop: true, bleed: 3 }, curve: [[255, 255], [0, 0]] })).toBe(false);
    expect(sameSettings(a, { marks: { crop: true, bleed: 3 }, curve: [[0, 0]] })).toBe(false);
    expect(sameSettings([1, 2], { 0: 1, 1: 2 })).toBe(false);
  });

  it("takes an unset key and one set to undefined as the same, but not null or zero", () => {
    expect(sameSettings({ radius: 2 }, { radius: 2, tint: undefined })).toBe(true);
    expect(sameSettings({ radius: 2 }, { radius: 2, tint: null })).toBe(false);
    expect(sameSettings({ radius: 2 }, { radius: 2, tint: 0 })).toBe(false);
    expect(sameSettings(null, {})).toBe(false);
  });

  it("forgives a rounding hair on numbers and nothing more", () => {
    expect(sameSettings({ gamma: 0.1 + 0.2 }, { gamma: 0.3 })).toBe(true);
    expect(sameSettings({ angle: 0 }, { angle: -0 })).toBe(true);
    expect(sameSettings({ gamma: 0.3001 }, { gamma: 0.3 })).toBe(false);
    expect(sameSettings({ n: Number.NaN }, { n: Number.NaN })).toBe(true);
    expect(sameSettings({ n: 1 }, { n: "1" })).toBe(false);
  });

  it("passes over what is not a setting, at every depth", () => {
    expect(sameSettings({ amount: 12, seed: 7 }, { amount: 12, seed: 99 }, ["seed"])).toBe(true);
    expect(sameSettings({ amount: 12, seed: 7 }, { amount: 12, seed: 99 })).toBe(false);
    expect(sameSettings({ grain: { size: 1, seed: 1 } }, { grain: { size: 1, seed: 2 } }, ["seed"])).toBe(true);
    expect(sameSettings({ stops: [{ id: "a", at: 0 }] }, { stops: [{ id: "b", at: 0 }] }, ["id"])).toBe(true);
    expect(sameSettings({ amount: 13, seed: 7 }, { amount: 12, seed: 7 }, ["seed"])).toBe(false);
  });

  it("compares packed number tables item by item", () => {
    expect(sameSettings({ lut: new Uint8Array([1, 2, 3]) }, { lut: new Uint8Array([1, 2, 3]) })).toBe(true);
    expect(sameSettings({ lut: new Uint8Array([1, 2, 3]) }, { lut: new Uint8Array([1, 2, 4]) })).toBe(false);
    expect(sameSettings({ lut: new Uint8Array([1, 2]) }, { lut: [1, 2] })).toBe(false);
  });
});
