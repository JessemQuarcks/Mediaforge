import { useState } from "react";
import type { BlendMode, LayerStyle } from "../types";
import type { StyleKey } from "../lib/layerStyle";
import { BLEND_MODE_GROUPS, STYLE_DEFS, styleEnabled, tidyStyle } from "../lib/layerStyle";
import { strokeSummary } from "../lib/strokes";
import { PX_PER_MM } from "../lib/units";
import { Button, Select, Slider } from "./controls";
import { Icon } from "./icons";
import type { LayerStylePage } from "./LayerStyleDialog";
import { preferredStyle } from "../lib/styleDefaults";
import { perLocale, tr } from "../i18n";

const LAYER_MODES = perLocale(() => BLEND_MODE_GROUPS.flat().map((m) => ({ label: m.label, value: m.mode })));

export interface BlendingEditorProps {
  style: LayerStyle | undefined;
  opacity: number;
  onOpacityChange: (opacity: number) => void;
  onChange: (style: LayerStyle | undefined) => void;
  /** Adjustment layers have no pixels of their own to style. */
  stylesAllowed: boolean;
  /** Open the Layer Style dialog (channels, knockout, Blend If). */
  onBlendingOptions?: (page?: LayerStylePage) => void;
}

/**
 * Blending options and layer styles: blend mode, opacity, fill opacity,
 * Blend If, and the ten Photoshop layer styles, each switchable and with
 * its full settings.
 */
