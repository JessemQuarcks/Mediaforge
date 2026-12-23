/**
 * Shift and Alt while a marquee is dragged out, and the size it shows as it
 * goes.
 *
 * The two keys each mean two things, as in Photoshop:
 *
 * - **With no selection yet** there is nothing to add to or take from, so
 *   they shape the marquee from the first moment: Shift keeps it square (a
 *   circle, for the elliptical marquee), Alt draws it outward from where the
 *   press was. Held before the press or pressed part-way through, let go and
 *   pressed again — the marquee follows the keys as they are.
 * - **With a selection**, a key held at the press says what the new marquee
 *   does to it — Shift adds, Alt subtracts, both intersect — and goes on
 *   meaning only that for as long as it stays down. Let go of it and press
 *   it again (or press it for the first time once the drag has begun) and it
 *   shapes the marquee, as above.
 */
import type { SelectionMode } from "./mask";
import { modeFromModifiers } from "./mask";

export interface MarqueeKeys {
  shift: boolean;
  alt: boolean;
}

export interface MarqueeConstraint {
  /** Equal sides: a square, or a circle. */
  square: boolean;
  /** Drawn outward from the press, rather than from a corner. */
  fromCenter: boolean;
}

export interface MarqueeDrag {
  /** What the marquee does to the selection there is: fixed at the press. */
  readonly mode: SelectionMode;
  /** How the marquee is shaped, with these keys held now. Call it whenever the keys or the pointer change. */
  constraint: (held: MarqueeKeys) => MarqueeConstraint;
}

/**
 * Begin a marquee drag: `press` is the keys held as the button went down,
 * `hasSelection` whether there is a selection for them to act on, and
 * `fallback` the mode chosen in the options bar.
 */
export const beginMarqueeDrag = (press: MarqueeKeys, hasSelection: boolean, fallback: SelectionMode): MarqueeDrag => {
  // The keys still spoken for by the mode: each until it is let go.
  const spent = { shift: hasSelection && press.shift, alt: hasSelection && press.alt };
  return {
    mode: hasSelection ? modeFromModifiers({ shiftKey: press.shift, altKey: press.alt }, fallback) : fallback,
    constraint: (held) => {
      if (!held.shift) spent.shift = false;
      if (!held.alt) spent.alt = false;
      return { square: held.shift && !spent.shift, fromCenter: held.alt && !spent.alt };
    },
  };
};

/* ---------------------------------------------------------------------------
 * The size shown while dragging
 * ------------------------------------------------------------------------ */

interface Box {
  x: number;
  y: number;
  width: number;
  height: number;
}

/**
 * The part of a marquee that lies on the label: what will actually be
 * selected (a selection ends at the label's edge), and so the size worth
 * reading out. Zero-sized when the marquee is wholly off the label.
 */
export const onLabel = (rect: Box, label: { width: number; height: number }): Box => {
  const x0 = Math.min(Math.max(rect.x, 0), label.width);
  const y0 = Math.min(Math.max(rect.y, 0), label.height);
  const x1 = Math.min(Math.max(rect.x + rect.width, 0), label.width);
  const y1 = Math.min(Math.max(rect.y + rect.height, 0), label.height);
  return { x: x0, y: y0, width: Math.max(0, x1 - x0), height: Math.max(0, y1 - y0) };
};

/** Room the size readout needs beside the pointer, in px, before it goes to the pointer's other side. */
export const READOUT_ROOM = { width: 230, height: 96 };
