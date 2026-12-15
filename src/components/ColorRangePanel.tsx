import { useEffect, useMemo, useRef, useState } from "react";
import { Button, Slider, Toggle } from "./controls";
import { Icon } from "./icons";
import type { IconName } from "./icons";
import type { ColorRangeKind, SampleSize } from "../lib/selection/colorRange";
import { COLOR_RANGE_KINDS, isHueKind, isToneKind, maskCoverage, SAMPLE_SIZES, toHex } from "../lib/selection/colorRange";
import type { SelectionMode } from "../lib/selection/mask";
import { context2d } from "../lib/selection/pixels";
import type { Pt } from "../lib/selection/shapes";
import type { ColorRangeSession, Eyedropper, RefineView } from "../lib/selection/useSelection";
import { tr } from "../i18n";

type Patch = Parameters<NonNullable<ColorRangePanelProps["onChange"]>>[0];

export interface ColorRangePanelProps {
  session: ColorRangeSession;
  /** The label's size, mm: the thumbnail's clicks are placed on it. */
  labelMm: { width: number; height: number };
  /** The picture read is every layer (true) or the selected layer alone. */
  sampleAll: boolean;
  onChange: (patch: {
    settings?: Partial<ColorRangeSession["settings"]>;
    combine?: SelectionMode;
    eyedropper?: Eyedropper;
    sampleSize?: SampleSize;
    view?: RefineView;
    opacity?: number;
  }) => void;
  onSample: (point: Pt, mods: { shiftKey: boolean; altKey: boolean }, phase: "start" | "move") => void;
  onRemoveSample: (index: number) => void;
  onCancel: () => void;
  onOk: () => void;
}

const VIEWS: { value: RefineView; label: string }[] = [
  { value: "overlay", get label() { return tr("colorRangePanel.quickMask"); } },
  { value: "bw", get label() { return tr("colorRangePanel.grayscale"); } },
  { value: "black", get label() { return tr("colorRangePanel.blackMatte"); } },
  { value: "white", get label() { return tr("colorRangePanel.whiteMatte"); } },
  { value: "ants", get label() { return tr("colorRangePanel.noneMarchingAnts"); } },
];

const EYEDROPPERS: { value: Eyedropper; label: string; icon: IconName; hint: string }[] = [
  { value: "sample", get label() { return tr("colorRangePanel.pickAColour"); }, icon: "eyedropper", get hint() { return tr("colorRangePanel.clickToPickTheColourSelect"); } },
  { value: "add", get label() { return tr("colorRangePanel.addColours"); }, icon: "eyedropperAdd", get hint() { return tr("colorRangePanel.clickOrDragToAddColours"); } },
  { value: "subtract", get label() { return tr("colorRangePanel.subtractColours"); }, icon: "eyedropperSubtract", get hint() { return tr("colorRangePanel.clickOrDragToTakeColours"); } },
];

const COMBINE: { value: SelectionMode; label: string }[] = [
  { value: "new", get label() { return tr("colorRangePanel.new"); } },
  { value: "add", get label() { return tr("common.add"); } },
  { value: "subtract", get label() { return tr("colorRangePanel.subtract"); } },
  { value: "intersect", get label() { return tr("common.intersect"); } },
];

const selectClass =
  "rounded-[var(--radius)] border border-[var(--border)] bg-[var(--surface-2)] px-2 py-1 text-[11.5px] text-[var(--text)]";
const heading = "text-[10px] font-semibold uppercase tracking-[0.07em] text-[var(--text-faint)]";

