import { describe, expect, it } from "vitest";
import type { LabelDesign, LabelElement, LayerGroup } from "../../types";
import type { LayerState } from "../layers";
import type { Measurer } from "./engine";
import { reflowFrames } from "./engine";
import { addAutoLayout, addBackground, frameFromGroup, frameOfItem, patchItem, pinItem, readArrangement, removeAutoLayout } from "./commands";

const NO_BORDER = { style: "none", width: 0, color: "#000000", radius: 0 } as const;
const TYPE = { fontFamily: "Arial", fontSize: 10, fontWeight: 400, italic: false, underline: false, color: "#000000", align: "left", verticalAlign: "top", letterSpacing: 0, lineHeight: 1.2, textTransform: "none" } as const;
const box = (id: string, x: number, y: number, width: number, height: number, patch: Record<string, unknown> = {}): LabelElement =>
  ({ id, type: "shape", name: id, x, y, width, height, rotation: 0, visible: true, fill: "#336699", border: { ...NO_BORDER }, ...patch }) as LabelElement;
const words = (id: string, text: string, x: number, y: number, width: number, height: number, patch: Record<string, unknown> = {}): LabelElement =>
  ({ id, type: "text", name: id, x, y, width, height, rotation: 0, visible: true, text, typography: { ...TYPE }, ...patch }) as LabelElement;
const group = (id: string, patch: Partial<LayerGroup> = {}): LayerGroup => ({ id, name: id, visible: true, collapsed: false, ...patch });
const measure: Measurer = {
  point: (text) => ({ width: text.length * 2, height: 5 }),
  height: (text, _t, width) => Math.max(1, Math.ceil((text.length * 2) / width)) * 5,
};
const design = (s: LayerState): LabelDesign =>
  ({ id: "d", name: "D", width: 200, height: 100, unit: "mm", background: "#ffffff", border: { ...NO_BORDER }, fonts: [], elements: s.elements, groups: s.groups }) as LabelDesign;
/** Apply a command the way the editor does: lay the result out against what was there. */
const settle = (before: LayerState, after: LayerState): LayerState => {
  const d = reflowFrames(design(before), design(after), measure);
  return { elements: d.elements, groups: d.groups ?? [] };
};
const at = (s: LayerState, id: string) => {
  const e = s.elements.find((x) => x.id === id) as LabelElement;
  return [e.x, e.y, e.width, e.height];
};
const layoutOf = (s: LayerState, id: string) => s.groups.find((g) => g.id === id)?.layout;

