/**
 * One extension, running: its sandbox, the calls the editor makes of it,
 * and the watch kept on it.
 *
 * Every call has a time limit. An extension that is still busy when its
 * time is up — a loop that never ends, a filter that will take an hour — is
 * not waited for: its sandbox is ended there and then, the call fails with
 * a message, and the next call starts a fresh sandbox. Ending it costs the
 * editor nothing, because nothing of the editor's lives in there: pixels go
 * in as copies and come out as copies, checked.
 *
 * Calls run one at a time, in the order asked. A call that is no longer
 * wanted (the slider moved on) is dropped if it hasn't started; if it has,
 * it is given a moment to finish and then ended like any other that runs
 * too long.
 *
 * Nothing the guest sends is believed without looking: an answer to a call
 * that wasn't made is ignored, a picture of the wrong size is an error, and
 * a guest that floods the port with messages is ended.
 */
import { tr } from "../../i18n";
import type { Manifest } from "./api";
import { ExtensionError, readManifest } from "./api";
import type { Isolation, Sandbox } from "./sandbox";
import { spawnSandbox } from "./sandbox";

/** The time limits, in ms. (An object so that tests can shorten them.) */
export const LIMITS = {
  /** To load and register. */
  load: 8000,
  /** For a running call that is no longer wanted to finish by itself. */
  abandon: 1500,
  /** A filter on a dialog's small preview. */
  preview: 10_000,
  /** A filter on a whole layer: this much, and more for every million pixels, up to the most. */
  filter: 15_000,
  filterPerMegapixel: 4_000,
  filterMost: 180_000,
  /** Describing options, and each step of a tool's stroke. */
  step: 5_000,
  /** A script, or an extension's command, on the documents. */
  script: 30_000,
};
/** More messages than this in a second is a flood. */
const FLOOD = 3000;

export interface CallOptions {
  /** ms: past this the sandbox is ended and the call fails. */
  timeout: number;
  transfer?: Transferable[];
  signal?: AbortSignal;
  onProgress?: (fraction: number) => void;
  /** Hears what the guest prints during the call (a script's `console.log`). */
  onLog?: (level: LogLevel, text: string) => void;
  /** Answers the guest's own requests during the call (a stroke reading and writing pixels). Throws to refuse one. */
  onRequest?: (stroke: unknown, op: string, args: Record<string, unknown>) => unknown;
}

export type LogLevel = "log" | "info" | "warn" | "error";
const LOG_LEVELS: readonly LogLevel[] = ["log", "info", "warn", "error"];

interface Pending extends CallOptions {
  id: number;
  method: string;
  args: unknown;
  resolve: (value: unknown) => void;
  reject: (error: Error) => void;
  timer?: ReturnType<typeof setTimeout>;
  /** When its time is up, ms since 1970: moved on by however long the editor itself spent answering it. */
  deadline?: number;
  /** Asked for no longer: its answer is not wanted, only its ending. */
  abandoned?: boolean;
  settled?: boolean;
}

/** Why a sandbox was ended, for whoever keeps count. */
export type HardFailure = "timeout" | "crash" | "flood";

export interface RunnerHooks {
  /** The sandbox had to be ended (or died). The runner starts another when next asked. */
  onHardFailure?: (kind: HardFailure, message: string) => void;
  /** Something went wrong inside outside any call (a timer, a stray promise). */
  onFault?: (message: string) => void;
  /** A call came back: the extension is behaving. */
  onSuccess?: () => void;
}

const abortError = () => new DOMException("Cancelled", "AbortError");
const isRec = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null;

/** What the guest says when the extension's own code is at fault, as a message for the user. */
const guestMessage = (message: string): string => {
  switch (message) {
    case "bad-picture":
      return tr("extensions.host.returnedNoPicture");
    case "unknown-part":
    case "unknown-method":
    case "unknown-stroke":
      return tr("extensions.host.doesNotProvideThat");
    default:
      return message || tr("extensions.host.failedWithoutSaying");
  }
};

export class ExtensionRunner {
  private sandbox: Sandbox | null = null;
  private starting: Promise<Manifest | null> | null = null;
  private current: Pending | null = null;
  private queue: Pending[] = [];
  private calls = 0;
  private flood = { since: 0, count: 0 };
  private stopped = false;
  manifest: Manifest | null = null;
  isolation: Isolation | null = null;

  /** `source`: the extension's file — or null for a sandbox with no extension in it, to run scripts in. */
  constructor(
    private readonly source: string | null,
    private readonly hooks: RunnerHooks = {}
  ) {}

