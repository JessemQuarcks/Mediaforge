import { appendFileSync } from "node:fs";
import { afterEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import App from "./App";
import { LOCALES, setPseudoLocale } from "./i18n";
import { unmarkedText } from "./i18n/sweep";
import { STORAGE_KEY } from "./lib/storage";
import type { LabelDesign, LabelElement } from "./types";

/**
 * Nothing the editor shows is written into its code: under the pseudo-locale
 * (every message marked ⟦so⟧) the whole interface is marked — the editor,
 * every menu, and each dialog these tests open.
 */

vi.setConfig({ testTimeout: 900_000 });

// (And a language is listed under its own name, whatever language the editor is in.)
// (So is an ink: the spot ink Image ▸ Mode ▸ Duotone… makes for its first preset is named when the dialog opens, and then the name is the ink's.)
const USER_TEXT = ["Seeded", "Box A", "Title", "Hello", "Arial", "Warm Red", ...LOCALES.map((l) => l.name)];
/** What is the user's own (their design's and layers' names, their text, a font), not the editor's. */
const users = (text: string) => {
  // Layers the tour adds are named when they are made (in English, before the switch), and then the name is the design's.
  const saved = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? "null") as { designs?: LabelDesign[] } | null;
  const names = [...USER_TEXT, "sRGB IEC61966-2.1", ...(saved?.designs ?? []).flatMap((d) => [d.name, ...d.elements.map((e) => e.name), ...(d.smartObjects ?? []).map((s) => s.name)])].filter(Boolean);
  const bare = text.replace(/⟦|⟧/g, "");
  return names.some((u) => bare === u || bare.includes(u));
};

const box: LabelElement = { id: "box", type: "shape", name: "Box A", x: 10, y: 10, width: 30, height: 20, rotation: 0, visible: true, fill: "#336699", border: { style: "none", width: 0, color: "#000000", radius: 0 } } as LabelElement;
const text: LabelElement = { id: "t", type: "text", name: "Title", x: 5, y: 35, width: 60, height: 10, rotation: 0, visible: true, text: "Hello", color: "#222222", fontSize: 14, fontFamily: "Arial", align: "left" } as unknown as LabelElement;

const start = async () => {
  const design: LabelDesign = { id: "d1", name: "Seeded", width: 100, height: 50, unit: "mm", background: "#ffffff", border: { style: "none", width: 0, color: "#000000", radius: 0 }, fonts: [], elements: [box, text] };
  localStorage.setItem(STORAGE_KEY, JSON.stringify({ version: 1, designs: [design], activeId: "d1", print: { startNumber: 1, count: 3, gap: 4 } }));
  render(<App />);
  // Drawn in English first, then switched: what was made of messages and kept shows up as unmarked too.
  await act(async () => setPseudoLocale(true));
};

const report = (where: string, also: (text: string) => boolean = () => false) => {
  const found = unmarkedText(document.body, (text) => users(text) || also(text));
  return found.map((f) => `${where}: “${f.text}” (${f.where})`);
};

afterEach(() => setPseudoLocale(false));

/** The list is long when something is wrong: it goes to a file if SWEEP_OUT names one, and fails the test either way. */
const settle = (problems: string[]) => {
  const unique = [...new Set(problems)];
  if (process.env.SWEEP_OUT) appendFileSync(process.env.SWEEP_OUT, unique.map((p) => `${p}\n`).join(""));
  expect(unique.slice(0, 40)).toEqual([]);
};

const MENUS = ["File", "Edit", "Image", "Layer", "Select", "Filter", "View", "Window", "Help"];
const PANELS = ["Layers", "Properties", "Brush settings", "Fonts", "Print run", "Generative AI", "Paths", "History", "Character", "Navigator", "Actions", "Channels", "Timeline", "Spelling", "Styles", "Glyphs"];

const labelOf = (el: Element) => (el.querySelector(".flex-1")?.textContent ?? el.textContent ?? "").trim();
const itemsOf = (menu: Element) => ([...menu.querySelectorAll('[role^="menuitem"]')] as HTMLElement[]).filter((el) => el.closest('[role="menu"]') === menu);
const openMenus = () => [...document.querySelectorAll('[role="menu"]')];
const closeMenus = async () => {
  for (let i = 0; i < 8 && openMenus().length; i += 1) await userEvent.keyboard("{Escape}");
};
/** Open a menu of the menu bar. */
const openTop = async (name: string) => {
  await userEvent.click(screen.getByRole("menuitem", { name }));
  // (A click on the bar while another menu was still closing only closes that one.)
  if (!openMenus().length) await userEvent.click(screen.getByRole("menuitem", { name }));
  return openMenus()[0];
};

