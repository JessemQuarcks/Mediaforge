/**
 * Auto layout frames: what they are made of, and what a saved file may hold.
 *
 * A frame is a group with a `layout`. Its direct children — layers, and
 * groups nested in it — are its items, laid out in the order the Layers
 * panel lists them (the top row is the first in the row or column). An
 * item's own `layoutItem` says whether it keeps its size, stretches, hugs
 * its text, or is pinned outside the flow.
 */
import type { AutoLayout, LabelElement, LayerGroup, LayoutAlign, LayoutItem, LayoutPin } from "../../types";
import { isPathText, isPointText } from "../textLayout";
import { hasDistort, hasWarp, outlineOf } from "../transform";

export interface Rect {
  x: number;
  y: number;
  width: number;
  height: number;
}

/** Nothing in a layout is smaller than this, mm. */
export const MIN_SIZE = 0.1;
/** The most a gap or a padding may be, mm. */
export const MAX_SPACING = 500;

export const DEFAULT_LAYOUT: AutoLayout = {
  direction: "row",
  gap: 2,
  padding: { top: 0, right: 0, bottom: 0, left: 0 },
  align: "start",
  justify: "start",
  x: 0,
  y: 0,
  width: 0,
  height: 0,
  widthMode: "hug",
  heightMode: "hug",
};

export const isFrame = (g: LayerGroup | null | undefined): g is LayerGroup & { layout: AutoLayout } => !!g?.layout;

/** How far along an axis an alignment sits: 0 at the start, ½ in the middle, 1 at the end. */
export const fraction = (a: LayoutAlign | undefined): number => (a === "center" ? 0.5 : a === "end" ? 1 : 0);

/** 3 decimals of a millimetre: finer than any printer, coarse enough that sums come out the same twice. */
export const r3 = (v: number): number => Math.round(v * 1000) / 1000;

/* -------------------------------------------------------------------------
 * Boxes
 * ---------------------------------------------------------------------- */

/** A layer turned, skewed or warped: laid out by the box it is seen in, and never stretched. */
export const isTransformed = (el: LabelElement): boolean => !!el.rotation || hasDistort(el) || hasWarp(el);

/** The upright box a layer is seen in: its own, or the one round its turned or warped outline. */
export const seenBox = (el: LabelElement): Rect => {
  if (!isTransformed(el)) return { x: el.x, y: el.y, width: el.width, height: el.height };
  const pts = outlineOf(el);
  const xs = pts.map((p) => p.x);
  const ys = pts.map((p) => p.y);
  const x = Math.min(...xs);
  const y = Math.min(...ys);
  return { x, y, width: Math.max(...xs) - x, height: Math.max(...ys) - y };
};

export const unionRect = (rects: Rect[]): Rect | null => {
  if (!rects.length) return null;
  const x = Math.min(...rects.map((r) => r.x));
  const y = Math.min(...rects.map((r) => r.y));
  return { x, y, width: Math.max(...rects.map((r) => r.x + r.width)) - x, height: Math.max(...rects.map((r) => r.y + r.height)) - y };
};

/** Whether a layer's size can be set by its frame on an axis: not turned or warped, and not type that sizes itself. */
export const canStretch = (el: LabelElement): boolean => !isTransformed(el) && !isPointText(el) && !isPathText(el);

/** Paragraph text, upright: its height can follow what it says. */
export const canHug = (el: LabelElement): boolean => el.type === "text" && !isPointText(el) && !isPathText(el) && !isTransformed(el);

/** What a layer that has just joined a frame starts with: paragraph text as tall as its text, everything else its own size. */
export const defaultItem = (el: LabelElement): LayoutItem => (canHug(el) ? { height: "hug" } : {});

/* -------------------------------------------------------------------------
 * What a saved file may hold
 * ---------------------------------------------------------------------- */

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const num = (v: unknown, fallback: number, lo: number, hi: number): number => (typeof v === "number" && Number.isFinite(v) ? Math.min(hi, Math.max(lo, v)) : fallback);
const oneOf = <T extends string>(v: unknown, allowed: readonly T[], fallback: T): T => (allowed.includes(v as T) ? (v as T) : fallback);
const ALIGNS = ["start", "center", "end"] as const;
/** Positions on (and well off) a label, mm. */
const POS = 100000;

export const normalizeLayout = (value: unknown): AutoLayout | null => {
  if (!isRecord(value)) return null;
  const p = isRecord(value.padding) ? value.padding : {};
  const anchorX = oneOf(value.anchorX, ALIGNS, "start");
  const anchorY = oneOf(value.anchorY, ALIGNS, "start");
  return {
    direction: value.direction === "column" ? "column" : "row",
    gap: num(value.gap, DEFAULT_LAYOUT.gap, 0, MAX_SPACING),
    padding: { top: num(p.top, 0, 0, MAX_SPACING), right: num(p.right, 0, 0, MAX_SPACING), bottom: num(p.bottom, 0, 0, MAX_SPACING), left: num(p.left, 0, 0, MAX_SPACING) },
    align: oneOf(value.align, ALIGNS, "start"),
    justify: oneOf(value.justify, [...ALIGNS, "between"] as const, "start"),
    x: num(value.x, 0, -POS, POS),
    y: num(value.y, 0, -POS, POS),
    width: num(value.width, 0, 0, POS),
    height: num(value.height, 0, 0, POS),
    widthMode: value.widthMode === "fixed" ? "fixed" : "hug",
    heightMode: value.heightMode === "fixed" ? "fixed" : "hug",
    ...(anchorX !== "start" ? { anchorX } : {}),
    ...(anchorY !== "start" ? { anchorY } : {}),
  };
};

const normalizePin = (value: unknown): LayoutPin | null => {
  if (!isRecord(value)) return null;
  return {
    h: oneOf(value.h, ["left", "right", "both", "center"] as const, "left"),
    v: oneOf(value.v, ["top", "bottom", "both", "center"] as const, "top"),
    left: num(value.left, 0, -POS, POS),
    right: num(value.right, 0, -POS, POS),
    top: num(value.top, 0, -POS, POS),
    bottom: num(value.bottom, 0, -POS, POS),
  };
};

/** Undefined for nothing usable: the layer then takes a frame's defaults when it is next laid out. */
export const normalizeLayoutItem = (value: unknown): LayoutItem | undefined => {
  if (!isRecord(value)) return undefined;
  const pin = normalizePin(value.pin);
  return {
    ...(value.width === "fill" ? { width: "fill" as const } : {}),
    ...(value.height === "fill" || value.height === "hug" ? { height: value.height } : {}),
    ...(pin ? { pin } : {}),
  };
};
