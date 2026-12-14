/**
 * The batch that is running (or the last one that ran), outside React: it
 * goes on while its dialog is closed, and anything — the dialog, the menu
 * bar, the progress indicator — can show how far along it is.
 *
 * Nothing heavy is imported here: the editor's start-up code reads this.
 */
import { useSyncExternalStore } from "react";
import type { BatchDownload } from "./output";

export type ItemStatus = "queued" | "working" | "done" | "failed" | "skipped" | "cancelled";

export interface BatchItem {
  /** Its place in the batch, from 0. */
  index: number;
  /** The picture's own file name. */
  source: string;
  /** Its size, bytes. */
  size: number;
  status: ItemStatus;
  /** While working: what is happening to it. */
  stage?: string;
  /** Done: the name it was saved under, its pixels and its size on disk. */
  output?: string;
  width?: number;
  height?: number;
  bytes?: number;
  /** Failed or skipped: why, in words. */
  error?: string;
  /** How long it took, ms. */
  ms?: number;
}

export interface BatchRun {
  id: number;
  status: "running" | "done" | "cancelled";
  items: BatchItem[];
  startedAt: number;
  finishedAt?: number;
  /** The action played on every picture, if any. */
  actionName: string | null;
  /** Where the files go, in words. */
  destination: string;
  destinationKind: "folder" | "zip";
  /** Zips left for the user to save, once it is over. */
  downloads: BatchDownload[];
}

export interface BatchCounts {
  total: number;
  done: number;
  failed: number;
  skipped: number;
  cancelled: number;
  working: number;
  /** Everything no longer waiting or being worked on. */
  settled: number;
}

export const countsOf = (run: Pick<BatchRun, "items">): BatchCounts => {
  const c: BatchCounts = { total: run.items.length, done: 0, failed: 0, skipped: 0, cancelled: 0, working: 0, settled: 0 };
  for (const item of run.items) {
    if (item.status === "done") c.done += 1;
    else if (item.status === "failed") c.failed += 1;
    else if (item.status === "skipped") c.skipped += 1;
    else if (item.status === "cancelled") c.cancelled += 1;
    else if (item.status === "working") c.working += 1;
  }
  c.settled = c.done + c.failed + c.skipped + c.cancelled;
  return c;
};

let run: BatchRun | null = null;
let stop: (() => void) | null = null;
const listeners = new Set<() => void>();

const emit = () => {
  for (const l of [...listeners]) l();
};

const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
};

export const getBatchRun = (): BatchRun | null => run;

/** For components: the batch, re-rendering as it moves on. */
export const useBatchRun = (): BatchRun | null => useSyncExternalStore(subscribe, getBatchRun, getBatchRun);

/** Hear every change (the editor announces a batch finishing while its dialog is closed). */
export const onBatchChange = (listener: () => void) => subscribe(listener);

export const isBatchRunning = () => run?.status === "running";

/** The runner's: replace the batch's state. */
export const setBatchRun = (next: BatchRun | null, cancel?: (() => void) | null) => {
  run = next;
  if (cancel !== undefined) stop = cancel;
  emit();
};

/** The runner's: change one picture's entry. */
export const updateBatchItem = (id: number, index: number, patch: Partial<BatchItem>) => {
  if (!run || run.id !== id) return;
  run = { ...run, items: run.items.map((item) => (item.index === index ? { ...item, ...patch } : item)) };
  emit();
};

/** Stop the batch after the picture being worked on: what is finished stays. */
export const cancelBatch = () => stop?.();

/** Forget a finished batch (and let go of its zips). A running one stays. */
export const clearBatchRun = () => {
  if (run?.status === "running") return;
  run = null;
  stop = null;
  emit();
};

/* ---------------------------------------------------------------------
 * The log
 * ------------------------------------------------------------------ */

const csv = (value: string | number | undefined) => {
  const s = value === undefined ? "" : String(value);
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};

/** What happened to every picture, as a CSV: one row each, with the error where there was one. */
export const batchLog = (r: BatchRun): string =>
  [
    ["status", "source", "output", "width", "height", "bytes", "seconds", "error"].join(","),
    ...r.items.map((i) =>
      [i.status, i.source, i.output, i.width, i.height, i.bytes, i.ms === undefined ? undefined : Math.round(i.ms / 100) / 10, i.error].map(csv).join(",")
    ),
  ].join("\r\n") + "\r\n";
