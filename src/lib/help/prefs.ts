/**
 * Who the help is for, and what they have already seen.
 *
 * Three kinds of user, and the help each gets:
 *
 *  - **new**: no trace of the editor in this browser. Learning aids start
 *    on (tooltips say what a control does, not only its name), and the
 *    first time they reach the editor a small card offers the tour, once.
 *  - **aided**: anyone who has the learning aids on, by choice
 *    (Help ▸ Explain controls in tooltips) or since their first run.
 *  - **standard**: someone who already used the editor before this version
 *    shipped, or who switched the aids off. Tooltips give a control's name
 *    and keys only, and nothing is offered unasked.
 *
 * The tour and the help index work the same for everyone, from the Help
 * menu. Nothing here ever opens on its own a second time.
 */
import { useSyncExternalStore } from "react";

export const HELP_KEY = "label-number-generator:help:v1";

export interface HelpPrefs {
  /** Tooltips explain what a control does, as well as its name and keys. */
  aids: boolean;
  /** The first-run tour card was shown. It is never shown again. */
  invited: boolean;
  /** The tour was finished (to its last step) at least once. */
  toured: boolean;
  /** This browser had never run the editor when these preferences were made. */
  firstRun: boolean;
}

export type HelpAudience = "new" | "aided" | "standard";

/**
 * Keys only an editor that has been used before leaves behind. A user with
 * any of them is not new, whatever the help preferences say.
 */
// i18n-ignore
const EXISTING_USER_KEYS = [
  "label-number-generator:state:v1",
  "label-number-generator:workspace:v1",
  "label-number-generator:home:v1",
  "label-number-generator:presets:v1",
  "label-number-generator:shortcuts:v1",
];

/** The preferences for someone seen for the first time: new if the browser holds nothing of the editor's. */
export const firstSight = (storage: Pick<Storage, "getItem">): HelpPrefs => {
  let existing = false;
  try {
    existing = EXISTING_USER_KEYS.some((k) => storage.getItem(k) !== null);
  } catch {
    // Storage blocked: treat them as someone who knows the app, so nothing pops up uninvited.
    existing = true;
  }
  return existing
    ? { aids: false, invited: true, toured: false, firstRun: false }
    : { aids: true, invited: false, toured: false, firstRun: true };
};

export const normalizeHelpPrefs = (value: unknown): HelpPrefs | null => {
  if (!value || typeof value !== "object") return null;
  const v = value as Record<string, unknown>;
  return {
    aids: v.aids === true,
    invited: v.invited !== false,
    toured: v.toured === true,
    firstRun: v.firstRun === true,
  };
};

export const audienceOf = (prefs: HelpPrefs): HelpAudience =>
  prefs.firstRun && !prefs.invited ? "new" : prefs.aids ? "aided" : "standard";

/* ---------------------------------------------------------------------
 * Store
 * ------------------------------------------------------------------ */

interface Snapshot {
  raw: string | null;
  prefs: HelpPrefs;
}

let cache: Snapshot | null = null;
const listeners = new Set<() => void>();

/** The preferences as last written, when storage refused them: they hold for this session. */
let unsaved: string | null = null;

const readRaw = (): string | null => {
  if (unsaved !== null) return unsaved;
  try {
    return localStorage.getItem(HELP_KEY);
  } catch {
    return cache?.raw ?? null;
  }
};

const writeRaw = (prefs: HelpPrefs): string => {
  const raw = JSON.stringify({ version: 1, ...prefs });
  try {
    localStorage.setItem(HELP_KEY, raw);
    unsaved = null;
  } catch {
    unsaved = raw;
  }
  return raw;
};

const storage = (): Pick<Storage, "getItem"> => {
  try {
    return localStorage;
  } catch {
    return { getItem: () => { throw new Error("blocked"); } };
  }
};

const snapshot = (): Snapshot => {
  const raw = readRaw();
  if (cache && cache.raw === raw) return cache;
  let prefs: HelpPrefs | null = null;
  try {
    prefs = raw ? normalizeHelpPrefs(JSON.parse(raw)) : null;
  } catch {
    prefs = null;
  }
  if (prefs) {
    cache = { raw, prefs };
    return cache;
  }
  // Seen for the first time: decide now, and keep it, so the answer doesn't
  // change once the editor has saved its own settings.
  const fresh = firstSight(storage());
  cache = { raw: writeRaw(fresh), prefs: fresh };
  return cache;
};

/**
 * Decide who this is now, before the editor saves any settings of its own
 * (Home writes its preferences as soon as it mounts, which would make
 * everyone look like a returning user). Called once at start-up; without
 * it, the first read decides.
 */
export const initHelpPrefs = (): void => void snapshot();

export const getHelpPrefs = (): HelpPrefs => snapshot().prefs;

export const setHelpPrefs = (patch: Partial<HelpPrefs>): void => {
  const next = { ...snapshot().prefs, ...patch };
  cache = { raw: writeRaw(next), prefs: next };
  listeners.forEach((l) => l());
};

const subscribe = (listener: () => void) => {
  listeners.add(listener);
  const onStorage = (e: StorageEvent) => {
    if (e.key === HELP_KEY || e.key === null) listener();
  };
  window.addEventListener("storage", onStorage);
  return () => {
    listeners.delete(listener);
    window.removeEventListener("storage", onStorage);
  };
};

export const useHelpPrefs = (): HelpPrefs => useSyncExternalStore(subscribe, getHelpPrefs, getHelpPrefs);
