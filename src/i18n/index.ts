/**
 * The editor's language.
 *
 * Every piece of text the editor shows is a message in a catalogue
 * (`locales/en.json` is the original; the others are translations of it),
 * looked up by key with `tr()` at the moment it is shown — never when a
 * module loads — so switching language changes what is on screen at once,
 * with nothing reloaded. Numbers, dates and lists go through `format.ts`,
 * which follows the same locale.
 *
 * English is part of the editor's own code; another language's catalogue
 * is fetched when it is chosen.
 */
import { Fragment, createElement, useSyncExternalStore } from "react";
import type { ReactNode } from "react";
import en from "./locales/en.json";
import type { LocaleId } from "./locales";
import { LOCALES, PSEUDO_LOCALE, formatLocaleFor, isLocaleId, matchLocale } from "./locales";
import type { CompiledMessage, MessageLocale, MessageParams } from "./message";
import { compileMessage } from "./message";

export { LOCALES };
export type { LocaleId, MessageParams };

export type MessageKey = keyof typeof en;
type Catalog = Partial<Record<string, string>>;

const ENGLISH = en as Record<string, string>;

/** Catalogues other than English, fetched when first chosen. */
const loaders: Record<Exclude<LocaleId, "en">, () => Promise<Catalog>> = {
  de: () => import("./locales/de.json").then((m) => m.default as Catalog),
};

export const LOCALE_KEY = "label-number-generator:locale:v1";

/** What the settings hold: a language, or "auto" to follow the browser's. */
export type LocaleChoice = LocaleId | "auto";

const browserLanguages = (): readonly string[] => (typeof navigator !== "undefined" ? navigator.languages ?? [navigator.language] : []);

interface State {
  /** The language on screen (or the pseudo-locale, under test). */
  locale: LocaleId | typeof PSEUDO_LOCALE;
  choice: LocaleChoice;
  catalog: Catalog;
  /** The locale numbers and dates are written for. */
  formatLocale: string;
}

let state: State = { locale: "en", choice: "auto", catalog: ENGLISH, formatLocale: formatLocaleFor("en", browserLanguages()) };
const listeners = new Set<() => void>();

/* -------------------------------------------------------------------------
 * Messages
 * ---------------------------------------------------------------------- */

let compiled = new Map<string, CompiledMessage>();
let messageLocale: MessageLocale | null = null;

const localeForMessages = (): MessageLocale => {
  if (!messageLocale) {
    const rules = new Intl.PluralRules(state.formatLocale);
    const decimal = new Intl.NumberFormat(state.formatLocale).formatToParts(1.5).find((p) => p.type === "decimal")?.value ?? ".";
    messageLocale = {
      plural: (n) => rules.select(n),
      // A number in a sentence is written as the code has it — no grouping, no rounding — with the locale's decimal mark.
      number: (n) => (decimal === "." ? String(n) : String(n).replace(".", decimal)),
    };
  }
  return messageLocale;
};

const message = (key: string): CompiledMessage => {
  let fn = compiled.get(key);
  if (!fn) {
    // A message a translation doesn't have yet is shown in English rather than not at all.
    const source = state.catalog[key] ?? ENGLISH[key] ?? "";
    try {
      fn = compileMessage(source);
    } catch {
      // A translation that can't be read falls back to the original.
      fn = compileMessage(ENGLISH[key] ?? "");
    }
    compiled.set(key, fn);
  }
  return fn;
};

/** The message `key` in the language on screen, with `params` filled in. */
export const tr = (key: MessageKey, params?: MessageParams): string => {
  const text = message(key)(params, localeForMessages());
  return state.locale === PSEUDO_LOCALE && text ? `⟦${text}⟧` : text;
};

/**
 * A message with parts of it marked up: `<b>…</b>` in the message is handed
 * to `tags.b`, `<br/>` to `tags.br`, so a translation keeps the markup while
 * moving it wherever its own word order wants it.
 */
export const trRich = (key: MessageKey, params: MessageParams | undefined, tags: Record<string, (children: ReactNode) => ReactNode>): ReactNode => {
  const pseudo = state.locale === PSEUDO_LOCALE;
  const mark = (s: string) => (pseudo && s.trim() ? `⟦${s}⟧` : s);
  const text = message(key)(params, localeForMessages());
  const pattern = /<([A-Za-z][\w]*)\s*\/>|<([A-Za-z][\w]*)>([\s\S]*?)<\/\2>/g;
  const out: ReactNode[] = [];
  let last = 0;
  for (let m = pattern.exec(text); m; m = pattern.exec(text)) {
    const name = m[1] ?? m[2];
    const tag = tags[name];
    if (!tag) continue;
    if (m.index > last) out.push(mark(text.slice(last, m.index)));
    out.push(tag(m[1] ? null : mark(m[3])));
    last = m.index + m[0].length;
  }
  if (last < text.length) out.push(mark(text.slice(last)));
  return out.length === 1 ? out[0] : out.map((node, i) => createElement(Fragment, { key: i }, node));
};

