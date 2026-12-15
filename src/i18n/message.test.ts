import { describe, expect, it } from "vitest";
import type { MessageLocale } from "./message";
import { MessageSyntaxError, compileMessage, escapeMessage, messageArguments, pluralOptions } from "./message";

const english: MessageLocale = { plural: (n) => new Intl.PluralRules("en").select(n), number: (n) => String(n) };
const german: MessageLocale = { plural: (n) => new Intl.PluralRules("de").select(n), number: (n) => String(n).replace(".", ",") };
const polish: MessageLocale = { plural: (n) => new Intl.PluralRules("pl").select(n), number: (n) => String(n).replace(".", ",") };
const say = (source: string, params?: Record<string, string | number | boolean | null | undefined>, locale = english) => compileMessage(source)(params, locale);

describe("a message", () => {
  it("is itself when it has nothing to fill in", () => {
    expect(say("Save project…")).toBe("Save project…");
    expect(say("It can't be undone.")).toBe("It can't be undone.");
    expect(say("")).toBe("");
  });

  it("fills in its values, wherever the translation puts them", () => {
    expect(say("Exported {file} ({size}).", { file: "Jar.png", size: "25 KB" })).toBe("Exported Jar.png (25 KB).");
    expect(say("{size}: „{file}“ exportiert.", { file: "Jar.png", size: "25 KB" })).toBe("25 KB: „Jar.png“ exportiert.");
    expect(say("{ name } and {name}", { name: "A" })).toBe("A and A");
  });

  it("writes a number with the locale's decimal mark, and nothing else done to it", () => {
    expect(say("{width} × {height} mm", { width: 62.5, height: 30 })).toBe("62.5 × 30 mm");
    expect(say("{width} × {height} mm", { width: 62.5, height: 30 }, german)).toBe("62,5 × 30 mm");
    expect(say("{n}", { n: 12345.678 }, german)).toBe("12345,678");
    // Text that happens to hold a point is text.
    expect(say("Version {v}", { v: "2.1" }, german)).toBe("Version 2.1");
  });

  it("shows the name of a value it was never given, and nothing for one given as nothing", () => {
    expect(say("Hello {name}", {})).toBe("Hello {name}");
    expect(say("Hello {name}")).toBe("Hello {name}");
    expect(say("Hello {name}.", { name: undefined })).toBe("Hello .");
    expect(say("Hello {name}.", { name: null })).toBe("Hello .");
    expect(say("{on}", { on: false })).toBe("false");
  });

  it("chooses a plural by the locale's rules, and an exact number first", () => {
    const layers = "{count, plural, =0 {No layers} one {{count} layer} other {{count} layers}}";
    expect([0, 1, 2, 11].map((count) => say(layers, { count }))).toEqual(["No layers", "1 layer", "2 layers", "11 layers"]);
    // Polish has four forms; the message names them and the locale picks.
    const warstwy = "{count, plural, one {{count} warstwa} few {{count} warstwy} many {{count} warstw} other {{count} warstwy}}";
    expect([1, 2, 5, 22, 25].map((count) => say(warstwy, { count }, polish))).toEqual(["1 warstwa", "2 warstwy", "5 warstw", "22 warstwy", "25 warstw"]);
    // A category the message doesn't spell out is its "other".
    expect(say("{count, plural, other {{count} px}}", { count: 1 })).toBe("1 px");
  });

  it("chooses by a value: a word, or yes and no", () => {
    const fill = "{contents, select, color {Fill with {color}} pattern {Fill with a pattern} other {Fill with {contents}}}";
    expect(say(fill, { contents: "color", color: "#ff0000" })).toBe("Fill with #ff0000");
    expect(say(fill, { contents: "pattern" })).toBe("Fill with a pattern");
    expect(say(fill, { contents: "white" })).toBe("Fill with white");
    const kept = "{keep, select, true {Kept} other {Dropped}}";
    expect([true, false, undefined].map((keep) => say(kept, { keep }))).toEqual(["Kept", "Dropped", "Dropped"]);
  });

  it("nests one choice inside another, each variant a whole phrase", () => {
    const m = "{count, plural, one {{linked, select, true {{count} linked layer} other {{count} layer}}} other {{linked, select, true {{count} linked layers} other {{count} layers}}}}";
    expect(say(m, { count: 1, linked: true })).toBe("1 linked layer");
    expect(say(m, { count: 3, linked: false })).toBe("3 layers");
  });

  it("takes quoted braces as text, and an apostrophe as an apostrophe", () => {
    expect(say("Use '{'column'}' for {name}", { name: "A" })).toBe("Use {column} for A");
    expect(say("It''s {n}", { n: 1 })).toBe("It's 1");
    expect(say("Don't {verb}", { verb: "panic" })).toBe("Don't panic");
    for (const text of ["{braces} and 'quotes'", "a '{' b", "it's", "''", "x '}", "{count, plural, one {a} other {b}}"]) {
      expect(say(escapeMessage(text), { braces: "!", count: 1 })).toBe(text);
    }
  });

  it("refuses what it can't read, saying where", () => {
    for (const bad of ["{", "{name", "a } b", "{n, plural, one {x}}", "{n, plural, one {x} other {y}", "{n, number}", "{n, select}", "{, select, other {x}}"]) {
      expect(() => compileMessage(bad), bad).toThrow(MessageSyntaxError);
    }
    expect(() => compileMessage("{n, plural, one {x}}")).toThrow(/needs an “other”/);
  });

  it("says what it fills in, for checking a translation against its original", () => {
    expect(messageArguments("Plain")).toEqual({});
    expect(messageArguments("{count, plural, one {{name} has {count} layer} other {{name} has {count} layers}} {tail}")).toEqual({ count: "plural", name: "value", tail: "value" });
    expect(messageArguments("{a, select, true {{b}} other {x}}")).toEqual({ a: "select", b: "value" });
    expect(pluralOptions("{count, plural, =0 {none} one {one} other {{n, plural, other {x}}}}")).toEqual({ count: ["=0", "one", "other"], n: ["other"] });
  });
});
