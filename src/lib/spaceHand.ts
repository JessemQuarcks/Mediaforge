/**
 * Hold Space for the Hand tool: when a press of Space is the hand's.
 *
 * Space is the hand nearly everywhere in the editor — over the canvas, and
 * also when the last thing clicked was a tool, a switch, a layer row or any
 * other control in the panels, which is where focus is most of the time.
 * There it would otherwise press that control again, or do nothing at all.
 *
 * It is left alone where it means something else:
 * - typing: a text field, a text area, a menu of choices, text being edited
 *   on the canvas — Space is a space;
 * - an open dialog, menu or list of options — the canvas is behind it, and
 *   Space works the dialog;
 * - a control reached with the keyboard (Tab, the arrows): someone moving
 *   round by keyboard presses buttons with Space, and still can. Only focus
 *   that came from a click gives Space to the hand.
 */

/** Inputs where Space is typed: everything but the ones that are pressed or slid. */
const PRESSED_INPUTS = new Set(["button", "submit", "reset", "checkbox", "radio", "range", "color", "image", "file"]);

/** Somewhere Space types a space. */
export const isTyping = (el: Element): boolean => {
  if (el instanceof HTMLTextAreaElement || el instanceof HTMLSelectElement) return true;
  if (el instanceof HTMLInputElement) return !PRESSED_INPUTS.has(el.type);
  return (el as HTMLElement).isContentEditable === true;
};

/** Where Space works what is open over the canvas. */
const OWN_SPACE = '[role="dialog"], [role="alertdialog"], [role="menu"], [role="menubar"] [aria-expanded="true"], [role="listbox"], [role="combobox"]';

/** A control that Space presses (or ticks, or picks). */
const CONTROL =
  'button, a[href], summary, input, [role="button"], [role="switch"], [role="checkbox"], [role="radio"], [role="tab"], [role="menuitem"], [role="menuitemcheckbox"], [role="menuitemradio"], [role="option"], [role="slider"], [role="link"], [role="treeitem"]';

/* ---------------------------------------------------------------------------
 * How focus arrived: by a click, or by the keyboard
 * ------------------------------------------------------------------------ */

/** Focus that comes this soon after a press was put there by it (a click, or a dialog closing on one). */
const AFTER_PRESS_MS = 1000;

let lastPress = Number.NEGATIVE_INFINITY;
let lastKeyMove = Number.NEGATIVE_INFINITY;
/** The element focus last went to, and whether a press put it there. */
let focused: { el: Element; byPress: boolean } | null = null;

const now = () => (typeof performance !== "undefined" ? performance.now() : Date.now());

/** Keys that move focus: what makes focus keyboard focus. */
const MOVES_FOCUS = new Set(["Tab", "ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight", "Home", "End", "PageUp", "PageDown", "F6"]);

let watching = 0;
const onPress = (e: Event) => {
  lastPress = now();
  // A press on what already has focus (reached by Tab, then clicked): no focus event follows, but it's a click's now.
  const active = typeof document !== "undefined" ? document.activeElement : null;
  if (active && e.target instanceof Node && active.contains(e.target)) focused = { el: active, byPress: true };
};
const onKey = (e: KeyboardEvent) => {
  if (MOVES_FOCUS.has(e.key)) lastKeyMove = now();
};
const onFocus = (e: FocusEvent) => {
  const el = e.target instanceof Element ? e.target : null;
  if (!el) return;
  const t = now();
  // A press just now, and no key moving focus since: the press put it here.
  focused = { el, byPress: t - lastPress < AFTER_PRESS_MS && lastKeyMove < lastPress };
};

/**
 * Start telling how focus arrives (for `spaceIsTheHand`). Returns the
 * function that stops it. Safe to call more than once: it is counted.
 */
export const watchFocusOrigin = (win: Window = window): (() => void) => {
  if (watching++ === 0) {
    lastPress = Number.NEGATIVE_INFINITY;
    lastKeyMove = Number.NEGATIVE_INFINITY;
    focused = null;
    win.addEventListener("pointerdown", onPress, true);
    win.addEventListener("mousedown", onPress, true);
    win.addEventListener("keydown", onKey, true);
    win.addEventListener("focusin", onFocus, true);
  }
  return () => {
    if (--watching > 0) return;
    win.removeEventListener("pointerdown", onPress, true);
    win.removeEventListener("mousedown", onPress, true);
    win.removeEventListener("keydown", onKey, true);
    win.removeEventListener("focusin", onFocus, true);
    focused = null;
  };
};

/** Whether `el` was focused by a press (a click), rather than by the keyboard or a script. */
export const focusedByPress = (el: Element): boolean => focused?.el === el && focused.byPress;

/* ---------------------------------------------------------------------------
 * The rule
 * ------------------------------------------------------------------------ */

/** Whether a press of Space aimed at `target` should be the hand's. */
export const spaceIsTheHand = (target: EventTarget | null, doc: Document = document): boolean => {
  // A dialog that holds the editor still: nothing behind it pans.
  if (doc.querySelector('[role="dialog"][aria-modal="true"]')) return false;
  const el = target instanceof Element ? target : null;
  if (!el || el === doc.body || el === doc.documentElement) return true;
  if (isTyping(el)) return false;
  if (el.closest(OWN_SPACE)) return false;
  // A control: Space presses it when it was reached by keyboard; when it was clicked, Space is the hand.
  const control = el.closest(CONTROL);
  if (control) return focusedByPress(control) || focusedByPress(el);
  return true;
};
