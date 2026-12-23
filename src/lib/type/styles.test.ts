import { describe, expect, it } from "vitest";
import type { LabelDesign, LabelElement, NumberElement, TextElement, TextStyles, Typography } from "../../types";
import { DEFAULT_TYPOGRAPHY, createBlankDesign, createElement } from "../defaults";
import { normalizeDesign } from "../storage";
import {
  addStyle,
  applyStyle,
  baseOf,
  clearOverrides,
  duplicateStyle,
  layerOverrides,
  moveStyle,
  newStyle,
  normalizeTextStyles,
  overridesByKind,
  propsFrom,
  redefineFrom,
  removeStyle,
  resolvedParagraph,
  styleUsers,
  stylesOf,
  updateStyle,
  withTextStyles,
} from "./styles";

const text = (design: LabelDesign, id: string, typography: Partial<Typography> = {}): TextElement => ({
  ...(createElement("text", design) as TextElement),
  id,
  name: id,
  typography: { ...DEFAULT_TYPOGRAPHY, ...typography },
});

/** Two body layers and a serial number; a "Body" paragraph style and a "Bold" character style. */
const setup = () => {
  let design = createBlankDesign("Jar");
  const number = { ...(createElement("number", design) as NumberElement), id: "n", name: "Serial" };
  design = { ...design, elements: [text(design, "a"), text(design, "b", { color: "#ff0000" }), number] };
  let styles: TextStyles = { paragraph: [], character: [] };
  const body = newStyle(styles, "paragraph", { fontFamily: "Georgia, serif", fontSize: 9, lineHeight: 1.3, align: "justify", hyphenate: true, spaceAfter: 4 }, "Body");
  styles = addStyle(styles, "paragraph", body);
  const bold = newStyle(styles, "character", { fontWeight: 700, color: "#003366" }, "Bold");
  styles = addStyle(styles, "character", bold);
  design = withTextStyles(design, styles);
  return { design, body, bold };
};

const layer = (design: LabelDesign, id: string) => design.elements.find((e) => e.id === id) as TextElement;

describe("applying a style", () => {
  it("makes the layer look like it, and names it", () => {
    const { design, body } = setup();
    const next = applyStyle(design, ["a", "n"], "paragraph", body.id);
    const a = layer(next, "a");
    expect(a.paragraphStyle).toBe(body.id);
    expect(a.typography).toMatchObject({ fontFamily: "Georgia, serif", fontSize: 9, lineHeight: 1.3, align: "justify", hyphenate: true, spaceAfter: 4 });
    // A serial number is type too.
    expect((next.elements.find((e) => e.id === "n") as NumberElement).typography.fontSize).toBe(9);
    // Untouched: what the style doesn't define, and the layers not asked.
    expect(a.typography.color).toBe("#000000");
    expect(layer(next, "b")).toBe(layer(design, "b"));
    expect(layerOverrides(next, a)).toEqual([]);
  });

  it("sets a character style over the paragraph style", () => {
    const { design, body, bold } = setup();
    let next = applyStyle(design, ["a"], "paragraph", body.id);
    next = applyStyle(next, ["a"], "character", bold.id);
    expect(layer(next, "a").typography).toMatchObject({ fontFamily: "Georgia, serif", fontWeight: 700, color: "#003366" });
    // A new paragraph style keeps the character style's settings on top.
    next = applyStyle(next, ["a"], "paragraph", body.id);
    expect(layer(next, "a").typography.fontWeight).toBe(700);
    expect(baseOf(stylesOf(next), layer(next, "a"))).toMatchObject({ fontWeight: 700, fontSize: 9 });
  });

  it("taken off, leaves the layer looking as it did", () => {
    const { design, body } = setup();
    const styled = applyStyle(design, ["a"], "paragraph", body.id);
    const off = applyStyle(styled, ["a"], "paragraph", null);
    expect(layer(off, "a").paragraphStyle).toBeUndefined();
    expect(layer(off, "a").typography).toEqual(layer(styled, "a").typography);
  });

  it("is ignored for a style the design doesn't have", () => {
    const { design } = setup();
    expect(applyStyle(design, ["a"], "paragraph", "nope")).toBe(design);
  });
});

