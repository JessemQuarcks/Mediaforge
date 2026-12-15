/**
 * The user's actions: kept in this browser, written the moment they change,
 * and exported to and imported from files.
 *
 * Built-in actions aren't stored: they come with the editor and are listed
 * after the user's own.
 */
import { useSyncExternalStore } from "react";
import type { ActionDef, ActionStep } from "./model";
import { BUILT_IN_ACTIONS, cleanActionName, MAX_ACTIONS, MAX_STEPS, newActionId, normalizeAction, isUnsupported } from "./model";
import { tr } from "../../i18n";

export const ACTIONS_KEY = "label-number-generator:actions:v1";
export const ACTIONS_FORMAT = "label-number-generator/actions";
export const ACTIONS_VERSION = 1;
/** Bigger than any real set of actions; a file past this is something else. */
export const IMPORT_MAX_BYTES = 50 * 1024 * 1024;

const read = (raw: string | null): ActionDef[] => {
  let parsed: unknown = null;
  try {
    parsed = raw ? JSON.parse(raw) : null;
  } catch {
    parsed = null;
  }
  const list = Array.isArray(parsed) ? parsed : typeof parsed === "object" && parsed !== null && Array.isArray((parsed as { actions?: unknown }).actions) ? (parsed as { actions: unknown[] }).actions : [];
  const seen = new Set<string>();
  const out: ActionDef[] = [];
  for (const v of list.slice(0, MAX_ACTIONS)) {
    const a = normalizeAction(v);
    if (!a) continue;
    let id = a.id;
    while (seen.has(id)) id = `${id}_`;
    seen.add(id);
    out.push({ ...a, id });
  }
  return out;
};

const rawNow = (): string | null => {
  try {
    return localStorage.getItem(ACTIONS_KEY);
  } catch {
    return null;
  }
};

let cache: { raw: string | null; list: ActionDef[] } | null = null;
/** Kept in memory when the browser refuses to save, so the session still has it. */
let unsaved: string | null = null;
const listeners = new Set<() => void>();

/** The user's own actions, in their order. */
export const getActions = (): ActionDef[] => {
  const raw = unsaved ?? rawNow();
  if (cache && cache.raw === raw) return cache.list;
  cache = { raw, list: read(raw) };
  return cache.list;
};

/**
 * Store the whole list. False when the browser refuses (storage full or
 * blocked): the change then lasts until the editor is reloaded.
 */
export const saveActions = (list: ActionDef[]): boolean => {
  const raw = JSON.stringify({ version: ACTIONS_VERSION, actions: list.slice(0, MAX_ACTIONS) });
  let ok = true;
  try {
    if (list.length === 0) localStorage.removeItem(ACTIONS_KEY);
    else localStorage.setItem(ACTIONS_KEY, raw);
    unsaved = null;
  } catch {
    unsaved = raw;
    ok = false;
  }
  listeners.forEach((l) => l());
  return ok;
};

const subscribe = (listener: () => void) => {
  listeners.add(listener);
  const onStorage = (e: StorageEvent) => {
    if (e.key === ACTIONS_KEY || e.key === null) listener();
  };
  window.addEventListener("storage", onStorage);
  return () => {
    listeners.delete(listener);
    window.removeEventListener("storage", onStorage);
  };
};

export const useActions = (): ActionDef[] => useSyncExternalStore(subscribe, getActions, getActions);

/** Every action to choose from: the user's, then the built-in ones. */
export const allActions = (own: ActionDef[]): ActionDef[] => [...own, ...BUILT_IN_ACTIONS];

const nameKey = (n: string) => n.trim().toLowerCase();

/** `base`, or "base (2)", "base (3)"… — the first no action has. */
export const freeActionName = (base: string, list: ActionDef[] = getActions()): string => {
  const taken = new Set(allActions(list).map((a) => nameKey(a.name)));
  const start = cleanActionName(base) || tr("actions.store.action");
  if (!taken.has(nameKey(start))) return start;
  const stem = start.replace(/\s*\(\d+\)$/, "") || start;
  for (let n = 2; ; n++) {
    const candidate = `${stem.slice(0, 70)} (${n})`;
    if (!taken.has(nameKey(candidate))) return candidate;
  }
};