  /** Start the sandbox and load the extension, if that isn't done already. Resolves with what it registered (null where there is no extension). */
  start(): Promise<Manifest | null> {
    if (this.stopped) return Promise.reject(new ExtensionError(tr("extensions.host.isSwitchedOff")));
    if (this.sandbox && (this.manifest || this.source === null)) return Promise.resolve(this.manifest);
    if (this.starting) return this.starting;
    const starting = (async () => {
      const sandbox = await spawnSandbox();
      if (this.stopped) {
        sandbox.kill();
        throw new ExtensionError(tr("extensions.host.isSwitchedOff"));
      }
      try {
        const source = this.source;
        const manifest = source === null ? null : await new Promise<Manifest>((resolve, reject) => {
          const timer = setTimeout(() => reject(new ExtensionError(tr("extensions.host.tookTooLongToLoad"))), LIMITS.load);
          sandbox.onCrash((reason) => reject(new ExtensionError(reason || tr("extensions.host.stoppedUnexpectedly"))));
          sandbox.port.onmessage = (event) => {
            const m = event.data;
            if (!isRec(m) || (m.t !== "ready" && m.t !== "failed")) return;
            clearTimeout(timer);
            try {
              if (m.t === "failed") {
                const detail = typeof m.detail === "string" ? m.detail.slice(0, 500) : "";
                throw new ExtensionError(m.code === "none" ? tr("extensions.api.didNotRegister") : tr("extensions.host.failedWhileLoading", { detail }));
              }
              resolve(readManifest(m.manifest));
            } catch (error) {
              reject(error as Error);
            }
          };
          sandbox.port.postMessage({ t: "load", source });
        });
        this.sandbox = sandbox;
        this.manifest = manifest;
        this.isolation = sandbox.isolation;
        sandbox.port.onmessage = (event) => this.onMessage(event.data);
        sandbox.onCrash((reason) => {
          if (this.sandbox === sandbox) this.fail("crash", reason || tr("extensions.host.stoppedUnexpectedly"));
        });
        return manifest;
      } catch (error) {
        sandbox.port.onmessage = null;
        sandbox.kill();
        throw error;
      }
    })();
    this.starting = starting;
    const clear = () => {
      if (this.starting === starting) this.starting = null;
    };
    starting.then(clear, clear);
    return starting;
  }

  /** Is a sandbox up right now? */
  get running(): boolean {
    return !!this.sandbox;
  }

  /** Call the extension. Rejects with an `ExtensionError` (its message fit to show), or an AbortError when `signal` aborted. */
  call<T = unknown>(method: string, args: unknown, options: CallOptions): Promise<T> {
    return new Promise<T>((resolve, reject) => {
      if (options.signal?.aborted) return reject(abortError());
      const pending: Pending = { ...options, id: (this.calls += 1), method, args, resolve: resolve as (value: unknown) => void, reject };
      options.signal?.addEventListener("abort", () => this.abandon(pending), { once: true });
      this.queue.push(pending);
      this.pump();
    });
  }

  /** End the sandbox and refuse everything waiting. The runner can't be started again. */
  stop() {
    this.stopped = true;
    this.shutdown(new ExtensionError(tr("extensions.host.isSwitchedOff")));
  }

  /* ---------- the queue ---------- */

  private pump() {
    if (this.current || this.queue.length === 0 || this.stopped) return;
    const next = this.queue.shift() as Pending;
    this.current = next;
    this.start().then(
      () => {
        if (this.current !== next || next.settled) return;
        if (next.abandoned) return this.finish(next, abortError());
        next.deadline = Date.now() + next.timeout;
        this.arm(next);
        try {
          this.sandbox?.port.postMessage({ t: "call", id: next.id, method: next.method, args: next.args }, next.transfer);
        } catch (error) {
          this.finish(next, new ExtensionError(error instanceof Error ? error.message : String(error)));
        }
      },
      (error: unknown) => {
        if (this.current === next) this.finish(next, error instanceof Error ? error : new ExtensionError(String(error)));
      }
    );
  }

  /** Start (or restart) a call's clock: when it reaches its deadline, the sandbox is ended. */
  private arm(pending: Pending) {
    if (pending.timer) clearTimeout(pending.timer);
    pending.timer = setTimeout(
      () => this.fail("timeout", tr("extensions.host.tookTooLong", { seconds: Math.max(1, Math.round(pending.timeout / 1000)) })),
      Math.max(0, (pending.deadline ?? 0) - Date.now())
    );
  }

  private finish(pending: Pending, error: Error | null, value?: unknown) {
    if (pending.settled) return;
    pending.settled = true;
    if (pending.timer) clearTimeout(pending.timer);
    if (this.current === pending) this.current = null;
    if (error) pending.reject(pending.abandoned ? abortError() : error);
    else if (pending.abandoned) pending.reject(abortError());
    else pending.resolve(value);
    this.pump();
  }

