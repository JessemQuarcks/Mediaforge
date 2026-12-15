/**
 * Spell check over the words of a design's type layers. Pure: no dictionary,
 * no document — a dictionary's verdicts come in as a function.
 *
 * Words are read from the layers as they are stored: a text layer's `text`,
 * and a serial number's prefix and suffix (the number itself is digits).
 * Nothing about how text is kept changes; a spelling fix is an ordinary edit
 * of those fields.
 *
 * A word is a run of letters, with apostrophes and hyphens inside it.
 * Hyphenated words are checked part by part ("e-mail" is "e" and "mail");
 * anything with a digit in it (a weight, a batch code), web and email
 * addresses, and single letters are left alone.
 */
import type { DesignSpelling, LabelDesign, LabelElement, NumberElement, SpellLanguage, TextElement } from "../../types";
import { isRecord } from "../sanitize";
import { tr } from "../../i18n";

/* ------------------------------------------------------------------ *
 * Languages
 * ------------------------------------------------------------------ */

export const SPELL_LANGUAGES: { id: SpellLanguage; label: string }[] = [
  { id: "en-US", get label() { return tr("spelling.text.englishUs"); } },
  { id: "en-GB", get label() { return tr("spelling.text.englishUk"); } },
  { id: "fr", get label() { return tr("spelling.text.french"); } },
  { id: "es", get label() { return tr("spelling.text.spanish"); } },
  { id: "nl", get label() { return tr("spelling.text.dutch"); } },
];

export const isSpellLanguage = (v: unknown): v is SpellLanguage => SPELL_LANGUAGES.some((l) => l.id === v);

export const languageLabel = (id: SpellLanguage) => SPELL_LANGUAGES.find((l) => l.id === id)?.label ?? id;

/** The language a design without one of its own is checked in: the browser's, where there is a dictionary for it. */
export const defaultLanguage = (locale: string | undefined = typeof navigator !== "undefined" ? navigator.language : undefined): SpellLanguage => {
  const l = (locale ?? "").toLowerCase();
  if (l === "en-gb" || l === "en-ie" || l === "en-au" || l === "en-nz" || l === "en-za" || l === "en-in") return "en-GB";
  const base = l.split("-")[0];
  if (base === "fr" || base === "es" || base === "nl") return base;
  return "en-US";
};

/* ------------------------------------------------------------------ *
 * A design's settings
 * ------------------------------------------------------------------ */

export const MAX_IGNORED = 2000;
export const MAX_WORD_LENGTH = 64;

export interface SpellSettings {
  enabled: boolean;
  language: SpellLanguage;
  /** Words this design doesn't flag, lower case. */
  ignored: string[];
}

/** A design's spelling settings, filled in: a design with none of its own is checked, in the default language. */
export const spellSettingsOf = (design: Pick<LabelDesign, "spelling">, fallbackLanguage: SpellLanguage = defaultLanguage()): SpellSettings => ({
  enabled: design.spelling?.enabled ?? true,
  language: design.spelling?.language ?? fallbackLanguage,
  ignored: design.spelling?.ignored ?? [],
});

/** The design with its spelling settings patched. */
export const withSpelling = (design: LabelDesign, patch: Partial<DesignSpelling>): LabelDesign => {
  const next: DesignSpelling = { ...design.spelling, ...patch };
  if (next.ignored && next.ignored.length === 0) delete next.ignored;
  return { ...design, spelling: next };
};

/** Lower case, curly apostrophes made straight: what words are compared by. */
export const wordKey = (word: string) => word.normalize("NFC").replace(/[’‘]/g, "'").toLowerCase();

/** A word as the user typed it into a list, or "" when it isn't one word. */
export const cleanWord = (v: unknown): string => {
  if (typeof v !== "string") return "";
  const w = v.normalize("NFC").trim();
  return w && w.length <= MAX_WORD_LENGTH && !/[\s,;]/.test(w) ? w : "";
};

/** Stored settings, read defensively. Null when there is nothing worth keeping. */
export const normalizeSpelling = (v: unknown): DesignSpelling | null => {
  if (!isRecord(v)) return null;
  const out: DesignSpelling = {};
  if (typeof v.enabled === "boolean") out.enabled = v.enabled;
  if (isSpellLanguage(v.language)) out.language = v.language;
  if (Array.isArray(v.ignored)) {
    const seen = new Set<string>();
    for (const w of v.ignored) {
      const key = wordKey(cleanWord(w));
      if (!key || seen.has(key)) continue;
      seen.add(key);
      if (seen.size > MAX_IGNORED) break;
    }
    if (seen.size) out.ignored = [...seen].slice(0, MAX_IGNORED);
  }
  return Object.keys(out).length ? out : null;
};

