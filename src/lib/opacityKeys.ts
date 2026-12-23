/**
 * Opacity from the number keys, as in Photoshop: with layers selected, a
 * digit sets their opacity in tens — 5 is 50%, 1 is 10%, 0 is 100% — and two
 * digits typed quickly are the exact figure: 4 then 5 is 45%, 0 then 7 is 7%,
 * 0 then 0 is 0%.
 *
 * The first digit takes effect at once (so a single press never waits); a
 * second within `DIGIT_PAIR_MS` replaces it. A third digit starts over.
 * Whether a digit is the second of a pair is worked out in lib/gesture.ts,
 * which also keeps the pair one gesture — so one undo step.
 */

/** Two digits closer together than this are one two-digit number. */
export const DIGIT_PAIR_MS = 800;

/**
 * The digit a key press types on its own: no Ctrl, ⌘, Alt or Shift (those
 * are other shortcuts). Read as the keyboard shortcuts read it — by the
 * key's place on the keyboard where the layout puts a symbol there — so the
 * top row works on layouts that need Shift for digits, and so does the
 * number pad. Null for anything else.
 */
export const plainDigit = (e: Pick<KeyboardEvent, "key" | "code" | "ctrlKey" | "metaKey" | "altKey" | "shiftKey">): string | null => {
  if (e.ctrlKey || e.metaKey || e.altKey || e.shiftKey) return null;
  const byPlace = /^Digit(\d)$/.exec(e.code ?? "");
  if (byPlace) return byPlace[1];
  return /^\d$/.test(e.key ?? "") ? e.key : null;
};

/** The opacity (percent) a digit sets: alone, or as the second of a pair that began with `first`. */
export const opacityFromDigits = (digit: number, first: number | null = null): number => (first === null ? (digit === 0 ? 100 : digit * 10) : first * 10 + digit);
