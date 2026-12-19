import "fake-indexeddb/auto";
import { IDBFactory } from "fake-indexeddb";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import App from "./App";
import { serializeCollection } from "./lib/assets/exchange";
import { addAsset, addCollection, getLibrary, loadLibrary, resetLibraryForTests, updateAssetContent } from "./lib/assets/library";
import { contentFromLayers } from "./lib/assets/model";
import { STORAGE_KEY } from "./lib/storage";
import type { AppState, LabelDesign, LabelElement, ShapeElement } from "./types";

/** The asset library: Window ▸ Assets, placing linked, following the library, collections as files. */

vi.setConfig({ testTimeout: 30_000 });

const saved = () => JSON.parse(localStorage.getItem(STORAGE_KEY) ?? "null") as AppState;
const NONE = { style: "none" as const, width: 0, color: "#000000", radius: 0 };
const box = (id: string, name: string, extra: Partial<ShapeElement> = {}): ShapeElement => ({ id, type: "shape", name, x: 10, y: 10, width: 30, height: 20, rotation: 0, visible: true, fill: "#336699", border: NONE, ...extra });
const design = (id: string, name: string, elements: LabelElement[]): LabelDesign => ({ id, name, width: 100, height: 50, unit: "mm", background: "#ffffff", border: NONE, fonts: [], elements });

/** A two-layer logo, as content for the library. */
const logo = (fill = "#1d6f42") => contentFromLayers(design("src", "src", [box("plate", "Plate", { fill }), box("mark", "Mark", { x: 15, y: 15, width: 10, height: 10, fill: "#ffffff" })]), ["plate", "mark"])!;

const start = async (designs: LabelDesign[] = [design("d1", "Jar", [box("a", "Box"), box("b", "Tag", { x: 60, fill: "#ff0000" })])]) => {
  localStorage.setItem(STORAGE_KEY, JSON.stringify({ version: 1, designs, activeId: designs[0].id, print: { startNumber: 1, count: 1, gap: 4 } }));
  render(<App />);
  await userEvent.click(screen.getByRole("menuitem", { name: "Window" }));
  await userEvent.click(screen.getByRole("menuitemcheckbox", { name: /^Assets/ }));
  return within(screen.getByRole("listbox", { name: "Assets" }).parentElement!);
};

const tile = (name: RegExp) => screen.getByRole("option", { name });

beforeEach(async () => {
  globalThis.indexedDB = new IDBFactory();
  resetLibraryForTests();
  await loadLibrary();
});
afterEach(() => localStorage.clear());

