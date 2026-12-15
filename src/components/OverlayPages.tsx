/** The Color Overlay, Gradient Overlay and Pattern Overlay pages of the Layer Style dialog. */
import { useId, useState } from "react";
import type { ColorOverlayStyle, GradientOverlayStyle, GradientStyle, PatternOverlayStyle, PatternSpec } from "../types";
import { PATTERNS, patternSvg } from "../lib/gradients";
import { GradientEditor } from "./GradientEditor";
import { Button } from "./controls";
import { Amount, AngleDial, Check, Choice, Fieldset, ModeAndColor, ModeChoice, PxAmount, rowLabel, StyleDefaults, Swatch } from "./styleControls";
import { tr } from "../i18n";

/** Clears the page's note whenever a setting changes. */
const usePatch = <T extends object>(value: T, onChange: (value: T) => void) => {
  const [note, setNote] = useState("");
  const set = (patch: Partial<T>) => {
    setNote("");
    onChange({ ...value, ...patch });
  };
  return { note, setNote, set };
};

/** Angle as a number and on a dial, side by side. */
const AngleRow = ({ label = tr("common.angle"), angle, onChange }: { label?: string; angle: number; onChange: (angle: number) => void }) => (
  <div className="flex items-center gap-2">
    <div className="min-w-0 flex-1">
      <Amount label={label} value={angle} min={-180} max={180} suffix="°" onChange={onChange} />
    </div>
    <AngleDial angle={angle} onChange={onChange} label={tr("overlayPages.labelDial", { label })} />
  </div>
);

/* -------------------------------------------------------------------------
 * Color Overlay
 * ---------------------------------------------------------------------- */

export const ColorOverlayPage = ({ overlay, onChange }: { overlay: ColorOverlayStyle; onChange: (o: ColorOverlayStyle) => void }) => {
  const { note, setNote, set } = usePatch(overlay, onChange);
  return (
    <div className="flex flex-col gap-3">
      <Fieldset legend={tr("common.color")}>
        <ModeAndColor
          mode={overlay.blendMode}
          color={overlay.color}
          colorLabel={tr("overlayPages.overlayColour")}
          onMode={(blendMode) => set({ blendMode })}
          onColor={(color) => set({ color })}
        />
        <Amount label={tr("common.opacity")} value={overlay.opacity} min={0} max={100} suffix="%" onChange={(opacity) => set({ opacity })} />
      </Fieldset>
      <StyleDefaults styleKey="colorOverlay" name={tr("overlayPages.colorOverlay")} value={overlay} onChange={onChange} note={note} onNote={setNote} />
    </div>
  );
};

/* -------------------------------------------------------------------------
 * Gradient Overlay
 * ---------------------------------------------------------------------- */

const GRADIENT_STYLES: { label: string; value: GradientStyle }[] = [
  { get label() { return tr("common.linear"); }, value: "linear" },
  { get label() { return tr("common.radial"); }, value: "radial" },
  { get label() { return tr("common.angle"); }, value: "angle" },
  { get label() { return tr("common.reflected"); }, value: "reflected" },
  { get label() { return tr("common.diamond"); }, value: "diamond" },
];

export const GradientOverlayPage = ({ overlay, onChange }: { overlay: GradientOverlayStyle; onChange: (o: GradientOverlayStyle) => void }) => {
  const { note, setNote, set } = usePatch(overlay, onChange);
  return (
    <div className="flex flex-col gap-3">
      <Fieldset legend={tr("common.gradient")}>
        <div className="flex items-center gap-3">
          <div className="min-w-0 flex-1">
            <ModeChoice value={overlay.blendMode} onChange={(blendMode) => set({ blendMode })} />
          </div>
          <Check label={tr("overlayPages.dither")} title={tr("overlayPages.addsATraceOfNoiseTo")} checked={overlay.dither} onChange={(dither) => set({ dither })} />
        </div>
        <Amount label={tr("common.opacity")} value={overlay.opacity} min={0} max={100} suffix="%" onChange={(opacity) => set({ opacity })} />
        <GradientEditor gradient={overlay.gradient} onChange={(gradient) => set({ gradient })} />
        <div className="pl-[6rem]">
          <Check label={tr("common.reverse")} checked={overlay.reverse} onChange={(reverse) => set({ reverse })} />
        </div>
        <div className="flex items-center gap-3">
          <div className="min-w-0 flex-1">
            <Choice label={tr("common.style")} value={overlay.style} options={GRADIENT_STYLES} onChange={(style) => set({ style })} />
          </div>
          <Check
            label={tr("overlayPages.alignWithLayer")}
            title={tr("overlayPages.fitTheGradientToThisLayers")}
            checked={overlay.alignWithLayer}
            onChange={(alignWithLayer) => set({ alignWithLayer })}
          />
        </div>
        {overlay.style !== "radial" && <AngleRow angle={overlay.angle} onChange={(angle) => set({ angle })} />}
        {overlay.style !== "angle" && (
          <Amount label={tr("common.scale")} value={overlay.scale} min={10} max={150} suffix="%" onChange={(scale) => set({ scale })} />
        )}
        <Amount label={tr("overlayPages.horizontalOffset")} shown={tr("common.offsetX")} value={overlay.offsetX} min={-150} max={150} suffix="%" onChange={(offsetX) => set({ offsetX })} />
        <Amount label={tr("overlayPages.verticalOffset")} shown={tr("common.offsetY")} value={overlay.offsetY} min={-150} max={150} suffix="%" onChange={(offsetY) => set({ offsetY })} />
        <div className="flex items-center gap-2 pl-[6rem]">
          <Button
            title={tr("overlayPages.centreTheGradientAgain")}
            disabled={!overlay.offsetX && !overlay.offsetY}
            onClick={() => set({ offsetX: 0, offsetY: 0 })}
          >
            {tr("overlayPages.resetAlignment")}
          </Button>
        </div>
        <p className="text-[11px] leading-snug text-[var(--text-faint)]">
          {overlay.alignWithLayer
            ? tr("overlayPages.theGradientIsFittedToThis")
            : tr("overlayPages.theGradientSpansTheWholeLabel")}
        </p>
      </Fieldset>
      <StyleDefaults styleKey="gradientOverlay" name={tr("overlayPages.gradientOverlay")} value={overlay} onChange={onChange} note={note} onNote={setNote} />
    </div>
  );
};

