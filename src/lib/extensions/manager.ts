/**
 * The extensions the editor has: added from a file, switched on and off,
 * removed — and watched. Each one that is on runs in a sandbox of its own
 * (see host.ts, sandbox.ts); this is where the editor asks one to filter a
 * picture or describe its options, and where one that keeps failing is
 * switched off.
 *
 * Three things keep a bad extension from costing more than itself:
 *
 * - It is tried before it is kept: a file that doesn't load, registers
 *   nothing or asks for an API this build doesn't have is never added.
 * - Every time its sandbox has to be ended (it ran out of time, it died,
 *   it flooded the port) counts against it; three in a row and it is
 *   switched off, with a notice saying why. A call that works clears the
 *   count.
 * - If the editor itself did not get through starting its extensions last
 *   time — the one thing a sandbox can't stop is a browser tab running out
 *   of memory — none is started this time: they are switched off, to be
 *   switched back on one at a time.
 */
import { tr } from "../../i18n";
import type { FilterSettings } from "../../types";
import type { CommandInfo, Control, FilterInfo, Manifest, OptionValues, Picture, ToolInfo } from "./api";
import { ExtensionError, MAX_EXTENSIONS, MAX_PIXELS, MAX_SOURCE_BYTES, fitValues, isValueControl, reachOf, readControls, readPicture } from "./api";
import { setAvailableFilters } from "./available";
import type { CallOptions } from "./host";
import { ExtensionRunner, LIMITS } from "./host";
import type { Isolation } from "./sandbox";
import { sandboxAvailable } from "./sandbox";
import type { StoredExtension } from "./store";
import { clearSessionExtensions, deleteStored, loadStored, saveStored } from "./store";

export type ExtensionFilterSettings = Extract<FilterSettings, { kind: "extension" }>;

/** In a row, this many endings of its sandbox switch an extension off. */
export const MAX_STRIKES = 3;

export type ExtensionStatus = "starting" | "ready" | "off" | "failed";

export interface ExtensionState {
  id: string;
  fileName: string;
  enabled: boolean;
  status: ExtensionStatus;
  /** Why it failed or was switched off, or what last went wrong inside it. */
  problem: string | null;
  manifest: Manifest;
  /** How it is walled off, once it has run. */
  isolation: Isolation | null;
  addedAt: number;
}

export interface ExtensionNotice {
  tone: "info" | "error";
  message: string;
}

interface Entry {
  stored: StoredExtension;
  runner: ExtensionRunner | null;
  status: ExtensionStatus;
  problem: string | null;
  isolation: Isolation | null;
  strikes: number;
}

const entries = new Map<string, Entry>();
let snapshot: ExtensionState[] = [];
const listeners = new Set<() => void>();
const noticeListeners = new Set<(notice: ExtensionNotice) => void>();

const emit = () => {
  // Nothing before, nothing now: nobody needs telling.
  if (entries.size === 0 && snapshot.length === 0) return;
  snapshot = [...entries.values()]
    .sort((a, b) => a.stored.addedAt - b.stored.addedAt)
    .map((e) => ({
      id: e.stored.id,
      fileName: e.stored.fileName,
      enabled: e.stored.enabled,
      status: e.status,
      problem: e.problem,
      manifest: e.stored.manifest,
      isolation: e.isolation,
      addedAt: e.stored.addedAt,
    }));
  setAvailableFilters(snapshot.filter((s) => s.status === "ready").flatMap((s) => s.manifest.filters.map((f) => ({ extension: s.id, filter: f.id }))));
  listeners.forEach((listener) => listener());
};

const notify = (tone: ExtensionNotice["tone"], message: string) => noticeListeners.forEach((listener) => listener({ tone, message }));

export const subscribeExtensions = (listener: () => void) => {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
};
export const getExtensions = (): ExtensionState[] => snapshot;

/** Hear when the manager has something to tell the user (an extension it switched off). */
export const onExtensionNotice = (listener: (notice: ExtensionNotice) => void) => {
  noticeListeners.add(listener);
  return () => {
    noticeListeners.delete(listener);
  };
};

/* ------------------------------------------------------------------ running */

const save = (entry: Entry) => void saveStored({ ...entry.stored });

