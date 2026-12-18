/**
 * Drawing a filter graph: each node's picture worked out from the pictures
 * wired into it, in order, and kept — so changing one node redraws only it
 * and what comes after, and a branch used twice is drawn once.
 *
 * What the graph can't know by itself — the layer's contents, other layers,
 * masks, and how a filter or an adjustment is run — comes in as a `GraphEnv`
 * (see smartRender, which makes one for a smart object at any resolution).
 * Every picture in one evaluation is the same size: the layer's box plus a
 * margin for blurs to spread into.
 */
import type { Adjustment, GraphNode, NodeGraph } from "../../types";
import type { StackEntry } from "../filters";
import type { Pixels } from "../filters/noise";
import type { CombineRequest } from "./combine";
import { MAIN_PORT, inputOf, isOn, nodeById, topoOrder } from "./model";

/** Something from outside the graph: a key that changes whenever its picture would, and the way to get the picture. */
export interface GraphInput {
  key: string;
  get: () => Promise<Pixels | null>;
}

export interface GraphEnv {
  /** The size of every picture: the layer's box and its margin. */
  width: number;
  height: number;
  /** The margin, px per side. */
  pad: number;
  /** Buffer pixels per document pixel. */
  pxScale: number;
  /** The smart object's own contents. */
  source: GraphInput;
  /** Another layer; null when it is gone (or would draw itself). */
  layer: (node: Extract<GraphNode, { kind: "layer" }>) => GraphInput | null;
  /** A mask as a grey picture; null when there is none (which masks nothing). */
  mask: (node: Extract<GraphNode, { kind: "mask" }>) => GraphInput | null;
  filter: (img: Pixels, entry: StackEntry) => Promise<Pixels>;
  /** An adjustment over a picture (a fill paints even on nothing). */
  adjust: (img: Pixels | null, adjustment: Adjustment) => Promise<Pixels | null>;
  combine: (req: CombineRequest) => Promise<Pixels>;
}

/** A long key as a short one: two independent 32-bit hashes and the length. */
export const digest = (text: string): string => {
  let a = 0x811c9dc5;
  let b = 0x9747b28c;
  for (let i = 0; i < text.length; i += 1) {
    const c = text.charCodeAt(i);
    a = Math.imul(a ^ c, 0x01000193);
    b = Math.imul(b + c, 0x5bd1e995) ^ (b >>> 13);
  }
  return `${(a >>> 0).toString(36)}.${(b >>> 0).toString(36)}.${text.length}`;
};

/**
 * A key for every node's picture: what the node is, and the keys of what is
 * wired into it. Two nodes with the same key show the same picture.
 */
export const nodeKeys = (graph: NodeGraph, env: GraphEnv, settingsKey: (settings: object) => string): Map<string, string> => {
  const keys = new Map<string, string>();
  const frame = `${env.width}x${env.height}+${env.pad}@${env.pxScale}`;
  for (const id of topoOrder(graph)) {
    const node = nodeById(graph, id);
    if (!node) continue;
    const input = (port: Parameters<typeof inputOf>[2]) => keys.get(inputOf(graph, id, port) ?? "") ?? "-";
    let own: string;
    if (!isOn(node)) {
      const port = MAIN_PORT[node.kind];
      // Bypassed: exactly the picture that comes in.
      const through = port ? input(port) : "-";
      keys.set(id, node.kind === "mix" && through === "-" ? input("a") : through);
      continue;
    }
    switch (node.kind) {
      case "source":
        own = `S|${env.source.key}`;
        break;
      case "layer":
        own = `L|${env.layer(node)?.key ?? "-"}`;
        break;
      case "mask":
        own = `M|${node.invert ? "i" : ""}|${env.mask(node)?.key ?? "-"}`;
        break;
      case "filter":
        own = `F|${node.blendMode}:${node.opacity}:${settingsKey(node.settings)}|${input("in")}`;
        break;
      case "adjustment":
        own = `A|${settingsKey(node.adjustment)}|${input("in")}`;
        break;
      case "blend":
        own = `B|${node.blendMode}:${node.opacity}|${input("base")}|${input("top")}`;
        break;
      case "mix":
        own = `X|${node.invert ? "i" : ""}|${input("a")}|${input("b")}|${input("mask")}`;
        break;
      case "output":
        keys.set(id, input("in"));
        continue;
    }
    keys.set(id, digest(`${frame}|${own}`));
  }
  return keys;
};

