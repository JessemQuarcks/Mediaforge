import { describe, expect, it } from "vitest";
import type { LabelDesign, RasterElement } from "../../types";
import { NO_BORDER } from "../defaults";
import { MAX_ELEMENTS } from "../storage";
import type { Merged } from "./place";
import { placePanorama } from "./place";

const design: LabelDesign = {
  id: "d1",
  name: "Label",
  width: 100,
  height: 50,
  unit: "mm",
  background: "#ffffff",
  border: { ...NO_BORDER },
  elements: [{ id: "photo", type: "image", name: "Photo", x: 0, y: 0, width: 10, height: 10, rotation: 0, visible: true, src: "x.png", fit: "fill" }],
};
const merged = (overrides: Partial<Merged> = {}): Merged => ({
  width: 1000,
  height: 250,
  layers: [
    { name: "left", x: 0, y: 0, width: 600, height: 250, src: "data:image/png;base64,AA", mask: { src: "data:image/png;base64,BB", pxWidth: 150, pxHeight: 63 } },
    { name: "right", x: 400, y: 0, width: 600, height: 250, src: "data:image/png;base64,CC", mask: null },
  ],
  layout: "cylindrical",
  dropped: [],
  notes: [],
  cropped: true,
  ...overrides,
});
const ids = () => {
  let n = 0;
  return () => `id${(n += 1)}`;
};

describe("placing a panorama", () => {
  it("adds a group of pixel layers on top, fitted inside the label and centred", () => {
    const placed = placePanorama(design, merged(), { hide: [], name: "Panorama" }, ids())!;
    expect(placed.groupId).toBe("id1");
    expect(placed.design.groups).toEqual([{ id: "id1", name: "Panorama", visible: true, collapsed: false }]);
    const [left, right] = placed.design.elements.slice(1) as RasterElement[];
    // 1000 × 250 px into 100 × 50 mm: 0.1 mm a pixel, 12.5 mm from the top.
    expect(left).toMatchObject({ type: "raster", name: "left", x: 0, y: 12.5, width: 60, height: 25, pxWidth: 600, pxHeight: 250, groupId: "id1" });
    expect(left.mask).toEqual({ src: "data:image/png;base64,BB", pxWidth: 150, pxHeight: 63, enabled: true });
    expect(right).toMatchObject({ x: 40, width: 60 });
    expect("mask" in right).toBe(false);
    expect(placed.design.elements[0]).toBe(design.elements[0]);
  });

  it("hides the layers it was made from", () => {
    const placed = placePanorama(design, merged(), { hide: ["photo"], name: "Panorama" }, ids())!;
    expect(placed.design.elements[0].visible).toBe(false);
  });

  it("refuses when the design has no room for the layers", () => {
    const full = { ...design, elements: Array.from({ length: MAX_ELEMENTS - 1 }, (_, i) => ({ ...design.elements[0], id: `e${i}` })) };
    expect(placePanorama(full, merged(), { hide: [], name: "Panorama" }, ids())).toBeNull();
  });
});
