import { memo, useEffect, useMemo, useRef, useState } from "react";
import { Modal } from "./Dialogs";
import { Button, NumberInput, Select, Slider, TextInput, Toggle } from "./controls";
import { allActions, useActions } from "../lib/actions/store";
import { useScripts } from "../lib/scripting/store";
import { isImageFile } from "../lib/imageFiles";
import type { DirectoryHandle } from "../lib/batch/output";
import { canPickFolder, canWriteWebp, folderDestination, pickFolder, saveDownload, zipDestination } from "../lib/batch/output";
import type { BatchFormat, BatchSettings, ExistsPolicy, OutFormat, ResizeMode, Separator } from "../lib/batch/plan";
import {
  batchSupport,
  describeResize,
  formatBytes,
  formatDuration,
  formatFor,
  MAX_OUTPUT_PX,
  OUT_FORMATS,
  planNames,
  sanitizeBatch,
  sequenceDigits,
  sortFiles,
  usesSequence,
} from "../lib/batch/plan";
import type { Processor } from "../lib/batch/process";
import { plannedNames, startBatch } from "../lib/batch/run";
import type { BatchItem, BatchRun, ItemStatus } from "../lib/batch/store";
import { batchLog, cancelBatch, clearBatchRun, countsOf, useBatchRun } from "../lib/batch/store";
import { tr, useLocale } from "../i18n";

export const BATCH_SETTINGS_KEY = "label-number-generator:batch:v1";

const loadSettings = (): BatchSettings => {
  try {
    return sanitizeBatch(JSON.parse(localStorage.getItem(BATCH_SETTINGS_KEY) ?? "null"));
  } catch {
    return sanitizeBatch(null);
  }
};


const fileKey = (f: File) => `${f.webkitRelativePath || f.name}|${f.size}|${f.lastModified}`;

/** Rows of a long list drawn at once; the rest are counted. */
const LIST_LIMIT = 150;

const RESIZE_MODES: { label: string; value: ResizeMode }[] = [
  { get label() { return tr("batchDialog.originalSize"); }, value: "original" },
  { get label() { return tr("batchDialog.scaleByAPercentage"); }, value: "scale" },
  { get label() { return tr("batchDialog.fitInsideABox"); }, value: "fit" },
  { get label() { return tr("batchDialog.setTheWidth"); }, value: "width" },
  { get label() { return tr("batchDialog.setTheHeight"); }, value: "height" },
  { get label() { return tr("batchDialog.setTheLongEdge"); }, value: "longEdge" },
];

const SEPARATOR_OPTIONS: { label: string; value: string }[] = [
  { get label() { return tr("batchDialog.hyphen"); }, value: "-" },
  { get label() { return tr("batchDialog.underscore"); }, value: "_" },
  { get label() { return tr("batchDialog.space"); }, value: " " },
  { get label() { return tr("batchDialog.nothing"); }, value: "" },
];

const EXISTS_OPTIONS: { label: string; value: ExistsPolicy }[] = [
  { get label() { return tr("batchDialog.keepBothAddANumber"); }, value: "rename" },
  { get label() { return tr("batchDialog.skipThePicture"); }, value: "skip" },
  { get label() { return tr("batchDialog.replaceTheFile"); }, value: "overwrite" },
];

const Section = ({ title, children }: { title: string; children: React.ReactNode }) => (
  <section aria-label={title} className="flex flex-col gap-2">
    <h3 className="text-[11px] font-semibold uppercase tracking-wide text-[var(--text-faint)]">{title}</h3>
    {children}
  </section>
);

const Note = ({ children, tone = "plain" }: { children: React.ReactNode; tone?: "plain" | "danger" }) => (
  <p className={`text-[11px] leading-snug ${tone === "danger" ? "font-medium text-[var(--danger)]" : "text-[var(--text-faint)]"}`}>{children}</p>
);