/* ------------------------------------------------------------------ *
 * Words
 * ------------------------------------------------------------------ */

export interface Token {
  /** Where the word is in the string it was read from. */
  start: number;
  end: number;
  word: string;
}

/** Whitespace-separated pieces that are addresses, not words. */
const ADDRESS = /(?:^|[^\p{L}])(?:https?:\/\/|www\.)|@[\p{L}\p{N}-]+\.|^[\p{L}\p{N}-]+\.(?:com|org|net|co|io|uk|de|fr|es|nl|eu)\b/iu;
/** A run of letters and digits, joined by apostrophes and hyphens. */
const CHUNK = /[\p{L}\p{M}\p{N}]+(?:['’\-‐][\p{L}\p{M}\p{N}]+)*/gu;
const PART = /[\p{L}\p{M}\p{N}]+(?:['’][\p{L}\p{M}\p{N}]+)*/gu;
const DIGIT = /\p{N}/u;

/**
 * The words of `text` that spell check looks at, in order. The same text
 * always gives the same words, so a word's place in this list (its ordinal)
 * names it — however the text is drawn.
 */
export const tokenize = (text: string): Token[] => {
  const out: Token[] = [];
  const space = /\S+/g;
  for (let seg = space.exec(text); seg; seg = space.exec(text)) {
    if (ADDRESS.test(seg[0])) continue;
    CHUNK.lastIndex = 0;
    for (let chunk = CHUNK.exec(seg[0]); chunk; chunk = CHUNK.exec(seg[0])) {
      // A word with a digit in it is a code, a size or a weight.
      if (DIGIT.test(chunk[0])) continue;
      PART.lastIndex = 0;
      for (let part = PART.exec(chunk[0]); part; part = PART.exec(chunk[0])) {
        // Single letters ("a", "I", the "e" of "e-mail") are never wrong enough to flag.
        if ([...part[0]].length < 2) continue;
        const start = seg.index + chunk.index + part.index;
        out.push({ start, end: start + part[0].length, word: part[0] });
      }
    }
  }
  return out;
};

/** Where on a layer a word is. */
export type SpellField = "text" | "prefix" | "suffix";

export interface LayerToken extends Token {
  field: SpellField;
  /** Its place among the layer's words, in the order they are drawn. */
  ordinal: number;
}

/** The layers spell check reads: text layers and serial numbers. */
export const isSpellLayer = (el: LabelElement): el is TextElement | NumberElement => el.type === "text" || el.type === "number";

/** A layer's words, in the order they are drawn: a serial number's prefix, then its suffix. */
export const layerTokens = (el: TextElement | NumberElement): LayerToken[] => {
  const fields: [SpellField, string][] = el.type === "text" ? [["text", el.text]] : [["prefix", el.prefix], ["suffix", el.suffix]];
  const out: LayerToken[] = [];
  for (const [field, value] of fields) for (const t of tokenize(value ?? "")) out.push({ ...t, field, ordinal: out.length });
  return out;
};

/** The type layers in the order a check visits them: down the label, and across it within a row. */
export const spellLayersInOrder = (design: Pick<LabelDesign, "elements">): (TextElement | NumberElement)[] =>
  design.elements
    .filter(isSpellLayer)
    .map((el, i) => ({ el, i }))
    .sort((a, b) => {
      // Layers whose tops are within 2 mm are on one row.
      const dy = a.el.y - b.el.y;
      if (Math.abs(dy) > 2) return dy;
      return a.el.x - b.el.x || a.i - b.i;
    })
    .map(({ el }) => el);

/* ------------------------------------------------------------------ *
 * Verdicts
 * ------------------------------------------------------------------ */

/** What a word is looked up as: itself, and — for a possessive — without its 's. */
export const lookupKeys = (word: string): string[] => {
  const key = word.normalize("NFC").replace(/[’‘]/g, "'");
  return /'s$/i.test(key) && key.length > 3 ? [key, key.slice(0, -2)] : [key];
};

export interface SpellIssue {
  elementId: string;
  /** The layer's name, for the panel. */
  layerName: string;
  field: SpellField;
  start: number;
  end: number;
  word: string;
  key: string;
  ordinal: number;
  /** The layer's place in the check's order. */
  rank: number;
}

export const issueId = (i: Pick<SpellIssue, "elementId" | "ordinal">) => `${i.elementId}:${i.ordinal}`;

export interface SpellContext {
  /** The dictionary's verdict for a word; undefined while it isn't known yet. */
  verdict: (lookup: string) => boolean | undefined;
  /** Words never flagged: the custom dictionary and this design's ignored words (by `wordKey`). */
  accepted: (key: string) => boolean;
  /** Leave words in capitals alone (acronyms, product codes). */
  ignoreUppercase: boolean;
}

const isUppercase = (word: string) => word === word.toUpperCase() && word !== word.toLowerCase();

/** Whether a word is wrong: true, false, or undefined while the dictionary hasn't said. */
export const isMisspelled = (word: string, ctx: SpellContext): boolean | undefined => {
  if (ctx.accepted(wordKey(word))) return false;
  if (ctx.ignoreUppercase && isUppercase(word)) return false;
  const keys = lookupKeys(word);
  const verdicts = keys.map((k) => ctx.verdict(k));
  if (verdicts.some((v) => v === true)) return false;
  if (verdicts.some((v) => v === undefined)) return undefined;
  return true;
};

export interface SpellReport {
  /** Every misspelled word, in the order a check visits them. */
  issues: SpellIssue[];
  /** Words the dictionary hasn't been asked about yet. */
  pending: string[];
}

/** Every word worth asking the dictionary about, once each. */
export const lookupsOf = (design: Pick<LabelDesign, "elements">): string[] => {
  const out = new Set<string>();
  for (const el of design.elements) if (isSpellLayer(el)) for (const t of layerTokens(el)) for (const k of lookupKeys(t.word)) out.add(k);
  return [...out];
};

/** The design's misspelled words, in order, and what the dictionary still has to be asked. */
export const spellReport = (design: Pick<LabelDesign, "elements">, ctx: SpellContext): SpellReport => {
  const issues: SpellIssue[] = [];
  const pending = new Set<string>();
  spellLayersInOrder(design).forEach((el, rank) => {
    for (const t of layerTokens(el)) {
      const wrong = isMisspelled(t.word, ctx);
      if (wrong === undefined) {
        for (const k of lookupKeys(t.word)) if (ctx.verdict(k) === undefined) pending.add(k);
      } else if (wrong) {
        issues.push({ elementId: el.id, layerName: el.name, field: t.field, start: t.start, end: t.end, word: t.word, key: wordKey(t.word), ordinal: t.ordinal, rank });
      }
    }
  });
  return { issues, pending: [...pending] };
};

/** Lexical order of places in a check: by layer, then by word. */
export const compareSpot = (a: Pick<SpellIssue, "rank" | "ordinal">, b: Pick<SpellIssue, "rank" | "ordinal">) => a.rank - b.rank || a.ordinal - b.ordinal;

/** The first issue at or after `spot`, or null past the last one. */
export const issueFrom = (issues: SpellIssue[], spot: Pick<SpellIssue, "rank" | "ordinal">): SpellIssue | null =>
  issues.find((i) => compareSpot(i, spot) >= 0) ?? null;

/* ------------------------------------------------------------------ *
 * Fixing
 * ------------------------------------------------------------------ */

/**
 * `replacement` written the way `original` was: ALL CAPS, Capitalised, or
 * as it is. A replacement with capitals of its own (iPhone, McDonald) keeps
 * them, unless the original was in capitals throughout.
 */
export const matchCase = (original: string, replacement: string): string => {
  if (!replacement) return replacement;
  if ([...original].length > 1 && isUppercase(original)) return replacement.toUpperCase();
  if (replacement !== replacement.toLowerCase()) return replacement;
  const first = original.charAt(0);
  if (first !== first.toLowerCase() && first === first.toUpperCase()) return replacement.charAt(0).toUpperCase() + replacement.slice(1);
  return replacement;
};

const fieldOf = (el: TextElement | NumberElement, field: SpellField): string =>
  el.type === "text" ? (field === "text" ? el.text : "") : field === "prefix" ? el.prefix : field === "suffix" ? el.suffix : "";

const withField = (el: TextElement | NumberElement, field: SpellField, value: string): LabelElement =>
  el.type === "text" ? { ...el, text: value } : field === "prefix" ? { ...el, prefix: value } : { ...el, suffix: value };

/**
 * The design with one misspelled word replaced. Null when the word is no
 * longer where the issue says (the text changed in the meantime).
 */
export const replaceIssue = (design: LabelDesign, issue: SpellIssue, replacement: string): LabelDesign | null => {
  const el = design.elements.find((e) => e.id === issue.elementId);
  if (!el || !isSpellLayer(el)) return null;
  const value = fieldOf(el, issue.field);
  if (value.slice(issue.start, issue.end) !== issue.word) return null;
  const next = withField(el, issue.field, value.slice(0, issue.start) + replacement + value.slice(issue.end));
  return { ...design, elements: design.elements.map((e) => (e.id === el.id ? next : e)) };
};

/**
 * Every occurrence of a word on the design's type layers replaced, each
 * written the way it was (capitals kept). Returns the design and how many
 * were changed.
 */
export const replaceEverywhere = (design: LabelDesign, key: string, replacement: string): { design: LabelDesign; count: number } => {
  let count = 0;
  const elements = design.elements.map((el) => {
    if (!isSpellLayer(el)) return el;
    let next: LabelElement = el;
    for (const field of el.type === "text" ? (["text"] as const) : (["prefix", "suffix"] as const)) {
      const value = fieldOf(next as TextElement | NumberElement, field);
      // From the end, so the places of the words before stay put.
      const hits = tokenize(value).filter((t) => wordKey(t.word) === key);
      if (!hits.length) continue;
      let out = value;
      for (const t of [...hits].reverse()) out = out.slice(0, t.start) + matchCase(t.word, replacement) + out.slice(t.end);
      count += hits.length;
      next = withField(next as TextElement | NumberElement, field, out);
    }
    return next;
  });
  return { design: count ? { ...design, elements } : design, count };
};

/** A few words either side of an issue, for the panel. */
export const issueContext = (design: Pick<LabelDesign, "elements">, issue: SpellIssue, reach = 28): { before: string; word: string; after: string } => {
  const el = design.elements.find((e) => e.id === issue.elementId);
  const value = el && isSpellLayer(el) ? fieldOf(el, issue.field) : issue.word;
  const flat = (s: string) => s.replace(/\s+/g, " ");
  const before = value.slice(Math.max(0, issue.start - reach), issue.start);
  const after = value.slice(issue.end, issue.end + reach);
  return {
    before: (issue.start > reach ? "…" : "") + flat(before).trimStart(),
    word: value.slice(issue.start, issue.end) || issue.word,
    after: flat(after).trimEnd() + (issue.end + reach < value.length ? "…" : ""),
  };
};

/* ------------------------------------------------------------------ *
 * Suggestions from the custom dictionary
 * ------------------------------------------------------------------ */

/** Edits between two words (insertions, deletions, substitutions, swaps of neighbours). */
export const editDistance = (a: string, b: string): number => {
  const s = [...a];
  const t = [...b];
  const d: number[][] = Array.from({ length: s.length + 1 }, (_, i) => Array.from({ length: t.length + 1 }, (_, j) => (i === 0 ? j : j === 0 ? i : 0)));
  for (let i = 1; i <= s.length; i += 1) {
    for (let j = 1; j <= t.length; j += 1) {
      const cost = s[i - 1] === t[j - 1] ? 0 : 1;
      d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + cost);
      if (i > 1 && j > 1 && s[i - 1] === t[j - 2] && s[i - 2] === t[j - 1]) d[i][j] = Math.min(d[i][j], d[i - 2][j - 2] + 1);
    }
  }
  return d[s.length][t.length];
};

/** Custom dictionary words close to `word`: a brand name typed a letter wrong. Nearest first. */
export const nearCustomWords = (word: string, custom: string[], limit = 3): string[] => {
  const key = wordKey(word);
  const most = Math.min(2, Math.max(1, Math.floor([...key].length / 4)));
  return custom
    .map((w) => ({ w, d: editDistance(key, wordKey(w)) }))
    .filter((x) => x.d > 0 && x.d <= most)
    .sort((a, b) => a.d - b.d || a.w.localeCompare(b.w))
    .slice(0, limit)
    .map((x) => x.w);
};

/**
 * Suggestions as offered: custom dictionary words first (as they are
 * spelt there), then the dictionary's in the word's own case — no repeats,
 * and never the word itself.
 */
export const mergeSuggestions = (word: string, fromDictionary: string[], fromCustom: string[], limit = 6): string[] => {
  const out: string[] = [];
  const seen = new Set([wordKey(word)]);
  for (const s of [...fromCustom, ...fromDictionary.map((d) => matchCase(word, d))]) {
    const k = wordKey(s);
    if (seen.has(k)) continue;
    seen.add(k);
    out.push(s);
    if (out.length >= limit) break;
  }
  return out;
};