/** Every command in the menus that opens something (its name ends in …), as the path of names to it. */
const dialogCommands = async (): Promise<string[][]> => {
  const paths: string[][] = [];
  const walk = async (menu: Element, path: string[]) => {
    for (const item of itemsOf(menu)) {
      const label = labelOf(item);
      if (item.getAttribute("aria-haspopup") === "menu") {
        const before = openMenus();
        await userEvent.hover(item);
        const nested = openMenus().find((m) => !before.includes(m));
        if (nested) await walk(nested, [...path, label]);
      } else if (label.endsWith("…") && item.getAttribute("aria-disabled") !== "true") paths.push([...path, label]);
    }
  };
  for (const name of MENUS) {
    const menu = await openTop(name);
    if (!menu) throw new Error(`The ${name} menu did not open`);
    await walk(menu, [name]);
    await closeMenus();
  }
  return paths;
};

/** Choose a command by the names on the way to it. False if it isn't there (or is switched off). */
const choose = async (path: string[]): Promise<boolean> => {
  await openTop(path[0]);
  for (let depth = 1; depth < path.length; depth += 1) {
    const menu = openMenus()[openMenus().length - 1];
    const item = menu && itemsOf(menu).find((el) => labelOf(el) === path[depth]);
    if (!item || item.getAttribute("aria-disabled") === "true") {
      await closeMenus();
      return false;
    }
    const before = openMenus();
    await userEvent.click(item);
    // A submenu opens at a click, or at a hover.
    if (depth < path.length - 1 && openMenus().length <= before.length) await userEvent.hover(item);
  }
  return true;
};

const dialogs = () => [...document.querySelectorAll('[role="dialog"]')] as HTMLElement[];
const dismiss = async () => {
  for (let tries = 0; tries < 4 && dialogs().length; tries += 1) {
    await userEvent.keyboard("{Escape}");
    const button = dialogs().length ? ([...dialogs()[dialogs().length - 1].querySelectorAll("button")] as HTMLElement[]).find((b) => /^(Cancel|Close|Done|Close dialog)$/.test(b.textContent?.trim() || b.getAttribute("aria-label") || "")) : null;
    if (button) await userEvent.click(button);
  }
};

/** These hand a file to the browser, ask it for one, or print: nothing of the editor's opens. */
const NOT_DIALOGS = /^(Open project…|Save project…|Place Embedded…|Import…|Export this design…|Export all designs…|Print…|Print with annotations…|Image \(Place Embedded…\)|Load…|Save…)$/;

