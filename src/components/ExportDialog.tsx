import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Modal } from "./Dialogs";
import { Button, NumberInput, Select, Slider, Toggle } from "./controls";
import { hasAnnotations } from "../lib/annotations/model";
import { PAGE_MARGIN, PAPERS } from "../lib/printData";
import { INTENT_LABELS } from "../lib/color/condition";
import { WORKING_SPACE_NAME } from "../lib/color/srgbProfile";
import type { ExportJob, ExportSettings, ExportSource } from "../lib/export/plan";
import {
  DPI_PRESETS,
  EXPORT_SETTINGS_KEY,
  FORMATS,
  MAX_DPI,
  MIN_DPI,
  PRINT_DPI,
  dpiToScale,
  exportNames,
  exportSize,
  exportTitle,
  exportsCmyk,
  formatBytes,
  hasAlpha,
  hasSlices,
  isLossy,
  paperOf,
  sanitizeSettings,
  scaleToDpi,
  selectionKind,
  sheetLabels,
  sheetPlan,
  sizeProblem,
} from "../lib/export/plan";
import type { Estimate, ExportProgress } from "../lib/export/render";
import { ExportError, clearSamples, estimateExport, isAbort, runExport, saveBlob, supportsWebp } from "../lib/export/render";
import { tr, trRich } from "../i18n";


const loadSettings = (): ExportSettings => {
  try {
    return sanitizeSettings(JSON.parse(localStorage.getItem(EXPORT_SETTINGS_KEY) ?? "null"));
  } catch {
    return sanitizeSettings(null);
  }
};

const round = (n: number, places: number) => Math.round(n * 10 ** places) / 10 ** places;

/** A grey checkerboard: what shows through is transparent in the file. */
const CHECKER = {
  backgroundColor: "#ffffff",
  backgroundImage: "repeating-conic-gradient(#d9dce1 0% 25%, transparent 0% 50%)",
  backgroundSize: "16px 16px",
};

const SourceOption = ({
  title,
  detail,
  checked,
  disabled,
  onSelect,
}: {
  title: string;
  detail: string;
  checked: boolean;
  disabled?: boolean;
  onSelect: () => void;
}) => (
  <button
    type="button"
    role="radio"
    aria-checked={checked}
    aria-label={title}
    disabled={disabled}
    onClick={onSelect}
    className={`flex flex-col gap-0.5 rounded-[var(--radius)] border px-2.5 py-1.5 text-left transition-colors disabled:cursor-not-allowed disabled:opacity-45 ${
      checked
        ? "border-[var(--accent)] bg-[var(--accent-soft)]"
        : "border-[var(--border)] bg-[var(--surface-2)] enabled:hover:border-[var(--border-strong)]"
    }`}
  >
    <span className="text-[11px] font-semibold text-[var(--text)]">{title}</span>
    <span className="text-[11px] leading-snug text-[var(--text-dim)]">{detail}</span>
  </button>
);

type EstimateState =
  | { status: "working" }
  | { status: "done"; estimate: Estimate }
  | { status: "failed"; message: string };

/**
 * File ▸ Export image or PDF… — the flattened label, the selection or the
 * whole print sheet, as PNG, JPEG, WebP or PDF, at a resolution given as DPI
 * or as a scale (two ways of saying one number: 100 % is 96 DPI).
 *
 * The size shown is measured, not looked up: the export is drawn small and
 * encoded with these very settings, and the preview is that picture.
 */
