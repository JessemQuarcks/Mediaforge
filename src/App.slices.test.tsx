import { describe, expect, it } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import App from "./App";
import { STORAGE_KEY } from "./lib/storage";
import { PX_PER_MM } from "./lib/units";
import { cropDesign } from "./lib/crop/canvasCrop";
import type { AppState, Guide, LabelDesign, Slice } from "./types";

/**
 * The Slice tool through the real editor: drawing, picking, moving,
 * resizing and deleting slices, dividing the label into a carousel, slices
 * from guides, and the Export dialog writing one picture per slice.
 */

const savedDesign = () => (JSON.parse(localStorage.getItem(STORAGE_KEY) ?? "null") as AppState).designs[0];
const savedSlices = () => savedDesign().slices ?? [];
const boxes = (list: Slice[]) => list.map((s) => [s.x, s.y, s.width, s.height].map((v) => Math.round(v * 100) / 100));
const viewport = () => document.querySelector(".canvas-viewport") as HTMLElement;

const seed = (extra: Partial<LabelDesign> = {}) => {
  const design: LabelDesign = {
    id: "d1",
    name: "Carousel",
    width: 150,
    height: 50,
    unit: "mm",
    background: "#ffffff",
    border: { style: "none", width: 0, color: "#000000", radius: 0 },
    fonts: [],
    elements: [],
    ...extra,
  };
  const state: AppState = { version: 1, designs: [design], activeId: "d1", print: { startNumber: 1, count: 1, gap: 2 } };
  localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
};

/** The editor at 100% (a millimetre is PX_PER_MM screen pixels from the label's corner), on the Slice tool. */
const setup = async (extra?: Partial<LabelDesign>) => {
  seed(extra);
  render(<App />);
  await userEvent.keyboard("{Control>}1{/Control}");
  await userEvent.keyboard("c");
  await userEvent.keyboard("{Shift>}c{/Shift}");
};

const at = (mm: number) => mm * PX_PER_MM;
const drag = (target: Element, from: [number, number], to: [number, number], init: Record<string, unknown> = {}) => {
  fireEvent.pointerDown(target, { button: 0, clientX: at(from[0]), clientY: at(from[1]), ...init });
  fireEvent.pointerMove(window, { clientX: at((from[0] + to[0]) / 2), clientY: at((from[1] + to[1]) / 2), ...init });
  fireEvent.pointerMove(window, { clientX: at(to[0]), clientY: at(to[1]), ...init });
  fireEvent.pointerUp(window, { clientX: at(to[0]), clientY: at(to[1]) });
};
const optionsBar = () => screen.getByRole("toolbar", { name: "Slice tool options" });
const sliceButton = (label: string) => screen.getByRole("button", { name: `Slice ${label}` });
const shown = () => [...document.querySelectorAll("[data-slices] [data-slice-number]")].map((g) => g.getAttribute("data-slice-number"));

const CAROUSEL: Slice[] = [
  { id: "a", x: 0, y: 0, width: 50, height: 50 },
  { id: "b", x: 50, y: 0, width: 50, height: 50 },
  { id: "c", x: 100, y: 0, width: 50, height: 50 },
];

