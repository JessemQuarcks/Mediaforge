/**
 * Filter ▸ Style Transfer: a layer restyled after a reference image — a
 * painting, a texture, a brand look — or one of the built-in styles.
 *
 *  - Style: pick a built-in style or use a picture of your own.
 *  - Strength dials how far the layer is pushed; Simplify, Texture, Mark size
 *    and Preserve colours shape the look.
 *  - The preview is drawn at once by the built-in engine (colour, tone,
 *    palette and surface matching — no AI model). "Render with AI" asks the
 *    AI server's model for this computer's profile to re-draw the picture in
 *    the style; the rendering is kept in the filter, so it never needs the
 *    server again, and Strength then fades it.
 *  - Limit to: the whole layer, the pixel selection, or the layer's mask.
 *  - Apply as: a smart filter (the layer becomes a smart object if it isn't
 *    one; the filter can be re-opened, masked, hidden or removed) or
 *    straight into the layer's pixels.
 *
 * The preview renders in the filter worker, the way the filter itself is
 * drawn, so what is shown is what OK applies.
 */
import { useEffect, useMemo, useRef, useState } from "react";
import type { FilterSettings, StylePresetId, StyleTransferSettings } from "../types";
import type { Pixels } from "../lib/filters";
import { runFilters } from "../lib/filters/runner";
import { isCancelled } from "../lib/jobs";
import { context2d, encodeRgbaPng } from "../lib/selection/pixels";
import { isImageFile } from "../lib/imageFiles";
import { isCancel } from "../lib/ai/useAi";
import type { StyleAi } from "../lib/stylize/ai";
import { STYLE_PRESETS, stylePreset, presetReference } from "../lib/stylize/presets";
import { ReferenceTooLarge, loadReference } from "../lib/stylize/reference";
import { styleModel } from "../lib/stylize/render";
import { SAME_PICTURE, SCALE_MAX, SCALE_MIN, STRENGTH_DEFAULT, pictureSignature, renderFits, signatureDistance, styleName, withPreset } from "../lib/stylize/settings";
import { fitPixels } from "../lib/filters/blur";
import { Modal } from "./Dialogs";
import { Button, Disclosure, SegmentedControl, Slider, Toggle } from "./controls";
import { tr } from "../i18n";
import { ResetToDefaults } from "./ResetToDefaults";
import { sameSettings } from "../lib/sameSettings";

const smallHeading = "text-[10px] font-semibold uppercase tracking-[0.07em] text-[var(--text-faint)]";
const hint = "text-[11px] leading-snug text-[var(--text-faint)]";

/** The preview is drawn no larger than this (its longer side): quick enough to follow the sliders. */
const PREVIEW_MAX = 720;

/** Where the look is applied. */
export type StyleLimit = "all" | "selection" | "mask";
/** How it is applied. */
export type StyleOutput = "smart" | "pixels";

export interface StyleApply {
  limit: StyleLimit;
  output: StyleOutput;
}

export interface StyleTransferProps {
  settings: StyleTransferSettings;
  /** Where it applies, for the subtitle. */
  target: string;
  /** The whole layer, shrunk to a size the dialog can render quickly. Null while loading or where pixels can't be read. */
  sample: Pixels | null;
  sampleScale?: number;
  /** Filters beneath this one, applied to the picture first. */
  below?: FilterSettings[];
  /** The layer at the size an AI model is sent (falls back to `sample`). */
  picture?: Pixels | null;
  /** What "Limit to" offers besides the whole layer: whether there is a pixel selection, and whether the layer has a mask. */
  limits?: { selection: boolean; mask: boolean };
  /** The two at the sample's size, for the preview (they arrive with the sample, or not at all where it can't be read). */
  limitMasks?: { selection?: Uint8ClampedArray | null; mask?: Uint8ClampedArray | null };
  /** Adding to a pixel layer: it can go on as a smart filter (the layer is converted) or into the pixels. Absent: no choice to make. */
  outputs?: StyleOutput[];
  ai?: StyleAi;
  onChange: (settings: StyleTransferSettings) => void;
  onOk: (settings: StyleTransferSettings, apply: StyleApply) => void;
  onCancel: () => void;
}