describe("auto layout commands", () => {
  describe("reading an arrangement", () => {
    it("sees a row, its gap and the edge it lines up on", () => {
      // Drawn out of order in the stack; bottoms level; 3 mm apart.
      const s: LayerState = { elements: [box("b", 23, 14, 20, 6, { groupId: "g" }), box("c", 46, 10, 10, 10, { groupId: "g" }), box("a", 10, 8, 10, 12, { groupId: "g" })], groups: [group("g")] };
      const read = readArrangement(s, "g");
      expect(read.layout.direction).toBe("row");
      expect(read.layout.gap).toBe(3);
      expect(read.layout.align).toBe("end");
      expect(read.flow).toEqual(["a", "b", "c"]);
      expect(read.background).toBeNull();
    });

    it("sees a column, centred", () => {
      const s: LayerState = { elements: [box("a", 10, 10, 30, 5, { groupId: "g" }), box("b", 15, 17, 20, 5, { groupId: "g" }), box("c", 20, 24, 10, 5, { groupId: "g" })], groups: [group("g")] };
      const read = readArrangement(s, "g");
      expect(read.layout.direction).toBe("column");
      expect(read.layout.gap).toBe(2);
      expect(read.layout.align).toBe("center");
      expect(read.flow).toEqual(["a", "b", "c"]);
    });

    it("takes a shape behind everything for the background, and its margins for the padding", () => {
      const s: LayerState = {
        elements: [box("bg", 10, 10, 50, 20, { groupId: "g" }), box("a", 14, 13, 10, 10, { groupId: "g" }), box("b", 26, 13, 30, 10, { groupId: "g" })],
        groups: [group("g")],
      };
      const read = readArrangement(s, "g");
      expect(read.background).toBe("bg");
      expect(read.flow).toEqual(["a", "b"]);
      expect(read.layout.padding).toEqual({ top: 3, right: 4, bottom: 7, left: 4 });
    });

    it("ignores hidden layers", () => {
      const s: LayerState = { elements: [box("a", 10, 10, 10, 10, { groupId: "g" }), box("h", 0, 50, 10, 10, { groupId: "g", visible: false }), box("b", 24, 10, 10, 10, { groupId: "g" })], groups: [group("g")] };
      const read = readArrangement(s, "g");
      expect(read.flow).toEqual(["a", "b"]);
      expect(read.layout.gap).toBe(4);
    });
  });

  describe("making a frame", () => {
    it("turns a group into a frame without moving a tidy arrangement", () => {
      const before: LayerState = { elements: [box("a", 10, 10, 10, 10, { groupId: "g" }), box("b", 23, 10, 20, 10, { groupId: "g" }), box("c", 46, 10, 10, 10, { groupId: "g" })], groups: [group("g")] };
      const made = addAutoLayout(before, ["g"], group("new"));
      expect(made?.frameId).toBe("g");
      const s = settle(before, (made as { state: LayerState }).state);
      expect(at(s, "a")).toEqual([10, 10, 10, 10]);
      expect(at(s, "b")).toEqual([23, 10, 20, 10]);
      expect(at(s, "c")).toEqual([46, 10, 10, 10]);
      // The first in the row is listed first in the Layers panel: last in the stack.
      expect(s.elements.map((e) => e.id)).toEqual(["c", "b", "a"]);
      expect(layoutOf(s, "g")).toMatchObject({ direction: "row", gap: 3, x: 10, y: 10, width: 46, height: 10 });
    });

    it("wraps loose layers in a new frame", () => {
      const before: LayerState = { elements: [box("below", 0, 0, 5, 5), box("a", 10, 10, 10, 5), box("b", 10, 17, 10, 5), box("above", 90, 0, 5, 5)], groups: [] };
      const made = addAutoLayout(before, ["a", "b"], group("f", { name: "Frame 1" }));
      expect(made?.frameId).toBe("f");
      const s = settle(before, (made as { state: LayerState }).state);
      expect(layoutOf(s, "f")).toMatchObject({ direction: "column", gap: 2, x: 10, y: 10, width: 10, height: 12 });
      expect(s.elements.find((e) => e.id === "a")?.groupId).toBe("f");
      expect(s.elements.find((e) => e.id === "below")?.groupId).toBeUndefined();
    });

    it("keeps a badge's background behind it, growing with the text", () => {
      const before: LayerState = {
        elements: [box("bg", 10, 10, 30, 11, { groupId: "g" }), words("t", "abcde", 13, 13, 10, 5, { groupId: "g", textMode: "point" })],
        groups: [group("g")],
      };
      const framed = settle(before, frameFromGroup(before, "g"));
      expect(framed.elements.find((e) => e.id === "bg")?.layoutItem?.pin).toMatchObject({ h: "both", v: "both" });
      expect(at(framed, "bg")).toEqual([10, 10, 30, 11]);
      // The text says more: it widens, and the background with it.
      const longer = { ...framed, elements: framed.elements.map((e) => (e.id === "t" ? ({ ...e, text: "abcdefghij", width: 20 } as LabelElement) : e)) };
      const s = settle(framed, longer);
      expect(at(s, "bg")).toEqual([10, 10, 40, 11]);
    });

    it("does nothing for an empty selection or a frame", () => {
      const s: LayerState = { elements: [box("a", 0, 0, 5, 5, { groupId: "g" })], groups: [group("g")] };
      expect(addAutoLayout(s, [], group("n"))).toBeNull();
      const framed = frameFromGroup(s, "g");
      expect(addAutoLayout(framed, ["g"], group("n"))).toBeNull();
      expect(frameFromGroup(framed, "g")).toBe(framed);
    });

    it("makes a frame of a frame's children: a frame nested in it", () => {
      const before: LayerState = { elements: [box("c", 40, 10, 10, 10, { groupId: "g" }), box("b", 10, 22, 10, 10, { groupId: "g" }), box("a", 10, 10, 10, 10, { groupId: "g" })], groups: [group("g")] };
      const made = addAutoLayout(before, ["a", "b"], group("inner"));
      const s = (made as { state: LayerState }).state;
      expect(s.groups.find((g) => g.id === "inner")).toMatchObject({ parentId: "g", layout: { direction: "column" } });
    });
  });

  describe("removing", () => {
    it("leaves the layers where the frame put them", () => {
      const before: LayerState = { elements: [box("a", 10, 10, 10, 10, { groupId: "g" }), box("b", 23, 10, 20, 10, { groupId: "g" })], groups: [group("g")] };
      const framed = settle(before, frameFromGroup(before, "g"));
      const s = settle(framed, removeAutoLayout(framed, "g"));
      expect(layoutOf(s, "g")).toBeUndefined();
      expect(at(s, "a")).toEqual([10, 10, 10, 10]);
      expect(at(s, "b")).toEqual([23, 10, 20, 10]);
      // What the layers were told as frame children goes with it.
      expect(s.elements.every((e) => e.layoutItem === undefined)).toBe(true);
    });
  });

  describe("children", () => {
    const framed = () => {
      const before: LayerState = { elements: [box("b", 23, 10, 20, 6, { groupId: "g" }), box("a", 10, 10, 10, 10, { groupId: "g" })], groups: [group("g")] };
      return settle(before, frameFromGroup(before, "g"));
    };

    it("finds the frame a layer is in", () => {
      const s = framed();
      expect(frameOfItem(s, "a")?.id).toBe("g");
      expect(frameOfItem(s, "g")).toBeNull();
    });

    it("stretches a child across the row", () => {
      const s0 = framed();
      const s = settle(s0, patchItem(s0, "b", { height: "fill" }));
      expect(at(s, "b")).toEqual([23, 10, 20, 10]);
      const back = settle(s, patchItem(s, "b", { height: null }));
      expect(back.elements.find((e) => e.id === "b")?.layoutItem?.height).toBeUndefined();
    });

    it("pins a child where it is, and takes it out of the row", () => {
      const s0 = framed();
      const s = settle(s0, pinItem(s0, "a", "right", "top"));
      expect(s.elements.find((e) => e.id === "a")?.layoutItem?.pin).toMatchObject({ h: "right", v: "top" });
      // b has the row to itself now.
      expect(at(s, "b").slice(0, 2)).toEqual([10, 10]);
      // And back in the flow.
      const flow = settle(s, patchItem(s, "a", { pin: null }));
      expect(flow.elements.find((e) => e.id === "a")?.layoutItem?.pin).toBeUndefined();
      expect(at(flow, "b")[0]).toBe(at(flow, "a")[0] + 10 + 3);
    });

    it("leaves a layer outside a frame alone", () => {
      const s: LayerState = { elements: [box("a", 0, 0, 5, 5)], groups: [] };
      expect(patchItem(s, "a", { width: "fill" })).toBe(s);
      expect(pinItem(s, "a", "left", "top")).toBe(s);
    });
  });

  describe("a background", () => {
    it("goes behind the frame's content, pinned to its edges", () => {
      const before: LayerState = { elements: [box("under", 0, 0, 5, 5), box("b", 23, 10, 20, 6, { groupId: "g" }), box("a", 10, 10, 10, 10, { groupId: "g" })], groups: [group("g")] };
      const framed = settle(before, frameFromGroup(before, "g"));
      const s = settle(framed, addBackground(framed, "g", box("bg", 0, 0, 1, 1)));
      expect(s.elements.map((e) => e.id)).toEqual(["under", "bg", "b", "a"]);
      expect(at(s, "bg")).toEqual([10, 10, 33, 10]);
      // Content untouched.
      expect(at(s, "a")).toEqual([10, 10, 10, 10]);
      expect(at(s, "b")).toEqual([23, 10, 20, 6]);
    });
  });
});
