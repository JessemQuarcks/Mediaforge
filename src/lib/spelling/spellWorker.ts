/**
 * The spell check worker: loads dictionaries and checks words away from the
 * page, so a dictionary taking seconds to read never holds the editor up.
 *
 * In: `{ id, op: "check", language, urls, words }` or `{ id, op: "suggest", language, urls, word }`.
 * Out: `{ id, result }` or `{ id, error }`.
 */
import type { SpellLanguage } from "../../types";
import { createSpellCore } from "./core";
import type { DictionaryUrls } from "./dictionaries";
import { fetchDictionary } from "./dictionaries";

type Incoming =
  | { id: number; op: "check"; language: SpellLanguage; urls: DictionaryUrls; words: string[] }
  | { id: number; op: "suggest"; language: SpellLanguage; urls: DictionaryUrls; word: string };

const scope = self as unknown as {
  onmessage: ((e: MessageEvent<Incoming>) => void) | null;
  postMessage: (message: unknown) => void;
};

const urlsFor = new Map<SpellLanguage, DictionaryUrls>();
const core = createSpellCore((language) => {
  const urls = urlsFor.get(language);
  if (!urls) return Promise.reject(new Error(`No dictionary for ${language}.`));
  return fetchDictionary(urls);
});

scope.onmessage = (e) => {
  const m = e.data;
  urlsFor.set(m.language, m.urls);
  const work = m.op === "check" ? core.check(m.language, m.words) : core.suggest(m.language, m.word);
  work.then(
    (result) => scope.postMessage({ id: m.id, result }),
    (error: unknown) => scope.postMessage({ id: m.id, error: error instanceof Error ? error.message : String(error) })
  );
};
