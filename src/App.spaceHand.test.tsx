import { describe, expect, it } from "vitest";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import App from "./App";
import { STORAGE_KEY } from "./lib/storage";
import { PX_PER_MM } from "./lib/units";
import type { AppState, LabelDesign, LabelElement } from "./types";

/**
 * Hold Space for the Hand: from wherever focus happens to be in the editor,
 * the tool staying the tool, and nothing it was in the middle of lost.
 */

const shape = (id: string, name: string, x: number): LabelElement =>
  ({ id, type: "shape", name, x, y: 10, width: 20, height: 12, rotation: 0, visible: true, fill: "#cccccc", border: { style: "none", width: 0, color: "#000000", radius: 0 } }) as LabelElement;

const saved = () => JSON.parse(localStorage.getItem(STORAGE_KEY) ?? "null") as AppState;
const savedEl = (name: string) => saved().designs[0].elements.find((e) => e.name === name)!;
const workPath = () => saved().designs[0].paths?.find((p) => p.work);

/** At 100% zoom, so 1 mm is PX_PER_MM screen pixels from the label's corner. */
const setup = async () => {
  user = userEvent.setup();
  const design: LabelDesign = { id: "d1", name: "Jar", width: 100, height: 50, unit: "mm", background: "#ffffff", border: { style: "none", width: 0, color: "#000000", radius: 0 }, fonts: [], elements: [shape("a", "Alpha", 10), shape("b", "Beta", 60)] };
  localStorage.setItem(STORAGE_KEY, JSON.stringify({ version: 1, designs: [design], activeId: "d1", print: { startNumber: 1, count: 1, gap: 4 } }));
  render(<App />);
  await userEvent.keyboard("{Control>}1{/Control}");
};

const at = (mm: number) => mm * PX_PER_MM;
const viewport = () => document.querySelector(".canvas-viewport") as HTMLElement;
const handShown = () => viewport().classList.contains("canvas-hand");
const toolButton = (name: string) => screen.getByRole("button", { name: `${name} tool` });
/** One keyboard for the whole test, so a key held stays held until it's let go. */
let user = userEvent.setup();
const hold = () => user.keyboard("[Space>]");
const letGo = () => user.keyboard("[/Space]");
/** A press and release on the canvas, as a tool would take it. */
const click = (x: number, y: number, target: Element = viewport()) => {
  fireEvent.pointerDown(target, { button: 0, clientX: at(x), clientY: at(y) });
  fireEvent.pointerUp(window, { clientX: at(x), clientY: at(y) });
};
const drag = (target: Element, from: [number, number], to: [number, number]) => {
  fireEvent.pointerDown(target, { button: 0, clientX: at(from[0]), clientY: at(from[1]) });
  for (let i = 1; i <= 4; i += 1) fireEvent.pointerMove(window, { clientX: at(from[0] + ((to[0] - from[0]) * i) / 4), clientY: at(from[1] + ((to[1] - from[1]) * i) / 4) });
  fireEvent.pointerUp(window, { clientX: at(to[0]), clientY: at(to[1]) });
};
const notDoubleClick = () => act(() => new Promise((r) => setTimeout(r, 400)));

