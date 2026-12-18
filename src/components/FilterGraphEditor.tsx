import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import type { Adjustment, AdjustmentKind, BlendMode, FilterKind, FilterSettings, GraphNode, GraphPort, GraphWire, LabelDesign, NodeGraph, SmartObjectElement } from "../types";
import { ADJUSTMENT_GROUPS, FILL_DEFS, createAdjustment } from "../lib/adjustments";
import { FILTER_DEFS, FILTER_GROUPS, defaultSettings, filterDef, filterLabel, newSeed, settingsSummary } from "../lib/filters";
import type { Pixels } from "../lib/filters";
import {
  GRID_X,
  GRID_Y,
  KIND_LABELS,
  MAIN_PORT,
  MAX_GRAPH_NODES,
  PORTS,
  PORT_LABELS,
  addNode,
  arrange,
  asStack,
  canConnect,
  connect,
  disconnect,
  duplicateNode,
  feedsOutput,
  graphOf,
  hasOutput,
  inputOf,
  isOn,
  moveNodes,
  moveOntoWire,
  nodeById,
  nodeTitle,
  removeNode,
  setNode,
  spliceOnWire,
  wiresFrom,
} from "../lib/graph/model";
import { BLEND_MODE_GROUPS } from "../lib/layerStyle";
import type { Selection } from "../lib/selection/mask";
import { context2d, encodeGrayPng } from "../lib/selection/pixels";
import { graphInputPixels, graphLayerChoices, previewGraph } from "../lib/smartRender";
import { track } from "../lib/track";
import { newId } from "../lib/units";
import { AdjustmentEditor } from "./lazy";
import { Button, Select, Slider, TextInput, Toggle } from "./controls";
import { Icon } from "./icons";
import { tr } from "../i18n";

/* -------------------------------------------------------------------------
 * Where things are drawn
 * ---------------------------------------------------------------------- */

const NODE_W = 172;
const HEADER_H = 26;
const THUMB_H = 96;
const PORT_H = 20;
const FOOT = 6;
/** Longest side of the pictures the editor draws: sharp in the preview pane, quick to filter. */
const PREVIEW_PX = 640;
/** Longest side of the picture a filter's own dialog works on. */
const DIALOG_PX = 1100;

type Pt = { x: number; y: number };

const nodeHeight = (n: GraphNode) => HEADER_H + THUMB_H + Math.max(1, PORTS[n.kind].length) * PORT_H + FOOT;
const inPortAt = (n: GraphNode, i: number): Pt => ({ x: n.x, y: n.y + HEADER_H + THUMB_H + PORT_H * (i + 0.5) });
const outPortAt = (n: GraphNode): Pt => ({ x: n.x + NODE_W, y: n.y + HEADER_H + THUMB_H / 2 });
const centreOf = (n: GraphNode): Pt => ({ x: n.x + NODE_W / 2, y: n.y + HEADER_H + THUMB_H / 2 });

const handles = (a: Pt, b: Pt) => {
  const d = Math.max(40, Math.abs(b.x - a.x) / 2);
  return [a, { x: a.x + d, y: a.y }, { x: b.x - d, y: b.y }, b] as const;
};
const wirePath = (a: Pt, b: Pt) => {
  const [p0, p1, p2, p3] = handles(a, b);
  return `M${p0.x} ${p0.y} C${p1.x} ${p1.y} ${p2.x} ${p2.y} ${p3.x} ${p3.y}`;
};
/** How near a point comes to a wire. */
const distanceToWire = (p: Pt, a: Pt, b: Pt) => {
  const [p0, p1, p2, p3] = handles(a, b);
  let best = Infinity;
  for (let i = 0; i <= 24; i += 1) {
    const t = i / 24;
    const u = 1 - t;
    const x = u * u * u * p0.x + 3 * u * u * t * p1.x + 3 * u * t * t * p2.x + t * t * t * p3.x;
    const y = u * u * u * p0.y + 3 * u * u * t * p1.y + 3 * u * t * t * p2.y + t * t * t * p3.y;
    best = Math.min(best, Math.hypot(x - p.x, y - p.y));
  }
  return best;
};

const KIND_COLORS: Record<GraphNode["kind"], string> = {
  source: "#14b8a6",
  layer: "#14b8a6",
  mask: "#94a3b8",
  filter: "#4f8ef7",
  adjustment: "#f59e0b",
  blend: "#a855f7",
  mix: "#a855f7",
  output: "#22c55e",
};

const CHECKER = {
  backgroundColor: "#ffffff",
  backgroundImage: "repeating-conic-gradient(#d9dce1 0% 25%, transparent 0% 50%)",
  backgroundSize: "12px 12px",
};

const sameWire = (a: GraphWire | null | undefined, b: GraphWire) => !!a && a.from === b.from && a.to === b.to && a.port === b.port;

/** A picture drawn on a canvas, fitted into its box over a checkerboard. Undefined: not drawn yet; null: empty. */
const Picture = ({ px, label, className }: { px: Pixels | null | undefined; label: string; className?: string }) => {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const canvas = ref.current;
    if (!canvas || !px) return;
    canvas.width = px.width;
    canvas.height = px.height;
    const ctx = context2d(canvas);
    if (!ctx) return;
    const img = ctx.createImageData(px.width, px.height);
    img.data.set(px.data);
    ctx.putImageData(img, 0, 0);
  }, [px]);
  return (
    <div className={`flex items-center justify-center overflow-hidden rounded-[4px] border border-[var(--border)] ${className ?? ""}`} style={CHECKER}>
      {px ? (
        <canvas ref={ref} role="img" aria-label={label} className="max-h-full max-w-full" />
      ) : (
        <span className="rounded bg-white/80 px-1.5 py-0.5 text-[10px] text-neutral-600">{px === null ? tr("graph.nothingToShow") : tr("graph.drawing")}</span>
      )}
    </div>
  );
};

/** A picture without the margin it was given for blurs: the layer's own box. */
const withoutMargin = (px: Pixels, pad: number): Pixels => {
  if (pad <= 0) return px;
  const width = px.width - 2 * pad;
  const height = px.height - 2 * pad;
  const data = new Uint8ClampedArray(width * height * 4);
  for (let y = 0; y < height; y += 1) data.set(px.data.subarray(((y + pad) * px.width + pad) * 4, ((y + pad) * px.width + pad + width) * 4), y * width * 4);
  return { width, height, data };
};

/* -------------------------------------------------------------------------
 * What can be added
 * ---------------------------------------------------------------------- */

interface AddItem {
  key: string;
  group: string;
  label: string;
  hint?: string;
  make: () => GraphNode | null;
}

const at0 = { x: 0, y: 0 };

