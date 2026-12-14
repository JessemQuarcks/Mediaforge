import { describe, expect, it } from "vitest";
import type { ActionDef, ActionStep } from "../actions/model";
import {
  batchSupport,
  DEFAULT_BATCH,
  describeResize,
  filterOnlyStack,
  formatFor,
  MAX_OUTPUT_PX,
  numberedName,
  planNames,
  safeFileStem,
  sanitizeBatch,
  sequenceDigits,
  sortFiles,
  stemOf,
  targetSize,
} from "./plan";
import type { NamingSettings, ResizeSettings } from "./plan";

const resize = (over: Partial<ResizeSettings>): ResizeSettings => ({ ...DEFAULT_BATCH.resize, ...over });
const naming = (over: Partial<NamingSettings> = {}): NamingSettings => ({ ...DEFAULT_BATCH.naming, ...over });
const files = (...names: string[]) => names.map((name) => ({ name }));

describe("dimensions", () => {
  const src = { width: 4000, height: 3000 };

  it("keeps the original size, or scales by a percentage", () => {
    expect(targetSize(src, resize({ mode: "original" }))).toEqual(src);
    expect(targetSize(src, resize({ mode: "scale", percent: 50 }))).toEqual({ width: 2000, height: 1500 });
    // A percentage says how big outright: over 100 enlarges whatever "enlarge" says.
    expect(targetSize(src, resize({ mode: "scale", percent: 200, enlarge: false }))).toEqual({ width: 8000, height: 6000 });
  });

  it("fits inside a box, keeping proportions", () => {
    expect(targetSize(src, resize({ mode: "fit", width: 1000, height: 1000 }))).toEqual({ width: 1000, height: 750 });
    expect(targetSize({ width: 3000, height: 4000 }, resize({ mode: "fit", width: 1000, height: 1000 }))).toEqual({ width: 750, height: 1000 });
    expect(targetSize(src, resize({ mode: "fit", width: 1920, height: 1080 }))).toEqual({ width: 1440, height: 1080 });
  });

  it("sets the width, the height or the long edge", () => {
    expect(targetSize(src, resize({ mode: "width", width: 800 }))).toEqual({ width: 800, height: 600 });
    expect(targetSize(src, resize({ mode: "height", height: 600 }))).toEqual({ width: 800, height: 600 });
    expect(targetSize(src, resize({ mode: "longEdge", edge: 2000 }))).toEqual({ width: 2000, height: 1500 });
    expect(targetSize({ width: 3000, height: 4000 }, resize({ mode: "longEdge", edge: 2000 }))).toEqual({ width: 1500, height: 2000 });
  });

  it("leaves a picture already smaller alone unless told to enlarge", () => {
    const small = { width: 400, height: 300 };
    expect(targetSize(small, resize({ mode: "width", width: 800 }))).toEqual(small);
    expect(targetSize(small, resize({ mode: "fit", width: 2000, height: 2000 }))).toEqual(small);
    expect(targetSize(small, resize({ mode: "width", width: 800, enlarge: true }))).toEqual({ width: 800, height: 600 });
  });

  it("never asks for more than a canvas holds, or less than a pixel", () => {
    const huge = targetSize({ width: 10000, height: 100 }, resize({ mode: "scale", percent: 1000 }));
    expect(huge.width).toBe(MAX_OUTPUT_PX);
    expect(targetSize({ width: 5000, height: 2 }, resize({ mode: "width", width: 10 }))).toEqual({ width: 10, height: 1 });
  });

  it("says the resize in words", () => {
    expect(describeResize(resize({ mode: "fit", width: 1920, height: 1080 }))).toBe("fitted inside 1920 × 1080 px, never enlarged");
    expect(describeResize(resize({ mode: "original" }))).toBe("original size");
  });
});

