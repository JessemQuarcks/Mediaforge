/**
 * How wide a run of type is, in points, without laying it out: the canvas's
 * own measurement of the font the browser draws it in. Used where the type
 * has to be arranged before it is drawn — tab stops, word spacing — so it
 * is drawn right the first time, in the label and in every picture of it.
 *
 * Where nothing can measure (tests, or a browser without a canvas) a width
 * is estimated from the size alone, the way type is estimated elsewhere.
 */
import type { Typography } from "../../types";

/** A CSS pixel in points. */
const PT_PER_PX = 72 / 96;

let context: CanvasRenderingContext2D | null | undefined;

const canvas = (): CanvasRenderingContext2D | null => {
  if (context !== undefined) return context;
  try {
    context = typeof document !== "undefined" && !/jsdom/i.test(navigator.userAgent) ? document.createElement("canvas").getContext("2d") : null;
  } catch {
    context = null;
  }
  return context;
};

type Face = Pick<Typography, "fontFamily" | "fontSize" | "fontWeight" | "italic" | "letterSpacing" | "textTransform" | "smallCaps">;

const transformed = (text: string, t: Face): string => {
  switch (t.textTransform) {
    case "uppercase":
      return text.toUpperCase();
    case "lowercase":
      return text.toLowerCase();
    case "capitalize":
      return text.replace(/(^|[\s\-(["'[])(\p{L})/gu, (_, lead: string, letter: string) => lead + letter.toUpperCase());
    default:
      return text;
  }
};

/** The width of `text` set in `t`, in points: its letters, as the browser draws them, and the tracking after each. */
export const measureType = (text: string, t: Face): number => {
  if (!text) return 0;
  const shown = transformed(text, t);
  const chars = [...shown].length;
  const ctx = canvas();
  let width: number;
  if (ctx) {
    ctx.font = `${t.italic ? "italic " : ""}${t.smallCaps ? "small-caps " : ""}${t.fontWeight} ${t.fontSize}pt ${t.fontFamily}`;
    width = ctx.measureText(shown).width * PT_PER_PX;
  } else {
    // Half an em a letter: an ordinary text face's average.
    width = chars * t.fontSize * 0.5;
  }
  // CSS letter spacing follows every character, the last one's included.
  return width + chars * t.letterSpacing;
};

/** The width of one word space, in points. */
export const spaceWidth = (t: Face): number => measureType(" ", { ...t, letterSpacing: 0 }) || t.fontSize * 0.25;

/** For tests: measure with this context, or (null) estimate. */
export const __setMeasureContext = (ctx: CanvasRenderingContext2D | null | undefined) => {
  context = ctx;
};
