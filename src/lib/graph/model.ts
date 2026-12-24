/**
 * The filter graph of a smart object, as data: what its nodes are, how they
 * may be wired, and every edit the graph editor makes — all pure, each
 * returning a new graph (or the same one when there was nothing to do).
 *
 * A graph is acyclic and has exactly one output. An input port takes one
 * wire; an output feeds any number of them, which is what a branch is.
 * Drawing it is in `evaluate.ts`; the editor is `FilterGraphEditor`.
 */
import type { GraphNode, GraphNodeKind, GraphPort, GraphWire, NodeGraph, SmartFilter, SmartObjectElement } from "../../types";
import { adjustmentLabel } from "../adjustments";
import { filterLabel } from "../filters";
import { newId } from "../units";
import { tr } from "../../i18n";
import { byCodeUnit } from "../sort";

export const MAX_GRAPH_NODES = 48;

/** The inputs of each kind of node, top to bottom. */
export const PORTS: Record<GraphNodeKind, GraphPort[]> = {
  source: [],
  layer: [],
  mask: [],
  filter: ["in"],
  adjustment: ["in"],
  blend: ["base", "top"],
  mix: ["a", "b", "mask"],
  output: ["in"],
};

/** The input that passes through when a node is bypassed — and that a node spliced onto a wire is fed by. */
export const MAIN_PORT: Record<GraphNodeKind, GraphPort | null> = {
  source: null,
  layer: null,
  mask: null,
  filter: "in",
  adjustment: "in",
  blend: "base",
  mix: "b",
  output: "in",
};

export const PORT_LABELS: Record<GraphPort, string> = {
  get in() { return tr("graph.portIn"); },
  get base() { return tr("graph.portBase"); },
  get top() { return tr("graph.portTop"); },
  get a() { return tr("graph.portBelow"); },
  get b() { return tr("graph.portAbove"); },
  get mask() { return tr("graph.portMask"); },
};

export const KIND_LABELS: Record<GraphNodeKind, string> = {
  get source() { return tr("graph.kindSource"); },
  get layer() { return tr("graph.kindLayer"); },
  get mask() { return tr("graph.kindMask"); },
  get filter() { return tr("graph.kindFilter"); },
  get adjustment() { return tr("graph.kindAdjustment"); },
  get blend() { return tr("graph.kindBlend"); },
  get mix() { return tr("graph.kindMix"); },
  get output() { return tr("graph.kindOutput"); },
};

export const isOn = (node: GraphNode) => node.enabled !== false;
export const hasOutput = (node: GraphNode) => node.kind !== "output";
export const isInputNode = (node: GraphNode) => PORTS[node.kind].length === 0;

export const nodeById = (graph: NodeGraph, id: string | null | undefined): GraphNode | null =>
  (id && graph.nodes.find((n) => n.id === id)) || null;

/** What a node is called where nothing else names it: its own name, or what it does. */
export const nodeTitle = (node: GraphNode, names?: { layer?: (id: string) => string | null; channel?: (id: string) => string | null }): string => {
  if (node.name) return node.name;
  switch (node.kind) {
    case "filter":
      return filterLabel(node.settings);
    case "adjustment":
      return adjustmentLabel(node.adjustment);
    case "layer":
      return names?.layer?.(node.layerId) ?? KIND_LABELS.layer;
    case "mask":
      return node.from === "filterMask"
        ? tr("graph.maskFilterMask")
        : node.from === "layerMask"
          ? tr("graph.maskLayerMask")
          : node.from === "channel"
            ? (node.channelId && names?.channel?.(node.channelId)) || tr("graph.maskSavedSelection")
            : tr("graph.maskSelection");
    default:
      return KIND_LABELS[node.kind];
  }
};

/* -------------------------------------------------------------------------
 * Reading the wiring
 * ---------------------------------------------------------------------- */

/** The node feeding `port` of `to`, or null when nothing is wired in. */
export const inputOf = (graph: NodeGraph, to: string, port: GraphPort): string | null =>
  graph.wires.find((w) => w.to === to && w.port === port)?.from ?? null;

/** The wires leading out of a node. */
export const wiresFrom = (graph: NodeGraph, from: string): GraphWire[] => graph.wires.filter((w) => w.from === from);

const sameWire = (a: GraphWire, b: GraphWire) => a.from === b.from && a.to === b.to && a.port === b.port;

