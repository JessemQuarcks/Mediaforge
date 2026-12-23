/**
 * Nudging with the arrow keys: one document pixel a press, ten with Shift.
 *
 * - **How far.** A pixel here is one of the document's own pixels — the grid
 *   Image ▸ Image Size and Export work in, at the design's resolution (300
 *   per inch unless set otherwise) — not a pixel of the screen. So a press
 *   moves a layer the same distance on the label at any zoom: zoomed in, it
 *   simply looks further. Layers move *by* a pixel, exactly, from wherever
 *   they are; they are not pulled onto the pixel grid (which would shift
 *   layers nudged together against each other).
 * - **When.** The arrows are the nudge's unless something else is using
 *   them: text being typed (a field, a text layer), a slider or list that
 *   has focus, an open menu or dialog — see `arrowsNudge`.
 * - **Undo.** A run of nudges is one undo step: lib/gesture.ts keeps presses
 *   of the arrow keys in one gesture until anything else is pressed.
 */
import type { LabelDesign } from "../types";
import { ppiOf } from "./info/readouts";
import { focusedByPress } from "./spaceHand";

/** Document pixels moved by one press, and by one press with Shift held. */
export const NUDGE_PX = 1;
export const NUDGE_PX_SHIFT = 10;

const MM_PER_INCH = 25.4;

/** One document pixel, in millimetres. */
export const pixelMm = (design: Pick<LabelDesign, "resolution">): number => MM_PER_INCH / ppiOf(design);

const DIRECTIONS: Record<string, readonly [number, number]> = {
  ArrowLeft: [-1, 0],
  ArrowRight: [1, 0],
  ArrowUp: [0, -1],
  ArrowDown: [0, 1],
};

/**
 * What a key press nudges by, in millimetres — or null when the press is no
 * nudge: not an arrow key, or one with Ctrl, ⌘ or Alt (other shortcuts).
 */
export const nudgeFor = (
  event: Pick<KeyboardEvent, "key" | "shiftKey" | "ctrlKey" | "metaKey" | "altKey">,
  design: Pick<LabelDesign, "resolution">
): { dx: number; dy: number } | null => {
  const dir = DIRECTIONS[event.key];
  if (!dir || event.ctrlKey || event.metaKey || event.altKey) return null;
  const step = (event.shiftKey ? NUDGE_PX_SHIFT : NUDGE_PX) * pixelMm(design);
  return { dx: dir[0] * step, dy: dir[1] * step };
};

/**
 * A position moved by a nudge. Kept to a millionth of a millimetre: fine
 * enough that a thousand nudges land within a thousandth of a pixel of where
 * they should, and there and back is exactly where it started.
 */
export const nudged = (value: number, by: number): number => Math.round((value + by) * 1e6) / 1e6;

/* ---------------------------------------------------------------------------
 * Whose the arrow keys are
 * ------------------------------------------------------------------------ */

/** Inputs the arrow keys do nothing in: after a click on one, the arrows are still the canvas's. */
const NO_ARROW_INPUTS = new Set(["button", "submit", "reset", "checkbox", "color", "image", "file"]);

/** Where the arrow keys move a caret, a value or a choice. */
const usesArrows = (el: Element): boolean => {
  if (el instanceof HTMLTextAreaElement || el instanceof HTMLSelectElement) return true;
  if (el instanceof HTMLInputElement) return !NO_ARROW_INPUTS.has(el.type);
  return (el as HTMLElement).isContentEditable === true;
};

/** What is open over the editor, and the widgets whose values or items the arrows step through. */
const OWNS_ARROWS =
  '[role="dialog"], [role="alertdialog"], [role="menu"], [role="listbox"], [role="option"], [role="tree"], [role="treeitem"], [role="grid"], ' +
  '[role="radiogroup"], [role="radio"], [role="slider"], [role="spinbutton"], [role="scrollbar"], [role="separator"], [role="combobox"]';

/** Widgets the arrows move between when they are reached with the keyboard (tabs, the menu bar). */
const KEYBOARD_WIDGETS = '[role="tab"], [role="tablist"], [role="menuitem"], [role="menuitemcheckbox"], [role="menuitemradio"], [role="menubar"]';

/**
 * Whether an arrow key press is the nudge's to take.
 *
 * Not when a control has already used it, when a dialog holds the editor
 * still, while typing, or with focus on (or in) something the arrows work
 * themselves. A tab or a menu-bar entry gives the arrows up when it was
 * clicked — picking a tab and then nudging just works — and keeps them when
 * it was reached with the keyboard.
 */
export const arrowsNudge = (event: Pick<KeyboardEvent, "target" | "defaultPrevented">, doc: Document = document): boolean => {
  if (event.defaultPrevented) return false;
  if (doc.querySelector('[role="dialog"][aria-modal="true"]')) return false;
  const el = event.target instanceof Element ? event.target : null;
  if (!el || el === doc.body || el === doc.documentElement) return true;
  if (usesArrows(el)) return false;
  if (el.closest(OWNS_ARROWS)) return false;
  const widget = el.closest(KEYBOARD_WIDGETS);
  if (widget) return focusedByPress(widget);
  return true;
};
