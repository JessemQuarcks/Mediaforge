/**
 * Where each language's Hunspell dictionary is. The files are build assets,
 * fetched the first time a language is used — never part of the editor's
 * startup code. Importing them `?url` gives only their addresses.
 *
 * Licences: English (US, UK) MIT and BSD; French MPL-2.0; Spanish
 * GPL-3.0 / LGPL-3.0 / MPL-1.1 (used here under MPL-1.1); Dutch
 * BSD-3-Clause / CC-BY-3.0. See each package's licence file under
 * node_modules/dictionary-*.
 */
import enUsAff from "@dictionaries/dictionary-en/index.aff?url";
import enUsDic from "@dictionaries/dictionary-en/index.dic?url";
import enGbAff from "@dictionaries/dictionary-en-gb/index.aff?url";
import enGbDic from "@dictionaries/dictionary-en-gb/index.dic?url";
import frAff from "@dictionaries/dictionary-fr/index.aff?url";
import frDic from "@dictionaries/dictionary-fr/index.dic?url";
import esAff from "@dictionaries/dictionary-es/index.aff?url";
import esDic from "@dictionaries/dictionary-es/index.dic?url";
import nlAff from "@dictionaries/dictionary-nl/index.aff?url";
import nlDic from "@dictionaries/dictionary-nl/index.dic?url";
import type { SpellLanguage } from "../../types";
import { tr } from "../../i18n";

export interface DictionaryUrls {
  aff: string;
  dic: string;
}

export const DICTIONARY_URLS: Record<SpellLanguage, DictionaryUrls> = {
  "en-US": { aff: enUsAff, dic: enUsDic },
  "en-GB": { aff: enGbAff, dic: enGbDic },
  fr: { aff: frAff, dic: frDic },
  es: { aff: esAff, dic: esDic },
  nl: { aff: nlAff, dic: nlDic },
};

export interface DictionaryText {
  aff: string;
  dic: string;
}

const text = async (url: string): Promise<string> => {
  const res = await fetch(url);
  if (!res.ok) throw new Error(tr("spelling.dictionaries.theDictionaryFileCouldNotBe", { status: res.status }));
  return res.text();
};

/** A language's dictionary, as text. (Tests stand in their own.) */
export const fetchDictionary = async (urls: DictionaryUrls): Promise<DictionaryText> => {
  const [aff, dic] = await Promise.all([text(urls.aff), text(urls.dic)]);
  return { aff, dic };
};
