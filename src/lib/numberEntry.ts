/**
 * Typing a number: the rules every numeric field in the editor follows, so
 * they all behave the same and none can be talked into a bad value.
 *
 * - **Only what could become a number is taken.** Each keystroke is checked
 *   against what the field allows — digits, one decimal mark (not in a
 *   whole-number field), a leading minus (only where the range goes below
 *   zero). Anything else (letters, a second point, "e", spaces) is ignored:
 *   the field stays as it was.
 * - **Nothing is committed while typing.** The value changes on Enter, when
 *   the field loses focus, or on an arrow-key step — never on a keystroke
 *   that is only halfway to a number.
 * - **What is committed is always in range.** Out-of-range input is clamped
 *   to the nearest end; a whole-number field rounds; input that isn't a
 *   number at all ("", "-", ".") puts the last value back.
 * - **Arrow keys step**: by `step`, ten times that with Shift, a tenth with
 *   Alt (not for whole numbers); Page Up and Page Down step by ten. A step
 *   starts from what is typed, if it is a number, and lands inside the range.
 *
 * This module is the arithmetic, with no React in it; `useNumberEntry`
 * (components/useNumberEntry.ts) wires it to an input.
 */

export interface NumberRules {
  min: number;
  max: number;
  step: number;
  integer: boolean;
  /** `min` itself is not allowed: the lowest value is one step above it (a size can't be 0). */
  minExclusive?: boolean;
}

/** The lowest value the rules allow. */
export const lowestOf = (r: NumberRules): number => (r.minExclusive ? r.min + (r.integer ? 1 : r.step) : r.min);

/** The highest value the rules allow (never below the lowest). */
export const highestOf = (r: NumberRules): number => Math.max(r.max, lowestOf(r));

/** Floating-point noise off (0.1 + 0.2), at a precision no field needs more of. */
const tidy = (n: number): number => {
  const r = Number(n.toFixed(6));
  return Object.is(r, -0) ? 0 : r;
};

/** A number made to fit the rules: whole if it must be, and inside the range. */
export const fit = (n: number, r: NumberRules): number => {
  const lowest = lowestOf(r);
  const highest = highestOf(r);
  let v = r.integer ? Math.round(n) : tidy(n);
  // An exclusive minimum takes anything above it (0.05 mm is a size); only the minimum itself, or less, is brought up.
  if (r.minExclusive ? v <= r.min : v < lowest) v = lowest;
  if (v > highest) v = highest;
  return r.integer ? Math.round(v) : tidy(v);
};

/**
 * Whether `text` could be a number on its way to being typed in a field
 * with these rules — "", "-", "12.", ".5" all could; "12a", "1e3", "1.2.3"
 * can't. `mark` is the decimal mark the field shows; where it is a comma, a
 * point is taken as one too (both are on the keyboard).
 */
export const canBecomeNumber = (text: string, r: NumberRules, mark: "." | "," = "."): boolean => {
  if (text.length > 24) return false;
  const minus = lowestOf(r) < 0 ? "-?" : "";
  if (r.integer) return new RegExp(`^${minus}\\d*$`).test(text);
  const marks = mark === "," ? "[.,]" : "\\.";
  return new RegExp(`^${minus}\\d*(${marks}\\d*)?$`).test(text);
};

/**
 * Reads what was typed: a number, or NaN when it isn't one yet ("", "-",
 * "."). Where the language writes a decimal comma, a point is read as one
 * too — except in "1.234", which a German reads (and a spreadsheet writes)
 * as one thousand two hundred and thirty-four.
 */
export const readTyped = (text: string, mark: "." | "," = "."): number => {
  let t = text.trim();
  if (mark === "," && /^-?\d{1,3}\.\d{3}$/.test(t)) t = t.replace(".", "");
  t = t.replace(",", ".");
  if (!/^-?(\d+\.?\d*|\.\d+)$/.test(t)) return Number.NaN;
  return Number(t);
};

/**
 * What typing `text` commits in a field holding `current`: the number made
 * to fit the rules, or `current` itself when the text isn't a number.
 */
export const settle = (text: string, current: number, r: NumberRules, mark: "." | "," = "."): number => {
  const n = readTyped(text, mark);
  return Number.isFinite(n) ? fit(n, r) : current;
};

/**
 * Whether typed text, once settled, would be changed to fit (clamped or
 * rounded): the field says so before Enter. Null when it would go in as
 * typed (or isn't a number yet).
 */
export const wouldAdjust = (text: string, r: NumberRules, mark: "." | "," = "."): { to: number; why: "max" | "min" | "whole" } | null => {
  const n = readTyped(text, mark);
  if (!Number.isFinite(n)) return null;
  if (n > highestOf(r)) return { to: highestOf(r), why: "max" };
  if (r.minExclusive ? n <= r.min : n < lowestOf(r)) return { to: lowestOf(r), why: "min" };
  if (r.integer && !Number.isInteger(n)) return { to: Math.round(n), why: "whole" };
  return null;
};

export type StepSize = "normal" | "big" | "small";

/** How far a key press steps, by the keys held. */
export const stepSizeOf = (e: { shiftKey: boolean; altKey: boolean }, r: NumberRules): StepSize => (e.shiftKey ? "big" : e.altKey && !r.integer ? "small" : "normal");

/** One step from `from`, up (1) or down (-1), landing inside the range. */
export const stepFrom = (from: number, direction: 1 | -1, size: StepSize, r: NumberRules): number => {
  const by = size === "big" ? r.step * 10 : size === "small" ? r.step / 10 : r.step;
  return fit((Number.isFinite(from) ? from : lowestOf(r)) + direction * by, r);
};

/**
 * The first number in pasted text ("12.5 mm", "W: 30"), as the field would
 * show it: in its decimal mark, rounded for a whole-number field, without a
 * minus the range has no room for. Null when there is no number in it.
 */
export const numberInPaste = (text: string, r: NumberRules, mark: "." | "," = "."): string | null => {
  const m = /[-−]?\d+(?:[.,]\d+)?|[-−]?[.,]\d+/.exec(text.replace(/[\s\u00a0\u202f]/g, ""));
  if (!m) return null;
  let n = Number(m[0].replace("−", "-").replace(",", "."));
  if (!Number.isFinite(n)) return null;
  // A minus the range has no room for can't be typed, so it can't be pasted either: the lowest there is instead.
  if (n < 0 && lowestOf(r) >= 0) n = lowestOf(r);
  if (r.integer) n = Math.round(n);
  const s = String(tidy(n));
  return mark === "," ? s.replace(".", ",") : s;
};
