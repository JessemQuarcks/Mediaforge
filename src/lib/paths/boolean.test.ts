import { describe, expect, it } from "vitest";
import type { PathOp, Subpath, VectorPath } from "../../types";
import { mapPath, parsePathD, pathBounds, segmentCount } from "./bezier";
import { shapePath } from "../shapes";
import { combinePaths, mergeComponents, sameArea, stackComponents } from "./boolean";

/**
 * Boolean operations on outlines. Every result is held against the pixels
 * the same operations give when painted (`sameArea`), over shapes that
 * overlap, sit side by side, sit inside one another, only touch, or are the
 * very same shape — and what comes back is checked to be one clean outline
 * made of the curves that went in.
 */

const OPS: PathOp[] = ["combine", "subtract", "intersect", "exclude"];

const shape = (kind: Parameters<typeof shapePath>[0], x: number, y: number, w: number, h: number, opts: Parameters<typeof shapePath>[3] = {}): VectorPath => {
  const path = parsePathD(shapePath(kind, w, h, opts));
  const move = (p: { x: number; y: number }) => ({ x: p.x + x, y: p.y + y });
  return {
    subpaths: path.subpaths.map((sp) => ({
      ...sp,
      points: sp.points.map((p) => ({ ...p, ...move(p), ...(p.in ? { in: move(p.in) } : {}), ...(p.out ? { out: move(p.out) } : {}) })),
    })),
  };
};
const rect = (x: number, y: number, w: number, h: number) => shape("rectangle", x, y, w, h);
const ellipse = (x: number, y: number, w: number, h: number) => shape("ellipse", x, y, w, h);

const anchors = (p: VectorPath) => p.subpaths.reduce((n, sp) => n + sp.points.length, 0);
const ops = (p: VectorPath) => p.subpaths.map((sp) => sp.op);
const corners = (sp: Subpath) => sp.points.map((p) => [Math.round(p.x * 100) / 100, Math.round(p.y * 100) / 100]);

/** Combine, and hold the outline against the painted operations. */
const combined = (paths: VectorPath[], op: PathOp): VectorPath => {
  const out = combinePaths(paths, op);
  expect(out, `${op}: resolved`).not.toBeNull();
  expect(sameArea(paths, op, out!), `${op}: same area as painted`).toBe(true);
  return out!;
};

describe("two rectangles that overlap", () => {
  const a = rect(0, 0, 40, 30);
  const b = rect(20, 10, 40, 30);

  it("unite into one outline of eight corners, with no anchor left inside", () => {
    const out = combined([a, b], "combine");
    expect(out.subpaths).toHaveLength(1);
    expect(new Set(corners(out.subpaths[0]).map(String))).toEqual(
      new Set([[0, 0], [40, 0], [40, 10], [60, 10], [60, 40], [20, 40], [20, 30], [0, 30]].map(String))
    );
    // Straight edges stay straight: no handles appear.
    expect(out.subpaths[0].points.every((p) => !p.in && !p.out)).toBe(true);
  });

  it("subtract the front one, leaving an L", () => {
    const out = combined([a, b], "subtract");
    expect(out.subpaths).toHaveLength(1);
    expect(new Set(corners(out.subpaths[0]).map(String))).toEqual(new Set([[0, 0], [40, 0], [40, 10], [20, 10], [20, 30], [0, 30]].map(String)));
  });

  it("intersect to the part they share", () => {
    const out = combined([a, b], "intersect");
    expect(out.subpaths).toHaveLength(1);
    expect(new Set(corners(out.subpaths[0]).map(String))).toEqual(new Set([[20, 10], [40, 10], [40, 30], [20, 30]].map(String)));
  });

  it("exclude the overlap, leaving two pieces that meet at two corners", () => {
    const out = combined([a, b], "exclude");
    expect(anchors(out)).toBe(12);
    expect(ops(out).every((op) => op === "combine")).toBe(true);
  });
});