describe("holding Space", () => {
  it("shows the hand while held, without changing the tool, and is back to it the moment it's let go", async () => {
    await setup();
    await userEvent.click(toolButton("Pen"));
    expect(handShown()).toBe(false);
    await hold();
    expect(handShown()).toBe(true);
    // The toolbar still says Pen: the hand is only borrowed.
    expect(toolButton("Pen")).toHaveAttribute("aria-pressed", "true");
    expect(toolButton("Hand")).toHaveAttribute("aria-pressed", "false");
    await letGo();
    expect(handShown()).toBe(false);
    expect(toolButton("Pen")).toHaveAttribute("aria-pressed", "true");
  });

  it("works with focus on a control just clicked, without pressing it", async () => {
    await setup();
    const grid = screen.getByRole("switch", { name: "Grid" });
    await userEvent.click(grid);
    const before = grid.getAttribute("aria-checked");
    expect(grid).toHaveFocus();
    await hold();
    expect(handShown()).toBe(true);
    await letGo();
    expect(grid).toHaveAttribute("aria-checked", before!);
  });

  it("works with focus on a layer row just clicked", async () => {
    await setup();
    await userEvent.click(within(screen.getByRole("list", { name: "Layers" })).getByRole("button", { name: "Alpha" }));
    await hold();
    expect(handShown()).toBe(true);
    await letGo();
  });

  it("leaves Space to a control reached with the keyboard, so it still presses it", async () => {
    await setup();
    const grid = screen.getByRole("switch", { name: "Grid" });
    const before = grid.getAttribute("aria-checked");
    fireEvent.keyDown(window, { key: "Tab" });
    act(() => grid.focus());
    await hold();
    expect(handShown()).toBe(false);
    await letGo();
    expect(grid).not.toHaveAttribute("aria-checked", before!);
  });

  it("types a space in a text field, and doesn't pan", async () => {
    await setup();
    const name = screen.getByRole("textbox", { name: "Design name" });
    await userEvent.clear(name);
    await userEvent.type(name, "Big jar");
    expect(name).toHaveValue("Big jar");
    expect(handShown()).toBe(false);
  });

  it("doesn't pan behind a dialog", async () => {
    await setup();
    await userEvent.click(screen.getByRole("menuitem", { name: "Image" }));
    await userEvent.click(screen.getByRole("menuitem", { name: /^Canvas Size/ }));
    await screen.findByRole("dialog");
    await hold();
    expect(handShown()).toBe(false);
    await letGo();
  });

  it("lets go by itself when the window loses focus", async () => {
    await setup();
    await hold();
    expect(handShown()).toBe(true);
    act(() => void window.dispatchEvent(new Event("blur")));
    expect(handShown()).toBe(false);
    await letGo();
  });
});

describe("a press while Space is held", () => {
  it("pans rather than moving or selecting the layer it lands on", async () => {
    await setup();
    await userEvent.click(screen.getByRole("button", { name: "Select Alpha" }));
    await hold();
    drag(screen.getByRole("button", { name: "Select Beta" }), [70, 15], [90, 30]);
    await letGo();
    expect(savedEl("Beta")).toMatchObject({ x: 60, y: 10 });
    expect(screen.getByRole("button", { name: "Select Alpha" })).toHaveAttribute("aria-pressed", "true");
    expect(screen.getByRole("button", { name: "Select Beta" })).toHaveAttribute("aria-pressed", "false");
  });

  it("doesn't draw: a pen path half drawn waits, and the next click carries it on", async () => {
    await setup();
    await userEvent.keyboard("p");
    click(10, 10);
    click(30, 10);
    await waitFor(() => expect(workPath()?.path.subpaths[0].points).toHaveLength(2));
    await hold();
    drag(viewport(), [50, 30], [20, 20]);
    await letGo();
    expect(workPath()?.path.subpaths[0].points).toHaveLength(2);
    // Still drawing the same path: the next anchor joins it, rather than starting another.
    click(30, 30);
    await waitFor(() => expect(workPath()?.path.subpaths[0].points).toHaveLength(3));
    expect(workPath()?.path.subpaths).toHaveLength(1);
  });

  it("doesn't drop a polygonal lasso half drawn", async () => {
    await setup();
    await userEvent.keyboard("{Shift>}L{/Shift}");
    expect(toolButton("Polygonal lasso")).toHaveAttribute("aria-pressed", "true");
    click(10, 10);
    await notDoubleClick();
    click(60, 10);
    await notDoubleClick();
    await hold();
    drag(viewport(), [40, 30], [20, 20]);
    await letGo();
    expect(document.querySelector('[data-testid="selection-draft"]')).not.toBeNull();
    await notDoubleClick();
    click(30, 40);
    await userEvent.keyboard("{Enter}");
    await waitFor(() => expect(document.querySelector('[data-testid="marching-ants"]')).not.toBeNull());
  });

  it("keeps a running Free Transform as it was, even when it starts on a handle", async () => {
    await setup();
    await userEvent.click(screen.getByRole("button", { name: "Select Alpha" }));
    await userEvent.keyboard("{Control>}t{/Control}");
    const frame = screen.getByRole("group", { name: "Free transform" });
    await hold();
    drag(within(frame).getByRole("button", { name: "Transform handle (e)" }), [30, 16], [50, 16]);
    await letGo();
    expect(screen.getByRole("group", { name: "Free transform" })).toBeInTheDocument();
    await userEvent.keyboard("{Enter}");
    // Applied unchanged: the drag was the hand's.
    await waitFor(() => expect(savedEl("Alpha")).toMatchObject({ x: 10, width: 20 }));
  });
});