const STATUS_TEXT: Record<ItemStatus, string> = {
  get queued() { return tr("batchDialog.waiting"); },
  get working() { return tr("batchDialog.working"); },
  get done() { return tr("common.done"); },
  get failed() { return tr("batchDialog.failed"); },
  get skipped() { return tr("batchDialog.skipped"); },
  get cancelled() { return tr("batchDialog.notDone"); },
};

const STATUS_COLOR: Record<ItemStatus, string> = {
  queued: "var(--text-faint)",
  working: "var(--accent)",
  done: "var(--ok, #2f9e6b)",
  failed: "var(--danger)",
  skipped: "var(--text-dim)",
  cancelled: "var(--text-faint)",
};

/** One picture of the batch. Memoised: only the rows that changed draw again as the batch moves on. */
const ItemRow = memo(function ItemRow({ item }: { item: BatchItem }) {
  // Memoised, and it shows messages: it follows the language itself.
  useLocale();
  return (
    <li data-status={item.status} className="flex items-start gap-2 border-b border-[var(--border)] px-2 py-1 text-[11px] last:border-b-0">
      <span className="mt-[1px] w-14 shrink-0 font-medium" style={{ color: STATUS_COLOR[item.status] }}>
        {STATUS_TEXT[item.status]}
      </span>
      <span className="min-w-0 flex-1">
        <span className="block truncate text-[var(--text)]" title={item.source}>
          {item.source}
          {item.output && item.output !== item.source && <span className="text-[var(--text-faint)]"> → {item.output}</span>}
        </span>
        {item.status === "working" && item.stage && <span className="block truncate text-[var(--text-faint)]">{item.stage}…</span>}
        {item.error && (
          <span className={`block ${item.status === "failed" ? "text-[var(--danger)]" : "text-[var(--text-dim)]"}`}>{item.error}</span>
        )}
      </span>
      {item.status === "done" && (
        <span className="shrink-0 whitespace-nowrap tabular-nums text-[var(--text-faint)]">
          {item.width} × {item.height} · {formatBytes(item.bytes ?? 0)}
        </span>
      )}
    </li>
  );
});

type Shown = "all" | "failed";

