import { useState } from "react";
import type { BrushControl, BrushSettings } from "../lib/brush";
import { presetsOf, useLibrary } from "../lib/presets/library";
import SavePreset from "./SavePreset";
import { BLEND_MODES, BRUSH_MAX, BRUSH_MIN, BRUSH_PRESETS, BRUSH_TIPS, DEFAULT_BRUSH } from "../lib/brush";
import { Button, ColorInput, SegmentedControl, Select, Slider, Toggle } from "./controls";
import { tr } from "../i18n";

type Section = "tip" | "shape" | "scatter" | "transfer" | "color" | "other";

const SECTIONS: { id: Section; label: string }[] = [
  { id: "tip", get label() { return tr("brushPanel.tip"); } },
  { id: "shape", get label() { return tr("brushPanel.shapeDynamics"); } },
  { id: "scatter", get label() { return tr("brushPanel.scattering"); } },
  { id: "transfer", get label() { return tr("brushPanel.transfer"); } },
  { id: "color", get label() { return tr("common.colour"); } },
  { id: "other", get label() { return tr("brushPanel.other"); } },
];

const CONTROLS: { label: string; value: BrushControl }[] = [
  { get label() { return tr("common.off"); }, value: "off" },
  { get label() { return tr("brushPanel.penPressure"); }, value: "pressure" },
  { get label() { return tr("brushPanel.fade"); }, value: "fade" },
];

/**
 * Every brush setting, split into categories so only one group of settings
 * is on screen at a time. The options bar holds the everyday ones.
 */
