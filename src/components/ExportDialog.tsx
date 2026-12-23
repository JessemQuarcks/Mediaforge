import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Modal } from "./Dialogs";
import { Button, NumberField, NumberInput, Select, Slider, Toggle } from "./controls";
import { hasAnnotations } from "../lib/annotations/model";
import { dielineSeparations } from "../lib/dieline/model";
import { PAGE_MARGIN, PAPERS, activeData } from "../lib/printData";
import { MAX_COPIES, artboardName } from "../lib/artboards";
import { INTENT_LABELS } from "../lib/color/condition";
import { WORKING_SPACE_NAME } from "../lib/color/srgbProfile";
import type { ToastTone } from "../lib/toasts";
import type { ArtboardChoice, ExportJob, ExportSettings, ExportSource } from "../lib/export/plan";
import {
  DEFAULT_EXPORT,
  artboardChoices,
  artboardExportNames,
  artboardParts,
  dielineCapable,
  exportsPdfX,
  takesArtboards,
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
  exportsVector,
  vectorProblem,
  vectorSource,
} from "../lib/export/plan";
import type { RasterReason } from "../lib/vector/scene";
import type { Estimate, ExportProgress } from "../lib/export/render";
import { ExportError, clearSamples, estimateExport, isAbort, runArtboardExport, runExport, saveBlob, supportsWebp } from "../lib/export/render";
import { tr, trRich } from "../i18n";
import { usedInksOf } from "../lib/spots/inks";
import { processInksOf, processPlateName } from "../lib/spots/plates";
import { activeDuotone } from "../lib/duotone/model";
import type { PrintCondition } from "../lib/color/condition";
import type { ProofSettings } from "../lib/color/proof";
import { requestLocalFonts } from "../lib/pdfx/fonts";
import { hasErrors } from "../lib/pdfx/preflight";
import type { PdfxMarks, PdfxSettings } from "../lib/pdfx/settings";
import { DEFAULT_PDFX, MAX_MARK_OFFSET, MAX_PRESS_BLEED } from "../lib/pdfx/settings";
import { ResetToDefaults } from "./ResetToDefaults";
import { sameSettings } from "../lib/sameSettings";

/** The print conditions there are, the one in use, and how another is chosen or loaded: the dialog's own way into View ▸ Proof Setup. */
export interface ExportColour {
  conditions: PrintCondition[];
  condition: PrintCondition;
  settings: ProofSettings;
  onChoose: (id: string) => void;
  /** Load an ICC profile and choose it. Resolves to what went wrong, or null. */
  onLoad: (file: File) => Promise<string | null>;
}

const MARKS: { key: keyof PdfxMarks; label: () => string }[] = [
  { key: "crop", label: () => tr("exportDialog.cropMarks") },
  { key: "bleed", label: () => tr("exportDialog.bleedMarks") },
  { key: "registration", label: () => tr("exportDialog.registrationMarks") },
  { key: "colorBars", label: () => tr("exportDialog.colourBars") },
];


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

/** Why a layer of a vector export is a picture, in a few words. */
const reasonText = (reason: RasterReason, pdf: boolean, press = false): string => {
  // A press file embeds its fonts: what stops type there is the font file, not a list of standard fonts.
  if (reason === "font" && press) return tr("exportDialog.reasonFontPress");
  switch (reason) {
    case "warp":
      return tr("exportDialog.reasonWarp");
    case "distort":
      return tr("exportDialog.reasonDistort");
    case "style":
      return tr("exportDialog.reasonStyle");
    case "effects":
      return tr("exportDialog.reasonEffects");
    case "filters":
      return tr("exportDialog.reasonFilters");
    case "gradient":
      return pdf ? tr("exportDialog.reasonGradientPdf") : tr("exportDialog.reasonGradient");
    case "pattern":
      return tr("exportDialog.reasonPattern");
    case "mask":
      return tr("exportDialog.reasonMask");
    case "font":
      return tr("exportDialog.reasonFont");
    case "textOnPath":
      return tr("exportDialog.reasonTextOnPath");
    case "color":
      return tr("exportDialog.reasonColor");
    case "adjustment":
      return tr("exportDialog.reasonAdjustment");
    case "blending":
      return tr("exportDialog.reasonBlending");
  }
};

