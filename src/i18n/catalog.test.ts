import { describe, expect, it } from "vitest";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join, resolve } from "node:path";
import en from "./locales/en.json";
import de from "./locales/de.json";
import { compileMessage, messageArguments, pluralOptions } from "./message";

/**
 * The catalogues, checked the way the editor reads them: every message can
 * be read, every translation is there and fills in what its original does,
 * and the code and the catalogue agree on which messages there are.
 */

const english = en as Record<string, string>;
const translations: Record<string, Record<string, string>> = { de: de as Record<string, string> };

const SRC = resolve(__dirname, "..");
const usedKeys = (): Set<string> => {
  const used = new Set<string>();
  const walk = (dir: string) => {
    for (const name of readdirSync(dir)) {
      const path = join(dir, name);
      if (statSync(path).isDirectory()) walk(path);
      else if (/\.tsx?$/.test(name) && !/\.test\./.test(name)) for (const m of readFileSync(path, "utf8").matchAll(/\btr(?:Rich)?\(\s*"([^"]+)"/g)) used.add(m[1]);
    }
  };
  walk(SRC);
  return used;
};

const tags = (message: string) => [...message.matchAll(/<([A-Za-z]\w*)\s*\/?>/g)].map((m) => m[1]).sort();
const shape = (message: string) => Object.entries(messageArguments(message)).map(([name, kind]) => `${name}:${kind}`).sort();

describe("the English catalogue", () => {
  it("holds only messages that can be read", () => {
    const unreadable = Object.entries(english).filter(([, message]) => {
      try {
        compileMessage(message);
        return false;
      } catch {
        return true;
      }
    });
    expect(unreadable).toEqual([]);
  });

  it("has every message the code asks for, and none it doesn't", () => {
    const used = usedKeys();
    expect(used.size).toBeGreaterThan(5000);
    expect([...used].filter((key) => !(key in english))).toEqual([]);
    expect(Object.keys(english).filter((key) => !used.has(key))).toEqual([]);
  });

  it("holds words, not code: no styles, no markup, nothing empty", () => {
    const suspect = Object.entries(english).filter(([, m]) => m.trim() === "" || /rgba?\(|var\(--|\d(px|mm) (solid|dashed|dotted)|=>|className|<\/?(div|svg|path)\b/.test(m));
    expect(suspect).toEqual([]);
  });

  it("gives every plural an “other”, which every language has", () => {
    const without = Object.entries(english).filter(([, m]) => Object.values(pluralOptions(m)).some((options) => !options.includes("other")));
    expect(without).toEqual([]);
  });
});

describe.each(Object.entries(translations))("the %s catalogue", (_locale, catalog) => {
  it("translates every message, and nothing that isn't one", () => {
    expect(Object.keys(english).filter((key) => !(key in catalog))).toEqual([]);
    expect(Object.keys(catalog).filter((key) => !(key in english))).toEqual([]);
  });

  it("can be read, and fills in exactly what the original fills in, the same way", () => {
    const misfits: string[] = [];
    for (const [key, message] of Object.entries(catalog)) {
      try {
        compileMessage(message);
        if (shape(message).join() !== shape(english[key] ?? "").join()) misfits.push(`${key}: ${shape(english[key] ?? "").join(", ")} ≠ ${shape(message).join(", ")}`);
        else if (tags(message).join() !== tags(english[key] ?? "").join()) misfits.push(`${key}: markup <${tags(english[key]).join(",")}> ≠ <${tags(message).join(",")}>`);
        else if (Object.values(pluralOptions(message)).some((options) => !options.includes("other"))) misfits.push(`${key}: a plural without “other”`);
      } catch (error) {
        misfits.push(`${key}: ${String((error as Error).message)}`);
      }
    }
    expect(misfits).toEqual([]);
  });

  it("is a translation: what is left in English is names and formats", () => {
    // A message of several English words that reads the same in the translation is, nearly always, one that was missed.
    const same = Object.keys(english).filter((key) => catalog[key] === english[key] && /\p{Ll}{3,}\s+\p{Ll}{3,}\s+\p{Ll}{3,}/u.test(english[key].replace(/\{\w+\}/g, "")));
    expect(same).toEqual([]);
    const identical = Object.keys(english).filter((key) => catalog[key] === english[key]).length;
    expect(identical / Object.keys(english).length).toBeLessThan(0.1);
  });

  it("keeps the edges of a message as they are: no space gained or lost at either end", () => {
    const edge = (m: string) => `${/^\s/.test(m)}${/\s$/.test(m)}`;
    expect(Object.keys(catalog).filter((key) => edge(catalog[key]) !== edge(english[key] ?? ""))).toEqual([]);
  });
});
