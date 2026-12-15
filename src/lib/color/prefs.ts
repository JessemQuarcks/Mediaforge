/**
 * Colour management as the workspace remembers it: View ▸ Proof Colors and
 * Gamut Warning, and what View ▸ Proof Setup… chooses.
 */
import type { Intent } from "./condition";
import { DEFAULT_CONDITION_ID } from "./press";

export interface ColorPrefs {
  /** View ▸ Proof Colors: the canvas shows the design as it prints. */
  proof: boolean;
  /** View ▸ Gamut Warning: colours that won't print are painted over, and flagged where they are chosen. */
  gamutWarning: boolean;
  /** The print condition proofed against: a built-in one, or a loaded ICC profile's id. */
  conditionId: string;
  intent: Intent;
  /** Black point compensation (relative colorimetric). */
  blackPoint: boolean;
  /** Show the paper's white and the ink's black rather than the screen's. */
  paper: boolean;
  /** What the gamut warning paints with, "#rrggbb". */
  warningColor: string;
}

export const DEFAULT_COLOR_PREFS: ColorPrefs = {
  proof: false,
  gamutWarning: false,
  conditionId: DEFAULT_CONDITION_ID,
  intent: "relative",
  blackPoint: true,
  paper: false,
  warningColor: "#808080",
};

const isRecord = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);

export const normalizeColorPrefs = (value: unknown): ColorPrefs => {
  const v = isRecord(value) ? value : {};
  const flag = (key: keyof ColorPrefs) => (typeof v[key] === "boolean" ? (v[key] as boolean) : (DEFAULT_COLOR_PREFS[key] as boolean));
  return {
    proof: flag("proof"),
    gamutWarning: flag("gamutWarning"),
    conditionId: typeof v.conditionId === "string" && v.conditionId ? v.conditionId : DEFAULT_COLOR_PREFS.conditionId,
    intent: v.intent === "perceptual" || v.intent === "saturation" ? v.intent : "relative",
    blackPoint: flag("blackPoint"),
    paper: flag("paper"),
    warningColor: typeof v.warningColor === "string" && /^#[0-9a-f]{6}$/i.test(v.warningColor) ? v.warningColor.toLowerCase() : DEFAULT_COLOR_PREFS.warningColor,
  };
};
