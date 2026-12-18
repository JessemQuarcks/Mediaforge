import { describe, expect, it } from "vitest";
import type { GraphNode, NodeGraph, SmartFilter } from "../../types";
import {
  OUTPUT_ID,
  SOURCE_ID,
  addNode,
  appendBeforeOutput,
  arrange,
  asStack,
  canConnect,
  connect,
  disconnect,
  duplicateNode,
  feedsOutput,
  fromStack,
  graphKey,
  inputOf,
  isIdentity,
  layerRefs,
  moveNodes,
  moveOntoWire,
  removeNode,
  repairGraph,
  setNode,
  spliceOnWire,
  throughBypass,
  topoOrder,
} from "./model";

const blur = (id: string, radius = 2): SmartFilter => ({ id, enabled: true, settings: { kind: "gaussianBlur", radius }, blendMode: "normal", opacity: 100 });
const filterNode = (id: string): GraphNode => ({ id, kind: "filter", x: 0, y: 0, settings: { kind: "gaussianBlur", radius: 3 }, blendMode: "normal", opacity: 100 });
const blend = (id: string): GraphNode => ({ id, kind: "blend", x: 0, y: 0, blendMode: "multiply", opacity: 80 });
const wires = (g: NodeGraph) => g.wires.map((w) => `${w.from}>${w.to}.${w.port}`).sort();
const key = (g: NodeGraph) => graphKey(g, (s) => JSON.stringify(s));

/** Contents → a → b → output. */
const chain = () => fromStack([blur("a"), blur("b")]);

describe("a list of smart filters as a graph", () => {
  it("is the contents through each filter to the output, and back again", () => {
    const g = chain();
    expect(g.nodes.map((n) => n.kind)).toEqual(["source", "filter", "filter", "output"]);
    expect(wires(g)).toEqual(["a>b.in", "b>output.in", "source>a.in"]);
    expect(asStack(g)).toEqual({ filters: [blur("a"), blur("b")], usesMask: false });
    // A filter switched off in the list is a bypassed node, and the other way.
    const off = fromStack([{ ...blur("a"), enabled: false }]);
    expect(off.nodes[1]).toMatchObject({ enabled: false });
    expect(asStack(off)?.filters[0].enabled).toBe(false);
  });

  it("mixes the result back over the contents through the filter mask", () => {
    const g = fromStack([blur("a")], true);
    expect(g.nodes.map((n) => n.kind)).toEqual(["source", "filter", "mask", "mix", "output"]);
    const mix = g.nodes.find((n) => n.kind === "mix")!;
    expect(inputOf(g, mix.id, "a")).toBe(SOURCE_ID);
    expect(inputOf(g, mix.id, "b")).toBe("a");
    expect(asStack(g)).toEqual({ filters: [blur("a")], usesMask: true });
  });

  it("is no longer a list once it branches, blends or brings in another layer", () => {
    const branched = connect(addNode(chain(), blend("x")), "a", "x", "top");
    expect(asStack(branched)).toBeNull();
    const stray = addNode(chain(), { id: "l", kind: "layer", layerId: "logo", fit: "place", x: 0, y: 0 });
    expect(asStack(stray)).toBeNull();
    const inverted = setNode(fromStack([blur("a")], true), "filter-mask-mix", { invert: true } as Partial<GraphNode>);
    expect(asStack(inverted)).toBeNull();
  });

  it("with no filters changes nothing", () => {
    expect(isIdentity(fromStack([]))).toBe(true);
    expect(isIdentity(chain())).toBe(false);
    // Every filter bypassed: the contents again.
    const off = setNode(setNode(chain(), "a", { enabled: false }), "b", { enabled: false });
    expect(isIdentity(off)).toBe(true);
    expect(throughBypass(off, OUTPUT_ID)).toBe(SOURCE_ID);
  });
});

