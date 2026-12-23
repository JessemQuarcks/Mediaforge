import { useEffect, useMemo, useRef, useState } from "react";
import type { ReactNode } from "react";
import type { BlendMode, DisplacePreset, DistortEdge, FilterSettings, ReduceNoiseChannel, ShapeBlurShape, SharpenTonalFade } from "../types";
import { Modal } from "./Dialogs";
import { Button, ColorInput, Disclosure, inputClass, NumberField, NumberInput, SegmentedControl, Select, Slider } from "./controls";
import type { Pixels } from "../lib/filters";
import { runFilters } from "../lib/filters/runner";
import {
  BLUR_LIMITS,
  defaultSettings,
  DISTORT_EDGE_LABELS,
  DISTORT_LIMITS,
  FILTER_LIMITS,
  filterDef,
  filterLabel,
  IRIS_SHAPES,
  luminancePercent,
  newSeed,
  OTHER_LIMITS,
  POLAR_MODE_LABELS,
  RIPPLE_SIZE_LABELS,
  SHARPEN_LIMITS,
  SHARPEN_REMOVE_LABELS,
  SPHERIZE_MODE_LABELS,
  WAVE_TYPE_LABELS,
  ZIGZAG_STYLE_LABELS,
} from "../lib/filters";
import { DISPLACE_PRESETS, encodeDisplaceMap, SHEAR_MAX_POINTS, shearCurve, shearPoints } from "../lib/filters/distort";
import { readPicture } from "../lib/pictureFiles";
import { decodeToRgba } from "../lib/selection/pixels";
import { KERNEL_SIZE } from "../lib/filters/other";
import { BLUR_SHAPES, kernelCoverage } from "../lib/filters/blur";
import { BLEND_MODE_GROUPS } from "../lib/layerStyle";
import { context2d } from "../lib/selection/pixels";
import { PREVIEW_SIZE } from "../lib/filterOps";
import { offeredFilters, startSettings, withValues } from "../lib/extensions/manager";
import { ExtensionOptions } from "./ExtensionOptions";
import { ResetToDefaults } from "./ResetToDefaults";
import { sameSettings } from "../lib/sameSettings";
import { tr, trRich } from "../i18n";

const Actions = ({ children }: { children: ReactNode }) => <div className="mt-4 flex justify-end gap-2">{children}</div>;

/* -------------------------------------------------------------------------
 * The preview square: the filter on a patch of the layer, at 100 %
 * ---------------------------------------------------------------------- */

const PreviewSquare = ({
  sample,
  scale = 1,
  fit = false,
  settings,
  below,
  marker,
  onPick,
}: {
  sample: Pixels | null;
  /** Sample pixels per document pixel, so radii show at their true size. */
  scale?: number;
  /** The sample is the whole layer shrunk to fit, not a patch at 100 %. */
  fit?: boolean;
  settings: FilterSettings;
  below?: FilterSettings[];
  /** A point to mark on the picture (Radial Blur's centre), 0–1 across and down. */
  marker?: { x: number; y: number };
  /** Click or drag on the picture: where, 0–1 across and down. */
  onPick?: (x: number, y: number) => void;
}) => {
  const ref = useRef<HTMLCanvasElement>(null);
  const pick = (e: React.PointerEvent<HTMLElement>) => {
    const box = e.currentTarget.getBoundingClientRect();
    if (!onPick || !box.width || !box.height) return;
    onPick(Math.min(1, Math.max(0, (e.clientX - box.left) / box.width)), Math.min(1, Math.max(0, (e.clientY - box.top) / box.height)));
  };
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    const canvas = ref.current;
    if (!canvas || !sample) return;
    setBusy(true);
    // In a worker, ahead of anything in the background — and dropped the moment the settings move on.
    const stop = new AbortController();
    const timer = window.setTimeout(() => {
      const stack = [...(below ?? []), settings].map((s) => ({ settings: s, blendMode: "normal" as BlendMode, opacity: 100 }));
      runFilters({ img: sample, stack, mask: null, pxScale: scale }, { priority: "interactive", signal: stop.signal }).then(
        (out) => {
          if (stop.signal.aborted) return;
          const ctx = context2d(canvas);
          if (ctx) {
            const data = ctx.createImageData(out.width, out.height);
            data.data.set(out.data);
            ctx.clearRect(0, 0, canvas.width, canvas.height);
            ctx.putImageData(data, 0, 0);
          }
          setBusy(false);
        },
        () => {
          // Cancelled for newer settings (their run clears the note), or the filter failed: leave the last picture up.
          if (!stop.signal.aborted) setBusy(false);
        }
      );
    }, 30);
    return () => {
      window.clearTimeout(timer);
      stop.abort();
    };
  }, [sample, settings, below, scale]);
  return (
    <figure className="flex flex-col items-center gap-1">
      <div
        className="relative flex items-center justify-center overflow-hidden rounded-[var(--radius)] border border-[var(--border)]"
        style={{
          width: PREVIEW_SIZE,
          height: PREVIEW_SIZE,
          // A checkerboard behind see-through pixels, as Photoshop shows them.
          backgroundImage:
            "linear-gradient(45deg,#ccc 25%,transparent 25%),linear-gradient(-45deg,#ccc 25%,transparent 25%),linear-gradient(45deg,transparent 75%,#ccc 75%),linear-gradient(-45deg,transparent 75%,#ccc 75%)",
          backgroundSize: "12px 12px",
          backgroundPosition: "0 0,0 6px,6px -6px,-6px 0",
          backgroundColor: "#fff",
        }}
      >
        {sample ? (
          <div
            className="relative shrink-0"
            style={{ width: sample.width, height: sample.height, cursor: onPick ? "crosshair" : undefined, touchAction: onPick ? "none" : undefined }}
            onPointerDown={
              onPick
                ? (e) => {
                    e.currentTarget.setPointerCapture?.(e.pointerId);
                    pick(e);
                  }
                : undefined
            }
            onPointerMove={onPick ? (e) => e.buttons === 1 && pick(e) : undefined}
          >
            <canvas
              ref={ref}
              width={sample.width}
              height={sample.height}
              aria-label={fit ? tr("filterDialogs.filterPreviewOfTheWholeLayer") : tr("filterDialogs.filterPreviewAt100")}
              role="img"
              style={{ display: "block", width: sample.width, height: sample.height, imageRendering: "pixelated" }}
            />
            {marker && (
              <span
                aria-hidden="true"
                className="pointer-events-none absolute h-3 w-3 -translate-x-1/2 -translate-y-1/2 rounded-full border border-white"
                style={{ left: `${marker.x * 100}%`, top: `${marker.y * 100}%`, boxShadow: "0 0 0 1px #000, inset 0 0 0 1px #000" }}
              />
            )}
          </div>
        ) : (
          <span className="flex h-full items-center justify-center px-3 text-center text-[10.5px] text-[var(--text-faint)]">
            {tr("filterDialogs.previewUnavailableHereTheCanvasShows")}
          </span>
        )}
      </div>
      <figcaption className="text-[10px] text-[var(--text-faint)]">
        {busy ? tr("common.rendering") : fit ? (onPick ? tr("filterDialogs.wholeLayerClickToSetThe") : tr("filterDialogs.wholeLayer")) : "100 %"}
      </figcaption>
    </figure>
  );
};

/* -------------------------------------------------------------------------
 * The filter dialog
 * ---------------------------------------------------------------------- */

const PctSlider = ({ label, value, onChange, resetTo }: { label: string; value: number; onChange: (v: number) => void; resetTo?: number }) => (
  <Slider label={label} value={value} min={0} max={100} step={1} suffix=" %" onChange={(v) => onChange(Math.round(v))} resetTo={resetTo} />
);

const RadiusInput = ({ value, onChange }: { value: number; onChange: (v: number) => void }) => (
  <div className="flex flex-col gap-2">
    <NumberInput
      label={tr("common.radius")}
      suffix="px"
      value={value}
      min={FILTER_LIMITS.radius.min}
      allowMin
      max={FILTER_LIMITS.radius.max}
      step={1}
      integer
      onChange={(v) => onChange(Math.round(v))}
      hint={tr("filterDialogs.documentPixels1Px300Inch")}
    />
    <Slider label={tr("common.radius")} value={Math.min(value, 100)} min={1} max={100} step={1} suffix=" px" onChange={(v) => onChange(Math.round(v))} />
  </div>
);

