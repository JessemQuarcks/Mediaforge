import { beforeAll, describe, expect, it } from "vitest";
import type { TabStop, Typography } from "../../types";
import { DEFAULT_TYPOGRAPHY } from "../defaults";
import { compactTypography, normalizeTabs, normalizeTypography, patchTypography } from "../typography";
import { textBlocks, typographyToCss } from "../textLayout";
import { lineText } from "../vector/textLines";
import { SHY, ensureHyphenation, hyphenateText, loadHyphenation } from "./hyphenate";
import { DEFAULT_TAB, layoutTabs, nextStop } from "./tabs";

const type = (patch: Partial<Typography> = {}): Typography => ({ ...DEFAULT_TYPOGRAPHY, ...patch });
const shown = (s: string) => s.split(SHY).join("-");

describe("reading paragraph settings back", () => {
  it("keeps the last line's alignment only in a justified paragraph", () => {
    expect(normalizeTypography({ ...type(), align: "justify", alignLast: "center" }).alignLast).toBe("center");
    expect(normalizeTypography({ ...type(), align: "left", alignLast: "center" })).not.toHaveProperty("alignLast");
    expect(normalizeTypography({ ...type(), align: "justify", alignLast: "middle" })).not.toHaveProperty("alignLast");
    // Changing a paragraph to ragged drops it too.
    expect(patchTypography(type({ align: "justify", alignLast: "justify" }), { align: "right" })).not.toHaveProperty("alignLast");
  });

  it("stores word spacing, hyphenation and language only where they differ from what unset means", () => {
    const t = normalizeTypography({ ...type(), wordSpacing: 100, hyphenMinWord: 6, hyphenBefore: 2, hyphenAfter: 3, language: "en-US", hyphenate: false, hyphenSkipCaps: false });
    for (const key of ["wordSpacing", "hyphenMinWord", "hyphenBefore", "hyphenAfter", "language", "hyphenate", "hyphenSkipCaps"]) expect(t).not.toHaveProperty(key);
    const u = normalizeTypography({ ...type(), wordSpacing: 1000, hyphenMinWord: 1, hyphenBefore: 3.4, language: "de", hyphenate: true, hyphenSkipCaps: true });
    expect(u).toMatchObject({ wordSpacing: 300, hyphenMinWord: 2, hyphenBefore: 3, language: "de", hyphenate: true, hyphenSkipCaps: true });
    expect(normalizeTypography({ ...type(), language: "klingon" })).not.toHaveProperty("language");
    // An untouched typography is exactly what it was.
    expect(compactTypography(type())).toEqual(type());
  });

  it("reads tab stops back in order, apart, with their leaders cleaned", () => {
    const tabs = normalizeTabs([
      { position: 120, align: "right", leader: ".\u0007" },
      { position: 36, align: "bogus" },
      { position: -5, align: "left" },
      { position: 120.004, align: "center" },
      { position: 72, align: "decimal", decimal: ",x" },
      { position: 90, align: "decimal", decimal: "." },
      "nope",
    ]);
    expect(tabs).toEqual<TabStop[]>([
      { position: 36, align: "left" },
      { position: 72, align: "decimal", decimal: "," },
      { position: 90, align: "decimal" },
      { position: 120, align: "center" },
    ]);
    expect(normalizeTabs(Array.from({ length: 50 }, (_, i) => ({ position: i * 10, align: "left" })))).toHaveLength(20);
    expect(normalizeTypography({ ...type(), tabs: [] })).not.toHaveProperty("tabs");
  });
});

describe("justification as CSS", () => {
  it("sets the last line and the word spacing", () => {
    expect(typographyToCss(type({ align: "justify", alignLast: "right" }))).toMatchObject({ textAlign: "justify", textAlignLast: "right", hyphens: "manual" });
    expect(typographyToCss(type({ align: "justify" }))).not.toHaveProperty("textAlignLast");
    // Half an em a letter where nothing measures; a word space a quarter of the size: 150 % is half a space more.
    const css = typographyToCss(type({ wordSpacing: 150, fontSize: 10 }));
    expect(css.wordSpacing).toMatch(/^[\d.]+pt$/);
    expect(parseFloat(String(css.wordSpacing))).toBeGreaterThan(0);
    expect(parseFloat(String(typographyToCss(type({ wordSpacing: 80 })).wordSpacing))).toBeLessThan(0);
    expect(typographyToCss(type())).not.toHaveProperty("wordSpacing");
  });
});

