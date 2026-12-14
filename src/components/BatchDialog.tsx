import { memo, useEffect, useMemo, useRef, useState } from "react";
import { Modal } from "./Dialogs";
import { Button, NumberInput, Select, Slider, TextInput, Toggle } from "./controls";
import { allActions, useActions } from "../lib/actions/store";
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

export const BATCH_SETTINGS_KEY = "label-number-generator:batch:v1";

const loadSettings = (): BatchSettings => {
  try {
    return sanitizeBatch(JSON.parse(localStorage.getItem(BATCH_SETTINGS_KEY) ?? "null"));
  } catch {
    return sanitizeBatch(null);
  }
};

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

const fileKey = (f: File) => `${f.webkitRelativePath || f.name}|${f.size}|${f.lastModified}`;

/** Rows of a long list drawn at once; the rest are counted. */
const LIST_LIMIT = 150;

const RESIZE_MODES: { label: string; value: ResizeMode }[] = [
  { label: "Original size", value: "original" },
  { label: "Scale by a percentage", value: "scale" },
  { label: "Fit inside a box", value: "fit" },
  { label: "Set the width", value: "width" },
  { label: "Set the height", value: "height" },
  { label: "Set the long edge", value: "longEdge" },
];

const SEPARATOR_OPTIONS: { label: string; value: string }[] = [
  { label: "Hyphen ( - )", value: "-" },
  { label: "Underscore ( _ )", value: "_" },
  { label: "Space", value: " " },
  { label: "Nothing", value: "" },
];

