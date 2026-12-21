import "fake-indexeddb/auto";
import { IDBFactory } from "fake-indexeddb";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import App from "./App";
import { addAsset, addCollection, getLibrary, loadLibrary, resetLibraryForTests } from "./lib/assets/library";
import { defaultHarmony, harmonyColors } from "./lib/color/palette";
import { STORAGE_KEY } from "./lib/storage";
import type { LabelDesign, LabelElement, ShapeElement } from "./types";

/**
 * Edit ▸ Color Palette… through the real editor: opened from the menu, a
 * layer's right-click menu and the Assets panel; started from the selected
 * layer's colour; and its colours put in the asset library — a new
 * collection, or a brand kit that is there already — which the Assets panel
 * then shows. jsdom can't read a picture's pixels; the dialog's own tests
 * pull colours from one, and a browser was used to check it on a photo.
 */

vi.setConfig({ testTimeout: 30_000 });

const NONE = { style: "none" as const, width: 0, color: "#000000", radius: 0 };
const box = (id: string, name: string, extra: Partial<ShapeElement> = {}): ShapeElement => ({ id, type: "shape", name, x: 10, y: 10, width: 30, height: 20, rotation: 0, visible: true, fill: "#336699", border: NONE, ...extra });
const photo = { id: "photo", type: "image", name: "Honey photo", x: 0, y: 0, width: 100, height: 50, rotation: 0, visible: true, src: "", fit: "cover" } as LabelElement;

const start = async (elements: LabelElement[] = [box("badge", "Badge", { fill: "#c0392b" }), box("plain", "Plain")]) => {
  const design: LabelDesign = { id: "d1", name: "Jar", width: 100, height: 50, unit: "mm", background: "#ffffff", border: NONE, fonts: [], elements };
  localStorage.setItem(STORAGE_KEY, JSON.stringify({ version: 1, designs: [design], activeId: "d1", print: { startNumber: 1, count: 1, gap: 4 } }));
  render(<App />);
};

const menu = async (...path: (string | RegExp)[]) => {
  for (const label of path) await userEvent.click(screen.getByRole("menuitem", { name: label }));
};
const dialog = () => within(screen.getByRole("dialog", { name: "Color Palette" }));
const shown = () => dialog().getAllByRole("radio").map((r) => /#[0-9A-F]{6}/.exec(r.getAttribute("aria-label") ?? "")?.[0]?.toLowerCase());

beforeEach(async () => {
  globalThis.indexedDB = new IDBFactory();
  resetLibraryForTests();
  await loadLibrary();
});
afterEach(() => localStorage.clear());

describe("Edit ▸ Color Palette…", () => {
  it("starts from the selected layer's colour and puts the scheme in a new collection, which the Assets panel then shows", async () => {
    await start();
    await userEvent.click(screen.getByRole("button", { name: "Select Badge" }));
    await menu(/^Edit( |$)/, /^Color Palette…/);
    expect(shown()[0]).toBe("#c0392b");
    await userEvent.selectOptions(dialog().getByRole("combobox", { name: "Rule" }), "triadic");
    const colors = harmonyColors(defaultHarmony("#c0392b", "triadic"));
    expect(shown()).toEqual(colors);
    fireEvent.change(dialog().getByRole("textbox", { name: "Name" }), { target: { value: "Brick triad" } });
    await userEvent.click(dialog().getByRole("button", { name: "Add 5 colours to the library" }));

    // Closed, said, and in the library: a collection of its own, the colours in order.
    expect(screen.queryByRole("dialog", { name: "Color Palette" })).toBeNull();
    expect(await screen.findByText("Added 5 colours to “Brick triad”.")).toBeInTheDocument();
    const lib = getLibrary();
    expect(lib.collections.map((c) => c.name)).toEqual(["Brick triad"]);
    expect(lib.assets.map((a) => [a.kind, a.name, a.color])).toEqual(colors.map((c, i) => ["swatch", `Brick triad ${i + 1}`, c]));
    // The Assets panel is open on it.
    const panel = within(screen.getByRole("listbox", { name: "Assets" }).parentElement!);
    expect(panel.getByRole("combobox", { name: "Collection" })).toHaveDisplayValue("Brick triad (5)");
    expect(screen.getAllByRole("option", { name: /^Brick triad \d, Swatch$/ })).toHaveLength(5);
  });

  it("adds to a brand kit that is there already, without its colours twice, and the panel switches to it", async () => {
    addCollection("Something else");
    const brand = addCollection("Krauter brand");
    addAsset({ collectionId: brand.id, color: "#c0392b", name: "Brick" });
    await start();
    await userEvent.click(screen.getByRole("button", { name: "Select Badge" }));
    await menu(/^Edit( |$)/, /^Color Palette…/);
    await userEvent.selectOptions(dialog().getByRole("combobox", { name: "Add to" }), brand.id);
    expect(dialog().getByText(/go into “Krauter brand” as swatches/)).toBeInTheDocument();
    await userEvent.click(dialog().getByRole("button", { name: "Add 5 colours to the library" }));
    // The base colour, brick red, is in the kit already.
    expect(await screen.findByText("Added 4 colours to “Krauter brand”. 1 already there, not added again.")).toBeInTheDocument();
    expect(getLibrary().assets.filter((a) => a.collectionId === brand.id)).toHaveLength(5);
    expect(getLibrary().collections).toHaveLength(2);
    const panel = within(screen.getByRole("listbox", { name: "Assets" }).parentElement!);
    expect(panel.getByRole("combobox", { name: "Collection" })).toHaveDisplayValue("Krauter brand (5)");
  });

  it("with no coloured layer selected, starts from a colour that has a hue", async () => {
    await start();
    await menu(/^Edit( |$)/, /^Color Palette…/);
    // The foreground colour is black: a scheme from it would be all greys.
    expect(shown()[0]).toBe(harmonyColors(defaultHarmony())[0]);
    await userEvent.click(dialog().getByRole("button", { name: "Cancel" }));
    expect(screen.queryByRole("dialog", { name: "Color Palette" })).toBeNull();
    expect(getLibrary().assets).toHaveLength(0);
  });

  it("opens on the picture side from a picture layer's right-click menu", async () => {
    await start([photo]);
    await userEvent.click(screen.getByRole("button", { name: "Select Honey photo" }));
    fireEvent.contextMenu(screen.getByRole("button", { name: "Select Honey photo" }));
    await userEvent.click(screen.getByRole("menuitem", { name: /^Extract Palette…/ }));
    expect(dialog().getByRole("button", { name: "From an image" })).toHaveAttribute("aria-pressed", "true");
    expect(dialog().getByRole("button", { name: "Layer" })).toHaveAttribute("aria-pressed", "true");
    expect(dialog().getByRole("textbox", { name: "Name" })).toHaveValue("From Honey photo");
    // jsdom has no pixels to read.
    expect(await dialog().findByText(/nothing to take colours from here/)).toBeInTheDocument();
  });

  it("opens from the Assets panel too", async () => {
    await start();
    await menu("Window");
    await userEvent.click(screen.getByRole("menuitemcheckbox", { name: /^Assets/ }));
    await userEvent.click(screen.getByRole("button", { name: "Make a palette…" }));
    expect(screen.getByRole("dialog", { name: "Color Palette" })).toBeInTheDocument();
  });
});
