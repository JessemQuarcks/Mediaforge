import { afterEach, describe, expect, it, vi } from "vitest";
import { clearOfTaken, inspectImage, measureImage, placementFor, placementsFor } from "./imageFiles";
import { PX_PER_MM } from "./units";

/** Where placed images land, and telling a real image from a file that only claims to be one. */

const label = { width: 100, height: 50 };
/** A picture `w` × `h` mm at 96 dpi. */
const px = (w: number, h: number) => ({ width: w * PX_PER_MM, height: h * PX_PER_MM });
type Box = { x: number; y: number; width: number; height: number };
const onLabel = (b: Box, l = label) => b.x >= -0.01 && b.y >= -0.01 && b.x + b.width <= l.width + 0.01 && b.y + b.height <= l.height + 0.01;
const overlap = (a: Box, b: Box) => a.x < b.x + b.width - 0.01 && b.x < a.x + a.width - 0.01 && a.y < b.y + b.height - 0.01 && b.y < a.y + a.height - 0.01;
const centre = (b: Box) => ({ x: b.x + b.width / 2, y: b.y + b.height / 2 });

describe("placementFor", () => {
  it("keeps a small image at its natural size, centred on the drop point", () => {
    const box = placementFor(px(20, 10), label, { x: 60, y: 30 });
    expect(box).toEqual({ x: 50, y: 25, width: 20, height: 10 });
  });

  it("centres on the label when there is no drop point", () => {
    expect(centre(placementFor(px(20, 10), label))).toEqual({ x: 50, y: 25 });
  });

  it("scales an image larger than the label down to 80% of it, in proportion", () => {
    const box = placementFor(px(800, 200), label);
    expect(box.width).toBeCloseTo(80);
    expect(box.height).toBeCloseTo(20);
  });

  it("nudges an image dropped near an edge back wholly onto the label", () => {
    expect(placementFor(px(20, 10), label, { x: 2, y: 1 })).toMatchObject({ x: 0, y: 0 });
    expect(placementFor(px(20, 10), label, { x: 99, y: 49 })).toMatchObject({ x: 80, y: 40 });
  });

  it("brings an image dropped far out on the pasteboard to the nearest spot on the label", () => {
    const box = placementFor(px(20, 10), label, { x: -300, y: 400 });
    expect(box).toMatchObject({ x: 0, y: 40 });
    expect(onLabel(box)).toBe(true);
  });

  it("falls back to a modest box when the size isn't known", () => {
    const box = placementFor(null, label);
    expect(box.width).toBeCloseTo(48);
    expect(box.height).toBeCloseTo(24);
    expect(onLabel(box)).toBe(true);
  });
});

describe("placementsFor", () => {
  it("places one image exactly as placementFor does", () => {
    expect(placementsFor([px(20, 10)], label, { x: 60, y: 30 })).toEqual([placementFor(px(20, 10), label, { x: 60, y: 30 })]);
    expect(placementsFor([], label)).toEqual([]);
  });

  it.each([2, 3, 5, 8, 13])("lays %i images out side by side: all on the label, none over another", (n) => {
    const boxes = placementsFor(Array.from({ length: n }, (_, i) => px(100 + i * 30, 60 + (i % 3) * 40)), label, { x: 50, y: 25 });
    expect(boxes).toHaveLength(n);
    expect(boxes.every((b) => onLabel(b))).toBe(true);
    for (let a = 0; a < n; a += 1) for (let b = a + 1; b < n; b += 1) expect(overlap(boxes[a], boxes[b])).toBe(false);
  });

  it("goes in reading order along a wide label, and down a tall one", () => {
    const wide = placementsFor([px(50, 50), px(50, 50), px(50, 50)], label);
    expect(wide.map((b) => b.y)).toEqual([wide[0].y, wide[0].y, wide[0].y]);
    expect(wide[0].x).toBeLessThan(wide[1].x);
    expect(wide[1].x).toBeLessThan(wide[2].x);
    const tall = placementsFor([px(50, 50), px(50, 50), px(50, 50)], { width: 40, height: 160 });
    expect(tall[0].y).toBeLessThan(tall[1].y);
    expect(tall[1].y).toBeLessThan(tall[2].y);
  });

  it("keeps small images at their own size, close together around the drop point", () => {
    const boxes = placementsFor([px(10, 10), px(10, 10)], label, { x: 50, y: 25 });
    expect(boxes.map((b) => [b.width, b.height])).toEqual([[10, 10], [10, 10]]);
    // Two 10 mm squares with a 2 mm gap, centred on the drop.
    expect(boxes[0]).toMatchObject({ x: 39, y: 20 });
    expect(boxes[1]).toMatchObject({ x: 51, y: 20 });
  });

  it("stays on the label when dropped in a corner or off it", () => {
    for (const at of [{ x: 0, y: 0 }, { x: 100, y: 50 }, { x: -500, y: 900 }]) {
      expect(placementsFor([px(60, 30), px(30, 60), px(90, 90), null], label, at).every((b) => onLabel(b))).toBe(true);
    }
  });

  it("keeps each image's proportions when it is scaled to its cell", () => {
    const [box] = placementsFor([px(400, 100), px(10, 10)], label);
    expect(box.width / box.height).toBeCloseTo(4, 1);
  });
});

