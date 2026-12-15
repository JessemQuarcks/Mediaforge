import { afterEach, describe, expect, it, vi } from "vitest";
import { act, render, screen } from "@testing-library/react";
import { LOCALE_KEY, LOCALES, autoLocale, getFormatLocale, getLocale, getLocaleChoice, initLocale, perLocale, setLocale, setPseudoLocale, storedLocaleChoice, tr, trRich, useLocale } from "./index";
import { formatLocaleFor, matchLocale } from "./locales";

const browser = (...languages: string[]) => vi.spyOn(navigator, "languages", "get").mockReturnValue(languages);

afterEach(async () => {
  vi.restoreAllMocks();
  localStorage.clear();
  await setLocale("auto", { remember: false });
});

describe("the editor's language", () => {
  it("is English until another is chosen, and changes at once when it is", async () => {
    expect(getLocale()).toBe("en");
    expect(tr("common.cancel")).toBe("Cancel");
    await setLocale("de");
    expect(getLocale()).toBe("de");
    expect(tr("common.cancel")).toBe("Abbrechen");
    expect(document.documentElement.lang).toBe("de");
    await setLocale("en");
    expect(tr("common.cancel")).toBe("Cancel");
    expect(document.documentElement.lang).toMatch(/^en/);
  });

  it("is remembered, and Automatic forgets the choice", async () => {
    await setLocale("de");
    expect(localStorage.getItem(LOCALE_KEY)).toBe("de");
    expect(storedLocaleChoice()).toBe("de");
    await setLocale("auto");
    expect(localStorage.getItem(LOCALE_KEY)).toBeNull();
    expect(getLocaleChoice()).toBe("auto");
    localStorage.setItem(LOCALE_KEY, "tlh");
    expect(storedLocaleChoice()).toBe("auto");
  });

  it("starts as it was left, or in the browser's language where the editor has it", async () => {
    localStorage.setItem(LOCALE_KEY, "de");
    await initLocale();
    expect([getLocale(), getLocaleChoice()]).toEqual(["de", "de"]);

    localStorage.clear();
    browser("de-AT", "de", "en");
    await initLocale();
    expect([getLocale(), getLocaleChoice(), autoLocale()]).toEqual(["de", "auto", "de"]);
    // Numbers and dates follow the reader's own region of the language.
    expect(getFormatLocale()).toBe("de-AT");

    browser("fr-FR", "es");
    await initLocale();
    expect([getLocale(), getLocaleChoice()]).toEqual(["en", "auto"]);
    // Starting up never writes a choice the user didn't make.
    expect(localStorage.getItem(LOCALE_KEY)).toBeNull();
  });

  it("matches a browser's languages by language, in the order given", () => {
    expect(matchLocale(["de-CH", "en"])).toBe("de");
    expect(matchLocale(["fr", "DE", "en"])).toBe("de");
    expect(matchLocale(["en-US", "de"])).toBe("en");
    expect(matchLocale(["ja"])).toBe("en");
    expect(matchLocale([])).toBe("en");
    expect(formatLocaleFor("de", ["en-US", "de-CH", "de"])).toBe("de-CH");
    expect(formatLocaleFor("de", ["en-US"])).toBe("de");
    expect(formatLocaleFor("en", ["en-US", "en"])).toBe("en-US");
    // English as the editor writes it is British: without a region to go by, so are its dates.
    expect(formatLocaleFor("en", ["de"])).toBe("en-GB");
    expect(LOCALES.map((l) => l.name)).toEqual(["English", "Deutsch"]);
  });

  it("fills in values and plurals in the language on screen", async () => {
    const key = "exportDialog.theRunOfCountLabelLaid" as const;
    expect(tr(key, { count: 1 })).toBe("The run of 1 label laid out on paper, as it prints.");
    expect(tr(key, { count: 12 })).toBe("The run of 12 labels laid out on paper, as it prints.");
    await setLocale("de");
    expect(tr(key, { count: 1 })).toMatch(/1 Etikett\b/);
    expect(tr(key, { count: 12 })).toMatch(/12 Etiketten/);
    expect(tr("appearanceDialog.valueMm", { value: 62.5 })).toBe("62,5 mm");
  });

  it("marks every message under the pseudo-locale", () => {
    setPseudoLocale(true);
    expect(tr("common.cancel")).toBe("⟦Cancel⟧");
    expect(tr("appearanceDialog.valueMm", { value: 2 })).toBe("⟦2 mm⟧");
    setPseudoLocale(false);
    expect(tr("common.cancel")).toBe("Cancel");
  });
});

describe("a message with markup", () => {
  it("hands each marked part to its tag, wherever the translation has put it", () => {
    render(<p data-testid="p">{trRich("exportDialog.labelWidthHeightPx", { label: "A1", width: 300, height: 200 }, { span: (c) => <span className="name">{c}</span> })}</p>);
    const p = screen.getByTestId("p");
    expect(p).toHaveTextContent("A1 · 300 × 200 px");
    expect(p.querySelector("span.name")).toHaveTextContent("A1");
  });
});

describe("a table made of messages", () => {
  it("reads in the language on screen, and is the same table until the language changes", async () => {
    let made = 0;
    const options = perLocale(() => {
      made += 1;
      return [{ value: "done", label: tr("common.done") }, { value: "cancel", label: tr("common.cancel") }];
    });
    expect(Array.isArray(options)).toBe(true);
    expect(options).toHaveLength(2);
    expect(options.map((o) => o.label)).toEqual(["Done", "Cancel"]);
    expect([...options][1].label).toBe("Cancel");
    expect(options[0]).toBe(options[0]);
    expect(JSON.stringify(options)).toBe('[{"value":"done","label":"Done"},{"value":"cancel","label":"Cancel"}]');
    const before = made;
    await setLocale("de");
    expect(options.map((o) => o.label)).toEqual(["Fertig", "Abbrechen"]);
    expect(options.find((o) => o.value === "cancel")?.label).toBe("Abbrechen");
    expect(made).toBe(before + 1);

    const names = perLocale(() => ({ done: tr("common.done"), cancel: tr("common.cancel") }));
    expect(Object.keys(names)).toEqual(["done", "cancel"]);
    expect({ ...names }).toEqual({ done: "Fertig", cancel: "Abbrechen" });
    expect("done" in names).toBe(true);

    const byId = perLocale(() => new Map([["cancel", tr("common.cancel")]]));
    expect(byId.get("cancel")).toBe("Abbrechen");
    expect(byId.size).toBe(1);
    await setLocale("en");
    expect(byId.get("cancel")).toBe("Cancel");
    expect(names.cancel).toBe("Cancel");
  });
});

describe("a component", () => {
  it("is drawn again when the language changes", async () => {
    const Hello = () => {
      useLocale();
      return <button>{tr("common.cancel")}</button>;
    };
    render(<Hello />);
    expect(screen.getByRole("button")).toHaveTextContent("Cancel");
    await act(() => setLocale("de"));
    expect(screen.getByRole("button")).toHaveTextContent("Abbrechen");
  });
});