/** The panel's own preview: the result as a mask (white is selected), or the picture. Click it to sample, as on the canvas. */
const Thumbnail = ({
  session,
  showImage,
  labelMm,
  onSample,
}: {
  session: ColorRangeSession;
  showImage: boolean;
  labelMm: { width: number; height: number };
  onSample: ColorRangePanelProps["onSample"];
}) => {
  const ref = useRef<HTMLCanvasElement>(null);
  const { preview, image } = session;
  useEffect(() => {
    const canvas = ref.current;
    const ctx = canvas ? context2d(canvas) : null;
    if (!ctx) return;
    const out = ctx.createImageData(preview.width, preview.height);
    const d = out.data;
    if (showImage) d.set(image.data);
    else {
      const s = preview.data;
      for (let i = 0; i < s.length; i += 1) {
        d[i * 4] = d[i * 4 + 1] = d[i * 4 + 2] = s[i];
        d[i * 4 + 3] = 255;
      }
    }
    ctx.putImageData(out, 0, 0);
  }, [preview, image, showImage]);

  const toMm = (e: { clientX: number; clientY: number; currentTarget: Element } | PointerEvent, el: Element): Pt => {
    const r = el.getBoundingClientRect();
    return {
      x: r.width ? ((e.clientX - r.left) / r.width) * labelMm.width : 0,
      y: r.height ? ((e.clientY - r.top) / r.height) * labelMm.height : 0,
    };
  };

  return (
    <canvas
      ref={ref}
      width={preview.width}
      height={preview.height}
      role="img"
      aria-label={showImage ? tr("colorRangePanel.thePictureBeingRead") : tr("colorRangePanel.previewOfTheSelectionWhiteIs")}
      data-testid="color-range-thumbnail"
      className="block w-full rounded-[var(--radius)] border border-[var(--border)] bg-black"
      style={{ aspectRatio: `${preview.width} / ${preview.height}`, cursor: "crosshair", touchAction: "none" }}
      onPointerDown={(e) => {
        const el = e.currentTarget;
        const mods = { shiftKey: e.shiftKey, altKey: e.altKey };
        onSample(toMm(e, el), mods, "start");
        const move = (m: PointerEvent) => onSample(toMm(m, el), mods, "move");
        const up = () => {
          window.removeEventListener("pointermove", move);
          window.removeEventListener("pointerup", up);
        };
        window.addEventListener("pointermove", move);
        window.addEventListener("pointerup", up);
      }}
    />
  );
};

/**
 * Select ▸ Color Range: pick colours on the canvas (or in the thumbnail) and
 * everything like them is selected — or pick a family of colours or a range
 * of tones. The result shows on the canvas and in the thumbnail as the
 * settings change; OK makes it the selection.
 */