/** Is there a way from `from` down the wires to `to`? (A node reaches itself.) */
export const reaches = (graph: NodeGraph, from: string, to: string): boolean => {
  const seen = new Set<string>();
  const stack = [from];
  while (stack.length) {
    const id = stack.pop() as string;
    if (id === to) return true;
    if (seen.has(id)) continue;
    seen.add(id);
    for (const w of graph.wires) if (w.from === id) stack.push(w.to);
  }
  return false;
};

/** Whether `from`'s output may be wired into `port` of `to`: both exist, the port is `to`'s, and no loop is made. */
export const canConnect = (graph: NodeGraph, from: string, to: string, port: GraphPort): boolean => {
  const a = nodeById(graph, from);
  const b = nodeById(graph, to);
  if (!a || !b || !hasOutput(a) || !PORTS[b.kind].includes(port)) return false;
  return !reaches(graph, to, from);
};

/** Every node the output depends on, the output included. */
export const feedsOutput = (graph: NodeGraph): Set<string> => {
  const out = new Set<string>();
  const stack = graph.nodes.filter((n) => n.kind === "output").map((n) => n.id);
  while (stack.length) {
    const id = stack.pop() as string;
    if (out.has(id)) continue;
    out.add(id);
    for (const w of graph.wires) if (w.to === id) stack.push(w.from);
  }
  return out;
};

/** The nodes in an order in which each comes after everything wired into it. */
export const topoOrder = (graph: NodeGraph): string[] => {
  const order: string[] = [];
  const state = new Map<string, 1 | 2>();
  const visit = (id: string) => {
    if (state.has(id)) return;
    state.set(id, 1);
    for (const w of graph.wires) if (w.to === id && nodeById(graph, w.from)) visit(w.from);
    state.set(id, 2);
    order.push(id);
  };
  for (const n of graph.nodes) visit(n.id);
  return order;
};

/**
 * What a node shows once bypassed nodes are stepped over: the id of the
 * node whose own work is seen at `id`, or null when that is nothing.
 */
export const throughBypass = (graph: NodeGraph, id: string | null): string | null => {
  let cur = id;
  for (let i = 0; cur && i <= graph.nodes.length; i += 1) {
    const node = nodeById(graph, cur);
    if (!node) return null;
    if (isOn(node) && node.kind !== "output") return cur;
    const port = MAIN_PORT[node.kind];
    if (!port) return null;
    let next = inputOf(graph, cur, port);
    // A bypassed mask mix with nothing above shows what is below.
    if (!next && node.kind === "mix") next = inputOf(graph, cur, "a");
    cur = next;
  }
  return cur;
};

/** The graph changes nothing: its output is the layer's own contents, untouched. */
export const isIdentity = (graph: NodeGraph): boolean => {
  const out = graph.nodes.find((n) => n.kind === "output");
  if (!out) return true;
  const shown = nodeById(graph, throughBypass(graph, out.id));
  return shown?.kind === "source";
};

/* -------------------------------------------------------------------------
 * Editing
 * ---------------------------------------------------------------------- */

/** Wire `from` into `port` of `to`, in place of whatever was there. Unchanged when that isn't allowed. */
export const connect = (graph: NodeGraph, from: string, to: string, port: GraphPort): NodeGraph => {
  if (!canConnect(graph, from, to, port)) return graph;
  if (inputOf(graph, to, port) === from) return graph;
  return { ...graph, wires: [...graph.wires.filter((w) => !(w.to === to && w.port === port)), { from, to, port }] };
};

export const disconnect = (graph: NodeGraph, to: string, port: GraphPort): NodeGraph =>
  inputOf(graph, to, port) === null ? graph : { ...graph, wires: graph.wires.filter((w) => !(w.to === to && w.port === port)) };

export const setNode = (graph: NodeGraph, id: string, patch: Partial<GraphNode>): NodeGraph => ({
  ...graph,
  nodes: graph.nodes.map((n) => (n.id === id ? ({ ...n, ...patch } as GraphNode) : n)),
});

export const moveNodes = (graph: NodeGraph, at: Record<string, { x: number; y: number }>): NodeGraph => ({
  ...graph,
  nodes: graph.nodes.map((n) => (at[n.id] ? { ...n, x: Math.round(at[n.id].x), y: Math.round(at[n.id].y) } : n)),
});

