/**
 * How usable a colour is for text: its WCAG 2 contrast ratio as text on
 * white and on black, and whether that passes AA for normal-size text
 * (4.5:1). The colour picker shows this under every colour field.
 *
 * The ratio itself is `contrast` from lib/theme.ts (the WCAG formula, kept
 * in one place); any CSS colour the editor takes is read first (named,
 * short hex, rgb(), hsl()). Transparency is ignored, as the field's swatch
 * ignores it.
 */
import { cssColorHex } from "./cssColor";
import { contrast } from "../theme";

/** WCAG 2 level AA, normal text (under 18 pt, or 14 pt bold): at least this ratio. */
export const AA_NORMAL_TEXT = 4.5;

export interface TextContrast {
  /** The colour as read: #rrggbb. */
  hex: string;
  /** The colour as text on white, 1–21. */
  onWhite: number;
  /** The colour as text on black, 1–21. */
  onBlack: number;
}

/** The colour's contrast as text on white and on black; null when it isn't a colour (yet: half typed, or "transparent"). */
export const textContrast = (color: string): TextContrast | null => {
  const hex = cssColorHex(color);
  if (!hex) return null;
  return { hex, onWhite: contrast(hex, "#ffffff"), onBlack: contrast(hex, "#000000") };
};

/** A hair under a hundredth: floating-point noise (black on white comes out as 20.999999999999996), not a real difference. */
const NOISE = 1e-9;

/**
 * A ratio as it is shown, to two decimals at most — rounded down, never up,
 * so a ratio just short of the mark shows as short of it (4.497 → 4.49).
 */
export const shownRatio = (ratio: number): number => Math.floor(ratio * 100 + NOISE) / 100;

/**
 * Whether a ratio passes AA for normal text. Judged as it is shown, so the
 * number and the badge always agree: 4.49 fails, 4.5 passes.
 */
export const passesNormalText = (ratio: number): boolean => shownRatio(ratio) >= AA_NORMAL_TEXT;