const switchOff = (entry: Entry, problem: string | null) => {
  entry.runner?.stop();
  entry.runner = null;
  entry.stored = { ...entry.stored, enabled: false };
  entry.status = "off";
  entry.problem = problem;
  entry.strikes = 0;
  save(entry);
};

const newRunner = (entry: Entry): ExtensionRunner => {
  const runner: ExtensionRunner = new ExtensionRunner(entry.stored.source, {
    onHardFailure: (_kind, message) => {
      if (entry.runner !== runner) return;
      entry.strikes += 1;
      if (entry.strikes >= MAX_STRIKES) {
        const name = entry.stored.manifest.name;
        switchOff(entry, tr("extensions.manager.switchedOffAfterFailing", { count: MAX_STRIKES, message }));
        notify("error", tr("extensions.manager.nameWasSwitchedOff", { name, count: MAX_STRIKES }));
      } else entry.problem = message;
      emit();
    },
    onFault: (message) => {
      if (entry.runner !== runner || !message) return;
      entry.problem = message;
      emit();
    },
    onSuccess: () => {
      if (entry.runner !== runner || (entry.strikes === 0 && !entry.problem)) return;
      entry.strikes = 0;
      entry.problem = null;
      emit();
    },
  });
  return runner;
};

/** Start an entry's sandbox and load it. Never rejects: a failure is the entry's status. */
const startEntry = async (entry: Entry): Promise<void> => {
  entry.runner?.stop();
  const runner = newRunner(entry);
  entry.runner = runner;
  entry.status = "starting";
  entry.problem = null;
  entry.strikes = 0;
  emit();
  try {
    const manifest = await runner.start();
    if (entry.runner !== runner) return;
    if (!manifest) throw new ExtensionError(tr("extensions.api.didNotRegister"));
    if (manifest.id !== entry.stored.id) throw new ExtensionError(tr("extensions.manager.changedItsId"));
    entry.stored = { ...entry.stored, manifest };
    entry.status = "ready";
    entry.isolation = runner.isolation;
    save(entry);
  } catch (error) {
    if (entry.runner !== runner) return;
    runner.stop();
    entry.runner = null;
    entry.status = "failed";
    entry.problem = error instanceof Error ? error.message : String(error);
  }
  emit();
};

/* ------------------------------------------------------------------ starting up */

const BOOT_KEY = "label-number-generator:extensions:starting";
const boot = {
  pending: (): boolean => {
    try {
      return localStorage.getItem(BOOT_KEY) !== null;
    } catch {
      return false;
    }
  },
  set: (on: boolean) => {
    try {
      if (on) localStorage.setItem(BOOT_KEY, String(Date.now()));
      else localStorage.removeItem(BOOT_KEY);
    } catch {
      // Without it, a start that never finishes is simply not noticed.
    }
  },
};

let initialised: Promise<void> | null = null;

/** Read the stored extensions and start the ones that are on. Safe to call more than once. */
export const initExtensions = (): Promise<void> =>
  (initialised ??= (async () => {
    const stored = await loadStored();
    for (const s of stored) if (!entries.has(s.id)) entries.set(s.id, { stored: s, runner: null, status: "off", problem: null, isolation: null, strikes: 0 });
    const wanted = [...entries.values()].filter((e) => e.stored.enabled && !e.runner);
    if (wanted.length === 0) return emit();
    if (!sandboxAvailable()) {
      for (const entry of wanted) {
        entry.status = "failed";
        entry.problem = tr("extensions.sandbox.cantRunHere");
      }
      return emit();
    }
    if (boot.pending()) {
      // Last time the editor never got as far as "started": don't walk into the same thing again.
      boot.set(false);
      for (const entry of wanted) switchOff(entry, tr("extensions.manager.notStartedLastTime"));
      emit();
      notify("error", tr("extensions.manager.extensionsWereSwitchedOff", { count: wanted.length }));
      return;
    }
    boot.set(true);
    await Promise.all(wanted.map(startEntry));
    boot.set(false);
  })());

/* ------------------------------------------------------------------ adding, switching, removing */