/** Put `nodeId` on a wire: the wire's source feeds its main input, and it feeds the wire's end. */
export const spliceOnWire = (graph: NodeGraph, nodeId: string, wire: GraphWire): NodeGraph => {
  const node = nodeById(graph, nodeId);
  const port = node ? MAIN_PORT[node.kind] : null;
  if (!node || !port || !hasOutput(node) || !graph.wires.some((w) => sameWire(w, wire))) return graph;
  if (wire.from === nodeId || wire.to === nodeId) return graph;
  const without = { ...graph, wires: graph.wires.filter((w) => !sameWire(w, wire)) };
  const fed = connect(without, wire.from, nodeId, port);
  const done = connect(fed, nodeId, wire.to, wire.port);
  // Either half refused (it would loop): leave the graph as it was.
  return fed === without || done === fed ? graph : done;
};

export interface AddOptions {
  /** Put the node on this wire. */
  onWire?: GraphWire | null;
  /** Or feed its main input from this node — a new branch. */
  after?: string | null;
  /** Or wire it into this input (a wire dragged out of an input into empty space). */
  into?: { to: string; port: GraphPort } | null;
}

/** Add a node, wired as asked. Unchanged when the graph is full. */
export const addNode = (graph: NodeGraph, node: GraphNode, opts: AddOptions = {}): NodeGraph => {
  if (graph.nodes.length >= MAX_GRAPH_NODES || nodeById(graph, node.id)) return graph;
  if (node.kind === "output") return graph;
  const added = { ...graph, nodes: [...graph.nodes, node] };
  if (opts.onWire) {
    const spliced = spliceOnWire(added, node.id, opts.onWire);
    if (spliced !== added) return spliced;
  }
  if (opts.into) return connect(added, node.id, opts.into.to, opts.into.port);
  const port = MAIN_PORT[node.kind];
  if (opts.after && port) return connect(added, opts.after, node.id, port);
  return added;
};

/** A node's wires taken out, what it fed now fed by what fed its main input. The node stays, unwired. */
const detach = (graph: NodeGraph, id: string): NodeGraph => {
  const node = nodeById(graph, id);
  if (!node) return graph;
  const port = MAIN_PORT[node.kind];
  const feeder = port ? inputOf(graph, id, port) : null;
  const wires: GraphWire[] = [];
  for (const w of graph.wires) {
    if (w.to === id) continue;
    if (w.from === id) {
      if (feeder) wires.push({ ...w, from: feeder });
      continue;
    }
    wires.push(w);
  }
  return { ...graph, wires };
};

/** Delete a node. A chain it was part of closes up behind it. The output can't be deleted. */
export const removeNode = (graph: NodeGraph, id: string): NodeGraph => {
  const node = nodeById(graph, id);
  if (!node || node.kind === "output") return graph;
  const healed = detach(graph, id);
  return { ...healed, nodes: healed.nodes.filter((n) => n.id !== id) };
};

/** Move a node to another place in the flow: off where it was (the gap closes), onto `wire`. */
export const moveOntoWire = (graph: NodeGraph, id: string, wire: GraphWire): NodeGraph => {
  const node = nodeById(graph, id);
  if (!node || !MAIN_PORT[node.kind] || !hasOutput(node) || wire.from === id || wire.to === id) return graph;
  const healed = detach(graph, id);
  const target = healed.wires.find((w) => sameWire(w, wire));
  if (!target) return graph;
  const moved = spliceOnWire(healed, id, target);
  return moved === healed ? graph : moved;
};

/** A copy of a node beside it, fed by the same inputs and feeding nothing yet. */
export const duplicateNode = (graph: NodeGraph, id: string, copyId: string = newId()): NodeGraph => {
  const node = nodeById(graph, id);
  if (!node || node.kind === "output" || graph.nodes.length >= MAX_GRAPH_NODES) return graph;
  const copy = { ...node, id: copyId, x: node.x + 24, y: node.y + 150 } as GraphNode;
  return {
    nodes: [...graph.nodes, copy],
    wires: [...graph.wires, ...graph.wires.filter((w) => w.to === id).map((w) => ({ ...w, to: copyId }))],
  };
};

/* -------------------------------------------------------------------------
 * Laying it out
 * ---------------------------------------------------------------------- */

export const GRID_X = 230;
export const GRID_Y = 190;

