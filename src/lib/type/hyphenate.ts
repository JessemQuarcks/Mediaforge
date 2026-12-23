/**
 * Hyphenation: where a word may be broken at the end of a line, by the
 * language it is in, worked out here rather than by the browser so it is
 * the same everywhere the type is set — on the canvas, in a picture of the
 * label, in separations and in a vector PDF.
 *
 * The breaks are TeX's (Liang's algorithm over the patterns of the `hyphen`
 * package), put into the drawn text as soft hyphens: the browser breaks
 * there only when a line needs it, and draws a hyphen where it does. The
 * stored text never has them.
 *
 * A language's patterns are fetched the first time a paragraph in it is
 * hyphenated. Until they arrive the type is set without breaks; when they
 * do, everything that draws type is told (`useHyphenationVersion`), and
 * whatever draws for keeps — a print, an export — waits for them first
 * (`ensureHyphenation`).
 */
import { useSyncExternalStore } from "react";
import type { LabelDesign, LabelElement, TypeLanguage, Typography } from "../../types";
import { effective } from "../typography";

/** The soft hyphen: a break the browser takes only at the end of a line. */
export const SHY = "\u00AD";

type Hyphenator = (word: string) => string;

const PATTERNS: Record<TypeLanguage, () => Promise<{ default?: unknown }>> = {
  "en-US": () => import("hyphen/patterns/en-us.js"),
  "en-GB": () => import("hyphen/patterns/en-gb.js"),
  de: () => import("hyphen/patterns/de-1996.js"),
  fr: () => import("hyphen/patterns/fr.js"),
  es: () => import("hyphen/patterns/es.js"),
  nl: () => import("hyphen/patterns/nl.js"),
};

const ready = new Map<TypeLanguage, Hyphenator>();
const pending = new Map<TypeLanguage, Promise<void>>();
const listeners = new Set<() => void>();
let version = 0;

const notify = () => {
  version += 1;
  for (const l of listeners) l();
};

/** Fetch a language's patterns (once). Resolves when they are in, or when they can't be had: the type is then set unbroken. */
export const loadHyphenation = (language: TypeLanguage): Promise<void> => {
  if (ready.has(language)) return Promise.resolve();
  let p = pending.get(language);
  if (!p) {
    p = (async () => {
      try {
        const [lib, patterns] = await Promise.all([import("hyphen/hyphen.js"), PATTERNS[language]()]);
        const create = (lib as { default?: unknown }).default ?? lib;
        const data = patterns.default ?? patterns;
        if (typeof create !== "function") return;
        // Every word, however short: which breaks to keep is decided here, by the paragraph's own limits.
        const hyphenate = (create as (patterns: unknown, options: object) => (text: string) => string)(data, { hyphenChar: SHY, minWordLength: 1, html: false });
        ready.set(language, (word) => hyphenate(word));
        notify();
      } catch {
        // No patterns (offline, say): the paragraph is set without breaks, as before hyphenation was on.
      }
    })();
    pending.set(language, p);
  }
  return p;
};

const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => listeners.delete(listener);
};

/** A number that changes whenever a language's patterns arrive: type drawn before then is drawn again. */
export const useHyphenationVersion = (): number => useSyncExternalStore(subscribe, () => version, () => version);

/** The languages these designs' hyphenated type is in. */
const languagesOf = (designs: readonly Pick<LabelDesign, "elements" | "smartObjects">[]): Set<TypeLanguage> => {
  const out = new Set<TypeLanguage>();
  const walk = (els: readonly LabelElement[]) => {
    for (const el of els) if ((el.type === "text" || el.type === "number") && el.typography.hyphenate) out.add(effective(el.typography, "language") as TypeLanguage);
  };
  for (const d of designs) {
    walk(d.elements);
    for (const s of d.smartObjects ?? []) walk(s.elements);
  }
  return out;
};

/** Every language the design hyphenates in, fetched: for a print or an export, which can't draw a second time. */
export const ensureHyphenation = async (...designs: Pick<LabelDesign, "elements" | "smartObjects">[]): Promise<void> => {
  await Promise.all([...languagesOf(designs)].map(loadHyphenation));
};

/** Letters: a word is a run of them (with the apostrophes and marks inside words). */
const WORD = /[\p{L}\p{M}]+(?:['’][\p{L}\p{M}]+)*/gu;

const cache = new Map<string, number[]>();

/** Where `word` may break (indices into it, each the first letter after a break), by the patterns alone. */
const breaksOf = (word: string, language: TypeLanguage, hyphenate: Hyphenator): number[] => {
  const key = `${language}\u0000${word}`;
  let hit = cache.get(key);
  if (!hit) {
    hit = [];
    const marked = hyphenate(word);
    let at = 0;
    for (const ch of marked) {
      if (ch === SHY) hit.push(at);
      else at += ch.length;
    }
    if (cache.size > 20000) cache.clear();
    cache.set(key, hit);
  }
  return hit;
};

export interface HyphenRules {
  minWord: number;
  before: number;
  after: number;
  skipCaps: boolean;
}

export const hyphenRules = (t: Partial<Typography>): HyphenRules => ({
  minWord: effective(t, "hyphenMinWord"),
  before: effective(t, "hyphenBefore"),
  after: effective(t, "hyphenAfter"),
  skipCaps: !!t.hyphenSkipCaps,
});

/**
 * Text with soft hyphens where its words may break, within the paragraph's
 * limits: long enough words only, enough letters either side, and — if
 * asked — no word that starts with a capital. Unchanged when hyphenation is
 * off or its language isn't in yet (which starts fetching it).
 */
export const hyphenateText = (text: string, t: Partial<Typography>): string => {
  if (!t.hyphenate || !text) return text;
  const language = effective(t, "language") as TypeLanguage;
  const hyphenate = ready.get(language);
  if (!hyphenate) {
    void loadHyphenation(language);
    return text;
  }
  const rules = hyphenRules(t);
  return text.replace(WORD, (word) => {
    const letters = [...word];
    if (letters.length < rules.minWord) return word;
    if (rules.skipCaps && /^\p{Lu}/u.test(word)) return word;
    // A word already broken by hand (a soft hyphen typed in) is left as it was.
    if (word.includes(SHY)) return word;
    const breaks = breaksOf(word, language, hyphenate).filter((i) => {
      const before = [...word.slice(0, i)].length;
      return before >= rules.before && letters.length - before >= rules.after;
    });
    if (!breaks.length) return word;
    let out = "";
    let from = 0;
    for (const i of breaks) {
      out += word.slice(from, i) + SHY;
      from = i;
    }
    return out + word.slice(from);
  });
};

/** For tests: forget what has been fetched. */
export const __resetHyphenation = () => {
  ready.clear();
  pending.clear();
  cache.clear();
};