describe("the Slice tool", () => {
  it("shares the Crop tool's slot: C, then Shift+C", async () => {
    seed();
    render(<App />);
    await userEvent.keyboard("c");
    expect(screen.getByRole("button", { name: "Crop tool" })).toHaveAttribute("aria-pressed", "true");
    await userEvent.keyboard("{Shift>}c{/Shift}");
    expect(screen.getByRole("button", { name: "Slice tool" })).toHaveAttribute("aria-pressed", "true");
    expect(optionsBar()).toHaveTextContent("No slices");
  });

  it("draws a slice by dragging, and it is saved with the design", async () => {
    await setup();
    drag(viewport(), [10, 10], [40, 30]);
    await waitFor(() => expect(boxes(savedSlices())).toEqual([[10, 10, 30, 20]]));
    // The new slice is picked: its place and size are in the options bar.
    expect(within(optionsBar()).getByText("Slice 01")).toBeInTheDocument();
    expect(within(optionsBar()).getByLabelText(/^W/)).toHaveValue("30");
    expect(sliceButton("01")).toHaveAttribute("aria-pressed", "true");
  });

  it("keeps a slice on the label, and Shift draws a square", async () => {
    await setup();
    drag(viewport(), [130, 20], [170, 80]);
    await waitFor(() => expect(boxes(savedSlices())).toEqual([[130, 20, 20, 30]]));
    drag(viewport(), [10, 5], [30, 12], { shiftKey: true });
    await waitFor(() => expect(savedSlices()).toHaveLength(2));
    expect(boxes([savedSlices()[1]])).toEqual([[10, 5, 20, 20]]);
  });

  it("moves a slice by dragging it, snapping its edge to its neighbour's; resizes it by a handle", async () => {
    await setup({ slices: [{ id: "a", x: 0, y: 0, width: 50, height: 50 }, { id: "b", x: 80, y: 0, width: 30, height: 50 }] });
    // Dragged left to within a hair of the first slice's edge: it meets it exactly.
    drag(sliceButton("02"), [90, 20], [60.6, 20]);
    await waitFor(() => expect(boxes(savedSlices())[1]).toEqual([50, 0, 30, 50]));
    // Its right-hand handle, out to the label's edge.
    const handle = screen.getByRole("button", { name: "Resize slice 02 (e)" });
    drag(handle, [80, 25], [149.5, 25]);
    await waitFor(() => expect(boxes(savedSlices())[1]).toEqual([50, 0, 100, 50]));
  });

  it("Ctrl or Cmd held, a slice goes exactly where it is dragged", async () => {
    await setup({ slices: [{ id: "a", x: 0, y: 0, width: 50, height: 50 }, { id: "b", x: 80, y: 0, width: 30, height: 50 }] });
    drag(sliceButton("02"), [90, 20], [60.6, 20], { ctrlKey: true });
    await waitFor(() => expect(boxes(savedSlices())[1][0]).toBeCloseTo(50.6, 1));
  });

  it("Delete removes the picked slice, a click on empty space lets go of it, and undo brings it back", async () => {
    await setup({ slices: CAROUSEL });
    fireEvent.pointerDown(sliceButton("02"), { button: 0, clientX: at(70), clientY: at(20) });
    fireEvent.pointerUp(window, { clientX: at(70), clientY: at(20) });
    expect(sliceButton("02")).toHaveAttribute("aria-pressed", "true");
    fireEvent.keyDown(document.body, { key: "Delete" });
    await waitFor(() => expect(savedSlices().map((s) => s.id)).toEqual(["a", "c"]));
    // The layers were not touched by that Delete.
    expect(savedDesign().elements).toEqual([]);
    fireEvent.keyDown(document.body, { key: "z", code: "KeyZ", ctrlKey: true });
    await waitFor(() => expect(savedSlices().map((s) => s.id)).toEqual(["a", "b", "c"]));
  });

  it("arrows nudge the picked slice", async () => {
    await setup({ slices: [{ id: "a", x: 10, y: 10, width: 20, height: 20 }] });
    fireEvent.pointerDown(sliceButton("01"), { button: 0, clientX: at(15), clientY: at(15) });
    fireEvent.pointerUp(window, { clientX: at(15), clientY: at(15) });
    fireEvent.keyDown(document.body, { key: "ArrowRight" });
    fireEvent.keyDown(document.body, { key: "ArrowDown", shiftKey: true });
    await waitFor(() => expect(boxes(savedSlices())).toEqual([[10.5, 15, 20, 20]]));
  });

  it("numbers slices in reading order, wherever they were drawn first", async () => {
    await setup({ slices: [CAROUSEL[2], CAROUSEL[0], CAROUSEL[1]] });
    expect(screen.getByRole("button", { name: "Slice 01" }).closest("[data-slice]")?.getAttribute("data-slice")).toBe("a");
    expect(screen.getByRole("button", { name: "Slice 03" }).closest("[data-slice]")?.getAttribute("data-slice")).toBe("c");
  });
});

