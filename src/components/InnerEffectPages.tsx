/**
 * The shadow and glow pages of the Layer Style dialog: Inner Shadow and Drop
 * Shadow share their rows, as do Inner Glow and Outer Glow.
 */
import { useId, useState } from "react";
import type { DropShadowStyle, GlobalLight, GlowFill, GlowTechnique, InnerGlowStyle, InnerShadowStyle, OuterGlowStyle } from "../types";
import { GradientEditor } from "./GradientEditor";
import { Amount, AngleDial, Check, Choice, ContourPicker, Fieldset, ModeAndColor, PxAmount, rowLabel, StyleDefaults } from "./styleControls";
import { tr } from "../i18n";

const TECHNIQUES: { label: string; value: GlowTechnique }[] = [
  { get label() { return tr("innerEffectPages.softer"); }, value: "softer" },
  { get label() { return tr("innerEffectPages.precise"); }, value: "precise" },
];

/* -------------------------------------------------------------------------
 * Shadows
 * ---------------------------------------------------------------------- */

interface ShadowProps<T extends InnerShadowStyle> {
  shadow: T;
  onChange: (shadow: T) => void;
  globalLight: GlobalLight;
  onGlobalLight: (light: GlobalLight) => void;
}

/** A shadow page's state: its note, and setters that clear it. */
const useShadow = <T extends InnerShadowStyle>({ shadow, onChange, globalLight, onGlobalLight }: ShadowProps<T>) => {
  const [note, setNote] = useState("");
  const set = (patch: Partial<T>) => {
    setNote("");
    onChange({ ...shadow, ...patch });
  };
  // With global light on, the angle shown (and edited) is the design's.
  const angle = shadow.useGlobalLight ? globalLight.angle : shadow.angle;
  const setAngle = (a: number) => {
    setNote("");
    if (shadow.useGlobalLight) onGlobalLight({ ...globalLight, angle: a });
    else onChange({ ...shadow, angle: a });
  };
  return { note, setNote, set, angle, setAngle };
};

/** The Structure rows of a shadow. `spread` names the row Photoshop calls Spread (drop) or Choke (inner). */
const ShadowStructure = ({
  shadow,
  set,
  angle,
  setAngle,
  globalLight,
  spread,
}: {
  shadow: InnerShadowStyle;
  set: (patch: Partial<InnerShadowStyle>) => void;
  angle: number;
  setAngle: (angle: number) => void;
  globalLight: GlobalLight;
  spread: "Spread" | "Choke";
}) => (
  <Fieldset legend={tr("common.structure")}>
    <ModeAndColor
      mode={shadow.blendMode}
      color={shadow.color}
      colorLabel={tr("innerEffectPages.shadowColour")}
      onMode={(blendMode) => set({ blendMode })}
      onColor={(color) => set({ color })}
    />
    <Amount label={tr("common.opacity")} value={shadow.opacity} min={0} max={100} suffix="%" onChange={(opacity) => set({ opacity })} />
    <div className="flex items-center gap-2">
      <div className="min-w-0 flex-1">
        <Amount label={tr("common.angle")} value={angle} min={-180} max={180} suffix="°" onChange={setAngle} />
      </div>
      <AngleDial angle={angle} onChange={setAngle} />
    </div>
    <div className="flex flex-col gap-1 pl-[6rem]">
      <Check
        label={tr("innerEffectPages.useGlobalLight")}
        checked={shadow.useGlobalLight}
        // Switching it off keeps the angle where it was, now as this layer's own.
        onChange={(useGlobalLight) => set(useGlobalLight ? { useGlobalLight } : { useGlobalLight, angle: globalLight.angle })}
      />
      {shadow.useGlobalLight && (
        <span className="text-[11px] leading-snug text-[var(--text-faint)]">
          {tr("innerEffectPages.thisAngleIsSharedByEvery")}
        </span>
      )}
    </div>
    <PxAmount label={tr("common.distance")} mm={shadow.distance} min={0} max={250} onChange={(distance) => set({ distance })} />
    <Amount label={spread} value={shadow.spread} min={0} max={100} suffix="%" onChange={(s) => set({ spread: s })} />
    <PxAmount label={tr("common.size")} mm={shadow.size} min={0} max={250} onChange={(size) => set({ size })} />
  </Fieldset>
);

export type InnerShadowPageProps = ShadowProps<InnerShadowStyle>;