describe("formats", () => {
  it("keeps what a browser can write and turns the rest into PNG", () => {
    expect(formatFor({ name: "a.jpg", type: "image/jpeg" }, "original")).toBe("jpeg");
    expect(formatFor({ name: "a.JPEG" }, "original")).toBe("jpeg");
    expect(formatFor({ name: "a.png", type: "image/png" }, "original")).toBe("png");
    expect(formatFor({ name: "a.webp", type: "image/webp" }, "original")).toBe("webp");
    expect(formatFor({ name: "a.webp", type: "image/webp" }, "original", false)).toBe("png");
    for (const [name, type] of [["a.gif", "image/gif"], ["a.bmp", "image/bmp"], ["a.avif", "image/avif"], ["a.svg", "image/svg+xml"]]) {
      expect(formatFor({ name, type }, "original")).toBe("png");
    }
  });

  it("uses the chosen format for everything", () => {
    expect(formatFor({ name: "a.png", type: "image/png" }, "jpeg")).toBe("jpeg");
    expect(formatFor({ name: "a.jpg", type: "image/jpeg" }, "webp")).toBe("webp");
  });
});

describe("file names", () => {
  it("uses the original name with the new extension", () => {
    expect(planNames(files("holiday/IMG_0042.JPG", "b.png"), ["jpeg", "webp"], naming())).toEqual(["IMG_0042.jpg", "b.webp"]);
    expect(stemOf("archive.tar.gz")).toBe("archive.tar");
    expect(stemOf(".hidden")).toBe(".hidden");
  });

  it("adds a sequence number that follows the picture's place in the list", () => {
    expect(planNames(files("a.png", "b.png", "c.png"), ["png", "png", "png"], naming({ sequence: true }))).toEqual(["a-001.png", "b-002.png", "c-003.png"]);
    expect(planNames(files("a.png", "b.png"), ["png", "png"], naming({ sequence: true, start: 98, digits: 2, separator: "_" }))).toEqual(["a_98.png", "b_99.png"]);
  });

  it("widens the number when the last one needs more digits", () => {
    const many = Array.from({ length: 1200 }, (_, i) => ({ name: `p${i}.png` }));
    const n = naming({ sequence: true, digits: 2 });
    expect(sequenceDigits(n, many.length)).toBe(4);
    const names = planNames(many, many.map(() => "png" as const), n);
    expect(names[0]).toBe("p0-0001.png");
    expect(names[1199]).toBe("p1199-1200.png");
  });

  it("one name for all always carries the number, with text before and after", () => {
    expect(planNames(files("x.jpg", "y.jpg"), ["jpeg", "jpeg"], naming({ base: "custom", custom: "product", sequence: false, prefix: "shop_", suffix: "_web" }))).toEqual([
      "shop_product_web-001.jpg",
      "shop_product_web-002.jpg",
    ]);
  });

  it("never gives two outputs one name", () => {
    // The same file name from two folders, and two formats collapsing into one.
    expect(planNames(files("a/pic.png", "b/pic.png", "pic.jpg", "PIC.gif"), ["jpeg", "jpeg", "jpeg", "jpeg"], naming())).toEqual([
      "pic.jpg",
      "pic (2).jpg",
      "pic (3).jpg",
      "PIC (4).jpg",
    ]);
    expect(numberedName("pic.jpg", 2)).toBe("pic (2).jpg");
  });

  it("makes names every file system takes", () => {
    expect(safeFileStem('a/b:c*d?"e<f>g|h')).toBe("a_b_c_d__e_f_g_h");
    expect(safeFileStem("  report.  ")).toBe("report");
    expect(safeFileStem("CON")).toBe("_CON");
    expect(safeFileStem("...")).toBe("image");
    expect(safeFileStem("x".repeat(400))).toHaveLength(180);
    expect(planNames(files("a.png"), ["png"], naming({ prefix: "2026/" }))).toEqual(["2026_a.png"]);
  });

  it("orders pictures by name, numbers as numbers", () => {
    expect(sortFiles(files("img10.png", "img2.png", "Img1.png")).map((f) => f.name)).toEqual(["Img1.png", "img2.png", "img10.png"]);
  });
});

