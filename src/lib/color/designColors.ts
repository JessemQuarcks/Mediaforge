/**
 * The flat colours a design is made with — its background and border, and
 * every fill, stroke, text colour, gradient stop, shadow and overlay of its
 * layers (inside smart objects too) — and swapping some of them for others.
 * Pictures are not looked into: the gamut warning on the canvas shows those.
 */
import type { LabelDesign } from "../../types";

export interface ColorUse {
  /** "#rrggbb", lower case. */
  hex: string;
  /** How many places use it. */
  count: number;
}

const HEX = /^#(?:[0-9a-f]{3}|[0-9a-f]{6})$/i;

/** Text the user typed, names and addresses: a "#ff0000" there is words, not a colour. */
const NOT_COLOURS = new Set(["id", "name", "text", "value", "prefix", "suffix", "family", "fontFamily", "src", "sourceId", "href"]);

const normal = (hex: string) => {
  const h = hex.toLowerCase();
  return h.length === 4 ? `#${h[1]}${h[1]}${h[2]}${h[2]}${h[3]}${h[3]}` : h;
};

const hidden = (node: unknown) => !!node && typeof node === "object" && (node as { visible?: unknown }).visible === false;

const walk = (node: unknown, found: Map<string, number>) => {
  if (Array.isArray(node)) {
    // Long runs of numbers (meshes, curves) hold no colours.
    if (typeof node[0] === "number") return;
    for (const item of node) if (!hidden(item)) walk(item, found);
    return;
  }
  if (!node || typeof node !== "object") return;
  for (const [key, value] of Object.entries(node)) {
    if (typeof value === "string") {
      if (value.length <= 7 && !NOT_COLOURS.has(key) && HEX.test(value)) found.set(normal(value), (found.get(normal(value)) ?? 0) + 1);
    } else if (value && typeof value === "object") walk(value, found);
  }
};

const roots = (design: LabelDesign) => ({ background: design.background, border: design.border, elements: design.elements, smartObjects: design.smartObjects });

const cache = new WeakMap<LabelDesign, ColorUse[]>();

/** The colours of the design's visible layers, most used first. */
export const designColors = (design: LabelDesign): ColorUse[] => {
  let uses = cache.get(design);
  if (!uses) {
    const found = new Map<string, number>();
    walk(roots(design), found);
    uses = [...found].map(([hex, count]) => ({ hex, count })).sort((a, b) => b.count - a.count || a.hex.localeCompare(b.hex));
    cache.set(design, uses);
  }
  return uses;
};

const swap = <T>(node: T, to: Map<string, string>): T => {
  if (Array.isArray(node)) {
    if (typeof node[0] === "number") return node;
    let changed = false;
    const next = node.map((item) => {
      const out = swap(item, to);
      if (out !== item) changed = true;
      return out;
    });
    return changed ? (next as unknown as T) : node;
  }
  if (!node || typeof node !== "object") return node;
  let copy: Record<string, unknown> | null = null;
  for (const [key, value] of Object.entries(node)) {
    let out: unknown = value;
    if (typeof value === "string") {
      if (value.length <= 7 && !NOT_COLOURS.has(key) && HEX.test(value)) out = to.get(normal(value)) ?? value;
    } else if (value && typeof value === "object") out = swap(value, to);
    if (out !== value) (copy ??= { ...(node as Record<string, unknown>) })[key] = out;
  }
  return (copy as T | null) ?? node;
};

/**
 * The design with colours swapped (keys and values "#rrggbb", lower case),
 * wherever they are used. Only what changes is copied; with nothing to swap
 * the same design comes back.
 */
export const replaceColors = (design: LabelDesign, to: Map<string, string>): LabelDesign => {
  if (to.size === 0) return design;
  const before = roots(design);
  const after = swap(before, to);
  if (after === before) return design;
  const next = { ...design };
  if (after.background !== before.background) next.background = after.background;
  if (after.border !== before.border) next.border = after.border;
  if (after.elements !== before.elements) next.elements = after.elements;
  if (after.smartObjects !== before.smartObjects) next.smartObjects = after.smartObjects;
  return next;
};