export type ActionResult = { ok: true; id: string } | { ok: false; message: string };
const STORAGE_MESSAGE = () => tr("actions.store.theBrowserRefusedToSaveIt");

/** A new action with these steps. Its name is made unique. */
export const createAction = (name: string, steps: ActionStep[] = []): ActionResult => {
  const list = getActions();
  if (list.length >= MAX_ACTIONS) return { ok: false, message: tr("actions.store.thereCanBeAtMostMaxactions", { maxActions: MAX_ACTIONS }) };
  const action: ActionDef = { id: newActionId(), name: freeActionName(name, list), steps: steps.slice(0, MAX_STEPS), created: Date.now() };
  return saveActions([...list, action]) ? { ok: true, id: action.id } : { ok: false, message: STORAGE_MESSAGE() };
};

const update = (id: string, fn: (a: ActionDef) => ActionDef): ActionResult => {
  const list = getActions();
  if (!list.some((a) => a.id === id)) return { ok: false, message: tr("actions.store.thatActionIsNoLongerThere") };
  return saveActions(list.map((a) => (a.id === id ? fn(a) : a))) ? { ok: true, id } : { ok: false, message: STORAGE_MESSAGE() };
};

export const renameAction = (id: string, name: string): ActionResult => {
  const clean = cleanActionName(name);
  if (!clean) return { ok: false, message: tr("actions.store.anActionNeedsAName") };
  const clash = allActions(getActions()).find((a) => a.id !== id && nameKey(a.name) === nameKey(clean));
  if (clash) return { ok: false, message: tr("actions.store.thereIsAlreadyAnActionCalled", { name: clash.name }) };
  return update(id, (a) => ({ ...a, name: clean }));
};

/** Add recorded steps to the end of an action. */
export const appendSteps = (id: string, steps: ActionStep[]): ActionResult =>
  update(id, (a) => ({ ...a, steps: [...a.steps, ...steps].slice(0, MAX_STEPS) }));

export const setSteps = (id: string, steps: ActionStep[]): ActionResult => update(id, (a) => ({ ...a, steps }));

export const deleteAction = (id: string): ActionResult => {
  const list = getActions();
  return saveActions(list.filter((a) => a.id !== id)) ? { ok: true, id } : { ok: false, message: STORAGE_MESSAGE() };
};

/** Move an action up (-1) or down (1) the list. */
export const moveAction = (id: string, direction: 1 | -1): ActionResult => {
  const list = [...getActions()];
  const at = list.findIndex((a) => a.id === id);
  const to = at + direction;
  if (at < 0 || to < 0 || to >= list.length) return { ok: true, id };
  [list[at], list[to]] = [list[to], list[at]];
  return saveActions(list) ? { ok: true, id } : { ok: false, message: STORAGE_MESSAGE() };
};

/* ---------- steps ---------- */

export const toggleStep = (id: string, stepId: string): ActionResult =>
  update(id, (a) => ({ ...a, steps: a.steps.map((s) => (s.id === stepId && !isUnsupported(s) ? { ...s, enabled: !s.enabled } : s)) }));

export const deleteStep = (id: string, stepId: string): ActionResult => update(id, (a) => ({ ...a, steps: a.steps.filter((s) => s.id !== stepId) }));

export const moveStep = (id: string, stepId: string, direction: 1 | -1): ActionResult =>
  update(id, (a) => {
    const steps = [...a.steps];
    const at = steps.findIndex((s) => s.id === stepId);
    const to = at + direction;
    if (at < 0 || to < 0 || to >= steps.length) return a;
    [steps[at], steps[to]] = [steps[to], steps[at]];
    return { ...a, steps };
  });

/* ---------------------------------------------------------------------
 * Files
 * ------------------------------------------------------------------ */