describe("shapes in every arrangement, under every operation", () => {
  const cases: [string, VectorPath[]][] = [
    ["rectangle and ellipse overlapping", [rect(0, 0, 40, 30), ellipse(25, 15, 30, 30)]],
    ["two circles overlapping", [ellipse(0, 0, 30, 30), ellipse(18, 4, 30, 30)]],
    ["rectangles side by side, sharing an edge", [rect(0, 0, 20, 20), rect(20, 0, 20, 20)]],
    ["rectangles sharing part of an edge", [rect(0, 0, 20, 20), rect(20, 5, 20, 30)]],
    ["rectangles overlapping with an edge in common", [rect(0, 0, 30, 20), rect(10, 0, 30, 20)]],
    ["one rectangle inside another", [rect(0, 0, 40, 40), rect(10, 10, 15, 15)]],
    ["a circle inside a rectangle, touching nothing", [rect(0, 0, 50, 50), ellipse(15, 15, 20, 20)]],
    ["a rectangle inside another, on its edge", [rect(0, 0, 40, 40), rect(0, 10, 15, 15)]],
    ["shapes apart", [rect(0, 0, 10, 10), ellipse(30, 30, 10, 10)]],
    ["rectangles touching at a corner", [rect(0, 0, 20, 20), rect(20, 20, 20, 20)]],
    ["circles touching at a point", [ellipse(0, 0, 20, 20), ellipse(20, 0, 20, 20)]],
    ["the same rectangle twice", [rect(5, 5, 30, 20), rect(5, 5, 30, 20)]],
    ["the same circle twice", [ellipse(5, 5, 30, 30), ellipse(5, 5, 30, 30)]],
    ["a star over a circle", [ellipse(0, 0, 40, 40), shape("star", 10, 5, 45, 45, { sides: 5 })]],
    ["a polygon over a rounded rectangle", [shape("rectangle", 0, 0, 50, 30, { cornerRadius: 8 }), shape("polygon", 20, 10, 40, 40, { sides: 6 })]],
    ["a heart over a speech bubble", [shape("speech", 0, 0, 50, 40), shape("heart", 20, 10, 40, 36)]],
    ["rounded rectangles overlapping at their corners", [shape("rectangle", 0, 0, 30, 30, { cornerRadius: 10 }), shape("rectangle", 22, 22, 30, 30, { cornerRadius: 10 })]],
    ["three shapes in a row", [rect(0, 0, 30, 20), ellipse(20, 0, 30, 20), rect(40, 5, 30, 20)]],
    ["a cross of two bars over a ring's worth of circle", [rect(0, 15, 60, 10), rect(25, 0, 10, 40), ellipse(10, 0, 40, 40)]],
    ["a drop and a burst", [shape("drop", 0, 0, 30, 45), shape("burst", 10, 15, 40, 40, { sides: 12 })]],
  ];
  for (const [name, paths] of cases) {
    for (const op of OPS) {
      it(`${name}: ${op}`, () => {
        const out = combined(paths, op);
        // Whatever comes back is a path the tools can edit: closed components of at least two anchors.
        for (const sp of out.subpaths) {
          expect(sp.closed).toBe(true);
          expect(sp.points.length).toBeGreaterThanOrEqual(2);
        }
      });
    }
  }
});