/* -------------------------------------------------------------------------
 * Pattern Overlay
 * ---------------------------------------------------------------------- */

/** The patterns as a grid of tiles in the overlay's colours, as Photoshop's picker shows them. */
const PatternPicker = ({ pattern, onChange }: { pattern: PatternSpec; onChange: (kind: PatternSpec["kind"]) => void }) => {
  const id = useId();
  return (
    <div className="flex items-start gap-2">
      <span id={id} className={`${rowLabel} pt-1.5`}>
        {tr("common.pattern")}
      </span>
      <div role="radiogroup" aria-labelledby={id} className="grid min-w-0 flex-1 grid-cols-8 gap-1">
        {PATTERNS.map((p) => {
          const on = pattern.kind === p.kind;
          const thumb = patternSvg({ ...pattern, kind: p.kind, angle: 0, background: pattern.background === "none" ? "#ffffff" : pattern.background }, 24, 24, 12);
          return (
            <button
              key={p.kind}
              type="button"
              role="radio"
              aria-checked={on}
              aria-label={p.label}
              title={p.label}
              onClick={() => onChange(p.kind)}
              className={`aspect-square rounded-[4px] border-2 ${on ? "border-[var(--accent)]" : "border-[var(--border)] hover:border-[var(--border-strong)]"}`}
              style={{ backgroundImage: `url("${thumb}")`, backgroundSize: "cover" }}
            />
          );
        })}
      </div>
    </div>
  );
};

export const PatternOverlayPage = ({ overlay, onChange }: { overlay: PatternOverlayStyle; onChange: (o: PatternOverlayStyle) => void }) => {
  const { note, setNote, set } = usePatch(overlay, onChange);
  const pattern = overlay.pattern;
  const setPattern = (patch: Partial<PatternSpec>) => set({ pattern: { ...pattern, ...patch } });
  const transparent = pattern.background === "none";
  return (
    <div className="flex flex-col gap-3">
      <Fieldset legend={tr("common.pattern")}>
        <ModeChoice value={overlay.blendMode} onChange={(blendMode) => set({ blendMode })} />
        <Amount label={tr("common.opacity")} value={overlay.opacity} min={0} max={100} suffix="%" onChange={(opacity) => set({ opacity })} />
        <PatternPicker pattern={pattern} onChange={(kind) => setPattern({ kind })} />
        <div className="flex items-center gap-2">
          <span className={rowLabel}>{tr("common.colours")}</span>
          <Swatch label={tr("common.patternColour")} value={pattern.foreground} onChange={(foreground) => setPattern({ foreground })} />
          {!transparent && <Swatch label={tr("common.groundColour")} value={pattern.background} onChange={(background) => setPattern({ background })} />}
          <Check label={tr("common.transparentGround")} checked={transparent} onChange={(on) => setPattern({ background: on ? "none" : "#ffffff" })} />
        </div>
        <AngleRow angle={pattern.angle} onChange={(angle) => setPattern({ angle })} />
        <Amount label={tr("common.scale")} value={overlay.scale} min={1} max={1000} suffix="%" onChange={(scale) => set({ scale })} />
        <div className="pl-[6rem]">
          <Check
            label={tr("overlayPages.linkWithLayer")}
            title={tr("overlayPages.moveThePatternWithLayerOff")}
            checked={overlay.linkWithLayer}
            onChange={(linkWithLayer) => set({ linkWithLayer })}
          />
        </div>
        <PxAmount label={tr("overlayPages.horizontalOffset")} shown={tr("common.offsetX")} mm={overlay.offsetX} min={-500} max={500} onChange={(offsetX) => set({ offsetX })} />
        <PxAmount label={tr("overlayPages.verticalOffset")} shown={tr("common.offsetY")} mm={overlay.offsetY} min={-500} max={500} onChange={(offsetY) => set({ offsetY })} />
        <div className="pl-[6rem]">
          <Button
            title={overlay.linkWithLayer ? tr("overlayPages.startThePatternAtLayersTop") : tr("overlayPages.startThePatternAtLabelsTop")}
            disabled={!overlay.offsetX && !overlay.offsetY}
            onClick={() => set({ offsetX: 0, offsetY: 0 })}
          >
            {tr("overlayPages.snapToOrigin")}
          </Button>
        </div>
      </Fieldset>
      <StyleDefaults styleKey="patternOverlay" name={tr("overlayPages.patternOverlay")} value={overlay} onChange={onChange} note={note} onNote={setNote} />
    </div>
  );
};