/** Where a new node is wired, when it is added from a wire or a port. */
interface AddContext {
  onWire?: GraphWire;
  after?: string;
  into?: { to: string; port: GraphPort };
}

const AddMenu = ({
  items,
  at,
  onPick,
  onClose,
}: {
  items: AddItem[];
  at: { left: number; top: number };
  onPick: (item: AddItem) => void;
  onClose: () => void;
}) => {
  const [query, setQuery] = useState("");
  const q = query.trim().toLowerCase();
  const shown = q ? items.filter((i) => i.label.toLowerCase().includes(q) || i.group.toLowerCase().includes(q)) : items;
  const groups = [...new Set(shown.map((i) => i.group))];
  return (
    <div className="fixed inset-0 z-[5]" onPointerDown={onClose}>
      <div
        role="dialog"
        aria-label={tr("graph.addANode")}
        className="absolute flex max-h-[26rem] w-64 flex-col overflow-hidden rounded-[var(--radius)] border border-[var(--border-strong)] bg-[var(--surface)] shadow-2xl"
        style={{ left: Math.max(8, Math.min(at.left, window.innerWidth - 272)), top: Math.max(8, Math.min(at.top, window.innerHeight - 432)) }}
        onPointerDown={(e) => e.stopPropagation()}
        onKeyDown={(e) => {
          e.stopPropagation();
          if (e.key === "Escape") onClose();
          if (e.key === "Enter" && shown.length) onPick(shown[0]);
        }}
      >
        <input
          autoFocus
          aria-label={tr("graph.searchNodes")}
          placeholder={tr("graph.searchNodes")}
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          className="m-2 h-7 rounded-[6px] border border-[var(--border)] bg-[var(--surface-2)] px-2 text-[11.5px] text-[var(--text)] focus:border-[var(--accent)] focus:outline-none"
        />
        <div className="overflow-y-auto px-1 pb-1.5">
          {groups.map((g) => (
            <div key={g} role="group" aria-label={g}>
              <div className="px-2 pb-0.5 pt-1.5 text-[10px] font-semibold uppercase tracking-[0.07em] text-[var(--text-faint)]">{g}</div>
              {shown
                .filter((i) => i.group === g)
                .map((i) => (
                  <button
                    key={i.key}
                    type="button"
                    title={i.hint}
                    onClick={() => onPick(i)}
                    className="block w-full truncate rounded-[5px] px-2 py-1 text-left text-[11.5px] text-[var(--text-dim)] hover:bg-[var(--surface-3)] hover:text-[var(--text)]"
                  >
                    {i.label}
                  </button>
                ))}
            </div>
          ))}
          {!shown.length && <p className="px-2 py-3 text-[11px] text-[var(--text-faint)]">{tr("graph.noNodeMatches")}</p>}
        </div>
      </div>
    </div>
  );
};

/* -------------------------------------------------------------------------
 * The editor
 * ---------------------------------------------------------------------- */

export interface FilterGraphEditorProps {
  element: SmartObjectElement;
  design: LabelDesign;
  /** The serial number the canvas is previewing. */
  number: number;
  /** The pixel selection, for a mask node made from it. */
  selection: Selection | null;
  /** A filter's dialog is open over the editor: it steps aside, keys and all, until that closes. */
  hidden?: boolean;
  /** Change the layer, as an undo step called `label`. Calls with the same `key` in a row are one step. */
  onChange: (patch: Partial<SmartObjectElement>, key: string, label: string) => void;
  /** Open a filter's own dialog for a node (see useSmartFilters.editNodeFilter). */
  onEditFilter: (nodeId: string, settings: FilterSettings, input: () => Promise<{ px: Pixels; pxScale: number } | null>, done: (settings: FilterSettings) => void) => void;
  onUndo: () => void;
  onRedo: () => void;
  canUndo: boolean;
  canRedo: boolean;
  onClose: () => void;
}

/**
 * The filter graph of a smart object, to edit: its contents, other layers
 * and masks on the left, the output on the right, and between them filters,
 * adjustments, blends and mask mixes — wired together by dragging from port
 * to port. Every node shows its own picture, so what each step does is seen
 * where it happens. Each change is an undo step and shows on the label at once.
 */