const BlendingEditor = ({ style, opacity, onOpacityChange, onChange, stylesAllowed, onBlendingOptions }: BlendingEditorProps) => {
  const s: LayerStyle = style ?? {};
  const [open, setOpen] = useState<StyleKey | null>(null);
  const commit = (next: LayerStyle) => onChange(tidyStyle(next));
  /** Switch a style on or off; for Stroke, all of the layer's strokes at once. */
  const toggle = (key: StyleKey, enabled: boolean) => {
    if (key !== "stroke") {
      commit({ ...s, [key]: { ...(s[key] ?? preferredStyle(key)), enabled } });
      return;
    }
    const strokes = s.strokes ?? [];
    commit({ ...s, strokes: enabled && !strokes.length ? [preferredStyle("stroke")] : strokes.map((st) => ({ ...st, enabled })) });
  };

  const editor = (key: StyleKey) => {
    switch (key) {
      case "innerShadow":
        // Inner Shadow is edited in the Layer Style dialog, with its preview.
        return (
          <Button onClick={() => onBlendingOptions?.("innerShadow")} disabled={!onBlendingOptions}>
            {tr("blendingEditor.innerShadowSettings")}
          </Button>
        );
      case "innerGlow":
        return (
          <Button onClick={() => onBlendingOptions?.("innerGlow")} disabled={!onBlendingOptions}>
            {tr("blendingEditor.innerGlowSettings")}
          </Button>
        );
      case "bevel":
        // Bevel & Emboss is edited in the Layer Style dialog, with its preview.
        return (
          <Button onClick={() => onBlendingOptions?.("bevel")} disabled={!onBlendingOptions}>
            {tr("blendingEditor.bevelEmbossSettings")}
          </Button>
        );
      case "satin":
      case "outerGlow":
      case "dropShadow":
      case "colorOverlay":
      case "gradientOverlay":
      case "patternOverlay": {
        // These are edited in the Layer Style dialog, with its preview.
        const label = STYLE_DEFS.find((d) => d.key === key)?.label;
        return (
          <Button onClick={() => onBlendingOptions?.(key)} disabled={!onBlendingOptions}>
            {tr("blendingEditor.labelSettings", { label: label ?? "" })}
          </Button>
        );
      }
      case "stroke": {
        // Strokes — several, reorderable, colour or gradient — are edited in the Layer Style dialog.
        const strokes = s.strokes ?? [];
        return (
          <>
            {strokes.length > 0 && (
              <ul className="flex flex-col gap-1 text-[11px]" aria-label={tr("common.strokes")}>
                {strokes.map((st, i) => (
                  <li key={i} className={st.enabled ? "text-[var(--text)]" : "text-[var(--text-faint)] line-through"}>
                    {tr("blendingEditor.strokeISt", { i: i + 1, st: strokeSummary(st, PX_PER_MM) })}
                  </li>
                ))}
              </ul>
            )}
            <Button onClick={() => onBlendingOptions?.("stroke")} disabled={!onBlendingOptions}>
              {tr("blendingEditor.strokeSettings")}
            </Button>
          </>
        );
      }
    }
  };

  return (
    <div className="flex flex-col gap-3">
      <h4 className="text-[10px] font-semibold uppercase tracking-[0.07em] text-[var(--text-faint)]">{tr("blendingEditor.generalBlending")}</h4>
      <Select
        label={tr("common.blendMode")}
        value={s.blendMode ?? "normal"}
        options={LAYER_MODES}
        onChange={(m) => commit({ ...s, blendMode: m as BlendMode })}
      />
      <Slider label={tr("common.opacity")} value={opacity} min={0} max={100} suffix="%" resetTo={100} onChange={onOpacityChange} />
      {stylesAllowed && (
        <>
          <Slider
            label={tr("blendingEditor.fillOpacity")}
            value={s.fillOpacity ?? 100}
            min={0}
            max={100}
            suffix="%"
            resetTo={100}
            onChange={(fillOpacity) => commit({ ...s, fillOpacity })}
          />
          <p className="-mt-2 text-[11px] leading-snug text-[var(--text-faint)]">
            {tr("blendingEditor.fillOpacityFadesTheLayersOwn")}
          </p>

          {onBlendingOptions && (
            <div className="flex flex-col gap-1.5">
              <Button onClick={() => onBlendingOptions()} title={tr("blendingEditor.channelsKnockoutAndBlendIfIn")}>
                {tr("blendingEditor.blendingOptions")}
              </Button>
              {(s.channels || s.knockout || s.blendIf) && (
                <p className="text-[11px] leading-snug text-[var(--text-faint)]">
                  {tr("blendingEditor.advancedBlendingIsOn")}
                  {[s.channels && tr("blendingEditor.channels"), s.knockout && tr("blendingEditor.knockout"), s.blendIf && tr("blendingEditor.blendIf")].filter(Boolean).join(", ")}.
                </p>
              )}
            </div>
          )}

          <h4 className="mt-1 text-[10px] font-semibold uppercase tracking-[0.07em] text-[var(--text-faint)]">{tr("blendingEditor.layerStyles")}</h4>
          <ul className="flex flex-col gap-1" aria-label={tr("blendingEditor.layerStyles")}>
            {STYLE_DEFS.map(({ key, label }) => {
              const on = styleEnabled(s, key);
              const expanded = open === key;
              return (
                <li key={key} className="rounded-[var(--radius)] border border-[var(--border)]">
                  <div className="flex items-center gap-2 px-2 py-1.5">
                    <input
                      type="checkbox"
                      aria-label={tr("blendingEditor.labelOn", { label })}
                      checked={on}
                      onChange={(e) => {
                        const enabled = e.target.checked;
                        toggle(key, enabled);
                        if (enabled) setOpen(key);
                      }}
                    />
                    <button
                      type="button"
                      aria-expanded={expanded}
                      onClick={() => setOpen(expanded ? null : key)}
                      className={`flex flex-1 items-center justify-between text-left text-[11px] font-medium ${
                        on ? "text-[var(--text)]" : "text-[var(--text-dim)]"
                      }`}
                    >
                      {label}
                      <span aria-hidden="true" className={`transition-transform ${expanded ? "rotate-90" : ""}`}>
                        <Icon name="chevron" size={11} />
                      </span>
                    </button>
                  </div>
                  {expanded && <div className="flex flex-col gap-3 border-t border-[var(--border)] p-2.5">{editor(key)}</div>}
                </li>
              );
            })}
          </ul>
          <button
            type="button"
            className="self-start text-[11px] font-medium text-[var(--text-faint)] hover:text-[var(--danger)]"
            onClick={() => {
              // The styles go; the blending options stay.
              const kept: LayerStyle = { ...s };
              for (const { key } of STYLE_DEFS) if (key !== "stroke") delete kept[key];
              delete kept.strokes;
              onChange(tidyStyle(kept));
            }}
          >
            {tr("blendingEditor.clearLayerStyles")}
          </button>
        </>
      )}
    </div>
  );
};

export default BlendingEditor;