/** A typed value with a slider beneath it. The slider covers the useful range; the box takes the whole of it. */
const ValueField = ({
  label,
  suffix,
  value,
  min,
  max,
  sliderMin = min,
  sliderMax = max,
  step = 1,
  resetTo,
  hint,
  onChange,
}: {
  label: string;
  suffix?: string;
  value: number;
  min: number;
  max: number;
  sliderMin?: number;
  sliderMax?: number;
  /** 1 for whole numbers, 0.1 for one decimal. */
  step?: number;
  resetTo?: number;
  hint?: string;
  onChange: (v: number) => void;
}) => {
  const snap = (v: number) => (step >= 1 ? Math.round(v) : Math.round(v * 10) / 10);
  return (
    <div className="flex flex-col gap-2">
      <NumberInput
        label={label}
        suffix={suffix}
        value={value}
        min={min}
        allowMin
        max={max}
        step={step}
        integer={step >= 1}
        onChange={(v) => onChange(snap(v))}
        hint={hint}
      />
      <Slider
        label={label}
        value={Math.max(sliderMin, Math.min(value, sliderMax))}
        min={sliderMin}
        max={sliderMax}
        step={step}
        suffix={suffix ? ` ${suffix}` : undefined}
        onChange={(v) => onChange(snap(v))}
        resetTo={resetTo}
      />
    </div>
  );
};

const PX_HINT = () => tr("filterDialogs.documentPixels1Px300Inch");

/** How far Offset's sliders go each way; the boxes take more. */
const OFFSET_SLIDER = 2000;

const Check = ({ label, checked, onChange }: { label: string; checked: boolean; onChange: (on: boolean) => void }) => (
  <label className="flex items-center gap-2 text-[11px] text-[var(--text-dim)]">
    <input type="checkbox" checked={checked} onChange={(e) => onChange(e.target.checked)} />
    {label}
  </label>
);

const Legend = ({ children }: { children: ReactNode }) => (
  <legend className="mb-1.5 text-[10px] font-medium uppercase tracking-wide text-[var(--text-faint)]">{children}</legend>
);

/** A dial for an angle: drag the hand round. 0° points right, angles grow anticlockwise, as in Photoshop. */
const AngleDial = ({ value, onChange }: { value: number; onChange: (deg: number) => void }) => {
  const size = 44;
  const rad = (value * Math.PI) / 180;
  const point = (e: React.PointerEvent<SVGSVGElement>) => {
    const box = e.currentTarget.getBoundingClientRect();
    const dx = e.clientX - (box.left + box.width / 2);
    const dy = e.clientY - (box.top + box.height / 2);
    if (dx || dy) onChange(Math.round((Math.atan2(-dy, dx) * 180) / Math.PI));
  };
  return (
    <svg
      width={size}
      height={size}
      viewBox="-22 -22 44 44"
      role="img"
      aria-label={tr("filterDialogs.angleDialValue", { value })}
      className="shrink-0 cursor-pointer touch-none"
      onPointerDown={(e) => {
        e.currentTarget.setPointerCapture?.(e.pointerId);
        point(e);
      }}
      onPointerMove={(e) => e.buttons === 1 && point(e)}
    >
      <circle r="20" fill="var(--surface-2)" stroke="var(--border-strong)" />
      <line x1={-Math.cos(rad) * 19} y1={Math.sin(rad) * 19} x2={Math.cos(rad) * 19} y2={-Math.sin(rad) * 19} stroke="var(--text-faint)" strokeDasharray="2 2" />
      <line x1="0" y1="0" x2={Math.cos(rad) * 19} y2={-Math.sin(rad) * 19} stroke="var(--accent)" strokeWidth="2" strokeLinecap="round" />
      <circle r="2" fill="var(--accent)" />
    </svg>
  );
};

/** One Shape Blur kernel, drawn from the very coverage the filter uses. */
const ShapeSwatch = ({ shape }: { shape: ShapeBlurShape }) => {
  const ref = useRef<HTMLCanvasElement>(null);
  const R = 11;
  useEffect(() => {
    const canvas = ref.current;
    const ctx = canvas ? context2d(canvas) : null;
    const def = BLUR_SHAPES.find((b) => b.shape === shape);
    if (!ctx || !def) return;
    const { r, cov } = kernelCoverage(R, def.inside);
    const size = 2 * r + 1;
    const data = ctx.createImageData(size, size);
    for (let i = 0; i < cov.length; i += 1) {
      data.data[i * 4] = data.data[i * 4 + 1] = data.data[i * 4 + 2] = 255;
      data.data[i * 4 + 3] = Math.round(cov[i] * 255);
    }
    ctx.putImageData(data, 0, 0);
  }, [shape]);
  return <canvas ref={ref} width={2 * R + 1} height={2 * R + 1} aria-hidden="true" style={{ width: 2 * R + 1, height: 2 * R + 1 }} />;
};

const ShapePicker = ({ value, onChange }: { value: ShapeBlurShape; onChange: (shape: ShapeBlurShape) => void }) => (
  <fieldset>
    <Legend>{tr("common.shape")}</Legend>
    <div role="radiogroup" aria-label={tr("common.shape")} className="grid grid-cols-6 gap-1">
      {BLUR_SHAPES.map((b) => (
        <button
          key={b.shape}
          type="button"
          role="radio"
          aria-checked={value === b.shape}
          aria-label={b.label}
          title={b.label}
          onClick={() => onChange(b.shape)}
          className={`flex items-center justify-center rounded-[5px] border p-1 ${
            value === b.shape ? "border-[var(--accent)] bg-[var(--accent)]" : "border-[var(--border)] bg-[#3a3a3a] hover:border-[var(--border-strong)]"
          }`}
        >
          <ShapeSwatch shape={b.shape} />
        </button>
      ))}
    </div>
  </fieldset>
);

type Of<K extends FilterSettings["kind"]> = Extract<FilterSettings, { kind: K }>;

const LensBlurControls = ({ s, set }: { s: Of<"lensBlur">; set: (patch: Partial<Of<"lensBlur">>) => void }) => {
  const d = defaultSettings("lensBlur") as Of<"lensBlur">;
  const depth = s.depthSource !== "none";
  const int = (v: number) => Math.round(v);
  return (
    <div className="grid grid-cols-2 gap-x-4 gap-y-3">
      <fieldset className="flex flex-col gap-2">
        <Legend>{tr("filterDialogs.iris")}</Legend>
        <Select label={tr("common.shape")} value={s.blades} onChange={(blades) => set({ blades })} options={IRIS_SHAPES.map((i) => ({ label: i.label, value: i.blades }))} />
        <Slider label={tr("common.radius")} value={s.radius} min={0} max={100} suffix=" px" onChange={(v) => set({ radius: int(v) })} resetTo={d.radius} />
        <Slider label={tr("filterDialogs.bladeCurvature")} value={s.bladeCurvature} min={0} max={100} onChange={(v) => set({ bladeCurvature: int(v) })} resetTo={d.bladeCurvature} />
        <Slider label={tr("common.rotation")} value={s.rotation} min={0} max={360} suffix="°" onChange={(v) => set({ rotation: int(v) })} resetTo={d.rotation} />
      </fieldset>
      <div className="flex flex-col gap-3">
        <fieldset className="flex flex-col gap-2">
          <Legend>{tr("filterDialogs.specularHighlights")}</Legend>
          <Slider label={tr("common.brightness")} value={s.brightness} min={0} max={100} onChange={(v) => set({ brightness: int(v) })} resetTo={d.brightness} />
          <Slider label={tr("filterDialogs.threshold")} value={s.threshold} min={0} max={255} onChange={(v) => set({ threshold: int(v) })} resetTo={d.threshold} />
        </fieldset>
        <fieldset className="flex flex-col gap-2">
          <Legend>{tr("filterDialogs.depthMap")}</Legend>
          <Select
            label={tr("common.source")}
            value={s.depthSource}
            onChange={(depthSource) => set({ depthSource })}
            options={[
              { label: tr("common.none"), value: "none" },
              { label: tr("filterDialogs.transparency"), value: "transparency" },
            ]}
          />
          {depth && (
            <>
              <Slider label={tr("filterDialogs.blurFocalDistance")} value={s.focalDistance} min={0} max={255} onChange={(v) => set({ focalDistance: int(v) })} resetTo={d.focalDistance} />
              <Check label={tr("common.invert")} checked={s.invertDepth} onChange={(invertDepth) => set({ invertDepth })} />
            </>
          )}
        </fieldset>
      </div>
      <fieldset className="col-span-2 flex flex-col gap-2">
        <Legend>{tr("common.noise")}</Legend>
        <Slider label={tr("common.amount")} value={s.noiseAmount} min={0} max={100} suffix=" %" onChange={(v) => set({ noiseAmount: int(v) })} resetTo={d.noiseAmount} />
        <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5">
          {(["uniform", "gaussian"] as const).map((dist) => (
            <label key={dist} className="flex items-center gap-2 text-[11px] text-[var(--text-dim)]">
              <input type="radio" name="lens-noise-distribution" checked={s.noiseDistribution === dist} onChange={() => set({ noiseDistribution: dist })} />
              {dist === "uniform" ? tr("filterDialogs.uniform") : tr("common.gaussian")}
            </label>
          ))}
          <Check label={tr("filterDialogs.monochromatic")} checked={s.noiseMonochromatic} onChange={(noiseMonochromatic) => set({ noiseMonochromatic })} />
        </div>
      </fieldset>
    </div>
  );
};