describe("wiring", () => {
  it("gives an input one wire, and lets an output feed many", () => {
    let g = addNode(chain(), blend("x"));
    g = connect(g, "a", "x", "base");
    g = connect(g, "b", "x", "top");
    g = connect(g, SOURCE_ID, "x", "base");
    expect(inputOf(g, "x", "base")).toBe(SOURCE_ID);
    expect(g.wires.filter((w) => w.from === SOURCE_ID)).toHaveLength(2);
    expect(disconnect(g, "x", "top").wires).toHaveLength(g.wires.length - 1);
  });

  it("refuses a loop, a wire out of the output, and a port the node doesn't have", () => {
    const g = chain();
    expect(canConnect(g, "b", "a", "in")).toBe(false);
    expect(connect(g, "b", "a", "in")).toBe(g);
    expect(canConnect(g, "a", "a", "in")).toBe(false);
    expect(canConnect(g, OUTPUT_ID, "a", "in")).toBe(false);
    expect(canConnect(g, "a", "b", "mask")).toBe(false);
    expect(canConnect(g, SOURCE_ID, "b", "in")).toBe(true);
  });

  it("puts a new node on a wire, or branches it off a node", () => {
    const g = chain();
    const onWire = addNode(g, filterNode("n"), { onWire: { from: "a", to: "b", port: "in" } });
    expect(wires(onWire)).toEqual(["a>n.in", "b>output.in", "n>b.in", "source>a.in"]);
    const branch = addNode(g, filterNode("n"), { after: "a" });
    expect(wires(branch)).toEqual(["a>b.in", "a>n.in", "b>output.in", "source>a.in"]);
    // Dragged out of an input: the new node feeds it.
    const into = addNode(g, filterNode("n"), { into: { to: OUTPUT_ID, port: "in" } });
    expect(inputOf(into, OUTPUT_ID, "in")).toBe("n");
  });

  it("closes the chain behind a deleted node, and keeps the output", () => {
    const g = removeNode(chain(), "a");
    expect(wires(g)).toEqual(["b>output.in", "source>b.in"]);
    expect(removeNode(g, OUTPUT_ID)).toBe(g);
  });

  it("moves a node to another wire: reordering", () => {
    // Contents → a → b → output becomes Contents → b → a → output.
    const g = moveOntoWire(chain(), "a", { from: "b", to: OUTPUT_ID, port: "in" });
    expect(wires(g)).toEqual(["a>output.in", "b>a.in", "source>b.in"]);
    expect(asStack(g)?.filters.map((f) => f.id)).toEqual(["b", "a"]);
    // Onto one of its own wires: nothing to do.
    expect(moveOntoWire(chain(), "a", { from: "a", to: "b", port: "in" })).toEqual(chain());
  });

  it("splices only where no loop is made", () => {
    // "a" already leads to "b": putting it after "b" as it stands would go round in a circle.
    const g = chain();
    expect(spliceOnWire(g, "a", { from: "b", to: OUTPUT_ID, port: "in" })).toBe(g);
    // A node off to one side goes on any wire.
    const side = addNode(g, blend("x"));
    expect(wires(spliceOnWire(side, "x", { from: SOURCE_ID, to: "a", port: "in" }))).toEqual(["a>b.in", "b>output.in", "source>x.base", "x>a.in"]);
  });

  it("duplicates a node with its inputs, feeding nothing yet", () => {
    const g = duplicateNode(chain(), "b", "b2");
    expect(inputOf(g, "b2", "in")).toBe("a");
    expect(g.wires.filter((w) => w.from === "b2")).toHaveLength(0);
    expect(feedsOutput(g).has("b2")).toBe(false);
  });

  it("adds a filter at the end of the flow", () => {
    const g = appendBeforeOutput(chain(), filterNode("z"));
    expect(wires(g)).toEqual(["a>b.in", "b>z.in", "source>a.in", "z>output.in"]);
    const empty: NodeGraph = { nodes: [{ id: OUTPUT_ID, kind: "output", x: 0, y: 0 }], wires: [] };
    expect(inputOf(appendBeforeOutput(empty, filterNode("z")), OUTPUT_ID, "in")).toBe("z");
  });
});

describe("order, layout and keys", () => {
  it("orders nodes after what is wired into them", () => {
    const order = topoOrder(connect(addNode(chain(), blend("x")), "b", "x", "base"));
    expect(order.indexOf(SOURCE_ID)).toBeLessThan(order.indexOf("a"));
    expect(order.indexOf("a")).toBeLessThan(order.indexOf("b"));
    expect(order.indexOf("b")).toBeLessThan(order.indexOf("x"));
  });

  it("tidies into columns left to right, the output last", () => {
    const g = arrange(moveNodes(chain(), { a: { x: 900, y: 500 }, [OUTPUT_ID]: { x: 0, y: 0 } }));
    const x = (id: string) => g.nodes.find((n) => n.id === id)!.x;
    expect(x(SOURCE_ID)).toBeLessThan(x("a"));
    expect(x("a")).toBeLessThan(x("b"));
    expect(x("b")).toBeLessThan(x(OUTPUT_ID));
  });

  it("keys the picture, not the layout: moving and renaming change nothing", () => {
    const g = chain();
    expect(key(moveNodes(g, { a: { x: 500, y: 500 } }))).toBe(key(g));
    expect(key(setNode(g, "a", { name: "Soften" }))).toBe(key(g));
    expect(key(setNode(g, "a", { enabled: false }))).not.toBe(key(g));
    // A node that doesn't feed the output doesn't matter either.
    expect(key(addNode(g, blend("x")))).toBe(key(g));
  });

  it("lists the other layers the output draws on", () => {
    const layer: GraphNode = { id: "l", kind: "layer", layerId: "logo", fit: "place", x: 0, y: 0 };
    const unused = addNode(chain(), layer);
    expect(layerRefs(unused)).toEqual([]);
    const used = connect(connect(addNode(unused, blend("x")), "l", "x", "top"), "x", OUTPUT_ID, "in");
    expect(layerRefs(used)).toEqual(["logo"]);
  });
});

describe("a graph read from a file", () => {
  it("is made sound: no loops, one wire per input, one output, known nodes only", () => {
    const g = repairGraph({
      nodes: [...chain().nodes, { id: "out2", kind: "output", x: 0, y: 0 }, { ...filterNode("a") }],
      wires: [
        { from: SOURCE_ID, to: "a", port: "in" },
        { from: "a", to: "b", port: "in" },
        { from: "b", to: "a", port: "in" },
        { from: "b", to: OUTPUT_ID, port: "in" },
        { from: "ghost", to: OUTPUT_ID, port: "in" },
        { from: "a", to: "out2", port: "in" },
      ],
    });
    expect(g.nodes.filter((n) => n.kind === "output")).toHaveLength(1);
    expect(g.nodes.filter((n) => n.id === "a")).toHaveLength(1);
    expect(wires(g)).toEqual(["a>b.in", "b>output.in", "source>a.in"]);
    // No output at all: one is added.
    expect(repairGraph({ nodes: [{ id: "s", kind: "source", x: 0, y: 0 }], wires: [] }).nodes.map((n) => n.kind)).toEqual(["source", "output"]);
  });
});
