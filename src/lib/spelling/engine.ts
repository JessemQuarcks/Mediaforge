/**
 * Asking the dictionaries: in the spell check worker where there is one,
 * otherwise on the page (tests, engines without module workers). Verdicts
 * are kept per language, so a word is only ever asked about once.
 */
import type { SpellLanguage } from "../../types";
import type { SpellCore } from "./core";
import { DICTIONARY_URLS } from "./dictionaries";
import { tr } from "../../i18n";

interface Pending {
  resolve: (value: unknown) => void;
  reject: (error: Error) => void;
}

let worker: Worker | null = null;
/** Workers are tried until one fails to start; then everything runs on the page. */
let workersBroken = false;
let nextId = 1;
const pending = new Map<number, Pending>();

const canUseWorker = () =>
  !workersBroken && typeof Worker !== "undefined" && typeof window !== "undefined" && !/jsdom/i.test(navigator.userAgent);

const failAll = (message: string) => {
  for (const p of pending.values()) p.reject(new Error(message));
  pending.clear();
};

const getWorker = (): Worker | null => {
  if (!canUseWorker()) return null;
  if (worker) return worker;
  try {
    worker = new Worker(new URL("./spellWorker.ts", import.meta.url), { type: "module" });
  } catch {
    workersBroken = true;
    return null;
  }
  worker.onmessage = (e: MessageEvent<{ id: number; result?: unknown; error?: string }>) => {
    const p = pending.get(e.data.id);
    if (!p) return;
    pending.delete(e.data.id);
    if (e.data.error !== undefined) p.reject(new Error(e.data.error));
    else p.resolve(e.data.result);
  };
  worker.onerror = () => {
    // A worker that can't run (its code didn't load) won't start to later: use the page.
    workersBroken = true;
    worker?.terminate();
    worker = null;
    failAll(tr("spelling.engine.spellCheckCouldNotStartIts"));
  };
  return worker;
};

let inlineCore: Promise<SpellCore> | null = null;
const getInline = (): Promise<SpellCore> =>
  (inlineCore ??= Promise.all([import("./core"), import("./dictionaries")]).then(([{ createSpellCore }, { fetchDictionary }]) =>
    createSpellCore((language) => fetchDictionary(DICTIONARY_URLS[language]))
  ));

const ask = <T,>(message: { op: "check"; language: SpellLanguage; words: string[] } | { op: "suggest"; language: SpellLanguage; word: string }): Promise<T> => {
  const w = getWorker();
  if (w) {
    const id = nextId++;
    return new Promise<T>((resolve, reject) => {
      pending.set(id, { resolve: resolve as (v: unknown) => void, reject });
      w.postMessage({ id, ...message, urls: DICTIONARY_URLS[message.language] });
    });
  }
  return getInline().then((core): Promise<unknown> => (message.op === "check" ? core.check(message.language, message.words) : core.suggest(message.language, message.word))) as Promise<T>;
};

const verdicts = new Map<SpellLanguage, Map<string, boolean>>();
const verdictsOf = (language: SpellLanguage) => {
  let m = verdicts.get(language);
  if (!m) verdicts.set(language, (m = new Map()));
  return m;
};

/** What is known about a word in a language: true, false, or undefined while it hasn't been asked. */
export const knownVerdict = (language: SpellLanguage, word: string): boolean | undefined => verdicts.get(language)?.get(word);

/** Whether a language's dictionary has answered at least once (it is loaded). */
export const isLoaded = (language: SpellLanguage) => (verdicts.get(language)?.size ?? 0) > 0;

/** Ask about words not yet known; resolves once their verdicts are in. */
export const checkWords = async (language: SpellLanguage, words: string[]): Promise<void> => {
  const known = verdictsOf(language);
  const unknown = [...new Set(words)].filter((w) => !known.has(w));
  if (!unknown.length) return;
  const answers = await ask<boolean[]>({ op: "check", language, words: unknown });
  unknown.forEach((w, i) => known.set(w, !!answers[i]));
};

const suggestions = new Map<string, Promise<string[]>>();

/** The dictionary's suggestions for a word, best first. */
export const suggestFor = (language: SpellLanguage, word: string): Promise<string[]> => {
  const key = `${language}\u0000${word}`;
  let hit = suggestions.get(key);
  if (!hit) {
    hit = ask<string[]>({ op: "suggest", language, word });
    suggestions.set(key, hit);
    hit.catch(() => suggestions.delete(key));
    // A short memory: suggestions are asked for one word at a time.
    if (suggestions.size > 200) suggestions.delete(suggestions.keys().next().value as string);
  }
  return hit;
};

/** Forget every verdict (tests). */
export const resetSpellEngine = () => {
  verdicts.clear();
  suggestions.clear();
  inlineCore = null;
};
