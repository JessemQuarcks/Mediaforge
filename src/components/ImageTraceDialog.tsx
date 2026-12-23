import { useEffect, useMemo, useRef, useState } from "react";
import { Modal } from "./Dialogs";
import { Button, SegmentedControl, Select, Slider, Toggle } from "./controls";
import type { Pixels } from "../lib/filters/noise";
import { isCancelled, runJob } from "../lib/jobs";
import { pathD } from "../lib/paths/bezier";
import { encodeRgbaPng } from "../lib/selection/pixels";
import type { ApplyOptions, TraceOutput } from "../lib/trace/apply";
import type { TraceLayer, TraceMode, TraceResult, TraceSettings } from "../lib/trace/trace";
import { DEFAULT_TRACE, TRACE_LIMITS, TRACE_PRESETS, sanitizeTrace } from "../lib/trace/trace";
import { formatCount } from "../i18n/format";
import { tr } from "../i18n";
import { ResetToDefaults } from "./ResetToDefaults";
import { sameSettings } from "../lib/sameSettings";

export const TRACE_SETTINGS_KEY = "label-number-generator:trace:v1";

interface Stored {
  settings: TraceSettings;
  output: TraceOutput;
  keepOriginal: boolean;
}

const loadStored = (): Stored => {
  let raw: Record<string, unknown> = {};
  try {
    const parsed: unknown = JSON.parse(localStorage.getItem(TRACE_SETTINGS_KEY) ?? "null");
    if (parsed && typeof parsed === "object") raw = parsed as Record<string, unknown>;
  } catch {
    // Remembering the settings is a convenience only.
  }
  return {
    settings: sanitizeTrace(raw.settings),
    output: raw.output === "paths" ? "paths" : "shapes",
    keepOriginal: typeof raw.keepOriginal === "boolean" ? raw.keepOriginal : true,
  };
};

const PRESET_LABELS: Record<string, string> = {
  get logo() { return tr("imageTrace.presetLogo"); },
  get lineArt() { return tr("imageTrace.presetLineArt"); },
  get silhouette() { return tr("imageTrace.presetSilhouette"); },
  get colors3() { return tr("imageTrace.presetColors3"); },
  get colors6() { return tr("imageTrace.presetColors6"); },
  get colors16() { return tr("imageTrace.presetColors16"); },
  get grays() { return tr("imageTrace.presetGrays"); },
};

/** The preset these settings are, if they are one exactly. */
const presetOf = (s: TraceSettings): string =>
  TRACE_PRESETS.find((p) => (Object.keys(p.settings) as (keyof TraceSettings)[]).every((k) => p.settings[k] === s[k]))?.id ?? "";

type View = "result" | "outlines" | "source";

/** A grey checkerboard: what shows through is transparent. */
const CHECKER = {
  backgroundColor: "#ffffff",
  backgroundImage: "repeating-conic-gradient(#d9dce1 0% 25%, transparent 0% 50%)",
  backgroundSize: "16px 16px",
};

/** Past this many anchor points a design gets heavy to draw and to save. */
const MANY_ANCHORS = 12_000;

type TraceState = { status: "working" } | { status: "done"; result: TraceResult } | { status: "failed" };

export interface ImageTraceDialogProps {
  /** The layer being traced, by name. */
  name: string;
  /** Its pixels. Undefined while they are being read; null where this browser can't read them. */
  source: Pixels | null | undefined;
  /** OK: the colours of the result that were kept, as they were recoloured. */
  onApply: (layers: TraceLayer[], options: ApplyOptions) => void;
  onClose: () => void;
}

/**
 * Image ▸ Image Trace… — a picture turned into vector shapes. The preview is
 * the trace itself, redone as the settings change, so what OK puts on the
 * label is exactly what is shown.
 */