const FilterGraphEditor = ({ element, design, number, selection, hidden, onChange, onEditFilter, onUndo, onRedo, canUndo, canRedo, onClose }: FilterGraphEditorProps) => {
  const graph = useMemo(() => graphOf(element), [element]);
  const output = graph.nodes.find((n) => n.kind === "output") ?? null;
  const used = useMemo(() => feedsOutput(graph), [graph]);

  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [selectedWire, setSelectedWire] = useState<GraphWire | null>(null);
  const [view, setView] = useState({ tx: 24, ty: 24, zoom: 1 });
  const [dragAt, setDragAt] = useState<Record<string, Pt> | null>(null);
  const [link, setLink] = useState<({ from: string } | { into: { to: string; port: GraphPort } }) & Pt & { live: true } | null>(null);
  const [dropWire, setDropWire] = useState<GraphWire | null>(null);
  const [menu, setMenu] = useState<({ left: number; top: number; at?: Pt } & AddContext) | null>(null);
  const canvasRef = useRef<HTMLDivElement>(null);

  const shown = useMemo(() => (dragAt ? moveNodes(graph, dragAt) : graph), [graph, dragAt]);
  const selected = nodeById(graph, selectedId);
  const wire = selectedWire && graph.wires.find((w) => sameWire(selectedWire, w)) ? selectedWire : null;

  const layerName = useCallback((id: string) => design.elements.find((e) => e.id === id)?.name ?? null, [design.elements]);
  const channelName = useCallback((id: string) => design.channels?.find((c) => c.id === id)?.name ?? null, [design.channels]);
  const names = useMemo(() => ({ layer: layerName, channel: channelName }), [layerName, channelName]);
  const title = (n: GraphNode) => nodeTitle(n, names);

  /* ---------- changing the graph ---------- */

  /** Store `next` as the layer's graph. False when it is the graph already (the edit wasn't allowed, or did nothing). */
  const commit = (next: NodeGraph, label: string, merge?: string): boolean => {
    if (next === graph) return false;
    // From here on the graph is the layer's filtering: the list it may have come from is in it.
    onChange({ graph: next, filters: undefined }, merge ? `graph:${merge}` : `graph:${Date.now()}`, label);
    return true;
  };

  const toGraph = (client: { clientX: number; clientY: number }): Pt => {
    const r = canvasRef.current?.getBoundingClientRect();
    return { x: (client.clientX - (r?.left ?? 0) - view.tx) / view.zoom, y: (client.clientY - (r?.top ?? 0) - view.ty) / view.zoom };
  };

  /** The middle of what is on show, in graph coordinates: where a node added from the toolbar lands. */
  const viewCentre = (): Pt => {
    const el = canvasRef.current;
    return { x: ((el?.clientWidth || 800) / 2 - view.tx) / view.zoom - NODE_W / 2, y: ((el?.clientHeight || 500) / 2 - view.ty) / view.zoom - 80 };
  };

  const fitView = useCallback(() => {
    const el = canvasRef.current;
    if (!el || !el.clientWidth || !graph.nodes.length) return;
    const x0 = Math.min(...graph.nodes.map((n) => n.x));
    const y0 = Math.min(...graph.nodes.map((n) => n.y));
    const x1 = Math.max(...graph.nodes.map((n) => n.x + NODE_W));
    const y1 = Math.max(...graph.nodes.map((n) => n.y + nodeHeight(n)));
    const zoom = Math.min(1.25, Math.max(0.25, Math.min((el.clientWidth - 64) / (x1 - x0), (el.clientHeight - 64) / (y1 - y0))));
    setView({ zoom, tx: (el.clientWidth - (x1 - x0) * zoom) / 2 - x0 * zoom, ty: (el.clientHeight - (y1 - y0) * zoom) / 2 - y0 * zoom });
  }, [graph.nodes]);
  // On opening: the whole graph in view.
  useLayoutEffect(() => {
    fitView();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const zoomBy = (factor: number, about?: Pt) => {
    const el = canvasRef.current;
    const c = about ?? { x: (el?.clientWidth || 800) / 2, y: (el?.clientHeight || 500) / 2 };
    setView((v) => {
      const zoom = Math.min(2, Math.max(0.25, v.zoom * factor));
      const k = zoom / v.zoom;
      return { zoom, tx: c.x - (c.x - v.tx) * k, ty: c.y - (c.y - v.ty) * k };
    });
  };

  // The wheel pans; with Ctrl/⌘ it zooms about the pointer.
  useEffect(() => {
    const el = canvasRef.current;
    if (!el) return;
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      if (e.ctrlKey || e.metaKey) {
        const r = el.getBoundingClientRect();
        zoomBy(Math.exp(-e.deltaY * 0.002), { x: e.clientX - r.left, y: e.clientY - r.top });
      } else setView((v) => ({ ...v, tx: v.tx - e.deltaX, ty: v.ty - e.deltaY }));
    };
    el.addEventListener("wheel", onWheel, { passive: false });
    return () => el.removeEventListener("wheel", onWheel);
  }, []);

  /* ---------- what can be added ---------- */

  const layerChoices = useMemo(() => graphLayerChoices(element, design), [element, design]);
  const selectionMask = (): { src: string; pxWidth: number; pxHeight: number } | null =>
    selection ? { src: encodeGrayPng(selection.data, selection.width, selection.height), pxWidth: selection.width, pxHeight: selection.height } : null;

  const addItems = useMemo<AddItem[]>(() => {
    const inputs = tr("graph.groupInputs");
    const joins = tr("graph.groupCombine");
    const items: AddItem[] = [
      { key: "source", group: inputs, label: KIND_LABELS.source, hint: tr("graph.hintSource"), make: () => ({ id: newId(), kind: "source", ...at0 }) },
      ...(layerChoices.length
        ? [{ key: "layer", group: inputs, label: tr("graph.addLayer"), hint: tr("graph.hintLayer"), make: (): GraphNode => ({ id: newId(), kind: "layer", layerId: layerChoices[layerChoices.length - 1].id, fit: "place", ...at0 }) }]
        : []),
      { key: "mask-filter", group: inputs, label: tr("graph.maskFilterMask"), hint: tr("graph.hintFilterMask"), make: () => ({ id: newId(), kind: "mask", from: "filterMask", ...at0 }) },
      { key: "mask-layer", group: inputs, label: tr("graph.maskLayerMask"), hint: tr("graph.hintLayerMask"), make: () => ({ id: newId(), kind: "mask", from: "layerMask", ...at0 }) },
      ...(design.channels?.length
        ? [{ key: "mask-channel", group: inputs, label: tr("graph.maskSavedSelection"), hint: tr("graph.hintSavedSelection"), make: (): GraphNode => ({ id: newId(), kind: "mask", from: "channel", channelId: design.channels?.[0]?.id, ...at0 }) }]
        : []),
      ...(selection
        ? [
            {
              key: "mask-selection",
              group: inputs,
              label: tr("graph.maskFromTheSelection"),
              hint: tr("graph.hintSelection"),
              make: (): GraphNode | null => {
                const own = selectionMask();
                return own ? { id: newId(), kind: "mask", from: "own", own, ...at0 } : null;
              },
            },
          ]
        : []),
      { key: "blend", group: joins, label: KIND_LABELS.blend, hint: tr("graph.hintBlend"), make: () => ({ id: newId(), kind: "blend", blendMode: "normal", opacity: 100, ...at0 }) },
      { key: "mix", group: joins, label: KIND_LABELS.mix, hint: tr("graph.hintMix"), make: () => ({ id: newId(), kind: "mix", ...at0 }) },
    ];
    const adjust = (kind: AdjustmentKind, label: string, group: string): AddItem => ({
      key: `adj-${kind}`,
      group,
      label,
      make: () => ({ id: newId(), kind: "adjustment", adjustment: createAdjustment(kind), ...at0 }),
    });
    // Equalize is worked out from the layers beneath an adjustment layer: there is no such thing here.
    for (const d of ADJUSTMENT_GROUPS.flat()) if (d.kind !== "equalize") items.push(adjust(d.kind, d.label, tr("graph.groupAdjustments")));
    for (const d of FILL_DEFS) items.push(adjust(d.kind, d.label, tr("graph.groupFills")));
    for (const g of FILTER_GROUPS) {
      for (const d of FILTER_DEFS.filter((f) => f.group === g.group)) {
        items.push({
          key: `filter-${d.kind}`,
          group: tr("graph.groupFilter", { group: g.label }),
          label: d.label,
          hint: d.description,
          make: () => {
            const base = defaultSettings(d.kind as FilterKind);
            const settings = "seed" in base ? ({ ...base, seed: newSeed() } as FilterSettings) : base;
            return { id: newId(), kind: "filter", settings, blendMode: "normal", opacity: 100, ...at0 };
          },
        });
      }
    }
    return items;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [layerChoices, design.channels, selection]);

  /** `at`, or the nearest place below it where no node is in the way. */
  const freeSpot = (at: Pt): Pt => {
    let y = at.y;
    while (graph.nodes.some((n) => Math.abs(n.x - at.x) < NODE_W + 16 && Math.abs(n.y - y) < nodeHeight(n) + 16)) y += GRID_Y;
    return { x: at.x, y };
  };

  const pick = (item: AddItem) => {
    const ctx = menu;
    setMenu(null);
    const made = item.make();
    if (!made) return;
    if (graph.nodes.length >= MAX_GRAPH_NODES) return;
    // Where it goes: where the wire was dropped, on the selected wire, beside the selected node, else mid-view.
    const onWire = ctx?.onWire ?? (!ctx?.after && !ctx?.into ? wire ?? undefined : undefined);
    const after = ctx?.after ?? (!onWire && !ctx?.into && selected && hasOutput(selected) ? selected.id : undefined);
    const anchor = after ? nodeById(graph, after) : null;
    const end = onWire ? nodeById(graph, onWire.to) : ctx?.into ? nodeById(graph, ctx.into.to) : null;
    const splice = !!onWire && !!MAIN_PORT[made.kind] && !!end;
    // On a wire: where the wire's end is, and everything from there on moves along to make room.
    const room = splice && end ? moveNodes(graph, Object.fromEntries(graph.nodes.filter((n) => n.x >= end.x).map((n) => [n.id, { x: n.x + GRID_X, y: n.y }]))) : graph;
    const pos = ctx?.at
      ? { x: ctx.at.x - (ctx.into ? NODE_W : 0), y: ctx.at.y - HEADER_H - THUMB_H / 2 }
      : splice && end
        ? { x: end.x, y: end.y }
        : freeSpot(anchor ? { x: anchor.x + GRID_X, y: anchor.y } : end ? { x: end.x - GRID_X, y: end.y } : viewCentre());
    const node = { ...made, x: Math.round(pos.x), y: Math.round(pos.y) } as GraphNode;
    const next = addNode(room, node, { onWire: MAIN_PORT[node.kind] ? onWire : undefined, after, into: ctx?.into });
    if (commit(next, tr("graph.addName", { name: title(node) }))) {
      setSelectedId(node.id);
      setSelectedWire(null);
    }
  };

  /* ---------- pictures ---------- */

  const [pictures, setPictures] = useState<Map<string, Pixels | null>>(() => new Map());
  useEffect(() => {
    if (hidden) return;
    const stop = new AbortController();
    const known = new Set(graph.nodes.map((n) => n.id));
    void previewGraph(element, graph, design, number, PREVIEW_PX, (id, px) => {
      if (stop.signal.aborted) return;
      setPictures((prev) => {
        if (prev.get(id) === px && prev.has(id)) return prev;
        const next = new Map([...prev].filter(([k]) => known.has(k)));
        next.set(id, px);
        return next;
      });
    }, stop.signal);
    return () => stop.abort();
    // The graph and the design are what the pictures are of.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [graph, design, number, hidden]);

  /* ---------- gestures ---------- */

  const startNodeDrag = (event: React.PointerEvent, node: GraphNode) => {
    if (event.button !== 0) return;
    event.stopPropagation();
    setSelectedId(node.id);
    setSelectedWire(null);
    const start = toGraph(event);
    let pos: Pt | null = null;
    let over: GraphWire | null = null;
    const movable = !!MAIN_PORT[node.kind] && hasOutput(node);
    track(
      (e) => {
        const p = toGraph(e);
        if (!pos && Math.hypot(p.x - start.x, p.y - start.y) * view.zoom < 3) return;
        pos = { x: node.x + p.x - start.x, y: node.y + p.y - start.y };
        setDragAt({ [node.id]: pos });
        // Held over a wire it isn't on: letting go puts it there.
        const c = centreOf({ ...node, ...pos });
        over = null;
        if (movable) {
          for (const w of graph.wires) {
            if (w.from === node.id || w.to === node.id) continue;
            const a = nodeById(graph, w.from);
            const b = nodeById(graph, w.to);
            if (a && b && distanceToWire(c, outPortAt(a), inPortAt(b, PORTS[b.kind].indexOf(w.port))) < 22) over = w;
          }
        }
        setDropWire(over);
      },
      () => {
        setDragAt(null);
        setDropWire(null);
        if (!pos) return;
        const moved = moveNodes(graph, { [node.id]: pos });
        if (over) {
          const wired = graph.wires.some((w) => w.from === node.id || w.to === node.id);
          const next = wired ? moveOntoWire(moved, node.id, over) : spliceOnWire(moved, node.id, over);
          if (next !== moved) return void commit(next, tr("graph.moveName", { name: title(node) }));
        }
        commit(moved, tr("graph.arrangeNodes"), `move:${node.id}`);
      }
    );
  };

  /** The port nearest a point that a wire being dragged may end on. */
  const portNear = (p: Pt, from: { from: string } | { into: { to: string; port: GraphPort } }): { from: string; to: string; port: GraphPort } | null => {
    let best: { from: string; to: string; port: GraphPort } | null = null;
    let bestD = 26;
    for (const n of graph.nodes) {
      if ("from" in from) {
        PORTS[n.kind].forEach((port, i) => {
          const q = inPortAt(n, i);
          const d = Math.hypot(q.x - p.x, q.y - p.y);
          // The whole row of a port takes the wire, not just its dot.
          const inRow = p.x >= n.x - 10 && p.x <= n.x + NODE_W * 0.6 && Math.abs(p.y - q.y) <= PORT_H / 2;
          if ((d < bestD || inRow) && canConnect(graph, from.from, n.id, port)) {
            best = { from: from.from, to: n.id, port };
            bestD = inRow ? 0 : d;
          }
        });
      } else if (hasOutput(n)) {
        const q = outPortAt(n);
        const d = Math.hypot(q.x - p.x, q.y - p.y);
        const onNode = p.x >= n.x && p.x <= n.x + NODE_W + 10 && p.y >= n.y && p.y <= n.y + HEADER_H + THUMB_H;
        if ((d < bestD || onNode) && canConnect(graph, n.id, from.into.to, from.into.port)) {
          best = { from: n.id, to: from.into.to, port: from.into.port };
          bestD = onNode ? 0 : d;
        }
      }
    }
    return best;
  };

  const startLink = (event: React.PointerEvent, from: { from: string } | { into: { to: string; port: GraphPort } }) => {
    if (event.button !== 0) return;
    event.stopPropagation();
    event.preventDefault();
    const start = toGraph(event);
    let moved = false;
    track(
      (e) => {
        const p = toGraph(e);
        if (!moved && Math.hypot(p.x - start.x, p.y - start.y) * view.zoom < 4) return;
        moved = true;
        setLink({ ...from, ...p, live: true });
      },
      (e) => {
        setLink(null);
        if (!moved) return;
        const p = toGraph(e);
        const hit = portNear(p, from);
        if (hit) {
          const a = nodeById(graph, hit.from);
          const b = nodeById(graph, hit.to);
          commit(connect(graph, hit.from, hit.to, hit.port), tr("graph.connectAToB", { a: a ? title(a) : "", b: b ? title(b) : "" }));
          return;
        }
        // Let go over nothing: choose what to put there, already wired.
        setMenu({ left: e.clientX, top: e.clientY, at: p, ...("from" in from ? { after: from.from } : { into: from.into }) });
      }
    );
  };

  const startPan = (event: React.PointerEvent) => {
    if (event.button !== 0 && event.button !== 1) return;
    const start = { x: event.clientX, y: event.clientY, tx: view.tx, ty: view.ty };
    let moved = false;
    track(
      (e) => {
        if (!moved && Math.hypot(e.clientX - start.x, e.clientY - start.y) < 3) return;
        moved = true;
        setView((v) => ({ ...v, tx: start.tx + e.clientX - start.x, ty: start.ty + e.clientY - start.y }));
      },
      () => {
        // A click on empty canvas lets go of the selection.
        if (!moved) {
          setSelectedId(null);
          setSelectedWire(null);
        }
      }
    );
  };

  /* ---------- commands ---------- */

  const remove = () => {
    if (wire) {
      commit(disconnect(graph, wire.to, wire.port), tr("graph.disconnect"));
      setSelectedWire(null);
    } else if (selected && selected.kind !== "output") {
      if (commit(removeNode(graph, selected.id), tr("graph.deleteName", { name: title(selected) }))) setSelectedId(null);
    }
  };
  const duplicate = () => {
    if (!selected || selected.kind === "output") return;
    const id = newId();
    if (commit(duplicateNode(graph, selected.id, id), tr("graph.duplicateName", { name: title(selected) }))) setSelectedId(id);
  };
  const toggle = (node: GraphNode) =>
    commit(setNode(graph, node.id, { enabled: isOn(node) ? false : undefined }), isOn(node) ? tr("graph.bypassName", { name: title(node) }) : tr("graph.turnOnName", { name: title(node) }));
  const patch = (node: GraphNode, change: Partial<GraphNode>, field: string) => commit(setNode(graph, node.id, change), tr("graph.changeName", { name: title(node) }), `set:${node.id}:${field}`);
  const editFilter = (node: Extract<GraphNode, { kind: "filter" }>) =>
    onEditFilter(
      node.id,
      node.settings,
      async () => {
        const input = await graphInputPixels(element, graph, node.id, design, number, DIALOG_PX);
        return input ? { px: withoutMargin(input.px, input.pad), pxScale: input.pxScale } : null;
      },
      (settings) => commit(setNode(graph, node.id, { settings }), filterLabel(settings))
    );
  const openAdd = (anchor?: HTMLElement | null) => {
    const r = anchor?.getBoundingClientRect();
    setMenu({ left: r?.left ?? 80, top: (r?.bottom ?? 60) + 4 });
  };

  // The editor has the keyboard while it is open (and no dialog is over it).
  const keys = useRef<(e: KeyboardEvent) => void>(() => {});
  keys.current = (e) => {
    if (hidden || menu) return;
    const t = e.target as HTMLElement | null;
    const typing = !!t && (/^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName) || t.isContentEditable);
    const mod = e.ctrlKey || e.metaKey;
    const key = e.key.toLowerCase();
    if (mod && key === "z") {
      e.preventDefault();
      return e.shiftKey ? onRedo() : onUndo();
    }
    if (mod && key === "y") {
      e.preventDefault();
      return onRedo();
    }
    if (e.key === "Escape") {
      e.preventDefault();
      if (typing) return t?.blur();
      if (selected || wire) {
        setSelectedId(null);
        return setSelectedWire(null);
      }
      return onClose();
    }
    if (typing) return;
    if (e.key === "Delete" || e.key === "Backspace") {
      e.preventDefault();
      return remove();
    }
    if (mod && key === "d") {
      e.preventDefault();
      return duplicate();
    }
    if (mod || e.altKey) return;
    if (key === "a") {
      e.preventDefault();
      return openAdd(null);
    }
    if (key === "b" && selected) {
      e.preventDefault();
      return void toggle(selected);
    }
    if (key === "f") {
      e.preventDefault();
      return fitView();
    }
  };
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => keys.current(e);
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  /* ---------- the inspector ---------- */

  const list = asStack(graph);
  // A filter mask the graph doesn't use would start masking again in a list.
  const canList = !!element.graph && !!list && (list.usesMask || !element.filterMask);
  const blendModes = BLEND_MODE_GROUPS.flat().map((m) => ({ label: m.label, value: m.mode }));

  const inspector = (node: GraphNode) => {
    const ports = PORTS[node.kind];
    const feeds = wiresFrom(graph, node.id)
      .map((w) => nodeById(graph, w.to))
      .filter((n): n is GraphNode => !!n);
    return (
      <div className="flex flex-col gap-3">
        <TextInput label={tr("graph.name")} value={node.name ?? ""} placeholder={nodeTitle({ ...node, name: undefined }, names)} onChange={(name) => patch(node, { name: name.trim() ? name : undefined }, "name")} />
        {node.kind !== "output" && <Toggle label={tr("graph.on")} checked={isOn(node)} onChange={() => void toggle(node)} />}

        {node.kind === "source" && <p className="text-[11px] leading-snug text-[var(--text-dim)]">{tr("graph.aboutSource", { name: element.name })}</p>}
        {node.kind === "output" && <p className="text-[11px] leading-snug text-[var(--text-dim)]">{tr("graph.aboutOutput", { name: element.name })}</p>}

        {node.kind === "layer" && (
          <>
            <Select
              label={tr("graph.layer")}
              value={node.layerId}
              options={[
                ...(layerChoices.some((l) => l.id === node.layerId) ? [] : [{ label: tr("graph.layerIsGone"), value: node.layerId }]),
                ...[...layerChoices].reverse().map((l) => ({ label: l.name, value: l.id })),
              ]}
              onChange={(layerId) => patch(node, { layerId }, "layer")}
            />
            <Select
              label={tr("graph.placement")}
              value={node.fit}
              options={[
                { label: tr("graph.whereItIsOnTheLabel"), value: "place" as const },
                { label: tr("graph.stretchedToFill"), value: "stretch" as const },
              ]}
              onChange={(fit) => patch(node, { fit }, "fit")}
            />
            <p className="text-[11px] leading-snug text-[var(--text-faint)]">{tr("graph.aboutLayer")}</p>
          </>
        )}

        {node.kind === "mask" && (
          <>
            <Select
              label={tr("graph.maskFrom")}
              value={node.from === "channel" ? `channel:${node.channelId ?? ""}` : node.from}
              options={[
                { label: tr("graph.maskFilterMask"), value: "filterMask" },
                { label: tr("graph.maskLayerMask"), value: "layerMask" },
                ...(design.channels ?? []).map((c) => ({ label: tr("graph.savedSelectionName", { name: c.name }), value: `channel:${c.id}` })),
                ...(node.from === "channel" && !design.channels?.some((c) => c.id === node.channelId) ? [{ label: tr("graph.savedSelectionIsGone"), value: `channel:${node.channelId ?? ""}` }] : []),
                ...(node.own ? [{ label: tr("graph.maskSelection"), value: "own" }] : []),
              ]}
              onChange={(v) =>
                patch(node, v.startsWith("channel:") ? { from: "channel", channelId: v.slice(8) } : ({ from: v as "filterMask" | "layerMask" | "own" } as Partial<GraphNode>), "from")
              }
            />
            {selection && (
              <Button
                onClick={() => {
                  const own = selectionMask();
                  if (own) commit(setNode(graph, node.id, { from: "own", own } as Partial<GraphNode>), tr("graph.maskFromTheSelection"));
                }}
              >
                {tr("graph.useTheCurrentSelection")}
              </Button>
            )}
            <Toggle label={tr("graph.invert")} checked={!!node.invert} onChange={(invert) => patch(node, { invert: invert || undefined } as Partial<GraphNode>, "invert")} />
            {((node.from === "filterMask" && !element.filterMask) || (node.from === "layerMask" && !element.mask)) && (
              <p role="note" className="text-[11px] leading-snug text-[var(--danger)]">
                {node.from === "filterMask" ? tr("graph.noFilterMask", { name: element.name }) : tr("graph.noLayerMask", { name: element.name })}
              </p>
            )}
            <p className="text-[11px] leading-snug text-[var(--text-faint)]">{tr("graph.aboutMask")}</p>
          </>
        )}

        {node.kind === "filter" && (
          <>
            <p className="text-[11px] leading-snug text-[var(--text-dim)]">{settingsSummary(node.settings) || filterDef(node.settings.kind).description}</p>
            {filterDef(node.settings.kind).hasDialog && (
              <Button variant="primary" onClick={() => editFilter(node)}>
                {tr("graph.editSettings")}
              </Button>
            )}
          </>
        )}
        {(node.kind === "filter" || node.kind === "blend") && (
          <>
            <Select label={tr("common.mode")} value={node.blendMode} options={blendModes} onChange={(blendMode: BlendMode) => patch(node, { blendMode } as Partial<GraphNode>, "mode")} />
            <Slider label={tr("common.opacity")} value={node.opacity} min={0} max={100} step={1} suffix=" %" resetTo={100} onChange={(v) => patch(node, { opacity: Math.round(v) } as Partial<GraphNode>, "opacity")} />
            <p className="text-[11px] leading-snug text-[var(--text-faint)]">{node.kind === "filter" ? tr("graph.aboutFilterBlending") : tr("graph.aboutBlend")}</p>
          </>
        )}

        {node.kind === "adjustment" && (
          <AdjustmentEditor
            adjustment={node.adjustment}
            onChange={(adjustment: Adjustment) => patch(node, { adjustment } as Partial<GraphNode>, "adjustment")}
            clip={false}
            onClipChange={() => {}}
            clipToggle={false}
          />
        )}

        {node.kind === "mix" && (
          <>
            <Toggle label={tr("graph.invert")} checked={!!node.invert} onChange={(invert) => patch(node, { invert: invert || undefined } as Partial<GraphNode>, "invert")} />
            <p className="text-[11px] leading-snug text-[var(--text-faint)]">{tr("graph.aboutMix")}</p>
          </>
        )}

        {ports.length > 0 && (
          <fieldset className="flex flex-col gap-2 border-t border-[var(--border)] pt-3">
            <legend className="sr-only">{tr("graph.inputs")}</legend>
            {ports.map((port) => (
              <Select
                key={port}
                label={ports.length > 1 ? tr("graph.inputPort", { port: PORT_LABELS[port] }) : tr("graph.input")}
                value={inputOf(graph, node.id, port) ?? ""}
                options={[
                  { label: tr("graph.nothing"), value: "" },
                  ...graph.nodes.filter((n) => canConnect(graph, n.id, node.id, port)).map((n) => ({ label: title(n), value: n.id })),
                ]}
                onChange={(from) =>
                  from
                    ? commit(connect(graph, from, node.id, port), tr("graph.connectAToB", { a: title(nodeById(graph, from) ?? node), b: title(node) }))
                    : commit(disconnect(graph, node.id, port), tr("graph.disconnect"))
                }
              />
            ))}
          </fieldset>
        )}
        {node.kind !== "output" && (
          <p className="text-[11px] leading-snug text-[var(--text-faint)]">
            {feeds.length ? tr("graph.feeds", { names: feeds.map(title).join(", ") }) : tr("graph.feedsNothing")}
          </p>
        )}

        {node.kind !== "output" && (
          <div className="flex gap-1.5 border-t border-[var(--border)] pt-3">
            <Button onClick={duplicate}>{tr("common.duplicate")}</Button>
            <Button variant="danger" onClick={remove}>
              {tr("common.delete")}
            </Button>
          </div>
        )}
      </div>
    );
  };

  /* ---------- drawing ---------- */

  const shownNode = selected ?? output;
  const linkFrom = link && "from" in link ? nodeById(shown, link.from) : null;
  const linkInto = link && "into" in link ? nodeById(shown, link.into.to) : null;
  const linkSnap = link ? portNear(link, link) : null;
  const snapEnd = (): Pt | null => {
    if (!linkSnap) return null;
    const a = nodeById(shown, linkSnap.from);
    const b = nodeById(shown, linkSnap.to);
    if (!a || !b) return null;
    return link && "from" in link ? inPortAt(b, PORTS[b.kind].indexOf(linkSnap.port)) : outPortAt(a);
  };
  const tool = "flex h-7 items-center gap-1.5 rounded-[6px] px-2 text-[11px] font-medium text-[var(--text-dim)] hover:bg-[var(--surface-3)] hover:text-[var(--text)] disabled:opacity-40 disabled:hover:bg-transparent";

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={tr("graph.filterGraphOfName", { name: element.name })}
      // Under the filter dialogs, which open over it; out of the way while one is up.
      className="fixed inset-0 z-[66] flex flex-col bg-[var(--bg)] text-[var(--text)]"
      style={hidden ? { display: "none" } : undefined}
    >
      <header className="flex shrink-0 items-center gap-1 border-b border-[var(--border)] bg-[var(--surface)] px-3 py-1.5">
        <h2 className="mr-3 flex items-center gap-2 text-[12.5px] font-semibold">
          <Icon name="filter" size={13} /> {tr("graph.filterGraph")}
          <span className="font-normal text-[var(--text-faint)]">{element.name}</span>
        </h2>
        <button type="button" className={tool} onClick={(e) => openAdd(e.currentTarget)} disabled={graph.nodes.length >= MAX_GRAPH_NODES} title={tr("graph.addANodeHint")}>
          <Icon name="plus" size={12} /> {tr("graph.addNode")}
        </button>
        <button type="button" className={tool} onClick={() => commit(arrange(graph), tr("graph.arrangeNodes"))} title={tr("graph.tidyHint")}>
          <Icon name="distributeH" size={12} /> {tr("graph.tidy")}
        </button>
        <span aria-hidden="true" className="mx-1 h-4 w-px bg-[var(--border)]" />
        <button type="button" className={tool} onClick={() => zoomBy(1 / 1.25)} aria-label={tr("common.zoomOut")}>
          <Icon name="zoomOut" size={12} />
        </button>
        <span className="w-9 text-center text-[10.5px] tabular-nums text-[var(--text-faint)]">{Math.round(view.zoom * 100)}%</span>
        <button type="button" className={tool} onClick={() => zoomBy(1.25)} aria-label={tr("common.zoomIn")}>
          <Icon name="zoom" size={12} />
        </button>
        <button type="button" className={tool} onClick={fitView} title={tr("graph.fitHint")}>
          <Icon name="fit" size={12} /> {tr("graph.fit")}
        </button>
        <span aria-hidden="true" className="mx-1 h-4 w-px bg-[var(--border)]" />
        <button type="button" className={tool} onClick={onUndo} disabled={!canUndo} aria-label={tr("common.undo")}>
          <Icon name="undo" size={12} />
        </button>
        <button type="button" className={tool} onClick={onRedo} disabled={!canRedo} aria-label={tr("common.redo")}>
          <Icon name="redo" size={12} />
        </button>
        <span className="ml-auto flex items-center gap-2">
          {canList && list && (
            <Button
              title={tr("graph.backToAListHint")}
              onClick={() => onChange({ graph: undefined, filters: list.filters.length ? list.filters : undefined }, `graph:${Date.now()}`, tr("graph.backToAList"))}
            >
              {tr("graph.backToAList")}
            </Button>
          )}
          <Button variant="primary" onClick={onClose}>
            {tr("graph.done")}
          </Button>
        </span>
      </header>

      <div className="flex min-h-0 flex-1">
        {/* ---------- the graph ---------- */}
        <div
          ref={canvasRef}
          data-testid="graph-canvas"
          className="relative min-w-0 flex-1 cursor-grab overflow-hidden touch-none"
          style={{
            backgroundImage: "radial-gradient(var(--border) 1px, transparent 1px)",
            backgroundSize: `${24 * view.zoom}px ${24 * view.zoom}px`,
            backgroundPosition: `${view.tx}px ${view.ty}px`,
          }}
          onPointerDown={startPan}
          onDoubleClick={(e) => {
            if (e.target === e.currentTarget) setMenu({ left: e.clientX, top: e.clientY, at: toGraph(e) });
          }}
        >
          <div className="absolute left-0 top-0 origin-top-left" style={{ transform: `translate(${view.tx}px, ${view.ty}px) scale(${view.zoom})` }}>
            <svg className="pointer-events-none absolute left-0 top-0 overflow-visible" width="1" height="1">
              {shown.wires.map((w) => {
                const a = nodeById(shown, w.from);
                const b = nodeById(shown, w.to);
                if (!a || !b) return null;
                const d = wirePath(outPortAt(a), inPortAt(b, PORTS[b.kind].indexOf(w.port)));
                const on = sameWire(wire, w);
                const live = used.has(w.to);
                return (
                  <g key={`${w.from}>${w.to}.${w.port}`}>
                    <path d={d} fill="none" stroke={sameWire(dropWire, w) ? "var(--accent)" : on ? "var(--accent)" : live ? "var(--text-dim)" : "var(--border-strong)"} strokeWidth={on || sameWire(dropWire, w) ? 3 : 2} strokeDasharray={live ? undefined : "5 4"} />
                    {/* A wide, invisible stroke: easy to click. */}
                    <path
                      d={d}
                      fill="none"
                      stroke="transparent"
                      strokeWidth={14}
                      className="pointer-events-auto cursor-pointer"
                      role="button"
                      tabIndex={0}
                      aria-pressed={on}
                      aria-label={tr("graph.wireFromAToB", { a: title(a), b: title(b), port: PORT_LABELS[w.port] })}
                      onPointerDown={(e) => {
                        e.stopPropagation();
                        setSelectedWire(w);
                        setSelectedId(null);
                      }}
                      onDoubleClick={(e) => {
                        e.stopPropagation();
                        setMenu({ left: e.clientX, top: e.clientY, onWire: w });
                      }}
                      onKeyDown={(e) => {
                        if (e.key === "Enter" || e.key === " ") {
                          e.preventDefault();
                          setSelectedWire(w);
                          setSelectedId(null);
                        }
                      }}
                    />
                  </g>
                );
              })}
              {link && (linkFrom || linkInto) && (
                <path
                  d={linkFrom ? wirePath(outPortAt(linkFrom), snapEnd() ?? link) : wirePath(snapEnd() ?? link, inPortAt(linkInto as GraphNode, PORTS[(linkInto as GraphNode).kind].indexOf((link as { into: { port: GraphPort } }).into.port)))}
                  fill="none"
                  stroke="var(--accent)"
                  strokeWidth={2}
                  strokeDasharray={linkSnap ? undefined : "4 4"}
                />
              )}
            </svg>

            {shown.nodes.map((n) => {
              const on = isOn(n);
              const picked = n.id === selectedId;
              const name = title(n);
              return (
                <div
                  key={n.id}
                  role="button"
                  tabIndex={0}
                  aria-pressed={picked}
                  aria-label={tr("graph.nameNode", { name })}
                  data-node-kind={n.kind}
                  className={`absolute flex cursor-default flex-col rounded-[8px] border bg-[var(--surface)] shadow-lg outline-none ${
                    picked ? "border-[var(--accent)] ring-2 ring-[var(--accent-soft)]" : "border-[var(--border-strong)]"
                  } ${used.has(n.id) ? "" : "opacity-60"}`}
                  style={{ left: n.x, top: n.y, width: NODE_W, height: nodeHeight(n) }}
                  onPointerDown={(e) => startNodeDrag(e, n)}
                  onDoubleClick={(e) => {
                    e.stopPropagation();
                    if (n.kind === "filter" && filterDef(n.settings.kind).hasDialog) editFilter(n);
                  }}
                  onKeyDown={(e) => {
                    if (e.target === e.currentTarget && (e.key === "Enter" || e.key === " ")) {
                      e.preventDefault();
                      setSelectedId(n.id);
                      setSelectedWire(null);
                    }
                  }}
                >
                  <div className="flex shrink-0 items-center gap-1 rounded-t-[7px] pl-2 pr-0.5" style={{ height: HEADER_H, borderTop: `3px solid ${KIND_COLORS[n.kind]}` }}>
                    <span className={`min-w-0 flex-1 truncate text-[11px] font-semibold ${on ? "" : "text-[var(--text-faint)] line-through"}`}>{name}</span>
                    {n.kind !== "output" && (
                      <button
                        type="button"
                        aria-label={on ? tr("graph.bypassName", { name }) : tr("graph.turnOnName", { name })}
                        aria-pressed={on}
                        title={on ? tr("graph.bypassHint") : tr("graph.turnOnHint")}
                        onPointerDown={(e) => e.stopPropagation()}
                        onClick={() => void toggle(n)}
                        className="flex h-5 w-5 shrink-0 items-center justify-center rounded text-[var(--text-faint)] hover:text-[var(--text)]"
                      >
                        <Icon name={on ? "eye" : "eyeOff"} size={11} />
                      </button>
                    )}
                  </div>
                  <div className="px-1.5" style={{ height: THUMB_H }}>
                    <Picture px={pictures.get(n.id)} label={tr("graph.pictureOfName", { name })} className="h-full w-full" />
                  </div>
                  <div className="flex flex-col">
                    {PORTS[n.kind].map((port) => {
                      const from = nodeById(graph, inputOf(graph, n.id, port));
                      return (
                        <div
                          key={port}
                          className="flex cursor-crosshair items-center gap-1.5 text-[10px] text-[var(--text-faint)]"
                          style={{ height: PORT_H }}
                          title={tr("graph.dragToWire")}
                          onPointerDown={(e) => startLink(e, { into: { to: n.id, port } })}
                        >
                          <span
                            aria-hidden="true"
                            className={`-ml-[5px] h-[10px] w-[10px] shrink-0 rounded-full border-2 ${from ? "border-[var(--accent)] bg-[var(--accent)]" : "border-[var(--text-faint)] bg-[var(--surface)]"} ${
                              linkSnap?.to === n.id && linkSnap.port === port ? "ring-2 ring-[var(--accent)]" : ""
                            }`}
                          />
                          <span className="truncate">
                            {PORT_LABELS[port]}
                            {from && <span className="text-[var(--text-dim)]"> · {title(from)}</span>}
                          </span>
                        </div>
                      );
                    })}
                    {!PORTS[n.kind].length && (
                      <div className="flex items-center pl-2 text-[10px] text-[var(--text-faint)]" style={{ height: PORT_H }}>
                        {KIND_LABELS[n.kind]}
                      </div>
                    )}
                  </div>
                  {hasOutput(n) && (
                    <span
                      aria-hidden="true"
                      title={tr("graph.dragToWire")}
                      className={`absolute h-[12px] w-[12px] cursor-crosshair rounded-full border-2 border-[var(--accent)] bg-[var(--surface)] hover:bg-[var(--accent)] ${
                        linkSnap?.from === n.id && link && "into" in link ? "bg-[var(--accent)]" : ""
                      }`}
                      style={{ left: NODE_W - 6, top: HEADER_H + THUMB_H / 2 - 6 }}
                      onPointerDown={(e) => startLink(e, { from: n.id })}
                    />
                  )}
                </div>
              );
            })}
          </div>
          {output && !inputOf(graph, output.id, "in") && (
            <p role="status" className="absolute bottom-3 left-3 rounded-[6px] border border-[var(--border)] bg-[var(--surface)] px-2 py-1 text-[11px] text-[var(--danger)]">
              {tr("graph.nothingWiredToOutput", { name: element.name })}
            </p>
          )}
        </div>

        {/* ---------- preview and settings ---------- */}
        <aside className="flex w-[19rem] shrink-0 flex-col gap-3 overflow-y-auto border-l border-[var(--border)] bg-[var(--surface)] p-3">
          <Picture px={shownNode ? pictures.get(shownNode.id) : null} label={tr("graph.preview")} className="h-48 w-full shrink-0" />
          {wire ? (
            <div className="flex flex-col gap-3">
              <h3 className="text-[10px] font-semibold uppercase tracking-[0.07em] text-[var(--text-faint)]">{tr("graph.wire")}</h3>
              <p className="text-[11px] leading-snug text-[var(--text-dim)]">
                {tr("graph.wireFromAToB", { a: title(nodeById(graph, wire.from) ?? (output as GraphNode)), b: title(nodeById(graph, wire.to) ?? (output as GraphNode)), port: PORT_LABELS[wire.port] })}
              </p>
              <p className="text-[11px] leading-snug text-[var(--text-faint)]">{tr("graph.aboutWire")}</p>
              <Button variant="danger" onClick={remove}>
                {tr("graph.disconnect")}
              </Button>
            </div>
          ) : selected ? (
            <>
              <h3 className="text-[10px] font-semibold uppercase tracking-[0.07em] text-[var(--text-faint)]">{KIND_LABELS[selected.kind]}</h3>
              {inspector(selected)}
            </>
          ) : (
            <div className="flex flex-col gap-2 text-[11px] leading-snug text-[var(--text-dim)]">
              <h3 className="text-[10px] font-semibold uppercase tracking-[0.07em] text-[var(--text-faint)]">{tr("graph.howItWorks")}</h3>
              <p>{tr("graph.help1")}</p>
              <p>{tr("graph.help2")}</p>
              <p>{tr("graph.help3")}</p>
              <p>{tr("graph.help4")}</p>
              <p className="text-[var(--text-faint)]">{tr("graph.nodeCount", { count: graph.nodes.length, max: MAX_GRAPH_NODES })}</p>
            </div>
          )}
        </aside>
      </div>

      <footer className="shrink-0 border-t border-[var(--border)] bg-[var(--surface)] px-3 py-1 text-[10.5px] text-[var(--text-faint)]">{tr("graph.keys")}</footer>

      {menu && <AddMenu items={addItems} at={menu} onPick={pick} onClose={() => setMenu(null)} />}
    </div>
  );
};

export default FilterGraphEditor;
