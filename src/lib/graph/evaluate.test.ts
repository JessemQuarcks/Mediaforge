import { beforeEach, describe, expect, it } from "vitest";
import type { GraphNode, NodeGraph } from "../../types";
import type { Pixels } from "../filters/noise";
import { combine } from "./combine";
import type { GraphEnv } from "./evaluate";
import { clearGraphPictures, evaluateNode, nodeKeys } from "./evaluate";
import { OUTPUT_ID, SOURCE_ID, addNode, connect, fromStack, moveNodes, setNode } from "./model";

/** A 1 × 1 picture of one grey value: enough to follow what each node did. */
const grey = (v: number, a = 255): Pixels => ({ width: 1, height: 1, data: new Uint8ClampedArray([v, v, v, a]) });
const value = (p: Pixels | null) => (p ? p.data[0] : null);
const settingsKey = (s: object) => JSON.stringify(s);

/** An environment whose "filter" adds the radius to the grey value, and counts every call. */
const fakeEnv = (source = 100) => {
  const calls = { source: 0, filter: 0, combine: 0, adjust: 0 };
  const env: GraphEnv = {
    width: 1,
    height: 1,
    pad: 0,
    pxScale: 1,
    source: { key: `src${source}`, get: async () => ((calls.source += 1), grey(source)) },
    layer: (node) => (node.layerId === "logo" ? { key: "logo", get: async () => grey(40) } : null),
    mask: (node) => (node.from === "filterMask" ? { key: "fm", get: async () => grey(255) } : null),
    filter: async (img, entry) => {
      calls.filter += 1;
      return grey(img.data[0] + (entry.settings.kind === "gaussianBlur" ? entry.settings.radius : 0));
    },
    adjust: async (img) => ((calls.adjust += 1), img ? grey(255 - img.data[0]) : null),
    combine: async (req) => ((calls.combine += 1), combine(req)),
  };
  return { env, calls };
};

const blur = (id: string, radius: number) => ({ id, enabled: true, settings: { kind: "gaussianBlur" as const, radius }, blendMode: "normal" as const, opacity: 100 });
const run = (g: NodeGraph, env: GraphEnv, id = OUTPUT_ID) => evaluateNode(g, id, env, nodeKeys(g, env, settingsKey));

beforeEach(() => clearGraphPictures());

describe("drawing a graph", () => {
  it("runs a chain in order", async () => {
    const { env } = fakeEnv();
    const g = fromStack([blur("a", 5), blur("b", 7)]);
    expect(value(await run(g, env))).toBe(112);
    expect(value(await run(g, env, "a"))).toBe(105);
  });

  it("draws a branch used twice once, and redraws only what a change is upstream of", async () => {
    const { env, calls } = fakeEnv();
    // Contents → a, then a → b and a → c, blended.
    let g = fromStack([blur("a", 5), blur("b", 7)]);
    g = addNode(g, { id: "c", kind: "filter", x: 0, y: 0, settings: { kind: "gaussianBlur", radius: 20 }, blendMode: "normal", opacity: 100 }, { after: "a" });
    g = addNode(g, { id: "x", kind: "blend", x: 0, y: 0, blendMode: "normal", opacity: 50 });
    g = connect(connect(connect(g, "b", "x", "base"), "c", "x", "top"), "x", OUTPUT_ID, "in");
    // b = 112, c = 125; half and half.
    expect(value(await run(g, env))).toBe(119);
    expect(calls).toMatchObject({ source: 1, filter: 3, combine: 1 });

    // Change c only: a and b are kept.
    const changed = setNode(g, "c", { settings: { kind: "gaussianBlur", radius: 40 } } as Partial<GraphNode>);
    expect(value(await run(changed, env))).toBe(129);
    expect(calls).toMatchObject({ source: 1, filter: 4, combine: 2 });

    // Moving a node on the canvas draws nothing again.
    await run(moveNodes(changed, { c: { x: 300, y: 300 } }), env);
    expect(calls).toMatchObject({ source: 1, filter: 4, combine: 2 });
  });

  it("passes the main input through a bypassed node", async () => {
    const { env, calls } = fakeEnv();
    const g = setNode(fromStack([blur("a", 5), blur("b", 7)]), "a", { enabled: false });
    expect(value(await run(g, env))).toBe(107);
    expect(calls.filter).toBe(1);
  });

  it("mixes through a mask, and shows what is above whole when there is none", async () => {
    const { env } = fakeEnv();
    const masked = fromStack([blur("a", 50)], true);
    // The fake filter mask is white: the filtered picture everywhere.
    expect(value(await run(masked, env))).toBe(150);
    const inverted = setNode(masked, "filter-mask-mix", { invert: true } as Partial<GraphNode>);
    expect(value(await run(inverted, env))).toBe(100);
    // A layer mask this layer doesn't have masks nothing.
    const none = setNode(masked, "filter-mask", { from: "layerMask" } as Partial<GraphNode>);
    expect(value(await run(none, env))).toBe(150);
  });

  it("brings in another layer, and gives nothing for one that is gone", async () => {
    const { env } = fakeEnv();
    let g = fromStack([]);
    g = addNode(g, { id: "l", kind: "layer", layerId: "logo", fit: "place", x: 0, y: 0 });
    g = connect(g, "l", OUTPUT_ID, "in");
    expect(value(await run(g, env))).toBe(40);
    const gone = setNode(g, "l", { layerId: "deleted" } as Partial<GraphNode>);
    expect(await run(gone, env)).toBeNull();
  });

  it("runs adjustments, and an output with nothing wired in is empty", async () => {
    const { env } = fakeEnv();
    let g = fromStack([]);
    g = addNode(g, { id: "adj", kind: "adjustment", x: 0, y: 0, adjustment: { kind: "invert" } }, { onWire: { from: SOURCE_ID, to: OUTPUT_ID, port: "in" } });
    expect(value(await run(g, env))).toBe(155);
    expect(await run({ ...g, wires: [] }, env)).toBeNull();
  });

  it("keys a node by what it is and what feeds it", () => {
    const { env } = fakeEnv();
    const g = fromStack([blur("a", 5), blur("b", 7)]);
    const keys = nodeKeys(g, env, settingsKey);
    const other = nodeKeys(setNode(g, "b", { opacity: 50 } as Partial<GraphNode>), env, settingsKey);
    expect(other.get("a")).toBe(keys.get("a"));
    expect(other.get("b")).not.toBe(keys.get("b"));
    // The output shows what is wired into it; other contents are another picture altogether.
    expect(keys.get(OUTPUT_ID)).toBe(keys.get("b"));
    expect(nodeKeys(g, fakeEnv(7).env, settingsKey).get("a")).not.toBe(keys.get("a"));
  });
});