const ReduceNoiseControls = ({
  s,
  set,
}: {
  s: Extract<FilterSettings, { kind: "reduceNoise" }>;
  set: (patch: Partial<Extract<FilterSettings, { kind: "reduceNoise" }>>) => void;
}) => {
  const [mode, setMode] = useState<"basic" | "advanced">(s.perChannel ? "advanced" : "basic");
  const [tab, setTab] = useState<"overall" | "perChannel">("overall");
  const [channel, setChannel] = useState<"red" | "green" | "blue">("blue");
  const zero: ReduceNoiseChannel = { strength: 0, preserveDetails: 0 };
  const pc = s.perChannel ?? { red: zero, green: zero, blue: zero };
  const setChannelValue = (patch: Partial<ReduceNoiseChannel>) => {
    const next = { ...pc, [channel]: { ...pc[channel], ...patch } };
    const any = [next.red, next.green, next.blue].some((c) => c.strength > 0);
    set({ perChannel: any ? next : undefined });
  };
  const defaults = defaultSettings("reduceNoise") as typeof s;
  // Luminance and colour noise, each with a slider of its own: grain in the tones, and blotches of colour.
  const overall = (
    <>
      <fieldset className="flex flex-col gap-2">
        <Legend>{tr("filterDialogs.luminanceNoise")}</Legend>
        <PctSlider
          label={tr("filterDialogs.luminance")}
          value={luminancePercent(s.strength)}
          onChange={(v) => set({ strength: v / 10 })}
          resetTo={luminancePercent(defaults.strength)}
        />
        <PctSlider label={tr("filterDialogs.preserveDetails")} value={s.preserveDetails} onChange={(v) => set({ preserveDetails: v })} resetTo={defaults.preserveDetails} />
      </fieldset>
      <fieldset className="flex flex-col gap-2">
        <Legend>{tr("filterDialogs.colourNoise")}</Legend>
        <PctSlider label={tr("filterDialogs.colour")} value={s.reduceColorNoise} onChange={(v) => set({ reduceColorNoise: v })} resetTo={defaults.reduceColorNoise} />
      </fieldset>
      <fieldset className="flex flex-col gap-2">
        <Legend>{tr("common.detail")}</Legend>
        <PctSlider label={tr("filterDialogs.sharpenDetails")} value={s.sharpenDetails} onChange={(v) => set({ sharpenDetails: v })} resetTo={defaults.sharpenDetails} />
        <label className="flex items-center gap-2 text-[11px] text-[var(--text-dim)]">
          <input type="checkbox" checked={s.removeJpegArtifact} onChange={(e) => set({ removeJpegArtifact: e.target.checked })} />
          {tr("filterDialogs.removeJpegArtifact")}
        </label>
      </fieldset>
    </>
  );
  return (
    <div className="flex flex-col gap-3">
      <SegmentedControl
        label={tr("common.mode")}
        value={mode}
        onChange={(m) => {
          setMode(m);
          if (m === "basic") setTab("overall");
        }}
        options={[
          { label: tr("common.basic"), value: "basic" },
          { label: tr("filterDialogs.advanced"), value: "advanced" },
        ]}
      />
      {mode === "advanced" && (
        <SegmentedControl
          label={tr("filterDialogs.settingsFor")}
          value={tab}
          onChange={setTab}
          options={[
            { label: tr("filterDialogs.overall"), value: "overall" },
            { label: tr("filterDialogs.perChannel"), value: "perChannel" },
          ]}
        />
      )}
      {tab === "overall" ? (
        overall
      ) : (
        <>
          <Select
            label={tr("common.channel")}
            value={channel}
            onChange={setChannel}
            options={[
              { label: tr("common.red"), value: "red" },
              { label: tr("common.green"), value: "green" },
              { label: tr("common.blue"), value: "blue" },
            ]}
          />
          <Slider label={tr("common.strength")} value={pc[channel].strength} min={0} max={10} step={1} onChange={(v) => setChannelValue({ strength: Math.round(v) })} resetTo={0} />
          <PctSlider label={tr("filterDialogs.preserveDetails")} value={pc[channel].preserveDetails} onChange={(v) => setChannelValue({ preserveDetails: v })} resetTo={0} />
          <p className="text-[10.5px] leading-relaxed text-[var(--text-faint)]">
            {tr("filterDialogs.noiseOftenSitsInOneChannel")}
          </p>
        </>
      )}
    </div>
  );
};

/** Angles wrap into −180…180°. */
const wrapAngle = (deg: number) => Math.round(((((deg + 180) % 360) + 360) % 360) - 180);

/** One of Smart Sharpen's Shadows or Highlights groups. */
const TonalFade = ({ legend, value, onChange }: { legend: string; value: SharpenTonalFade; onChange: (v: SharpenTonalFade) => void }) => (
  <fieldset className="flex flex-col gap-2">
    <Legend>{legend}</Legend>
    <PctSlider label={tr("filterDialogs.fadeAmount")} value={value.fade} onChange={(fade) => onChange({ ...value, fade })} resetTo={0} />
    <PctSlider label={tr("filterDialogs.tonalWidth")} value={value.tonalWidth} onChange={(tonalWidth) => onChange({ ...value, tonalWidth })} resetTo={50} />
    <Slider
      label={tr("common.radius")}
      value={value.radius}
      min={SHARPEN_LIMITS.tonalRadius.min}
      max={SHARPEN_LIMITS.tonalRadius.max}
      suffix=" px"
      onChange={(v) => onChange({ ...value, radius: Math.round(v) })}
      resetTo={1}
    />
  </fieldset>
);

/**
 * Smart Sharpen: Amount, Radius, Reduce Noise and the blur to Remove, then
 * the edge halos, light and dark apart. Shadows and Highlights, which are
 * wanted less often, fold away.
 */
const SmartSharpenControls = ({ s, set }: { s: Of<"smartSharpen">; set: (patch: Partial<Of<"smartSharpen">>) => void }) => {
  const d = defaultSettings("smartSharpen") as Of<"smartSharpen">;
  return (
    <div className="flex flex-col gap-3">
      <ValueField label={tr("common.amount")} suffix="%" value={s.amount} {...SHARPEN_LIMITS.amount} resetTo={d.amount} onChange={(amount) => set({ amount })} />
      <ValueField
        label={tr("common.radius")}
        suffix="px"
        value={s.radius}
        {...SHARPEN_LIMITS.radius}
        sliderMax={10}
        step={0.1}
        resetTo={d.radius}
        hint={PX_HINT()}
        onChange={(radius) => set({ radius })}
      />
      <PctSlider label={tr("filterDialogs.reduceNoise")} value={s.reduceNoise} onChange={(reduceNoise) => set({ reduceNoise })} resetTo={d.reduceNoise} />
      <Select label={tr("filterDialogs.remove")} value={s.remove} onChange={(remove) => set({ remove })} options={asOptions(SHARPEN_REMOVE_LABELS)} />
      {s.remove === "motion" && (
        <div className="flex items-end gap-3">
          <div className="min-w-0 flex-1">
            <NumberInput
              label={tr("common.angle")}
              suffix="°"
              value={s.angle}
              min={SHARPEN_LIMITS.angle.min}
              allowMin
              max={SHARPEN_LIMITS.angle.max}
              step={1}
              integer
              onChange={(v) => set({ angle: wrapAngle(v) })}
            />
          </div>
          <AngleDial value={s.angle} onChange={(angle) => set({ angle: wrapAngle(angle) })} />
        </div>
      )}
      <fieldset className="flex flex-col gap-2">
        <Legend>{tr("filterDialogs.edgeHalos")}</Legend>
        <PctSlider label={tr("filterDialogs.reduceLightHalos")} value={s.lightHalos} onChange={(lightHalos) => set({ lightHalos })} resetTo={d.lightHalos} />
        <PctSlider label={tr("filterDialogs.reduceDarkHalos")} value={s.darkHalos} onChange={(darkHalos) => set({ darkHalos })} resetTo={d.darkHalos} />
        <p className="text-[10.5px] leading-relaxed text-[var(--text-faint)]">{tr("filterDialogs.edgeHalosHint")}</p>
      </fieldset>
      <Disclosure label={tr("filterDialogs.shadowsHighlights")} defaultOpen={s.shadows.fade > 0 || s.highlights.fade > 0}>
        <TonalFade legend={tr("common.shadows")} value={s.shadows} onChange={(shadows) => set({ shadows })} />
        <TonalFade legend={tr("common.highlights")} value={s.highlights} onChange={(highlights) => set({ highlights })} />
      </Disclosure>
    </div>
  );
};