const ImageTraceDialog = ({ name, source, onApply, onClose }: ImageTraceDialogProps) => {
  const [stored] = useState(loadStored);
  const [settings, setSettings] = useState<TraceSettings>(stored.settings);
  const [output, setOutput] = useState<TraceOutput>(stored.output);
  const [keepOriginal, setKeepOriginal] = useState(stored.keepOriginal);
  const [view, setView] = useState<View>("result");
  const [zoom, setZoom] = useState(1);
  const [state, setState] = useState<TraceState>({ status: "working" });
  /** Colours of the result the user changed, and ones they left out — by the colour the trace gave. */
  const [recolor, setRecolor] = useState<Record<string, string>>({});
  const [left, setLeft] = useState<string[]>([]);
  const patch = (next: Partial<TraceSettings>) => setSettings((prev) => ({ ...prev, ...next }));

  useEffect(() => {
    try {
      localStorage.setItem(TRACE_SETTINGS_KEY, JSON.stringify({ settings, output, keepOriginal }));
    } catch {
      // Remembering the settings is a convenience only.
    }
  }, [settings, output, keepOriginal]);

  /* ---------- the trace ---------- */

  // The last finished trace stays up while the next one is worked out.
  const last = useRef<TraceResult | null>(null);
  useEffect(() => {
    if (!source) return;
    setState({ status: "working" });
    const stop = new AbortController();
    // A slider being dragged asks many times; only where it comes to rest is traced.
    const timer = window.setTimeout(() => {
      runJob("trace", { img: source, settings }, { priority: "interactive", signal: stop.signal }).then(
        (result) => {
          if (stop.signal.aborted) return;
          last.current = result;
          setState({ status: "done", result });
        },
        (error: unknown) => {
          if (stop.signal.aborted || isCancelled(error)) return;
          setState({ status: "failed" });
        }
      );
    }, 120);
    return () => {
      stop.abort();
      window.clearTimeout(timer);
    };
  }, [source, settings]);

  const result = state.status === "done" ? state.result : last.current;
  const working = state.status === "working";
  /** The result as it will be applied: recoloured, and without the colours left out. */
  const layers = useMemo(
    () => (result?.layers ?? []).filter((l) => !left.includes(l.color)).map((l) => ({ ...l, color: recolor[l.color] ?? l.color })),
    [result, recolor, left]
  );
  const anchors = layers.reduce((sum, l) => sum + l.anchors, 0);
  const paths = layers.reduce((sum, l) => sum + l.path.subpaths.length, 0);

  const sourceUrl = useMemo(() => (source ? encodeRgbaPng(source) : ""), [source]);
  const W = source?.width ?? 1;
  const H = source?.height ?? 1;
  const drawn = useMemo(() => layers.map((l) => ({ color: l.color, d: pathD(l.path, (p) => ({ x: p.x * W, y: p.y * H })) })), [layers, W, H]);

  const multi = settings.mode !== "blackWhite";
  const preset = presetOf(settings);
  const canApply = !!source && state.status === "done" && layers.length > 0;

  return (
    <Modal title={tr("imageTrace.imageTraceName", { name })} onClose={onClose} width="62rem">
      <div className="flex gap-5">
        {/* ---------- Settings ---------- */}
        <div className="flex max-h-[34rem] w-[19rem] shrink-0 flex-col gap-3.5 overflow-y-auto pr-1">
          <Select
            label={tr("imageTrace.preset")}
            value={preset}
            options={[...(preset ? [] : [{ label: tr("imageTrace.custom"), value: "" }]), ...TRACE_PRESETS.map((p) => ({ label: PRESET_LABELS[p.id], value: p.id }))]}
            onChange={(id) => {
              const p = TRACE_PRESETS.find((x) => x.id === id);
              if (p) patch(p.settings);
            }}
          />
          <SegmentedControl<TraceMode>
            label={tr("imageTrace.mode")}
            value={settings.mode}
            options={[
              { label: tr("imageTrace.modeBlackWhite"), value: "blackWhite", title: tr("imageTrace.modeBlackWhiteHint") },
              { label: tr("imageTrace.modeGrays"), value: "grayscale", title: tr("imageTrace.modeGraysHint") },
              { label: tr("imageTrace.modeColor"), value: "color", title: tr("imageTrace.modeColorHint") },
            ]}
            onChange={(mode) => patch({ mode, ...(mode === "blackWhite" ? { ignoreWhite: true } : {}) })}
          />
          {multi ? (
            <Slider
              label={settings.mode === "color" ? tr("imageTrace.colours") : tr("imageTrace.grays")}
              value={settings.colors}
              min={TRACE_LIMITS.colors.min}
              max={TRACE_LIMITS.colors.max}
              step={1}
              resetTo={DEFAULT_TRACE.colors}
              onChange={(colors) => patch({ colors: Math.round(colors) })}
            />
          ) : (
            <>
              <Slider label={tr("imageTrace.threshold")} value={settings.threshold} min={1} max={255} step={1} resetTo={128} onChange={(threshold) => patch({ threshold: Math.round(threshold) })} />
              <Toggle label={tr("imageTrace.invert")} checked={settings.invert} onChange={(invert) => patch({ invert })} />
            </>
          )}

          <div className="flex flex-col gap-3 border-t border-[var(--border)] pt-3">
            <Slider label={tr("imageTrace.detail")} value={settings.detail} min={0} max={100} step={1} resetTo={DEFAULT_TRACE.detail} onChange={(detail) => patch({ detail: Math.round(detail) })} />
            <Slider label={tr("imageTrace.smoothing")} value={settings.smoothing} min={0} max={100} step={1} resetTo={DEFAULT_TRACE.smoothing} onChange={(smoothing) => patch({ smoothing: Math.round(smoothing) })} />
            <Slider label={tr("imageTrace.corners")} value={settings.corners} min={0} max={100} step={1} resetTo={DEFAULT_TRACE.corners} onChange={(corners) => patch({ corners: Math.round(corners) })} />
            <Slider
              label={tr("imageTrace.noise")}
              value={settings.noise}
              min={TRACE_LIMITS.noise.min}
              max={TRACE_LIMITS.noise.max}
              step={1}
              // i18n-ignore — a unit, the same in every language
              suffix=" px²"
              resetTo={DEFAULT_TRACE.noise}
              onChange={(noise) => patch({ noise: Math.round(noise) })}
            />
            <p className="text-[11px] leading-snug text-[var(--text-faint)]">{tr("imageTrace.aboutTheSliders")}</p>
          </div>

          <div className="flex flex-col gap-2.5 border-t border-[var(--border)] pt-3">
            <Toggle label={tr("imageTrace.ignoreWhite")} checked={settings.ignoreWhite} onChange={(ignoreWhite) => patch({ ignoreWhite })} />
            {(multi || !settings.ignoreWhite) && <Toggle label={tr("imageTrace.stackColours")} checked={settings.stacked} onChange={(stacked) => patch({ stacked })} />}
            <SegmentedControl<TraceOutput>
              label={tr("imageTrace.output")}
              value={output}
              options={[
                { label: tr("imageTrace.outputShapes"), value: "shapes", title: tr("imageTrace.outputShapesHint") },
                { label: tr("imageTrace.outputPaths"), value: "paths", title: tr("imageTrace.outputPathsHint") },
              ]}
              onChange={setOutput}
            />
            {output === "shapes" && <Toggle label={tr("imageTrace.keepTheOriginalHidden")} checked={keepOriginal} onChange={setKeepOriginal} />}
            <p className="text-[11px] leading-snug text-[var(--text-faint)]">
              {output === "shapes" ? tr("imageTrace.aboutShapes", { keepOriginal }) : tr("imageTrace.aboutPaths")}
            </p>
          </div>
        </div>

        {/* ---------- Preview ---------- */}
        <div className="flex min-w-0 flex-1 flex-col gap-3">
          <div className="flex items-center gap-3">
            <div role="group" aria-label={tr("imageTrace.view")} className="flex gap-0.5 rounded-[var(--radius)] border border-[var(--border)] bg-[var(--surface-2)] p-0.5">
              {(["result", "outlines", "source"] as const).map((v) => (
                <button
                  key={v}
                  type="button"
                  aria-pressed={view === v}
                  onClick={() => setView(v)}
                  className={`rounded-[calc(var(--radius)-2px)] px-2.5 py-1 text-[11px] font-medium ${view === v ? "bg-[var(--accent)] text-[var(--accent-text)]" : "text-[var(--text-dim)] hover:text-[var(--text)]"}`}
                >
                  {v === "result" ? tr("imageTrace.viewResult") : v === "outlines" ? tr("imageTrace.viewOutlines") : tr("imageTrace.viewSource")}
                </button>
              ))}
            </div>
            <div role="group" aria-label={tr("common.zoom")} className="flex gap-0.5">
              {[1, 2, 4].map((z) => (
                <button
                  key={z}
                  type="button"
                  aria-pressed={zoom === z}
                  onClick={() => setZoom(z)}
                  className={`rounded-[5px] px-2 py-1 text-[11px] ${zoom === z ? "bg-[var(--surface-3)] text-[var(--text)]" : "text-[var(--text-faint)] hover:text-[var(--text)]"}`}
                >
                  {z === 1 ? tr("imageTrace.fit") : `${z}×`}
                </button>
              ))}
            </div>
            {working && source && (
              <span role="status" className="ml-auto flex items-center gap-1.5 text-[11px] text-[var(--text-dim)]">
                <span aria-hidden="true" className="ai-spinner" /> {tr("imageTrace.tracing")}
              </span>
            )}
          </div>

          <div className="h-[24rem] overflow-auto rounded-[var(--radius)] border border-[var(--border)]" style={CHECKER}>
            {source ? (
              <svg
                role="img"
                aria-label={tr("imageTrace.previewOfTheTrace")}
                data-testid="trace-preview"
                viewBox={`0 0 ${W} ${H}`}
                style={{ display: "block", width: `${zoom * 100}%`, height: `${zoom * 100}%`, opacity: working && view !== "source" ? 0.75 : 1 }}
              >
                {view !== "result" && sourceUrl && <image href={sourceUrl} x={0} y={0} width={W} height={H} opacity={view === "outlines" ? 0.3 : 1} preserveAspectRatio="none" />}
                {view === "result" && drawn.map((l, i) => <path key={i} d={l.d} fill={l.color} fillRule="evenodd" />)}
                {view === "outlines" &&
                  drawn.map((l, i) => <path key={i} d={l.d} fill="none" stroke="#0a84ff" strokeWidth={1.25} vectorEffect="non-scaling-stroke" />)}
              </svg>
            ) : (
              <div className="flex h-full items-center justify-center">
                <span className="rounded bg-white/85 px-2 py-1 text-[11px] text-neutral-700">{source === null ? tr("imageTrace.cantReadThisLayersPixels") : tr("imageTrace.readingTheLayer")}</span>
              </div>
            )}
          </div>

          {/* The colours of the result: each can be changed, or left out. */}
          {!!result?.layers.length && (
            <div role="group" aria-label={tr("imageTrace.coloursOfTheResult")} className="flex flex-wrap items-center gap-1.5">
              {result.layers.map((l) => {
                const out = left.includes(l.color);
                const shown = recolor[l.color] ?? l.color;
                return (
                  <span key={l.color} className={`flex items-center gap-1 rounded-[6px] border border-[var(--border)] bg-[var(--surface-2)] py-0.5 pl-1 pr-1.5 ${out ? "opacity-50" : ""}`}>
                    <label className="relative h-5 w-5 cursor-pointer overflow-hidden rounded-[4px] border border-[var(--border-strong)]" style={{ background: shown }} title={tr("imageTrace.changeThisColour")}>
                      <input
                        type="color"
                        aria-label={tr("imageTrace.colourColor", { color: l.color.toUpperCase() })}
                        className="sr-only"
                        value={shown}
                        onChange={(e) => setRecolor((m) => ({ ...m, [l.color]: e.target.value }))}
                      />
                    </label>
                    <label className="flex cursor-pointer items-center gap-1 text-[10.5px] tabular-nums text-[var(--text-dim)]" title={tr("imageTrace.includeThisColour")}>
                      <input
                        type="checkbox"
                        aria-label={tr("imageTrace.includeColor", { color: l.color.toUpperCase() })}
                        checked={!out}
                        onChange={(e) => setLeft((list) => (e.target.checked ? list.filter((c) => c !== l.color) : [...list, l.color]))}
                      />
                      {Math.max(1, Math.round(l.share * 100))}%
                    </label>
                  </span>
                );
              })}
            </div>
          )}

          <p data-testid="trace-stats" aria-live="polite" className="text-[11px] tabular-nums text-[var(--text-dim)]">
            {!source
              ? ""
              : !result
                ? tr("imageTrace.tracing")
                : layers.length
                  ? tr("imageTrace.stats", { layers: layers.length, paths: formatCount(paths), anchors: formatCount(anchors), width: W, height: H })
                  : tr("imageTrace.nothingToTrace")}
          </p>
          {(result?.truncated || anchors > MANY_ANCHORS || state.status === "failed") && (
            <p role="alert" className="text-[11px] font-medium leading-snug text-[var(--danger)]">
              {state.status === "failed" ? tr("imageTrace.theTraceFailed") : result?.truncated ? tr("imageTrace.someShapesWereLeftOut") : tr("imageTrace.thatIsALotOfAnchors")}
            </p>
          )}
        </div>
      </div>

      <div className="mt-4 flex items-center justify-end gap-2">
        <span className="mr-auto">
          <ResetToDefaults atDefaults={sameSettings(settings, DEFAULT_TRACE)} onReset={() => setSettings({ ...DEFAULT_TRACE })} />
        </span>
        <Button onClick={onClose}>{tr("common.cancel")}</Button>
        <Button variant="primary" disabled={!canApply} onClick={() => onApply(layers, { output, keepOriginal })}>
          {tr("imageTrace.trace")}
        </Button>
      </div>
    </Modal>
  );
};

export default ImageTraceDialog;