/**
 * File ▸ Export image or PDF… — the flattened label, the selection or the
 * whole print sheet, as PNG, JPEG, WebP or PDF, at a resolution given as DPI
 * or as a scale (two ways of saying one number: 100 % is 96 DPI).
 *
 * The size shown is measured, not looked up: the export is drawn small and
 * encoded with these very settings, and the preview is that picture.
 */
const ExportDialog = ({
  job: opened,
  onClose,
  notify,
  initialSource,
  onArtboardOutput,
  colour,
}: {
  job: ExportJob;
  /** The print conditions, live: the profile a PDF/X-4 is made for is chosen here as well as in Proof Setup. */
  colour?: ExportColour;
  /** An artboard was ticked, unticked or given another count: kept with the document, for next time and for printing. */
  onArtboardOutput?: (id: string, output: { include: boolean; copies: number }) => void;
  onClose: () => void;
  notify: (tone: ToastTone, message: string) => void;
  /** What to export, when the dialog is opened for one thing (Export slices…); otherwise what was used last. */
  initialSource?: ExportSource;
}) => {
  // The job as it was when the dialog opened, with the print condition as it is now.
  const job = useMemo<ExportJob>(() => (colour ? { ...opened, color: { condition: colour.condition, settings: colour.settings } } : opened), [opened, colour?.condition, colour?.settings]); // eslint-disable-line react-hooks/exhaustive-deps -- only the condition and its settings matter
  const selected = selectionKind(job);
  const sliceCount = job.design.slices?.length ?? 0;
  /** Settings as this export starts with them: `base` (what was used last, or the defaults), fitted to what is being exported. */
  const forJob = (base: ExportSettings): ExportSettings => {
    const format = base.format === "webp" && !supportsWebp() ? "png" : base.format;
    // A quick export is of its layer, whatever was exported last.
    const wanted = job.only ? "selection" : initialSource ?? base.source;
    // What isn't there to export (no selection, no slices) falls back to the whole label.
    const source = (wanted === "selection" && !selected) || (wanted === "slices" && !hasSlices(job.design)) ? "composite" : wanted;
    // A design given a resolution (Image Size) exports at it to begin with: its pixel dimensions are what the dialog said.
    const dpi = job.design.resolution ?? base.dpi;
    return { ...base, format, source, dpi };
  };
  const [settings, setSettings] = useState<ExportSettings>(() => forJob(loadSettings()));
  /** What "Reset to defaults" goes back to: the export's own defaults, rather than what was used last. */
  const defaults = forJob({ ...DEFAULT_EXPORT, pdfx: { ...DEFAULT_PDFX, marks: { ...DEFAULT_PDFX.marks } } });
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
  /** PDF/X-4: vectors for a press. It decides its own colour, so the plainer PDF choices give way to it. */
  const pressFile = exportsPdfX(settings);
  const pdfx = settings.pdfx;
  const patchPdfx = (next: Partial<PdfxSettings>) => patch({ pdfx: { ...pdfx, ...next } });
  const process = !pressFile && exportsCmyk(job, settings);
  /** Separated into plates: a page or a picture for each. An SVG is never plates. */
  const separated = !pressFile && !!press && settings.separations && format !== "svg";
  /** Written as vectors: shapes, paths and type as what they are. */
  const vector = pressFile || exportsVector(job, settings);
  const paper = paperOf(settings);

  /* ---------- several artboards ---------- */

  /** The document has several artboards and this kind of export can take more than one of them. */
  const multi = takesArtboards(job, settings);
  const [choices, setChoices] = useState<ArtboardChoice[]>(() => artboardChoices(job));
  const choose = (id: string, change: Partial<ArtboardChoice>) => {
    const next = choices.map((c) => (c.id === id ? { ...c, ...change } : c));
    setChoices(next);
    const now = next.find((c) => c.id === id);
    if (now) onArtboardOutput?.(id, { include: now.include, copies: now.copies });
  };
  const parts = useMemo(() => (multi ? artboardParts(job, choices, { source }) : []), [multi, job, choices, source]);
  // What is measured and previewed: the open artboard if it is among those chosen, else the first chosen.
  const shownPart = parts.find((p) => p.artboard.id === job.design.id) ?? parts[0];
  const shown = multi ? (shownPart?.job ?? null) : job;

  const run = useMemo(() => (shown ? sheetLabels(shown.design, shown.print) : []), [shown]);
  const plan = sheetPlan(shown?.design ?? job.design, job.print.gap, paper, run.length);
  // Nothing selected any more (the dialog was opened on "Selection"), or no artboard chosen: the size is simply unknown.
  const size = useMemo(() => (shown ? exportSize(shown, settings) : null), [shown, settings]);
  const partSizes = useMemo(() => parts.map((p) => exportSize(p.job, settings)), [parts, settings]);
  // Any artboard too large to draw stops the export, not only the one on show.
  const problem =
    vectorProblem(job, settings) ??
    parts.reduce<string | null>((found, p, i) => found ?? (partSizes[i] ? sizeProblem(p.job, settings, partSizes[i]!) : null), null) ??
    (size && shown ? sizeProblem(shown, settings, size) : null);
  const title = exportTitle(job);
  // The spot inks the export carries: those its designs' layers print in, one per name.
  const spotInks = useMemo(() => usedInksOf(multi ? parts.map((p) => p.artboard) : [job.design]), [multi, parts, job.design]);
  const cutNames = useMemo(() => dielineSeparations(multi ? parts.map((p) => p.artboard) : [job.design]).map((d) => d.name.trim()), [multi, parts, job.design]);
  /** Whether this export can carry the dielines, and whether it does. */
  const cutCapable = dielineCapable(job, settings);
  const cut = cutCapable && settings.dieline && cutNames.length > 0;
  // Duotones (Image ▸ Mode ▸ Duotone) print in their own inks: only the process plates they use are made.
  const exported = useMemo(() => (multi ? parts.map((p) => p.artboard) : [job.design]), [multi, parts, job.design]);
  const duotones = useMemo(() => exported.flatMap((d) => activeDuotone(d) ?? []).map((i) => i.label), [exported]);
  const plateNames = [...processInksOf(exported).map(processPlateName), ...spotInks.map((ink) => ink.name.trim()), ...(cut ? cutNames : [])];
  const images = (multi ? partSizes.reduce((sum, s) => sum + (s?.pages ?? 1), 0) : (size?.pages ?? 1)) * (separated ? plateNames.length : 1);
  const names = multi
    ? artboardExportNames(job.design.name, parts, partSizes.map((s) => s?.pages ?? 1), format)
    : exportNames(title.name, settings, size?.pages ?? 1, size?.pieces?.map((p) => p.label), title.own);

  /* ---------- the estimate ---------- */

  const [estimate, setEstimate] = useState<EstimateState>({ status: "working" });
  /** Bumped when something the estimate reads has changed outside the settings (this computer's fonts became readable). */
  const [again, setAgain] = useState(0);
  const [profileError, setProfileError] = useState<string | null>(null);
  const profileFile = useRef<HTMLInputElement>(null);
  const [exporting, setExporting] = useState<ExportProgress | null>(null);
  const [error, setError] = useState<string | null>(null);
  const previewUrl = useRef<string | null>(null);
  const showPreview = useCallback((url: string | null) => {
    if (previewUrl.current) URL.revokeObjectURL(previewUrl.current);
    previewUrl.current = url;
  }, []);

  const blocked = !size || !shown || !!problem;
  useEffect(() => {
    if (blocked || !shown) return;
    setEstimate({ status: "working" });
    const abort = new AbortController();
    // A slider being dragged asks many times; only where it comes to rest is measured.
    const timer = window.setTimeout(() => {
      estimateExport(shown, settings, abort.signal).then(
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
  }, [shown, settings, blocked, showPreview, again]);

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
      const result = multi
        ? await runArtboardExport(job.design.name, parts, settings, { signal: abort.signal, onProgress: setExporting })
        : await runExport(job, settings, { signal: abort.signal, onProgress: setExporting });
      if (abort.signal.aborted) return;
      saveBlob(result.blob, result.filename);
      notify("success", tr("exportDialog.exportedFilenameSize", { filename: result.filename, size: formatBytes(result.blob.size) }));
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
  /** What the preflight of a PDF/X-4 found; errors keep the file from being written. */
  const findings = pressFile ? (done?.press?.findings ?? []) : [];
  const preflightStops = pressFile && hasErrors(findings);
  const cmykConditions = (colour?.conditions ?? []).filter((c) => c.space === "cmyk");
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
    ? multi
      ? tr("exportDialog.noArtboardIsChosen")
      : tr("exportDialog.nothingIsSelected2")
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
    size && images > 1
      ? format === "pdf"
        ? tr("exportDialog.onePdfOfPages", { pages: images })
        : tr("exportDialog.pagesLabelFilesInOneZip", { pages: images, label: formats.find((f) => f.value === format)?.label ?? "" })
      : null;
  const chosenCount = choices.filter((c) => c.include).length;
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

          {job.artboards && !job.only && (
            <div role="group" aria-label={tr("exportDialog.artboards")} className="flex flex-col gap-1.5">
              <span className="text-[11px] font-medium text-[var(--text-dim)]">{tr("exportDialog.artboards")}</span>
              {multi ? (
                <>
                  <ul className="flex max-h-40 flex-col gap-1 overflow-y-auto rounded-[var(--radius)] border border-[var(--border)] bg-[var(--surface-2)] p-1.5">
                    {job.artboards.map((artboard) => {
                      const choice = choices.find((c) => c.id === artboard.id) ?? { id: artboard.id, include: true, copies: 1 };
                      const name = artboardName(artboard);
                      // Filled from a CSV: its sheet prints a label per row, however many are asked for.
                      const perRow = sheet && !!activeData(job.print, artboard);
                      return (
                        <li key={artboard.id} className="flex items-center gap-2 text-[11px] text-[var(--text)]">
                          <input
                            type="checkbox"
                            className="h-3.5 w-3.5 shrink-0 accent-[var(--accent)]"
                            aria-label={tr("exportDialog.exportName", { name })}
                            checked={choice.include}
                            onChange={(e) => choose(artboard.id, { include: e.target.checked })}
                          />
                          <div className="min-w-0 flex-1 truncate">
                            <span className="font-medium">{name}</span>
                            <span className="text-[var(--text-faint)]"> · {tr("exportDialog.widthHeightMm", { width: round(artboard.width, 2), height: round(artboard.height, 2) })}</span>
                          </div>
                          {perRow ? (
                            <span className="shrink-0 text-[var(--text-faint)]">{tr("exportDialog.onePerRow")}</span>
                          ) : (
                            <NumberField
                              min={1}
                              max={MAX_COPIES}
                              step={1}
                              integer
                              className="ui-field w-16 shrink-0 rounded-[5px] border border-[var(--border)] bg-[var(--surface)] px-1.5 py-0.5 text-right text-[11px] tabular-nums text-[var(--text)] disabled:opacity-40"
                              aria-label={sheet ? tr("exportDialog.printsOfName", { name }) : tr("exportDialog.copiesOfName", { name })}
                              disabled={!choice.include}
                              value={choice.copies}
                              onChange={(copies) => choose(artboard.id, { copies })}
                            />
                          )}
                        </li>
                      );
                    })}
                  </ul>
                  <p className="text-[11px] leading-snug text-[var(--text-faint)]" data-testid="export-artboards">
                    {sheet ? tr("exportDialog.eachArtboardGetsItsOwnSheets") : tr("exportDialog.eachCopyIsAFileOf")}
                    {shownPart && chosenCount > 1 && ` ${tr("exportDialog.thePreviewAndTheSizeAre", { name: artboardName(shownPart.artboard) })}`}
                  </p>
                </>
              ) : (
                <p className="text-[11px] leading-snug text-[var(--text-faint)]">{tr("exportDialog.aSelectionAndSlicesAreOf", { name: artboardName(job.design) })}</p>
              )}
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
              {vector ? tr("exportDialog.vectorsAreSharpAtAnySize") : tr("exportDialog.resolutionAndScaleAreTheSame")}
              {sheet && !vector && dpi < 150 && (
                <strong className="font-medium text-[var(--danger)]"> {tr("exportDialog.under150DpiAPrintedSheet")}</strong>
              )}
            </p>
          </div>

          {format === "pdf" && (source === "composite" || source === "sheet") && (
            <div className="flex flex-col gap-1">
              <Toggle label={tr("exportDialog.pdfx4ForThePress")} checked={pdfx.enabled} onChange={(next) => patchPdfx({ enabled: next })} />
              <p className="text-[11px] leading-snug text-[var(--text-faint)]">
                {pdfx.enabled ? tr("exportDialog.vectorsAndTypeStayColoursBecome") : tr("exportDialog.aFileAPrinterCanTakeAs")}
              </p>
            </div>
          )}
          {pressFile && (
            <div role="group" aria-label={tr("exportDialog.pdfx4")} className="flex flex-col gap-3 rounded-[var(--radius)] border border-[var(--border)] bg-[var(--surface-2)] p-2.5">
              <div className="flex flex-col gap-1">
                {cmykConditions.length > 0 && colour ? (
                  <Select
                    label={tr("exportDialog.outputProfile")}
                    value={cmykConditions.some((c) => c.id === colour.condition.id) ? colour.condition.id : ""}
                    options={[
                      ...(cmykConditions.some((c) => c.id === colour.condition.id) ? [] : [{ label: tr("exportDialog.chooseAProfile"), value: "" }]),
                      ...cmykConditions.map((c) => ({ label: c.profile ? c.name : tr("exportDialog.nameModel", { name: c.name }), value: c.id })),
                    ]}
                    onChange={(id) => id && colour.onChoose(id)}
                  />
                ) : (
                  <span className="text-[11px] text-[var(--text-dim)]">
                    {tr("exportDialog.outputProfile")}: {press ? press.condition.name : tr("exportDialog.noneChooseOneInProofSetup")}
                  </span>
                )}
                {colour && (
                  <div className="flex items-center gap-2">
                    <input
                      ref={profileFile}
                      type="file"
                      accept=".icc,.icm,application/vnd.iccprofile"
                      aria-label={tr("exportDialog.iccProfileFile")}
                      className="hidden"
                      onChange={(e) => {
                        const file = e.target.files?.[0];
                        e.target.value = "";
                        if (file) void colour.onLoad(file).then(setProfileError);
                      }}
                    />
                    <Button onClick={() => profileFile.current?.click()}>{tr("exportDialog.loadIccProfile")}</Button>
                    <span className="text-[11px] leading-snug text-[var(--text-faint)]">{tr("exportDialog.theProfileIsEmbeddedAsThe")}</span>
                  </div>
                )}
                {profileError && (
                  <p role="alert" className="text-[11px] leading-snug text-[var(--danger)]">
                    {profileError}
                  </p>
                )}
              </div>
              {source === "sheet" ? (
                <p className="text-[11px] leading-snug text-[var(--text-faint)]">{tr("exportDialog.aSheetIsTrimmedAtThePaper")}</p>
              ) : (
                <>
                  <div className="flex flex-col gap-1">
                    {done?.press?.fromDieline ? (
                      <span className="text-[11px] text-[var(--text-dim)]">{tr("exportDialog.bleedFromTheDieline", { bleed: done.press.bleed })}</span>
                    ) : (
                      <NumberInput label={tr("exportDialog.bleed")} suffix="mm" value={pdfx.bleed} min={0} max={MAX_PRESS_BLEED} step={0.5} allowMin onChange={(bleed) => patchPdfx({ bleed })} />
                    )}
                    <p className="text-[11px] leading-snug text-[var(--text-faint)]">{tr("exportDialog.whatHangsOverTheLabelsEdge")}</p>
                  </div>
                  <div role="group" aria-label={tr("exportDialog.printersMarks")} className="flex flex-col gap-1">
                    <span className="text-[11px] font-medium text-[var(--text-dim)]">{tr("exportDialog.printersMarks")}</span>
                    {MARKS.map((m) => (
                      <Toggle key={m.key} label={m.label()} checked={pdfx.marks[m.key]} onChange={(next) => patchPdfx({ marks: { ...pdfx.marks, [m.key]: next } })} />
                    ))}
                    <NumberInput label={tr("exportDialog.markOffset")} suffix="mm" value={pdfx.markOffset} min={0} max={MAX_MARK_OFFSET} step={0.5} allowMin onChange={(markOffset) => patchPdfx({ markOffset })} />
                  </div>
                </>
              )}
              <div className="flex flex-col gap-1">
                <Toggle label={tr("exportDialog.blackAsBlackInkOnly")} checked={pdfx.pureBlack} onChange={(next) => patchPdfx({ pureBlack: next })} />
                <p className="text-[11px] leading-snug text-[var(--text-faint)]">{tr("exportDialog.pureBlackPrintsInOneInk")}</p>
              </div>
            </div>
          )}
          {format === "pdf" && press && !pressFile && (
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
              {duotones.length > 0 && (
                <p className={`text-[11px] leading-snug ${process || separated ? "text-[var(--text-faint)]" : "text-[var(--danger)]"}`}>
                  {process || separated
                    ? tr("exportDialog.duotonePrintsInItsInksOnly", { inks: [...new Set(duotones)].join(" + ") })
                    : tr("exportDialog.aDuotoneNeedsCmyk")}
                </p>
              )}
              {spotInks.length > 0 && (
                <p className={`text-[11px] leading-snug ${process ? "text-[var(--text-faint)]" : "text-[var(--danger)]"}`}>
                  {process || separated
                    ? tr("exportDialog.spotInksGoInAsPlates", { spotInks: spotInks.map((i) => i.name).join(", ") })
                    : tr("exportDialog.spotInksNeedCmykInRgb", { spotInks: spotInks.map((i) => i.name).join(", ") })}
                </p>
              )}
            </div>
          )}
          {format === "pdf" && !pressFile && !process && !separated && vectorSource(job, settings) && (
            <div className="flex flex-col gap-1">
              <Toggle label={tr("exportDialog.vectors")} checked={settings.vector} onChange={(next) => patch({ vector: next })} />
              <p className="text-[11px] leading-snug text-[var(--text-faint)]">
                {settings.vector
                  ? tr("exportDialog.shapesPathsAndTypeAreDrawn")
                  : tr("exportDialog.eachPageIsOnePictureOf")}
              </p>
            </div>
          )}
          {press && format !== "svg" && !pressFile && (
            <div className="flex flex-col gap-1">
              <Toggle label={tr("exportDialog.separations")} checked={settings.separations} onChange={(next) => patch({ separations: next })} />
              <p className="text-[11px] leading-snug text-[var(--text-faint)]">
                {settings.separations
                  ? format === "pdf"
                    ? tr("exportDialog.aPageForEachPlateIn", { plateNames: plateNames.join(", ") })
                    : tr("exportDialog.aGreyPictureForEachPlate", { plateNames: plateNames.join(", ") })
                  : tr("exportDialog.onePageOrPicturePerPlate")}
              </p>
            </div>
          )}
          {isLossy(format) && !process && !vector && !(separated && format === "pdf") && (
            <div className="flex flex-col gap-1">
              <Slider label={tr("common.quality")} value={quality} min={1} max={100} step={1} resetTo={90} onChange={(next) => patch({ quality: next })} />
              {format === "pdf" && (
                <p className="text-[11px] leading-snug text-[var(--text-faint)]">{tr("exportDialog.eachPageOfThePdfIs")}</p>
              )}
            </div>
          )}
          {cutNames.length > 0 && (
            <div className="flex flex-col gap-1">
              <Toggle label={tr("exportDialog.includeDieline")} checked={cut} onChange={(next) => patch({ dieline: next })} />
              <p className="text-[11px] leading-snug text-[var(--text-faint)]">
                {!cutCapable
                  ? source === "selection" || source === "slices"
                    ? tr("exportDialog.aPieceOfTheLabelIsArtwork")
                    : tr("exportDialog.aPictureCantHoldACutLine")
                  : !cut
                    ? tr("exportDialog.theFileIsArtworkOnlyNoCut")
                    : separated
                      ? tr("exportDialog.thePlateNamesIsWhereTheLabel", { names: cutNames.join(", ") })
                      : format === "svg"
                        ? tr("exportDialog.aLayerNamedNamesOverTheArtwork", { names: cutNames.join(", ") })
                        : tr("exportDialog.aPathInTheSpotColourNames", { names: cutNames.join(", ") })}
              </p>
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
          {format !== "svg" && !pressFile && <div className="flex flex-col gap-1">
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
          </div>}
          {format === "svg" || pressFile ? null : hasAlpha(format) ? (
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

          {vector && done?.vector && (
            <div className="text-[11px] leading-snug text-[var(--text-dim)]" data-testid="export-vector-report">
              <p>
                {done.vector.raster.length === 0 && done.vector.dropped.length === 0
                  ? tr("exportDialog.allVectorLayersAreWrittenAs", { vector: done.vector.vector })
                  : tr("exportDialog.vectorLayersAreWrittenAsVectors", { vector: done.vector.vector, count: done.vector.raster.length })}
              </p>
              {done.vector.raster.length > 0 && (
                <ul className="mt-0.5 max-h-24 overflow-auto">
                  {[...new Map(done.vector.raster.map((r) => [`${r.name}|${r.reason}`, r])).values()].map((r) => (
                    <li key={`${r.name}|${r.reason}`}>
                      <span className="text-[var(--text)]">{r.name}</span> <span className="text-[var(--text-faint)]">— {reasonText(r.reason, format === "pdf", pressFile)}</span>
                    </li>
                  ))}
                </ul>
              )}
              {done.vector.dropped.length > 0 && (
                <p className="text-[var(--danger)]">{tr("exportDialog.thisBrowserCouldNotDrawThese", { value: [...new Set(done.vector.dropped)].join(", ") })}</p>
              )}
            </div>
          )}
          {pressFile && done?.press && (
            <div className="flex flex-col gap-1 text-[11px] leading-snug" data-testid="export-preflight">
              <p className="text-[var(--text-dim)]">
                <span className="font-medium text-[var(--text)]">{tr("exportDialog.preflight")}</span>
                {done.press.page && (
                  <span> · {tr("exportDialog.pageWidthHeightMmBleed", { width: round(done.press.page.width, 1), height: round(done.press.page.height, 1), bleed: done.press.bleed })}</span>
                )}
              </p>
              <ul aria-label={tr("exportDialog.preflight")} className="flex max-h-32 flex-col gap-0.5 overflow-auto">
                {findings.length === 0 && <li className="text-[var(--text-dim)]">{tr("exportDialog.nothingToReport")}</li>}
                {findings.map((finding, i) => (
                  <li key={`${finding.code}:${i}`} data-severity={finding.severity} className={finding.severity === "error" ? "font-medium text-[var(--danger)]" : finding.severity === "warning" ? "text-[var(--text)]" : "text-[var(--text-faint)]"}>
                    <span aria-hidden="true">{finding.severity === "error" ? "✕ " : finding.severity === "warning" ? "⚠ " : "· "}</span>
                    {finding.message}
                  </li>
                ))}
              </ul>
              {done.press.local === "prompt" && findings.some((f) => f.code === "font-ask") && (
                <div>
                  <Button
                    onClick={() => {
                      void requestLocalFonts().then(() => setAgain((n) => n + 1));
                    }}
                  >
                    {tr("exportDialog.readThisComputersFontsNow")}
                  </Button>
                </div>
              )}
            </div>
          )}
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
        <ResetToDefaults atDefaults={!!exporting || sameSettings(settings, defaults)} onReset={() => setSettings(defaults)} hint={tr("exportDialog.backToTheExportsOwnDefaults")} />
        <Button onClick={cancel}>{tr("common.cancel")}</Button>
        <Button variant="primary" disabled={blocked || !!exporting || preflightStops || (estimate.status === "failed" && !problem)} onClick={() => void start()}>
          {exporting ? tr("exportDialog.exporting") : tr("common.export")}
        </Button>
      </div>
    </Modal>
  );
};

export default ExportDialog;