const ExportDialog = ({
  job,
  onClose,
  notify,
  initialSource,
}: {
  job: ExportJob;
  onClose: () => void;
  notify: (tone: "info" | "error", message: string) => void;
  /** What to export, when the dialog is opened for one thing (Export slices…); otherwise what was used last. */
  initialSource?: ExportSource;
}) => {
  const selected = selectionKind(job);
  const sliceCount = job.design.slices?.length ?? 0;
  const [settings, setSettings] = useState<ExportSettings>(() => {
    const stored = loadSettings();
    const format = stored.format === "webp" && !supportsWebp() ? "png" : stored.format;
    // A quick export is of its layer, whatever was exported last.
    const wanted = job.only ? "selection" : initialSource ?? stored.source;
    // What isn't there to export (no selection, no slices) falls back to the whole label.
    const source = (wanted === "selection" && !selected) || (wanted === "slices" && !hasSlices(job.design)) ? "composite" : wanted;
    // A design given a resolution (Image Size) exports at it to begin with: its pixel dimensions are what the dialog said.
    const dpi = job.design.resolution ?? stored.dpi;
    return { ...stored, format, source, dpi };
  });
  const patch = (next: Partial<ExportSettings>) => setSettings((prev) => ({ ...prev, ...next }));
  useEffect(() => {
    try {
      // A quick export leaves "what to export" as File ▸ Export last had it; the rest is remembered as usual.
      const kept = job.only ? { ...settings, source: loadSettings().source } : settings;
      localStorage.setItem(EXPORT_SETTINGS_KEY, JSON.stringify(kept));
    } catch {
      // Remembering the settings is a convenience only.
    }
  }, [settings, job.only]);

  const { format, source, dpi, quality, transparent } = settings;
  // The CMYK print condition a PDF can be converted to, if Proof Setup has one chosen; and whether this export is.
  const press = job.color?.condition.space === "cmyk" ? job.color : null;
  const process = exportsCmyk(job, settings);
  const paper = paperOf(settings);
  const run = useMemo(() => sheetLabels(job.design, job.print), [job.design, job.print]);
  const plan = sheetPlan(job.design, job.print.gap, paper, run.length);
  // Nothing selected any more (the dialog was opened on "Selection"): the size is simply unknown.
  const size = useMemo(() => exportSize(job, settings), [job, settings]);
  const problem = size ? sizeProblem(job, settings, size) : null;
  const title = exportTitle(job);
  const names = exportNames(title.name, settings, size?.pages ?? 1, size?.pieces?.map((p) => p.label), title.own);

  /* ---------- the estimate ---------- */

  const [estimate, setEstimate] = useState<EstimateState>({ status: "working" });
  const [exporting, setExporting] = useState<ExportProgress | null>(null);
  const [error, setError] = useState<string | null>(null);
  const previewUrl = useRef<string | null>(null);
  const showPreview = useCallback((url: string | null) => {
    if (previewUrl.current) URL.revokeObjectURL(previewUrl.current);
    previewUrl.current = url;
  }, []);

  const blocked = !size || !!problem;
  useEffect(() => {
    if (blocked) return;
    setEstimate({ status: "working" });
    const abort = new AbortController();
    // A slider being dragged asks many times; only where it comes to rest is measured.
    const timer = window.setTimeout(() => {
      estimateExport(job, settings, abort.signal).then(
        (result) => {
          if (abort.signal.aborted) {
            if (result?.preview) URL.revokeObjectURL(result.preview);
            return;
          }
          if (!result) return setEstimate({ status: "failed", message: tr("exportDialog.nothingIsSelected") });
          showPreview(result.preview);
          setEstimate({ status: "done", estimate: result });
        },
        (e) => {
          if (abort.signal.aborted || isAbort(e)) return;
          showPreview(null);
          setEstimate({ status: "failed", message: e instanceof ExportError ? e.message : tr("exportDialog.theSizeCouldNotBeWorked") });
        }
      );
    }, 250);
    return () => {
      abort.abort();
      window.clearTimeout(timer);
    };
  }, [job, settings, blocked, showPreview]);

  const exportAbort = useRef<AbortController | null>(null);
  useEffect(
    () => () => {
      exportAbort.current?.abort();
      showPreview(null);
      clearSamples();
    },
    [showPreview]
  );

  /* ---------- export ---------- */

  const start = async () => {
    if (blocked || exporting) return;
    const abort = new AbortController();
    exportAbort.current = abort;
    setError(null);
    setExporting({ done: 0, total: 1 });
    try {
      const result = await runExport(job, settings, { signal: abort.signal, onProgress: setExporting });
      if (abort.signal.aborted) return;
      saveBlob(result.blob, result.filename);
      notify("info", tr("exportDialog.exportedFilenameSize", { filename: result.filename, size: formatBytes(result.blob.size) }));
      onClose();
    } catch (e) {
      if (abort.signal.aborted || isAbort(e)) return;
      setError(e instanceof ExportError ? e.message : "The export failed. Try a lower resolution.");
      setExporting(null);
    }
  };

  // Esc, the backdrop and Cancel: stop an export that is running, otherwise close.
  // Kept the same function throughout, so the modal never re-takes the focus mid-typing.
  const live = useRef({ onClose, exporting: !!exporting });
  live.current = { onClose, exporting: !!exporting };
  const cancel = useCallback(() => {
    if (!live.current.exporting) return live.current.onClose();
    exportAbort.current?.abort();
    setExporting(null);
  }, []);

  /* ---------- what is shown ---------- */

  const done = estimate.status === "done" && !blocked ? estimate.estimate : null;
  const pixelWidth = done?.width ?? size?.width ?? 0;
  const pixelHeight = done?.height ?? size?.height ?? 0;
  const mmPerPx = 25.4 / dpi;
  const sheet = source === "sheet";
  const formats = FORMATS.filter((f) => f.value !== "webp" || supportsWebp());

  const selectionDetail =
    selected === "pixels"
      ? tr("exportDialog.theSelectedAreaCutOutAlong")
      : selected === "layers"
        ? tr("exportDialog.theCountSelectedLayerOnIts", { count: job.layerIds.length })
        : tr("exportDialog.selectAnAreaOrSomeLayers");

  const pieces = size?.pieces;
  const sameSize = !!pieces && pieces.every((p) => p.width === pieces[0].width && p.height === pieces[0].height);
  const sizeText = !size
    ? tr("exportDialog.nothingIsSelected2")
    : pieces
      ? sameSize
        ? tr("exportDialog.widthHeightPxEach", { width: pieces[0].width, height: pieces[0].height })
        : `up to ${size.width} × ${size.height} px`
      : tr("exportDialog.upToPixelwidthPixelheightPx", { upTo: size.upTo && !done, pixelWidth, pixelHeight });
  const physicalText = size
    ? sheet
      ? tr("exportDialog.widthmmHeightmmMmLabelAtDpi", { widthMm: round(size.widthMm, 1), heightMm: round(size.heightMm, 1), label: paper.label, dpi: round(dpi, 2) })
      : pieces && !sameSize
        ? tr("exportDialog.atDpiDpi", { dpi: round(dpi, 2) })
        : tr("exportDialog.valueValue2MmAtDpiDpi", { value: round((pieces ? pieces[0].width : pixelWidth) * mmPerPx, 1), value2: round((pieces ? pieces[0].height : pixelHeight) * mmPerPx, 1), dpi: round(dpi, 2) })
    : "";
  const fileText =
    size && size.pages > 1
      ? format === "pdf"
        ? tr("exportDialog.onePdfOfPages", { pages: size.pages })
        : tr("exportDialog.pagesLabelFilesInOneZip", { pages: size.pages, label: formats.find((f) => f.value === format)?.label ?? "" })
      : null;
  const estimateText = blocked
    ? "—"
    : estimate.status === "working"
      ? tr("exportDialog.workingItOut")
      : estimate.status === "failed"
        ? "—"
        : `${estimate.estimate.measured ? "≈" : "roughly"} ${formatBytes(estimate.estimate.bytes)}`;

  return (
    <Modal title={job.only ? tr("exportDialog.quickExport") : tr("common.export")} onClose={cancel} width="52rem">
      <div className="flex gap-5">
        {/* ---------- Settings ---------- */}
        <fieldset disabled={!!exporting} className="flex w-[21rem] shrink-0 flex-col gap-4 border-0 p-0">
          {job.only ? (
            // A quick export: one layer or group, on its own. There is nothing else to choose between.
            <div className="flex flex-col gap-0.5 rounded-[var(--radius)] border border-[var(--border)] bg-[var(--surface-2)] px-2.5 py-1.5" data-testid="export-only">
              <span className="truncate text-[11px] font-semibold text-[var(--text)]">{job.only.name}</span>
              <span className="text-[11px] leading-snug text-[var(--text-dim)]">
                {job.only.kind === "layer"
                  ? tr("exportDialog.thisLayerOnItsOwn")
                  : job.only.kind === "group"
                    ? tr("exportDialog.thisGroupOnItsOwn", { count: job.layerIds.length })
                    : tr("exportDialog.theseLayersOnTheirOwn")}
              </span>
            </div>
          ) : (
            <div role="radiogroup" aria-label={tr("exportDialog.whatToExport")} className="flex flex-col gap-1.5">
              <span className="text-[11px] font-medium text-[var(--text-dim)]">{tr("exportDialog.whatToExport")}</span>
              <SourceOption
                title={tr("exportDialog.flattenedComposite")}
                detail={tr("exportDialog.theWholeLabelAsItLooks")}
                checked={source === "composite"}
                onSelect={() => patch({ source: "composite" })}
              />
              <SourceOption
                title={tr("common.selection")}
                detail={selectionDetail}
                checked={source === "selection"}
                disabled={!selected}
                onSelect={() => patch({ source: "selection" })}
              />
              <SourceOption
                title={tr("common.slices")}
                detail={
                  sliceCount
                    ? tr("exportDialog.theSlicecountSliceEachAPicture", { sliceCount })
                    : tr("exportDialog.cutTheLabelIntoPiecesWith")
                }
                checked={source === "slices"}
                disabled={!sliceCount}
                onSelect={() => patch({ source: "slices" })}
              />
              <SourceOption
                title={tr("exportDialog.printSheet")}
                detail={tr("exportDialog.theRunOfCountLabelLaid", { count: run.length })}
                checked={source === "sheet"}
                onSelect={() => patch({ source: "sheet" })}
              />
            </div>
          )}

          <div className="grid grid-cols-2 gap-3">
            <Select
              label={tr("exportDialog.format")}
              value={format}
              options={formats.map((f) => ({ label: f.label, value: f.value }))}
              onChange={(next) => patch({ format: next })}
            />
            {sheet && (
              <Select
                label={tr("exportDialog.paper")}
                value={paper.id}
                options={PAPERS.map((p) => ({ label: p.label, value: p.id }))}
                onChange={(paperId) => patch({ paperId })}
              />
            )}
          </div>

          <div className="flex flex-col gap-2">
            <div className="grid grid-cols-2 gap-3">
              <NumberInput
                label={tr("exportDialog.resolution")}
                suffix="DPI"
                value={round(dpi, 3)}
                min={MIN_DPI}
                max={MAX_DPI}
                allowMin
                step={1}
                onChange={(next) => patch({ dpi: next })}
              />
              <NumberInput
                label={tr("common.scale")}
                suffix="%"
                value={round(dpiToScale(dpi), 3)}
                min={round(dpiToScale(MIN_DPI), 3)}
                max={dpiToScale(MAX_DPI)}
                allowMin
                step={5}
                onChange={(next) => patch({ dpi: round(scaleToDpi(next), 4) })}
              />
            </div>
            <div className="flex items-center gap-1.5" role="group" aria-label={tr("exportDialog.commonResolutions")}>
              {DPI_PRESETS.map((preset) => (
                <Button
                  key={preset}
                  variant={dpi === preset ? "primary" : "default"}
                  title={preset === 96 ? tr("exportDialog.screenSize100") : preset === PRINT_DPI ? tr("exportDialog.printResolution") : undefined}
                  onClick={() => patch({ dpi: preset })}
                >
                  {preset} DPI
                </Button>
              ))}
            </div>
            <p className="text-[11px] leading-snug text-[var(--text-faint)]">
              {tr("exportDialog.resolutionAndScaleAreTheSame")}
              {sheet && dpi < 150 && (
                <strong className="font-medium text-[var(--danger)]"> {tr("exportDialog.under150DpiAPrintedSheet")}</strong>
              )}
            </p>
          </div>

          {format === "pdf" && press && (
            <div className="flex flex-col gap-1">
              <Select
                label={tr("common.colour")}
                value={process ? "cmyk" : "rgb"}
                options={[
                  { label: tr("exportDialog.rgbWorkingspacename", { workingSpaceName: WORKING_SPACE_NAME }), value: "rgb" },
                  { label: tr("exportDialog.cmykName", { name: press.condition.name }), value: "cmyk" },
                ]}
                onChange={(next) => patch({ color: next })}
              />
              <p className="text-[11px] leading-snug text-[var(--text-faint)]">
                {process
                  ? tr("exportDialog.convertedToProcessInksForThis", { intentLabels: INTENT_LABELS[press.settings.intent].toLowerCase(), blackPoint: press.settings.blackPoint })
                  : tr("exportDialog.cmykConvertsThePagesToProcess")}
              </p>
            </div>
          )}
          {isLossy(format) && !process && (
            <div className="flex flex-col gap-1">
              <Slider label={tr("common.quality")} value={quality} min={1} max={100} step={1} resetTo={90} onChange={(next) => patch({ quality: next })} />
              {format === "pdf" && (
                <p className="text-[11px] leading-snug text-[var(--text-faint)]">{tr("exportDialog.eachPageOfThePdfIs")}</p>
              )}
            </div>
          )}
          {hasAnnotations(job.design) && (
            <div className="flex flex-col gap-1">
              <Toggle
                label={tr("exportDialog.includeAnnotations")}
                checked={settings.annotations && source !== "selection"}
                onChange={(next) => patch({ annotations: next })}
              />
              <p className="text-[11px] leading-snug text-[var(--text-faint)]">
                {source === "selection"
                  ? tr("exportDialog.aSelectionIsExportedAsArtwork")
                  : tr("exportDialog.measurementsCountMarkersAndNotesAre")}
              </p>
            </div>
          )}
          <div className="flex flex-col gap-1">
            <Toggle label={tr("exportDialog.embedColourProfile")} checked={settings.profile} onChange={(next) => patch({ profile: next })} />
            <p className="text-[11px] leading-snug text-[var(--text-faint)]">
              {!settings.profile
                ? tr("exportDialog.theFileCarriesBareNumbersEach")
                : process
                  ? press?.condition.profile
                    ? tr("exportDialog.theFileCarriesThePressProfile")
                    : tr("exportDialog.theFileNamesConditionAsThePrinting", { condition: press?.condition.registered ?? tr("exportDialog.thePrintCondition") })
                  : tr("exportDialog.theFileCarriesWorkingspacenameTheEditors", { workingSpaceName: WORKING_SPACE_NAME })}
            </p>
          </div>
          {hasAlpha(format) ? (
            <Toggle label={tr("exportDialog.keepTransparency")} checked={transparent} onChange={(next) => patch({ transparent: next })} />
          ) : (
            <p className="text-[11px] leading-snug text-[var(--text-faint)]">
              {tr("exportDialog.pdfPagesHaveNoTransparencyTransparent", { isPdf: format === "pdf" })}
            </p>
          )}
        </fieldset>

        {/* ---------- Preview and size ---------- */}
        <div className="flex min-w-0 flex-1 flex-col gap-3">
          <div
            className="flex h-[19rem] items-center justify-center overflow-hidden rounded-[var(--radius)] border border-[var(--border)] p-3"
            style={CHECKER}
          >
            {done?.preview ? (
              <img
                src={done.preview}
                alt={tr("exportDialog.previewOfTheExport")}
                className="max-h-full max-w-full object-contain shadow-md"
                style={{ opacity: estimate.status === "working" ? 0.6 : 1 }}
              />
            ) : (
              <span className="rounded bg-white/80 px-2 py-1 text-[11px] text-neutral-600">
                {blocked ? tr("exportDialog.nothingToPreview") : estimate.status === "working" ? tr("exportDialog.drawingThePreview") : tr("exportDialog.noPreview")}
              </span>
            )}
          </div>

          <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1.5 text-[11px]">
            <dt className="text-[var(--text-faint)]">{tr("common.size")}</dt>
            <dd className="text-[var(--text)]">
              <span data-testid="export-pixels" className="font-semibold tabular-nums">
                {sizeText}
              </span>
              {physicalText && <span className="text-[var(--text-dim)]"> · {physicalText}</span>}
            </dd>
            {pieces && (
              <>
                <dt className="text-[var(--text-faint)]">{tr("common.slices")}</dt>
                <dd className="text-[var(--text-dim)]">
                  <ol data-testid="export-slices" className="flex max-h-24 flex-col gap-0.5 overflow-y-auto">
                    {pieces.map((p, i) => (
                      <li key={i} className="tabular-nums">
                        {trRich("exportDialog.labelWidthHeightPx", { label: p.label, width: p.width, height: p.height }, { span: (c) => <span className="text-[var(--text)]">{c}</span> })}
                        {names.pages[i] && <span className="text-[var(--text-faint)]"> · {names.pages[i]}</span>}
                      </li>
                    ))}
                  </ol>
                  <span className="text-[var(--text-faint)]">{tr("exportDialog.thePreviewShowsSliceLabel", { label: pieces[0].label })}</span>
                </dd>
              </>
            )}
            {sheet && (
              <>
                <dt className="text-[var(--text-faint)]">{tr("exportDialog.sheet")}</dt>
                <dd className="text-[var(--text-dim)]" data-testid="export-sheet">
                  {tr("exportDialog.countLabelColumnsRowsPerPage", { count: run.length, columns: plan.columns, rows: plan.rows, pageMargin: PAGE_MARGIN, pages: plan.pages })}
                </dd>
              </>
            )}
            <dt className="text-[var(--text-faint)]">{tr("common.file")}</dt>
            <dd className="text-[var(--text-dim)]" data-testid="export-file">
              {names.file}
              {fileText && ` · ${fileText}`}
            </dd>
            <dt className="text-[var(--text-faint)]">{tr("exportDialog.estimatedSize")}</dt>
            <dd className="font-semibold tabular-nums text-[var(--text)]" data-testid="export-estimate" aria-live="polite">
              {estimateText}
            </dd>
          </dl>

          {(problem || error || (!blocked && estimate.status === "failed")) && (
            <p role="alert" className="text-[11px] font-medium leading-snug text-[var(--danger)]">
              {problem ?? error ?? (estimate.status === "failed" ? estimate.message : "")}
            </p>
          )}
        </div>
      </div>

      <div className="mt-4 flex items-center justify-end gap-2">
        {exporting && (
          <span className="mr-auto text-[11px] text-[var(--text-dim)]" role="status">
            {exporting.total > 1
              ? tr("exportDialog.drawingSliceDoneOfTotalLabel", { isSlices: source === "slices", done: Math.min(exporting.done + 1, exporting.total), total: exporting.total })
              : tr("exportDialog.drawing")}
          </span>
        )}
        <Button onClick={cancel}>{tr("common.cancel")}</Button>
        <Button variant="primary" disabled={blocked || !!exporting || (estimate.status === "failed" && !problem)} onClick={() => void start()}>
          {exporting ? tr("exportDialog.exporting") : tr("common.export")}
        </Button>
      </div>
    </Modal>
  );
};

export default ExportDialog;