const EXISTS_OPTIONS: { label: string; value: ExistsPolicy }[] = [
  { label: "Keep both (add a number)", value: "rename" },
  { label: "Skip the picture", value: "skip" },
  { label: "Replace the file", value: "overwrite" },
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
  queued: "Waiting",
  working: "Working",
  done: "Done",
  failed: "Failed",
  skipped: "Skipped",
  cancelled: "Not done",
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
    ? `Processing ${Math.min(counts.total, counts.settled + 1)} of ${counts.total}…`
    : run.status === "cancelled"
      ? `Stopped: ${counts.done} of ${counts.total} saved`
      : counts.failed + counts.skipped === 0
        ? `Done: all ${plural(counts.total, "picture")} saved`
        : `Done: ${counts.done} of ${counts.total} saved`;

  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-col gap-1.5">
        <div className="flex items-baseline justify-between gap-3">
          <strong role="status" aria-live="polite" className="text-sm font-semibold text-[var(--text)]">
            {headline}
          </strong>
          <span className="whitespace-nowrap text-[11px] tabular-nums text-[var(--text-faint)]">
            {formatDuration(elapsed)}
            {left !== null && ` · about ${formatDuration(left)} left`}
          </span>
        </div>
        <div
          role="progressbar"
          aria-label="Batch progress"
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuenow={percent}
          className="h-1.5 w-full overflow-hidden rounded-full bg-[var(--surface-3)]"
        >
          <div className="h-full rounded-full bg-[var(--accent)] transition-[width] duration-150" style={{ width: `${percent}%` }} />
        </div>
        <p aria-label="Batch tally" className="flex flex-wrap gap-x-4 gap-y-0.5 text-[11px] tabular-nums text-[var(--text-dim)]">
          <span style={{ color: STATUS_COLOR.done }}>{counts.done} saved</span>
          <span style={{ color: counts.failed ? STATUS_COLOR.failed : undefined }}>{counts.failed} failed</span>
          {counts.skipped > 0 && <span>{counts.skipped} skipped</span>}
          {running ? <span>{counts.total - counts.settled} to go</span> : counts.cancelled > 0 && <span>{counts.cancelled} not done</span>}
          {bytes > 0 && <span>{formatBytes(bytes)} written</span>}
        </p>
        <Note>
          {run.actionName ? `Playing “${run.actionName}” on each picture, saving to ${run.destination}.` : `Saving to ${run.destination}.`}
          {running && run.destinationKind === "zip" && " The zip downloads when the last picture is done."}
          {running && " You can close this window and keep working: the batch carries on, and File ▸ Batch process… brings this back."}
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
            {key === "all" ? `All (${counts.total})` : `Failed or skipped (${troubled.length})`}
          </button>
        ))}
      </div>

      <ul aria-label="Pictures" className="h-72 overflow-y-auto rounded-[var(--radius)] border border-[var(--border)] bg-[var(--surface-2)]">
        {list.length === 0 ? (
          <li className="px-2 py-3 text-center text-[11px] text-[var(--text-faint)]">Nothing has failed.</li>
        ) : (
          list.map((item) => <ItemRow key={item.index} item={item} />)
        )}
      </ul>

      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap gap-2">
          {!running &&
            run.downloads.map((d) => (
              <Button key={d.name} variant="primary" onClick={() => saveDownload(d.blob, d.name)} title={`${plural(d.files, "picture")}, ${formatBytes(d.blob.size)}`}>
                Save {d.name}
              </Button>
            ))}
          {!running && (
            <Button
              onClick={() => saveDownload(new Blob([batchLog(run)], { type: "text/csv" }), "batch-log.csv")}
              title="What happened to every picture, with the error where there was one, as a spreadsheet"
            >
              Save log
            </Button>
          )}
        </div>
        <div className="flex gap-2">
          {running ? (
            <>
              <Button variant="danger" onClick={cancelBatch} title="Stop after the picture in hand. What is already saved stays.">
                Stop batch
              </Button>
              <Button variant="primary" onClick={onClose}>
                Run in background
              </Button>
            </>
          ) : (
            <>
              <Button onClick={onNew}>New batch</Button>
              <Button variant="primary" onClick={onClose}>
                Close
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
  const { format, resize, naming } = settings;
  const formats = useMemo(() => files.map((f) => formatFor(f, format, canWebp)), [files, format, canWebp]);
  const names = useMemo(() => planNames(files, formats, naming), [files, formats, naming]);
  const lossy = format === "original" ? formats.some((f) => f !== "png") || files.length === 0 : format !== "png";
  const sequence = usesSequence(naming);
  const totalBytes = files.reduce((n, f) => n + f.size, 0);
  const flattened = format === "jpeg";

  const problem =
    files.length === 0
      ? "Add some pictures first."
      : support && support.steps === 0
        ? `“${action?.name}” has no steps switched on.`
        : support && support.blocked.length > 0
          ? `“${action?.name}” has ${plural(support.blocked.length, "step")} a batch can’t run.`
          : format === "webp" && !canWebp
            ? "This browser cannot write WebP files."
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
        destination,
        process,
        canWebp,
        // One zip is handed over as soon as it is ready; several wait for their buttons.
        onDownloads: (d) => d.length === 1 && saveDownload(d[0].blob, d[0].name),
      }).catch((error: unknown) => notify("error", error instanceof Error ? error.message : "The batch couldn’t start."));
    } catch (error) {
      notify("error", error instanceof Error ? error.message : "The batch couldn’t start.");
    } finally {
      setStarting(false);
    }
  };

  if (run) {
    return (
      // Closing never stops it: the batch lives in its store, not in this window.
      <Modal title="Batch process" onClose={onClose} width="46rem">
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
    <Modal title="Batch process" onClose={onClose} width="58rem">
      {/* The settings scroll on a short window; the Process button below them never leaves it. */}
      <div className="flex max-h-[calc(100vh-14rem)] gap-5 overflow-y-auto pr-1">
        {/* ---------- Pictures ---------- */}
        <div className="flex w-[19rem] shrink-0 flex-col gap-2">
          <Section title="1 · Pictures">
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
                <Button onClick={() => filesRef.current?.click()}>Add pictures…</Button>
                <Button onClick={() => dirRef.current?.click()} title="Every picture in a folder, and in the folders inside it">
                  Add a folder…
                </Button>
                {files.length > 0 && (
                  <Button
                    variant="ghost"
                    onClick={() => {
                      setFiles([]);
                      setLeft(0);
                    }}
                  >
                    Clear
                  </Button>
                )}
              </div>
              <input
                ref={filesRef}
                type="file"
                multiple
                accept="image/*"
                aria-label="Pictures to process"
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
                aria-label="Folder of pictures to process"
                className="sr-only"
                tabIndex={-1}
                onChange={(e) => {
                  addFiles(e.target.files ?? []);
                  e.target.value = "";
                }}
              />
              <p role="status" className="text-[11px] text-[var(--text-dim)]">
                {files.length === 0 ? "Or drop pictures here." : `${plural(files.length, "picture")} · ${formatBytes(totalBytes)}`}
              </p>
              {left > 0 && <Note>{plural(left, "file")} that {left === 1 ? "isn’t a picture was" : "aren’t pictures were"} left out.</Note>}
            </div>
            {files.length > 0 && (
              <ul aria-label="Chosen pictures" className="h-64 overflow-y-auto rounded-[var(--radius)] border border-[var(--border)] bg-[var(--surface-2)]">
                {files.slice(0, LIST_LIMIT).map((f, i) => (
                  <li key={fileKey(f)} className="flex items-center gap-2 border-b border-[var(--border)] px-2 py-0.5 text-[11px] last:border-b-0">
                    <span className="min-w-0 flex-1 truncate text-[var(--text)]" title={`${f.webkitRelativePath || f.name} → ${names[i]}`}>
                      {f.name}
                    </span>
                    <span className="shrink-0 tabular-nums text-[var(--text-faint)]">{formatBytes(f.size)}</span>
                    <button
                      type="button"
                      aria-label={`Remove ${f.name}`}
                      className="shrink-0 rounded px-1 text-[var(--text-faint)] hover:text-[var(--danger)]"
                      onClick={() => setFiles((prev) => prev.filter((x) => x !== f))}
                    >
                      ×
                    </button>
                  </li>
                ))}
                {files.length > LIST_LIMIT && (
                  <li className="px-2 py-1 text-[11px] text-[var(--text-faint)]">…and {files.length - LIST_LIMIT} more</li>
                )}
              </ul>
            )}
          </Section>
        </div>

        {/* ---------- Settings ---------- */}
        <div className="flex min-w-0 flex-1 flex-col gap-4">
          <Section title="2 · What to do">
            <Select<string>
              label="Action"
              value={action?.id ?? ""}
              options={[{ label: "None — convert, resize and rename only", value: "" }, ...actions.map((a) => ({ label: a.builtIn ? `${a.name} (built in)` : a.name, value: a.id }))]}
              onChange={(id) => patch({ actionId: id || null })}
            />
            {action && support ? (
              support.blocked.length > 0 ? (
                <div role="alert" className="flex flex-col gap-0.5">
                  <Note tone="danger">
                    {plural(support.blocked.length, "step")} of “{action.name}” can’t run in a batch. Switch {support.blocked.length === 1 ? "it" : "them"} off in the
                    Actions panel, or pick another action:
                  </Note>
                  {support.blocked.slice(0, 4).map((b, i) => (
                    <Note key={i}>
                      “{b.label}” — {b.reason}.
                    </Note>
                  ))}
                </div>
              ) : (
                <Note>
                  Plays {plural(support.steps, "step")} on each picture, which starts as one selected layer the size of its pixels. A picture a step can’t apply
                  to is logged and skipped; the rest carry on.
                </Note>
              )
            ) : (
              <Note>Record what you want done once in the Actions panel, then pick it here to do it to every picture.</Note>
            )}
          </Section>

          <Section title="3 · Output">
            <div className="grid grid-cols-2 gap-x-3 gap-y-2">
              <Select<BatchFormat>
                label="Format"
                value={format}
                options={[
                  { label: "Same as the original", value: "original" },
                  ...OUT_FORMATS.filter((f) => f.value !== "webp" || canWebp).map((f) => ({ label: f.label, value: f.value as OutFormat })),
                ]}
                onChange={(next) => patch({ format: next })}
              />
              <Select<ResizeMode> label="Size" value={resize.mode} options={RESIZE_MODES} onChange={(mode) => patchResize({ mode })} />
              {lossy ? (
                <Slider label="Quality" value={settings.quality} min={1} max={100} step={1} resetTo={90} onChange={(quality) => patch({ quality })} />
              ) : (
                <span />
              )}
              <div className="flex items-end gap-2">
                {resize.mode === "scale" && (
                  <NumberInput label="Percent" value={resize.percent} min={0} max={1000} step={5} suffix="%" noScrub onChange={(percent) => patchResize({ percent })} />
                )}
                {(resize.mode === "fit" || resize.mode === "width") && (
                  <NumberInput label="Width" value={resize.width} min={0} max={MAX_OUTPUT_PX} step={1} integer suffix="px" noScrub onChange={(width) => patchResize({ width })} />
                )}
                {(resize.mode === "fit" || resize.mode === "height") && (
                  <NumberInput label="Height" value={resize.height} min={0} max={MAX_OUTPUT_PX} step={1} integer suffix="px" noScrub onChange={(height) => patchResize({ height })} />
                )}
                {resize.mode === "longEdge" && (
                  <NumberInput label="Long edge" value={resize.edge} min={0} max={MAX_OUTPUT_PX} step={1} integer suffix="px" noScrub onChange={(edge) => patchResize({ edge })} />
                )}
              </div>
            </div>
            {resize.mode !== "original" && resize.mode !== "scale" && (
              <Toggle label="Enlarge pictures smaller than this" checked={resize.enlarge} onChange={(enlarge) => patchResize({ enlarge })} />
            )}
            <Note>
              Each picture comes out {describeResize(resize)}, proportions kept.
              {format === "original" && " GIF, BMP, AVIF and SVG pictures are written as PNG: a browser can read those formats but not write them."}
              {flattened && " JPEG has no transparency: transparent areas come out white."}
            </Note>
          </Section>

          <Section title="4 · File names">
            <div className="grid grid-cols-2 gap-x-3 gap-y-2">
              <Select<"original" | "custom">
                label="Name"
                value={naming.base}
                options={[
                  { label: "The original file name", value: "original" },
                  { label: "The same name for all", value: "custom" },
                ]}
                onChange={(base) => patchNaming({ base })}
              />
              {naming.base === "custom" ? <TextInput label="Name for all" value={naming.custom} onChange={(custom) => patchNaming({ custom })} /> : <span />}
              <TextInput label="Text before" value={naming.prefix} placeholder="none" onChange={(prefix) => patchNaming({ prefix })} />
              <TextInput label="Text after" value={naming.suffix} placeholder="none" onChange={(suffix) => patchNaming({ suffix })} />
            </div>
            <Toggle
              label="Add a sequence number"
              checked={sequence}
              onChange={(on) => {
                // One name for every file needs the number to tell them apart.
                if (naming.base !== "custom") patchNaming({ sequence: on });
              }}
            />
            {sequence && (
              <div className="grid grid-cols-3 gap-x-3">
                <NumberInput label="Start at" value={naming.start} min={0} allowMin max={99_999_999} step={1} integer noScrub onChange={(start) => patchNaming({ start })} />
                <NumberInput
                  label="Digits"
                  value={naming.digits}
                  min={0}
                  max={8}
                  step={1}
                  integer
                  noScrub
                  hint={files.length > 0 && sequenceDigits(naming, files.length) > naming.digits ? `${sequenceDigits(naming, files.length)} are needed` : undefined}
                  onChange={(digits) => patchNaming({ digits })}
                />
                <Select<string> label="Joined by" value={naming.separator} options={SEPARATOR_OPTIONS} onChange={(separator) => patchNaming({ separator: separator as Separator })} />
              </div>
            )}
            <Note>
              {naming.base === "custom" && "Every file gets the same name, so the number is always added. "}
              {example ? (
                <span data-name-example="">
                  {example}
                  {lastExample && ` … ${lastExample}`}
                </span>
              ) : (
                "Add pictures to see what they will be called."
              )}
            </Note>
          </Section>

          <Section title="5 · Save to">
            {folderOk ? (
              <div role="radiogroup" aria-label="Save to" className="flex flex-col gap-1.5">
                <label className="flex items-center gap-2 text-[11px] text-[var(--text)]">
                  <input type="radio" name="batch-target" checked={target === "folder"} onChange={() => setTarget("folder")} />
                  <span>A folder on this computer</span>
                  <Button
                    onClick={async () => {
                      const dir = await pickFolder().catch(() => null);
                      if (dir) {
                        setFolder(dir);
                        setTarget("folder");
                      }
                    }}
                  >
                    {folder ? "Change…" : "Choose…"}
                  </Button>
                  <span className="min-w-0 truncate text-[var(--text-dim)]">{folder ? folder.name : "asked for when the batch starts"}</span>
                </label>
                <label className="flex items-center gap-2 text-[11px] text-[var(--text)]">
                  <input type="radio" name="batch-target" checked={target === "zip"} onChange={() => setTarget("zip")} />
                  <span>One zip, downloaded when the batch is done</span>
                </label>
                {target === "folder" && (
                  <div className="w-64">
                    <Select<ExistsPolicy> label="If a file of that name is already there" value={settings.onExists} options={EXISTS_OPTIONS} onChange={(onExists) => patch({ onExists })} />
                  </div>
                )}
                <Note>
                  {target === "folder"
                    ? "Each picture is on disk the moment it is done, so nothing finished is lost if the batch is stopped."
                    : "Everything is kept until the last picture is done, then downloaded together. Stopping early still gives a zip of what was finished."}
                </Note>
              </div>
            ) : (
              <Note>
                The pictures are downloaded together as one zip when the batch is done. (Chrome and Edge can write straight into a folder instead; this browser can’t.)
              </Note>
            )}
          </Section>
        </div>
      </div>

      <div className="mt-4 flex items-center justify-between gap-3 border-t border-[var(--border)] pt-3">
        <span role={problem && files.length > 0 ? "alert" : undefined} className={`text-[11px] ${problem && files.length > 0 ? "font-medium text-[var(--danger)]" : "text-[var(--text-faint)]"}`}>
          {problem ?? "It runs in the background: you can close this window and keep working."}
        </span>
        <div className="flex gap-2">
          <Button onClick={onClose}>Close</Button>
          <Button variant="primary" disabled={!!problem || starting} onClick={() => void start()}>
            {files.length > 0 ? `Process ${plural(files.length, "picture")}` : "Process"}
          </Button>
        </div>
      </div>
    </Modal>
  );
};

export default BatchDialog;