describe("changing a style", () => {
  it("changes every layer in it, keeping what each has overridden", () => {
    const { design, body } = setup();
    let next = applyStyle(design, ["a", "b"], "paragraph", body.id);
    // Layer b gets its own size: an override.
    next = { ...next, elements: next.elements.map((e) => (e.id === "b" ? { ...e, typography: { ...(e as TextElement).typography, fontSize: 14 } } : e)) as LabelElement[] };
    expect(layerOverrides(next, layer(next, "b"))).toEqual(["fontSize"]);
    const styles = updateStyle(stylesOf(next), "paragraph", body.id, { props: { ...body.props, fontSize: 11, fontFamily: "Helvetica, sans-serif" } });
    const after = withTextStyles(next, styles);
    expect(layer(after, "a").typography).toMatchObject({ fontSize: 11, fontFamily: "Helvetica, sans-serif" });
    expect(layer(after, "b").typography).toMatchObject({ fontSize: 14, fontFamily: "Helvetica, sans-serif" });
    // Still overridden in that one place.
    expect(layerOverrides(after, layer(after, "b"))).toEqual(["fontSize"]);
    expect(styleUsers(after, "paragraph", body.id).map((l) => l.id)).toEqual(["b", "a"]);
  });

  it("leaves a setting the style stops defining as the layer has it", () => {
    const { design, body } = setup();
    const next = applyStyle(design, ["a"], "paragraph", body.id);
    const { spaceAfter: _gone, ...rest } = body.props;
    void _gone;
    const after = withTextStyles(next, updateStyle(stylesOf(next), "paragraph", body.id, { props: rest }));
    expect(layer(after, "a").typography.spaceAfter).toBe(4);
  });

  it("puts overridden layers back with Clear overrides", () => {
    const { design, bold } = setup();
    let next = applyStyle(design, ["b"], "character", bold.id);
    next = { ...next, elements: next.elements.map((e) => (e.id === "b" ? { ...e, typography: { ...(e as TextElement).typography, color: "#00ff00", italic: true } } : e)) as LabelElement[] };
    // Italic isn't the style's: not an override.
    expect(overridesByKind(stylesOf(next), layer(next, "b"))).toEqual({ character: ["color"], paragraph: [] });
    const cleared = clearOverrides(next, ["b"]);
    expect(layer(cleared, "b").typography).toMatchObject({ color: "#003366", italic: true });
  });

  it("is redefined from a layer", () => {
    const { design, body, bold } = setup();
    let next = applyStyle(design, ["a", "b"], "paragraph", body.id);
    next = applyStyle(next, ["a", "b"], "character", bold.id);
    const a = { ...layer(next, "a"), typography: { ...layer(next, "a").typography, fontSize: 12, color: "#123456" } };
    let styles = redefineFrom(stylesOf(next), "paragraph", body.id, a);
    expect(styles.paragraph[0].props.fontSize).toBe(12);
    // A character style keeps the settings it defined, at the layer's values.
    styles = redefineFrom(styles, "character", bold.id, a);
    expect(Object.keys(styles.character[0].props).sort()).toEqual(["color", "fontWeight"]);
    expect(styles.character[0].props.color).toBe("#123456");
    const after = withTextStyles(next, styles);
    expect(layer(after, "b").typography).toMatchObject({ fontSize: 12, color: "#123456" });
  });
});

describe("styles based on others", () => {
  it("take what they don't set from the style they are based on, and follow it", () => {
    const { design, body } = setup();
    let styles = stylesOf(design);
    const caption = newStyle(styles, "paragraph", { fontSize: 7, italic: true }, "Caption", body.id);
    styles = addStyle(styles, "paragraph", caption);
    expect(resolvedParagraph(styles, caption.id)).toMatchObject({ fontFamily: "Georgia, serif", fontSize: 7, italic: true });
    let next = applyStyle(withTextStyles(design, styles), ["a"], "paragraph", caption.id);
    expect(layer(next, "a").typography).toMatchObject({ fontFamily: "Georgia, serif", fontSize: 7 });
    // The parent changes its font: the child, and its layer, change with it.
    next = withTextStyles(next, updateStyle(stylesOf(next), "paragraph", body.id, { props: { ...body.props, fontFamily: "Verdana, sans-serif" } }));
    expect(layer(next, "a").typography.fontFamily).toBe("Verdana, sans-serif");
    expect(styleUsers(next, "paragraph", body.id).map((l) => l.id)).toEqual(["a"]);
  });

  it("can't be based on themselves, round a loop", () => {
    const { design, body } = setup();
    let styles = stylesOf(design);
    const child = newStyle(styles, "paragraph", {}, "Child", body.id);
    styles = addStyle(styles, "paragraph", child);
    styles = updateStyle(styles, "paragraph", body.id, { basedOn: child.id });
    expect(styles.paragraph[0].basedOn).toBeUndefined();
    expect(updateStyle(styles, "paragraph", child.id, { basedOn: child.id }).paragraph[1].basedOn).toBeUndefined();
  });

  it("keep their look when the style they are based on is deleted", () => {
    const { design, body } = setup();
    let styles = stylesOf(design);
    const child = newStyle(styles, "paragraph", { fontSize: 7 }, "Child", body.id);
    styles = addStyle(styles, "paragraph", child);
    const next = applyStyle(withTextStyles(design, styles), ["a"], "paragraph", child.id);
    const before = layer(next, "a").typography;
    const after = withTextStyles(next, removeStyle(stylesOf(next), "paragraph", body.id));
    expect(stylesOf(after).paragraph).toHaveLength(1);
    expect(stylesOf(after).paragraph[0]).not.toHaveProperty("basedOn");
    expect(layer(after, "a").typography).toEqual(before);
    expect(layer(after, "a").paragraphStyle).toBe(child.id);
  });
});

