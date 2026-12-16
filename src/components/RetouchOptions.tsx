/**
 * Options bar sections of the Clone Stamp, Spot Healing Brush, Dodge, Burn
 * and Sponge: the tool's own settings. The brush tip (size, hardness, opacity, flow…) sits
 * around them in the bar and is shared with the Brush tool; the Clone
 * Stamp's Mode is in the bar itself, before Opacity, as in Photoshop.
 */
import { useState } from "react";
import type { CloneSettings, HealSettings } from "../lib/retouch/settings";
import {
  DEFAULT_CLONE,
  DIFFUSION_MAX,
  DIFFUSION_MIN,
  HEAL_MODES,
  HEAL_TYPES,
  RETOUCH_SAMPLES,
  SCALE_MAX,
  SCALE_MIN,
} from "../lib/retouch/settings";
import type { DodgeBurnSettings, SpongeSettings } from "../lib/retouch/tone";
import { SPONGE_MODES, TONE_RANGES } from "../lib/retouch/tone";
import { BarDivider, Button, InlineNumber, InlineSelect, Toggle, ToolButton } from "./controls";
import { Icon } from "./icons";
import { tr } from "../i18n";

export const CloneOptions = ({ clone, onChange }: { clone: CloneSettings; onChange: (patch: Partial<CloneSettings>) => void }) => {
  const [open, setOpen] = useState(false);
  const transformed = clone.scaleX !== 100 || clone.scaleY !== 100 || clone.angle !== 0 || clone.flipX || clone.flipY;
  const setScale = (axis: "scaleX" | "scaleY", v: number) =>
    onChange(clone.linkScale ? { scaleX: v, scaleY: v } : { [axis]: v });
  return (
    <>
      <Toggle label={tr("retouchOptions.aligned")} checked={clone.aligned} onChange={(aligned) => onChange({ aligned })} />
      <InlineSelect label={tr("retouchOptions.sample")} width="8rem" value={clone.sample} options={RETOUCH_SAMPLES} onChange={(sample) => onChange({ sample })} />
      {clone.sample !== "current" && (
        <ToolButton
          size="sm"
          title={tr("retouchOptions.ignoreAdjustmentLayersWhenCloning")}
          pressed={clone.ignoreAdjustments}
          onClick={() => onChange({ ignoreAdjustments: !clone.ignoreAdjustments })}
        >
          <Icon name="adjust" size={13} />
        </ToolButton>
      )}
      <BarDivider />
      <span className="relative">
        <Button onClick={() => setOpen((o) => !o)} title={tr("retouchOptions.cloneSourceOffsetScaleRotationFlips")}>
          {tr("retouchOptions.cloneSource", { transformed })}
        </Button>
        {open && (
          <>
            <div className="fixed inset-0 z-40" aria-hidden="true" onClick={() => setOpen(false)} />
            <div
              role="dialog"
              aria-label={tr("retouchOptions.cloneSource2")}
              className="absolute left-0 top-full z-50 mt-1 flex w-64 flex-col gap-2 rounded-md border border-[var(--border)] bg-[var(--surface)] p-3 shadow-lg"
            >
              <span className="text-[11px] font-semibold text-[var(--text)]">{tr("common.transform")}</span>
              <div className="flex items-center gap-1">
                <InlineNumber label="W" suffix="%" value={clone.scaleX} min={SCALE_MIN} max={SCALE_MAX} width="3.5rem" onChange={(v) => setScale("scaleX", v)} />
                <ToolButton
                  size="sm"
                  title={clone.linkScale ? tr("retouchOptions.widthAndHeightAreLinkedClick") : tr("retouchOptions.linkWidthAndHeight")}
                  pressed={clone.linkScale}
                  onClick={() => onChange({ linkScale: !clone.linkScale, ...(!clone.linkScale ? { scaleY: clone.scaleX } : {}) })}
                >
                  <Icon name="link" size={12} />
                </ToolButton>
                <InlineNumber label="H" suffix="%" value={clone.scaleY} min={SCALE_MIN} max={SCALE_MAX} width="3.5rem" onChange={(v) => setScale("scaleY", v)} />
              </div>
              <div className="flex items-center gap-1">
                <InlineNumber label={tr("common.angle")} suffix="°" value={clone.angle} min={-180} max={180} width="3.5rem" onChange={(angle) => onChange({ angle })} />
                <ToolButton size="sm" title={tr("common.flipHorizontal")} pressed={clone.flipX} onClick={() => onChange({ flipX: !clone.flipX })}>
                  <Icon name="flipH" size={12} />
                </ToolButton>
                <ToolButton size="sm" title={tr("common.flipVertical")} pressed={clone.flipY} onClick={() => onChange({ flipY: !clone.flipY })}>
                  <Icon name="flipV" size={12} />
                </ToolButton>
                <Button
                  variant="ghost"
                  title={tr("retouchOptions.resetTheCloneTransform")}
                  disabled={!transformed}
                  onClick={() => onChange({ scaleX: 100, scaleY: 100, angle: 0, flipX: false, flipY: false })}
                >
                  <Icon name="undo" size={12} />
                </Button>
              </div>
              <span className="mt-1 text-[11px] font-semibold text-[var(--text)]">{tr("common.overlay")}</span>
              <Toggle label={tr("common.showOverlay")} checked={clone.showOverlay} onChange={(showOverlay) => onChange({ showOverlay })} />
              <InlineNumber
                label={tr("common.opacity")}
                suffix="%"
                value={clone.overlayOpacity}
                min={1}
                max={100}
                integer
                onChange={(overlayOpacity) => onChange({ overlayOpacity })}
              />
              <Toggle label={tr("retouchOptions.clippedToTheBrush")} checked={clone.overlayClipped} onChange={(overlayClipped) => onChange({ overlayClipped })} />
              <Toggle label={tr("retouchOptions.autoHideWhilePainting")} checked={clone.overlayAutoHide} onChange={(overlayAutoHide) => onChange({ overlayAutoHide })} />
              <Toggle label={tr("common.invert")} checked={clone.overlayInvert} onChange={(overlayInvert) => onChange({ overlayInvert })} />
              <Button variant="ghost" onClick={() => onChange({ ...DEFAULT_CLONE, mode: clone.mode, aligned: clone.aligned, sample: clone.sample, ignoreAdjustments: clone.ignoreAdjustments })}>
                {tr("retouchOptions.resetCloneSourceOptions")}
              </Button>
            </div>
          </>
        )}
      </span>
    </>
  );
};