export const InnerShadowPage = (props: InnerShadowPageProps) => {
  const { shadow, onChange, globalLight } = props;
  const { note, setNote, set, angle, setAngle } = useShadow(props);
  return (
    <div className="flex flex-col gap-3">
      <ShadowStructure shadow={shadow} set={set} angle={angle} setAngle={setAngle} globalLight={globalLight} spread="Choke" />

      <Fieldset legend={tr("common.quality")}>
        <ContourPicker
          label={tr("innerEffectPages.contour")}
          value={shadow.contour}
          onChange={(contour) => set({ contour })}
          antiAliased={shadow.antiAliased}
          onAntiAliased={(antiAliased) => set({ antiAliased })}
        />
        <Amount label={tr("common.noise")} value={shadow.noise} min={0} max={100} suffix="%" onChange={(noise) => set({ noise })} />
      </Fieldset>

      <StyleDefaults styleKey="innerShadow" name={tr("innerEffectPages.innerShadow")} value={shadow} onChange={onChange} note={note} onNote={setNote} />
    </div>
  );
};

export type DropShadowPageProps = ShadowProps<DropShadowStyle>;

export const DropShadowPage = (props: DropShadowPageProps) => {
  const { shadow, onChange, globalLight } = props;
  const { note, setNote, set, angle, setAngle } = useShadow(props);
  return (
    <div className="flex flex-col gap-3">
      <ShadowStructure shadow={shadow} set={set} angle={angle} setAngle={setAngle} globalLight={globalLight} spread="Spread" />

      <Fieldset legend={tr("common.quality")}>
        <ContourPicker
          label={tr("innerEffectPages.contour")}
          value={shadow.contour}
          onChange={(contour) => set({ contour })}
          antiAliased={shadow.antiAliased}
          onAntiAliased={(antiAliased) => set({ antiAliased })}
        />
        <Amount label={tr("common.noise")} value={shadow.noise} min={0} max={100} suffix="%" onChange={(noise) => set({ noise })} />
        <div className="flex flex-col gap-1 pl-[6rem]">
          <Check label={tr("innerEffectPages.layerKnocksOutDropShadow")} checked={shadow.layerKnocksOut} onChange={(layerKnocksOut) => set({ layerKnocksOut })} />
          <span className="text-[11px] leading-snug text-[var(--text-faint)]">
            {shadow.layerKnocksOut
              ? tr("innerEffectPages.theShadowStaysHiddenBehindThe")
              : tr("innerEffectPages.theShadowShowsThroughWhereverThe")}
          </span>
        </div>
      </Fieldset>

      <StyleDefaults styleKey="dropShadow" name={tr("innerEffectPages.dropShadow")} value={shadow} onChange={onChange} note={note} onNote={setNote} />
    </div>
  );
};

/* -------------------------------------------------------------------------
 * Glows
 * ---------------------------------------------------------------------- */

const GLOW_FILLS: { label: string; value: GlowFill }[] = [
  { get label() { return tr("common.color"); }, value: "color" },
  { get label() { return tr("common.gradient"); }, value: "gradient" },
];