/* -------------------------------------------------------------------------
 * Per-locale constants
 * ---------------------------------------------------------------------- */

/**
 * A table made of messages — a list of options, a catalogue of filters —
 * that a module wants as a constant. It is made when first read and again
 * after the language changes, so the constant always reads in the language
 * on screen. What it holds must be an object or an array.
 */
export const perLocale = <T extends object>(make: () => T): T => {
  let made: { locale: string; value: T } | null = null;
  const value = (): T => {
    if (!made || made.locale !== state.locale) made = { locale: state.locale, value: make() };
    return made.value;
  };
  // The stand-in has the value's shape (an array is an array), and every question asked of it is the value's to answer.
  const shape = (Array.isArray(make()) ? [] : {}) as T;
  return new Proxy(shape, {
    get: (_, key) => {
      const target = value();
      const got = Reflect.get(target, key);
      // A Map's or Set's methods only work on the Map or Set itself.
      return typeof got === "function" && (target instanceof Map || target instanceof Set) ? got.bind(target) : got;
    },
    has: (_, key) => Reflect.has(value(), key),
    ownKeys: () => Reflect.ownKeys(value()),
    getOwnPropertyDescriptor: (_, key) => {
      const d = Reflect.getOwnPropertyDescriptor(value(), key);
      // (An array's own `length` can't be reported as configurable; everything else must be, as the stand-in doesn't have it.)
      return d && !(Array.isArray(shape) && key === "length") ? { ...d, configurable: true } : d;
    },
    getPrototypeOf: () => Reflect.getPrototypeOf(value()),
  });
};

/* -------------------------------------------------------------------------
 * The locale
 * ---------------------------------------------------------------------- */

const publish = (next: State) => {
  state = next;
  compiled = new Map();
  messageLocale = null;
  if (typeof document !== "undefined") document.documentElement.lang = next.locale === PSEUDO_LOCALE ? "en" : next.formatLocale;
  listeners.forEach((listener) => listener());
};

/** The language on screen. */
export const getLocale = (): LocaleId => (state.locale === PSEUDO_LOCALE ? "en" : state.locale);
/** What the settings hold: a language, or "auto". */
export const getLocaleChoice = (): LocaleChoice => state.choice;
/** The locale numbers and dates are written for (a BCP 47 tag, e.g. "de-AT"). */
export const getFormatLocale = (): string => state.formatLocale;
/** Changes with every change of language: a key for anything kept that was made of messages. */
export const getLocaleStamp = (): string => state.locale;

/** The language "auto" stands for here: the browser's, where the editor is in it, else English. */
export const autoLocale = (): LocaleId => matchLocale(browserLanguages());

const resolve = (choice: LocaleChoice): LocaleId => (choice === "auto" ? autoLocale() : choice);

/**
 * Change the editor's language, now: everything on screen follows.
 * Resolves once it has (another language's catalogue is fetched first; if
 * that fails the language stays as it was and this rejects).
 */
export const setLocale = async (choice: LocaleChoice, { remember = true } = {}): Promise<void> => {
  const locale = resolve(choice);
  const catalog = locale === "en" ? ENGLISH : await loaders[locale]();
  publish({ locale, choice, catalog, formatLocale: formatLocaleFor(locale, browserLanguages()) });
  if (!remember) return;
  try {
    if (choice === "auto") localStorage.removeItem(LOCALE_KEY);
    else localStorage.setItem(LOCALE_KEY, choice);
  } catch {
    // Storage blocked: the language still applies for this session.
  }
};

/** The stored choice, or "auto". */
export const storedLocaleChoice = (): LocaleChoice => {
  try {
    const stored = localStorage.getItem(LOCALE_KEY);
    return isLocaleId(stored) ? stored : "auto";
  } catch {
    return "auto";
  }
};

/** At start-up, before anything is drawn: the language chosen last time, or the browser's. Never rejects. */
export const initLocale = async (): Promise<void> => {
  const choice = storedLocaleChoice();
  try {
    await setLocale(choice, { remember: false });
  } catch {
    // The catalogue couldn't be fetched (offline): English, with the choice kept for next time.
    publish({ ...state, choice });
  }
};

/** For tests: English with every message marked ⟦…⟧ (`on`), or plain English again. */
export const setPseudoLocale = (on: boolean): void =>
  publish({ locale: on ? PSEUDO_LOCALE : "en", choice: "en", catalog: ENGLISH, formatLocale: formatLocaleFor("en", browserLanguages()) });

const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => void listeners.delete(listener);
};

/**
 * The language on screen, for a component: it is drawn again when the
 * language changes. The editor's root uses this, which redraws everything
 * under it; a memoised component that shows messages needs it too, and
 * anything kept in `useMemo` that is made of messages wants the stamp among
 * its dependencies.
 */
export const useLocale = (): string => useSyncExternalStore(subscribe, getLocaleStamp, getLocaleStamp);

/** The language choice ("auto" or a language), for the settings. */
export const useLocaleChoice = (): LocaleChoice => useSyncExternalStore(subscribe, getLocaleChoice, getLocaleChoice);
