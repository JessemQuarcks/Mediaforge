import { afterEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import App from "./App";
import { STORAGE_KEY } from "./lib/storage";
import { PX_PER_MM } from "./lib/units";
import type { AppState, LabelDesign, LabelElement } from "./types";
import type { FreeformFill } from "./lib/freeform/model";
import { gridMesh } from "./lib/freeform/model";

/**
 * The Freeform Gradient tool, driven through the real editor: a fill layer
 * made with a click, its points and mesh nodes added, dragged, recoloured
 * and deleted on the canvas, and every change one undo step.
 */

const saved = () => JSON.parse(localStorage.getItem(STORAGE_KEY) ?? "null") as AppState | null;
const savedDesign = () => saved()?.designs[0];
const fills = () => (savedDesign()?.elements ?? []).filter((e) => e.type === "adjustment" && e.adjustment.kind === "freeformGradient");
const fill = () => (fills()[0] as Extract<LabelElement, { type: "adjustment" }>).adjustment as FreeformFill;

const viewport = () => document.querySelector(".canvas-viewport") as HTMLElement;
/** At 100% zoom: 1 mm is PX_PER_MM screen pixels from the label's corner. */
const at = (mm: number) => mm * PX_PER_MM;

const press = (x: number, y: number, init: Record<string, unknown> = {}) =>
  fireEvent.pointerDown(viewport(), { button: 0, clientX: at(x), clientY: at(y), ...init });
const click = (x: number, y: number, init: Record<string, unknown> = {}) => {
  press(x, y, init);
  fireEvent.pointerUp(window, { clientX: at(x), clientY: at(y) });
};
const drag = (from: [number, number], to: [number, number]) => {
  press(from[0], from[1]);
  for (let i = 1; i <= 4; i += 1) fireEvent.pointerMove(window, { clientX: at(from[0] + ((to[0] - from[0]) * i) / 4), clientY: at(from[1] + ((to[1] - from[1]) * i) / 4) });
  fireEvent.pointerUp(window, { clientX: at(to[0]), clientY: at(to[1]) });
};

/** A 100 × 50 mm label; `layer` puts a freeform gradient fill on it, selected. */
const setup = async (layer?: FreeformFill) => {
  const design: LabelDesign = {
    id: "d1",
    name: "Freeform",
    width: 100,
    height: 50,
    unit: "mm",
    background: "#ffffff",
    border: { style: "none", width: 0, color: "#000000", radius: 0 },
    fonts: [],
    elements: layer
      ? [{ id: "ff", type: "adjustment", name: "Freeform gradient", x: 0, y: 0, width: 100, height: 50, rotation: 0, visible: true, adjustment: layer } as LabelElement]
      : [],
  };
  localStorage.setItem(STORAGE_KEY, JSON.stringify({ version: 1, designs: [design], activeId: "d1", print: { startNumber: 1, count: 1, gap: 4 } }));
  render(<App />);
  await userEvent.keyboard("{Control>}1{/Control}");
  // G is the fill tools' slot (Gradient, Paint Bucket, Freeform Gradient): Shift+G steps through it.
  await userEvent.keyboard("g");
  await userEvent.keyboard("{Shift>}G{/Shift}");
  await userEvent.keyboard("{Shift>}G{/Shift}");
  expect(screen.getByRole("button", { name: /^Freeform gradient tool/ })).toHaveAttribute("aria-pressed", "true");
  if (layer) await userEvent.click(within(screen.getByRole("list", { name: "Layers" })).getByText("Freeform gradient"));
};

const points = (): FreeformFill => ({
  kind: "freeformGradient",
  mode: "points",
  points: [
    { id: "a", x: 0.2, y: 0.5, color: "#ff0000", spread: 0.3 },
    { id: "b", x: 0.8, y: 0.5, color: "#0000ff", spread: 0.3 },
  ],
  mesh: gridMesh(2, 2, () => "#808080"),
});

const handle = (id: string) => document.querySelector(`[data-freeform-point="${id}"]`);

afterEach(() => vi.restoreAllMocks());

// The whole editor, driven pointer by pointer: slower than a unit test, more so with every suite running at once.
vi.setConfig({ testTimeout: 30_000 });

describe("the Freeform Gradient tool", () => {
  it("a click on an empty label makes an editable freeform gradient fill layer over it, as one undo step", async () => {
    await setup();
    click(50, 25);
    await waitFor(() => expect(fills()).toHaveLength(1));
    expect(fills()[0]).toMatchObject({ x: 0, y: 0, width: 100, height: 50, name: "Freeform gradient" });
    expect(fill().mode).toBe("points");
    expect(fill().points).toHaveLength(4);
    // It is drawn as a picture of the blend, and its points are on the canvas.
    expect(document.querySelector("[data-fill-layer]")?.getAttribute("style")).toContain("data:image/png");
    await waitFor(() => expect(document.querySelectorAll("[data-freeform-point]")).toHaveLength(4));
    await userEvent.keyboard("{Control>}z{/Control}");
    await waitFor(() => expect(fills()).toHaveLength(0));
  });

  it("drops a point in the foreground colour, drags it, and deletes it with Alt-click and with Delete", async () => {
    await setup(points());
    click(50, 10);
    await waitFor(() => expect(fill().points).toHaveLength(3));
    const added = fill().points[2];
    expect(added).toMatchObject({ x: 0.5, y: 0.2, spread: 0.35 });
    expect(added.color).toMatch(/^#[0-9a-f]{6}$/);
    expect(handle(added.id)).toHaveAttribute("data-selected", "true");

    // Drag an existing point: it is held where it was taken, and lands where it is let go.
    drag([20, 25], [30, 40]);
    await waitFor(() => expect(fill().points[0]).toMatchObject({ id: "a", x: 0.3, y: 0.8 }));

    click(30, 40, { altKey: true });
    await waitFor(() => expect(fill().points.map((p) => p.id)).toEqual(["b", added.id]));

    click(80, 25);
    await userEvent.keyboard("{Delete}");
    await waitFor(() => expect(fill().points.map((p) => p.id)).toEqual([added.id]));
    // Delete took the point, not the layer.
    expect(fills()).toHaveLength(1);
  });

  it("shows the drag live, writing nothing until it is let go", async () => {
    await setup(points());
    const before = viewport().querySelector("[data-fill-layer]")?.getAttribute("style");
    press(20, 25);
    fireEvent.pointerMove(window, { clientX: at(40), clientY: at(25) });
    await waitFor(() => expect(viewport().querySelector("[data-fill-layer]")?.getAttribute("style")).not.toBe(before));
    expect(fill().points[0]).toMatchObject({ x: 0.2, y: 0.5 });
    fireEvent.keyDown(window, { key: "Escape" });
    fireEvent.pointerUp(window, { clientX: at(40), clientY: at(25) });
    await waitFor(() => expect(viewport().querySelector("[data-fill-layer]")?.getAttribute("style")).toBe(before));
    expect(fill().points[0]).toMatchObject({ x: 0.2, y: 0.5 });
  });

  it("recolours and re-spreads the picked point from the options bar, and with Shift-click", async () => {
    await setup(points());
    click(20, 25);
    fireEvent.input(screen.getByLabelText("Point colour"), { target: { value: "#00ff00" } });
    await waitFor(() => expect(fill().points[0].color).toBe("#00ff00"));
    const spread = screen.getByRole("spinbutton", { name: /^Spread/ });
    await userEvent.clear(spread);
    await userEvent.type(spread, "60{Enter}");
    await waitFor(() => expect(fill().points[0].spread).toBe(0.6));
    // Shift-click: the foreground colour.
    click(80, 25, { shiftKey: true });
    await waitFor(() => expect(fill().points[1].color).not.toBe("#0000ff"));
  });

  it("drags the picked point's ring knob to set how far its colour reaches", async () => {
    await setup(points());
    click(20, 25);
    // 0.3 of the 111.8 mm diagonal: the knob sits 33.54 mm right of the point.
    const knob = document.querySelector("[data-freeform-knob]");
    expect(knob).not.toBeNull();
    drag([20 + 0.3 * Math.hypot(100, 50), 25], [20 + 0.5 * Math.hypot(100, 50), 25]);
    await waitFor(() => expect(fill().points[0].spread).toBeCloseTo(0.5, 3));
    expect(fill().points[0]).toMatchObject({ x: 0.2, y: 0.5 });
  });
});

describe("the Freeform Gradient tool's mesh", () => {
  const mesh = (): FreeformFill => ({ ...points(), mode: "mesh", mesh: gridMesh(2, 2, (x) => (x < 0.5 ? "#ff0000" : "#0000ff")) });

  it("drags a node, adds a row and a column with a click, and takes them away with Alt-click", async () => {
    await setup(mesh());
    expect(document.querySelectorAll("[data-freeform-node]")).toHaveLength(9);
    // The middle node, from the middle of the label to a little up and left.
    drag([50, 25], [40, 20]);
    await waitFor(() => expect(fill().mesh.nodes[4]).toMatchObject({ x: 0.4, y: 0.4 }));

    click(80, 40);
    await waitFor(() => expect(fill().mesh).toMatchObject({ columns: 3, rows: 3 }));
    expect(fill().mesh.nodes).toHaveLength(16);
    await waitFor(() => expect(document.querySelector("[data-freeform-node][data-selected]")).not.toBeNull());
    const picked = Number(document.querySelector("[data-freeform-node][data-selected]")!.getAttribute("data-freeform-node"));
    expect(fill().mesh.nodes[picked].x).toBeCloseTo(0.8, 2);
    expect(fill().mesh.nodes[picked].y).toBeCloseTo(0.8, 2);

    click(80, 40, { altKey: true });
    await waitFor(() => expect(fill().mesh).toMatchObject({ columns: 2, rows: 2 }));
    // The edges stay put.
    click(0, 0, { altKey: true });
    expect(fill().mesh).toMatchObject({ columns: 2, rows: 2 });
  });

  it("switches mode from the options bar, keeping both", async () => {
    await setup(points());
    await userEvent.selectOptions(screen.getByRole("combobox", { name: "Mode" }), "mesh");
    await waitFor(() => expect(fill().mode).toBe("mesh"));
    expect(fill().points).toHaveLength(2);
    await waitFor(() => expect(document.querySelectorAll("[data-freeform-node]")).toHaveLength(9));
    expect(document.querySelectorAll("[data-freeform-point]")).toHaveLength(0);
  });
});
