import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import type { SpellLanguage } from "../../types";
import { createSpellCore } from "./core";

/** The real dictionaries, from the packages the app ships them from. */
const PACKAGE: Record<SpellLanguage, string> = { "en-US": "dictionary-en", "en-GB": "dictionary-en-gb", fr: "dictionary-fr", es: "dictionary-es", nl: "dictionary-nl" };
const load = async (language: SpellLanguage) => {
  const dir = resolve(__dirname, "../../../node_modules", PACKAGE[language]);
  return { aff: readFileSync(resolve(dir, "index.aff"), "utf8"), dic: readFileSync(resolve(dir, "index.dic"), "utf8") };
};

describe("the dictionaries", () => {
  const core = createSpellCore(load);

  it("know American and British English apart", async () => {
    expect(await core.check("en-US", ["color", "colour", "honey", "teh", "Organic", "NASA", "don't"])).toEqual([true, false, true, false, true, true, true]);
    expect(await core.check("en-GB", ["colour", "favourite"])).toEqual([true, true]);
  });

  it("suggest the word that was meant", async () => {
    expect((await core.suggest("en-US", "recieve"))[0]).toBe("receive");
    expect(await core.suggest("en-US", "orgnic")).toContain("organic");
    // Past nspell's useful reach, nothing rather than a long wait.
    expect(await core.suggest("en-US", "a".repeat(41))).toEqual([]);
  });

  it("read Dutch and Spanish too", async () => {
    expect(await core.check("nl", ["koffie", "kofie"])).toEqual([true, false]);
    expect(await core.check("es", ["mañana", "manana"])).toEqual([true, false]);
  }, 20000);

  it("load each language once, and try again after a failure", async () => {
    let calls = 0;
    const flaky = createSpellCore(async (language) => {
      calls += 1;
      if (calls === 1) throw new Error("offline");
      return load(language);
    });
    await expect(flaky.check("en-US", ["honey"])).rejects.toThrow("offline");
    expect(await flaky.check("en-US", ["honey"])).toEqual([true]);
    expect(await flaky.check("en-US", ["hills"])).toEqual([true]);
    expect(calls).toBe(2);
  });
});
