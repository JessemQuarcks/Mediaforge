/**
 * The dictionaries themselves: Hunspell dictionaries read by nspell, one
 * per language, loaded once and kept. What the spell check worker runs —
 * and the page, where there is no worker.
 */
import nspell from "nspell";
import type { SpellLanguage } from "../../types";
import type { DictionaryText } from "./dictionaries";

type Speller = ReturnType<typeof nspell>;

/** Longest word nspell is asked for suggestions on: past this its search is slow and its answers poor. */
const SUGGEST_MAX = 40;

export const createSpellCore = (load: (language: SpellLanguage) => Promise<DictionaryText>) => {
  const spellers = new Map<SpellLanguage, Promise<Speller>>();
  const get = (language: SpellLanguage): Promise<Speller> => {
    let speller = spellers.get(language);
    if (!speller) {
      speller = load(language).then((d) => nspell(d.aff, d.dic));
      spellers.set(language, speller);
      // A failed load can be tried again.
      speller.catch(() => spellers.delete(language));
    }
    return speller;
  };
  return {
    /** Whether each word is spelt right. */
    check: async (language: SpellLanguage, words: string[]): Promise<boolean[]> => {
      const s = await get(language);
      return words.map((w) => s.correct(w));
    },
    suggest: async (language: SpellLanguage, word: string): Promise<string[]> => {
      if ([...word].length > SUGGEST_MAX) return [];
      return (await get(language)).suggest(word);
    },
  };
};

export type SpellCore = ReturnType<typeof createSpellCore>;
