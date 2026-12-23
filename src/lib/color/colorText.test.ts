import { describe, expect, it } from "vitest";
import { parseColorText } from "./colorText";

/** What a colour field accepts as typed or pasted, and what it turns away (and why). */

describe("parseColorText: accepted", () => {
  it.each([
    // Hex: 3 or 6 digits, with or without "#", any case.
    ["#1D4ED8", "#1d4ed8"],
    ["#1d4ed8", "#1d4ed8"],
    ["1d4ed8", "#1d4ed8"],
    ["1D4ED8", "#1d4ed8"],
    ["#fff", "#ffffff"],
    ["FFF", "#ffffff"],
    ["#AbC", "#aabbcc"],
    ["123", "#112233"],
    ["123456", "#123456"],
    // Stray whitespace: around it, inside it, tabs and newlines from a paste.
    ["  #1d4ed8  ", "#1d4ed8"],
    ["\t#1D4ED8\n", "#1d4ed8"],
    ["# 1d 4e d8", "#1d4ed8"],
    ["ff 00 00", "#ff0000"],
    // As code and design tools write it.
    ["0xFF0000", "#ff0000"],
    ["#1d4ed8ff", "#1d4ed8"],
    ["'#ff0000'", "#ff0000"],
    ['"#FF0000";', "#ff0000"],
    ["`fff`", "#ffffff"],
    ["#ff0000;", "#ff0000"],
  ])("hex %j → %s", (text, hex) => {
    expect(parseColorText(text)).toEqual({ ok: true, hex });
  });

  it.each([
    ["rgb(29, 78, 216)", "#1d4ed8"],
    ["rgb(29,78,216)", "#1d4ed8"],
    ["RGB(29, 78, 216)", "#1d4ed8"],
    ["rgb( 29 , 78 , 216 )", "#1d4ed8"],
    ["rgb(29 78 216)", "#1d4ed8"],
    ["rgba(29, 78, 216, 1)", "#1d4ed8"],
    ["rgba(29, 78, 216, 100%)", "#1d4ed8"],
    ["rgb(29 78 216 / 1)", "#1d4ed8"],
    ["rgb(29 78 216 / 100%)", "#1d4ed8"],
    ["rgb(0%, 50%, 100%)", "#0080ff"],
    ["rgb(127.5, 0, 0)", "#800000"],
    ["rgb(0, 0, 0)", "#000000"],
    ["rgb(255, 255, 255)", "#ffffff"],
    // Just the three numbers, as many tools copy them.
    ["29, 78, 216", "#1d4ed8"],
    ["29,78,216", "#1d4ed8"],
    ["29 78 216", "#1d4ed8"],
    ["(29, 78, 216)", "#1d4ed8"],
    ["29, 78, 216, 1", "#1d4ed8"],
    ["  29 , 78 , 216  ", "#1d4ed8"],
  ])("rgb %j → %s", (text, hex) => {
    expect(parseColorText(text)).toEqual({ ok: true, hex });
  });

  it("reads separated digits as RGB numbers, and as hex once there is a #", () => {
    expect(parseColorText("12 34 56")).toEqual({ ok: true, hex: "#0c2238" });
    expect(parseColorText("#12 34 56")).toEqual({ ok: true, hex: "#123456" });
  });
});

describe("parseColorText: turned away", () => {
  it.each([
    "#ff00", // half-typed
    "#ff000",
    "#12345",
    "fffffff",
    "#gggggg",
    "#ff00zz",
    "##fff",
    "#",
    "red",
    "transparent",
    "hsl(0, 100%, 50%)",
    "rgb()",
    "rgb(1, 2)",
    "rgb(1, 2, 3",
    "rgb(1,,2,3)",
    "rgb(1, 2, 3, 4, 5)",
    "rgb(a, b, c)",
    "rgba(0, 0, 0, 2)",
    "1, 2",
    "1 2 3 4",
    "1e2, 0, 0",
    "rgb(1 2 3 / 1 / 1)",
    "not a colour at all",
  ])("%j as not a colour", (text) => {
    expect(parseColorText(text)).toEqual({ ok: false, problem: "format" });
  });

  it.each(["rgb(256, 0, 0)", "rgb(300, 0, 0)", "rgb(-1, 0, 0)", "rgb(101%, 0%, 0%)", "300, 0, 0", "-5 0 0"])("%j as out of range", (text) => {
    expect(parseColorText(text)).toEqual({ ok: false, problem: "range" });
  });

  it.each(["rgba(0, 0, 0, 0.5)", "rgba(0, 0, 0, 0)", "rgb(0 0 0 / 50%)", "0, 0, 0, 0.2", "#1d4ed880", "#00000000"])("%j as see-through: the field takes solid colours", (text) => {
    expect(parseColorText(text)).toEqual({ ok: false, problem: "transparent" });
  });

  it.each(["", "   ", "\n\t", "''", ";"])("%j as empty", (text) => {
    expect(parseColorText(text)).toEqual({ ok: false, problem: "empty" });
  });

  it("never throws, whatever it is given", () => {
    const junk = ["(", ")", "((((", "rgb(((", "#".repeat(1000), "9".repeat(5000), "\u0000", "💥", "rgb(1, 2, 3)".repeat(50), "0x", "rgb(/)", "/", "%, %, %"];
    for (const text of junk) expect(() => parseColorText(text)).not.toThrow();
    for (const text of junk) expect(parseColorText(text).ok).toBe(false);
  });
});
