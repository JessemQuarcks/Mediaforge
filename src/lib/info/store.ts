import { useSyncExternalStore } from "react";

/**
 * What a drag on the canvas is doing right now, for the Info panel. Like the
 * pointer's position it changes on every mouse move, so it lives outside
 * React state: the canvas writes it, and only the panel's readouts re-render.
 */
export type InfoGesture =
  /** Layers (or a frame) being moved: how far, label mm. */
  | { kind: "move"; dx: number; dy: number }
  /** A box being dragged out: a marquee, a new layer, a slice. Label mm. */
  | { kind: "box"; x: number; y: number; width: number; height: number }
  /** A line being dragged: a measurement (with `c`, a protractor) or a gradient. Label mm. */
  | { kind: "line"; tool: "measure" | "gradient"; a: { x: number; y: number }; b: { x: number; y: number }; c?: { x: number; y: number } };

/** Each tool that reports writes under its own name; the one that spoke last is shown. */
const gestures = new Map<string, InfoGesture>();
let current: InfoGesture | null = null;
const listeners = new Set<() => void>();

const same = (a: InfoGesture | null, b: InfoGesture | null) => a === b || (!!a && !!b && JSON.stringify(a) === JSON.stringify(b));

/** Report what `source` is dragging, or null once it has let go. */
export const setInfoGesture = (source: string, gesture: InfoGesture | null) => {
  if (gesture) {
    // Re-inserted so it counts as the latest.
    gestures.delete(source);
    gestures.set(source, gesture);
  } else if (!gestures.delete(source)) return;
  let next: InfoGesture | null = null;
  for (const g of gestures.values()) next = g;
  if (same(current, next)) return;
  current = next;
  listeners.forEach((l) => l());
};

const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
};

export const getInfoGesture = (): InfoGesture | null => current;

export const useInfoGesture = (): InfoGesture | null =>
  useSyncExternalStore(
    subscribe,
    () => current,
    () => null
  );