/** One weight of Custom's grid: a whole number, blank for 0. */
const KernelCell = ({ label, value, centre, onChange }: { label: string; value: number; centre: boolean; onChange: (v: number) => void }) => (
  <NumberField
    aria-label={label}
    title={centre ? tr("filterDialogs.thePixelItself") : undefined}
    className={`${inputClass} text-center`}
    style={{ paddingLeft: 4, paddingRight: 4, ...(centre ? { borderColor: "var(--accent)" } : {}) }}
    min={OTHER_LIMITS.kernelWeight.min}
    max={OTHER_LIMITS.kernelWeight.max}
    step={1}
    integer
    value={value}
    format={(n) => (n ? String(n) : "")}
    // A blank weight is 0, as it is shown.
    emptyValue={0}
    onChange={onChange}
  />
);

const CustomControls = ({ s, set }: { s: Of<"custom">; set: (patch: Partial<Of<"custom">>) => void }) => {
  const sum = s.kernel.reduce((a, w) => a + w, 0);
  const centre = (KERNEL_SIZE * KERNEL_SIZE - 1) / 2;
  return (
    <div className="flex flex-col gap-3">
      <div role="group" aria-label={tr("filterDialogs.weights")} className="grid grid-cols-5 gap-1">
        {s.kernel.map((w, k) => (
          <KernelCell
            key={k}
            label={tr("filterDialogs.rowKColumnK2", { k: Math.floor(k / KERNEL_SIZE) + 1, k2: (k % KERNEL_SIZE) + 1 })}
            value={w}
            centre={k === centre}
            onChange={(v) => set({ kernel: s.kernel.map((old, j) => (j === k ? v : old)) })}
          />
        ))}
      </div>
      <div className="grid grid-cols-2 gap-2">
        <NumberInput label={tr("common.scale")} value={s.scale} {...OTHER_LIMITS.kernelScale} allowMin step={1} integer onChange={(v) => set({ scale: Math.round(v) })} />
        <NumberInput label={tr("common.offset")} value={s.offset} {...OTHER_LIMITS.kernelOffset} allowMin step={1} integer onChange={(v) => set({ offset: Math.round(v) })} />
      </div>
      <p className="text-[10.5px] leading-relaxed text-[var(--text-faint)]">
        {tr("filterDialogs.theWeightsAddUpToSum", { sum, sum2: sum === s.scale ? "" : sum > 0 ? Math.min(sum, OTHER_LIMITS.kernelScale.max) : "", hasSum: sum === s.scale ? "" : sum > 0, sum3: sum === s.scale })}
      </p>
    </div>
  );
};

const COLOR_TRIPLE_OPTIONS = [
  { label: "RGB", value: "rgb" as const },
  { label: "HSB", value: "hsb" as const },
  { label: "HSL", value: "hsl" as const },
];

/** A choice of one, as radio buttons under a heading. */
const Radios = <T extends string>({
  legend,
  name,
  value,
  options,
  onChange,
}: {
  legend: string;
  name: string;
  value: T;
  options: readonly (readonly [T, string])[];
  onChange: (value: T) => void;
}) => (
  <fieldset className="flex flex-col gap-1.5">
    <legend className="mb-1 text-[11px] font-medium text-[var(--text-dim)]">{legend}</legend>
    {options.map(([v, label]) => (
      <label key={v} className="flex items-center gap-2 text-[11px] text-[var(--text-dim)]">
        <input type="radio" name={name} checked={value === v} onChange={() => onChange(v)} />
        {label}
      </label>
    ))}
  </fieldset>
);

const entries = <T extends string>(labels: Record<T, string>) => Object.entries(labels) as [T, string][];
const asOptions = <T extends string>(labels: Record<T, string>) => entries(labels).map(([value, label]) => ({ label, value }));

/** Wrap Around or Repeat Edge Pixels: what shows where the picture was moved away from. */
const UndefinedAreas = ({ name, value, onChange }: { name: string; value: DistortEdge; onChange: (edge: DistortEdge) => void }) => (
  <Radios legend={tr("filterDialogs.undefinedAreas")} name={name} value={value} options={entries(DISTORT_EDGE_LABELS)} onChange={onChange} />
);

const SHEAR_W = 132;
const SHEAR_H = 150;
/** How close two points of the Shear curve may come, top to bottom. */
const SHEAR_GAP = 0.03;

/**
 * Shear's curve: the layer's rows from top to bottom, and how far each one
 * slides. Click to add a point, drag points to bend the curve; a point
 * dragged well off the side is removed.
 */
const ShearCurve = ({ points, onChange }: { points: [number, number][]; onChange: (points: [number, number][]) => void }) => {
  const ref = useRef<SVGSVGElement>(null);
  const drag = useRef<number | null>(null);
  const last = points.length - 1;
  const where = (e: React.PointerEvent): [number, number] | null => {
    const box = ref.current?.getBoundingClientRect();
    if (!box || !box.width || !box.height) return null;
    return [((e.clientX - box.left) / box.width) * 2 - 1, (e.clientY - box.top) / box.height];
  };
  /** Point `i` moved to (x, y): the ends stay at the top and bottom, the rest between their neighbours. */
  const move = (i: number, x: number, y: number) => {
    const cx = Math.max(-1, Math.min(1, Math.round(x * 100) / 100));
    const cy = i === 0 ? 0 : i === last ? 1 : Math.max(points[i - 1][1] + SHEAR_GAP, Math.min(points[i + 1][1] - SHEAR_GAP, Math.round(y * 100) / 100));
    onChange(points.map((p, j) => (j === i ? [cx, cy] : p)));
  };
  const remove = (i: number) => {
    if (i > 0 && i < last) onChange(points.filter((_, j) => j !== i));
  };
  const curve = shearCurve(points, 60);
  const sx = (x: number) => ((x + 1) / 2) * SHEAR_W;
  const path = [
    `M${sx(points[0][0]).toFixed(1)},0`,
    ...Array.from(curve, (x, i) => `L${sx(x).toFixed(1)},${(((i + 0.5) / curve.length) * SHEAR_H).toFixed(1)}`),
    `L${sx(points[last][0]).toFixed(1)},${SHEAR_H}`,
  ].join(" ");
  return (
    <div className="flex flex-col gap-1.5">
      <span className="text-[11px] font-medium text-[var(--text-dim)]">{tr("common.curve")}</span>
      <svg
        ref={ref}
        width={SHEAR_W}
        height={SHEAR_H}
        viewBox={`0 0 ${SHEAR_W} ${SHEAR_H}`}
        role="group"
        aria-label={tr("filterDialogs.shearCurve")}
        className="touch-none cursor-crosshair overflow-visible rounded-[var(--radius)] border border-[var(--border-strong)] bg-[var(--surface-2)]"
        onPointerDown={(e) => {
          const at = where(e);
          if (!at || points.length >= SHEAR_MAX_POINTS) return;
          const y = Math.max(0, Math.min(1, at[1]));
          // A new point where the line was clicked, unless one is there already.
          if (points.some((p) => Math.abs(p[1] - y) < SHEAR_GAP)) return;
          const next = shearPoints([...points, [at[0], y]]);
          drag.current = next.findIndex((p) => p[1] === Math.max(0, Math.min(1, y)));
          e.currentTarget.setPointerCapture?.(e.pointerId);
          onChange(next);
        }}
        onPointerMove={(e) => {
          const i = drag.current;
          const at = where(e);
          if (i === null || i < 0 || e.buttons !== 1 || !at) return;
          // Dragged well off the grid: the point goes.
          if (i > 0 && i < last && Math.abs(at[0]) > 1.3) {
            drag.current = null;
            return remove(i);
          }
          move(i, at[0], at[1]);
        }}
        onPointerUp={() => {
          drag.current = null;
        }}
      >
        {[1, 2, 3].map((k) => (
          <g key={k} stroke="var(--border)" strokeWidth="1">
            <line x1={(k * SHEAR_W) / 4} y1="0" x2={(k * SHEAR_W) / 4} y2={SHEAR_H} strokeDasharray={k === 2 ? undefined : "2 3"} />
            <line x1="0" y1={(k * SHEAR_H) / 4} x2={SHEAR_W} y2={(k * SHEAR_H) / 4} strokeDasharray="2 3" />
          </g>
        ))}
        <path d={path} fill="none" stroke="var(--accent)" strokeWidth="1.5" />
        {points.map((p, i) => (
          <circle
            key={i}
            cx={sx(p[0])}
            cy={p[1] * SHEAR_H}
            r="4"
            fill="var(--surface)"
            stroke="var(--accent)"
            strokeWidth="1.5"
            tabIndex={0}
            role="slider"
            aria-label={tr("filterDialogs.pointIOfCount", { i: i + 1, count: points.length })}
            aria-valuemin={-100}
            aria-valuemax={100}
            aria-valuenow={Math.round(p[0] * 100)}
            aria-valuetext={tr("filterDialogs.pAcrossP2Down", { p: Math.round(p[0] * 100), p2: Math.round(p[1] * 100) })}
            className="cursor-grab"
            onPointerDown={(e) => {
              e.stopPropagation();
              drag.current = i;
              ref.current?.setPointerCapture?.(e.pointerId);
            }}
            onKeyDown={(e) => {
              const step = e.shiftKey ? 0.1 : 0.02;
              if (e.key === "ArrowLeft") move(i, p[0] - step, p[1]);
              else if (e.key === "ArrowRight") move(i, p[0] + step, p[1]);
              else if (e.key === "ArrowUp") move(i, p[0], p[1] - step);
              else if (e.key === "ArrowDown") move(i, p[0], p[1] + step);
              else if (e.key === "Delete" || e.key === "Backspace") remove(i);
              else return;
              e.preventDefault();
            }}
          />
        ))}
      </svg>
      <p className="text-[10.5px] leading-relaxed text-[var(--text-faint)]">
        {tr("filterDialogs.topToBottomIsTheLayer")}
      </p>
    </div>
  );
};

