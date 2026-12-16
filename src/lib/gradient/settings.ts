/**
 * The Gradient tool's settings. They live in the workspace's tool defaults,
 * so the tool comes back as it was left.
 */
import type { Gradient, GradientStyle } from "../../types";
import { gradientPreset } from "../gradients";
import type { FillBlendMode } from "../fill/settings";
import { FILL_BLEND_MODES } from "../fill/settings";
import { normalizeGradient } from "../styleStorage";
import { tr } from "../../i18n";

export interface GradientToolSettings {
  gradient: Gradient;
  style: GradientStyle;
  reverse: boolean;
  /** How the gradient is laid over the pixels it lands on. */
  blendMode: FillBlendMode;
  /** 1–100 percent */
  opacity: number;
  /**
   * Lay the gradient down as a gradient fill layer, which keeps its line
   * and can be dragged again, instead of painting it into pixels.
   */
  fillLayer: boolean;
}

export const GRADIENT_STYLES: { value: GradientStyle; label: string }[] = [
  { value: "linear", get label() { return tr("common.linear"); } },
  { value: "radial", get label() { return tr("common.radial"); } },
  { value: "angle", get label() { return tr("common.angle"); } },
  { value: "reflected", get label() { return tr("common.reflected"); } },
  { value: "diamond", get label() { return tr("common.diamond"); } },
];

export const defaultGradientTool = (): GradientToolSettings => ({
  gradient: gradientPreset("bw"),
  style: "linear",
  reverse: false,
  blendMode: "normal",
  opacity: 100,
  fillLayer: false,
});

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);

export const normalizeGradientTool = (value: unknown): GradientToolSettings => {
  const d = defaultGradientTool();
  if (!isRecord(value)) return d;
  const style = GRADIENT_STYLES.find((s) => s.value === value.style)?.value ?? d.style;
  const blendMode = FILL_BLEND_MODES.find((m) => m.value === value.blendMode)?.value ?? d.blendMode;
  const opacity = typeof value.opacity === "number" && Number.isFinite(value.opacity) ? Math.round(Math.min(Math.max(value.opacity, 1), 100)) : d.opacity;
  return {
    gradient: normalizeGradient(value.gradient, d.gradient),
    style,
    reverse: value.reverse === true,
    blendMode,
    opacity,
    fillLayer: value.fillLayer === true,
  };
};
