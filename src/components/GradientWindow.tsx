import type { Gradient, GradientStyle } from "../types";
import { GRADIENT_PRESETS, gradientStripStyle } from "../lib/gradients";
import { GRADIENT_STYLES } from "../lib/gradient/settings";
import { presetsOf, useLibrary } from "../lib/presets/library";
import { GradientEditor } from "./GradientEditor";
import { Button, Disclosure, SegmentedControl, Slider, Toggle } from "./controls";
import FloatingWindow from "./FloatingWindow";
import { tr } from "../i18n";

/** What the Gradient window (and the Gradient tool's options) is editing. */
export interface GradientBinding {
  /** The gradient fill layer being edited, by name; null when it is the Gradient tool's own gradient. */
  layerName: string | null;
  gradient: Gradient;
  style: GradientStyle;
  reverse: boolean;
  /**
   * A fill layer that hasn't been dragged out: it is fitted to its box by
   * an angle and a scale. Null once it follows a dragged line (or for the tool).
   */
  fit: { angle: number; scale: number } | null;
  /** A fill layer that follows a dragged line: put it back to fitting its box. */
  onFit: (() => void) | null;
  set: (patch: { gradient?: Gradient; style?: GradientStyle; reverse?: boolean; angle?: number; scale?: number }) => void;
}

const sameGradient = (a: Gradient, b: Gradient) =>
  a.stops.length === b.stops.length &&
  a.stops.every((s, i) => s.offset === b.stops[i].offset && s.color.toLowerCase() === b.stops[i].color.toLowerCase() && (s.opacity ?? 100) === (b.stops[i].opacity ?? 100));

/**
 * The gradients to pick from, as swatches: two made from the toolbar's
 * colours, the built-in ones, and the user's saved ones.
 */
export const GradientSwatches = ({
  gradient,
  colors,
  onPick,
}: {
  gradient: Gradient;
  colors: { foreground: string; background: string };
  onPick: (g: Gradient) => void;
}) => {
  const saved = presetsOf(useLibrary(), "gradient");
  const list: { key: string; label: string; gradient: Gradient }[] = [
    { key: "fg-bg", label: tr("gradient.foregroundToBackground"), gradient: { stops: [{ offset: 0, color: colors.foreground }, { offset: 1, color: colors.background }] } },
    { key: "fg-clear", label: tr("gradient.foregroundToTransparent"), gradient: { stops: [{ offset: 0, color: colors.foreground }, { offset: 1, color: colors.foreground, opacity: 0 }] } },
    ...GRADIENT_PRESETS.map((p) => ({ key: p.key, label: p.label, gradient: p.gradient })),
    ...saved.map((p) => ({ key: p.id, label: p.name, gradient: p.data })),
  ];
  return (
    <div role="group" aria-label={tr("gradient.gradients")} className="grid grid-cols-6 gap-1">
      {list.map((p) => (
        <button
          key={p.key}
          type="button"
          title={p.label}
          aria-label={p.label}
          aria-pressed={sameGradient(p.gradient, gradient)}
          onClick={() => onPick({ stops: p.gradient.stops.map((s) => ({ ...s })) })}
          className="h-6 rounded-[4px] border border-[var(--border)] hover:border-[var(--border-strong)] aria-pressed:border-[var(--accent)] aria-pressed:ring-2 aria-pressed:ring-[var(--accent-soft)]"
          style={gradientStripStyle(p.gradient)}
        />
      ))}
    </div>
  );
};

/**
 * The Gradient window: a small floating window, beside the canvas, for
 * choosing a gradient — a swatch, a style, which way round. The canvas stays
 * live behind it: dragging there lays the gradient out. What is asked for
 * less often comes up only when wanted: the stop editor behind "Edit
 * colours", the angle and scale only for a fill layer still fitted to its
 * box.
 *
 * Opened for a fill layer that was just made, it has OK and Cancel (Cancel
 * takes the layer away again); opened from the Gradient tool it only closes.
 */
const GradientWindow = ({
  binding,
  colors,
  fresh,
  onOk,
  onCancel,
}: {
  binding: GradientBinding;
  colors: { foreground: string; background: string };
  /** The fill layer was made just now: Cancel removes it. */
  fresh: boolean;
  onOk: () => void;
  onCancel: () => void;
}) => {
  const title = binding.layerName ? tr("gradient.gradientFill") : tr("common.gradient");

  return (
    <FloatingWindow
      title={title}
      subtitle={binding.layerName ?? undefined}
      closeLabel={tr("gradient.closeGradientWindow")}
      onOk={onOk}
      onCancel={onCancel}
      footer={
        fresh && (
          <>
            <Button variant="ghost" onClick={onCancel}>
              {tr("common.cancel")}
            </Button>
            <Button variant="primary" onClick={onOk}>
              {tr("gradient.ok")}
            </Button>
          </>
        )
      }
    >
      <div aria-hidden="true" className="h-7 rounded-[5px] border border-[var(--border)]" style={gradientStripStyle(binding.gradient)} />
      <GradientSwatches gradient={binding.gradient} colors={colors} onPick={(gradient) => binding.set({ gradient })} />
      <SegmentedControl label={tr("common.style")} value={binding.style} options={GRADIENT_STYLES} onChange={(style) => binding.set({ style })} />
      <Toggle label={tr("common.reverse")} checked={binding.reverse} onChange={(reverse) => binding.set({ reverse })} />

      {/* Only a fill layer that was never dragged out has an angle and a scale. */}
      {binding.fit && (
        <div className="grid grid-cols-2 gap-2">
          {binding.style !== "radial" && (
            <Slider label={tr("common.angle")} value={binding.fit.angle} min={-180} max={180} suffix="°" resetTo={90} onChange={(angle) => binding.set({ angle })} />
          )}
          <Slider label={tr("common.scale")} value={binding.fit.scale} min={10} max={150} suffix="%" resetTo={100} onChange={(scale) => binding.set({ scale })} />
        </div>
      )}

      <p className="text-[10.5px] leading-snug text-[var(--text-faint)]">
        {binding.onFit ? tr("gradient.followsTheLineYouDragged") : tr("gradient.dragOnTheCanvas")}
        {binding.onFit && (
          <button type="button" onClick={binding.onFit} className="ml-1 text-[var(--accent)] hover:underline">
            {tr("gradient.fitToLayer")}
          </button>
        )}
      </p>

      <Disclosure label={tr("gradient.editColours")}>
        <GradientEditor gradient={binding.gradient} onChange={(gradient) => binding.set({ gradient })} />
      </Disclosure>
    </FloatingWindow>
  );
};

export default GradientWindow;