describe("hyphenation", () => {
  beforeAll(async () => {
    await loadHyphenation("en-US");
    await loadHyphenation("de");
  });

  it("puts soft hyphens where the language's patterns break words, within the paragraph's limits", () => {
    const t = { hyphenate: true };
    expect(shown(hyphenateText("A certain king had a beautiful garden", t))).toBe("A cer-tain king had a beau-ti-ful gar-den");
    // Short words stay whole; so does everything with hyphenation off.
    expect(hyphenateText("cat beautiful", { ...t, hyphenMinWord: 10 })).toBe("cat beautiful");
    expect(hyphenateText("beautiful", {})).toBe("beautiful");
    // At least three letters before a break: "beau-ti-ful" loses its first.
    expect(shown(hyphenateText("beautiful", { ...t, hyphenBefore: 5 }))).toBe("beauti-ful");
    expect(shown(hyphenateText("beautiful", { ...t, hyphenAfter: 4 }))).toBe("beau-tiful");
    // Capitalised words, if asked.
    expect(shown(hyphenateText("Ingredients ingredients", { ...t, hyphenSkipCaps: true }))).toBe("Ingredients in-gre-di-ents");
    // Text that looks like markup is text.
    expect(shown(hyphenateText("<5g> protein", t))).toBe("<5g> pro-tein");
  });

  it("breaks by the paragraph's language", () => {
    expect(shown(hyphenateText("wunderschönen Garten", { hyphenate: true, language: "de" }))).toBe("wun-der-schö-nen Gar-ten");
  });

  it("goes into the drawn text, never the stored one, and is fetched before a print", async () => {
    const blocks = textBlocks("beautiful garden", type({ hyphenate: true }));
    expect(blocks[0].text).toContain(SHY);
    await expect(ensureHyphenation({ elements: [{ type: "text", typography: type({ hyphenate: true, language: "fr" }) } as never] })).resolves.toBeUndefined();
    expect(shown(hyphenateText("magnifique", { hyphenate: true, language: "fr" }))).toContain("-");
  });

  it("writes a line that broke at a soft hyphen out with a hyphen, and drops the others", () => {
    expect(lineText(`beau${SHY}ti${SHY}`)).toBe("beauti-");
    expect(lineText(`a beau${SHY}ti${SHY}ful day  `)).toBe("a beautiful day");
  });
});

describe("tab stops", () => {
  // Every letter 5 pt wide: easy sums.
  const measure = (s: string) => [...s].length * 5;
  const t = (tabs: TabStop[]) => type({ tabs });

  it("lines text up on left, right, centre and decimal stops", () => {
    expect(layoutTabs("ab\tcd", t([{ position: 50, align: "left" }]), 0, measure)).toEqual([
      { kind: "text", text: "ab" },
      { kind: "tab", width: 40 },
      { kind: "text", text: "cd" },
    ]);
    // Right: "cd" ends on 50.
    expect(layoutTabs("ab\tcd", t([{ position: 50, align: "right" }]), 0, measure)[1]).toEqual({ kind: "tab", width: 30 });
    // Centre: its middle on 50.
    expect(layoutTabs("ab\tcd", t([{ position: 50, align: "center" }]), 0, measure)[1]).toEqual({ kind: "tab", width: 35 });
    // Decimal: "12.5" — the point on 60, so "12" ends there.
    expect(layoutTabs("ab\t12.5", t([{ position: 60, align: "decimal" }]), 0, measure)[1]).toEqual({ kind: "tab", width: 40 });
    // Another decimal character, and a number without one ends on the stop.
    expect(layoutTabs("ab\t12,5", t([{ position: 60, align: "decimal", decimal: "," }]), 0, measure)[1]).toEqual({ kind: "tab", width: 40 });
    expect(layoutTabs("ab\t125", t([{ position: 60, align: "decimal" }]), 0, measure)[1]).toEqual({ kind: "tab", width: 35 });
  });

  it("counts from where the paragraph starts, never goes backwards, and falls on the default stops past the last", () => {
    // An indent of 20: "ab" ends at 30, so the stop at 50 is 20 away.
    expect(layoutTabs("ab\tcd", t([{ position: 50, align: "left" }]), 20, measure)[1]).toEqual({ kind: "tab", width: 20 });
    // Text already past the stop: the next one.
    expect(nextStop(60, [{ position: 50, align: "left" }])).toEqual({ position: 72, align: "left" });
    expect(nextStop(0, [])).toEqual({ position: DEFAULT_TAB, align: "left" });
    // Too long for a right stop: no room, so none.
    expect(layoutTabs("abcdefghij\tcd", t([{ position: 55, align: "right" }]), 0, measure)[1]).toEqual({ kind: "tab", width: 0 });
    const parts = layoutTabs("a\tb\tc", t([{ position: 20, align: "left" }]), 0, measure);
    expect(parts.map((p) => (p.kind === "tab" ? p.width : p.text))).toEqual(["a", 15, "b", 11, "c"]);
  });

  it("fills a tab with its leader, on a grid so the leaders of every line line up", () => {
    const [, tab] = layoutTabs("ab\tcd", t([{ position: 50, align: "left", leader: "." }]), 0, measure);
    // From 10 to 50, leaders 5 wide, kept 2.5 clear either side: the grid's first at 15, the last ending at 45.
    expect(tab).toEqual({ kind: "tab", width: 40, leader: ".", count: 6, pad: 5 });
    const [, other] = layoutTabs("abc\tcd", t([{ position: 50, align: "left", leader: "." }]), 0, measure);
    // Starting at 15 instead: the same grid, from 20.
    expect(other).toMatchObject({ pad: 5, count: 5 });
  });

  it("arranges each paragraph with tabs as runs and spaces, on one line", () => {
    const blocks = textBlocks("Sugar\t12 g\nNo tabs here", type({ tabs: [{ position: 72, align: "right", leader: "." }] }));
    expect(blocks).toHaveLength(2);
    expect(blocks[0].parts?.map((p) => p.kind)).toEqual(["text", "tab", "text"]);
    expect(blocks[0].style).toMatchObject({ display: "block", whiteSpace: "pre" });
    expect(blocks[1].parts).toBeUndefined();
    // Without stops, tabs are the browser's own, as before.
    expect(textBlocks("a\tb", type())).toEqual([{ text: "a\tb", style: undefined }]);
  });
});
