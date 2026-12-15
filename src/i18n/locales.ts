/** The languages the editor is in. Names are in their own language: that is how their readers look for them. */
export const LOCALES = [
  { id: "en", name: "English" },
  { id: "de", name: "Deutsch" },
] as const;

export type LocaleId = (typeof LOCALES)[number]["id"];

/**
 * A pseudo-locale for testing: English with every message marked ⟦like this⟧,
 * so anything on screen without the marks is text that never went through
 * the catalogue. Not offered in the settings.
 */
export const PSEUDO_LOCALE = "en-XA";

export const isLocaleId = (value: unknown): value is LocaleId => LOCALES.some((l) => l.id === value);

/**
 * The editor's language for a list of the reader's own (a browser's
 * `navigator.languages`): the first one there is a catalogue for, by its
 * language ("de-AT" is German), else English.
 */
export const matchLocale = (wanted: readonly string[]): LocaleId => {
  for (const tag of wanted) {
    const language = tag.toLowerCase().split("-")[0];
    if (isLocaleId(language)) return language;
  }
  return "en";
};

/**
 * The locale whose conventions numbers and dates follow: the reader's own
 * regional variant of the language where they have one ("de-CH" writes
 * 1’234.5 where "de-DE" writes 1.234,5), else the language's own.
 */
export const formatLocaleFor = (locale: LocaleId, wanted: readonly string[]): string => {
  const regional = wanted.find((tag) => tag.toLowerCase().split("-")[0] === locale && tag.includes("-"));
  // English as the editor writes it is British ("colour", "millimetres"); dates follow.
  return regional ?? (locale === "en" ? "en-GB" : locale);
};