export const ColorRangePanel = ({ session, labelMm, sampleAll, onChange, onSample, onRemoveSample, onCancel, onOk }: ColorRangePanelProps) => {
  const [showImage, setShowImage] = useState(false);
  const s = session.settings;
  const sampled = s.kind === "sampled";
  const tone = isToneKind(s.kind);
  const coverage = useMemo(() => Math.round(maskCoverage(session.preview.data) * 100), [session.preview]);
  const hasPicks = s.samples.some((x) => !x.subtract);
  const patch = (p: Patch) => onChange(p);

  return (
    <section
      role="dialog"
      aria-label={tr("common.colorRange")}
      className="absolute right-3 top-3 z-40 flex max-h-[calc(100%-1.5rem)] w-72 flex-col overflow-hidden rounded-[calc(var(--radius)+2px)] border border-[var(--border)] bg-[var(--surface)] shadow-2xl"
    >
      <header className="flex items-center gap-2 border-b border-[var(--border)] px-3 py-2">
        <Icon name="colorRange" size={13} />
        <h2 className="text-[12px] font-semibold">{tr("common.colorRange")}</h2>
        <span className="ml-auto text-[10.5px] text-[var(--text-faint)]">{sampleAll ? tr("common.allLayers") : tr("colorRangePanel.selectedLayer")}</span>
      </header>

      <div className="flex flex-col gap-3 overflow-y-auto p-3">
        <label className="flex flex-col gap-1 text-[11px] font-medium text-[var(--text-dim)]">
          {tr("common.select")}
          <select value={s.kind} onChange={(e) => patch({ settings: { kind: e.target.value as ColorRangeKind } })} className={selectClass}>
            {COLOR_RANGE_KINDS.map((k) => (
              <option key={k.value} value={k.value}>
                {k.label}
              </option>
            ))}
          </select>
        </label>

        <div className="flex items-center gap-1.5">
          <div role="radiogroup" aria-label={tr("colorRangePanel.eyedropper")} className="flex gap-0.5 rounded-[var(--radius)] bg-[var(--surface-2)] p-0.5">
            {EYEDROPPERS.map((t) => (
              <button
                key={t.value}
                type="button"
                role="radio"
                aria-checked={session.eyedropper === t.value}
                aria-label={t.label}
                title={t.hint}
                onClick={() => patch({ eyedropper: t.value })}
                className={`flex h-6 w-7 items-center justify-center rounded-[5px] ${
                  session.eyedropper === t.value ? "bg-[var(--accent)] text-[var(--accent-text)]" : "text-[var(--text-dim)] hover:text-[var(--text)]"
                }`}
              >
                <Icon name={t.icon} size={13} />
              </button>
            ))}
          </div>
          <select
            aria-label={tr("colorRangePanel.sampleSize")}
            value={session.sampleSize}
            onChange={(e) => patch({ sampleSize: Number(e.target.value) as SampleSize })}
            className={`${selectClass} min-w-0 flex-1`}
          >
            {SAMPLE_SIZES.map((z) => (
              <option key={z.value} value={z.value}>
                {z.label}
              </option>
            ))}
          </select>
        </div>

        {sampled ? (
          <div className="flex flex-col gap-1.5">
            {s.samples.length === 0 ? (
              <p className="text-[11px] leading-snug text-[var(--text-faint)]">
                {tr("colorRangePanel.clickTheCanvasOrPreviewBelow")}
              </p>
            ) : (
              <ul aria-label={tr("colorRangePanel.sampledColours")} className="flex flex-wrap gap-1">
                {s.samples.map((x, i) => {
                  const hex = toHex(x.rgb);
                  return (
                    <li key={`${i}-${hex}`}>
                      <button
                        type="button"
                        aria-label={tr("colorRangePanel.removeSubtractedColourHexSampled", { subtract: x.subtract, hex })}
                        title={tr("colorRangePanel.takenOutHexClickToRemove", { subtract: x.subtract, hex })}
                        onClick={() => onRemoveSample(i)}
                        className="group relative flex h-6 w-6 items-center justify-center rounded-[5px] border border-[var(--border-strong)]"
                        style={{ background: hex }}
                      >
                        <span
                          aria-hidden="true"
                          className={`absolute -right-1 -top-1 flex h-3 w-3 items-center justify-center rounded-full text-[9px] font-bold leading-none text-white ${
                            x.subtract ? "bg-[var(--danger)]" : "bg-[var(--accent)]"
                          }`}
                        >
                          {x.subtract ? "−" : "+"}
                        </span>
                        <span aria-hidden="true" className="hidden text-[11px] font-bold text-white mix-blend-difference group-hover:block">
                          ×
                        </span>
                      </button>
                    </li>
                  );
                })}
              </ul>
            )}
          </div>
        ) : (
          <p className="text-[11px] leading-snug text-[var(--text-faint)]">
            {tr("colorRangePanel.selectsByHueMoreStronglyThe", { tone: isHueKind(s.kind) ? "" : tone, kind: isHueKind(s.kind) })}
          </p>
        )}

        {sampled && (
          <>
            <Slider label={tr("common.tolerance")} value={s.tolerance} min={0} max={100} step={1} resetTo={10} onChange={(tolerance) => patch({ settings: { tolerance } })} />
            <Slider label={tr("colorRangePanel.fuzziness")} value={s.fuzziness} min={0} max={200} step={1} resetTo={40} onChange={(fuzziness) => patch({ settings: { fuzziness } })} />
            <Toggle label={tr("colorRangePanel.localizedColorClusters")} checked={s.localized} onChange={(localized) => patch({ settings: { localized } })} />
            {s.localized && <Slider label={tr("common.range")} value={s.range} min={1} max={100} step={1} suffix="%" resetTo={30} onChange={(range) => patch({ settings: { range } })} />}
          </>
        )}
        {tone && (
          <>
            <Slider label={tr("colorRangePanel.shadowsUpTo")} value={s.shadows} min={0} max={255} step={1} resetTo={65} onChange={(shadows) => patch({ settings: { shadows } })} />
            <Slider label={tr("colorRangePanel.highlightsFrom")} value={s.highlights} min={0} max={255} step={1} resetTo={190} onChange={(highlights) => patch({ settings: { highlights } })} />
          </>
        )}
        {(tone || s.kind === "skin") && (
          <Slider label={tr("colorRangePanel.fuzziness")} value={s.fuzziness} min={0} max={200} step={1} resetTo={40} onChange={(fuzziness) => patch({ settings: { fuzziness } })} />
        )}
        <Toggle label={tr("common.invert")} checked={s.invert} onChange={(invert) => patch({ settings: { invert } })} />

        <div className="flex flex-col gap-1.5">
          <div className="flex items-center justify-between">
            <h3 className={heading}>{tr("common.preview")}</h3>
            <div role="radiogroup" aria-label={tr("colorRangePanel.previewShows")} className="flex gap-0.5 text-[10.5px]">
              {(
                [
                  ["selection", tr("colorRangePanel.selection")],
                  ["image", tr("colorRangePanel.image")],
                ] as const
              ).map(([which, label]) => (
                <button
                  key={which}
                  type="button"
                  role="radio"
                  aria-checked={showImage === (which === "image")}
                  onClick={() => setShowImage(which === "image")}
                  className={`rounded-[4px] px-1.5 py-0.5 ${showImage === (which === "image") ? "bg-[var(--surface-3)] text-[var(--text)]" : "text-[var(--text-faint)] hover:text-[var(--text)]"}`}
                >
                  {label}
                </button>
              ))}
            </div>
          </div>
          <Thumbnail session={session} showImage={showImage} labelMm={labelMm} onSample={onSample} />
          <p role="status" aria-label={tr("colorRangePanel.selectedShare")} className="text-[10.5px] tabular-nums text-[var(--text-faint)]">
            {sampled && !hasPicks ? tr("colorRangePanel.nothingPickedYet") : tr("colorRangePanel.coverageOfTheLabelSelectedWith", { coverage, base: !!(session.base && session.combine !== "new") })}
          </p>
        </div>

        <label className="flex flex-col gap-1 text-[11px] font-medium text-[var(--text-dim)]">
          {tr("colorRangePanel.selectionPreviewOnTheCanvas")}
          <select value={session.view} onChange={(e) => patch({ view: e.target.value as RefineView })} className={selectClass}>
            {VIEWS.map((v) => (
              <option key={v.value} value={v.value}>
                {v.label}
              </option>
            ))}
          </select>
        </label>
        {(session.view === "overlay" || session.view === "black" || session.view === "white") && (
          <Slider label={tr("common.opacity")} value={session.opacity} min={0} max={100} suffix="%" resetTo={50} onChange={(opacity) => patch({ opacity })} />
        )}

        {session.base && (
          <div className="flex flex-col gap-1">
            <h3 className={heading}>{tr("colorRangePanel.withTheCurrentSelection")}</h3>
            <div role="radiogroup" aria-label={tr("colorRangePanel.withTheCurrentSelection")} className="grid grid-cols-4 gap-0.5 rounded-[var(--radius)] bg-[var(--surface-2)] p-0.5">
              {COMBINE.map((m) => (
                <button
                  key={m.value}
                  type="button"
                  role="radio"
                  aria-checked={session.combine === m.value}
                  onClick={() => patch({ combine: m.value })}
                  className={`rounded-[5px] py-1 text-[11px] ${
                    session.combine === m.value ? "bg-[var(--accent)] text-[var(--accent-text)]" : "text-[var(--text-dim)] hover:text-[var(--text)]"
                  }`}
                >
                  {m.label}
                </button>
              ))}
            </div>
          </div>
        )}
      </div>

      <footer className="flex items-center gap-2 border-t border-[var(--border)] px-3 py-2">
        <Button
          variant="ghost"
          onClick={() => patch({ settings: { samples: [], tolerance: 10, fuzziness: 40, localized: false, range: 30, invert: false } })}
          title={tr("colorRangePanel.forgetThePickedColoursAndPut")}
        >
          {tr("common.reset")}
        </Button>
        <span className="flex-1" />
        <Button onClick={onCancel} title={tr("colorRangePanel.leaveTheSelectionAsItWas")}>
          {tr("common.cancel")}
        </Button>
        <Button variant="primary" onClick={onOk} title={tr("colorRangePanel.makeThisTheSelectionEnter")}>
          OK
        </Button>
      </footer>
    </section>
  );
};