/** Tidy the graph into columns, left to right in the order things happen; the output last. */
export const arrange = (graph: NodeGraph): NodeGraph => {
  const depth = new Map<string, number>();
  for (const id of topoOrder(graph)) {
    let d = 0;
    for (const w of graph.wires) if (w.to === id) d = Math.max(d, (depth.get(w.from) ?? 0) + 1);
    depth.set(id, d);
  }
  const last = Math.max(0, ...depth.values());
  for (const n of graph.nodes) if (n.kind === "output") depth.set(n.id, Math.max(last, 1));
  const rows = new Map<number, number>();
  // Within a column: the order the nodes already have, top to bottom.
  const byY = [...graph.nodes].sort((a, b) => a.y - b.y || a.x - b.x);
  const at: Record<string, { x: number; y: number }> = {};
  for (const n of byY) {
    const col = depth.get(n.id) ?? 0;
    const row = rows.get(col) ?? 0;
    rows.set(col, row + 1);
    at[n.id] = { x: 40 + col * GRID_X, y: 40 + row * GRID_Y };
  }
  return moveNodes(graph, at);
};

/* -------------------------------------------------------------------------
 * To and from a list of smart filters
 * ---------------------------------------------------------------------- */

export const SOURCE_ID = "source";
export const OUTPUT_ID = "output";
const LIST_MASK_ID = "filter-mask";
const LIST_MIX_ID = "filter-mask-mix";

/**
 * A list of smart filters as the graph it amounts to: the contents, each
 * filter in turn, and — with a filter mask — the result mixed back over the
 * contents through it. Ids are stable, so the same list gives the same graph.
 */
export const fromStack = (filters: SmartFilter[] = [], hasMask = false): NodeGraph => {
  const nodes: GraphNode[] = [{ id: SOURCE_ID, kind: "source", x: 40, y: 40 }];
  const wires: GraphWire[] = [];
  let prev = SOURCE_ID;
  filters.forEach((f, i) => {
    nodes.push({
      id: f.id,
      kind: "filter",
      x: 40 + (i + 1) * GRID_X,
      y: 40,
      settings: f.settings,
      blendMode: f.blendMode,
      opacity: f.opacity,
      ...(f.enabled ? {} : { enabled: false }),
    });
    wires.push({ from: prev, to: f.id, port: "in" });
    prev = f.id;
  });
  let col = filters.length + 1;
  if (hasMask && filters.length) {
    nodes.push({ id: LIST_MASK_ID, kind: "mask", from: "filterMask", x: 40 + (col - 1) * GRID_X, y: 40 + GRID_Y });
    nodes.push({ id: LIST_MIX_ID, kind: "mix", x: 40 + col * GRID_X, y: 40 });
    wires.push({ from: SOURCE_ID, to: LIST_MIX_ID, port: "a" }, { from: prev, to: LIST_MIX_ID, port: "b" }, { from: LIST_MASK_ID, to: LIST_MIX_ID, port: "mask" });
    prev = LIST_MIX_ID;
    col += 1;
  }
  nodes.push({ id: OUTPUT_ID, kind: "output", x: 40 + col * GRID_X, y: 40 });
  wires.push({ from: prev, to: OUTPUT_ID, port: "in" });
  return { nodes, wires };
};

/** The graph a smart object's filtering is: its own, or the one its list of smart filters amounts to. */
export const graphOf = (el: Pick<SmartObjectElement, "graph" | "filters" | "filterMask">): NodeGraph =>
  el.graph ?? fromStack(el.filters, !!el.filterMask);

/**
 * The graph as a plain list of smart filters, when that is all it is: the
 * contents through a chain of filters to the output, with at most the filter
 * mask mixing the result back at the end. Null for anything more.
 */