/** A batch under way or over: how far along, what happened to each picture, and what there is to save. */
const Progress = ({ run, onNew, onClose }: { run: BatchRun; onNew: () => void; onClose: () => void }) => {
  const [shown, setShown] = useState<Shown>("all");
  const counts = countsOf(run);
  const running = run.status === "running";
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!running) return;
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, [running]);

  const elapsed = (run.finishedAt ?? now) - run.startedAt;
  const left = running && counts.settled > 0 ? (elapsed / counts.settled) * (counts.total - counts.settled) : null;
  const percent = Math.round((counts.settled / Math.max(1, counts.total)) * 100);
  const troubled = run.items.filter((i) => i.status === "failed" || i.status === "skipped");
  const list = shown === "failed" ? troubled : run.items;
  const bytes = run.items.reduce((n, i) => n + (i.bytes ?? 0), 0);

  const headline = running
    ? tr("batchDialog.processingTotalOfTotal2", { total: Math.min(counts.total, counts.settled + 1), total2: counts.total })
    : run.status === "cancelled"
      ? tr("batchDialog.stoppedDoneOfTotalSaved", { done: counts.done, total: counts.total })
      : counts.failed + counts.skipped === 0
        ? tr("batchDialog.doneAllTotalPictureSavedPictures", { total: counts.total })
        : tr("batchDialog.doneDoneOfTotalSaved", { done: counts.done, total: counts.total });

  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-col gap-1.5">
        <div className="flex items-baseline justify-between gap-3">
          <strong role="status" aria-live="polite" className="text-sm font-semibold text-[var(--text)]">
            {headline}
          </strong>
          <span className="whitespace-nowrap text-[11px] tabular-nums text-[var(--text-faint)]">
            {formatDuration(elapsed)}
            {left !== null && tr("batchDialog.aboutLeft", { left: formatDuration(left) })}
          </span>
        </div>
        <div
          role="progressbar"
          aria-label={tr("batchDialog.batchProgress")}
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuenow={percent}
          className="h-1.5 w-full overflow-hidden rounded-full bg-[var(--surface-3)]"
        >
          <div className="h-full rounded-full bg-[var(--accent)] transition-[width] duration-150" style={{ width: `${percent}%` }} />
        </div>
        <p aria-label={tr("batchDialog.batchTally")} className="flex flex-wrap gap-x-4 gap-y-0.5 text-[11px] tabular-nums text-[var(--text-dim)]">
          <span style={{ color: STATUS_COLOR.done }}>{tr("batchDialog.doneSaved", { done: counts.done })}</span>
          <span style={{ color: counts.failed ? STATUS_COLOR.failed : undefined }}>{tr("batchDialog.failedFailed", { failed: counts.failed })}</span>
          {counts.skipped > 0 && <span>{tr("batchDialog.skippedSkipped", { skipped: counts.skipped })}</span>}
          {running ? <span>{tr("batchDialog.totalToGo", { total: counts.total - counts.settled })}</span> : counts.cancelled > 0 && <span>{tr("batchDialog.cancelledNotDone", { cancelled: counts.cancelled })}</span>}
          {bytes > 0 && <span>{tr("batchDialog.bytesWritten", { bytes: formatBytes(bytes) })}</span>}
        </p>
        <Note>
          {run.actionName ? tr("batchDialog.playingActionnameOnEachPictureSaving", { actionName: run.actionName, destination: run.destination }) : tr("batchDialog.savingToDestination", { destination: run.destination })}
          {running && run.destinationKind === "zip" && tr("batchDialog.theZipDownloadsWhenTheLast")}
          {running && tr("batchDialog.youCanCloseThisWindowAnd")}
        </Note>
      </div>

      <div className="flex items-center gap-1">
        {(["all", "failed"] as const).map((key) => (
          <button
            key={key}
            type="button"
            aria-pressed={shown === key}
            onClick={() => setShown(key)}
            className={`rounded-[5px] px-2 py-0.5 text-[11px] font-medium ${
              shown === key ? "bg-[var(--surface-3)] text-[var(--text)]" : "text-[var(--text-dim)] hover:text-[var(--text)]"
            }`}
          >
            {key === "all" ? tr("batchDialog.allTotal", { total: counts.total }) : tr("batchDialog.failedOrSkippedCount", { count: troubled.length })}
          </button>
        ))}
      </div>

      <ul aria-label={tr("batchDialog.pictures")} className="h-72 overflow-y-auto rounded-[var(--radius)] border border-[var(--border)] bg-[var(--surface-2)]">
        {list.length === 0 ? (
          <li className="px-2 py-3 text-center text-[11px] text-[var(--text-faint)]">{tr("batchDialog.nothingHasFailed")}</li>
        ) : (
          list.map((item) => <ItemRow key={item.index} item={item} />)
        )}
      </ul>

      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap gap-2">
          {!running &&
            run.downloads.map((d) => (
              <Button key={d.name} variant="primary" onClick={() => saveDownload(d.blob, d.name)} title={tr("batchDialog.filesPictureSizePictures", { files: d.files, size: formatBytes(d.blob.size) })}>
                {tr("batchDialog.saveName", { name: d.name })}
              </Button>
            ))}
          {!running && (
            <Button
              onClick={() => saveDownload(new Blob([batchLog(run)], { type: "text/csv" }), "batch-log.csv")}
              title={tr("batchDialog.whatHappenedToEveryPictureWith")}
            >
              {tr("batchDialog.saveLog")}
            </Button>
          )}
        </div>
        <div className="flex gap-2">
          {running ? (
            <>
              <Button variant="danger" onClick={cancelBatch} title={tr("batchDialog.stopAfterThePictureInHand")}>
                {tr("batchDialog.stopBatch")}
              </Button>
              <Button variant="primary" onClick={onClose}>
                {tr("batchDialog.runInBackground")}
              </Button>
            </>
          ) : (
            <>
              <Button onClick={onNew}>{tr("batchDialog.newBatch")}</Button>
              <Button variant="primary" onClick={onClose}>
                {tr("batchDialog.close")}
              </Button>
            </>
          )}
        </div>
      </div>
    </div>
  );
};