const BrushPanel = ({
  brush,
  onChange,
  onManagePresets,
}: {
  brush: BrushSettings;
  onChange: (patch: Partial<BrushSettings>) => void;
  /** Open the preset library. */
  onManagePresets?: () => void;
}) => {
  const [section, setSection] = useState<Section>("tip");
  const saved = presetsOf(useLibrary(), "brush");
  const pct = (label: string, key: keyof BrushSettings, min = 0, max = 100, suffix = "%", step = 1) => (
    <Slider
      label={label}
      value={brush[key] as number}
      min={min}
      max={max}
      step={step}
      suffix={suffix}
      resetTo={DEFAULT_BRUSH[key] as number}
      onChange={(v) => onChange({ [key]: v } as Partial<BrushSettings>)}
    />
  );

  const body = () => {
    switch (section) {
      case "tip":
        return (
          <>
            <div className="flex flex-col gap-1.5">
              <span className="text-[11px] font-medium text-[var(--text-dim)]">{tr("common.presets")}</span>
              <div className="flex flex-wrap gap-1">
                {BRUSH_PRESETS.map((p) => (
                  <Button key={p.key} onClick={() => onChange(p.settings)}>
                    {p.label}
                  </Button>
                ))}
              </div>
              {saved.length > 0 && (
                <div role="group" aria-label={tr("brushPanel.yourBrushPresets")} className="flex flex-wrap gap-1">
                  {saved.map((p) => (
                    // Like the built-in ones, a saved brush keeps the colours in use.
                    <Button key={p.id} onClick={() => onChange(p.data)} title={p.group ? `${p.name} — ${p.group}` : p.name}>
                      {p.name}
                    </Button>
                  ))}
                </div>
              )}
              <div className="flex flex-wrap items-start gap-1">
                <SavePreset kind="brush" data={brush} label={tr("brushPanel.saveBrushAsPreset")} />
                {onManagePresets && (
                  <Button variant="ghost" onClick={onManagePresets} title={tr("brushPanel.renameGroupExportAndImportPresets")}>
                    {tr("brushPanel.presetLibrary")}
                  </Button>
                )}
              </div>
            </div>
            <Select label={tr("brushPanel.tipShape")} value={brush.tip} options={BRUSH_TIPS} onChange={(tip) => onChange({ tip })} />
            {pct(tr("common.size"), "size", BRUSH_MIN, 500, "px")}
            {pct(tr("common.hardness"), "hardness")}
            {pct(tr("brushPanel.spacing"), "spacing", 1, 200)}
            {pct(tr("common.angle"), "angle", -180, 180, "°")}
            {pct(tr("common.roundness"), "roundness", 1, 100)}
            <div className="flex gap-5">
              <Toggle label={tr("brushPanel.flipX")} checked={brush.flipX} onChange={(flipX) => onChange({ flipX })} />
              <Toggle label={tr("brushPanel.flipY")} checked={brush.flipY} onChange={(flipY) => onChange({ flipY })} />
            </div>
            <p className="text-[11px] leading-snug text-[var(--text-faint)]">
              {tr("brushPanel.sizeIsInPixelLayerPixels", { brushMax: BRUSH_MAX })}
            </p>
          </>
        );
      case "shape":
        return (
          <>
            {pct(tr("brushPanel.sizeJitter"), "sizeJitter")}
            <Select label={tr("brushPanel.sizeControl")} value={brush.sizeControl} options={CONTROLS} onChange={(sizeControl) => onChange({ sizeControl })} />
            {pct(tr("brushPanel.minimumDiameter"), "minDiameter")}
            {brush.sizeControl === "fade" || brush.opacityControl === "fade" || brush.flowControl === "fade"
              ? pct(tr("brushPanel.fadeSteps"), "fadeSteps", 1, 500, "")
              : null}
            {pct(tr("brushPanel.angleJitter"), "angleJitter")}
            <Toggle
              label={tr("brushPanel.angleFollowsStrokeDirection")}
              checked={brush.angleFollowsDirection}
              onChange={(angleFollowsDirection) => onChange({ angleFollowsDirection })}
            />
            {pct(tr("brushPanel.roundnessJitter"), "roundnessJitter")}
            {pct(tr("brushPanel.minimumRoundness"), "minRoundness", 1, 100)}
          </>
        );
      case "scatter":
        return (
          <>
            {pct(tr("brushPanel.scatter"), "scatter", 0, 1000)}
            <Toggle label={tr("brushPanel.bothAxes")} checked={brush.scatterBothAxes} onChange={(scatterBothAxes) => onChange({ scatterBothAxes })} />
            {pct(tr("common.count"), "count", 1, 16, "")}
            {pct(tr("brushPanel.countJitter"), "countJitter")}
          </>
        );
      case "transfer":
        return (
          <>
            {pct(tr("common.opacity"), "opacity", 1, 100)}
            {pct(tr("brushPanel.opacityJitter"), "opacityJitter")}
            <Select
              label={tr("brushPanel.opacityControl")}
              value={brush.opacityControl}
              options={CONTROLS}
              onChange={(opacityControl) => onChange({ opacityControl })}
            />
            {pct(tr("common.flow"), "flow", 1, 100)}
            {pct(tr("brushPanel.flowJitter"), "flowJitter")}
            <Select label={tr("brushPanel.flowControl")} value={brush.flowControl} options={CONTROLS} onChange={(flowControl) => onChange({ flowControl })} />
            <Select label={tr("common.blendMode")} value={brush.blendMode} options={BLEND_MODES} onChange={(blendMode) => onChange({ blendMode })} />
          </>
        );
      case "color":
        return (
          <>
            <ColorInput label={tr("common.foreground")} value={brush.color} onChange={(color) => onChange({ color })} />
            <ColorInput label={tr("common.background")} value={brush.secondaryColor} onChange={(secondaryColor) => onChange({ secondaryColor })} />
            <SegmentedControl
              label={tr("brushPanel.applyColourDynamics")}
              value={brush.colorPerTip ? "tip" : "stroke"}
              options={[
                { label: tr("brushPanel.perTip"), value: "tip" as const },
                { label: tr("brushPanel.perStroke"), value: "stroke" as const },
              ]}
              onChange={(v) => onChange({ colorPerTip: v === "tip" })}
            />
            {pct(tr("brushPanel.foregroundBackgroundJitter"), "fgBgJitter")}
            {pct(tr("brushPanel.hueJitter"), "hueJitter")}
            {pct(tr("brushPanel.saturationJitter"), "saturationJitter")}
            {pct(tr("brushPanel.brightnessJitter"), "brightnessJitter")}
          </>
        );
      case "other":
        return (
          <>
            {pct(tr("brushPanel.smoothing"), "smoothing")}
            <Toggle label={tr("brushPanel.noiseGrainyEdges")} checked={brush.noise} onChange={(noise) => onChange({ noise })} />
            <Toggle label={tr("brushPanel.buildUpAirbrush")} checked={brush.airbrush} onChange={(airbrush) => onChange({ airbrush })} />
            <Toggle
              label={tr("brushPanel.protectTransparency")}
              checked={brush.protectTransparency}
              onChange={(protectTransparency) => onChange({ protectTransparency })}
            />
            <Button variant="ghost" onClick={() => onChange({ ...DEFAULT_BRUSH, color: brush.color, secondaryColor: brush.secondaryColor })}>
              {tr("brushPanel.resetBrushSettings")}
            </Button>
          </>
        );
    }
  };

  return (
    <div className="flex flex-col">
      <div role="tablist" aria-label={tr("brushPanel.brushSettingCategories")} className="flex flex-wrap gap-0.5 border-b border-[var(--border)] px-2 py-1.5">
        {SECTIONS.map((sec) => (
          <button
            key={sec.id}
            type="button"
            role="tab"
            aria-selected={section === sec.id}
            onClick={() => setSection(sec.id)}
            className={`shrink-0 rounded-[5px] px-1.5 py-1 text-[11px] font-medium transition-colors ${
              section === sec.id
                ? "bg-[var(--accent-soft)] text-[var(--accent)]"
                : "text-[var(--text-dim)] hover:bg-[var(--surface-3)] hover:text-[var(--text)]"
            }`}
          >
            {sec.label}
          </button>
        ))}
      </div>
      <div role="tabpanel" className="flex flex-col gap-3 p-3.5">
        {body()}
      </div>
    </div>
  );
};

export default BrushPanel;