describe("the Slice tool's options", () => {
  it("divides the label into a carousel, three across by default", async () => {
    await setup();
    expect(within(optionsBar()).getByRole("group", { name: "Divide" })).toHaveTextContent("each 50 × 50 mm");
    await userEvent.click(within(within(optionsBar()).getByRole("group", { name: "Divide" })).getByRole("button", { name: "Divide" }));
    await waitFor(() => expect(boxes(savedSlices())).toEqual(boxes(CAROUSEL)));
    expect(within(optionsBar()).getByRole("status", { name: "Slices" })).toHaveTextContent("3 slices");
  });

  it("divides the picked slice in its place", async () => {
    await setup({ slices: CAROUSEL });
    fireEvent.pointerDown(sliceButton("03"), { button: 0, clientX: at(120), clientY: at(20) });
    fireEvent.pointerUp(window, { clientX: at(120), clientY: at(20) });
    const divide = within(optionsBar()).getByRole("group", { name: "Divide" });
    expect(divide).toHaveTextContent("Divide slice:");
    fireEvent.change(within(divide).getByLabelText(/^Across/), { target: { value: "1" } });
    fireEvent.blur(within(divide).getByLabelText(/^Across/));
    fireEvent.change(within(divide).getByLabelText(/^Down/), { target: { value: "2" } });
    fireEvent.blur(within(divide).getByLabelText(/^Down/));
    await userEvent.click(within(divide).getByRole("button", { name: "Divide" }));
    await waitFor(() => expect(boxes(savedSlices())).toEqual([[0, 0, 50, 50], [50, 0, 50, 50], [100, 0, 50, 25], [100, 25, 50, 25]]));
  });

  it("renames, places and sizes the picked slice from the bar", async () => {
    await setup({ slices: [{ id: "a", x: 10, y: 10, width: 20, height: 20 }] });
    fireEvent.pointerDown(sliceButton("01"), { button: 0, clientX: at(15), clientY: at(15) });
    fireEvent.pointerUp(window, { clientX: at(15), clientY: at(15) });
    const name = within(optionsBar()).getByLabelText("Slice name");
    await userEvent.type(name, "cover/front{Enter}");
    await waitFor(() => expect(savedSlices()[0].name).toBe("cover front"));
    expect(sliceButton("cover front")).toBeInTheDocument();
    const width = within(optionsBar()).getByLabelText(/^W/);
    fireEvent.change(width, { target: { value: "145" } });
    fireEvent.blur(width);
    // No wider than the label allows from where it is.
    await waitFor(() => expect(boxes(savedSlices())).toEqual([[10, 10, 140, 20]]));
  });

  it("makes slices from the guides, and clears them", async () => {
    const guides: Guide[] = [
      { id: "g1", orientation: "vertical", position: 60 },
      { id: "g2", orientation: "horizontal", position: 20 },
    ];
    await setup({ guides });
    await userEvent.click(within(optionsBar()).getByRole("button", { name: "From guides" }));
    await waitFor(() => expect(boxes(savedSlices())).toEqual([[0, 0, 60, 20], [60, 0, 90, 20], [0, 20, 60, 30], [60, 20, 90, 30]]));
    await userEvent.click(within(optionsBar()).getByRole("button", { name: "Clear" }));
    await waitFor(() => expect(savedSlices()).toEqual([]));
    expect("slices" in savedDesign()).toBe(false);
  });

  it("can't make slices from guides there aren't", async () => {
    await setup();
    expect(within(optionsBar()).getByRole("button", { name: "From guides" })).toBeDisabled();
    expect(within(optionsBar()).getByRole("button", { name: "Export slices…" })).toBeDisabled();
  });
});