describe("Window ▸ Assets", () => {
  it("adds the selected layer to the library, and a swatch of its colour", async () => {
    const panel = await start();
    expect(panel.getByText(/The library is empty/)).toBeInTheDocument();
    expect(panel.getByRole("button", { name: "Add selection" })).toBeDisabled();
    await userEvent.click(screen.getByRole("button", { name: "Select Box" }));
    await userEvent.click(panel.getByRole("button", { name: "Add selection" }));
    expect(tile(/^Box, Shape$/)).toBeInTheDocument();
    await userEvent.click(panel.getByRole("button", { name: "Add colour" }));
    expect(tile(/^#336699, Swatch$/)).toHaveAttribute("aria-selected", "true");
    expect(getLibrary().collections.map((c) => c.name)).toEqual(["My library"]);
    expect(getLibrary().assets.map((a) => [a.kind, a.name])).toEqual([["shape", "Box"], ["swatch", "#336699"]]);

    // The swatch colours the other layer.
    await userEvent.click(screen.getByRole("button", { name: "Select Tag" }));
    await userEvent.click(panel.getByRole("button", { name: "Apply to selected layers" }));
    await waitFor(() => expect((saved().designs[0].elements[1] as ShapeElement).fill).toBe("#336699"));

    // Renamed where it is picked; filtered by kind.
    await userEvent.click(tile(/^Box, Shape$/));
    const name = panel.getByLabelText("Asset name");
    await userEvent.clear(name);
    await userEvent.type(name, "Blue tab{Enter}");
    expect(tile(/^Blue tab, Shape$/)).toBeInTheDocument();
    await userEvent.selectOptions(panel.getByLabelText("Show"), "swatch");
    expect(screen.queryByRole("option", { name: /Blue tab/ })).toBeNull();
  });

  it("places a logo as a smart object linked to the asset, and a shape as a layer to edit", async () => {
    const mark = addAsset({ name: "Mark", kind: "logo", content: logo() })!;
    addAsset({ name: "Tab", content: contentFromLayers(design("s", "s", [box("t", "t")]), ["t"])! });
    const panel = await start();
    await userEvent.dblClick(tile(/^Mark, Logo$/));
    await waitFor(() => expect(saved().designs[0].elements).toHaveLength(3));
    const d = saved().designs[0];
    // Centred on the 100 × 50 label, at its own 30 × 20.
    expect(d.elements[2]).toMatchObject({ type: "smart", name: "Mark", x: 35, y: 15, width: 30, height: 20 });
    expect(d.smartObjects![0]).toMatchObject({ name: "Mark", asset: { id: mark.id, revision: mark.revision } });
    expect(d.smartObjects![0].elements.map((e) => e.name)).toEqual(["Plate", "Mark"]);
    // The tile counts where it is placed.
    expect(within(tile(/^Mark, Logo$/)).getByText("1")).toBeInTheDocument();

    await userEvent.click(tile(/^Tab, Shape$/));
    await userEvent.click(panel.getByRole("button", { name: "Place" }));
    await waitFor(() => expect(saved().designs[0].elements).toHaveLength(4));
    expect(saved().designs[0].elements[3]).toMatchObject({ type: "shape", name: "Tab" });
    expect(saved().designs[0].smartObjects).toHaveLength(1);

    // Properties ▸ Smart Object says how the placement stands to the library, and can cut the tie.
    await userEvent.click(screen.getByRole("button", { name: "Select Mark" }));
    await userEvent.click(screen.getByRole("tab", { name: "Smart Object" }));
    const link = within(screen.getByTestId("asset-link"));
    expect(screen.getByTestId("asset-link")).toHaveAttribute("data-status", "current");
    expect(link.getByText("Library asset: Mark")).toBeInTheDocument();
    await userEvent.click(link.getByRole("button", { name: "Unlink" }));
    await waitFor(() => expect(saved().designs[0].smartObjects![0].asset).toBeUndefined());
    expect(screen.queryByTestId("asset-link")).toBeNull();
  });

  it("brings every design up to an asset that changed, as one step that undo puts back", async () => {
    const mark = addAsset({ name: "Mark", kind: "logo", content: logo() })!;
    const linked = (id: string, name: string): LabelDesign => ({
      ...design(id, name, [{ id: `${id}-s`, type: "smart", name: "Mark", x: 10, y: 10, width: 60, height: 40, rotation: 0, visible: true, sourceId: `${id}-src` }]),
      smartObjects: [{ id: `${id}-src`, name: "Mark", width: 30, height: 20, elements: logo().elements, asset: { id: mark.id, revision: mark.revision } }],
    });
    await start([linked("d1", "Jar"), linked("d2", "Lid")]);
    const fills = () => saved().designs.map((d) => (d.smartObjects![0].elements[0] as ShapeElement).fill);
    expect(fills()).toEqual(["#1d6f42", "#1d6f42"]);

    // The asset is redrawn (here, or in another window, or by an imported collection).
    const next = updateAssetContent(mark.id, logo("#aa0000"))!;
    await waitFor(() => expect(fills()).toEqual(["#aa0000", "#aa0000"]));
    expect(saved().designs.map((d) => d.smartObjects![0].asset)).toEqual([{ id: mark.id, revision: next.revision }, { id: mark.id, revision: next.revision }]);
    // Shown twice its size, as before.
    expect(saved().designs[1].elements[0]).toMatchObject({ x: 10, y: 10, width: 60, height: 40 });
    expect(await screen.findByText("Library: Mark updated in 2 designs. Undo puts them back.")).toBeInTheDocument();

    await userEvent.click(screen.getByRole("menuitem", { name: "Edit" }));
    await userEvent.click(screen.getByRole("menuitem", { name: /^Undo Update library assets/ }));
    await waitFor(() => expect(fills()).toEqual(["#1d6f42", "#1d6f42"]));
    // Undone, it stays undone — and the layer says the library has moved on, with the way to follow it.
    await userEvent.click(screen.getByRole("button", { name: "Select Mark" }));
    await userEvent.click(screen.getByRole("tab", { name: "Smart Object" }));
    expect(screen.getByTestId("asset-link")).toHaveAttribute("data-status", "outdated");
    await userEvent.click(within(screen.getByTestId("asset-link")).getByRole("button", { name: "Update from library" }));
    await waitFor(() => expect(fills()).toEqual(["#aa0000", "#1d6f42"]));
  });

  it("replaces what an asset holds with the selected layers, after asking nothing; deleting asks first", async () => {
    const mark = addAsset({ name: "Mark", kind: "logo", content: logo() })!;
    const panel = await start();
    await userEvent.click(tile(/^Mark, Logo$/));
    expect(panel.getByRole("button", { name: "Replace with selected layers" })).toBeDisabled();
    await userEvent.click(screen.getByRole("button", { name: "Select Tag" }));
    await userEvent.click(panel.getByRole("button", { name: "Replace with selected layers" }));
    const after = getLibrary().assets[0];
    expect(after.revision).toBeGreaterThan(mark.revision);
    expect(after.content!.elements.map((e) => e.name)).toEqual(["Tag"]);

    await userEvent.click(panel.getByRole("button", { name: "Delete asset" }));
    const ask = within(panel.getByRole("alertdialog", { name: "Delete asset" }));
    expect(getLibrary().assets).toHaveLength(1);
    await userEvent.click(ask.getByRole("button", { name: "Cancel" }));
    await userEvent.click(panel.getByRole("button", { name: "Delete asset" }));
    await userEvent.click(within(panel.getByRole("alertdialog", { name: "Delete asset" })).getByRole("button", { name: "Delete" }));
    expect(getLibrary().assets).toHaveLength(0);
  });
});

describe("a collection as a file", () => {
  const file = (text: string, name = "Brand.assets.json") => {
    const f = new File([text], name, { type: "application/json" });
    if (typeof f.text !== "function") Object.defineProperty(f, "text", { value: () => Promise.resolve(text) });
    return f;
  };

  it("exports the collection on show, imports one, and asks before touching a collection it already has", async () => {
    const brand = addCollection("Krauter brand");
    addAsset({ collectionId: brand.id, name: "Mark", kind: "logo", content: logo() });
    addAsset({ collectionId: brand.id, name: "Leaf", color: "#00aa55" });
    const text = serializeCollection(brand, getLibrary().assets);
    const made: Blob[] = [];
    const createObjectURL = vi.fn((blob: Blob) => (made.push(blob), "blob:test"));
    Object.assign(URL, { createObjectURL, revokeObjectURL: vi.fn() });
    const click = vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => undefined);

    const panel = await start();
    await userEvent.click(panel.getByRole("button", { name: /Manage/ }));
    await userEvent.click(screen.getByRole("menuitem", { name: "Export collection…" }));
    expect(click).toHaveBeenCalledTimes(1);
    // The file is the collection, whole.
    expect(made[0].size).toBe(new Blob([text]).size);
    click.mockRestore();

    // The same file again: nothing is new, so it asks — and a copy stands beside the original.
    await userEvent.upload(panel.getByLabelText("Import an asset collection"), file(text));
    const ask = within(await panel.findByRole("alertdialog", { name: "Import collection" }));
    expect(ask.getByText(/The library already has Krauter brand\. Updating it: 0 new, 0 replaced by the file's newer version, 2 unchanged\. Designs/)).toBeInTheDocument();
    await userEvent.click(ask.getByRole("button", { name: "Import as a copy" }));
    expect(getLibrary().collections.map((c) => c.name)).toEqual(["Krauter brand", "Krauter brand 2"]);
    expect(getLibrary().assets).toHaveLength(4);
    expect(await screen.findByText("Imported Krauter brand 2: 2 assets.")).toBeInTheDocument();
    // The copy is the collection on show.
    expect((panel.getByLabelText("Collection") as HTMLSelectElement).selectedOptions[0].textContent).toBe("Krauter brand 2 (2)");

    // A file that is something else is refused in words.
    await userEvent.upload(panel.getByLabelText("Import an asset collection"), file(`{"format":"other"}`));
    expect(await screen.findByText(/This is not an asset collection file/)).toBeInTheDocument();
  });

  it("brings a collection into an empty library without asking, and the designs that placed its assets find them", async () => {
    const brand = addCollection("Krauter brand");
    const mark = addAsset({ collectionId: brand.id, name: "Mark", kind: "logo", content: logo("#aa0000") })!;
    const text = serializeCollection(brand, getLibrary().assets);
    // Another computer: an empty library, and a design that placed an older revision of the mark.
    globalThis.indexedDB = new IDBFactory();
    resetLibraryForTests();
    await loadLibrary();
    const old: LabelDesign = {
      ...design("d1", "Jar", [{ id: "s", type: "smart", name: "Mark", x: 10, y: 10, width: 30, height: 20, rotation: 0, visible: true, sourceId: "src" }]),
      smartObjects: [{ id: "src", name: "Mark", width: 30, height: 20, elements: logo().elements, asset: { id: mark.id, revision: mark.revision - 1000 } }],
    };
    const panel = await start([old]);
    await userEvent.upload(panel.getByLabelText("Import an asset collection"), file(text));
    await waitFor(() => expect(getLibrary().assets).toHaveLength(1));
    expect(screen.queryByRole("alertdialog")).toBeNull();
    expect(tile(/^Mark, Logo$/)).toBeInTheDocument();
    await waitFor(() => expect((saved().designs[0].smartObjects![0].elements[0] as ShapeElement).fill).toBe("#aa0000"));
    expect(saved().designs[0].smartObjects![0].asset).toEqual({ id: mark.id, revision: mark.revision });
  });
});

describe("dragging an asset onto the canvas", () => {
  /** A drag as the browser carries it: what the tile put in, read back on drop. */
  const dragTo = async (from: HTMLElement, onto: Element, at = { clientX: 0, clientY: 0 }) => {
    const data = new Map<string, string>();
    const dataTransfer = { effectAllowed: "", dropEffect: "", files: [], get types() { return [...data.keys()]; }, setData: (type: string, value: string) => void data.set(type, value), getData: (type: string) => data.get(type) ?? "" };
    const { fireEvent } = await import("@testing-library/react");
    fireEvent.dragStart(from, { dataTransfer });
    fireEvent.dragOver(onto, { dataTransfer, ...at });
    fireEvent.drop(onto, { dataTransfer, ...at });
  };

  it("places the asset where it is dropped, and a swatch colours the layer it lands on", async () => {
    const mark = addAsset({ name: "Mark", kind: "logo", content: logo() })!;
    addAsset({ name: "Leaf", color: "#00aa55" });
    await start();
    const viewport = document.querySelector("[data-label-surface]")!.parentElement!;
    await dragTo(tile(/^Mark, Logo$/), viewport);
    await waitFor(() => expect(saved().designs[0].elements).toHaveLength(3));
    expect(saved().designs[0].elements[2]).toMatchObject({ type: "smart", name: "Mark" });
    expect(saved().designs[0].smartObjects![0].asset).toEqual({ id: mark.id, revision: mark.revision });

    await dragTo(tile(/^Leaf, Swatch$/), screen.getByRole("button", { name: "Select Tag" }));
    await waitFor(() => expect((saved().designs[0].elements[1] as ShapeElement).fill).toBe("#00aa55"));
    // Dropped on nothing, a swatch says what it is for instead of doing something else.
    await dragTo(tile(/^Leaf, Swatch$/), viewport);
    expect(await screen.findByText(/A swatch colours shapes, type and solid fill layers/)).toBeInTheDocument();
  });
});
