/**
 * Gestures, for the undo history: every press anywhere in the page starts a
 * new gesture, and so does every key press outside a text field. Edits made
 * during one gesture (or after it, before the next: a stroke that finishes
 * rendering after the button comes up) can merge into one undo step; edits
 * from two gestures never do.
 *
 * Not new gestures: a held key repeating (holding an arrow nudges as one
 * step), modifier keys (Shift pressed mid-drag to constrain it), any key while
 * a pointer is down, and typing in a field (keystrokes merge by time instead).
 *
 * Nor an arrow key pressed after an arrow key: a run of nudges — tap, tap,
 * look, tap back — is one gesture, and so one undo step, however long it
 * takes and whichever way it goes. The run ends with the next press of
 * anything else: another key, a click, an undo.
 *
 * Nor the second of two digits typed quickly: "4", "5" is one number (45%
 * opacity — see opacityKeys.ts), so one gesture and one undo step.
 */
import { DIGIT_PAIR_MS, plainDigit } from "./opacityKeys";

let seq = 0;
let held = 0;
let installed = false;
/** The gesture in progress is a run of arrow-key presses. */
let arrowRun = false;
/** The last key pressed, when it was a digit: when, and the digit it paired with (if it was the second of two). */
let digit: { key: string; at: number; first: string | null } | null = null;

const now = () => (typeof performance !== "undefined" ? performance.now() : Date.now());

const down = () => {
  seq++;
  held++;
  arrowRun = false;
  digit = null;
};
const up = () => {
  held = Math.max(0, held - 1);
};
const reset = () => {
  held = 0;
};

const MODIFIERS = new Set(["Shift", "Control", "Alt", "Meta", "AltGraph", "CapsLock", "Fn"]);

const isTyping = (target: EventTarget | null) => {
  const el = target as HTMLElement | null;
  return !!el && (/^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName ?? "") || !!el.isContentEditable);
};

const ARROWS = new Set(["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown"]);

const key = (e: KeyboardEvent) => {
  if (e.repeat || MODIFIERS.has(e.key) || isTyping(e.target)) return;
  // A digit straight after a digit, quickly: the two are one number. (A third starts over.)
  const d = plainDigit(e);
  const t = now();
  const first = d !== null && digit && digit.first === null && t - digit.at < DIGIT_PAIR_MS ? digit.key : null;
  digit = d === null ? null : { key: d, at: t, first };
  if (held > 0) return;
  if (first !== null) return;
  // (With Ctrl, ⌘ or Alt an arrow is some other shortcut, and ends a run like any other key.)
  const arrow = ARROWS.has(e.key) && !e.ctrlKey && !e.metaKey && !e.altKey;
  if (arrow && arrowRun) return;
  seq++;
  arrowRun = arrow;
};

/** Listen for presses on the window, once. Capture phase, so nothing can stop it. */
export const installGestureTracking = () => {
  if (installed || typeof window === "undefined") return;
  installed = true;
  window.addEventListener("pointerdown", down, true);
  window.addEventListener("pointerup", up, true);
  window.addEventListener("pointercancel", up, true);
  // A release outside the window (or a lost capture) must not leave a press "held" forever.
  window.addEventListener("blur", reset);
  window.addEventListener("keydown", key, true);
};

/**
 * The current gesture; whether a pointer is still down in it; and whether it
 * is a run — of arrow-key presses, or a pair of digits — whose edits merge
 * however far apart.
 */
export const currentGesture = (): { gesture: number; held: boolean; run: boolean } => ({ gesture: seq, held: held > 0, run: arrowRun || (digit?.first ?? null) !== null });

/**
 * When the key just pressed is the second of two digits typed quickly: the
 * first of them. Null otherwise — a digit on its own, or no digit at all.
 */
export const digitPair = (): string | null => digit?.first ?? null;

/** Start a new gesture without a press: undo and redo, keyboard commands that must not merge. */
export const breakGesture = () => {
  seq++;
  arrowRun = false;
  digit = null;
};
