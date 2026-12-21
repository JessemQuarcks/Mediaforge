import { describe, expect, it } from "vitest";
import type { AutoLayout, LabelDesign, LabelElement, LayerGroup, LayoutItem } from "../../types";
import type { Measurer } from "./engine";
import { frameRect, pinOffsets, reflowFrames } from "./engine";
import { DEFAULT_LAYOUT, normalizeLayout, normalizeLayoutItem } from "./model";

/* ---------- a design to lay out ---------- */

const NO_BORDER = { style: "none", width: 0, color: "#000000", radius: 0 } as const;
const TYPE = { fontFamily: "Arial", fontSize: 10, fontWeight: 400, italic: false, underline: false, color: "#000000", align: "left", verticalAlign: "top", letterSpacing: 0, lineHeight: 1.2, textTransform: "none" } as const;

const box = (id: string, x: number, y: number, width: number, height: number, patch: Record<string, unknown> = {}): LabelElement =>
  ({ id, type: "shape", name: id, x, y, width, height, rotation: 0, visible: true, groupId: "f", fill: "#336699", border: { ...NO_BORDER }, ...patch }) as LabelElement;
const words = (id: string, text: string, x: number, y: number, width: number, height: number, patch: Record<string, unknown> = {}): LabelElement =>
  ({ id, type: "text", name: id, x, y, width, height, rotation: 0, visible: true, groupId: "f", text, typography: { ...TYPE }, ...patch }) as LabelElement;
const frame = (layout: Partial<AutoLayout> = {}, patch: Partial<LayerGroup> = {}): LayerGroup => ({ id: "f", name: "Frame", visible: true, collapsed: false, layout: { ...DEFAULT_LAYOUT, ...layout }, ...patch });
const design = (elements: LabelElement[], groups: LayerGroup[] = [frame()]): LabelDesign =>
  ({ id: "d", name: "D", width: 200, height: 100, unit: "mm", background: "#ffffff", border: { ...NO_BORDER }, fonts: [], elements, groups }) as LabelDesign;

/** Type 2 mm a letter wide and 5 mm a line tall: point text on one line, paragraph text wrapped at its width. */
const measure: Measurer = {
  point: (text) => ({ width: text.length * 2, height: 5 }),
  height: (text, _t, width) => Math.max(1, Math.ceil((text.length * 2) / width)) * 5,
};

const at = (d: LabelDesign, id: string) => {
  const e = d.elements.find((x) => x.id === id) as LabelElement;
  return [e.x, e.y, e.width, e.height];
};
const rect = (d: LabelDesign, id = "f") => {
  const r = frameRect(d.groups?.find((g) => g.id === id) as LayerGroup);
  return r ? [r.x, r.y, r.width, r.height] : null;
};
const order = (d: LabelDesign) => d.elements.map((e) => e.id);
/** Lay a new design out, as making the frame does. */
const fresh = (d: LabelDesign) => reflowFrames(null, d, measure);
/** Change a layer and lay out again, as an edit does. */
const edit = (d: LabelDesign, id: string, patch: Record<string, unknown>) => reflowFrames(d, { ...d, elements: d.elements.map((e) => (e.id === id ? ({ ...e, ...patch } as LabelElement) : e)) }, measure);
const setLayout = (d: LabelDesign, patch: Partial<AutoLayout>, id = "f") =>
  reflowFrames(d, { ...d, groups: d.groups?.map((g) => (g.id === id ? { ...g, layout: { ...(g.layout as AutoLayout), ...patch } } : g)) }, measure);
const setItem = (d: LabelDesign, id: string, layoutItem: LayoutItem) => edit(d, id, { layoutItem });

// The first in the row is the top row of the Layers panel: the last in the array.
const three = () => design([box("c", 60, 30, 10, 10), box("b", 35, 22, 20, 6), box("a", 10, 20, 15, 12)]);

