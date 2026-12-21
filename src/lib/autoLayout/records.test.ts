import { describe, expect, it, vi } from "vitest";
import type { LabelDesign, LabelElement, TextElement } from "../../types";
import { DEFAULT_TYPOGRAPHY, NO_BORDER } from "../defaults";
import { DEFAULT_LAYOUT } from "./model";

// jsdom lays nothing out: type 2 mm a letter wide and 5 mm a line tall stands in for the browser's measuring.
vi.mock("./measure", () => ({
  domMeasurer: {
    point: (text: string) => ({ width: text.length * 2, height: 5 }),
    height: (text: string, _t: unknown, width: number) => Math.max(1, Math.ceil((text.length * 2) / width)) * 5,
  },
}));

const { rowDesign } = await import("../printData");

const base = { rotation: 0, visible: true, groupId: "f" };
const name: TextElement = { ...base, id: "name", type: "text", name: "Name", x: 5, y: 5, width: 8, height: 5, text: "Name", textMode: "point", typography: { ...DEFAULT_TYPOGRAPHY } };
const price = { ...base, id: "price", type: "shape", name: "Price", x: 15, y: 5, width: 10, height: 5, fill: "#000000", border: { ...NO_BORDER } } as LabelElement;
// The first in the row is the last in the stack.
const design: LabelDesign = {
  id: "d1",
  name: "Tag",
  width: 100,
  height: 30,
  unit: "mm",
  background: "#ffffff",
  border: { ...NO_BORDER },
  elements: [price, name],
  groups: [{ id: "f", name: "Frame", visible: true, collapsed: false, layout: { ...DEFAULT_LAYOUT, x: 5, y: 5, width: 20, height: 5 } }],
};

describe("auto layout in a print run", () => {
  const data = { rows: [["Name"], ["Dried lemon slices"], ["Fig"]], mapping: { name: 0 } };
  const at = (d: LabelDesign, id: string) => {
    const e = d.elements.find((x) => x.id === id) as LabelElement;
    return [e.x, e.width];
  };

  it("makes room in a frame for each record's words", () => {
    const long = rowDesign(design, data, 1);
    expect(at(long, "name")).toEqual([5, 36]);
    expect(at(long, "price")).toEqual([43, 10]);
    expect(long.groups?.[0].layout).toMatchObject({ x: 5, width: 48 });
    const short = rowDesign(design, data, 2);
    expect(at(short, "name")).toEqual([5, 6]);
    expect(at(short, "price")).toEqual([13, 10]);
  });

  it("leaves a record that changes nothing as the design itself", () => {
    expect(rowDesign(design, data, 0)).toBe(design);
  });
});
