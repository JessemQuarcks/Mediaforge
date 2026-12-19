import { describe, expect, it } from "vitest";
import type { FreeformPoint } from "../../types";
import { normalizeAdjustment } from "../styleStorage";
import {
  addPoint,
  defaultFreeform,
  gridMesh,
  hexToLab,
  imageSize,
  insertMeshLines,
  labToHex,
  meshFromPoints,
  meshLines,
  meshParamAt,
  normalizeFreeform,
  pointsColorAt,
  removeMeshLines,
  removePoint,
  renderFreeform,
  resizeMesh,
  updateNode,
  updatePoint,
  withMode,
} from "./model";
import type { FreeformFill } from "./model";

const size = { width: 100, height: 50 };
let n = 0;
const ids = () => `p${(n += 1)}`;

const point = (x: number, y: number, color: string, spread = 0.3): FreeformPoint => ({ id: ids(), x, y, color, spread });
const pixel = (img: { width: number; data: Uint8ClampedArray }, x: number, y: number) => Array.from(img.data.slice((y * img.width + x) * 4, (y * img.width + x) * 4 + 4));
const near = (a: number[], b: number[], within = 3) => a.every((v, i) => Math.abs(v - b[i]) <= within);
const rgb = (hex: string) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));

describe("colour", () => {
  it("goes to OKLab and back unchanged", () => {
    for (const hex of ["#000000", "#ffffff", "#ff0000", "#00ff00", "#0000ff", "#3ec6c1", "#808080"]) expect(labToHex(hexToLab(hex))).toBe(hex);
  });
});

describe("points", () => {
  const fill = (points: FreeformPoint[]): FreeformFill => ({ ...defaultFreeform(), mode: "points", points });

  it("are their own colour exactly where they sit, and blend between", () => {
    const pts = [point(0.1, 0.5, "#ff0000"), point(0.9, 0.5, "#0000ff")];
    expect(pointsColorAt(pts, 0.1, 0.5, size)).toBe("#ff0000");
    expect(pointsColorAt(pts, 0.9, 0.5, size)).toBe("#0000ff");
    const middle = rgb(pointsColorAt(pts, 0.5, 0.5, size)!);
    // Half way, both colours in equal parts, blended in OKLab: brighter than an sRGB average's purple.
    expect(middle[0]).toBeGreaterThan(100);
    expect(middle[2]).toBeGreaterThan(100);
    expect(middle[0] + middle[2]).toBeGreaterThan(255);
  });

  it("reach further with a wider spread", () => {
    const narrow = [point(0.1, 0.5, "#ff0000", 0.1), point(0.9, 0.5, "#0000ff", 0.1)];
    const wide = [point(0.1, 0.5, "#ff0000", 0.6), point(0.9, 0.5, "#0000ff", 0.1)];
    const red = (pts: FreeformPoint[]) => rgb(pointsColorAt(pts, 0.6, 0.5, size)!)[0];
    expect(red(wide)).toBeGreaterThan(red(narrow) + 40);
  });

  it("measure in mm, so a spread is round on a long, thin box", () => {
    const pts = [point(0.5, 0.5, "#ffffff", 0.1), point(0, 0, "#000000", 0.1)];
    const thin = { width: 200, height: 20 };
    // 5 mm right and 5 mm down are as far from the point: the same colour.
    expect(pointsColorAt(pts, 0.5 + 5 / 200, 0.5, thin)).toBe(pointsColorAt(pts, 0.5, 0.5 + 5 / 20, thin));
  });

  it("render every pixel, and nothing without a point", () => {
    const img = renderFreeform(fill([point(0, 0, "#ff0000"), point(1, 1, "#00ff00")]), 40, 20, size);
    expect(img.data.length).toBe(40 * 20 * 4);
    expect(near(pixel(img, 0, 0), [255, 0, 0, 255], 8)).toBe(true);
    expect(near(pixel(img, 39, 19), [0, 255, 0, 255], 8)).toBe(true);
    const empty = renderFreeform(fill([]), 4, 4, size);
    expect(Array.from(empty.data).every((v) => v === 0)).toBe(true);
    const one = renderFreeform(fill([point(0.3, 0.3, "#3ec6c1")]), 4, 4, size);
    expect(near(pixel(one, 3, 3), [...rgb("#3ec6c1"), 255], 1)).toBe(true);
  });

  it("are added, moved, recoloured, spread and deleted, within bounds", () => {
    let f = fill([]);
    f = addPoint(f, { id: "a", x: 0.5, y: 0.5, color: "#112233", spread: 0.3 });
    f = updatePoint(f, "a", { x: 9, y: -9, color: "#ABCDEF", spread: 99 });
    expect(f.points[0]).toEqual({ id: "a", x: 2, y: -1, color: "#abcdef", spread: 2 });
    expect(updatePoint(f, "a", { color: "red" }).points[0].color).toBe("#abcdef");
    expect(removePoint(f, "a").points).toEqual([]);
  });
});

