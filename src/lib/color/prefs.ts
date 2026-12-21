/**
 * Colour management as the workspace remembers it: View ▸ Proof Colors,
 * Gamut Warning and Color Vision, and what View ▸ Proof Setup… chooses.
 */
import type { Intent } from "./condition";
import type { Vision } from "./cvd";
import { isVision } from "./cvd";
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
  /** View ▸ Color Vision: the canvas shows the design as a viewer with this colour vision sees it. */
  vision: Vision;
  /** How strong the deficiency is, 10–100 %: below 100 the milder, anomalous forms (deuteranomaly…). The check uses it too. */
  visionSeverity: number;
}

export const DEFAULT_COLOR_PREFS: ColorPrefs = {
  proof: false,
  gamutWarning: false,
  conditionId: DEFAULT_CONDITION_ID,
  intent: "relative",
  blackPoint: true,
  paper: false,
  warningColor: "#808080",
  vision: "normal",
  visionSeverity: 100,
};

export const SEVERITY_MIN = 10;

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
    vision: isVision(v.vision) ? v.vision : DEFAULT_COLOR_PREFS.vision,
    visionSeverity:
      typeof v.visionSeverity === "number" && Number.isFinite(v.visionSeverity)
        ? Math.round(Math.min(100, Math.max(SEVERITY_MIN, v.visionSeverity)))
        : DEFAULT_COLOR_PREFS.visionSeverity,
  };
};