describe("inspectImage", () => {
  afterEach(() => vi.unstubAllGlobals());
  const imageThat = (outcome: "loads" | "loadsEmpty" | "fails" | "hangs") =>
    class {
      onload: (() => void) | null = null;
      onerror: (() => void) | null = null;
      naturalWidth = 0;
      naturalHeight = 0;
      set src(_value: string) {
        setTimeout(() => {
          if (outcome === "loads") {
            this.naturalWidth = 640;
            this.naturalHeight = 480;
            this.onload?.();
          } else if (outcome === "loadsEmpty") this.onload?.();
          else if (outcome === "fails") this.onerror?.();
        }, 0);
      }
    };

  it("gives the size of an image that decodes", async () => {
    vi.stubGlobal("Image", imageThat("loads"));
    expect(await inspectImage("data:image/png;base64,AAAA")).toEqual({ state: "ok", size: { width: 640, height: 480 } });
    expect(await measureImage("data:image/png;base64,AAAA")).toEqual({ width: 640, height: 480 });
  });

  it("calls a file the browser cannot decode broken", async () => {
    vi.stubGlobal("Image", imageThat("fails"));
    expect(await inspectImage("data:image/png;base64,bm90IGFuIGltYWdl")).toEqual({ state: "broken" });
    expect(await measureImage("data:image/png;base64,bm90IGFuIGltYWdl")).toBeNull();
  });

  it("doesn't call it broken when it simply can't tell: no size of its own, or no answer in time", async () => {
    vi.stubGlobal("Image", imageThat("loadsEmpty"));
    expect(await inspectImage("data:image/svg+xml;base64,AAAA")).toEqual({ state: "unknown" });
    vi.stubGlobal("Image", imageThat("hangs"));
    expect(await inspectImage("data:image/png;base64,AAAA", 20)).toEqual({ state: "unknown" });
  });
});

describe("clearOfTaken", () => {
  const box = { x: 40, y: 20, width: 20, height: 10 };

  it("leaves a box alone when nothing sits exactly there", () => {
    expect(clearOfTaken(box, [{ x: 41, y: 20 }, { x: 0, y: 0 }], label)).toEqual(box);
  });

  it("steps a box down and to the right of a layer in exactly its place, and of the next one too", () => {
    expect(clearOfTaken(box, [{ x: 40, y: 20 }], label)).toEqual({ ...box, x: 42, y: 22 });
    expect(clearOfTaken(box, [{ x: 40, y: 20 }, { x: 42, y: 22 }], label)).toEqual({ ...box, x: 44, y: 24 });
  });

  it("stays on the label, and stops stepping at its far corner", () => {
    const corner = { x: 80, y: 40, width: 20, height: 10 };
    expect(clearOfTaken(corner, [{ x: 80, y: 40 }], label)).toEqual(corner);
    const near = clearOfTaken({ x: 79, y: 39, width: 20, height: 10 }, [{ x: 79, y: 39 }], label);
    expect(onLabel(near)).toBe(true);
    expect(near).toMatchObject({ x: 80, y: 40 });
  });
});