describe("the mesh", () => {
  const corners = (x: number, y: number) => (x < 0.5 ? (y < 0.5 ? "#ff0000" : "#0000ff") : y < 0.5 ? "#00ff00" : "#ffff00");

  it("covers the box, with each node's colour where it sits", () => {
    const mesh = gridMesh(2, 2, corners);
    expect(mesh.nodes).toHaveLength(9);
    const img = renderFreeform({ ...defaultFreeform(), mode: "mesh", mesh }, 200, 200, { width: 40, height: 40 });
    // Half a pixel in, a hint of the neighbours already shows (sRGB is steep near black).
    expect(near(pixel(img, 0, 0), [255, 0, 0, 255], 24)).toBe(true);
    expect(near(pixel(img, 199, 199), [255, 255, 0, 255], 12)).toBe(true);
    expect(Array.from({ length: 200 * 200 }, (_, k) => img.data[k * 4 + 3]).every((a) => a === 255)).toBe(true);
  });

  it("bends smoothly where a node is pulled, and leaves what it no longer covers clear", () => {
    const pulled = updateNode({ ...defaultFreeform(), mode: "mesh", mesh: gridMesh(2, 2, corners) }, 2, { x: 0.6, y: 0.2 });
    const img = renderFreeform(pulled, 40, 40, { width: 40, height: 40 });
    // The top-right corner was pulled in: nothing is there now.
    expect(pixel(img, 39, 0)[3]).toBe(0);
    expect(pixel(img, 20, 30)[3]).toBe(255);
    // A curve, not a straight edge: the line from the pulled corner bows between its nodes.
    // Rows first (3 of them), then columns: the right-hand column is the sixth line.
    const right = meshLines(pulled.mesh)[5];
    const straight = right.every((p, k, all) => k === 0 || k === all.length - 1 || Math.abs((p.x - all[0].x) * (all[all.length - 1].y - all[0].y) - (p.y - all[0].y) * (all[all.length - 1].x - all[0].x)) < 1e-6);
    expect(straight).toBe(false);
  });

  it("knows where on the lattice a point of the box is", () => {
    const mesh = gridMesh(2, 2, corners);
    const at = meshParamAt(mesh, 0.25, 0.75)!;
    expect(at.u).toBeCloseTo(0.5, 2);
    expect(at.v).toBeCloseTo(1.5, 2);
    expect(meshParamAt(mesh, 1.5, 0.5)).toBeNull();
  });

  it("gains a row and a column through a click, keeping its shape and the nodes it had", () => {
    const mesh = gridMesh(2, 2, corners);
    const added = insertMeshLines(mesh, 0.5, 1.5)!;
    expect(added.mesh.columns).toBe(3);
    expect(added.mesh.rows).toBe(3);
    expect(added.mesh.nodes).toHaveLength(16);
    expect(added.mesh.nodes[added.index]).toMatchObject({ x: 0.25, y: 0.75 });
    // Every old node is still there, as it was.
    for (const node of mesh.nodes) expect(added.mesh.nodes).toContainEqual(node);
    // On a line already one way: only the other is added.
    const column = insertMeshLines(mesh, 0.5, 1)!;
    expect([column.mesh.columns, column.mesh.rows]).toEqual([3, 2]);
    expect(column.mesh.nodes[column.index]).toMatchObject({ x: 0.25, y: 0.5 });
    expect(insertMeshLines(mesh, 1, 1)).toBeNull();
  });

  it("loses the inner row and column through a node, but never its edges", () => {
    const mesh = gridMesh(2, 2, corners);
    const less = removeMeshLines(mesh, 4)!;
    expect([less.columns, less.rows]).toEqual([1, 1]);
    expect(less.nodes.map((n) => [n.x, n.y])).toEqual([[0, 0], [1, 0], [0, 1], [1, 1]]);
    // An edge node: only the line that runs inside goes.
    expect(removeMeshLines(mesh, 1)).toMatchObject({ columns: 1, rows: 2 });
    expect(removeMeshLines(mesh, 0)).toBeNull();
  });

  it("is made finer or coarser from the surface it has", () => {
    const mesh = gridMesh(2, 2, corners);
    const finer = resizeMesh(mesh, 4, 4);
    expect(finer.nodes).toHaveLength(25);
    expect(finer.nodes[0]).toEqual({ x: 0, y: 0, color: "#ff0000" });
    expect(finer.nodes[12]).toMatchObject({ x: 0.5, y: 0.5 });
    expect(resizeMesh(mesh, 2, 2)).toBe(mesh);
  });

  it("starts out looking like the points it was made from", () => {
    const pts = [point(0.1, 0.1, "#ff0000"), point(0.9, 0.9, "#0000ff")];
    const mesh = meshFromPoints(pts, 3, 3, size);
    expect(mesh.nodes[0].color).toBe(pointsColorAt(pts, 0, 0, size));
    expect(mesh.nodes[15].color).toBe(pointsColorAt(pts, 1, 1, size));
  });
});