const DisplaceControls = ({ s, set }: { s: Of<"displace">; set: (patch: Partial<Of<"displace">>) => void }) => {
  const fileRef = useRef<HTMLInputElement>(null);
  const [error, setError] = useState<string | null>(null);
  // Reading a file takes a moment: apply it to the settings as they are then.
  const latest = useRef(set);
  latest.current = set;
  const load = async (file: File) => {
    setError(null);
    try {
      const px = await decodeToRgba((await readPicture(file)).src);
      if (!px) return setError("That picture could not be read.");
      latest.current({ map: "image", image: encodeDisplaceMap(px, file.name) });
    } catch (e) {
      setError(e instanceof Error ? e.message : "That picture could not be read.");
    }
  };
  const preset = DISPLACE_PRESETS.find((p) => p.preset === s.map);
  return (
    <div className="flex flex-col gap-3">
      <ValueField
        label={tr("filterDialogs.horizontalScale")}
        suffix="%"
        value={s.horizontalScale}
        {...DISTORT_LIMITS.displaceScale}
        sliderMin={-200}
        sliderMax={200}
        resetTo={10}
        onChange={(horizontalScale) => set({ horizontalScale })}
      />
      <ValueField
        label={tr("filterDialogs.verticalScale")}
        suffix="%"
        value={s.verticalScale}
        {...DISTORT_LIMITS.displaceScale}
        sliderMin={-200}
        sliderMax={200}
        resetTo={10}
        hint={tr("filterDialogs.at100TheMapsLightestAnd")}
        onChange={(verticalScale) => set({ verticalScale })}
      />
      <div className="flex items-end gap-2">
        <div className="min-w-0 flex-1">
          <Select
            label={tr("filterDialogs.map")}
            value={s.map}
            onChange={(map) => set({ map: map as DisplacePreset | "image" })}
            options={[
              ...DISPLACE_PRESETS.map((p) => ({ label: p.label, value: p.preset as string })),
              ...(s.image ? [{ label: tr("filterDialogs.pictureName", { name: s.image.name }), value: "image" }] : []),
            ]}
          />
        </div>
        <Button onClick={() => fileRef.current?.click()} title={tr("filterDialogs.useAPictureOfYourOwn")}>
          {tr("filterDialogs.choosePicture")}
        </Button>
        <input
          ref={fileRef}
          type="file"
          accept="image/*"
          hidden
          aria-label={tr("filterDialogs.displacementMapPicture")}
          onChange={(e) => {
            const file = e.target.files?.[0];
            e.target.value = "";
            if (file) void load(file);
          }}
        />
      </div>
      {error && (
        <p role="alert" className="text-[10.5px] text-[var(--danger)]">
          {error}
        </p>
      )}
      <p className="text-[10.5px] leading-relaxed text-[var(--text-faint)]">
        {preset
          ? preset.description
          : tr("filterDialogs.thePicturesRedChannelMovesThe")}
      </p>
      <div className="grid grid-cols-2 gap-3">
        <Radios
          legend={tr("filterDialogs.displacementMap")}
          name="displace-map-mode"
          value={s.mapMode}
          options={[
            ["stretch", tr("filterDialogs.stretchToFit")],
            ["tile", tr("filterDialogs.tile")],
          ]}
          onChange={(mapMode) => set({ mapMode })}
        />
        <UndefinedAreas name="displace-undefined-areas" value={s.undefinedAreas} onChange={(undefinedAreas) => set({ undefinedAreas })} />
      </div>
    </div>
  );
};

const WaveControls = ({ s, set }: { s: Of<"wave">; set: (patch: Partial<Of<"wave">>) => void }) => {
  const field = (label: string, value: number, suffix: string, limits: { min: number; max: number }, onChange: (v: number) => void) => (
    <NumberInput label={label} suffix={suffix} value={value} {...limits} allowMin step={1} integer onChange={(v) => onChange(Math.round(v))} />
  );
  return (
    <div className="flex flex-col gap-3">
      <ValueField
        label={tr("filterDialogs.numberOfGenerators")}
        value={s.generators}
        {...DISTORT_LIMITS.waveGenerators}
        sliderMax={20}
        resetTo={5}
        onChange={(generators) => set({ generators })}
      />
      <fieldset>
        <Legend>{tr("filterDialogs.wavelength")}</Legend>
        <div className="grid grid-cols-2 gap-2">
          {field(tr("filterDialogs.wavelengthMin"), s.wavelengthMin, "px", DISTORT_LIMITS.waveLength, (v) => set({ wavelengthMin: v, wavelengthMax: Math.max(v, s.wavelengthMax) }))}
          {field(tr("filterDialogs.wavelengthMax"), s.wavelengthMax, "px", DISTORT_LIMITS.waveLength, (v) => set({ wavelengthMax: v, wavelengthMin: Math.min(v, s.wavelengthMin) }))}
        </div>
      </fieldset>
      <fieldset>
        <Legend>{tr("filterDialogs.amplitude")}</Legend>
        <div className="grid grid-cols-2 gap-2">
          {field(tr("filterDialogs.amplitudeMin"), s.amplitudeMin, "px", DISTORT_LIMITS.waveLength, (v) => set({ amplitudeMin: v, amplitudeMax: Math.max(v, s.amplitudeMax) }))}
          {field(tr("filterDialogs.amplitudeMax"), s.amplitudeMax, "px", DISTORT_LIMITS.waveLength, (v) => set({ amplitudeMax: v, amplitudeMin: Math.min(v, s.amplitudeMin) }))}
        </div>
      </fieldset>
      <fieldset>
        <Legend>{tr("common.scale")}</Legend>
        <div className="grid grid-cols-2 gap-2">
          {field(tr("filterDialogs.scaleHoriz"), s.scaleH, "%", DISTORT_LIMITS.waveScale, (scaleH) => set({ scaleH }))}
          {field(tr("filterDialogs.scaleVert"), s.scaleV, "%", DISTORT_LIMITS.waveScale, (scaleV) => set({ scaleV }))}
        </div>
      </fieldset>
      <SegmentedControl label={tr("common.type")} value={s.type} onChange={(type) => set({ type })} options={asOptions(WAVE_TYPE_LABELS)} />
      <div className="flex items-start justify-between gap-3">
        <UndefinedAreas name="wave-undefined-areas" value={s.undefinedAreas} onChange={(undefinedAreas) => set({ undefinedAreas })} />
        <Button onClick={() => set({ seed: newSeed() })} title={tr("filterDialogs.drawEachGeneratorsWavelengthHeightAnd")}>
          {tr("filterDialogs.randomize")}
        </Button>
      </div>
      <p className="text-[10.5px] leading-relaxed text-[var(--text-faint)]">{tr("filterDialogs.pxhintTheGeneratorsWavesAddUp", { pxHint: PX_HINT() })}</p>
    </div>
  );
};

export interface FilterDialogProps {
  settings: FilterSettings;
  /** Where it applies, for the subtitle: "Smart filter on “Logo”". */
  target: string;
  /** What the preview square shows: a patch of the layer at 100 %, or (blurs) the whole of it shrunk to fit. Null while loading or where pixels can't be read. */
  sample: Pixels | null;
  /** Sample pixels per document pixel. */
  sampleScale?: number;
  /** The sample is the whole layer, shrunk. */
  sampleFit?: boolean;
  /** Filters beneath this one, already applied to what the preview shows. */
  below?: FilterSettings[];
  preview: boolean;
  onPreviewChange: (on: boolean) => void;
  /** Every change, for the canvas preview. */
  onChange: (settings: FilterSettings) => void;
  onOk: (settings: FilterSettings) => void;
  onCancel: () => void;
}

