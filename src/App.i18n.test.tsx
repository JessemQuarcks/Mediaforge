import { afterEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import App from "./App";
import { LOCALE_KEY, initLocale, setLocale } from "./i18n";
import en from "./i18n/locales/en.json";
import de from "./i18n/locales/de.json";
import { STORAGE_KEY } from "./lib/storage";
import type { AppState, LabelDesign, LabelElement } from "./types";

/** The editor in another language: switched live from the settings, numbers and dates with it, and kept. */

vi.setConfig({ testTimeout: 60_000 });

const english = en as Record<string, string>;
const german = de as Record<string, string>;
const saved = () => JSON.parse(localStorage.getItem(STORAGE_KEY) ?? "null") as AppState | null;

const box: LabelElement = { id: "box", type: "shape", name: "Box A", x: 10, y: 10, width: 30.5, height: 20, rotation: 0, visible: true, fill: "#336699", border: { style: "none", width: 0, color: "#000000", radius: 0 } } as LabelElement;

const start = () => {
  const design: LabelDesign = { id: "d1", name: "Seeded", width: 100, height: 50, unit: "mm", background: "#ffffff", border: { style: "none", width: 0, color: "#000000", radius: 0 }, fonts: [], elements: [box] };
  localStorage.setItem(STORAGE_KEY, JSON.stringify({ version: 1, designs: [design], activeId: "d1", print: { startNumber: 1, count: 3, gap: 4.5 } }));
  return render(<App />);
};

const menuItem = (name: string) => screen.queryByRole("menuitem", { name }) ?? screen.getByRole("menuitemcheckbox", { name: new RegExp(`^${name}( |$)`) });
const menu = async (...path: string[]) => {
  for (const label of path) await userEvent.click(menuItem(label));
};
const chooseLanguage = async (dialog: HTMLElement, value: string) => {
  await userEvent.selectOptions(within(dialog).getByRole("combobox"), value);
};

afterEach(() => vi.restoreAllMocks());

describe("the language setting", () => {
  it("changes the whole editor at once, with nothing reloaded, and is remembered", async () => {
    start();
    // Something the editor holds only in memory: it must still be there afterwards.
    await userEvent.click(within(screen.getByRole("list", { name: "Layers" })).getByRole("button", { name: "Box A" }));
    await userEvent.click(screen.getByRole("button", { name: "Appearance" }));
    const dialog = await screen.findByRole("dialog", { name: "Appearance & workspace" });
    await userEvent.click(within(dialog).getByRole("tab", { name: "Language" }));
    expect(within(dialog).getByRole("combobox", { name: "Language of the editor" })).toHaveValue("auto");

    await chooseLanguage(dialog, "de");
    // The dialog is the same dialog — still open, on the same tab — now in German, and so is everything behind it.
    await waitFor(() => expect(dialog).toHaveAccessibleName("Darstellung und Arbeitsbereich"));
    expect(within(dialog).getByRole("tab", { name: "Sprache" })).toHaveAttribute("aria-selected", "true");
    expect(within(dialog).getByRole("combobox", { name: "Sprache des Editors" })).toHaveValue("de");
    expect(screen.getByRole("menuitem", { name: "Datei" })).toBeInTheDocument();
    expect(screen.queryByRole("menuitem", { name: "File" })).toBeNull();
    expect(screen.getByRole("list", { name: "Ebenen" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "3 drucken" })).toBeInTheDocument();
    // The layer picked before the change is still the one picked.
    expect(screen.getByText(/^Box A: 30,5 × 20 mm$/)).toBeInTheDocument();
    expect(document.documentElement.lang).toBe("de");
    expect(localStorage.getItem(LOCALE_KEY)).toBe("de");

    // And back, just as live.
    await chooseLanguage(dialog, "en");
    await waitFor(() => expect(dialog).toHaveAccessibleName("Appearance & workspace"));
    expect(screen.getByRole("menuitem", { name: "File" })).toBeInTheDocument();
    expect(screen.getByText(/^Box A: 30.5 × 20 mm$/)).toBeInTheDocument();
    expect(localStorage.getItem(LOCALE_KEY)).toBe("en");
  });

  it("shows how the language writes numbers and dates", async () => {
    start();
    await userEvent.click(screen.getByRole("button", { name: "Appearance" }));
    const dialog = await screen.findByRole("dialog", { name: "Appearance & workspace" });
    await userEvent.click(within(dialog).getByRole("tab", { name: "Language" }));
    const formats = () => within(dialog).getByLabelText(/^(Numbers and dates|Zahlen und Datum)$/);
    expect(formats()).toHaveTextContent("1234.5");
    expect(formats()).toHaveTextContent("62.5 mm");
    expect(formats()).toHaveTextContent("1 label · 250 labels · 12,500");
    await chooseLanguage(dialog, "de");
    await waitFor(() => expect(formats()).toHaveTextContent("1234,5"));
    expect(formats()).toHaveTextContent("62,5 mm");
    expect(formats()).toHaveTextContent("1 Etikett · 250 Etiketten · 12.500");
  });

  it("is in the Window menu too, each language under its own name", async () => {
    start();
    await menu("Window", "Language");
    expect(screen.getByRole("menuitemcheckbox", { name: /^Automatic \(English\)/ })).toHaveAttribute("aria-checked", "true");
    await userEvent.click(screen.getByRole("menuitemcheckbox", { name: /^Deutsch/ }));
    await waitFor(() => expect(screen.getByRole("menuitem", { name: "Fenster" })).toBeInTheDocument());
    await menu("Fenster", "Sprache");
    expect(screen.getByRole("menuitemcheckbox", { name: /^Deutsch/ })).toHaveAttribute("aria-checked", "true");
    await userEvent.click(screen.getByRole("menuitemcheckbox", { name: /^English/ }));
    await waitFor(() => expect(screen.getByRole("menuitem", { name: "Window" })).toBeInTheDocument());
  });

  it("is the language the editor starts in next time", async () => {
    localStorage.setItem(LOCALE_KEY, "de");
    await initLocale();
    start();
    expect(screen.getByRole("menuitem", { name: "Datei" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Darstellung" })).toBeInTheDocument();
  });
});

describe("in German", () => {
  const inGerman = async () => {
    const view = start();
    await act(() => setLocale("de", { remember: false }));
    return view;
  };

  it("number fields show a decimal comma and take a comma or a point", async () => {
    await inGerman();
    const gap = screen.getByRole("spinbutton", { name: /^Abstand zwischen Etiketten/ });
    expect(gap).toHaveValue("4,5");
    expect(gap).toHaveAttribute("inputmode", "decimal");

    fireEvent.change(gap, { target: { value: "2,25" } });
    await waitFor(() => expect(saved()?.print.gap).toBe(2.25));
    fireEvent.change(gap, { target: { value: "3.5" } });
    await waitFor(() => expect(saved()?.print.gap).toBe(3.5));
    // What is no number is refused, in German, and the value is left alone.
    fireEvent.focus(gap);
    fireEvent.change(gap, { target: { value: "abc" } });
    expect(await screen.findByRole("alert")).toHaveTextContent(german["controls.enterANumber"]);
    expect(saved()?.print.gap).toBe(3.5);
    fireEvent.blur(gap);
    expect(gap).toHaveValue("3,5");
    // The arrow keys still step it, as they do the browser's own number field.
    fireEvent.keyDown(gap, { key: "ArrowUp" });
    await waitFor(() => expect(saved()?.print.gap).toBe(4));
    expect(gap).toHaveValue("4");
    fireEvent.keyDown(gap, { key: "ArrowDown" });
    await waitFor(() => expect(gap).toHaveValue("3,5"));
  });

  it("in English the same field is the browser's own number field, as it always was", async () => {
    start();
    const gap = screen.getByRole("spinbutton", { name: /^Gap between labels/ });
    expect(gap).toHaveAttribute("type", "number");
    expect(gap).toHaveValue(4.5);
    // Switching language rewrites what the field shows, not what it holds.
    await act(() => setLocale("de", { remember: false }));
    expect(screen.getByRole("spinbutton", { name: /^Abstand zwischen Etiketten/ })).toHaveValue("4,5");
    await act(() => setLocale("en", { remember: false }));
    expect(screen.getByRole("spinbutton", { name: /^Gap between labels/ })).toHaveValue(4.5);
    expect(saved()?.print.gap).toBe(4.5);
  });

  it("nothing on screen is still the English it has a translation for", async () => {
    await inGerman();
    await userEvent.click(within(screen.getByRole("list", { name: "Ebenen" })).getByRole("button", { name: "Box A" }));
    // Every English message whose German differs: seeing one verbatim means it was made before the switch and kept.
    const untranslated = new Set(Object.keys(english).filter((key) => german[key] !== english[key] && /\p{L}{3,}/u.test(english[key]) && !/[{}]/.test(english[key])).map((key) => english[key]));
    const stale = new Set<string>();
    const check = (text: string | null) => {
      const t = (text ?? "").replace(/\s+/g, " ").trim();
      if (untranslated.has(t)) stale.add(t);
    };
    const sweep = () => {
      const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT);
      for (let node = walker.nextNode(); node; node = walker.nextNode()) {
        if (node.nodeType === Node.TEXT_NODE) {
          if (!node.parentElement?.closest("[data-label-surface], .print-sheet, [role=status]")) check(node.nodeValue);
        } else for (const name of ["title", "aria-label", "placeholder", "alt"]) check((node as Element).getAttribute(name));
      }
    };
    sweep();
    for (const name of ["Datei", "Bearbeiten", "Bild", "Ebene", "Auswahl", "Filter", "Ansicht", "Fenster", "Hilfe"]) {
      await userEvent.click(screen.getByRole("menuitem", { name }));
      sweep();
      await userEvent.keyboard("{Escape}{Escape}");
    }
    // (The layer is the user's: "Box A" is its name, in any language.)
    expect([...stale]).toEqual([]);
  });
});