/** Actions as the text of a file. Built-in ones are left out: everyone has them. */
export const serializeActions = (actions: ActionDef[]): string =>
  JSON.stringify(
    {
      format: ACTIONS_FORMAT,
      version: ACTIONS_VERSION,
      exported: new Date().toISOString(),
      actions: actions.filter((a) => !a.builtIn).map(({ name, steps }) => ({ name, steps })),
    },
    null,
    2
  );

export const actionsFileName = (name: string) => {
  const safe = (cleanActionName(name) || "Actions").replace(/[\\/:*?"<>|]/g, "-").replace(/^\.+/, "").trim();
  return `${safe || tr("common.actions")}.actions.json`;
};

export interface ParsedActions {
  actions: ActionDef[];
  /** Files or entries that couldn't be used, and why. */
  problems: string[];
  /** Steps that were read but can't play here, by action name. */
  unplayable: { name: string; steps: number }[];
}

/** Read a file of actions. Never throws: what can't be used is listed, the rest kept. */
export const parseActionsFile = (text: string, file: string): ParsedActions => {
  const out: ParsedActions = { actions: [], problems: [], unplayable: [] };
  const body = text.replace(/^\uFEFF/, "").trim();
  if (!body) return { ...out, problems: [tr("actions.store.fileTheIsEmpty", { file })] };
  let parsed: unknown;
  try {
    parsed = JSON.parse(body);
  } catch {
    return { ...out, problems: [tr("actions.store.fileThisIsntAnActionsIt", { file })] };
  }
  const rec = typeof parsed === "object" && parsed !== null && !Array.isArray(parsed) ? (parsed as Record<string, unknown>) : null;
  const list = Array.isArray(parsed) ? parsed : rec && Array.isArray(rec.actions) ? rec.actions : null;
  if (!list) {
    if (rec && Array.isArray(rec.presets)) return { ...out, problems: [tr("actions.store.fileThisIsAPresetSet", { file })] };
    if (rec && Array.isArray(rec.designs)) return { ...out, problems: [tr("actions.store.fileThisIsAProjectOr", { file })] };
    return { ...out, problems: [tr("actions.store.fileThisIsntAnActionsIt2", { file })] };
  }
  if (list.length === 0) return { ...out, problems: [tr("actions.store.fileThereAreNoActionsIn", { file })] };
  list.slice(0, MAX_ACTIONS).forEach((v, i) => {
    const a = normalizeAction(v);
    if (!a) {
      out.problems.push(tr("actions.store.fileActionICouldntBeRead", { file, i: i + 1, isObject: !!(typeof v === "object" && v && !("name" in v)) }));
      return;
    }
    if (a.steps.length === 0) {
      out.problems.push(tr("actions.store.fileNameHasNoStepsThat", { file, name: a.name }));
      return;
    }
    const bad = a.steps.filter(isUnsupported).length;
    if (bad) out.unplayable.push({ name: a.name, steps: bad });
    out.actions.push(a);
  });
  if (list.length > MAX_ACTIONS) out.problems.push(tr("actions.store.fileOnlyTheFirstMaxactionsActions", { file, maxActions: MAX_ACTIONS }));
  return out;
};

export interface ImportOutcome {
  added: { name: string; renamed?: string }[];
  problems: string[];
  unplayable: { name: string; steps: number }[];
  /** Nothing could be saved. */
  error?: string;
}

/** Add what was read to the user's actions. A name already taken gets a number, so nothing is overwritten. */
export const importActions = (parsed: ParsedActions): ImportOutcome => {
  const result: ImportOutcome = { added: [], problems: [...parsed.problems], unplayable: parsed.unplayable };
  let list = [...getActions()];
  for (const a of parsed.actions) {
    if (list.length >= MAX_ACTIONS) {
      result.problems.push(tr("actions.store.nameWasntAddedThereCanBe", { name: a.name, maxActions: MAX_ACTIONS }));
      continue;
    }
    const name = freeActionName(a.name, list);
    list = [...list, { ...a, id: newActionId(), name, created: Date.now() }];
    result.added.push(name === a.name ? { name } : { name: a.name, renamed: name });
  }
  if (result.added.length && !saveActions(list)) return { ...result, added: [], error: tr("actions.store.theBrowserRefusedToSaveThe") };
  return result;
};