  private abandon(pending: Pending) {
    if (pending.settled) return;
    pending.abandoned = true;
    const queued = this.queue.indexOf(pending);
    if (queued >= 0) {
      // Never started: simply not run.
      this.queue.splice(queued, 1);
      pending.settled = true;
      pending.reject(abortError());
      return;
    }
    // Under way: whoever asked is told now; the sandbox gets a moment to finish, then is ended.
    pending.reject(abortError());
    if (pending.timer) clearTimeout(pending.timer);
    pending.timer = setTimeout(() => {
      if (this.current !== pending || pending.settled) return;
      // Still at it: ended, with no mark against the extension — it was the user who changed their mind.
      this.killSandbox();
      this.finish(pending, abortError());
    }, LIMITS.abandon);
  }

  /** The sandbox is ended for cause; what it was doing fails with `message`, the rest waits for a new one. */
  private fail(kind: HardFailure, message: string) {
    const failed = this.current;
    this.killSandbox();
    if (failed) this.finish(failed, new ExtensionError(message));
    this.hooks.onHardFailure?.(kind, message);
    this.pump();
  }

  /** End the sandbox and fail everything, running and waiting, with `error`. */
  private shutdown(error: Error) {
    const all = [...(this.current ? [this.current] : []), ...this.queue];
    this.queue = [];
    this.killSandbox();
    for (const pending of all) {
      if (pending.settled) continue;
      pending.settled = true;
      if (pending.timer) clearTimeout(pending.timer);
      pending.reject(pending.abandoned ? abortError() : error);
    }
    this.current = null;
    this.pump();
  }

  private killSandbox() {
    const sandbox = this.sandbox;
    this.sandbox = null;
    if (!sandbox) return;
    sandbox.port.onmessage = null;
    sandbox.kill();
  }

  /* ---------- what the guest says ---------- */

  private onMessage(m: unknown) {
    const now = Date.now();
    if (now - this.flood.since > 1000) this.flood = { since: now, count: 0 };
    if ((this.flood.count += 1) > FLOOD) return this.fail("flood", tr("extensions.host.sentTooManyMessages"));
    if (!isRec(m)) return;
    const current = this.current;
    if (m.t === "fault") {
      this.hooks.onFault?.(typeof m.message === "string" ? m.message.slice(0, 500) : "");
      return;
    }
    // Everything else belongs to the one call under way.
    if (!current || current.settled) return;
    if (m.t === "request") {
      void this.answer(current, m);
      return;
    }
    if (m.id !== current.id) return;
    if (m.t === "log") {
      const level = LOG_LEVELS.includes(m.level as LogLevel) ? (m.level as LogLevel) : "log";
      if (!current.abandoned && typeof m.text === "string") current.onLog?.(level, m.text.slice(0, 4000));
    } else if (m.t === "progress") {
      if (!current.abandoned && typeof m.value === "number" && Number.isFinite(m.value)) current.onProgress?.(Math.min(1, Math.max(0, m.value)));
    } else if (m.t === "result") {
      this.hooks.onSuccess?.();
      this.finish(current, null, m.value);
    } else if (m.t === "error") {
      this.finish(current, new ExtensionError(guestMessage(typeof m.message === "string" ? m.message.slice(0, 500) : "")));
    }
  }

  private async answer(current: Pending, m: Record<string, unknown>) {
    const reply = (body: Record<string, unknown>, transfer?: Transferable[]) => {
      // The sandbox it was for may be gone by now.
      if (this.current === current && this.sandbox) this.sandbox.port.postMessage({ t: "reply", id: m.id, ...body }, transfer);
    };
    // What the editor does for the guest is on the editor's time, not the guest's: its clock stops meanwhile.
    const began = Date.now();
    const timed = !current.abandoned && current.deadline !== undefined;
    if (timed && current.timer) clearTimeout(current.timer);
    const resume = () => {
      if (!timed || current.settled || this.current !== current || current.abandoned) return;
      current.deadline = (current.deadline ?? 0) + (Date.now() - began);
      this.arm(current);
    };
    try {
      if (!current.onRequest || typeof m.op !== "string") throw new ExtensionError(tr("extensions.host.doesNotProvideThat"));
      const value = await current.onRequest(m.stroke, m.op, isRec(m.args) ? m.args : {});
      resume();
      // A picture read for the guest was made for it: its memory is handed over, not copied.
      const data = isRec(value) ? value.data : null;
      reply({ value }, data instanceof Uint8ClampedArray ? [data.buffer as ArrayBuffer] : undefined);
    } catch (error) {
      resume();
      reply({ error: error instanceof Error ? error.message : String(error) });
    }
  }
}
