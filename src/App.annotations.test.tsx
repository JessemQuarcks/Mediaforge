import { afterEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import App from "./App";
import { STORAGE_KEY } from "./lib/storage";
import { WORKSPACE_KEY } from "./lib/workspace";
import { PX_PER_MM } from "./lib/units";
import type { Annotations, AppState, LabelDesign } from "./types";

/** The working overlay: the Measure, Count and Note tools, and keeping them off paper. */

vi.setConfig({ testTimeout: 30_000 });

const saved = () => JSON.parse(localStorage.getItem(STORAGE_KEY) ?? "null") as AppState | null;
const stored = (): Annotations => saved()?.designs[0].annotations ?? { measures: [], counts: [], notes: [] };
const savedWs = () => JSON.parse(localStorage.getItem(WORKSPACE_KEY) ?? "{}");

const start = async (extra: Partial<LabelDesign> = {}) => {
  const design: LabelDesign = {
    id: "d1",
    name: "Seeded",
    width: 100,
    height: 50,
    unit: "mm",
    background: "#ffffff",
    border: { style: "none", width: 0, color: "#000000", radius: 0 },
    fonts: [],
    elements: [],
    ...extra,
  };
  localStorage.setItem(
    STORAGE_KEY,
    JSON.stringify({ version: 1, designs: [design], activeId: "d1", print: { startNumber: 1, count: 2, gap: 4 } })
  );
  render(<App />);
  // 100 %: 1 mm is exactly PX_PER_MM screen pixels.
  await userEvent.keyboard("{Control>}1{/Control}");
};

const menu = async (...path: string[]) => {
  for (const label of path) {
    // Entries with a shortcut carry it in their name ("Print… Ctrl+P").
    const named = new RegExp(`^${label}( |$)`);
    const el = screen.queryByRole("menuitem", { name: named }) ?? screen.getByRole("menuitemcheckbox", { name: named });
    await userEvent.click(el);
  }
};

const mm = (v: number) => v * PX_PER_MM;
const viewport = () => document.querySelector(".canvas-viewport") as HTMLElement;
const at = (x: number, y: number, more: Record<string, unknown> = {}) => ({ button: 0, clientX: mm(x), clientY: mm(y), ...more });
const drag = (target: Element | Window, from: [number, number], to: [number, number], keys: Record<string, unknown> = {}) => {
  fireEvent.pointerDown(target, at(...from, keys));
  fireEvent.pointerMove(window, at(...to, keys));
  fireEvent.pointerUp(window, at(...to, keys));
};
const click = (x: number, y: number, keys: Record<string, unknown> = {}) => {
  fireEvent.pointerDown(viewport(), at(x, y, keys));
  fireEvent.pointerUp(window, at(x, y, keys));
};
const tool = (name: string) => userEvent.click(screen.getByRole("menuitemcheckbox", { name: new RegExp(`^${name}`) }));
/** Pick a tool of the Measure / Count / Note slot. */
const pick = async (name: "Measure" | "Count" | "Note") => {
  await userEvent.keyboard("i");
  if (name === "Measure") return;
  fireEvent.contextMenu(screen.getByRole("button", { name: "Measure tool" }));
  await tool(name);
};

afterEach(() => vi.restoreAllMocks());

describe("Measure tool", () => {
  it("measures a dragged line in the design's unit, and remembers it", async () => {
    await start({ unit: "cm" });
    await pick("Measure");
    drag(viewport(), [10, 10], [40, 10]);
    await waitFor(() => expect(stored().measures).toHaveLength(1));
    expect(stored().measures[0]).toMatchObject({ a: { x: 10, y: 10 }, b: { x: 40, y: 10 } });
    const readout = screen.getByRole("status", { name: "Measurement" });
    expect(readout).toHaveTextContent("L 3 cm");
    expect(readout).toHaveTextContent("Angle 0°");
    // On the canvas too, beside the line.
    expect(document.querySelector("[data-annotations]")).toHaveTextContent("3 cm · 0°");
  });

  it("snaps its ends to guides, and Shift keeps it level", async () => {
    await start({ guides: [{ id: "g", orientation: "vertical", position: 20 }] });
    // Snap to grid off, so only the guide pulls.
    const grid = screen.getByRole("switch", { name: "Snap" });
    if (grid.getAttribute("aria-checked") === "true") await userEvent.click(grid);
    await pick("Measure");
    drag(viewport(), [20.6, 10.3], [60.3, 30.7]);
    await waitFor(() => expect(stored().measures).toHaveLength(1));
    // The start lands on the guide; with Snap to grid off the rest is where the pointer was.
    expect(stored().measures[0].a.x).toBe(20);
    expect(stored().measures[0].b.x).toBeCloseTo(60.3, 2);

    drag(viewport(), [10, 40], [50, 42], { shiftKey: true });
    await waitFor(() => expect(stored().measures).toHaveLength(2));
    expect(stored().measures[1].b).toEqual({ x: 50, y: 40 });
  });

  it("Alt-drag off an end pulls out a second line and reads the angle between them", async () => {
    await start();
    await pick("Measure");
    drag(viewport(), [10, 10], [40, 10]);
    await waitFor(() => expect(stored().measures).toHaveLength(1));
    drag(screen.getByRole("button", { name: "Measurement point B" }), [40, 10], [40, 30], { altKey: true });
    await waitFor(() => expect(stored().measures[0].c).toEqual({ x: 40, y: 30 }));
    // The end it was pulled from is the corner now.
    expect(stored().measures[0]).toMatchObject({ a: { x: 40, y: 10 }, b: { x: 10, y: 10 } });
    const readout = screen.getByRole("status", { name: "Measurement" });
    expect(readout).toHaveTextContent("L1 30 mm");
    expect(readout).toHaveTextContent("L2 20 mm");
    expect(readout).toHaveTextContent("Angle 90°");
  });

  it("moves an end, deletes with Delete, and Undo brings it back", async () => {
    await start();
    await pick("Measure");
    drag(viewport(), [10, 10], [40, 10]);
    await waitFor(() => expect(stored().measures).toHaveLength(1));
    drag(screen.getByRole("button", { name: "Measurement point B" }), [40, 10], [10, 50]);
    await waitFor(() => expect(stored().measures[0].b).toEqual({ x: 10, y: 50 }));
    expect(screen.getByRole("status", { name: "Measurement" })).toHaveTextContent("Angle -90°");

    await userEvent.keyboard("{Delete}");
    await waitFor(() => expect(saved()?.designs[0]).not.toHaveProperty("annotations"));
    await userEvent.keyboard("{Control>}z{/Control}");
    await waitFor(() => expect(stored().measures).toHaveLength(1));
  });
});

describe("Count tool", () => {
  it("drops a numbered marker per click and keeps a tally", async () => {
    await start();
    await pick("Count");
    click(10, 10);
    click(20, 10);
    click(30, 10);
    await waitFor(() => expect(stored().counts).toHaveLength(3));
    expect(screen.getByRole("status", { name: "Count" })).toHaveTextContent("Count 3");
    expect([...document.querySelectorAll("[data-count-marker]")].map((n) => n.textContent)).toEqual(["1", "2", "3"]);
  });

  it("removes one marker (the rest renumber) and clears them all", async () => {
    await start();
    await pick("Count");
    click(10, 10);
    click(20, 10);
    click(30, 10);
    await waitFor(() => expect(stored().counts).toHaveLength(3));
    // Alt-click takes the second one off.
    fireEvent.pointerDown(screen.getByRole("button", { name: "Count marker 2" }), at(20, 10, { altKey: true }));
    await waitFor(() => expect(stored().counts.map((c) => c.x)).toEqual([10, 30]));
    expect(screen.getByRole("status", { name: "Count" })).toHaveTextContent("Count 2");
    expect([...document.querySelectorAll("[data-count-marker]")].map((n) => n.textContent)).toEqual(["1", "2"]);

    // The picked marker goes from the options bar, or by right-click.
    fireEvent.pointerDown(screen.getByRole("button", { name: "Count marker 1" }), at(10, 10));
    fireEvent.pointerUp(window, at(10, 10));
    await userEvent.click(await screen.findByRole("button", { name: "Remove marker 1" }));
    await waitFor(() => expect(stored().counts.map((c) => c.x)).toEqual([30]));
    fireEvent.contextMenu(screen.getByRole("button", { name: "Count marker 1" }));
    await userEvent.click(screen.getByRole("menuitem", { name: "Remove marker" }));
    await waitFor(() => expect(stored().counts).toEqual([]));

    click(5, 5);
    click(6, 6);
    await waitFor(() => expect(stored().counts).toHaveLength(2));
    await userEvent.click(screen.getByRole("button", { name: "Clear" }));
    await waitFor(() => expect(stored().counts).toEqual([]));
    expect(screen.getByRole("status", { name: "Count" })).toHaveTextContent("Count 0");
  });

  it("drags a marker to move it", async () => {
    await start();
    await pick("Count");
    click(10, 10);
    await waitFor(() => expect(stored().counts).toHaveLength(1));
    drag(screen.getByRole("button", { name: "Count marker 1" }), [10, 10], [25, 30]);
    await waitFor(() => expect(stored().counts[0]).toMatchObject({ x: 25, y: 30 }));
  });
});

describe("Note tool", () => {
  it("pins a typed note, which opens again to read and edit — with the Move tool too", async () => {
    await start();
    await pick("Note");
    click(30, 20);
    const box = await screen.findByRole("textbox", { name: "Note text" });
    expect(box).toHaveFocus();
    await userEvent.type(box, "Logo sits 2 mm low");
    await userEvent.click(screen.getByRole("button", { name: "Done" }));
    await waitFor(() => expect(stored().notes).toEqual([expect.objectContaining({ x: 30, y: 20, text: "Logo sits 2 mm low" })]));
    expect(screen.queryByRole("textbox", { name: "Note text" })).toBeNull();

    await userEvent.keyboard("v");
    const pin = screen.getByRole("button", { name: "Note: Logo sits 2 mm low" });
    fireEvent.pointerDown(pin, at(30, 20));
    fireEvent.pointerUp(window, at(30, 20));
    const again = await screen.findByRole("textbox", { name: "Note text" });
    expect(again).toHaveValue("Logo sits 2 mm low");
    await userEvent.type(again, "!");
    await userEvent.keyboard("{Escape}");
    await waitFor(() => expect(stored().notes[0].text).toBe("Logo sits 2 mm low!"));
  });

  it("drops a note left empty, and deletes one from its box", async () => {
    await start();
    await pick("Note");
    click(30, 20);
    await screen.findByRole("textbox", { name: "Note text" });
    await userEvent.click(screen.getByRole("button", { name: "Done" }));
    expect(document.querySelector("[data-note-pin]")).toBeNull();
    expect(saved()?.designs[0]).not.toHaveProperty("annotations");

    click(30, 20);
    await userEvent.type(await screen.findByRole("textbox", { name: "Note text" }), "temp");
    await userEvent.click(screen.getByRole("button", { name: "Done" }));
    await waitFor(() => expect(stored().notes).toHaveLength(1));
    const pin = screen.getByRole("button", { name: "Note: temp" });
    fireEvent.pointerDown(pin, at(30, 20));
    fireEvent.pointerUp(window, at(30, 20));
    await userEvent.click(within(await screen.findByRole("group", { name: "Note" })).getByRole("button", { name: "Delete note" }));
    await waitFor(() => expect(stored().notes).toEqual([]));
  });
});

const seeded: Annotations = {
  measures: [{ id: "m", a: { x: 10, y: 10 }, b: { x: 40, y: 10 } }],
  counts: [{ id: "c", x: 5, y: 5 }],
  notes: [{ id: "n", x: 50, y: 20, text: "Proof only" }],
};

describe("a working overlay, not part of the label", () => {
  it("shows saved annotations, hides them from the View menu, and clears them", async () => {
    await start({ annotations: seeded });
    const overlay = () => document.querySelector("[data-annotations]");
    expect(overlay()).toHaveTextContent("30 mm · 0°");
    expect(document.querySelectorAll("[data-count-marker]")).toHaveLength(1);
    expect(document.querySelectorAll("[data-note-pin]")).toHaveLength(1);

    await menu("View", "Annotations");
    expect(overlay()).toBeNull();
    expect(savedWs().annotations.show).toBe(false);
    // Picking one of its tools brings the overlay back.
    await pick("Measure");
    expect(overlay()).not.toBeNull();

    await menu("View");
    await userEvent.hover(screen.getByRole("menuitem", { name: "Clear annotations" }));
    await userEvent.click(within(screen.getByRole("menu", { name: "Clear annotations" })).getByRole("menuitem", { name: "Clear all annotations" }));
    await waitFor(() => expect(saved()?.designs[0]).not.toHaveProperty("annotations"));
  });

  it("prints the labels alone, unless Print with annotations is asked for — and only that once", async () => {
    const print = vi.spyOn(window, "print").mockImplementation(() => {});
    await start({ annotations: seeded });
    const sheet = () => document.querySelector(".print-sheet") as HTMLElement;
    const marks = () => sheet().querySelectorAll("[data-annotation-sheet]");
    expect(marks()).toHaveLength(0);

    await menu("File", "Print…");
    await waitFor(() => expect(print).toHaveBeenCalledTimes(1));
    expect(marks()).toHaveLength(0);

    await menu("File", "Print with annotations…");
    await waitFor(() => expect(print).toHaveBeenCalledTimes(2));
    // One overlay per label of the run, with the note written out.
    expect(marks()).toHaveLength(2);
    expect(marks()[0]).toHaveTextContent("Proof only");
    act(() => void window.dispatchEvent(new Event("afterprint")));
    await waitFor(() => expect(marks()).toHaveLength(0));
  });

  it("offers annotations in Export, off every time", async () => {
    await start({ annotations: seeded });
    await menu("File", "Export image or PDF…");
    const dialog = await screen.findByRole("dialog", { name: "Export" });
    const toggle = within(dialog).getByRole("switch", { name: "Include annotations" });
    expect(toggle).toHaveAttribute("aria-checked", "false");
    await userEvent.click(toggle);
    expect(toggle).toHaveAttribute("aria-checked", "true");
    await userEvent.keyboard("{Escape}");
    await menu("File", "Export image or PDF…");
    expect(within(await screen.findByRole("dialog", { name: "Export" })).getByRole("switch", { name: "Include annotations" })).toHaveAttribute(
      "aria-checked",
      "false"
    );
  });
});
