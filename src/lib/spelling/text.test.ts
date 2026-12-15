import { describe, expect, it } from "vitest";
import type { LabelDesign, LabelElement, NumberElement, TextElement } from "../../types";
import { DEFAULT_TYPOGRAPHY } from "../defaults";
import type { SpellContext } from "./text";
import {
  defaultLanguage,
  editDistance,
  issueContext,
  issueFrom,
  layerTokens,
  lookupsOf,
  matchCase,
  mergeSuggestions,
  nearCustomWords,
  normalizeSpelling,
  replaceEverywhere,
  replaceIssue,
  spellLayersInOrder,
  spellReport,
  spellSettingsOf,
  tokenize,
  withSpelling,
  wordKey,
} from "./text";

const words = (text: string) => tokenize(text).map((t) => t.word);

const text = (id: string, t: string, x = 0, y = 0): TextElement => ({
  id,
  type: "text",
  name: id,
  x,
  y,
  width: 50,
  height: 10,
  rotation: 0,
  visible: true,
  text: t,
  typography: { ...DEFAULT_TYPOGRAPHY },
});

const serial = (id: string, prefix: string, suffix: string, x = 0, y = 0): NumberElement => ({
  id,
  type: "number",
  name: id,
  x,
  y,
  width: 30,
  height: 8,
  rotation: 0,
  visible: true,
  prefix,
  suffix,
  padTo: 4,
  typography: { ...DEFAULT_TYPOGRAPHY },
});

const design = (elements: LabelElement[], extra: Partial<LabelDesign> = {}): LabelDesign => ({
  id: "d1",
  name: "Test",
  width: 100,
  height: 60,
  unit: "mm",
  background: "#ffffff",
  border: { style: "none", width: 0, color: "#000000", radius: 0 },
  elements,
  ...extra,
});

/** A tiny dictionary: these words are right, everything else is wrong. */
const RIGHT = new Set(["raw", "honey", "from", "the", "hills", "of", "organic", "batch", "best", "before", "don't", "acme", "mail", "well", "known", "café"]);
const ctx = (extra: Partial<SpellContext> = {}): SpellContext => ({
  verdict: (w) => RIGHT.has(w.toLowerCase()),
  accepted: () => false,
  ignoreUppercase: false,
  ...extra,
});

describe("reading words", () => {
  it("finds words, with apostrophes and accents inside them", () => {
    expect(words("Raw honey, from the hills! Don't wait — it's café-fresh.")).toEqual(["Raw", "honey", "from", "the", "hills", "Don't", "wait", "it's", "café", "fresh"]);
    expect(words("l’eau aujourd'hui")).toEqual(["l’eau", "aujourd'hui"]);
  });

  it("checks hyphenated words part by part, and leaves single letters alone", () => {
    expect(words("well-known e-mail A-grade")).toEqual(["well", "known", "mail", "grade"]);
  });

  it("leaves codes, sizes, weights and addresses alone", () => {
    expect(words("500g jars, 10% off, SKU-A12, batch 0042")).toEqual(["jars", "off", "batch"]);
    expect(words("Visit www.acme.co, https://acme.com/shop or hello@acme.co today")).toEqual(["Visit", "or", "today"]);
    expect(words("acme.com")).toEqual([]);
  });

  it("gives every word's place in the text, so it can be replaced exactly", () => {
    const t = "from teh hills";
    const [, teh] = tokenize(t);
    expect(t.slice(teh.start, teh.end)).toBe("teh");
  });

  it("reads a serial number's prefix then its suffix, numbering the words through both", () => {
    expect(layerTokens(serial("n", "Bacth No. ", " best before")).map((t) => [t.field, t.word, t.ordinal])).toEqual([
      ["prefix", "Bacth", 0],
      ["prefix", "No", 1],
      ["suffix", "best", 2],
      ["suffix", "before", 3],
    ]);
  });
});

describe("finding what is wrong", () => {
  it("flags words the dictionary doesn't know, in layer order down the label", () => {
    const d = design([text("low", "Orgnic honey", 0, 40), text("top", "Raw honey from teh hills", 0, 5), serial("n", "Bacth ", "", 60, 40)]);
    const { issues, pending } = spellReport(d, ctx());
    expect(pending).toEqual([]);
    expect(issues.map((i) => [i.elementId, i.word, i.field, i.rank])).toEqual([
      ["top", "teh", "text", 0],
      ["low", "Orgnic", "text", 1],
      ["n", "Bacth", "prefix", 2],
    ]);
  });

  it("orders layers by rows: down the label, then across a row", () => {
    const d = design([text("right", "a", 60, 10), text("below", "a", 0, 30), text("left", "a", 0, 11)]);
    expect(spellLayersInOrder(d).map((e) => e.id)).toEqual(["left", "right", "below"]);
  });

  it("waits for the dictionary on words it hasn't been asked about", () => {
    const known = new Map([["honey", true]]);
    const r = spellReport(design([text("t", "honey Orgnic Orgnic")]), ctx({ verdict: (w) => known.get(w) }));
    expect(r.issues).toEqual([]);
    expect(r.pending).toEqual(["Orgnic"]);
    expect(lookupsOf(design([text("t", "honey Acme's")]))).toEqual(["honey", "Acme's", "Acme"]);
  });

  it("passes a possessive of a known word", () => {
    expect(spellReport(design([text("t", "Acme's honey")]), ctx()).issues).toEqual([]);
  });

  it("never flags the custom dictionary or the design's ignored words, whatever their case", () => {
    const accepted = (k: string) => k === "orgnic" || k === "bacth";
    expect(spellReport(design([text("t", "ORGNIC Orgnic orgnic"), serial("n", "BACTH ", "")]), ctx({ accepted })).issues).toEqual([]);
  });

  it("can leave words in capitals alone", () => {
    const d = design([text("t", "XYZQ blends Orgnic")]);
    expect(spellReport(d, ctx()).issues.map((i) => i.word)).toEqual(["XYZQ", "blends", "Orgnic"]);
    expect(spellReport(d, ctx({ ignoreUppercase: true })).issues.map((i) => i.word)).toEqual(["blends", "Orgnic"]);
  });

  it("finds the next issue from a place in the walk", () => {
    const { issues } = spellReport(design([text("a", "teh Orgnic", 0, 0), text("b", "Bacth", 0, 20)]), ctx());
    expect(issueFrom(issues, { rank: 0, ordinal: 1 })?.word).toBe("Orgnic");
    expect(issueFrom(issues, { rank: 0, ordinal: 2 })?.word).toBe("Bacth");
    expect(issueFrom(issues, { rank: 1, ordinal: 1 })).toBeNull();
  });

  it("shows a few words either side", () => {
    const d = design([text("t", "A long line of raw wildflower honey from teh hills of the valley far away")]);
    const [issue] = spellReport(d, ctx({ verdict: (w) => w !== "teh" })).issues;
    expect(issueContext(d, issue, 12)).toEqual({ before: "…honey from ", word: "teh", after: " hills of th…" });
  });
});

