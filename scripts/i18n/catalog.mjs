#!/usr/bin/env node
/**
 * Keeps the catalogues honest.
 *
 *   node scripts/i18n/catalog.mjs            report: unused keys, missing keys, untranslated messages
 *   node scripts/i18n/catalog.mjs --prune    also remove from every catalogue the keys nothing in src/ uses
 *
 * A key is "used" if it appears as tr("key") or trRich("key") in src/. Whether a
 * translation fills in the same values as its original is checked by the
 * tests (src/i18n/catalog.test.ts), which read the messages as the editor does.
 */
import { readFileSync, readdirSync, statSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
const LOCALES = join(ROOT, "src/i18n/locales");
const read = (name) => JSON.parse(readFileSync(join(LOCALES, name), "utf8"));
const write = (name, catalog) => writeFileSync(join(LOCALES, name), `${JSON.stringify(Object.fromEntries(Object.entries(catalog).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))), null, 2)}\n`);

export const usedKeys = () => {
  const used = new Set();
  const walk = (dir) => {
    for (const name of readdirSync(dir)) {
      const path = join(dir, name);
      if (statSync(path).isDirectory()) walk(path);
      else if (/\.tsx?$/.test(name) && !/\.test\./.test(name)) for (const m of readFileSync(path, "utf8").matchAll(/\btr(?:Rich)?\(\s*"([^"]+)"/g)) used.add(m[1]);
    }
  };
  walk(join(ROOT, "src"));
  return used;
};

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  const en = read("en.json");
  const used = usedKeys();
  const unused = Object.keys(en).filter((k) => !used.has(k));
  const missing = [...used].filter((k) => !(k in en));
  let bad = missing.length;
  console.log(`en: ${Object.keys(en).length} messages, ${unused.length} unused, ${missing.length} used but missing`);
  missing.slice(0, 20).forEach((k) => console.log(`  missing: ${k}`));
  if (process.argv.includes("--prune") && unused.length) {
    unused.forEach((k) => delete en[k]);
    write("en.json", en);
    console.log(`  pruned ${unused.length}`);
  }
  for (const file of readdirSync(LOCALES).filter((f) => f.endsWith(".json") && f !== "en.json")) {
    const catalog = read(file);
    const untranslated = Object.keys(en).filter((k) => !(k in catalog));
    const extra = Object.keys(catalog).filter((k) => !(k in en));
    console.log(`${file}: ${Object.keys(catalog).length} messages, ${untranslated.length} untranslated, ${extra.length} not in en`);
    untranslated.slice(0, 20).forEach((k) => console.log(`  untranslated: ${k}`));
    if (process.argv.includes("--prune") && extra.length) {
      extra.forEach((k) => delete catalog[k]);
      write(file, catalog);
    }
    bad += untranslated.length;
  }
  process.exit(bad ? 1 : 0);
}