/** The settings dialog of any filter in Filter ▸ Blur, Filter ▸ Distort, Filter ▸ Noise or Filter ▸ Other. */
export const FilterDialog = ({
  settings: initial,
  target,
  sample,
  sampleScale,
  sampleFit,
  below,
  preview,
  onPreviewChange,
  onChange,
  onOk,
  onCancel,
}: FilterDialogProps) => {
  const [s, setS] = useState<FilterSettings>(initial);
  const def = filterDef(initial.kind);
  const update = (next: FilterSettings) => {
    setS(next);
    onChange(next);
  };
  const set = <K extends FilterSettings["kind"]>(patch: Partial<Extract<FilterSettings, { kind: K }>>) => update({ ...s, ...patch } as FilterSettings);

  let controls: ReactNode = null;
  switch (s.kind) {
    case "addNoise":
      controls = (
        <div className="flex flex-col gap-3">
          <NumberInput
            label={tr("common.amount")}
            suffix="%"
            value={s.amount}
            min={FILTER_LIMITS.amount.min}
            allowMin
            max={FILTER_LIMITS.amount.max}
            step={0.1}
            onChange={(v) => set<"addNoise">({ amount: Math.round(v * 10) / 10 })}
          />
          <Slider label={tr("common.amount")} value={s.amount} min={0.1} max={400} step={0.1} suffix=" %" onChange={(v) => set<"addNoise">({ amount: Math.round(v * 10) / 10 })} resetTo={12.5} />
          <fieldset className="flex flex-col gap-1.5">
            <legend className="mb-1 text-[11px] font-medium text-[var(--text-dim)]">{tr("filterDialogs.distribution")}</legend>
            {(["uniform", "gaussian"] as const).map((d) => (
              <label key={d} className="flex items-center gap-2 text-[11px] text-[var(--text-dim)]">
                <input type="radio" name="noise-distribution" checked={s.distribution === d} onChange={() => set<"addNoise">({ distribution: d })} />
                {d === "uniform" ? tr("filterDialogs.uniform") : tr("common.gaussian")}
              </label>
            ))}
          </fieldset>
          <label className="flex items-center gap-2 text-[11px] text-[var(--text-dim)]">
            <input type="checkbox" checked={s.monochromatic} onChange={(e) => set<"addNoise">({ monochromatic: e.target.checked })} />
            {tr("filterDialogs.monochromatic")}
          </label>
        </div>
      );
      break;
    case "dustScratches":
      controls = (
        <div className="flex flex-col gap-3">
          <RadiusInput value={s.radius} onChange={(radius) => set<"dustScratches">({ radius })} />
          <NumberInput
            label={tr("filterDialogs.threshold")}
            suffix={tr("filterDialogs.levels")}
            value={s.threshold}
            min={0}
            allowMin
            max={255}
            step={1}
            integer
            onChange={(v) => set<"dustScratches">({ threshold: Math.round(v) })}
          />
          <Slider label={tr("filterDialogs.threshold")} value={s.threshold} min={0} max={255} step={1} onChange={(v) => set<"dustScratches">({ threshold: Math.round(v) })} resetTo={0} />
        </div>
      );
      break;
    case "median":
      controls = <RadiusInput value={s.radius} onChange={(radius) => set<"median">({ radius })} />;
      break;
    case "reduceNoise":
      controls = <ReduceNoiseControls s={s} set={(patch) => set<"reduceNoise">(patch)} />;
      break;
    case "smartSharpen":
      controls = <SmartSharpenControls s={s} set={(patch) => set<"smartSharpen">(patch)} />;
      break;
    case "boxBlur":
      controls = (
        <ValueField
          label={tr("common.radius")}
          suffix="px"
          value={s.radius}
          {...BLUR_LIMITS.boxRadius}
          sliderMax={250}
          hint={PX_HINT()}
          onChange={(radius) => set<"boxBlur">({ radius })}
        />
      );
      break;
    case "gaussianBlur":
      controls = (
        <ValueField
          label={tr("common.radius")}
          suffix="px"
          value={s.radius}
          {...BLUR_LIMITS.gaussianRadius}
          sliderMax={250}
          step={0.1}
          hint={PX_HINT()}
          onChange={(radius) => set<"gaussianBlur">({ radius })}
        />
      );
      break;
    case "motionBlur":
      controls = (
        <div className="flex flex-col gap-3">
          <div className="flex items-end gap-3">
            <div className="min-w-0 flex-1">
              <NumberInput
                label={tr("common.angle")}
                suffix="°"
                value={s.angle}
                min={BLUR_LIMITS.motionAngle.min}
                allowMin
                max={BLUR_LIMITS.motionAngle.max}
                step={1}
                integer
                onChange={(v) => set<"motionBlur">({ angle: Math.round(v) })}
              />
            </div>
            <AngleDial value={s.angle} onChange={(angle) => set<"motionBlur">({ angle })} />
          </div>
          <ValueField
            label={tr("common.distance")}
            suffix="px"
            value={s.distance}
            {...BLUR_LIMITS.motionDistance}
            sliderMax={500}
            hint={PX_HINT()}
            onChange={(distance) => set<"motionBlur">({ distance })}
          />
        </div>
      );
      break;
    case "radialBlur":
      controls = (
        <div className="flex flex-col gap-3">
          <ValueField label={tr("common.amount")} value={s.amount} {...BLUR_LIMITS.radialAmount} resetTo={10} onChange={(amount) => set<"radialBlur">({ amount })} />
          <SegmentedControl
            label={tr("filterDialogs.blurMethod")}
            value={s.method}
            onChange={(method) => set<"radialBlur">({ method })}
            options={[
              { label: tr("filterDialogs.spin"), value: "spin", title: tr("filterDialogs.blurAlongCirclesAroundTheCentre") },
              { label: tr("common.zoom"), value: "zoom", title: tr("filterDialogs.blurAlongLinesOutFromThe") },
            ]}
          />
          <SegmentedControl
            label={tr("common.quality")}
            value={s.quality}
            onChange={(quality) => set<"radialBlur">({ quality })}
            options={[
              { label: tr("filterDialogs.draft"), value: "draft", title: tr("filterDialogs.fastestALittleGrainy") },
              { label: tr("filterDialogs.good"), value: "good", title: tr("common.smooth") },
              { label: tr("filterDialogs.best"), value: "best", title: tr("filterDialogs.smoothestOnLargeBlursSlower") },
            ]}
          />
          <fieldset>
            <Legend>{tr("filterDialogs.blurCenter")}</Legend>
            <div className="grid grid-cols-2 gap-2">
              <NumberInput
                label={tr("filterDialogs.across")}
                suffix="%"
                value={Math.round(s.centerX * 100)}
                min={0}
                allowMin
                max={100}
                step={1}
                integer
                onChange={(v) => set<"radialBlur">({ centerX: v / 100 })}
              />
              <NumberInput
                label={tr("common.down")}
                suffix="%"
                value={Math.round(s.centerY * 100)}
                min={0}
                allowMin
                max={100}
                step={1}
                integer
                onChange={(v) => set<"radialBlur">({ centerY: v / 100 })}
              />
            </div>
          </fieldset>
        </div>
      );
      break;
    case "shapeBlur":
      controls = (
        <div className="flex flex-col gap-3">
          <ValueField
            label={tr("common.radius")}
            suffix="px"
            value={s.radius}
            {...BLUR_LIMITS.shapeRadius}
            sliderMax={250}
            hint={PX_HINT()}
            onChange={(radius) => set<"shapeBlur">({ radius })}
          />
          <ShapePicker value={s.shape} onChange={(shape) => set<"shapeBlur">({ shape })} />
        </div>
      );
      break;
    case "smartBlur":
      controls = (
        <div className="flex flex-col gap-3">
          <ValueField label={tr("common.radius")} suffix="px" value={s.radius} {...BLUR_LIMITS.smartRadius} step={0.1} resetTo={3} onChange={(radius) => set<"smartBlur">({ radius })} />
          <ValueField
            label={tr("filterDialogs.threshold")}
            suffix={tr("filterDialogs.levels")}
            value={s.threshold}
            {...BLUR_LIMITS.smartThreshold}
            step={0.1}
            resetTo={25}
            onChange={(threshold) => set<"smartBlur">({ threshold })}
          />
          <Select
            label={tr("common.quality")}
            value={s.quality}
            onChange={(quality) => set<"smartBlur">({ quality })}
            options={[
              { label: tr("filterDialogs.low"), value: "low" },
              { label: tr("common.medium"), value: "medium" },
              { label: tr("filterDialogs.high"), value: "high" },
            ]}
          />
          <Select
            label={tr("common.mode")}
            value={s.mode}
            onChange={(mode) => set<"smartBlur">({ mode })}
            options={[
              { label: tr("common.normal"), value: "normal" },
              { label: tr("filterDialogs.edgeOnly"), value: "edgeOnly" },
              { label: tr("filterDialogs.overlayEdge"), value: "overlayEdge" },
            ]}
          />
        </div>
      );
      break;
    case "surfaceBlur":
      controls = (
        <div className="flex flex-col gap-3">
          <ValueField label={tr("common.radius")} suffix="px" value={s.radius} {...BLUR_LIMITS.surfaceRadius} resetTo={5} hint={PX_HINT()} onChange={(radius) => set<"surfaceBlur">({ radius })} />
          <ValueField
            label={tr("filterDialogs.threshold")}
            suffix={tr("filterDialogs.levels")}
            value={s.threshold}
            {...BLUR_LIMITS.surfaceThreshold}
            resetTo={15}
            onChange={(threshold) => set<"surfaceBlur">({ threshold })}
          />
        </div>
      );
      break;
    case "lensBlur":
      controls = <LensBlurControls s={s} set={(patch) => set<"lensBlur">(patch)} />;
      break;
    case "convertToAlpha":
      controls = (
        <div className="flex flex-col gap-3">
          <ColorInput label={tr("filterDialogs.colourToRemove")} value={s.color} onChange={(color) => set<"convertToAlpha">({ color })} />
          <PctSlider
            label={tr("filterDialogs.transparencyThreshold")}
            value={s.transparencyThreshold}
            resetTo={0}
            onChange={(v) => set<"convertToAlpha">({ transparencyThreshold: v, opacityThreshold: Math.max(v, s.opacityThreshold) })}
          />
          <PctSlider
            label={tr("filterDialogs.opacityThreshold")}
            value={s.opacityThreshold}
            resetTo={100}
            onChange={(v) => set<"convertToAlpha">({ opacityThreshold: v, transparencyThreshold: Math.min(v, s.transparencyThreshold) })}
          />
          <p className="text-[10.5px] leading-relaxed text-[var(--text-faint)]">
            {tr("filterDialogs.coloursWithinTheFirstThresholdOf")}
          </p>
        </div>
      );
      break;
    case "custom":
      controls = <CustomControls s={s} set={(patch) => set<"custom">(patch)} />;
      break;
    case "highPass":
      controls = (
        <ValueField
          label={tr("common.radius")}
          suffix="px"
          value={s.radius}
          {...OTHER_LIMITS.highPassRadius}
          sliderMax={250}
          step={0.1}
          resetTo={10}
          hint={PX_HINT()}
          onChange={(radius) => set<"highPass">({ radius })}
        />
      );
      break;
    case "hsbHsl":
      controls = (
        <div className="flex flex-col gap-3">
          <SegmentedControl label={tr("filterDialogs.inputMode")} value={s.input} onChange={(input) => set<"hsbHsl">({ input })} options={COLOR_TRIPLE_OPTIONS} />
          <SegmentedControl label={tr("filterDialogs.rowOrder")} value={s.output} onChange={(output) => set<"hsbHsl">({ output })} options={COLOR_TRIPLE_OPTIONS} />
          <p className="text-[10.5px] leading-relaxed text-[var(--text-faint)]">
            {s.input === s.output
              ? tr("filterDialogs.inputAndRowOrderAreThe")
              : s.output === "rgb"
                ? tr("filterDialogs.readsTheChannelsAsHueSaturation", { isHsb: s.input === "hsb" })
                : tr("filterDialogs.redWillHoldHueGreenSaturation", { isHsb: s.output === "hsb" })}
          </p>
        </div>
      );
      break;
    case "maximum":
    case "minimum":
      controls = (
        <div className="flex flex-col gap-3">
          <ValueField
            label={tr("common.radius")}
            suffix="px"
            value={s.radius}
            {...OTHER_LIMITS.morphRadius}
            sliderMax={100}
            step={0.1}
            resetTo={1}
            hint={PX_HINT()}
            onChange={(radius) => set<"maximum" | "minimum">({ radius })}
          />
          <Select
            label={tr("filterDialogs.preserve")}
            value={s.preserve}
            onChange={(preserve) => set<"maximum" | "minimum">({ preserve })}
            options={[
              { label: tr("filterDialogs.squareness"), value: "squareness" },
              { label: tr("common.roundness"), value: "roundness" },
            ]}
          />
        </div>
      );
      break;
    case "offset":
      controls = (
        <div className="flex flex-col gap-3">
          <ValueField
            label={tr("common.horizontal")}
            suffix={tr("filterDialogs.pxRight")}
            value={s.horizontal}
            {...OTHER_LIMITS.offset}
            sliderMin={-OFFSET_SLIDER}
            sliderMax={OFFSET_SLIDER}
            resetTo={0}
            onChange={(horizontal) => set<"offset">({ horizontal })}
          />
          <ValueField
            label={tr("common.vertical")}
            suffix={tr("filterDialogs.pxDown")}
            value={s.vertical}
            {...OTHER_LIMITS.offset}
            sliderMin={-OFFSET_SLIDER}
            sliderMax={OFFSET_SLIDER}
            resetTo={0}
            hint={PX_HINT()}
            onChange={(vertical) => set<"offset">({ vertical })}
          />
          <fieldset className="flex flex-col gap-1.5">
            <legend className="mb-1 text-[11px] font-medium text-[var(--text-dim)]">{tr("filterDialogs.undefinedAreas")}</legend>
            {(
              [
                ["transparent", tr("filterDialogs.setToTransparent")],
                ["repeat", tr("filterDialogs.repeatEdgePixels")],
                ["wrap", tr("filterDialogs.wrapAround")],
              ] as const
            ).map(([value, label]) => (
              <label key={value} className="flex items-center gap-2 text-[11px] text-[var(--text-dim)]">
                <input type="radio" name="offset-undefined-areas" checked={s.undefinedAreas === value} onChange={() => set<"offset">({ undefinedAreas: value })} />
                {label}
              </label>
            ))}
          </fieldset>
        </div>
      );
      break;
    case "displace":
      controls = <DisplaceControls s={s} set={(patch) => set<"displace">(patch)} />;
      break;
    case "pinch":
      controls = (
        <ValueField
          label={tr("common.amount")}
          suffix="%"
          value={s.amount}
          {...DISTORT_LIMITS.pinchAmount}
          resetTo={50}
          hint={tr("filterDialogs.aboveZeroSqueezesTowardsTheCentre")}
          onChange={(amount) => set<"pinch">({ amount })}
        />
      );
      break;
    case "polarCoordinates":
      controls = (
        <div className="flex flex-col gap-3">
          <Radios legend={tr("filterDialogs.convert")} name="polar-mode" value={s.mode} options={entries(POLAR_MODE_LABELS)} onChange={(mode) => set<"polarCoordinates">({ mode })} />
          <p className="text-[10.5px] leading-relaxed text-[var(--text-faint)]">
            {s.mode === "rectangularToPolar"
              ? tr("filterDialogs.theTopEdgeShrinksToThe")
              : tr("filterDialogs.unrollsAPictureThatGoesRound")}
          </p>
        </div>
      );
      break;
    case "ripple":
      controls = (
        <div className="flex flex-col gap-3">
          <ValueField label={tr("common.amount")} suffix="%" value={s.amount} {...DISTORT_LIMITS.rippleAmount} resetTo={100} onChange={(amount) => set<"ripple">({ amount })} />
          <Select label={tr("common.size")} value={s.size} onChange={(size) => set<"ripple">({ size })} options={asOptions(RIPPLE_SIZE_LABELS)} />
        </div>
      );
      break;
    case "shear":
      controls = (
        <div className="flex flex-col gap-3">
          <ShearCurve points={s.points} onChange={(points) => set<"shear">({ points })} />
          <UndefinedAreas name="shear-undefined-areas" value={s.undefinedAreas} onChange={(undefinedAreas) => set<"shear">({ undefinedAreas })} />
        </div>
      );
      break;
    case "spherize":
      controls = (
        <div className="flex flex-col gap-3">
          <ValueField
            label={tr("common.amount")}
            suffix="%"
            value={s.amount}
            {...DISTORT_LIMITS.spherizeAmount}
            resetTo={100}
            hint={tr("filterDialogs.aboveZeroBulgesLikeABall")}
            onChange={(amount) => set<"spherize">({ amount })}
          />
          <Select label={tr("common.mode")} value={s.mode} onChange={(mode) => set<"spherize">({ mode })} options={asOptions(SPHERIZE_MODE_LABELS)} />
        </div>
      );
      break;
    case "twirl":
      controls = (
        <ValueField
          label={tr("common.angle")}
          suffix="°"
          value={s.angle}
          {...DISTORT_LIMITS.twirlAngle}
          resetTo={50}
          hint={tr("filterDialogs.howFarTheCentreTurnsClockwise")}
          onChange={(angle) => set<"twirl">({ angle })}
        />
      );
      break;
    case "wave":
      controls = <WaveControls s={s} set={(patch) => set<"wave">(patch)} />;
      break;
    case "zigzag":
      controls = (
        <div className="flex flex-col gap-3">
          <ValueField label={tr("common.amount")} value={s.amount} {...DISTORT_LIMITS.zigzagAmount} resetTo={10} onChange={(amount) => set<"zigzag">({ amount })} />
          <ValueField
            label={tr("filterDialogs.ridges")}
            value={s.ridges}
            {...DISTORT_LIMITS.zigzagRidges}
            resetTo={5}
            hint={tr("filterDialogs.howOftenTheMovementTurnsBack")}
            onChange={(ridges) => set<"zigzag">({ ridges })}
          />
          <Select label={tr("common.style")} value={s.style} onChange={(style) => set<"zigzag">({ style })} options={asOptions(ZIGZAG_STYLE_LABELS)} />
        </div>
      );
      break;
    case "despeckle":
    case "average":
    case "blur":
    case "blurMore":
      controls = <p className="text-[11px] text-[var(--text-dim)]">{tr("filterDialogs.labelHasNoSettings", { label: def.label })}</p>;
      break;
    case "extension":
      // The extension describes its options; the editor draws them (see ExtensionOptions).
      controls = <ExtensionOptions kind="filter" extension={s.extension} id={s.filter} values={s.values} onChange={(values) => update(withValues(s, values))} />;
      break;
  }
  // An extension's filter goes by its own name, and says what it does in its own words.
  const offered = s.kind === "extension" ? offeredFilters().find((f) => f.extension === s.extension && f.id === s.filter) : undefined;
  const title = s.kind === "extension" ? filterLabel(s) : def.label;
  const about = s.kind === "extension" ? (offered ? tr("filterDialogs.descriptionFromExtension", { description: offered.description, extension: offered.extensionName }) : def.description) : def.description;
  const wide = s.kind === "lensBlur";
  // What "Reset to defaults" goes back to: the filter's own defaults — for an extension's filter, those its options give.
  // (Built once per kind: a noise filter's defaults carry a fresh random seed each time they are made.)
  const builtIn = useMemo(() => (s.kind === "extension" ? null : defaultSettings(s.kind)), [s.kind]);
  const defaults: FilterSettings = builtIn ?? (s.kind === "extension" && offered ? startSettings(offered) : withValues(s as Extract<FilterSettings, { kind: "extension" }>, {}));

  return (
    <Modal title={title} onClose={onCancel} width={wide ? "44rem" : s.kind === "reduceNoise" || s.kind === "smartSharpen" || s.kind === "custom" || s.kind === "wave" || s.kind === "displace" ? "34rem" : "30rem"}>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          onOk(s);
        }}
      >
        <p className="mb-3 text-[10.5px] leading-relaxed text-[var(--text-faint)]">
          {target}. {about}
        </p>
        <div className="flex gap-4">
          <PreviewSquare
            sample={sample}
            scale={sampleScale}
            fit={sampleFit}
            settings={s}
            below={below}
            marker={s.kind === "radialBlur" ? { x: s.centerX, y: s.centerY } : undefined}
            onPick={s.kind === "radialBlur" ? (centerX, centerY) => set<"radialBlur">({ centerX, centerY }) : undefined}
          />
          <div className="min-w-0 flex-1">{controls}</div>
        </div>
        <div className="mt-4 flex items-center justify-between gap-2">
          <label className="flex items-center gap-2 text-[11px] text-[var(--text-dim)]">
            <input type="checkbox" checked={preview} onChange={(e) => onPreviewChange(e.target.checked)} />
            {tr("common.preview")}
          </label>
          <div className="flex gap-2">
            <ResetToDefaults
              // The grain of a noise filter is no setting: a filter that differs only in its seed is at its defaults.
              atDefaults={sameSettings(s, defaults, ["seed"])}
              // Keep the grain: a reset restores settings, not the random pattern.
              onReset={() => update("seed" in s && "seed" in defaults ? ({ ...defaults, seed: s.seed } as FilterSettings) : defaults)}
              hint={tr("filterDialogs.backToPhotoshopsDefaultSettings")}
            />
            <Button onClick={onCancel}>{tr("common.cancel")}</Button>
            <Button type="submit" variant="primary">
              OK
            </Button>
          </div>
        </div>
      </form>
    </Modal>
  );
};