const draw = (canvas: HTMLCanvasElement | null, px: Pixels) => {
  if (!canvas) return;
  canvas.width = px.width;
  canvas.height = px.height;
  const ctx = context2d(canvas);
  if (!ctx) return;
  const data = ctx.createImageData(px.width, px.height);
  data.data.set(px.data);
  ctx.putImageData(data, 0, 0);
};

const CHECKER: React.CSSProperties = {
  backgroundImage:
    "linear-gradient(45deg,#ccc 25%,transparent 25%),linear-gradient(-45deg,#ccc 25%,transparent 25%),linear-gradient(45deg,transparent 75%,#ccc 75%),linear-gradient(-45deg,transparent 75%,#ccc 75%)",
  backgroundSize: "16px 16px",
  backgroundPosition: "0 0,0 8px,8px -8px,-8px 0",
  backgroundColor: "#fff",
};

export const StyleTransfer = ({ settings: initial, target, sample, sampleScale = 1, below, picture, limits, limitMasks, outputs, ai, onChange, onOk, onCancel }: StyleTransferProps) => {
  const [s, setS] = useState<StyleTransferSettings>(initial);
  const sRef = useRef(s);
  sRef.current = s;
  const update = (patch: Partial<StyleTransferSettings>) => {
    const next = { ...sRef.current, ...patch };
    sRef.current = next;
    setS(next);
    onChange(next);
  };

  /** What "Reset to defaults" goes back to: where the sliders start for the chosen style (a built-in's own values; a reference's, as it measures). */
  const lookDefaults = useMemo(() => {
    const start = s.style.type === "preset" ? stylePreset(s.style.preset) : styleModel(s.style)?.suggest;
    return {
      strength: STRENGTH_DEFAULT,
      // A reference that can't be measured here has no starting values of its own: those sliders stay as they are.
      simplify: start?.simplify ?? s.simplify,
      texture: start?.texture ?? s.texture,
      scale: 100,
      preserveColor: s.style.type === "preset" ? !!stylePreset(s.style.preset).preserveColor : false,
    };
  }, [s.style, s.simplify, s.texture]);

  const hasSelection = !!limits?.selection;
  const hasMask = !!limits?.mask;
  // With a selection, a filter is limited to it, as everywhere else — whether or not the preview can show that.
  const [limit, setLimit] = useState<StyleLimit>(hasSelection ? "selection" : "all");
  const [output, setOutput] = useState<StyleOutput>(outputs?.[0] ?? "smart");
  const [compare, setCompare] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [rendering, setRendering] = useState(false);
  const [drawing, setDrawing] = useState(false);
  const canvas = useRef<HTMLCanvasElement>(null);
  const fileInput = useRef<HTMLInputElement>(null);
  /** The reference last loaded, so it can be picked again after trying a built-in style. */
  const [own, setOwn] = useState(initial.style.type === "reference" ? initial.style : null);
  // Whether the dialog is still open, for work that finishes later. Set on mount as well as cleared on
  // unmount: in development React mounts, unmounts and mounts again, and it must not be left "closed".
  const live = useRef(true);
  useEffect(() => {
    live.current = true;
    return () => {
      live.current = false;
    };
  }, []);

  // The swatches are made once; the names are read as they are drawn, so they follow the language.
  const swatches = useMemo(() => new Map(STYLE_PRESETS.map((p) => [p.id, encodeRgbaPng(fitPixels(presetReference(p.id), 96).img)])), []);
  const thumbs = STYLE_PRESETS.map((p) => ({ id: p.id, name: p.name, url: swatches.get(p.id) ?? "" }));

  /* ---------- the preview ---------- */

  // The picture the preview works on: the sample, shrunk, with the filters beneath this one already on it.
  const [base, setBase] = useState<{ px: Pixels; scale: number } | null>(null);
  useEffect(() => {
    setBase(null);
    if (!sample) return;
    const fit = fitPixels(sample, PREVIEW_MAX);
    const scale = sampleScale * fit.scale;
    if (!below?.length) return setBase({ px: fit.img, scale });
    let on = true;
    void runFilters({ img: fit.img, stack: below.map((settings) => ({ settings, blendMode: "normal" as const, opacity: 100 })), mask: null, pxScale: scale }, { priority: "interactive" }).then(
      (px) => on && setBase({ px, scale }),
      () => on && setBase({ px: fit.img, scale })
    );
    return () => {
      on = false;
    };
  }, [sample, sampleScale, below]);

  /** The limit's mask, at the preview's size. */
  const mask = useMemo(() => {
    const src = limit === "selection" ? limitMasks?.selection : limit === "mask" ? limitMasks?.mask : null;
    if (!src || !sample || !base) return null;
    const { width: w, height: h } = base.px;
    if (src.length === w * h) return src;
    const out = new Uint8ClampedArray(w * h);
    for (let y = 0; y < h; y += 1) {
      const sy = Math.min(sample.height - 1, Math.floor(((y + 0.5) / h) * sample.height));
      for (let x = 0; x < w; x += 1) out[y * w + x] = src[sy * sample.width + Math.min(sample.width - 1, Math.floor(((x + 0.5) / w) * sample.width))];
    }
    return out;
  }, [limit, limitMasks, sample, base]);

  useEffect(() => {
    if (!base) return;
    if (compare) return draw(canvas.current, base.px);
    const stop = new AbortController();
    let on = true;
    const timer = window.setTimeout(() => {
      setDrawing(true);
      void runFilters({ img: base.px, stack: [{ settings: s, blendMode: "normal", opacity: 100 }], mask, pxScale: base.scale }, { signal: stop.signal, priority: "interactive" }).then(
        (px) => {
          if (!on) return;
          draw(canvas.current, px);
          setDrawing(false);
        },
        (e) => {
          if (on && !isCancelled(e)) setDrawing(false);
        }
      );
    }, 90);
    return () => {
      on = false;
      stop.abort();
      window.clearTimeout(timer);
    };
  }, [base, s, mask, compare]);

  /* ---------- the style ---------- */

  const pickPreset = (id: StylePresetId) => {
    setError(null);
    if (s.style.type === "preset" && s.style.preset === id) return;
    const next = withPreset(sRef.current, id);
    sRef.current = next;
    setS(next);
    onChange(next);
  };

  const applyReference = (ref: { name: string; src: string }) => {
    const style = { type: "reference" as const, name: ref.name, src: ref.src };
    // Where the sliders start for this reference: what it measures as (when its pixels can be read here).
    const suggest = styleModel(style)?.suggest;
    const { render: _other, ...rest } = sRef.current;
    void _other;
    const next = { ...rest, style, preserveColor: false, ...(suggest ? { simplify: suggest.simplify, texture: suggest.texture } : {}) };
    sRef.current = next;
    setS(next);
    onChange(next);
  };

  const chooseFile = async (file: File | undefined) => {
    if (!file) return;
    setError(null);
    if (!isImageFile(file)) return setError(tr("stylize.chooseAPicture"));
    try {
      const ref = await loadReference(file);
      if (!live.current) return;
      setOwn({ type: "reference", name: ref.name, src: ref.src });
      applyReference(ref);
    } catch (e) {
      if (live.current) setError(e instanceof ReferenceTooLarge ? tr("stylize.referenceTooLarge") : e instanceof Error && e.message ? e.message : tr("stylize.couldntReadThatPicture"));
    }
  };

  /* ---------- the AI rendering ---------- */

  const source = picture ?? sample;
  const fits = renderFits(s);
  // Drawn from the rendering, or (the picture or the style having changed since) by the built-in engine?
  const baseSignature = useMemo(() => (base ? pictureSignature(base.px) : ""), [base]);
  const shown = fits && !!base && !!s.render && signatureDistance(baseSignature, s.render.signature) <= SAME_PICTURE;
  const stale = !!s.render && !shown && !!base;

  const render = async () => {
    if (!ai || ai.status !== "ready" || !source || rendering) return;
    setError(null);
    setRendering(true);
    try {
      const made = await ai.render(source, sRef.current);
      if (live.current) update({ render: made });
    } catch (e) {
      if (live.current && !isCancel(e)) setError(e instanceof Error && e.message ? e.message : tr("stylize.renderingFailed"));
    } finally {
      if (live.current) setRendering(false);
    }
  };
  // Closing mid-render stops the model.
  const renderingRef = useRef(false);
  renderingRef.current = rendering;
  const cancelRef = useRef(ai?.cancel);
  cancelRef.current = ai?.cancel;
  useEffect(() => () => void (renderingRef.current && cancelRef.current?.()), []);

  const dropRender = () => {
    const { render: _gone, ...rest } = sRef.current;
    void _gone;
    sRef.current = rest;
    setS(rest);
    onChange(rest);
  };

  const engineLine = !base
    ? sample === null
      ? tr("stylize.readingTheLayer")
      : ""
    : shown
      ? tr("stylize.previewFromTheRendering", { model: s.render?.model ?? "" })
      : stale
        ? tr("stylize.renderingOutOfDate")
        : tr("stylize.previewByTheBuiltInEngine");

  const percent = ai?.progress?.fraction != null ? Math.round(ai.progress.fraction * 100) : null;

  return (
    <Modal title={tr("common.styleTransfer")} onClose={onCancel} width="58rem" escapeCloses={!rendering}>
      <p className="-mt-1 mb-3 text-[11px] text-[var(--text-dim)]">{target}</p>
      <div className="flex gap-5">
        {/* ---------- Preview ---------- */}
        <div className="flex min-w-0 flex-1 flex-col gap-2">
          <div className="relative flex min-h-[18rem] items-center justify-center overflow-hidden rounded-[var(--radius)] border border-[var(--border)]" style={CHECKER}>
            <canvas ref={canvas} aria-label={compare ? tr("stylize.theLayerAsItIs") : tr("stylize.preview")} className={`max-h-[26rem] max-w-full ${base ? "" : "hidden"}`} />
            {!base && <p className="rounded bg-[var(--surface)] px-2 py-1 text-[11px] text-[var(--text-dim)]">{tr("stylize.readingTheLayer")}</p>}
          </div>
          <div className="flex items-center gap-3">
            <Button onClick={() => setCompare((c) => !c)} disabled={!base} title={tr("stylize.compareHint")}>
              {compare ? tr("stylize.showResult") : tr("stylize.showOriginal")}
            </Button>
            <p className={`${hint} min-w-0 flex-1`} aria-live="polite">
              {engineLine}
              {drawing && !compare ? ` ${tr("stylize.drawing")}` : ""}
            </p>
          </div>
        </div>

        {/* ---------- Settings ---------- */}
        <fieldset disabled={rendering} className="flex max-h-[36rem] w-[19rem] shrink-0 flex-col gap-3 overflow-y-auto border-0 p-0 pr-1">
          <h3 className={smallHeading}>{tr("stylize.style")}</h3>
          <div className="grid grid-cols-3 gap-1.5" role="radiogroup" aria-label={tr("stylize.builtInStyles")}>
            {thumbs.map((p) => {
              const on = s.style.type === "preset" && s.style.preset === p.id;
              return (
                <button
                  key={p.id}
                  type="button"
                  role="radio"
                  aria-checked={on}
                  title={p.name}
                  onClick={() => pickPreset(p.id)}
                  className={`flex flex-col items-center gap-0.5 rounded-[5px] border p-0.5 text-[9.5px] ${on ? "border-[var(--accent)] text-[var(--text)]" : "border-transparent text-[var(--text-dim)] hover:border-[var(--border-strong)]"}`}
                >
                  <img src={p.url} alt="" className="h-11 w-full rounded-[3px] object-cover" />
                  <span className="w-full truncate text-center">{p.name}</span>
                </button>
              );
            })}
            {own && (
              <button
                type="button"
                role="radio"
                aria-checked={s.style.type === "reference"}
                title={own.name}
                onClick={() => s.style.type !== "reference" && applyReference(own)}
                className={`flex flex-col items-center gap-0.5 rounded-[5px] border p-0.5 text-[9.5px] ${s.style.type === "reference" ? "border-[var(--accent)] text-[var(--text)]" : "border-transparent text-[var(--text-dim)] hover:border-[var(--border-strong)]"}`}
              >
                <img src={own.src} alt="" className="h-11 w-full rounded-[3px] object-cover" />
                <span className="w-full truncate text-center">{own.name || tr("stylize.reference")}</span>
              </button>
            )}
          </div>
          <input
            ref={fileInput}
            type="file"
            accept="image/png,image/jpeg,image/webp,image/gif,image/bmp,image/avif"
            aria-label={tr("stylize.referenceImage")}
            className="hidden"
            onChange={(e) => {
              void chooseFile(e.target.files?.[0]);
              e.target.value = "";
            }}
          />
          <div className="flex flex-col gap-1">
            <Button onClick={() => fileInput.current?.click()}>{tr("stylize.useYourOwnImage")}</Button>
            <p className={hint}>{tr("stylize.referenceHint")}</p>
          </div>

          <Slider label={tr("stylize.strength")} value={s.strength} min={0} max={100} suffix="%" resetTo={STRENGTH_DEFAULT} onChange={(strength) => update({ strength })} />
          {fits && s.render && s.strength > s.render.strength && <p className={hint}>{tr("stylize.renderedAtStrength", { strength: s.render.strength })}</p>}
          <Toggle label={tr("stylize.preserveColours")} checked={s.preserveColor} onChange={(preserveColor) => update({ preserveColor })} />

          <Disclosure label={tr("stylize.shapeTheLook")} defaultOpen={initial.scale !== 100}>
            <div className="flex flex-col gap-1">
              <Slider label={tr("stylize.simplify")} value={s.simplify} min={0} max={100} onChange={(simplify) => update({ simplify })} />
              <p className={hint}>{tr("stylize.simplifyHint")}</p>
            </div>
            <div className="flex flex-col gap-1">
              <Slider label={tr("stylize.texture")} value={s.texture} min={0} max={100} onChange={(texture) => update({ texture })} />
              <p className={hint}>{tr("stylize.textureHint")}</p>
            </div>
            <div className="flex flex-col gap-1">
              <Slider label={tr("stylize.markSize")} value={s.scale} min={SCALE_MIN} max={SCALE_MAX} step={5} suffix="%" resetTo={100} onChange={(scale) => update({ scale })} />
              <p className={hint}>{shown ? tr("stylize.builtInOnlyHint") : tr("stylize.markSizeHint")}</p>
            </div>
          </Disclosure>

          {(hasSelection || hasMask) && (
            <SegmentedControl
              label={tr("stylize.limitTo")}
              value={limit}
              options={[
                { label: tr("stylize.wholeLayer"), value: "all" as StyleLimit },
                ...(hasSelection ? [{ label: tr("stylize.selection"), value: "selection" as StyleLimit }] : []),
                ...(hasMask ? [{ label: tr("stylize.layerMask"), value: "mask" as StyleLimit }] : []),
              ]}
              onChange={setLimit}
            />
          )}
          {outputs && outputs.length > 1 && (
            <div className="flex flex-col gap-1">
              <SegmentedControl
                label={tr("stylize.applyAs")}
                value={output}
                options={[
                  { label: tr("stylize.smartFilter"), value: "smart" as StyleOutput },
                  { label: tr("stylize.thisLayersPixels"), value: "pixels" as StyleOutput },
                ]}
                onChange={setOutput}
              />
              <p className={hint}>{output === "smart" ? tr("stylize.smartFilterHint") : tr("stylize.pixelsHint")}</p>
            </div>
          )}

          <h3 className={smallHeading}>{tr("stylize.aiRendering")}</h3>
          {!ai || ai.status === "offline" ? (
            <p className={hint}>{tr("stylize.aiOffline")}</p>
          ) : ai.status === "noModel" ? (
            <div className="flex flex-col gap-1.5">
              <p className={hint}>{tr("stylize.aiNoModel")}</p>
              {ai.manage && <Button onClick={ai.manage}>{tr("stylize.aiModels")}</Button>}
            </div>
          ) : (
            <div className="flex flex-col gap-1.5">
              <p className={hint}>
                {tr("stylize.aiModelLine", { model: ai.model?.name ?? "" })}
                {ai.model?.fitNote ? ` ${ai.model.fitNote}.` : ""}
              </p>
              <div className="flex flex-wrap gap-2">
                <Button variant={shown ? "default" : "primary"} disabled={!source} onClick={() => void render()}>
                  {shown ? tr("stylize.renderAgain") : tr("stylize.renderWithAi")}
                </Button>
                {s.render && (
                  <Button variant="ghost" onClick={dropRender}>
                    {tr("stylize.removeRendering")}
                  </Button>
                )}
              </div>
            </div>
          )}

        </fieldset>
      </div>

      {rendering && (
        <div className="mt-3 flex items-center gap-2">
          <div
            role="progressbar"
            aria-label={tr("stylize.renderingWith", { model: ai?.model?.name ?? "" })}
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={percent ?? undefined}
            className="h-1.5 w-48 overflow-hidden rounded-full bg-[var(--surface-3)]"
          >
            <div className={`h-full bg-[var(--accent)] transition-[width] ${percent === null ? "animate-pulse" : ""}`} style={{ width: `${percent ?? 100}%` }} />
          </div>
          <span className="min-w-0 flex-1 truncate text-[11px] text-[var(--text-dim)]" aria-live="polite">
            {ai?.progress?.message ?? tr("stylize.renderingWith", { model: ai?.model?.name ?? "" })}
          </span>
          <Button onClick={() => ai?.cancel()}>{tr("stylize.stopRendering")}</Button>
        </div>
      )}
      {error && (
        <p role="alert" className="mt-3 text-[11px] font-medium leading-snug text-[var(--danger)]">
          {error}
        </p>
      )}

      <div className="mt-4 flex items-center justify-end gap-2">
        <span className="mr-auto text-[11px] text-[var(--text-dim)]">{styleName(s.style)}</span>
        <ResetToDefaults
          // The chosen style's own starting values: the style itself stays chosen.
          atDefaults={rendering || sameSettings({ strength: s.strength, simplify: s.simplify, texture: s.texture, scale: s.scale, preserveColor: s.preserveColor }, lookDefaults)}
          onReset={() => update(lookDefaults)}
          hint={tr("stylize.backToTheStylesOwnSettings")}
        />
        <Button onClick={onCancel} disabled={rendering}>
          {tr("common.cancel")}
        </Button>
        {/* Without a preview (a layer this browser can't read) the settings still apply: the filter is drawn from them. */}
        <Button variant="primary" disabled={rendering} onClick={() => onOk(sRef.current, { limit, output })}>
          {tr("common.ok")}
        </Button>
      </div>
    </Modal>
  );
};

export default StyleTransfer;