describe("what the outline is made of", () => {
  it("side by side, two rectangles unite with no seam: four corners", () => {
    const out = combined([rect(0, 0, 20, 20), rect(20, 0, 20, 20)], "combine");
    expect(out.subpaths).toHaveLength(1);
    expect(new Set(corners(out.subpaths[0]).map(String))).toEqual(new Set([[0, 0], [40, 0], [40, 20], [0, 20]].map(String)));
  });

  it("keeps the circle's own arcs: uniting two circles adds anchors only where they cross", () => {
    const one = ellipse(0, 0, 30, 30);
    const out = combined([one, ellipse(18, 0, 30, 30)], "combine");
    expect(out.subpaths).toHaveLength(1);
    // Each circle is four arcs; the lens between them takes away two anchors and the crossings add two.
    expect(anchors(out)).toBeLessThanOrEqual(anchors(one) * 2);
    // The far left of the first circle is still an anchor, exactly where it was, with its handles.
    const left = out.subpaths[0].points.find((p) => Math.abs(p.x) < 1e-6 && Math.abs(p.y - 15) < 1e-6);
    expect(left).toBeDefined();
    expect(left?.in && left?.out).toBeTruthy();
    expect(left?.smooth).toBe(true);
  });

  it("a hole is a component that subtracts, after the outline it is cut from", () => {
    const out = combined([rect(0, 0, 40, 40), ellipse(10, 10, 20, 20)], "subtract");
    expect(ops(out)).toEqual(["combine", "subtract"]);
    expect(pathBounds({ subpaths: [out.subpaths[0]] })).toMatchObject({ width: 40, height: 40 });
    // An island in the hole comes after both, and combines again.
    const ring = combined([out, rect(17, 17, 6, 6)], "combine");
    expect(ops(ring)).toEqual(["combine", "subtract", "combine"]);
  });

  it("gives nothing where nothing is left", () => {
    expect(combined([rect(0, 0, 10, 10), rect(30, 30, 10, 10)], "intersect").subpaths).toEqual([]);
    expect(combined([rect(5, 5, 10, 10), rect(0, 0, 40, 40)], "subtract").subpaths).toEqual([]);
    expect(combined([rect(0, 0, 10, 10), rect(0, 0, 10, 10)], "exclude").subpaths).toEqual([]);
  });

  it("subtracts every shape after the first from the first", () => {
    const out = combined([rect(0, 0, 60, 20), ellipse(5, 5, 10, 10), ellipse(25, 5, 10, 10), ellipse(45, 5, 10, 10)], "subtract");
    expect(ops(out)).toEqual(["combine", "subtract", "subtract", "subtract"]);
  });

  it("can be combined again: a result is an ordinary path", () => {
    const first = combined([rect(0, 0, 40, 30), ellipse(25, 15, 30, 30)], "combine");
    const second = combined([first, rect(10, 20, 50, 8)], "subtract");
    const third = combined([second, shape("star", 0, 0, 60, 45, { sides: 7 })], "intersect");
    expect(third.subpaths.length).toBeGreaterThan(0);
    // And taking away one of its own parts leaves no stray slivers along the shared edges.
    const back = combined([first, ellipse(25, 15, 30, 30)], "subtract");
    expect(back.subpaths).toHaveLength(1);
    expect(back.subpaths[0].points.length).toBeLessThanOrEqual(8);
  });
});

describe("a path's own components", () => {
  const withOp = (p: VectorPath, op: PathOp): Subpath[] => p.subpaths.map((sp) => ({ ...sp, op }));

  it("merge into one outline that covers the same area", () => {
    const path: VectorPath = {
      subpaths: [...withOp(rect(0, 0, 40, 30), "combine"), ...withOp(ellipse(25, 15, 30, 30), "combine"), ...withOp(rect(10, 10, 12, 12), "subtract"), ...withOp(ellipse(0, 0, 14, 14), "exclude")],
    };
    const out = mergeComponents(path);
    expect(out).not.toBeNull();
    // Held against the components painted in order, each with its own operation.
    expect(sameArea([path], "combine", out!)).toBe(true);
    expect(out!.subpaths.length).toBeGreaterThanOrEqual(2);
  });

  it("untangle an outline that crosses itself, as it fills: a figure of eight is two loops", () => {
    const eight: VectorPath = {
      subpaths: [{ closed: true, op: "combine", points: [{ x: 0, y: 0 }, { x: 20, y: 20 }, { x: 20, y: 0 }, { x: 0, y: 20 }] }],
    };
    const out = mergeComponents(eight)!;
    expect(sameArea([eight], "combine", out)).toBe(true);
    expect(out.subpaths).toHaveLength(2);
    expect(out.subpaths.map(segmentCount)).toEqual([3, 3]);
  });

  it("close an open component with a straight line, as it fills", () => {
    const open: VectorPath = { subpaths: [{ closed: false, op: "combine", points: [{ x: 0, y: 0 }, { x: 20, y: 0 }, { x: 10, y: 15 }] }] };
    const out = combined([open, rect(5, -5, 10, 30)], "intersect");
    expect(out.subpaths).toHaveLength(1);
    expect(out.subpaths[0].closed).toBe(true);
  });

  it("leave a path with nothing drawn as nothing", () => {
    expect(mergeComponents({ subpaths: [] })).toEqual({ subpaths: [] });
    expect(mergeComponents({ subpaths: [{ closed: true, op: "combine", points: [{ x: 1, y: 1 }] }] })).toEqual({ subpaths: [] });
  });
});