/* -------------------------------------------------------------------------
 * Smart filter blending options
 * ---------------------------------------------------------------------- */

/** Double-click the blending icon on a smart filter: its mode and opacity. */
export const SmartFilterBlendingDialog = ({
  name,
  mode: initialMode,
  opacity: initialOpacity,
  preview,
  onPreviewChange,
  onChange,
  onOk,
  onCancel,
}: {
  name: string;
  mode: BlendMode;
  opacity: number;
  preview: boolean;
  onPreviewChange: (on: boolean) => void;
  onChange: (mode: BlendMode, opacity: number) => void;
  onOk: (mode: BlendMode, opacity: number) => void;
  onCancel: () => void;
}) => {
  const [mode, setMode] = useState(initialMode);
  const [opacity, setOpacity] = useState(initialOpacity);
  return (
    <Modal title={tr("filterDialogs.blendingOptionsName", { name })} onClose={onCancel} width="22rem">
      <form
        onSubmit={(e) => {
          e.preventDefault();
          onOk(mode, opacity);
        }}
        className="flex flex-col gap-3"
      >
        <Select
          label={tr("common.mode")}
          value={mode}
          onChange={(m) => {
            setMode(m);
            onChange(m, opacity);
          }}
          options={BLEND_MODE_GROUPS.flat().map((m) => ({ label: m.label, value: m.mode }))}
        />
        <NumberInput
          label={tr("common.opacity")}
          suffix="%"
          value={opacity}
          min={0}
          allowMin
          max={100}
          step={1}
          integer
          onChange={(v) => {
            setOpacity(Math.round(v));
            onChange(mode, Math.round(v));
          }}
        />
        <Slider
          label={tr("common.opacity")}
          value={opacity}
          min={0}
          max={100}
          step={1}
          suffix=" %"
          onChange={(v) => {
            setOpacity(Math.round(v));
            onChange(mode, Math.round(v));
          }}
          resetTo={100}
        />
        <div className="mt-1 flex items-center justify-between">
          <label className="flex items-center gap-2 text-[11px] text-[var(--text-dim)]">
            <input type="checkbox" checked={preview} onChange={(e) => onPreviewChange(e.target.checked)} />
            {tr("common.preview")}
          </label>
          <div className="flex gap-2">
            <ResetToDefaults
              // A smart filter starts out Normal, at full strength.
              atDefaults={mode === "normal" && opacity === 100}
              onReset={() => {
                setMode("normal");
                setOpacity(100);
                onChange("normal", 100);
              }}
            />
            <Button onClick={onCancel}>{tr("common.cancel")}</Button>
            <Button type="submit" variant="primary">
              OK
            </Button>
          </div>
        </div>
      </form>
    </Modal>
  );
};