export const asStack = (graph: NodeGraph): { filters: SmartFilter[]; usesMask: boolean } | null => {
  const out = graph.nodes.find((n) => n.kind === "output");
  if (!out) return null;
  let cur = inputOf(graph, out.id, "in");
  let usesMask = false;
  const used = new Set<string>([out.id]);
  let end = nodeById(graph, cur);
  if (end?.kind === "mix") {
    const mask = nodeById(graph, inputOf(graph, end.id, "mask"));
    const below = nodeById(graph, inputOf(graph, end.id, "a"));
    if (!isOn(end) || end.invert || mask?.kind !== "mask" || mask.from !== "filterMask" || mask.invert || !isOn(mask) || below?.kind !== "source") return null;
    used.add(end.id).add(mask.id).add(below.id);
    usesMask = true;
    cur = inputOf(graph, end.id, "b");
    end = nodeById(graph, cur);
  }
  const filters: SmartFilter[] = [];
  let node = end;
  while (node?.kind === "filter") {
    filters.unshift({ id: node.id, enabled: isOn(node), settings: node.settings, blendMode: node.blendMode, opacity: node.opacity });
    used.add(node.id);
    // A filter that feeds anything else is a branch, which a list can't say.
    if (wiresFrom(graph, node.id).length !== 1) return null;
    node = nodeById(graph, inputOf(graph, node.id, "in"));
  }
  if (node?.kind !== "source" || !isOn(node)) return null;
  used.add(node.id);
  if (usesMask && !filters.length) return null;
  // Anything else on the canvas — even unwired — would be lost.
  return graph.nodes.every((n) => used.has(n.id) || (n.kind === "source" && wiresFrom(graph, n.id).length === 0)) ? { filters, usesMask } : null;
};

/** Add a node at the end of the flow: between the output and whatever feeds it. */
export const appendBeforeOutput = (graph: NodeGraph, node: GraphNode): NodeGraph => {
  const out = graph.nodes.find((n) => n.kind === "output");
  if (!out) return graph;
  const wire = graph.wires.find((w) => w.to === out.id && w.port === "in");
  const placed = { ...node, x: out.x, y: out.y } as GraphNode;
  const shifted = moveNodes(graph, { [out.id]: { x: out.x + GRID_X, y: out.y } });
  if (wire) return addNode(shifted, placed, { onWire: wire });
  const added = addNode(shifted, placed);
  return added === shifted ? graph : connect(added, placed.id, out.id, "in");
};

/* -------------------------------------------------------------------------
 * Keys and checks
 * ---------------------------------------------------------------------- */

/**
 * Everything about a graph that decides its picture — not where its nodes
 * sit, nor what they are called — as a string. `settingsKey` gives a short
 * key for a filter's (possibly huge) settings.
 */
export const graphKey = (graph: NodeGraph, settingsKey: (settings: object) => string): string => {
  const used = feedsOutput(graph);
  const nodes = graph.nodes
    .filter((n) => used.has(n.id))
    .map((n) => {
      const { x: _x, y: _y, name: _name, ...rest } = n;
      void _x;
      void _y;
      void _name;
      if (rest.kind === "filter") return JSON.stringify({ ...rest, settings: settingsKey(rest.settings) });
      if (rest.kind === "adjustment") return JSON.stringify({ ...rest, adjustment: settingsKey(rest.adjustment) });
      if (rest.kind === "mask" && rest.own) return JSON.stringify({ ...rest, own: settingsKey(rest.own) });
      return JSON.stringify(rest);
    })
    .sort(byCodeUnit);
  const wires = graph.wires
    .filter((w) => used.has(w.to))
    .map((w) => `${w.from}>${w.to}.${w.port}`)
    .sort(byCodeUnit);
  return `${nodes.join("\u0002")}\u0003${wires.join(",")}`;
};

/** The other layers a graph's output draws on. */
export const layerRefs = (graph: NodeGraph): string[] => {
  const used = feedsOutput(graph);
  return [...new Set(graph.nodes.flatMap((n) => (n.kind === "layer" && used.has(n.id) && isOn(n) ? [n.layerId] : [])))];
};

/**
 * A graph read from a file, made safe to draw: unknown nodes' wires gone, one
 * wire per input, no loops, no more nodes than allowed, exactly one output.
 */
export const repairGraph = (graph: NodeGraph): NodeGraph => {
  const seen = new Set<string>();
  let nodes = graph.nodes.filter((n) => (seen.has(n.id) ? false : (seen.add(n.id), true)));
  const outputs = nodes.filter((n) => n.kind === "output");
  nodes = nodes.filter((n) => n.kind !== "output" || n === outputs[0]).slice(0, MAX_GRAPH_NODES);
  if (!outputs.length) {
    nodes = nodes.slice(0, MAX_GRAPH_NODES - 1);
    nodes.push({ id: seen.has(OUTPUT_ID) ? newId() : OUTPUT_ID, kind: "output", x: 40 + GRID_X, y: 40 });
  }
  let out: NodeGraph = { nodes, wires: [] };
  for (const w of graph.wires) out = connect(out, w.from, w.to, w.port);
  return out;
};
