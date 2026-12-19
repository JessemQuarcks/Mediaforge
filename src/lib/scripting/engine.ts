/**
 * Running a script, or an extension's command, against the documents.
 *
 * Both go the same way: a copy of the documents is sent into a sandbox
 * (`openSession`), the code works on the copy through `app`, and what it
 * made of it comes back to be checked (`closeSession`) and put in place as
 * one undo step. They differ only in where the code is: a script has a
 * sandbox of its own, started for the run and ended with it; a command runs
 * in its extension's.
 *
 * Nothing is applied unless the run ends well: an error, a stop, running
 * out of time (the sandbox is ended there and then) all leave the documents
 * as they were. And nothing is applied over work done meanwhile — if the
 * documents changed while the code ran, the run is refused and said so.
 */
import { tr } from "../../i18n";
import type { LabelDesign, PrintSettings } from "../../types";
import type { ActionDef } from "../actions/model";
import type { OptionValues } from "../extensions/api";
import { ExtensionError } from "../extensions/api";
import type { LogLevel } from "../extensions/host";
import { ExtensionRunner, LIMITS } from "../extensions/host";
import { callExtension } from "../extensions/manager";
import { sandboxAvailable } from "../extensions/sandbox";
import type { Outcome, Session, SessionInput } from "./session";
import { ScriptError, closeSession, openSession, playForSession } from "./session";

/** The longest a script's text may be. */
export const MAX_SCRIPT_CHARS = 512 * 1024;

/** What a script runs against: the editor's documents, or a batch's one. */
export interface ScriptHost {
  /** The documents as they stand. */
  read: () => { designs: readonly LabelDesign[]; activeId: string | null; print: PrintSettings; selection: readonly string[]; open?: readonly string[] };
  /** Put the outcome in place, as one undo step called `label`. False when the editor refused it (a project open to view only). */
  apply: (outcome: Outcome, label: string) => boolean;
  /** The actions `doc.play()` may play. */
  actions?: () => readonly ActionDef[];
}

export interface RunOptions {
  signal?: AbortSignal;
  /** Hears what the code prints. */
  onLog?: (level: LogLevel, text: string) => void;
  /** ms before the sandbox is ended. Default: `LIMITS.script`. */
  timeout?: number;
  /** In a batch: which picture this is. */
  batch?: SessionInput["batch"];
}

export interface RunReport {
  summary: Outcome["summary"];
  /** Whether anything changed at all. */
  changed: boolean;
  /** What the script returned, as text; undefined when it returned nothing. */
  returned?: string;
  ms: number;
}

const isRec = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const isAbort = (error: unknown) => error instanceof Error && error.name === "AbortError";

/** The sandbox's requests of the editor during a run. */
const answer = (session: Session, signal?: AbortSignal) => (_stroke: unknown, op: string, args: Record<string, unknown>) => {
  if (op === "play") return playForSession(session, args, signal);
  throw new ScriptError(tr("extensions.host.doesNotProvideThat"));
};

const open = (host: ScriptHost, options: RunOptions) => {
  // As they stand now, whatever the host does with what it handed over.
  const before = { ...host.read() };
  return { before, session: openSession({ ...before, actions: host.actions?.() ?? [], ...(options.batch ? { batch: options.batch } : {}) }) };
};

/** What came back, checked and put in place — unless the documents moved on meanwhile. */
const finish = (host: ScriptHost, before: ReturnType<ScriptHost["read"]>, session: Session, value: unknown, label: string, began: number): RunReport => {
  const outcome = closeSession(session, isRec(value) ? value.outcome : null);
  const now = host.read();
  if (now.designs !== before.designs) throw new ScriptError(tr("scripting.engine.theDocumentsChangedWhileItRan"));
  const { added, removed, changed } = outcome.summary;
  const same =
    added + removed + changed === 0 &&
    outcome.designs.every((d, i) => d === before.designs.filter((x) => !x.smartContentOf)[i]) &&
    outcome.activeId === before.activeId &&
    outcome.print.startNumber === before.print.startNumber &&
    outcome.print.count === before.print.count &&
    outcome.print.gap === before.print.gap &&
    outcome.selection.join("\u0000") === before.selection.join("\u0000") &&
    (before.open === undefined || outcome.open.join("\u0000") === before.open.filter((id) => outcome.designs.some((d) => d.id === id)).join("\u0000"));
  if (!same && !host.apply(outcome, label)) throw new ScriptError(tr("scripting.engine.theEditorDidNotTakeThe"));
  const returned = isRec(value) && typeof value.returned === "string" ? value.returned : undefined;
  return { summary: outcome.summary, changed: !same, ...(returned !== undefined ? { returned } : {}), ms: Date.now() - began };
};