describe("auto layout", () => {
  describe("a row and a column", () => {
    it("lays children out in a row a gap apart, in the order the Layers panel lists them, and hugs them", () => {
      const d = fresh(three());
      // The frame forms round its content where that stands: (10, 20).
      expect(at(d, "a")).toEqual([10, 20, 15, 12]);
      expect(at(d, "b")).toEqual([27, 20, 20, 6]);
      expect(at(d, "c")).toEqual([49, 20, 10, 10]);
      expect(rect(d)).toEqual([10, 20, 49, 12]);
    });

    it("stacks a column, and lines children up across it", () => {
      const d = fresh(design(three().elements, [frame({ direction: "column", align: "center", gap: 1 })]));
      // 20 wide (the widest): the others centred in it.
      expect(at(d, "a")).toEqual([12.5, 20, 15, 12]);
      expect(at(d, "b")).toEqual([10, 33, 20, 6]);
      expect(at(d, "c")).toEqual([15, 40, 10, 10]);
      expect(rect(d)).toEqual([10, 20, 20, 30]);
      expect(at(setLayout(d, { align: "end" }), "c")).toEqual([20, 40, 10, 10]);
    });

    it("keeps padding clear inside the frame", () => {
      const d = setLayout(fresh(three()), { padding: { top: 1, right: 2, bottom: 3, left: 4 } });
      expect(rect(d)).toEqual([10, 20, 55, 16]);
      expect(at(d, "a")).toEqual([14, 21, 15, 12]);
      expect(at(d, "c")).toEqual([53, 21, 10, 10]);
    });

    it("changes the gap and the direction in place", () => {
      const d = setLayout(fresh(three()), { gap: 5 });
      expect(at(d, "b")[0]).toBe(30);
      expect(at(d, "c")[0]).toBe(55);
      const col = setLayout(d, { direction: "column" });
      expect(at(col, "b")).toEqual([10, 37, 20, 6]);
      expect(rect(col)).toEqual([10, 20, 20, 38]);
    });
  });

  describe("when a child changes size", () => {
    it("moves the siblings after it and resizes the frame, instead of overlapping", () => {
      const d = edit(fresh(three()), "a", { width: 40 });
      expect(at(d, "a")).toEqual([10, 20, 40, 12]);
      expect(at(d, "b")).toEqual([52, 20, 20, 6]);
      expect(at(d, "c")).toEqual([74, 20, 10, 10]);
      expect(rect(d)).toEqual([10, 20, 74, 12]);
    });

    it("follows point text as it is typed", () => {
      const start = fresh(design([box("icon", 30, 10, 6, 6), words("title", "Jam", 10, 10, 6, 5, { textMode: "point" })]));
      expect(at(start, "title")).toEqual([10, 10, 6, 5]);
      expect(at(start, "icon")[0]).toBe(18);
      const longer = edit(start, "title", { text: "Strawberry jam" });
      expect(at(longer, "title")).toEqual([10, 10, 28, 5]);
      expect(at(longer, "icon")[0]).toBe(40);
      expect(rect(longer)).toEqual([10, 10, 36, 6]);
    });

    it("makes paragraph text as tall as its words at its width, and pushes what is below it down", () => {
      const start = fresh(design([box("rule", 10, 40, 30, 1), words("body", "Twelve chars", 10, 10, 30, 20)], [frame({ direction: "column" })]));
      // A paragraph joins a frame hugging its text: 24 mm of type in 30 mm is one 5 mm line.
      expect(start.elements.find((e) => e.id === "body")?.layoutItem).toEqual({ height: "hug" });
      expect(at(start, "body")).toEqual([10, 10, 30, 5]);
      expect(at(start, "rule")[1]).toBe(17);
      const longer = edit(start, "body", { text: "Twelve chars, and then a good many more of them" });
      expect(at(longer, "body")[3]).toBe(20);
      expect(at(longer, "rule")[1]).toBe(32);
      expect(rect(longer)).toEqual([10, 10, 30, 23]);
    });

    it("gives a hidden child no room, and lets it back in when it is shown", () => {
      const d = edit(fresh(three()), "b", { visible: false });
      expect(at(d, "c")[0]).toBe(27);
      expect(rect(d)).toEqual([10, 20, 27, 12]);
      const back = edit(d, "b", { visible: true });
      expect(at(back, "b")[0]).toBe(27);
      expect(at(back, "c")[0]).toBe(49);
    });

    it("keeps a layer where it can't measure its text", () => {
      const d = reflowFrames(null, design([words("t", "Some text", 10, 10, 30, 8)]));
      expect(at(d, "t")).toEqual([10, 10, 30, 8]);
    });
  });

  describe("stretching", () => {
    it("stretches a child across a column: as wide as the widest of the others", () => {
      const d = setItem(fresh(design(three().elements, [frame({ direction: "column" })])), "c", { width: "fill" });
      expect(at(d, "c")).toEqual([10, 42, 20, 10]);
      // The widest grows: so does the stretched one.
      expect(at(edit(d, "b", { width: 32 }), "c")[2]).toBe(32);
    });

    it("shares what is left of a fixed frame between stretched children along a row", () => {
      let d = setLayout(fresh(three()), { widthMode: "fixed", width: 100 });
      d = setItem(d, "b", { width: "fill" });
      // 100 − 15 − 10 − two gaps of 2 = 71.
      expect(at(d, "b")).toEqual([27, 20, 71, 6]);
      expect(at(d, "c")[0]).toBe(100);
      d = setItem(d, "c", { width: "fill" });
      expect(at(d, "b")[2]).toBe(40.5);
      expect(at(d, "c")).toEqual([69.5, 20, 40.5, 10]);
    });

    it("stretches down a row to the frame's height, and leaves text that sizes itself alone", () => {
      const d = setItem(fresh(three()), "b", { height: "fill" });
      expect(at(d, "b")).toEqual([27, 20, 20, 12]);
      const text = setItem(fresh(design([box("x", 30, 10, 6, 20), words("t", "Hi", 10, 10, 4, 5, { textMode: "point" })])), "t", { height: "fill", width: "fill" });
      expect(at(text, "t")).toEqual([10, 10, 4, 5]);
    });

    it("wraps stretched paragraph text at the width it is given", () => {
      let d = fresh(design([words("body", "Forty letters of text in here, all told.", 10, 10, 80, 5), box("wide", 10, 30, 80, 4)], [frame({ direction: "column" })]));
      d = setItem(d, "body", { width: "fill", height: "hug" });
      expect(at(d, "body")).toEqual([10, 16, 80, 5]);
      // The frame narrows: the text wraps onto more lines and the frame gets taller.
      const narrow = edit(d, "wide", { width: 20 });
      expect(at(narrow, "body")).toEqual([10, 16, 20, 20]);
      expect(rect(narrow)).toEqual([10, 10, 20, 26]);
    });

    it("keeps the size a stretched child is dragged to", () => {
      const d = setItem(fresh(design(three().elements, [frame({ direction: "column" })])), "c", { width: "fill" });
      const dragged = edit(d, "c", { width: 14 });
      expect(dragged.elements.find((e) => e.id === "c")?.layoutItem).toEqual({});
      expect(at(dragged, "c")[2]).toBe(14);
    });

    it("stops paragraph text following its words once it is made taller by hand", () => {
      const start = fresh(design([words("body", "Short", 10, 10, 30, 5)], [frame({ direction: "column" })]));
      const taller = edit(start, "body", { height: 18 });
      expect(taller.elements.find((e) => e.id === "body")?.layoutItem).toEqual({});
      expect(at(taller, "body")[3]).toBe(18);
      // Made wider, it only rewraps.
      const wider = edit(start, "body", { width: 50, height: 9 });
      expect(wider.elements.find((e) => e.id === "body")?.layoutItem).toEqual({ height: "hug" });
      expect(at(wider, "body")).toEqual([10, 10, 50, 5]);
    });
  });

  describe("a frame of a set size", () => {
    const fixed = (justify: AutoLayout["justify"]) => setLayout(fresh(three()), { widthMode: "fixed", width: 80, heightMode: "fixed", height: 20, justify });

    it("packs children to the start, the middle or the end of the room there is", () => {
      expect(["a", "b", "c"].map((id) => at(fixed("start"), id)[0])).toEqual([10, 27, 49]);
      expect(["a", "b", "c"].map((id) => at(fixed("center"), id)[0])).toEqual([25.5, 42.5, 64.5]);
      expect(["a", "b", "c"].map((id) => at(fixed("end"), id)[0])).toEqual([41, 58, 80]);
      expect(rect(fixed("end"))).toEqual([10, 20, 80, 20]);
    });

    it("spreads them out evenly, the gap the least distance", () => {
      expect(["a", "b", "c"].map((id) => at(fixed("between"), id)[0])).toEqual([10, 42.5, 80]);
      // No room to spare: just the gap.
      const tight = setLayout(fixed("between"), { width: 20 });
      expect(["a", "b", "c"].map((id) => at(tight, id)[0])).toEqual([10, 27, 49]);
    });

    it("lines children up across the set height", () => {
      expect(at(setLayout(fixed("start"), { align: "end" }), "b")[1]).toBe(34);
      expect(at(setLayout(fixed("start"), { align: "center" }), "c")[1]).toBe(25);
    });
  });

  describe("moving and reordering", () => {
    it("goes where its children are dragged, all together", () => {
      const d = fresh(three());
      const moved = reflowFrames(d, { ...d, elements: d.elements.map((e) => ({ ...e, x: e.x + 7.25, y: e.y - 3 }) as LabelElement) }, measure);
      expect(rect(moved)).toEqual([17.25, 17, 49, 12]);
      expect(at(moved, "b")).toEqual([34.25, 17, 20, 6]);
    });

    it("puts a dragged child before the siblings whose middles it has passed, and snaps it into its slot", () => {
      const d = fresh(three());
      // Not far enough to pass b's middle (37): it goes back where it was.
      expect(at(edit(d, "a", { x: 18 }), "a")).toEqual([10, 20, 15, 12]);
      // Past b's middle: b, a, c.
      const swapped = edit(d, "a", { x: 31 });
      expect(order(swapped)).toEqual(["c", "a", "b"]);
      expect(["b", "a", "c"].map((id) => at(swapped, id)[0])).toEqual([10, 32, 49]);
      // The pointer stays put while the row re-forms: the order holds (no flicker back).
      expect(order(edit(swapped, "a", { x: 31 }))).toEqual(["c", "a", "b"]);
      // Dragged past everything: last.
      expect(order(edit(d, "a", { x: 70 }))).toEqual(["a", "c", "b"]);
      // And back to the front.
      expect(order(edit(swapped, "a", { x: 2 }))).toEqual(["c", "b", "a"]);
    });

    it("ignores a drag across the direction: the child goes back in line", () => {
      const d = fresh(three());
      expect(at(edit(d, "b", { y: 60 }), "b")).toEqual([27, 20, 20, 6]);
    });

    it("grows from the side it is anchored by", () => {
      let d = setLayout(fresh(three()), { anchorX: "end", anchorY: "center" });
      d = edit(d, "a", { width: 25, height: 20 });
      // Ten wider: the right edge stays at 59. Eight taller: the middle stays at 26.
      expect(rect(d)).toEqual([0, 16, 59, 20]);
      expect(at(d, "c")).toEqual([49, 16, 10, 10]);
      const centred = edit(setLayout(fresh(three()), { anchorX: "center" }), "a", { width: 25 });
      expect(rect(centred)).toEqual([5, 20, 59, 12]);
    });

    it("forms round its content where that stands when it is new: duplicated, pasted, just made", () => {
      const d = fresh(three());
      const copy = { ...d, elements: d.elements.map((e) => ({ ...e, id: `${e.id}2`, groupId: "f2", x: e.x + 2, y: e.y + 2 }) as LabelElement), groups: [{ ...(d.groups?.[0] as LayerGroup), id: "f2" }] };
      const both = reflowFrames(d, { ...d, elements: [...d.elements, ...copy.elements], groups: [...(d.groups ?? []), ...copy.groups] }, measure);
      expect(rect(both, "f2")).toEqual([12, 22, 49, 12]);
      expect(rect(both, "f")).toEqual([10, 20, 49, 12]);
    });
  });

  describe("pinned children", () => {
    const badge = () => {
      // A label behind a word: pinned to all four edges, 3 mm of padding round the word.
      const pin = { h: "both", v: "both", left: 0, right: 0, top: 0, bottom: 0 } as const;
      return fresh(design([box("bg", 0, 0, 10, 10, { layoutItem: { pin } }), words("word", "NEW", 20, 20, 6, 5, { textMode: "point" })], [frame({ padding: { top: 3, right: 3, bottom: 3, left: 3 } })]));
    };

    it("takes a pinned child out of the flow and holds it to the frame's edges", () => {
      const d = badge();
      // The frame forms round the word where it stands, padding and all; the background takes the frame's box.
      expect(at(d, "word")).toEqual([20, 20, 6, 5]);
      expect(rect(d)).toEqual([17, 17, 12, 11]);
      expect(at(d, "bg")).toEqual([17, 17, 12, 11]);
      // The word gets longer: the background grows with the frame.
      const longer = edit(d, "word", { text: "LIMITED" });
      expect(at(longer, "bg")).toEqual([17, 17, 20, 11]);
    });

    it("pins to one edge, or by the middle", () => {
      let d = fresh(three());
      d = setItem(d, "c", { pin: { h: "right", v: "top", left: 0, right: 1, top: -2, bottom: 0 } });
      expect(rect(d)).toEqual([10, 20, 37, 12]);
      expect(at(d, "c")).toEqual([36, 18, 10, 10]);
      const wider = edit(d, "a", { width: 35 });
      expect(at(wider, "c")).toEqual([56, 18, 10, 10]);
      const middle = setItem(wider, "c", { pin: { h: "center", v: "center", left: 0, right: 0, top: 0, bottom: 0 } });
      expect(at(middle, "c")).toEqual([33.5, 21, 10, 10]);
    });

    it("pins a child where it is dragged to", () => {
      let d = fresh(three());
      d = setItem(d, "c", { pin: { h: "right", v: "top", ...pinOffsets({ x: 49, y: 20, width: 10, height: 10 }, { x: 10, y: 20, width: 37, height: 12 }) } });
      const dragged = edit(d, "c", { x: 40, y: 25 });
      expect(dragged.elements.find((e) => e.id === "c")?.layoutItem?.pin).toMatchObject({ h: "right", right: -3, top: 5 });
      expect(at(dragged, "c")).toEqual([40, 25, 10, 10]);
      // It then keeps that distance from the right edge as the frame grows.
      expect(at(edit(dragged, "a", { width: 25 }), "c")[0]).toBe(50);
    });

    it("moves pinned children with the frame without re-pinning them", () => {
      const d = badge();
      const moved = reflowFrames(d, { ...d, elements: d.elements.map((e) => ({ ...e, x: e.x + 5 }) as LabelElement) }, measure);
      expect(at(moved, "bg")).toEqual([22, 17, 12, 11]);
      expect(moved.elements.find((e) => e.id === "bg")?.layoutItem?.pin).toMatchObject({ left: 0, right: 0 });
    });
  });

  describe("frames inside frames", () => {
    const nested = () => {
      const inner: LayerGroup = { id: "in", name: "Inner", visible: true, collapsed: false, parentId: "f", layout: { ...DEFAULT_LAYOUT, gap: 1 } };
      return fresh(
        design(
          [box("foot", 10, 40, 30, 4), box("y", 30, 10, 8, 8, { groupId: "in" }), box("x", 10, 10, 8, 8, { groupId: "in" }), box("head", 10, 0, 20, 5)],
          [frame({ direction: "column", gap: 2 }), inner]
        )
      );
    };

    it("sizes the inner frame from its children and places it as one child of the outer", () => {
      const d = nested();
      expect(at(d, "head")).toEqual([10, 0, 20, 5]);
      expect(rect(d, "in")).toEqual([10, 7, 17, 8]);
      expect(at(d, "x")).toEqual([10, 7, 8, 8]);
      expect(at(d, "y")).toEqual([19, 7, 8, 8]);
      expect(at(d, "foot")).toEqual([10, 17, 30, 4]);
      expect(rect(d)).toEqual([10, 0, 30, 21]);
    });

    it("reflows the outer frame when something deep inside grows", () => {
      const d = edit(nested(), "x", { height: 20 });
      expect(rect(d, "in")).toEqual([10, 7, 17, 20]);
      expect(at(d, "foot")[1]).toBe(29);
      expect(rect(d)).toEqual([10, 0, 30, 33]);
    });

    it("stretches an inner frame, which then spreads its own children over the room", () => {
      let d = nested();
      d = reflowFrames(d, { ...d, groups: d.groups?.map((g) => (g.id === "in" ? { ...g, layoutItem: { width: "fill" as const }, layout: { ...(g.layout as AutoLayout), justify: "between" as const } } : g)) }, measure);
      expect(rect(d, "in")).toEqual([10, 7, 30, 8]);
      expect(at(d, "x")[0]).toBe(10);
      expect(at(d, "y")[0]).toBe(32);
    });

    it("reorders an inner frame in the outer when it is dragged as a whole", () => {
      const d = nested();
      const dragged = reflowFrames(d, { ...d, elements: d.elements.map((e) => (e.groupId === "in" ? ({ ...e, y: e.y + 12 }) as LabelElement : e)) }, measure);
      expect(order(dragged)).toEqual(["y", "x", "foot", "head"]);
      expect(at(dragged, "foot")[1]).toBe(7);
      expect(rect(dragged, "in")).toEqual([10, 13, 17, 8]);
    });

    it("carries an ordinary group as one rigid child", () => {
      const plain: LayerGroup = { id: "g", name: "Pair", visible: true, collapsed: false, parentId: "f" };
      const d = fresh(design([box("q", 50, 50, 5, 5, { groupId: "g" }), box("p", 44, 48, 5, 5, { groupId: "g" }), box("first", 10, 10, 10, 10)], [frame(), plain]));
      // The pair keeps its own arrangement (11 × 7), moved as one.
      expect(at(d, "p")).toEqual([22, 10, 5, 5]);
      expect(at(d, "q")).toEqual([28, 12, 5, 5]);
      expect(rect(d)).toEqual([10, 10, 23, 10]);
    });
  });

  it("lays a turned layer out by the box it is seen in, without resizing it", () => {
    const d = setItem(fresh(design([box("b", 40, 10, 10, 10), box("turned", 10, 10, 20, 10, { rotation: 90 })])), "turned", { width: "fill", height: "fill" });
    // Seen as 10 × 20 about its middle (20, 15): x 15…25, y 5…25.
    const t = d.elements.find((e) => e.id === "turned") as LabelElement;
    expect([t.width, t.height]).toEqual([20, 10]);
    expect(at(d, "b")[0]).toBe(27);
    expect(rect(d)?.slice(2)).toEqual([22, 20]);
  });

  describe("leaving things alone", () => {
    it("hands back the same design when no frame had anything to do", () => {
      const plain = design([box("a", 0, 0, 5, 5, { groupId: undefined })], []);
      expect(reflowFrames(null, plain, measure)).toBe(plain);
      const d = fresh(three());
      expect(reflowFrames(d, d, measure)).toBe(d);
      // An edit elsewhere on the label.
      const other = { ...d, elements: [...d.elements, box("loose", 90, 90, 5, 5, { groupId: undefined })] };
      const moved = { ...other, elements: other.elements.map((e) => (e.id === "loose" ? ({ ...e, x: 95 }) as LabelElement : e)) };
      expect(reflowFrames(other, moved, measure)).toBe(moved);
    });

    it("settles: laying out twice changes nothing more", () => {
      const d = fresh(three());
      const again = reflowFrames(null, d, measure);
      expect(again.elements.map((e) => [e.x, e.y, e.width, e.height])).toEqual(d.elements.map((e) => [e.x, e.y, e.width, e.height]));
      expect(rect(again)).toEqual(rect(d));
    });

    it("drops a layer's frame settings once it is out of a frame", () => {
      const d = fresh(three());
      const out = reflowFrames(d, { ...d, elements: d.elements.map((e) => (e.id === "b" ? ({ ...e, groupId: undefined }) as LabelElement : e)) }, measure);
      expect("layoutItem" in (out.elements.find((e) => e.id === "b") as LabelElement)).toBe(false);
      // The group stops being a frame: its children keep their places, without settings.
      const dissolved = reflowFrames(d, { ...d, groups: [{ ...(d.groups?.[0] as LayerGroup), layout: undefined }] }, measure);
      expect(dissolved.elements.every((e) => !("layoutItem" in e))).toBe(true);
      expect(at(dissolved, "c")).toEqual(at(d, "c"));
    });
  });

  describe("what a saved file may hold", () => {
    it("keeps a layout's settings within reason", () => {
      expect(normalizeLayout(null)).toBeNull();
      expect(normalizeLayout({ direction: "diagonal", gap: -4, padding: { top: 9999, left: "x" }, align: "middle", justify: "between", x: 5, y: 6, width: 30, height: 10, widthMode: "fixed", anchorX: "end", anchorY: "start" })).toEqual({
        ...DEFAULT_LAYOUT,
        gap: 0,
        padding: { top: 500, right: 0, bottom: 0, left: 0 },
        justify: "between",
        x: 5,
        y: 6,
        width: 30,
        height: 10,
        widthMode: "fixed",
        anchorX: "end",
      });
    });

    it("keeps a child's settings, and nothing made up", () => {
      expect(normalizeLayoutItem("fill")).toBeUndefined();
      expect(normalizeLayoutItem({})).toEqual({});
      expect(normalizeLayoutItem({ width: "hug", height: "hug", pin: { h: "both", v: "sideways", left: 1, right: "2" } })).toEqual({ height: "hug", pin: { h: "both", v: "top", left: 1, right: 0, top: 0, bottom: 0 } });
    });
  });
});