describe("seeing slices", () => {
  it("shows them with other tools too, until View ▸ Slices is switched off — and always with the Slice tool", async () => {
    await setup({ slices: CAROUSEL });
    expect(shown()).toEqual(["1", "2", "3"]);
    await userEvent.keyboard("v");
    expect(shown()).toEqual(["1", "2", "3"]);
    // With another tool they can be seen, not picked.
    expect(screen.queryByRole("button", { name: "Slice 01" })).toBeNull();
    await userEvent.click(screen.getByRole("menuitem", { name: "View" }));
    await userEvent.click(await screen.findByRole("menuitemcheckbox", { name: "Slices" }));
    await waitFor(() => expect(shown()).toEqual([]));
    // C goes back to the slot's last tool: the Slice tool.
    await userEvent.keyboard("c");
    expect(screen.getByRole("button", { name: "Slice tool" })).toHaveAttribute("aria-pressed", "true");
    expect(shown()).toEqual(["1", "2", "3"]);
  });

  it("come back with the design", async () => {
    await setup({ slices: CAROUSEL });
    cleanup();
    render(<App />);
    expect(shown()).toEqual(["1", "2", "3"]);
  });
});

describe("exporting slices", () => {
  it("opens the Export dialog on the slices: one picture each, named after them", async () => {
    await setup({ slices: [CAROUSEL[0], { ...CAROUSEL[1], name: "hero" }, CAROUSEL[2]] });
    await userEvent.click(within(optionsBar()).getByRole("button", { name: "Export slices…" }));
    const dialog = await screen.findByRole("dialog", { name: "Export" });
    expect(within(dialog).getByRole("radio", { name: "Slices" })).toHaveAttribute("aria-checked", "true");
    await userEvent.selectOptions(within(dialog).getByLabelText("Format"), "png");
    await userEvent.click(within(dialog).getByRole("button", { name: "96 DPI" }));
    expect(within(dialog).getByTestId("export-pixels")).toHaveTextContent("189 × 189 px each");
    const list = within(dialog).getByTestId("export-slices");
    expect(within(list).getAllByRole("listitem").map((li) => li.textContent)).toEqual([
      "01 · 189 × 189 px · Carousel-01.png",
      "hero · 189 × 189 px · Carousel-hero.png",
      "03 · 189 × 189 px · Carousel-03.png",
    ]);
    expect(within(dialog).getByTestId("export-file")).toHaveTextContent("Carousel-slices-png.zip · 3 PNG files in one zip");
    await userEvent.selectOptions(within(dialog).getByLabelText("Format"), "pdf");
    expect(within(dialog).getByTestId("export-file")).toHaveTextContent("Carousel-slices.pdf · One PDF of 3 pages");
  });

  it("is offered only when there are slices", async () => {
    await setup();
    await userEvent.click(screen.getByRole("menuitem", { name: "File" }));
    expect(await screen.findByRole("menuitem", { name: "Export slices…" })).toHaveAttribute("aria-disabled", "true");
    await userEvent.click(screen.getByRole("menuitem", { name: /Export image or PDF…/ }));
    const dialog = await screen.findByRole("dialog", { name: "Export" });
    expect(within(dialog).getByRole("radio", { name: "Slices" })).toBeDisabled();
  });
});

describe("slices and the canvas crop", () => {
  it("move with the artwork, and keep to the new edges", () => {
    const d = { ...JSON.parse(JSON.stringify({ width: 150, height: 50 })), id: "d", name: "d", unit: "mm", background: "#fff", border: { style: "none", width: 0, color: "#000", radius: 0 }, elements: [], slices: CAROUSEL } as LabelDesign;
    const cropped = cropDesign(d, { box: { x: 25, y: 0, width: 100, height: 50 }, angle: 0, pivot: { x: 75, y: 25 } });
    expect(boxes(cropped.slices ?? [])).toEqual([[0, 0, 25, 50], [25, 0, 50, 50], [75, 0, 25, 50]]);
    const away = cropDesign(d, { box: { x: 0, y: 0, width: 40, height: 50 }, angle: 0, pivot: { x: 20, y: 25 } });
    expect(boxes(away.slices ?? [])).toEqual([[0, 0, 40, 50]]);
  });
});