describe("deleting, copying and ordering", () => {
  it("leaves deleted styles' layers as they look, without the name", () => {
    const { design, bold } = setup();
    const next = applyStyle(design, ["a"], "character", bold.id);
    const after = withTextStyles(next, removeStyle(stylesOf(next), "character", bold.id));
    expect(layer(after, "a").characterStyle).toBeUndefined();
    expect(layer(after, "a").typography).toEqual(layer(next, "a").typography);
  });

  it("copies a style next to itself under a free name, and moves styles along the list", () => {
    const { design, body } = setup();
    const { styles, copy } = duplicateStyle(stylesOf(design), "paragraph", body.id);
    expect(styles.paragraph.map((s) => s.name)).toEqual(["Body", "Body copy"]);
    expect(copy!.props).toEqual(body.props);
    expect(moveStyle(styles, "paragraph", copy!.id, -1).paragraph.map((s) => s.name)).toEqual(["Body copy", "Body"]);
    expect(moveStyle(styles, "paragraph", copy!.id, 1)).toBe(styles);
  });

  it("drops every style when the last is gone", () => {
    const { design, body, bold } = setup();
    let styles = removeStyle(stylesOf(design), "paragraph", body.id);
    styles = removeStyle(styles, "character", bold.id);
    expect(withTextStyles(design, styles)).not.toHaveProperty("textStyles");
  });
});

describe("making a style from a layer", () => {
  it("takes every setting for a paragraph style, and what differs for a character style", () => {
    const t: Typography = { ...DEFAULT_TYPOGRAPHY, fontSize: 12, align: "justify", alignLast: "center", tabs: [{ position: 72, align: "right", leader: "." }] };
    const para = propsFrom("paragraph", t);
    expect(para).toMatchObject({ fontSize: 12, align: "justify", alignLast: "center", hyphenate: false, indentLeft: 0 });
    expect(para.tabs).toEqual(t.tabs);
    expect(para.tabs).not.toBe(t.tabs);
    expect(propsFrom("character", { ...DEFAULT_TYPOGRAPHY, color: "#ff0000", fontWeight: 700 })).toEqual({ color: "#ff0000", fontWeight: 700 });
    // Nothing different: its letterforms.
    expect(Object.keys(propsFrom("character", DEFAULT_TYPOGRAPHY)).sort()).toEqual(["color", "fontFamily", "fontSize", "fontWeight", "italic"]);
    // A character style keeps character settings only.
    expect(newStyle({ paragraph: [], character: [] }, "character", { align: "right", fontSize: 8 } as Partial<Typography>).props).toEqual({ fontSize: 8 });
  });

  it("with justification, a style that sets the alignment also sets the last line", () => {
    const { design } = setup();
    let styles = stylesOf(design);
    const plain = newStyle(styles, "paragraph", { align: "justify" }, "Plain justified");
    styles = addStyle(styles, "paragraph", plain);
    const withLast = { ...design, elements: [text(design, "x", { align: "justify", alignLast: "justify" })] };
    const next = applyStyle(withTextStyles(withLast, styles), ["x"], "paragraph", plain.id);
    expect(layer(next, "x").typography).not.toHaveProperty("alignLast");
  });
});

describe("saved styles", () => {
  it("are read back checked, and layers naming a style that is gone lose the name", () => {
    const { design, body } = setup();
    const styled = applyStyle(design, ["a"], "paragraph", body.id);
    const json = JSON.parse(JSON.stringify(styled));
    const back = normalizeDesign(json)!;
    expect(back.textStyles).toEqual(styled.textStyles);
    expect(layer(back, "a").paragraphStyle).toBe(body.id);
    // A style gone from the file: the layer keeps its look.
    const broken = normalizeDesign({ ...json, textStyles: { paragraph: [], character: json.textStyles.character } })!;
    expect(layer(broken, "a").paragraphStyle).toBeUndefined();
    expect(layer(broken, "a").typography.fontSize).toBe(9);
  });

  it("keep only what a style may define, and drop loops and missing parents", () => {
    const styles = normalizeTextStyles({
      paragraph: [
        { id: "p1", name: "One\u0007", props: { fontSize: 2000, align: "justify", alignLast: "center", verticalAlign: "bottom", bogus: 1 }, basedOn: "p2" },
        { id: "p2", name: "", props: {}, basedOn: "p1" },
        { id: "p1", name: "dupe", props: {} },
        { id: "p3", name: "Orphan", props: { italic: true }, basedOn: "nowhere" },
      ],
      character: [{ id: "c1", name: "Char", props: { fontWeight: 650, align: "right", tabs: [] } }],
    })!;
    expect(styles.paragraph.map((s) => s.id)).toEqual(["p1", "p2", "p3"]);
    expect(styles.paragraph[0]).toMatchObject({ name: "One", props: { fontSize: 400, align: "justify", alignLast: "center" } });
    expect(styles.paragraph[0].props).not.toHaveProperty("verticalAlign");
    expect(styles.paragraph[1].name).toBe("Paragraph style");
    // p1 → p2 → p1: one of them lets go.
    expect(styles.paragraph.filter((s) => s.basedOn).length).toBeLessThan(2);
    expect(styles.paragraph[2]).not.toHaveProperty("basedOn");
    expect(styles.character[0].props).toEqual({ fontWeight: 700 });
    expect(normalizeTextStyles({ paragraph: [], character: [] })).toBeUndefined();
  });
});