/**
 * Run a script. Resolves with what it did; rejects with a `ScriptError`
 * (its message fit to show) or, when `signal` stopped it, an AbortError.
 */
export const runScript = async (source: string, host: ScriptHost, options: RunOptions & { name?: string } = {}): Promise<RunReport> => {
  if (!sandboxAvailable()) throw new ScriptError(tr("scripting.engine.scriptsCantRunInThisBrowser"));
  if (source.length > MAX_SCRIPT_CHARS) throw new ScriptError(tr("scripting.engine.theScriptIsTooLong", { max: Math.round(MAX_SCRIPT_CHARS / 1024) }));
  if (options.signal?.aborted) throw new DOMException("Cancelled", "AbortError");
  const began = Date.now();
  const { before, session } = open(host, options);
  // A sandbox of its own, with no extension in it: started for this run, ended with it.
  const runner = new ExtensionRunner(null);
  // Stop means now: the sandbox is ended whatever the script is in the middle of.
  const stop = () => runner.stop();
  try {
    const call = runner.call("script.run", { source, snapshot: session.snapshot }, { timeout: options.timeout ?? LIMITS.script, signal: options.signal, onLog: options.onLog, onRequest: answer(session, options.signal) });
    options.signal?.addEventListener("abort", stop, { once: true });
    const value = await call;
    const label = options.name ? tr("scripting.engine.scriptName", { name: options.name }) : tr("scripting.engine.script");
    return finish(host, before, session, value, label, began);
  } catch (error) {
    if (isAbort(error) || options.signal?.aborted) throw new DOMException("Cancelled", "AbortError");
    throw error instanceof ScriptError ? error : new ScriptError(error instanceof Error && error.message ? error.message : String(error));
  } finally {
    options.signal?.removeEventListener("abort", stop);
    runner.stop();
  }
};

/** Run an extension's command: the same `app`, in the extension's own sandbox. */
export const runCommand = async (command: { extension: string; id: string; name: string }, values: OptionValues, host: ScriptHost, options: RunOptions = {}): Promise<RunReport> => {
  const began = Date.now();
  const { before, session } = open(host, options);
  try {
    const value = await callExtension(
      command.extension,
      "command.run",
      { id: command.id, values, snapshot: session.snapshot },
      { timeout: options.timeout ?? LIMITS.script, signal: options.signal, onLog: options.onLog, onRequest: answer(session, options.signal) }
    );
    return finish(host, before, session, value, command.name, began);
  } catch (error) {
    if (isAbort(error)) throw error;
    throw error instanceof ScriptError ? error : new ScriptError(error instanceof ExtensionError || error instanceof Error ? error.message : String(error));
  }
};

/**
 * A script on one document that is nobody's yet — a batch's picture, after
 * its action: the document as the script left it. With several documents
 * left, the active one is the picture's.
 */
export const runScriptOnDesign = async (design: LabelDesign, selection: readonly string[], source: string, options: RunOptions & { actions?: readonly ActionDef[]; print?: PrintSettings } = {}): Promise<{ design: LabelDesign; selection: string[] }> => {
  const state = { designs: [design] as readonly LabelDesign[], activeId: design.id as string | null, print: options.print ?? { startNumber: 1, count: 1, gap: 0 }, selection };
  let result: { design: LabelDesign; selection: string[] } = { design, selection: [...selection] };
  await runScript(
    source,
    {
      read: () => state,
      apply: (outcome) => {
        result = { design: outcome.designs.find((d) => d.id === outcome.activeId) ?? outcome.designs[0], selection: outcome.selection };
        return true;
      },
      actions: () => options.actions ?? [],
    },
    options
  );
  return result;
};
