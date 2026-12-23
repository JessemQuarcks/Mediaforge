import { describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import App from "./App";
import { STORAGE_KEY } from "./lib/storage";
import { DEFAULT_TYPOGRAPHY, NO_BORDER } from "./lib/defaults";
import type { AppState, LabelDesign, NumberElement, TextElement } from "./types";

/**
 * Artboards, end to end: a second canvas added to a document at its own
 * size, switched to, renamed, resized, copied and deleted; the document
 * staying one tab; and printing and exporting taking a count per artboard.
 */

vi.setConfig({ testTimeout: 30_000 });

const base = { x: 2, y: 2, width: 40, height: 8, rotation: 0, visible: true, typography: { ...DEFAULT_TYPOGRAPHY } };
const product: TextElement = { ...base, id: "t-product", type: "text", name: "Product", text: "Lemon peel" };
const serial: NumberElement = { ...base, y: 12, id: "n-serial", type: "number", name: "Serial", prefix: "GH", suffix: "", padTo: 3 };
const jar: LabelDesign = { id: "jar", name: "Jar", width: 60, height: 30, unit: "mm", background: "#ffffff", border: { ...NO_BORDER }, elements: [product, serial] };
const bottle: LabelDesign = { id: "bottle", name: "Bottle", width: 90, height: 40, unit: "mm", background: "#ffffff", border: { ...NO_BORDER }, elements: [] };
/** "Jar" as a document of two artboards — Front (the label) and Back (empty, 60 × 40) — beside the stand-alone "Bottle". */
const front: LabelDesign = { ...jar, artboard: { documentId: "doc", name: "Front" } };
const back: LabelDesign = { ...jar, id: "jar-back", height: 40, elements: [{ ...product, id: "t-back", text: "Ingredients" }], artboard: { documentId: "doc", name: "Back" } };

const seed = (designs: LabelDesign[] = [jar, bottle], activeId = designs[0].id) => {
  const state: AppState = { version: 1, designs, activeId, print: { startNumber: 1, count: 2, gap: 4 } };
  localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
};
const saved = () => JSON.parse(localStorage.getItem(STORAGE_KEY) ?? "null") as AppState;
const boards = () => saved().designs.map((d) => [d.id === saved().activeId ? "▶" : " ", d.name, d.artboard?.name ?? "—", `${d.width}×${d.height}`].join(" "));
const menu = async (...path: string[]) => {
  for (const label of path) {
    const named = new RegExp(`^${label}( |$)`);
    await userEvent.click(screen.queryByRole("menuitem", { name: named }) ?? screen.getByRole("menuitemcheckbox", { name: named }));
  }
};
const bar = () => screen.getByRole("toolbar", { name: "Artboards" });
const chip = (name: string) => within(bar()).getByRole("button", { name: new RegExp(`^Artboard ${name}, `) });
const tabs = () => within(screen.getByRole("tablist", { name: "Open designs" })).getAllByRole("tab").map((t) => t.textContent);
const printed = () => Array.from(document.querySelector(".print-sheet")!.children) as HTMLElement[];
const texts = (label: HTMLElement) => Array.from(label.querySelectorAll("span")).map((s) => s.textContent);
/** Type into a number field and leave it, which is when it commits. */
const setNumber = (field: HTMLElement, value: string) => {
  fireEvent.change(field, { target: { value } });
  fireEvent.blur(field);
};

describe("artboards", () => {
  it("shows no artboard bar for a design that stands alone, and offers one from the Image menu", async () => {
    seed();
    render(<App />);
    expect(screen.queryByRole("toolbar", { name: "Artboards" })).not.toBeInTheDocument();
    await menu("Image", "Artboards");
    expect(screen.getByRole("menuitem", { name: "New artboard…" })).not.toHaveAttribute("aria-disabled", "true");
    expect(screen.getByRole("menuitem", { name: "Delete artboard" })).toHaveAttribute("aria-disabled", "true");
    expect(screen.getByRole("menuitem", { name: "Next artboard" })).toHaveAttribute("aria-disabled", "true");
  });

  it("adds a blank artboard at its own size, and the document stays one tab", async () => {
    seed();
    render(<App />);
    await menu("Image", "Artboards", "New artboard…");
    const dialog = await screen.findByRole("dialog", { name: "New artboard" });
    const name = within(dialog).getByLabelText("Artboard name");
    expect(name).toHaveValue("Artboard 2");
    await userEvent.clear(name);
    await userEvent.type(name, "Back");
    setNumber(within(dialog).getByLabelText(/^Width/), "80");
    setNumber(within(dialog).getByLabelText(/^Height/), "45");
    await userEvent.click(within(dialog).getByRole("button", { name: "Create artboard" }));

    await waitFor(() => expect(boards()).toEqual(["  Jar Artboard 1 60×30", "▶ Jar Back 80×45", "  Bottle — 90×40"]));
    expect(saved().designs[1].elements).toEqual([]);
    expect(chip("Back")).toHaveAttribute("aria-pressed", "true");
    expect(chip("Artboard 1")).toHaveAttribute("aria-pressed", "false");
    expect(chip("Back")).toHaveTextContent("80 × 45 mm");
    expect(tabs()).toEqual(["Jar", "Bottle"]);

    // One undo takes it away again.
    await userEvent.keyboard("{Control>}z{/Control}");
    await waitFor(() => expect(boards()).toEqual(["▶ Jar — 60×30", "  Bottle — 90×40"]));
    expect(screen.queryByRole("toolbar", { name: "Artboards" })).not.toBeInTheDocument();
  });

  it("makes a copy of the open artboard at another size, its layers scaled to fit", async () => {
    seed([front, back, bottle]);
    render(<App />);
    await userEvent.click(within(bar()).getByRole("button", { name: "New artboard" }));
    const dialog = await screen.findByRole("dialog", { name: "New artboard" });
    await userEvent.clear(within(dialog).getByLabelText("Artboard name"));
    await userEvent.type(within(dialog).getByLabelText("Artboard name"), "Small");
    setNumber(within(dialog).getByLabelText(/^Width/), "30");
    setNumber(within(dialog).getByLabelText(/^Height/), "15");
    await userEvent.click(within(dialog).getByRole("button", { name: "A copy of Front" }));
    expect(within(dialog).getByRole("switch", { name: "Scale the layers to the new size" })).toHaveAttribute("aria-checked", "true");
    await userEvent.click(within(dialog).getByRole("button", { name: "Create artboard" }));

    await waitFor(() => expect(boards()).toEqual(["  Jar Front 60×30", "  Jar Back 60×40", "▶ Jar Small 30×15", "  Bottle — 90×40"]));
    const small = saved().designs[2];
    expect(small.elements.map((e) => [e.name, e.x, e.y, e.width, e.height])).toEqual([
      ["Product", 1, 1, 20, 4],
      ["Serial", 1, 6, 20, 4],
    ]);
    expect(small.elements[0].id).not.toBe("t-product");
    // The original is as it was.
    expect(saved().designs[0].elements[0]).toMatchObject({ id: "t-product", x: 2, width: 40 });
  });

  it("switches between artboards: each is a canvas with its own layers", async () => {
    seed([front, back, bottle]);
    render(<App />);
    const layers = () => within(screen.getByRole("list", { name: "Layers" })).getAllByRole("button").map((b) => b.getAttribute("aria-label") ?? b.textContent);
    expect(layers().join()).toContain("Serial");
    await userEvent.click(chip("Back"));
    await waitFor(() => expect(saved().activeId).toBe("jar-back"));
    expect(layers().join()).not.toContain("Serial");
    await menu("Image", "Artboards", "Next artboard");
    await waitFor(() => expect(saved().activeId).toBe("jar"));
    await menu("Image", "Artboards", "Previous artboard");
    await waitFor(() => expect(saved().activeId).toBe("jar-back"));
    // Leaving the document and coming back to its tab returns to the artboard it showed.
    await userEvent.click(screen.getByRole("tab", { name: /Bottle/ }));
    await waitFor(() => expect(saved().activeId).toBe("bottle"));
    expect(screen.queryByRole("toolbar", { name: "Artboards" })).not.toBeInTheDocument();
    await userEvent.click(screen.getByRole("tab", { name: /Jar/ }));
    await waitFor(() => expect(saved().activeId).toBe("jar-back"));
  });

  it("renames an artboard where it is listed", async () => {
    seed([front, back, bottle]);
    render(<App />);
    await userEvent.dblClick(chip("Back"));
    const field = within(bar()).getByRole("textbox", { name: "Artboard name" });
    await userEvent.clear(field);
    await userEvent.type(field, "Ingredients side{Enter}");
    await waitFor(() => expect(saved().designs[1].artboard?.name).toBe("Ingredients side"));
    expect(chip("Ingredients side")).toBeInTheDocument();
    // A name another artboard has is told apart.
    await userEvent.dblClick(chip("Ingredients side"));
    await userEvent.clear(within(bar()).getByRole("textbox", { name: "Artboard name" }));
    await userEvent.type(within(bar()).getByRole("textbox", { name: "Artboard name" }), "front{Enter}");
    await waitFor(() => expect(saved().designs[1].artboard?.name).toBe("front 2"));
  });

  it("resizes and renames from Artboard options, the layers staying where they are", async () => {
    seed([front, back, bottle]);
    render(<App />);
    await userEvent.click(within(bar()).getByRole("button", { name: "Options for Back" }));
    await userEvent.click(await screen.findByRole("menuitem", { name: "Artboard options…" }));
    const dialog = await screen.findByRole("dialog", { name: "Artboard options" });
    expect(within(dialog).getByLabelText("Artboard name")).toHaveValue("Back");
    expect(within(dialog).getByLabelText(/^Height/)).toHaveValue("40");
    await userEvent.clear(within(dialog).getByLabelText("Document name"));
    await userEvent.type(within(dialog).getByLabelText("Document name"), "Honey jar");
    await userEvent.clear(within(dialog).getByLabelText("Artboard name"));
    await userEvent.type(within(dialog).getByLabelText("Artboard name"), "Reverse");
    setNumber(within(dialog).getByLabelText(/^Width/), "100");
    setNumber(within(dialog).getByLabelText(/^Height/), "50");
    await userEvent.click(within(dialog).getByRole("button", { name: "OK" }));

    await waitFor(() => expect(boards()).toEqual(["  Honey jar Front 60×30", "▶ Honey jar Reverse 100×50", "  Bottle — 90×40"]));
    expect(saved().designs[1].elements[0]).toMatchObject({ x: 2, y: 2, width: 40, height: 8 });
    expect(tabs()).toEqual(["Honey jar", "Bottle"]);
  });

  it("duplicates, reorders and deletes artboards from an artboard's menu", async () => {
    seed([front, back, bottle]);
    vi.spyOn(window, "confirm").mockReturnValue(true);
    render(<App />);
    const pick = async (board: string, item: string) => {
      await userEvent.click(within(bar()).getByRole("button", { name: `Options for ${board}` }));
      await userEvent.click(await screen.findByRole("menuitem", { name: item }));
    };
    await pick("Front", "Duplicate artboard");
    await waitFor(() => expect(boards()).toEqual(["  Jar Front 60×30", "  Jar Back 60×40", "▶ Jar Front copy 60×30", "  Bottle — 90×40"]));
    expect(saved().designs[2].elements.map((e) => e.name)).toEqual(["Product", "Serial"]);

    await pick("Front copy", "Move left");
    await waitFor(() => expect(boards().slice(0, 3)).toEqual(["  Jar Front 60×30", "▶ Jar Front copy 60×30", "  Jar Back 60×40"]));

    await pick("Front copy", "Delete artboard");
    await waitFor(() => expect(boards()).toEqual(["  Jar Front 60×30", "▶ Jar Back 60×40", "  Bottle — 90×40"]));
    await pick("Back", "Delete artboard");
    await waitFor(() => expect(boards()).toEqual(["▶ Jar Front 60×30", "  Bottle — 90×40"]));
    // A document keeps its last artboard.
    await userEvent.click(within(bar()).getByRole("button", { name: "Options for Front" }));
    expect(await screen.findByRole("menuitem", { name: "Delete artboard" })).toHaveAttribute("aria-disabled", "true");
  });

  it("closes and deletes a document with all its artboards", async () => {
    seed([front, back, bottle]);
    vi.spyOn(window, "confirm").mockReturnValue(true);
    render(<App />);
    expect(tabs()).toEqual(["Jar", "Bottle"]);
    await userEvent.click(screen.getByRole("button", { name: "Close Jar tab" }));
    await waitFor(() => expect(tabs()).toEqual(["Bottle"]));
    expect(saved().designs).toHaveLength(3);
    await menu("File", "Open design", "Jar");
    await waitFor(() => expect(tabs()).toEqual(["Bottle", "Jar"]));

    await menu("File", "Delete design…");
    await waitFor(() => expect(boards()).toEqual(["▶ Bottle — 90×40"]));
  });

  it("prints each ticked artboard as many times as its count says", async () => {
    seed([front, back, bottle]);
    render(<App />);
    // One of each to begin with: an artboard's count is its own, not the run's.
    expect(printed().map(texts)).toEqual([["Lemon peel", "GH001"], ["Ingredients"]]);
    expect(screen.getByRole("button", { name: "Print 2" })).toBeInTheDocument();
    const list = screen.getByRole("list", { name: "Artboards to print" });
    setNumber(within(list).getByRole("spinbutton", { name: "Prints of Front" }), "3");
    await waitFor(() => expect(printed().map(texts)).toEqual([["Lemon peel", "GH001"], ["Lemon peel", "GH002"], ["Lemon peel", "GH003"], ["Ingredients"]]));
    expect(screen.getByRole("button", { name: "Print 4" })).toBeInTheDocument();
    expect(screen.getByLabelText("How many")).toHaveValue("3");

    await userEvent.click(within(list).getByRole("checkbox", { name: "Print Back" }));
    await waitFor(() => expect(printed()).toHaveLength(3));
    await waitFor(() =>
      expect(saved().designs.map((d) => d.artboard)).toEqual([
        { documentId: "doc", name: "Front", copies: 3 },
        { documentId: "doc", name: "Back", skip: true },
        undefined,
      ])
    );
    expect(within(bar()).getByRole("button", { name: /^Artboard Back, / })).toHaveTextContent("left out");

    // The stand-alone design prints its run as ever.
    await userEvent.click(screen.getByRole("tab", { name: /Bottle/ }));
    await waitFor(() => expect(printed()).toHaveLength(2));
    expect(screen.queryByRole("list", { name: "Artboards to print" })).not.toBeInTheDocument();
  });

  it("offers the artboards in the Export dialog, and keeps what is chosen there", async () => {
    seed([front, back, bottle]);
    render(<App />);
    await menu("File", "Export image or PDF…");
    const dialog = await screen.findByRole("dialog", { name: "Export" });
    await userEvent.click(within(dialog).getByRole("radio", { name: "Flattened composite" }));
    expect(within(dialog).getByRole("checkbox", { name: "Export Front" })).toBeChecked();
    setNumber(within(dialog).getByRole("spinbutton", { name: "Copies of Back" }), "5");
    await userEvent.click(within(dialog).getByRole("checkbox", { name: "Export Front" }));
    expect(within(dialog).getByTestId("export-file")).toHaveTextContent("Jar-artboards-png.zip · 5 PNG files in one zip");
    await waitFor(() =>
      expect(saved().designs.slice(0, 2).map((d) => d.artboard)).toEqual([
        { documentId: "doc", name: "Front", skip: true },
        { documentId: "doc", name: "Back", copies: 5 },
      ])
    );
  });

  it("is one project on Home", async () => {
    seed([front, back, bottle]);
    render(<App />);
    await menu("File", "Home");
    const cards = await screen.findAllByRole("button", { name: /^Open / });
    expect(cards.map((c) => c.getAttribute("aria-label")).filter((n) => /Jar/.test(n ?? ""))).toHaveLength(1);
  });
});
