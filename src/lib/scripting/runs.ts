/**
 * What scripts are doing and have said: the one run under way (there is
 * only ever one), and the console's output — kept here rather than in the
 * console window, so a run started from the menu shows there too, and a run
 * goes on (and can be stopped) whether or not the window is open.
 */
import { useSyncExternalStore } from "react";
import { tr } from "../../i18n";
import type { LogLevel } from "../extensions/host";
import type { RunOptions, RunReport } from "./engine";

export interface LogEntry {
  id: number;
  /** What a script printed, or the console's own line: a run starting, how it ended, what went wrong. */
  kind: LogLevel | "start" | "done" | "failed" | "returned";
  text: string;
}

export interface RunsState {
  /** The run under way, by what is running. */
  running: string | null;
  log: LogEntry[];
}

/** The most lines the console keeps: the oldest go first. */
export const MAX_LOG = 1000;

let state: RunsState = { running: null, log: [] };
const listeners = new Set<() => void>();
let stopper: AbortController | null = null;
let nextId = 1;

const set = (next: Partial<RunsState>) => {
  state = { ...state, ...next };
  listeners.forEach((fn) => fn());
};

const say = (kind: LogEntry["kind"], text: string) => set({ log: [...state.log, { id: nextId++, kind, text }].slice(-MAX_LOG) });

export const getRuns = (): RunsState => state;
export const useRuns = (): RunsState =>
  useSyncExternalStore(
    (fn) => {
      listeners.add(fn);
      return () => {
        listeners.delete(fn);
      };
    },
    getRuns,
    getRuns
  );

export const clearLog = () => set({ log: [] });

/** Stop the run under way, now. Its sandbox is ended; nothing it did is kept. */
export const stopRun = () => stopper?.abort();

/** How a run ended, in a sentence. */
export const describeReport = (report: RunReport): string => {
  const { added, removed, changed } = report.summary;
  const parts = [
    added ? tr("scripting.runs.addedDocuments", { count: added }) : "",
    changed ? tr("scripting.runs.changedDocuments", { count: changed }) : "",
    removed ? tr("scripting.runs.closedDocuments", { count: removed }) : "",
  ].filter(Boolean);
  const what = parts.length ? parts.join(", ") : report.changed ? tr("scripting.runs.theSelectionOrThePrintRun") : tr("scripting.runs.nothingChanged");
  return tr("scripting.runs.doneInMsWhat", { ms: report.ms, what });
};

export type RunResult = { ok: true; report: RunReport } | { ok: false; message: string; stopped: boolean };

/**
 * Run something as the console's one run: its output and how it ended go to
 * the log. Never rejects — a failure is a line in the log and the result.
 */
export const startRun = async (name: string, work: (options: Pick<RunOptions, "signal" | "onLog">) => Promise<RunReport>): Promise<RunResult> => {
  if (state.running !== null) {
    const message = tr("scripting.runs.nameIsStillRunningStopIt", { name: state.running });
    say("failed", message);
    return { ok: false, message, stopped: false };
  }
  const controller = new AbortController();
  stopper = controller;
  set({ running: name });
  say("start", name);
  try {
    const report = await work({ signal: controller.signal, onLog: (level, text) => say(level, text) });
    if (report.returned !== undefined) say("returned", report.returned);
    say("done", describeReport(report));
    return { ok: true, report };
  } catch (error) {
    const stopped = controller.signal.aborted || (error instanceof Error && error.name === "AbortError");
    const message = stopped ? tr("scripting.runs.stoppedNothingItDidWasKept") : error instanceof Error && error.message ? error.message : String(error);
    say("failed", message);
    return { ok: false, message, stopped };
  } finally {
    if (stopper === controller) stopper = null;
    set({ running: null });
  }
};

/** Tests: no run, no output. */
export const resetRunsForTests = () => {
  stopper?.abort();
  stopper = null;
  state = { running: null, log: [] };
  listeners.forEach((fn) => fn());
};