/** Add an extension from its file. It is loaded once to see what it is; one that doesn't load is not added. */
export const installExtension = async (fileName: string, source: string): Promise<ExtensionState> => {
  if (!sandboxAvailable()) throw new ExtensionError(tr("extensions.sandbox.cantRunHere"));
  if (source.length > MAX_SOURCE_BYTES) throw new ExtensionError(tr("extensions.manager.fileIsTooLarge", { max: Math.round(MAX_SOURCE_BYTES / 1024) }));
  const trial = new ExtensionRunner(source);
  let manifest: Manifest;
  try {
    const registered = await trial.start();
    if (!registered) throw new ExtensionError(tr("extensions.api.didNotRegister"));
    manifest = registered;
  } finally {
    trial.stop();
  }
  const existing = entries.get(manifest.id);
  if (!existing && entries.size >= MAX_EXTENSIONS) throw new ExtensionError(tr("extensions.manager.tooManyExtensions", { max: MAX_EXTENSIONS }));
  existing?.runner?.stop();
  const entry: Entry = {
    stored: { id: manifest.id, fileName: fileName.slice(0, 200), source, enabled: true, addedAt: existing?.stored.addedAt ?? Date.now(), manifest },
    runner: null,
    status: "starting",
    problem: null,
    isolation: null,
    strikes: 0,
  };
  entries.set(manifest.id, entry);
  save(entry);
  await startEntry(entry);
  return snapshot.find((s) => s.id === manifest.id) as ExtensionState;
};

export const setExtensionEnabled = async (id: string, enabled: boolean): Promise<void> => {
  const entry = entries.get(id);
  if (!entry) return;
  if (!enabled) {
    switchOff(entry, null);
    return emit();
  }
  entry.stored = { ...entry.stored, enabled: true };
  save(entry);
  if (!sandboxAvailable()) {
    entry.status = "failed";
    entry.problem = tr("extensions.sandbox.cantRunHere");
    return emit();
  }
  await startEntry(entry);
};

/** Start an extension afresh: a new sandbox, its count of failures cleared. */
export const restartExtension = async (id: string): Promise<void> => {
  const entry = entries.get(id);
  if (entry?.stored.enabled && sandboxAvailable()) await startEntry(entry);
};

export const removeExtension = async (id: string): Promise<void> => {
  const entry = entries.get(id);
  if (!entry) return;
  entry.runner?.stop();
  entries.delete(id);
  emit();
  await deleteStored(id);
};

/** Switch every extension off at once. */
export const disableAllExtensions = () => {
  for (const entry of entries.values()) if (entry.stored.enabled) switchOff(entry, null);
  emit();
};

/* ------------------------------------------------------------------ what is on offer */

export interface OfferedFilter extends FilterInfo {
  extension: string;
  extensionName: string;
}
export interface OfferedTool extends ToolInfo {
  extension: string;
  extensionName: string;
}

/** The filters of every extension that is up, in the order the extensions were added. */
export const offeredFilters = (states: readonly ExtensionState[] = snapshot): OfferedFilter[] =>
  states.filter((s) => s.status === "ready").flatMap((s) => s.manifest.filters.map((f) => ({ ...f, extension: s.id, extensionName: s.manifest.name })));

export const offeredTools = (states: readonly ExtensionState[] = snapshot): OfferedTool[] =>
  states.filter((s) => s.status === "ready").flatMap((s) => s.manifest.tools.map((t) => ({ ...t, extension: s.id, extensionName: s.manifest.name })));

export interface OfferedCommand extends CommandInfo {
  extension: string;
  extensionName: string;
}

/** The commands of every extension that is up: what each does to the document, through the API scripts use. */
export const offeredCommands = (states: readonly ExtensionState[] = snapshot): OfferedCommand[] =>
  states.filter((s) => s.status === "ready").flatMap((s) => s.manifest.commands.map((c) => ({ ...c, extension: s.id, extensionName: s.manifest.name })));

/** A filter's settings with these values: fitted to its controls where they are known, and with how far it then reaches. */
export const withValues = (settings: ExtensionFilterSettings, values: OptionValues): ExtensionFilterSettings => {
  const info = entries.get(settings.extension)?.stored.manifest.filters.find((f) => f.id === settings.filter);
  const reach = info ? reachOf(info.reach, values) : (settings.reach ?? 0);
  return { kind: "extension", extension: settings.extension, filter: settings.filter, name: settings.name, values, ...(reach > 0 ? { reach } : {}) };
};

