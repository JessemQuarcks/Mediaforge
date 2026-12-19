/**
 * Running a batch: every picture in turn through `process`, each result
 * written to the destination, and the store told how it went.
 *
 * One picture going wrong never stops the rest: its error is logged against
 * it and the batch moves on. Cancelling stops after the picture in hand;
 * what is already written stays written.
 */
import type { ActionDef } from "../actions/model";
import { startActivity } from "../jobs/activity";
import type { Destination } from "./output";
import type { BatchSettings } from "./plan";
import { formatFor, planNames } from "./plan";
import type { Processor } from "./process";
import type { BatchItem, BatchRun } from "./store";
import { countsOf, getBatchRun, isBatchRunning, setBatchRun, updateBatchItem } from "./store";
import { tr } from "../../i18n";

export interface BatchRequest {
  files: File[];
  settings: BatchSettings;
  /** The action `settings.actionId` names, already looked up; null for none. */
  action: ActionDef | null;
  /** The script `settings.scriptId` names, already looked up; run on every picture after the action. */
  script?: { name: string; source: string } | null;
  destination: Destination;
  /** What turns one file into another. */
  process: Processor;
  /** Whether this browser writes WebP ("same as original" then keeps WebP as WebP). */
  canWebp?: boolean;
  /** Pictures worked on at once. Default: two when only converting, one when an action plays. */
  concurrency?: number;
  /** The longest one picture may take, ms, before it is given up on and the batch moves on. */
  timeoutMs?: number;
  /** Hears what is left to save once it is over (a zip): the caller hands it to the browser. */
  onDownloads?: (downloads: BatchRun["downloads"]) => void;
}

/** A picture that takes this long is stuck, not slow. */
export const ITEM_TIMEOUT_MS = 5 * 60_000;

let nextId = 1;

const isAbort = (error: unknown) => error instanceof Error && error.name === "AbortError";

/** Let the page breathe between pictures: input, paint, and a Cancel click all get their turn. */
const breathe = () => new Promise<void>((resolve) => setTimeout(resolve, 0));

const leaving = (event: BeforeUnloadEvent) => {
  event.preventDefault();
  event.returnValue = "";
};

/** The names every picture is planned to be saved under, for a destination to steer renamed files clear of. */
export const plannedNames = (files: File[], settings: BatchSettings, canWebp = true): string[] =>
  planNames(
    files,
    files.map((f) => formatFor(f, settings.format, canWebp)),
    settings.naming
  );

/**
 * Start a batch. Resolves when it is over — finished or cancelled — with how
 * it went; never rejects for a picture's sake. Only one runs at a time.
 */
export const startBatch = async (req: BatchRequest): Promise<BatchRun> => {
  if (isBatchRunning()) throw new Error(tr("batch.run.aBatchIsAlreadyRunning"));
  const { files, settings, action, destination } = req;
  const canWebp = req.canWebp ?? true;
  const formats = files.map((f) => formatFor(f, settings.format, canWebp));
  const names = planNames(files, formats, settings.naming);
  const id = nextId++;
  const controller = new AbortController();
  const timeoutMs = req.timeoutMs ?? ITEM_TIMEOUT_MS;

  const items: BatchItem[] = files.map((f, index) => ({ index, source: f.name, size: f.size, status: "queued" }));
  setBatchRun(
    {
      id,
      status: "running",
      items,
      startedAt: Date.now(),
      actionName: action?.name ?? null,
      destination: destination.label,
      destinationKind: destination.kind,
      downloads: [],
    },
    () => controller.abort()
  );

  const activity = startActivity(tr("batch.run.batch"), { detail: tr("batch.run.countPicturePictures", { count: files.length }), cancel: () => controller.abort() });
  if (typeof window !== "undefined") window.addEventListener("beforeunload", leaving);

  const one = async (index: number) => {
    const file = files[index];
    const began = Date.now();
    updateBatchItem(id, index, { status: "working", stage: tr("batch.run.starting") });
    // This picture's own stop: the batch's Cancel, or the clock running out on it alone.
    const own = new AbortController();
    const onCancel = () => own.abort();
    controller.signal.addEventListener("abort", onCancel);
    let timedOut = false;
    const clock = setTimeout(() => {
      timedOut = true;
      own.abort();
    }, timeoutMs);
    try {
      const work = req.process({
        file,
        format: formats[index],
        quality: settings.quality,
        resize: settings.resize,
        action,
        script: req.script ?? null,
        index,
        total: files.length,
        signal: own.signal,
        onStage: (stage) => updateBatchItem(id, index, { stage }),
      });
      // Work that doesn't answer its signal is left behind rather than waited on: the batch must move on.
      work.catch(() => {});
      const out = await Promise.race([
        work,
        new Promise<never>((_, reject) => own.signal.addEventListener("abort", () => reject(new DOMException("Cancelled", "AbortError")), { once: true })),
      ]);
      if (own.signal.aborted) throw new DOMException("Cancelled", "AbortError");
      updateBatchItem(id, index, { stage: tr("batch.run.saving") });
      const saved = await destination.write(names[index], out.blob, settings.onExists);
      const ms = Date.now() - began;
      if (saved === null) updateBatchItem(id, index, { status: "skipped", stage: undefined, error: tr("batch.run.namesIsAlreadyInTheFolder", { names: names[index] }), ms });
      else updateBatchItem(id, index, { status: "done", stage: undefined, output: saved, width: out.width, height: out.height, bytes: out.blob.size, ms });
    } catch (error) {
      const ms = Date.now() - began;
      if (timedOut) updateBatchItem(id, index, { status: "failed", stage: undefined, error: tr("batch.run.gaveUpAfterTimeoutmsMinutesThe", { timeoutMs: Math.round(timeoutMs / 60_000) }), ms });
      else if (isAbort(error) || controller.signal.aborted) updateBatchItem(id, index, { status: "cancelled", stage: undefined, ms });
      else updateBatchItem(id, index, { status: "failed", stage: undefined, error: error instanceof Error && error.message ? error.message : tr("batch.run.somethingWentWrongWithThisPicture"), ms });
    } finally {
      clearTimeout(clock);
      controller.signal.removeEventListener("abort", onCancel);
    }
  };

  let next = 0;
  const lane = async () => {
    while (next < files.length && !controller.signal.aborted) {
      const index = next++;
      await one(index);
      const run = getBatchRun();
      if (run?.id === id) activity.progress(countsOf(run).settled / Math.max(1, files.length));
      await breathe();
    }
  };

  let downloads: BatchRun["downloads"] = [];
  try {
    const lanes = Math.max(1, Math.min(req.concurrency ?? (action ? 1 : 2), files.length));
    await Promise.all(Array.from({ length: lanes }, lane));
    downloads = await destination.finish();
    if (downloads.length) {
      try {
        req.onDownloads?.(downloads);
      } catch {
        // The zips stay on the finished batch, to be saved from its dialog.
      }
    }
  } finally {
    activity.end();
    if (typeof window !== "undefined") window.removeEventListener("beforeunload", leaving);
    const run = getBatchRun();
    if (run?.id === id) {
      const cancelled = controller.signal.aborted;
      setBatchRun(
        {
          ...run,
          status: cancelled ? "cancelled" : "done",
          finishedAt: Date.now(),
          downloads,
          // Whatever never started when the batch was stopped.
          items: run.items.map((item) => (item.status === "queued" || item.status === "working" ? { ...item, status: "cancelled", stage: undefined } : item)),
        },
        null
      );
    }
  }
  return getBatchRun() as BatchRun;
};