/* -------------------------------------------------------------------------
 * The pictures kept
 * ---------------------------------------------------------------------- */

/** As many pixels as are kept between evaluations: about 190 MB of pictures. */
const PIXEL_BUDGET = 48_000_000;
const kept = new Map<string, Pixels | null>();
const running = new Map<string, Promise<Pixels | null>>();

const keep = (key: string, px: Pixels | null) => {
  kept.delete(key);
  kept.set(key, px);
  let held = 0;
  for (const p of kept.values()) held += p ? p.width * p.height : 0;
  for (const [old, p] of kept) {
    if (held <= PIXEL_BUDGET || old === key) break;
    kept.delete(old);
    held -= p ? p.width * p.height : 0;
  }
};

/** Forget every picture (tests). */
export const clearGraphPictures = () => {
  kept.clear();
  running.clear();
};

/** A node's picture if it has been drawn already; undefined if not. */
export const peekNode = (key: string | undefined): Pixels | null | undefined => (key && key !== "-" ? kept.get(key) : key === "-" ? null : undefined);

const invertGray = (px: Pixels): Pixels => {
  const data = new Uint8ClampedArray(px.data);
  for (let i = 0; i < data.length; i += 4) {
    data[i] = 255 - data[i];
    data[i + 1] = 255 - data[i + 1];
    data[i + 2] = 255 - data[i + 2];
  }
  return { width: px.width, height: px.height, data };
};

/**
 * The picture a node shows — the output's is what the layer shows. Null is
 * an empty picture: nothing wired in, or an input that isn't there.
 */
export const evaluateNode = (
  graph: NodeGraph,
  id: string,
  env: GraphEnv,
  keys: Map<string, string>,
  signal?: AbortSignal
): Promise<Pixels | null> => {
  const run = (nodeId: string | null): Promise<Pixels | null> => {
    const node = nodeById(graph, nodeId);
    if (!node) return Promise.resolve(null);
    const key = keys.get(node.id);
    if (!key || key === "-") return Promise.resolve(null);
    // Bypassed nodes and the output have their input's key: its picture is theirs.
    const through = (port: Parameters<typeof inputOf>[2]) => run(inputOf(graph, node.id, port));
    if (node.kind === "output") return through("in");
    if (!isOn(node)) {
      const port = MAIN_PORT[node.kind];
      if (!port) return Promise.resolve(null);
      if (node.kind === "mix" && !inputOf(graph, node.id, port)) return through("a");
      return through(port);
    }
    if (kept.has(key)) return Promise.resolve(kept.get(key) ?? null);
    const already = running.get(key);
    if (already) return already;
    const job = (async (): Promise<Pixels | null> => {
      if (signal?.aborted) throw new DOMException("Aborted", "AbortError");
      switch (node.kind) {
        case "source":
          return env.source.get();
        case "layer":
          return (await env.layer(node)?.get()) ?? null;
        case "mask": {
          const px = (await env.mask(node)?.get()) ?? null;
          return px && node.invert ? invertGray(px) : px;
        }
        case "filter": {
          const img = await through("in");
          return img ? env.filter(img, { settings: node.settings, blendMode: node.blendMode, opacity: node.opacity }) : null;
        }
        case "adjustment":
          return env.adjust(await through("in"), node.adjustment);
        case "blend": {
          const [base, top] = await Promise.all([through("base"), through("top")]);
          if (!base || !top) return base ?? top;
          return env.combine({ op: "blend", base, top, mode: node.blendMode, opacity: node.opacity });
        }
        case "mix": {
          const [a, b, mask] = await Promise.all([through("a"), through("b"), through("mask")]);
          if (!a && !b) return null;
          // No mask masks nothing: what is above shows whole.
          if (!mask && !node.invert) return b ?? null;
          return env.combine({ op: "mix", width: env.width, height: env.height, a, b, mask, invert: !!node.invert });
        }
      }
    })().then(
      (px) => {
        running.delete(key);
        keep(key, px);
        return px;
      },
      (error: unknown) => {
        running.delete(key);
        throw error;
      }
    );
    running.set(key, job);
    return job;
  };
  return run(id);
};