/** The settings a filter starts from: its defaults, with `last` (the values used last time) where they still fit. */
export const startSettings = (filter: OfferedFilter, last?: OptionValues): ExtensionFilterSettings =>
  withValues({ kind: "extension", extension: filter.extension, filter: filter.id, name: filter.name, values: {} }, fitValues(filter.options, last ?? {}));

/** Whether a filter or tool has anything to set (so its filter opens a dialog first). */
export const hasOptions = (part: { options: Control[]; dynamic: boolean }): boolean => part.dynamic || part.options.some(isValueControl);

/* ------------------------------------------------------------------ calling one */

/** Call an extension that is up. Rejects with an `ExtensionError` naming it, or an AbortError. */
export const callExtension = async <T = unknown>(extension: string, method: string, args: unknown, options: CallOptions): Promise<T> => {
  const entry = entries.get(extension);
  if (!entry?.runner || entry.status !== "ready") throw new ExtensionError(tr("extensions.manager.isNotAvailable", { name: entry?.stored.manifest.name ?? extension }));
  try {
    return await entry.runner.call<T>(method, args, options);
  } catch (error) {
    if (error instanceof ExtensionError) throw new ExtensionError(tr("extensions.manager.nameMessage", { name: entry.stored.manifest.name, message: error.message }));
    throw error;
  }
};

/** A filter's or a tool's controls at these values. For one whose controls never change, no call is made. */
export const describeOptions = async (kind: "filter" | "tool" | "command", extension: string, id: string, values: OptionValues, signal?: AbortSignal): Promise<Control[]> => {
  const manifest = entries.get(extension)?.stored.manifest;
  const info = (kind === "filter" ? manifest?.filters : kind === "tool" ? manifest?.tools : manifest?.commands)?.find((p) => p.id === id);
  if (!info) throw new ExtensionError(tr("extensions.manager.isNotAvailable", { name: manifest?.name ?? extension }));
  if (!info.dynamic) return info.options;
  return readControls(await callExtension(extension, "options", { kind, id, values }, { timeout: LIMITS.step, signal }));
};

/** How long a filter gets for a picture of this many pixels: longer for more, never for ever. */
export const filterTimeout = (pixels: number, preview: boolean): number =>
  preview ? LIMITS.preview : Math.min(LIMITS.filterMost, LIMITS.filter + LIMITS.filterPerMegapixel * (pixels / 1_000_000));

/**
 * Run an extension's filter over a picture. The extension is sent a copy
 * and what it sends back is checked: the result is a picture of the same
 * size, or an error. Null when the extension isn't there to run (not
 * installed, switched off, failed): the caller leaves the picture as it is.
 */
export const runExtensionFilter = async (
  settings: ExtensionFilterSettings,
  picture: Picture,
  context: { scale: number; margin: number; preview?: boolean },
  options: { signal?: AbortSignal; onProgress?: (fraction: number) => void } = {}
): Promise<Picture | null> => {
  const entry = entries.get(settings.extension);
  const info = entry?.status === "ready" ? entry.stored.manifest.filters.find((f) => f.id === settings.filter) : undefined;
  if (!entry || !info) return null;
  const { width, height } = picture;
  if (width * height > MAX_PIXELS) throw new ExtensionError(tr("extensions.manager.pictureIsTooLarge", { name: info.name }));
  const controls = await describeOptions("filter", settings.extension, settings.filter, settings.values, options.signal);
  // A copy goes in: the caller's pixels are never the extension's to change.
  const data = new Uint8ClampedArray(picture.data);
  const out = await callExtension(
    settings.extension,
    "filter.apply",
    { id: settings.filter, image: { width, height, data }, values: fitValues(controls, settings.values), context: { scale: context.scale, margin: context.margin, preview: context.preview === true } },
    { timeout: filterTimeout(width * height, context.preview === true), transfer: [data.buffer], signal: options.signal, onProgress: options.onProgress }
  );
  try {
    return readPicture(out, width, height);
  } catch (error) {
    throw new ExtensionError(tr("extensions.manager.nameMessage", { name: entry.stored.manifest.name, message: (error as Error).message }));
  }
};

/** Tests: stop everything and forget it. */
export const resetExtensions = () => {
  for (const entry of entries.values()) entry.runner?.stop();
  entries.clear();
  initialised = null;
  clearSessionExtensions();
  boot.set(false);
  emit();
};
