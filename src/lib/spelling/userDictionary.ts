/**
 * The custom dictionary: brand terms, product names and anything else spell
 * check should stop flagging, in every design and every language. Kept in
 * the browser, apart from the designs, so it follows you from one design to
 * the next (and survives Reset workspace).
 *
 * Words match whatever their case: "Acme" in the dictionary passes "ACME"
 * and "acme" too.
 */
import { useSyncExternalStore } from "react";
import { isRecord } from "../sanitize";
import { cleanWord, wordKey } from "./text";
import { tr } from "../../i18n";

export const USER_DICTIONARY_KEY = "label-number-generator:spelling:v1";
export const MAX_USER_WORDS = 5000;

export interface SpellPrefs {
  /** The custom dictionary, as typed, sorted. */
  words: string[];
  /** Leave words in capitals alone: acronyms, product codes. */
  ignoreUppercase: boolean;
}

const EMPTY: SpellPrefs = { words: [], ignoreUppercase: false };

/** Stored preferences, read defensively. */
export const normalizeSpellPrefs = (v: unknown): SpellPrefs => {
  if (!isRecord(v)) return EMPTY;
  const seen = new Set<string>();
  const words: string[] = [];
  for (const raw of Array.isArray(v.words) ? v.words : []) {
    const w = cleanWord(raw);
    const k = wordKey(w);
    if (!w || seen.has(k) || words.length >= MAX_USER_WORDS) continue;
    seen.add(k);
    words.push(w);
  }
  words.sort((a, b) => a.localeCompare(b, undefined, { sensitivity: "base" }));
  return { words, ignoreUppercase: v.ignoreUppercase === true };
};

let raw: string | null | undefined;
let state: SpellPrefs = EMPTY;
let keys = new Set<string>();
const listeners = new Set<() => void>();

const read = (): string | null => {
  try {
    return localStorage.getItem(USER_DICTIONARY_KEY);
  } catch {
    return null;
  }
};

/** The preferences as stored now. Cheap: re-read only when the stored text changes. */
export const getSpellPrefs = (): SpellPrefs => {
  const now = read();
  if (now !== raw) {
    raw = now;
    let parsed: unknown = null;
    try {
      parsed = now ? JSON.parse(now) : null;
    } catch {
      parsed = null;
    }
    state = normalizeSpellPrefs(parsed);
    keys = new Set(state.words.map(wordKey));
  }
  return state;
};

/** Whether the custom dictionary has this word (any case). */
export const inUserDictionary = (word: string) => {
  getSpellPrefs();
  return keys.has(wordKey(word));
};

const write = (next: SpellPrefs): boolean => {
  try {
    localStorage.setItem(USER_DICTIONARY_KEY, JSON.stringify(next));
  } catch {
    return false;
  }
  for (const l of [...listeners]) l();
  return true;
};

/** Words typed or pasted into a list: split on spaces, commas, semicolons and line breaks. */
export const splitWords = (text: string): string[] => text.split(/[\s,;]+/).map(cleanWord).filter(Boolean);

export type AddResult = { ok: true; added: string[] } | { ok: false; message: string };

/** Add words to the custom dictionary. Those it has already are skipped. */
export const addUserWords = (words: string[]): AddResult => {
  const cur = getSpellPrefs();
  const have = new Set(cur.words.map(wordKey));
  const added: string[] = [];
  for (const w of words.map(cleanWord)) {
    if (!w || have.has(wordKey(w))) continue;
    have.add(wordKey(w));
    added.push(w);
  }
  if (!added.length) return { ok: true, added };
  if (cur.words.length + added.length > MAX_USER_WORDS) return { ok: false, message: tr("spelling.userDictionary.theCustomDictionaryHoldsAtMost", { maxUserWords: MAX_USER_WORDS }) };
  const next = normalizeSpellPrefs({ ...cur, words: [...cur.words, ...added] });
  return write(next) ? { ok: true, added } : { ok: false, message: tr("spelling.userDictionary.theBrowserRefusedToSaveThe") };
};

export const removeUserWord = (word: string): boolean => {
  const cur = getSpellPrefs();
  const k = wordKey(word);
  if (!cur.words.some((w) => wordKey(w) === k)) return true;
  return write({ ...cur, words: cur.words.filter((w) => wordKey(w) !== k) });
};

export const setIgnoreUppercase = (on: boolean): boolean => write({ ...getSpellPrefs(), ignoreUppercase: on });

/** The custom dictionary as a file: one word to a line. */
export const exportUserWords = (): string => `${getSpellPrefs().words.join("\n")}\n`;

const subscribe = (listener: () => void) => {
  listeners.add(listener);
  const onStorage = (e: StorageEvent) => {
    if (e.key === null || e.key === USER_DICTIONARY_KEY) listener();
  };
  window.addEventListener("storage", onStorage);
  return () => {
    listeners.delete(listener);
    window.removeEventListener("storage", onStorage);
  };
};

/** For components: the preferences, re-rendering when they change here or in another tab. */
export const useSpellPrefs = (): SpellPrefs => useSyncExternalStore(subscribe, getSpellPrefs, getSpellPrefs);