/**
 * File ▸ Batch process…: pick pictures, pick what is done to each (an
 * action, or nothing but converting), say how they are written — format,
 * size, names — and where, then let it run. The batch lives outside this
 * dialog (lib/batch/store), so closing the dialog doesn't stop it.
 */
const BatchDialog = ({
  onClose,
  notify,
  processor,
  canWebp = canWriteWebp(),
}: {
  onClose: () => void;
  notify: (tone: "info" | "error", message: string) => void;
  /** What turns one file into another. Default: the real thing, loaded when the batch starts. */
  processor?: Processor;
  /** Whether this browser writes WebP. Default: asked of the browser. */
  canWebp?: boolean;
}) => {
  const run = useBatchRun();
  const own = useActions();
  const actions = useMemo(() => allActions(own), [own]);
  const { scripts } = useScripts();
  const [settings, setSettings] = useState<BatchSettings>(loadSettings);
  const [files, setFiles] = useState<File[]>([]);
  const [left, setLeft] = useState(0);
  const [dragging, setDragging] = useState(false);
  const folderOk = canPickFolder();
  const [target, setTarget] = useState<"folder" | "zip">(folderOk ? "folder" : "zip");
  const [folder, setFolder] = useState<DirectoryHandle | null>(null);
  const [starting, setStarting] = useState(false);
  const filesRef = useRef<HTMLInputElement>(null);
  const dirRef = useRef<HTMLInputElement | null>(null);

  const patch = (next: Partial<BatchSettings>) => setSettings((prev) => ({ ...prev, ...next }));
  const patchResize = (next: Partial<BatchSettings["resize"]>) => setSettings((prev) => ({ ...prev, resize: { ...prev.resize, ...next } }));
  const patchNaming = (next: Partial<BatchSettings["naming"]>) => setSettings((prev) => ({ ...prev, naming: { ...prev.naming, ...next } }));
  useEffect(() => {
    try {
      localStorage.setItem(BATCH_SETTINGS_KEY, JSON.stringify(settings));
    } catch {
      // Remembering the settings is a convenience only.
    }
  }, [settings]);


  const addFiles = (list: Iterable<File>) => {
    const all = Array.from(list);
    const pictures = all.filter(isImageFile);
    setLeft((n) => n + all.length - pictures.length);
    setFiles((prev) => {
      const seen = new Set(prev.map(fileKey));
      return sortFiles([...prev, ...pictures.filter((f) => !seen.has(fileKey(f)) && seen.add(fileKey(f)))]);
    });
  };

  // An action that has since been deleted is no action.
  const action = settings.actionId ? actions.find((a) => a.id === settings.actionId) ?? null : null;
  const support = action ? batchSupport(action) : null;
  // A script that has since been deleted is no script.
  const script = settings.scriptId ? scripts.find((s) => s.id === settings.scriptId) ?? null : null;
  const { format, resize, naming } = settings;
  const formats = useMemo(() => files.map((f) => formatFor(f, format, canWebp)), [files, format, canWebp]);
  const names = useMemo(() => planNames(files, formats, naming), [files, formats, naming]);
  const lossy = format === "original" ? formats.some((f) => f !== "png") || files.length === 0 : format !== "png";
  const sequence = usesSequence(naming);
  const totalBytes = files.reduce((n, f) => n + f.size, 0);
  const flattened = format === "jpeg";

  const problem =
    files.length === 0
      ? tr("batchDialog.addSomePicturesFirst")
      : support && support.steps === 0
        ? tr("batchDialog.nameHasNoStepsSwitchedOn", { name: action?.name ?? "" })
        : support && support.blocked.length > 0
          ? tr("batchDialog.nameHasCountStepsABatch", { name: action?.name ?? "", count: support.blocked.length })
          : format === "webp" && !canWebp
            ? tr("batchDialog.thisBrowserCannotWriteWebpFiles")
            : null;

  const start = async () => {
    if (problem || starting) return;
    setStarting(true);
    try {
      let dir = folder;
      if (target === "folder" && !dir) {
        dir = await pickFolder();
        if (!dir) return;
        setFolder(dir);
      }
      const process = processor ?? (await import("../lib/batch/process")).processImage;
      const stamp = new Date().toISOString().slice(0, 16).replace(/[-:]/g, "").replace("T", "-");
      const destination =
        target === "folder" && dir
          ? folderDestination(dir, new Set(plannedNames(files, settings, canWebp).map((n) => n.toLowerCase())))
          : zipDestination(`batch-${stamp}`);
      void startBatch({
        files,
        settings,
        action,
        script: script ? { name: script.name, source: script.source } : null,
        destination,
        process,
        canWebp,
        // One zip is handed over as soon as it is ready; several wait for their buttons.
        onDownloads: (d) => d.length === 1 && saveDownload(d[0].blob, d[0].name),
      }).catch((error: unknown) => notify("error", error instanceof Error ? error.message : tr("batchDialog.theBatchCouldntStart")));
    } catch (error) {
      notify("error", error instanceof Error ? error.message : tr("batchDialog.theBatchCouldntStart"));
    } finally {
      setStarting(false);
    }
  };

  if (run) {
    return (
      // Closing never stops it: the batch lives in its store, not in this window.
      <Modal title={tr("batchDialog.batchProcess")} onClose={onClose} width="46rem">
        <Progress
          run={run}
          onClose={onClose}
          onNew={() => {
            clearBatchRun();
            setFiles([]);
            setLeft(0);
          }}
        />
      </Modal>
    );
  }

  const example = files.length > 0 ? `${files[0].name} → ${names[0]}` : null;
  const lastExample = files.length > 1 ? `${files[files.length - 1].name} → ${names[names.length - 1]}` : null;

  return (
    <Modal title={tr("batchDialog.batchProcess")} onClose={onClose} width="58rem">
      {/* The settings scroll on a short window; the Process button below them never leaves it. */}
      <div className="flex max-h-[calc(100vh-14rem)] gap-5 overflow-y-auto pr-1">
        {/* ---------- Pictures ---------- */}
        <div className="flex w-[19rem] shrink-0 flex-col gap-2">
          <Section title={tr("batchDialog.n1Pictures")}>
            <div
              data-dropzone=""
              onDragOver={(e) => {
                e.preventDefault();
                setDragging(true);
              }}
              onDragLeave={() => setDragging(false)}
              onDrop={(e) => {
                e.preventDefault();
                e.stopPropagation();
                setDragging(false);
                addFiles(e.dataTransfer.files);
              }}
              className={`flex flex-col gap-2 rounded-[var(--radius)] border border-dashed p-2 ${
                dragging ? "border-[var(--accent)] bg-[var(--accent-soft)]" : "border-[var(--border-strong)]"
              }`}
            >
              <div className="flex flex-wrap gap-2">
                <Button onClick={() => filesRef.current?.click()}>{tr("batchDialog.addPictures")}</Button>
                <Button onClick={() => dirRef.current?.click()} title={tr("batchDialog.everyPictureInAFolderAnd")}>
                  {tr("batchDialog.addAFolder")}
                </Button>
                {files.length > 0 && (
                  <Button
                    variant="ghost"
                    onClick={() => {
                      setFiles([]);
                      setLeft(0);
                    }}
                  >
                    {tr("common.clear")}
                  </Button>
                )}
              </div>
              <input
                ref={filesRef}
                type="file"
                multiple
                accept="image/*"
                aria-label={tr("batchDialog.picturesToProcess")}
                className="sr-only"
                tabIndex={-1}
                onChange={(e) => {
                  addFiles(e.target.files ?? []);
                  e.target.value = "";
                }}
              />
              <input
                // React has no prop for it: a folder picker is this attribute on a file input. Set as the input
                // appears, which may be after a finished batch's results were showing.
                ref={(el) => {
                  dirRef.current = el;
                  el?.setAttribute("webkitdirectory", "");
                }}
                type="file"
                multiple
                aria-label={tr("batchDialog.folderOfPicturesToProcess")}
                className="sr-only"
                tabIndex={-1}
                onChange={(e) => {
                  addFiles(e.target.files ?? []);
                  e.target.value = "";
                }}
              />
              <p role="status" className="text-[11px] text-[var(--text-dim)]">
                {files.length === 0 ? tr("batchDialog.orDropPicturesHere") : tr("batchDialog.countPictureTotalbytesPictures", { count: files.length, totalBytes: formatBytes(totalBytes) })}
              </p>
              {left > 0 && <Note>{tr("batchDialog.leftFileThatIsntAPicture", { left })}</Note>}
            </div>
            {files.length > 0 && (
              <ul aria-label={tr("batchDialog.chosenPictures")} className="h-64 overflow-y-auto rounded-[var(--radius)] border border-[var(--border)] bg-[var(--surface-2)]">
                {files.slice(0, LIST_LIMIT).map((f, i) => (
                  <li key={fileKey(f)} className="flex items-center gap-2 border-b border-[var(--border)] px-2 py-0.5 text-[11px] last:border-b-0">
                    <span className="min-w-0 flex-1 truncate text-[var(--text)]" title={`${f.webkitRelativePath || f.name} → ${names[i]}`}>
                      {f.name}
                    </span>
                    <span className="shrink-0 tabular-nums text-[var(--text-faint)]">{formatBytes(f.size)}</span>
                    <button
                      type="button"
                      aria-label={tr("batchDialog.removeName", { name: f.name })}
                      className="shrink-0 rounded px-1 text-[var(--text-faint)] hover:text-[var(--danger)]"
                      onClick={() => setFiles((prev) => prev.filter((x) => x !== f))}
                    >
                      ×
                    </button>
                  </li>
                ))}
                {files.length > LIST_LIMIT && (
                  <li className="px-2 py-1 text-[11px] text-[var(--text-faint)]">{tr("batchDialog.andCountMore", { count: files.length - LIST_LIMIT })}</li>
                )}
              </ul>
            )}
          </Section>
        </div>

        {/* ---------- Settings ---------- */}
        <div className="flex min-w-0 flex-1 flex-col gap-4">
          <Section title={tr("batchDialog.n2WhatToDo")}>
            <Select<string>
              label={tr("batchDialog.action")}
              value={action?.id ?? ""}
              options={[{ label: tr("batchDialog.noneConvertResizeAndRenameOnly"), value: "" }, ...actions.map((a) => ({ label: a.builtIn ? tr("batchDialog.nameBuiltIn", { name: a.name }) : a.name, value: a.id }))]}
              onChange={(id) => patch({ actionId: id || null })}
            />
            {action && support ? (
              support.blocked.length > 0 ? (
                <div role="alert" className="flex flex-col gap-0.5">
                  <Note tone="danger">
                    {tr("batchDialog.countStepOfNameCantRun", { count: support.blocked.length, name: action.name })}
                  </Note>
                  {support.blocked.slice(0, 4).map((b, i) => (
                    <Note key={i}>
                      “{b.label}” — {b.reason}.
                    </Note>
                  ))}
                </div>
              ) : (
                <Note>
                  {tr("batchDialog.playsStepsStepOnEachPicture", { steps: support.steps })}
                </Note>
              )
            ) : (
              <Note>{tr("batchDialog.recordWhatYouWantDoneOnce")}</Note>
            )}
            <Select<string>
              label={tr("batchDialog.thenRunScript")}
              value={script?.id ?? ""}
              options={[{ label: tr("batchDialog.noScript"), value: "" }, ...scripts.map((s) => ({ label: s.name, value: s.id }))]}
              onChange={(id) => patch({ scriptId: id || null })}
            />
            <Note>{script ? tr("batchDialog.nameRunsOnEachPictureAfter", { name: script.name }) : tr("batchDialog.aScriptSavedInTheScript")}</Note>
          </Section>

          <Section title={tr("batchDialog.n3Output")}>
            <div className="grid grid-cols-2 gap-x-3 gap-y-2">
              <Select<BatchFormat>
                label={tr("batchDialog.format")}
                value={format}
                options={[
                  { label: tr("batchDialog.sameAsTheOriginal"), value: "original" },
                  ...OUT_FORMATS.filter((f) => f.value !== "webp" || canWebp).map((f) => ({ label: f.label, value: f.value as OutFormat })),
                ]}
                onChange={(next) => patch({ format: next })}
              />
              <Select<ResizeMode> label={tr("common.size")} value={resize.mode} options={RESIZE_MODES} onChange={(mode) => patchResize({ mode })} />
              {lossy ? (
                <Slider label={tr("common.quality")} value={settings.quality} min={1} max={100} step={1} resetTo={90} onChange={(quality) => patch({ quality })} />
              ) : (
                <span />
              )}
              <div className="flex items-end gap-2">
                {resize.mode === "scale" && (
                  <NumberInput label={tr("batchDialog.percent")} value={resize.percent} min={0} max={1000} step={5} suffix="%" noScrub onChange={(percent) => patchResize({ percent })} />
                )}
                {(resize.mode === "fit" || resize.mode === "width") && (
                  <NumberInput label={tr("common.width")} value={resize.width} min={0} max={MAX_OUTPUT_PX} step={1} integer suffix="px" noScrub onChange={(width) => patchResize({ width })} />
                )}
                {(resize.mode === "fit" || resize.mode === "height") && (
                  <NumberInput label={tr("common.height")} value={resize.height} min={0} max={MAX_OUTPUT_PX} step={1} integer suffix="px" noScrub onChange={(height) => patchResize({ height })} />
                )}
                {resize.mode === "longEdge" && (
                  <NumberInput label={tr("batchDialog.longEdge")} value={resize.edge} min={0} max={MAX_OUTPUT_PX} step={1} integer suffix="px" noScrub onChange={(edge) => patchResize({ edge })} />
                )}
              </div>
            </div>
            {resize.mode !== "original" && resize.mode !== "scale" && (
              <Toggle label={tr("batchDialog.enlargePicturesSmallerThanThis")} checked={resize.enlarge} onChange={(enlarge) => patchResize({ enlarge })} />
            )}
            <Note>
              {tr("batchDialog.eachPictureComesOutResizeProportions", { resize: describeResize(resize) })}
              {format === "original" && tr("batchDialog.gifBmpAvifAndSvgPictures")}
              {flattened && tr("batchDialog.jpegHasNoTransparencyTransparentAreas")}
            </Note>
          </Section>

          <Section title={tr("batchDialog.n4FileNames")}>
            <div className="grid grid-cols-2 gap-x-3 gap-y-2">
              <Select<"original" | "custom">
                label={tr("common.name")}
                value={naming.base}
                options={[
                  { label: tr("batchDialog.theOriginalFileName"), value: "original" },
                  { label: tr("batchDialog.theSameNameForAll"), value: "custom" },
                ]}
                onChange={(base) => patchNaming({ base })}
              />
              {naming.base === "custom" ? <TextInput label={tr("batchDialog.nameForAll")} value={naming.custom} onChange={(custom) => patchNaming({ custom })} /> : <span />}
              <TextInput label={tr("batchDialog.textBefore")} value={naming.prefix} placeholder={tr("batchDialog.none")} onChange={(prefix) => patchNaming({ prefix })} />
              <TextInput label={tr("batchDialog.textAfter")} value={naming.suffix} placeholder={tr("batchDialog.none")} onChange={(suffix) => patchNaming({ suffix })} />
            </div>
            <Toggle
              label={tr("batchDialog.addASequenceNumber")}
              checked={sequence}
              onChange={(on) => {
                // One name for every file needs the number to tell them apart.
                if (naming.base !== "custom") patchNaming({ sequence: on });
              }}
            />
            {sequence && (
              <div className="grid grid-cols-3 gap-x-3">
                <NumberInput label={tr("batchDialog.startAt")} value={naming.start} min={0} allowMin max={99_999_999} step={1} integer noScrub onChange={(start) => patchNaming({ start })} />
                <NumberInput
                  label={tr("batchDialog.digits")}
                  value={naming.digits}
                  min={0}
                  max={8}
                  step={1}
                  integer
                  noScrub
                  hint={files.length > 0 && sequenceDigits(naming, files.length) > naming.digits ? tr("batchDialog.namingAreNeeded", { naming: sequenceDigits(naming, files.length) }) : undefined}
                  onChange={(digits) => patchNaming({ digits })}
                />
                <Select<string> label={tr("batchDialog.joinedBy")} value={naming.separator} options={SEPARATOR_OPTIONS} onChange={(separator) => patchNaming({ separator: separator as Separator })} />
              </div>
            )}
            <Note>
              {naming.base === "custom" && tr("batchDialog.everyFileGetsTheSameName")}
              {example ? (
                <span data-name-example="">
                  {example}
                  {lastExample && ` … ${lastExample}`}
                </span>
              ) : (
                tr("batchDialog.addPicturesToSeeWhatThey")
              )}
            </Note>
          </Section>

          <Section title={tr("batchDialog.n5SaveTo")}>
            {folderOk ? (
              <div role="radiogroup" aria-label={tr("batchDialog.saveTo")} className="flex flex-col gap-1.5">
                <label className="flex items-center gap-2 text-[11px] text-[var(--text)]">
                  <input type="radio" name="batch-target" checked={target === "folder"} onChange={() => setTarget("folder")} />
                  <span>{tr("batchDialog.aFolderOnThisComputer")}</span>
                  <Button
                    onClick={async () => {
                      const dir = await pickFolder().catch(() => null);
                      if (dir) {
                        setFolder(dir);
                        setTarget("folder");
                      }
                    }}
                  >
                    {folder ? tr("batchDialog.change") : tr("batchDialog.choose")}
                  </Button>
                  <span className="min-w-0 truncate text-[var(--text-dim)]">{folder ? folder.name : tr("batchDialog.askedForWhenTheBatchStarts")}</span>
                </label>
                <label className="flex items-center gap-2 text-[11px] text-[var(--text)]">
                  <input type="radio" name="batch-target" checked={target === "zip"} onChange={() => setTarget("zip")} />
                  <span>{tr("batchDialog.oneZipDownloadedWhenTheBatch")}</span>
                </label>
                {target === "folder" && (
                  <div className="w-64">
                    <Select<ExistsPolicy> label={tr("batchDialog.ifAFileOfThatName")} value={settings.onExists} options={EXISTS_OPTIONS} onChange={(onExists) => patch({ onExists })} />
                  </div>
                )}
                <Note>
                  {target === "folder"
                    ? tr("batchDialog.eachPictureIsOnDiskThe")
                    : tr("batchDialog.everythingIsKeptUntilTheLast")}
                </Note>
              </div>
            ) : (
              <Note>
                {tr("batchDialog.thePicturesAreDownloadedTogetherAs")}
              </Note>
            )}
          </Section>
        </div>
      </div>

      <div className="mt-4 flex items-center justify-between gap-3 border-t border-[var(--border)] pt-3">
        <span role={problem && files.length > 0 ? "alert" : undefined} className={`text-[11px] ${problem && files.length > 0 ? "font-medium text-[var(--danger)]" : "text-[var(--text-faint)]"}`}>
          {problem ?? tr("batchDialog.itRunsInTheBackgroundYou")}
        </span>
        <div className="flex gap-2">
          <Button onClick={onClose}>{tr("batchDialog.close")}</Button>
          <Button variant="primary" disabled={!!problem || starting} onClick={() => void start()}>
            {files.length > 0 ? tr("batchDialog.processCountPicturePictures", { count: files.length }) : tr("batchDialog.process")}
          </Button>
        </div>
      </div>
    </Modal>
  );
};

export default BatchDialog;