describe("remembered settings", () => {
  it("keeps what is usable and replaces the rest", () => {
    expect(sanitizeBatch(null)).toEqual(DEFAULT_BATCH);
    expect(sanitizeBatch({ format: "tiff", quality: 400, resize: { mode: "stretch", width: -3 }, naming: { digits: 99, separator: "/" }, onExists: "explode" })).toEqual(DEFAULT_BATCH);
    const kept = sanitizeBatch({ actionId: "a1", format: "webp", quality: 72.4, resize: { mode: "fit", width: 800, height: 600, enlarge: true }, naming: { base: "custom", custom: "x", sequence: true, start: 5, digits: 4, separator: "_" }, onExists: "skip" });
    expect(kept).toMatchObject({ actionId: "a1", format: "webp", quality: 72, onExists: "skip" });
    expect(kept.resize).toMatchObject({ mode: "fit", width: 800, height: 600, enlarge: true });
    expect(kept.naming).toMatchObject({ base: "custom", custom: "x", sequence: true, start: 5, digits: 4, separator: "_" });
  });
});

describe("actions in a batch", () => {
  const step = (label: string, ops: ActionStep["ops"], enabled = true): ActionStep => ({ id: label, label, enabled, ops });
  const action = (steps: ActionStep[]): ActionDef => ({ id: "a", name: "Test", steps, created: 0 });

  it("counts the steps that will play", () => {
    const a = action([
      step("Blur", [{ op: "command", command: { type: "filter", settings: { kind: "gaussianBlur", radius: 2 } as never } }]),
      step("Off", [{ op: "command", command: { type: "selectAll" } }], false),
      step("Brush", [{ op: "unsupported", reason: "a brush stroke" }]),
    ]);
    expect(batchSupport(a)).toEqual({ steps: 1, blocked: [] });
  });

  it("spots an action that is nothing but filters, which a worker can do alone", () => {
    const blur = { op: "command", command: { type: "filter", settings: { kind: "gaussianBlur", radius: 2 } as never } } as const;
    const noise = { op: "command", command: { type: "filter", settings: { kind: "addNoise", amount: 5, seed: 1 } as never } } as const;
    expect(filterOnlyStack(action([step("Blur", [blur]), step("Noise", [noise])]))?.map((f) => f.kind)).toEqual(["gaussianBlur", "addNoise"]);
    // Steps switched off don't count either way.
    expect(filterOnlyStack(action([step("Blur", [blur]), step("Select", [{ op: "command", command: { type: "selectAll" } }], false)]))).toHaveLength(1);
    // Anything else in it — a selection, a layer edit — and it needs the document.
    expect(filterOnlyStack(action([step("Select", [{ op: "command", command: { type: "selectAll" } }]), step("Blur", [blur])]))).toBeNull();
    expect(filterOnlyStack(action([step("Blur", [blur]), step("Opacity", [{ op: "editLayers", target: { kind: "selected" }, layerType: "image", patch: { set: { opacity: 50 }, merge: {}, remove: [] } }])]))).toBeNull();
    // A warp may pull the picture out of its frame.
    expect(filterOnlyStack(action([step("Warp", [{ op: "command", command: { type: "filter", settings: { kind: "puppetWarp" } as never } }])]))).toBeNull();
    expect(filterOnlyStack(action([]))).toBeNull();
  });

  it("names the steps a batch can't run — unless they are switched off", () => {
    const fill = { op: "command", command: { type: "fill", settings: {} as never } } as const;
    const blocked = batchSupport(action([step("Fill", [fill]), step("Reselect", [{ op: "command", command: { type: "reselect" } }])]));
    expect(blocked.steps).toBe(2);
    expect(blocked.blocked.map((b) => b.label)).toEqual(["Fill", "Reselect"]);
    expect(batchSupport(action([step("Fill", [fill], false)])).blocked).toEqual([]);
  });
});