describe("the check and the fallback", () => {
  it("tells an outline that covers the wrong area", () => {
    const paths = [rect(0, 0, 40, 30), rect(20, 10, 40, 30)];
    expect(sameArea(paths, "combine", combinePaths(paths, "combine")!)).toBe(true);
    expect(sameArea(paths, "combine", combinePaths(paths, "intersect")!)).toBe(false);
    expect(sameArea(paths, "subtract", rect(0, 0, 40, 30))).toBe(false);
    expect(sameArea(paths, "intersect", { subpaths: [] })).toBe(false);
  });

  it("keeps the components with their operations where that says the same thing", () => {
    const a = rect(0, 0, 40, 30);
    const b = ellipse(25, 15, 30, 30);
    const kept = stackComponents([a, b], "subtract")!;
    expect(ops(kept)).toEqual(["combine", "subtract"]);
    expect(sameArea([a, b], "subtract", kept)).toBe(true);
    // A shape that is itself several components can't be said that way.
    expect(stackComponents([a, combinePaths([rect(0, 0, 40, 40), ellipse(10, 10, 20, 20)], "subtract")!], "intersect")).toBeNull();
  });
});

describe("shapes thrown together at random", () => {
  it("are never combined into the wrong area, and almost always resolve", () => {
    let seed = 20261214;
    const rnd = () => (seed = (Math.imul(seed, 1103515245) + 12345) >>> 0) / 4294967296;
    const kinds = ["rectangle", "ellipse", "triangle", "polygon", "star", "heart", "arrow", "cross", "drop", "speech", "burst"] as const;
    const make = (grid: boolean): VectorPath => {
      const kind = kinds[Math.floor(rnd() * kinds.length)];
      // On a grid, as shapes drawn with Snap on are: edges that line up are the hard case.
      const q = (v: number) => (grid ? Math.round(v / 5) * 5 : v);
      const w = Math.max(5, q(8 + rnd() * 40));
      const h = Math.max(5, q(8 + rnd() * 40));
      const x = q(rnd() * 40);
      const y = q(rnd() * 40);
      const turn = grid ? (rnd() < 0.5 ? 0 : Math.PI / 2) : rnd() * Math.PI * 2;
      const c = Math.cos(turn);
      const s = Math.sin(turn);
      const base = parsePathD(shapePath(kind, w, h, { sides: 3 + Math.floor(rnd() * 6), cornerRadius: kind === "rectangle" && rnd() < 0.4 ? q(rnd() * 6) : 0 }));
      return mapPath(base, (p) => ({ x: x + (p.x - w / 2) * c - (p.y - h / 2) * s + w / 2, y: y + (p.x - w / 2) * s + (p.y - h / 2) * c + h / 2 }));
    };
    let runs = 0;
    let unresolved = 0;
    const wrong: string[] = [];
    for (const grid of [false, true]) {
      for (let i = 0; i < 60; i += 1) {
        const paths = Array.from({ length: 2 + Math.floor(rnd() * 3) }, () => make(grid));
        for (const op of OPS) {
          runs += 1;
          const out = combinePaths(paths, op);
          if (!out) unresolved += 1;
          else if (!sameArea(paths, op, out)) wrong.push(`${grid ? "grid" : "free"} #${i} ${op}`);
        }
      }
    }
    expect(wrong).toEqual([]);
    // Outlines that only graze each other can defeat it; the editor then keeps the components instead.
    expect(unresolved / runs).toBeLessThan(0.03);
  }, 60000);
});