describe("under the pseudo-locale", () => {
  it("the editor and every menu are marked throughout", async () => {
    await start();
    const problems = report("editor");
    for (const name of MENUS) {
      await userEvent.click(screen.getByRole("menuitem", { name: `⟦${name}⟧` }));
      problems.push(...report(`${name} menu`));
      // Each submenu of it, too.
      const subs = screen.getAllByRole("menuitem").filter((el) => el.getAttribute("aria-haspopup") === "menu" && !MENUS.some((m) => el.textContent === `⟦${m}⟧`));
      for (const sub of subs) {
        await userEvent.hover(sub);
        problems.push(...report(`${name} ▸ ${sub.textContent}`));
      }
      await userEvent.keyboard("{Escape}{Escape}{Escape}");
    }
    settle(problems);
  });

  it("every dialog the menus open is marked throughout, switched while it is open", async () => {
    vi.spyOn(window, "print").mockImplementation(() => undefined);
    vi.spyOn(window, "confirm").mockReturnValue(false);
    await start();
    await act(async () => setPseudoLocale(false));
    // With a smart object selected, the commands that work on a layer — the filters among them — are on.
    await userEvent.click(within(screen.getByRole("list", { name: "Layers" })).getByRole("button", { name: "Box A" }));
    await choose(["Layer", "Smart Objects", "Convert to Smart Object"]);
    const commands = (await dialogCommands()).filter((path) => !NOT_DIALOGS.test(path[path.length - 1]));
    const problems: string[] = [];
    const swept: string[] = [];
    const nothing: string[] = [];
    const pick = () => userEvent.click(within(screen.getByRole("list", { name: "Layers" })).getByRole("button", { name: "Box A" }));
    for (const path of commands) {
      const name = path.join(" ▸ ");
      try {
        // (A command before this one may have added a layer and selected that.)
        await pick();
        const chosen = await choose(path);
        // (A dialog whose code loads on demand is there a moment later.)
        if (chosen && !dialogs().length) await waitFor(() => expect(dialogs().length).toBeGreaterThan(0), { timeout: 250 }).catch(() => undefined);
        if (!chosen) {
          nothing.push(`${name} (switched off)`);
          continue;
        }
        // Whatever it opened — a dialog, or settings in a panel — is read in the pseudo-locale.
        await act(async () => setPseudoLocale(true));
        // (A layer the command adds is named after it, in the language at that moment; from then on the name is the design's.)
        const added = path[path.length - 1].replace("…", "");
        problems.push(...report(name, (text) => text === added || text.startsWith(`${added}: `)));
        (dialogs().length ? swept : nothing).push(name);
      } catch (error) {
        problems.push(`${name}: could not be opened (${String(error).slice(0, 120)})`);
      } finally {
        await act(async () => setPseudoLocale(false));
        await dismiss();
        await closeMenus();
      }
    }
    if (process.env.SWEEP_OUT) appendFileSync(process.env.SWEEP_OUT, `\n== swept ${swept.length} dialogs\n${swept.join("\n")}\n\n== opened nothing (${nothing.length})\n${nothing.join("\n")}\n`);
    expect(swept.length).toBeGreaterThan(40);
    settle(problems);
  });

  it("every panel, every tool's options and every page of the Properties panel are marked throughout", async () => {
    await start();
    await act(async () => setPseudoLocale(false));
    // Every panel on screen: those the Window menu lists as closed are opened.
    await openTop("Window");
    const closed = itemsOf(openMenus()[0])
      .filter((el) => el.getAttribute("role") === "menuitemcheckbox" && el.getAttribute("aria-checked") !== "true")
      .map(labelOf)
      .filter((name) => PANELS.includes(name));
    await closeMenus();
    for (const name of closed) await choose(["Window", name]);

    const problems: string[] = [];
    const sweep = async (where: string) => {
      await act(async () => setPseudoLocale(true));
      problems.push(...report(where));
      await act(async () => setPseudoLocale(false));
    };
    await sweep("all panels");

    // Each kind of layer selected in turn, and each page of its properties.
    for (const layer of ["Box A", "Title"]) {
      await userEvent.click(within(screen.getByRole("list", { name: "Layers" })).getByRole("button", { name: layer }));
      const properties = document.querySelector('[data-panel="properties"]') as HTMLElement;
      const pages = ([...properties.querySelectorAll("button")] as HTMLElement[]).filter((b) => /^(Shape|Fill|Stroke|Layer|Blending|Arrange|Text|Type|Paragraph|Effects|Size|Background|Border)$/.test(b.textContent ?? ""));
      for (const page of pages) {
        const name = page.textContent;
        await userEvent.click(page);
        await sweep(`Properties ▸ ${layer} ▸ ${name}`);
      }
    }

    // Each tool: what it shows in the options bar and on the canvas.
    for (const key of "vhzmlwtnquparbesjgcikoy".split("")) {
      await userEvent.keyboard("{Escape}");
      await userEvent.keyboard(key);
      await sweep(`tool ${key}`);
      await userEvent.keyboard(`{Shift>}${key}{/Shift}`);
      await sweep(`tool Shift+${key}`);
    }
    await userEvent.keyboard("{Escape}v");

    // What a right-click offers: on a layer in the list, and on the canvas.
    // (A menu lists what it was given when it opened: it is opened in the language being checked.)
    await act(async () => setPseudoLocale(true));
    fireEvent.contextMenu(within(screen.getByRole("list", { name: "⟦Layers⟧" })).getByRole("button", { name: "Box A" }));
    problems.push(...report("layer context menu"));
    await closeMenus();
    fireEvent.contextMenu(document.querySelector(".canvas-viewport") as HTMLElement);
    problems.push(...report("canvas context menu"));
    await closeMenus();
    settle(problems);
  });

  it("the Home screen is marked throughout", async () => {
    localStorage.setItem("label-number-generator:home:v1", JSON.stringify({ showOnStartup: true }));
    await start();
    settle(report("Home"));
  });
});