/** The rows the two glows share. An inner glow also has a Source, and calls Spread "Choke". */
const GlowFields = ({
  glow,
  set,
  source,
  onSource,
}: {
  glow: OuterGlowStyle;
  set: (patch: Partial<OuterGlowStyle>) => void;
  /** Inner glow only. */
  source?: InnerGlowStyle["source"];
  onSource?: (source: InnerGlowStyle["source"]) => void;
}) => {
  const sourceId = useId();
  const fillId = useId();
  return (
    <>
      <Fieldset legend={tr("common.structure")}>
        <ModeAndColor
          mode={glow.blendMode}
          color={glow.color}
          colorLabel={tr("innerEffectPages.glowColour")}
          onMode={(blendMode) => set({ blendMode })}
          onColor={(color) => set({ color, fill: "color" })}
        />
        <Amount label={tr("common.opacity")} value={glow.opacity} min={0} max={100} suffix="%" onChange={(opacity) => set({ opacity })} />
        <Amount label={tr("common.noise")} value={glow.noise} min={0} max={100} suffix="%" onChange={(noise) => set({ noise })} />
        <div className="flex items-center gap-2">
          <span id={fillId} className={rowLabel}>
            {tr("common.fill")}
          </span>
          <div role="radiogroup" aria-labelledby={fillId} className="flex items-center gap-4">
            {GLOW_FILLS.map((f) => (
              <label key={f.value} className="flex cursor-pointer items-center gap-1.5 text-[11px] text-[var(--text)]">
                <input type="radio" name={fillId} checked={glow.fill === f.value} onChange={() => set({ fill: f.value })} />
                {f.label}
              </label>
            ))}
          </div>
        </div>
        {glow.fill === "gradient" && (
          <>
            <GradientEditor label={tr("innerEffectPages.glowGradient")} gradient={glow.gradient} onChange={(gradient) => set({ gradient })} />
            <p className="text-[11px] leading-snug text-[var(--text-faint)]">
              {tr("innerEffectPages.theLeftOfTheGradientIs", { source: source ?? "layer" })}
            </p>
          </>
        )}
      </Fieldset>

      <Fieldset legend={tr("innerEffectPages.elements")}>
        <Choice label={tr("innerEffectPages.technique")} value={glow.technique} options={TECHNIQUES} onChange={(technique) => set({ technique })} />
        <p className="-mt-1 pl-[6rem] text-[11px] leading-snug text-[var(--text-faint)]">
          {glow.technique === "precise"
            ? tr("innerEffectPages.measuresTheTrueDistanceFromEdge")
            : tr("innerEffectPages.blursTheEdgeForASmooth")}
        </p>
        {source !== undefined && (
          <div className="flex items-center gap-2">
            <span id={sourceId} className={rowLabel}>
              {tr("common.source")}
            </span>
            <div role="radiogroup" aria-labelledby={sourceId} className="flex items-center gap-4">
              {(["center", "edge"] as const).map((src) => (
                <label key={src} className="flex cursor-pointer items-center gap-1.5 text-[11px] text-[var(--text)]">
                  <input type="radio" name={sourceId} checked={source === src} onChange={() => onSource?.(src)} />
                  {src === "center" ? tr("common.center") : tr("innerEffectPages.edge")}
                </label>
              ))}
            </div>
          </div>
        )}
        <Amount label={source === undefined ? tr("innerEffectPages.spread") : tr("innerEffectPages.choke")} value={glow.spread} min={0} max={100} suffix="%" onChange={(spread) => set({ spread })} />
        <PxAmount label={tr("common.size")} mm={glow.size} min={0} max={250} onChange={(size) => set({ size })} />
      </Fieldset>

      <Fieldset legend={tr("common.quality")}>
        <ContourPicker
          label={tr("innerEffectPages.contour")}
          value={glow.contour}
          onChange={(contour) => set({ contour })}
          antiAliased={glow.antiAliased}
          onAntiAliased={(antiAliased) => set({ antiAliased })}
        />
        <Amount label={tr("common.range")} value={glow.range} min={1} max={100} suffix="%" onChange={(range) => set({ range })} />
        <Amount label={tr("innerEffectPages.jitter")} value={glow.jitter} min={0} max={100} suffix="%" onChange={(jitter) => set({ jitter })} />
        {glow.jitter > 0 && glow.fill !== "gradient" && (
          <p className="-mt-1 pl-[6rem] text-[11px] leading-snug text-[var(--text-faint)]">{tr("innerEffectPages.jitterScattersAGradientsColoursSo")}</p>
        )}
      </Fieldset>
    </>
  );
};

export interface InnerGlowPageProps {
  glow: InnerGlowStyle;
  onChange: (glow: InnerGlowStyle) => void;
}

export const InnerGlowPage = ({ glow, onChange }: InnerGlowPageProps) => {
  const [note, setNote] = useState("");
  const set = (patch: Partial<InnerGlowStyle>) => {
    setNote("");
    onChange({ ...glow, ...patch });
  };
  return (
    <div className="flex flex-col gap-3">
      <GlowFields glow={glow} set={set} source={glow.source} onSource={(source) => set({ source })} />
      <StyleDefaults styleKey="innerGlow" name={tr("innerEffectPages.innerGlow")} value={glow} onChange={onChange} note={note} onNote={setNote} />
    </div>
  );
};

export interface OuterGlowPageProps {
  glow: OuterGlowStyle;
  onChange: (glow: OuterGlowStyle) => void;
}

export const OuterGlowPage = ({ glow, onChange }: OuterGlowPageProps) => {
  const [note, setNote] = useState("");
  const set = (patch: Partial<OuterGlowStyle>) => {
    setNote("");
    onChange({ ...glow, ...patch });
  };
  return (
    <div className="flex flex-col gap-3">
      <GlowFields glow={glow} set={set} />
      <StyleDefaults styleKey="outerGlow" name={tr("innerEffectPages.outerGlow")} value={glow} onChange={onChange} note={note} onNote={setNote} />
    </div>
  );
};