describe("a freeform gradient fill", () => {
  it("keeps both modes, painting with the one chosen", () => {
    const f = defaultFreeform("points", size, ids);
    expect(f.points).toHaveLength(4);
    expect(f.mesh).toMatchObject({ columns: 3, rows: 3 });
    expect(withMode(f, "mesh")).toMatchObject({ mode: "mesh", points: f.points, mesh: f.mesh });
    expect(withMode(f, "points")).toBe(f);
  });

  it("is drawn at a size that keeps up while dragged and stays smooth when not", () => {
    expect(imageSize({ width: 100, height: 50 }, false)).toEqual({ width: 600, height: 300 });
    expect(imageSize({ width: 100, height: 50 }, true)).toEqual({ width: 250, height: 125 });
    expect(imageSize({ width: 1000, height: 10 }, false)).toEqual({ width: 960, height: 10 });
  });

  it("is read back from a save, anything unusable put right", () => {
    const saved = JSON.parse(JSON.stringify(withMode(defaultFreeform("points", size, ids), "mesh")));
    expect(normalizeAdjustment(saved)).toEqual(saved);
    const broken = normalizeFreeform({
      mode: "sideways",
      points: [{ id: "x", x: 50, y: "a", color: "blue", spread: -1 }, { id: "x", x: 0.5, y: 0.5, color: "#ABCDEF", spread: 0.5 }, "junk"],
      mesh: { columns: 2, rows: 2, nodes: [{ x: 0, y: 0, color: "#000000" }] },
    });
    expect(broken.mode).toBe("points");
    expect(broken.points).toHaveLength(2);
    expect(broken.points[0]).toMatchObject({ id: "x", x: 2, y: 0.5, color: "#808080", spread: 0.02 });
    expect(broken.points[1].id).not.toBe("x");
    expect(broken.points[1].color).toBe("#abcdef");
    // Nine nodes were promised, one came: a fresh mesh.
    expect(broken.mesh.nodes).toHaveLength(16);
  });
});