describe("fixing", () => {
  it("replaces one word where it is, in a text layer or a serial number's prefix", () => {
    const d = design([text("t", "from teh hills teh end"), serial("n", "Bacth ", "")]);
    const [teh, , bacth] = spellReport(d, ctx({ verdict: (w) => !["teh", "Bacth"].includes(w) })).issues;
    const fixed = replaceIssue(d, teh, "the")!;
    expect((fixed.elements[0] as TextElement).text).toBe("from the hills teh end");
    expect((replaceIssue(d, bacth, "Batch")!.elements[1] as NumberElement).prefix).toBe("Batch ");
    // The word has moved on since: nothing happens.
    expect(replaceIssue(fixed, teh, "the")).toBeNull();
  });

  it("replaces every occurrence in every layer, each in its own capitals", () => {
    const d = design([text("a", "Teh hills, teh valley. TEH END"), serial("n", "teh ", " teh"), text("b", "nothing here")]);
    const out = replaceEverywhere(d, "teh", "the");
    expect(out.count).toBe(5);
    expect((out.design.elements[0] as TextElement).text).toBe("The hills, the valley. THE END");
    expect(out.design.elements[1]).toMatchObject({ prefix: "the ", suffix: " the" });
    // Untouched layers are the same objects.
    expect(out.design.elements[2]).toBe(d.elements[2]);
    expect(replaceEverywhere(d, "absent", "x").design).toBe(d);
  });

  it("matches the case of the word it replaces", () => {
    expect(matchCase("teh", "the")).toBe("the");
    expect(matchCase("Teh", "the")).toBe("The");
    expect(matchCase("TEH", "the")).toBe("THE");
    // A word with capitals of its own keeps them…
    expect(matchCase("Iphone", "iPhone")).toBe("iPhone");
    expect(matchCase("mcdonald", "McDonald")).toBe("McDonald");
    // …unless the original was all capitals.
    expect(matchCase("IPHONE", "iPhone")).toBe("IPHONE");
  });
});

describe("suggestions", () => {
  it("puts close custom dictionary words first, then the dictionary's in the word's case, without repeats", () => {
    expect(nearCustomWords("Acmee", ["Acme", "Zephyr", "Acmed Ltd"])).toEqual(["Acme"]);
    expect(mergeSuggestions("Acmee", ["acme", "acmes", "Aimee"], ["Acme"])).toEqual(["Acme", "Acmes", "Aimee"]);
    expect(mergeSuggestions("teh", ["the", "teh", "ten"], [])).toEqual(["the", "ten"]);
  });

  it("counts edits, a swap of neighbours as one", () => {
    expect(editDistance("teh", "the")).toBe(1);
    expect(editDistance("honey", "hony")).toBe(1);
    expect(editDistance("kitten", "sitting")).toBe(3);
  });
});

describe("settings", () => {
  it("are on, in the browser's language, until a design says otherwise", () => {
    expect(spellSettingsOf(design([]), "en-GB")).toEqual({ enabled: true, language: "en-GB", ignored: [] });
    const d = withSpelling(design([]), { enabled: false, language: "fr" });
    expect(spellSettingsOf(d, "en-US")).toMatchObject({ enabled: false, language: "fr" });
    expect("ignored" in withSpelling(d, { ignored: [] }).spelling!).toBe(false);
  });

  it("pick a dictionary for the browser's language, or English (US)", () => {
    expect(defaultLanguage("en-GB")).toBe("en-GB");
    expect(defaultLanguage("en-AU")).toBe("en-GB");
    expect(defaultLanguage("fr-CA")).toBe("fr");
    expect(defaultLanguage("de-DE")).toBe("en-US");
    expect(defaultLanguage("")).toBe("en-US");
  });

  it("are read back defensively", () => {
    expect(normalizeSpelling({ enabled: false, language: "fr", ignored: ["Acme", "acme", "two words", 7, ""] })).toEqual({ enabled: false, language: "fr", ignored: ["acme"] });
    expect(normalizeSpelling({ language: "klingon", enabled: "yes" })).toBeNull();
    expect(normalizeSpelling(null)).toBeNull();
    expect(wordKey("L’Eau")).toBe("l'eau");
  });
});