export const HealOptions = ({ heal, onChange }: { heal: HealSettings; onChange: (patch: Partial<HealSettings>) => void }) => (
  <>
    <InlineSelect label={tr("common.mode")} width="7rem" value={heal.mode} options={HEAL_MODES} onChange={(mode) => onChange({ mode })} />
    <BarDivider />
    <span className="flex items-center gap-0.5" role="radiogroup" aria-label={tr("common.type")}>
      <span className="mr-1 text-[11px] text-[var(--text-faint)]">{tr("common.type")}</span>
      {HEAL_TYPES.map((t) => (
        <button
          key={t.value}
          type="button"
          role="radio"
          aria-checked={heal.type === t.value}
          title={t.hint}
          onClick={() => onChange({ type: t.value })}
          className={`rounded px-1.5 py-0.5 text-[11px] transition-colors ${
            heal.type === t.value
              ? "bg-[var(--accent)] text-[var(--accent-text)]"
              : "text-[var(--text-dim)] hover:bg-[var(--surface-3)] hover:text-[var(--text)]"
          }`}
        >
          {t.label}
        </button>
      ))}
    </span>
    <BarDivider />
    <Toggle label={tr("common.sampleAllLayers")} checked={heal.sampleAll} onChange={(sampleAll) => onChange({ sampleAll })} />
    <InlineNumber
      label={tr("retouchOptions.diffusion")}
      value={heal.diffusion}
      min={DIFFUSION_MIN}
      max={DIFFUSION_MAX}
      integer
      width="2.5rem"
      onChange={(diffusion) => onChange({ diffusion })}
    />
  </>
);

/**
 * Dodge and Burn: the tonal Range they work in, Exposure (how far one stroke
 * goes) and Protect Tones. Exposure stands where the brush's Opacity would.
 */
export const DodgeBurnOptions = ({ settings, onChange }: { settings: DodgeBurnSettings; onChange: (patch: Partial<DodgeBurnSettings>) => void }) => (
  <>
    <InlineSelect label={tr("common.range")} width="7rem" value={settings.range} options={TONE_RANGES} onChange={(range) => onChange({ range })} />
    <InlineNumber
      label={tr("common.exposure")}
      suffix="%"
      value={settings.exposure}
      min={1}
      max={100}
      integer
      onChange={(exposure) => onChange({ exposure })}
    />
  </>
);

export const ProtectTonesToggle = ({ settings, onChange }: { settings: DodgeBurnSettings; onChange: (patch: Partial<DodgeBurnSettings>) => void }) => (
  <span title={tr("tone.protectTonesHint")}>
    <Toggle label={tr("tone.protectTones")} checked={settings.protectTones} onChange={(protectTones) => onChange({ protectTones })} />
  </span>
);

/** Sponge: Saturate or Desaturate, Strength (how far one stroke goes). */
export const SpongeOptions = ({ settings, onChange }: { settings: SpongeSettings; onChange: (patch: Partial<SpongeSettings>) => void }) => (
  <>
    <InlineSelect label={tr("common.mode")} width="7rem" value={settings.mode} options={SPONGE_MODES} onChange={(mode) => onChange({ mode })} />
    <InlineNumber
      label={tr("common.strength")}
      suffix="%"
      value={settings.strength}
      min={1}
      max={100}
      integer
      onChange={(strength) => onChange({ strength })}
    />
  </>
);

export const VibranceToggle = ({ settings, onChange }: { settings: SpongeSettings; onChange: (patch: Partial<SpongeSettings>) => void }) => (
  <span title={tr("tone.vibranceHint")}>
    <Toggle label={tr("common.vibrance")} checked={settings.vibrance} onChange={(vibrance) => onChange({ vibrance })} />
  </span>
);