/* -------------------------------------------------------------------------
 * "This layer must be rasterized or converted to a smart object"
 * ---------------------------------------------------------------------- */

export const ConvertForFilterDialog = ({
  layerKind,
  onSmart,
  onRasterize,
  onCancel,
}: {
  layerKind: "type" | "shape" | "fill";
  onSmart: () => void;
  onRasterize: () => void;
  onCancel: () => void;
}) => (
  <Modal title={tr("filterDialogs.smartObjectOrRasterize")} onClose={onCancel} width="26rem">
    <p className="text-[11.5px] leading-relaxed text-[var(--text-dim)]">
      {tr("filterDialogs.thisLayerkindLayerMustBeConverted", { layerKind })}
    </p>
    <ul className="mt-2 list-disc pl-5 text-[11px] leading-relaxed text-[var(--text-faint)]">
      <li>
        {trRich("filterDialogs.convertToSmartObjectKeepsThe", undefined, { strong: (c) => <strong className="text-[var(--text-dim)]">{c}</strong> })}
      </li>
      <li>
        {trRich("filterDialogs.rasterizeTurnsItIntoPixelsFor", { isType: layerKind === "type" }, { strong: (c) => <strong className="text-[var(--text-dim)]">{c}</strong> })}
      </li>
    </ul>
    <Actions>
      <Button onClick={onCancel}>{tr("common.cancel")}</Button>
      <Button onClick={onRasterize}>{tr("common.rasterize")}</Button>
      <Button variant="primary" onClick={onSmart}>
        {tr("common.convertToSmartObject")}
      </Button>
    </Actions>
  </Modal>
);

