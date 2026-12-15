import { describe, expect, it } from "vitest";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import App from "./App";
import { STORAGE_KEY } from "./lib/storage";
import { PX_PER_MM } from "./lib/units";
import { sameArea } from "./lib/paths/boolean";
import { readTarget } from "./lib/paths/targets";
import type { AppState, LabelDesign, LabelElement, ShapeElement, ShapeKind } from "./types";

/**
 * Vector shapes through the real editor: the Vector section's shape tools,
 * combining shape layers into one outline from the options bar and the
 * menus, and shapes to and from selections. (The geometry itself is covered
 * by lib/paths/boolean.test.ts and combineShapes.test.ts.)
 */

const savedDesign = () => (JSON.parse(localStorage.getItem(STORAGE_KEY) ?? "null") as AppState).designs[0];
const shapes = () => savedDesign().elements.filter((e): e is ShapeElement => e.type === "shape");
const named = (name: string) => shapes().find((e) => e.name === name);
const viewport = () => document.querySelector(".canvas-viewport") as HTMLElement;
const ants = () => document.querySelector('[data-testid="marching-ants"]');

const shape = (name: string, kind: ShapeKind, x: number, y: number, w: number, h: number, fill: string): LabelElement =>
  ({
    id: name.toLowerCase(),
    type: "shape",
    name,
    shape: kind,
    x,
    y,
    width: w,
    height: h,
    rotation: 0,
    visible: true,
    fill,
    border: { style: "solid", width: 0.5, color: "#111827", radius: 0 },
  }) as LabelElement;

const seed = (elements: LabelElement[] = []) => {
  const design: LabelDesign = {
    id: "d1",
    name: "Vector",
    width: 100,
    height: 60,
    unit: "mm",
    background: "#ffffff",
    border: { style: "none", width: 0, color: "#000000", radius: 0 },
    fonts: [],
    elements,
  };
  const state: AppState = { version: 1, designs: [design], activeId: "d1", print: { startNumber: 1, count: 1, gap: 2 } };
  localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
};

/** The editor at 100%, where a millimetre is PX_PER_MM screen pixels from the label's corner. */
const setup = async (elements?: LabelElement[]) => {
  seed(elements);
  render(<App />);
  await userEvent.keyboard("{Control>}1{/Control}");
};

const at = (mm: number) => mm * PX_PER_MM;
const drag = (from: [number, number], to: [number, number], init: Record<string, unknown> = {}) => {
  fireEvent.pointerDown(viewport(), { button: 0, clientX: at(from[0]), clientY: at(from[1]) });
  fireEvent.pointerMove(window, { clientX: at((from[0] + to[0]) / 2), clientY: at((from[1] + to[1]) / 2), ...init });
  fireEvent.pointerMove(window, { clientX: at(to[0]), clientY: at(to[1]), ...init });
  fireEvent.pointerUp(window, { clientX: at(to[0]), clientY: at(to[1]) });
};

const vector = () => screen.getByRole("group", { name: "Vector tools" });
const tool = (name: string) => within(vector()).getByRole("button", { name: `${name} tool` });
const layerRow = (name: string) => within(screen.getByRole("list", { name: "Layers" })).getByRole("button", { name });
const optionsBar = () => screen.getByRole("toolbar", { name: /tool options$/ });
const openMenu = async (...path: (string | RegExp)[]) => {
  for (const name of path) await userEvent.click(await screen.findByRole("menuitem", { name }));
};

const CARD = shape("Card", "rectangle", 10, 10, 40, 30, "#fde68a");
const DISC = shape("Disc", "ellipse", 35, 25, 30, 30, "#93c5fd");
const outline = (d: LabelDesign, id: string) => readTarget(d, { kind: "shape", id })!;

/** Select Card and Disc together, with the Move tool. */
const pickBoth = async () => {
  await userEvent.click(layerRow("Card"));
  fireEvent.click(layerRow("Disc"), { ctrlKey: true });
};

describe("the Vector section of the tool strip", () => {
  it("has a tool for each shape, beside the Pen and path selection tools", async () => {
    await setup();
    const names = within(vector())
      .getAllByRole("button")
      .map((b) => b.getAttribute("aria-label"));
    expect(names).toEqual(["Rectangle tool", "Rounded rectangle tool", "Ellipse tool", "Line tool", "Polygon tool", "Shape tool", "Pen tool", "Path selection tool"]);
    // Nothing is pressed until one is picked; then exactly that one.
    expect(within(vector()).queryAllByRole("button", { pressed: true })).toHaveLength(0);
    await userEvent.click(tool("Ellipse"));
    expect(within(vector()).getAllByRole("button", { pressed: true }).map((b) => b.getAttribute("aria-label"))).toEqual(["Ellipse tool"]);
    // The options bar names the tool in use.
    expect(optionsBar()).toHaveTextContent(/^Ellipse/);
  });

  it("each draws its own live shape layer", async () => {
    await setup();
    await userEvent.click(tool("Rectangle"));
    drag([5, 5], [25, 20]);
    await waitFor(() => expect(shapes()).toHaveLength(1));
    expect(shapes()[0]).toMatchObject({ x: 5, y: 5, width: 20, height: 15 });
    expect(shapes()[0].shape ?? "rectangle").toBe("rectangle");
    expect(shapes()[0].border.radius).toBe(0);

    await userEvent.click(tool("Rounded rectangle"));
    drag([30, 5], [60, 20]);
    await waitFor(() => expect(named("Rounded rectangle")).toBeDefined());
    expect(named("Rounded rectangle")?.border.radius).toBe(3);

    await userEvent.click(tool("Ellipse"));
    drag([5, 30], [25, 50]);
    await waitFor(() => expect(named("Ellipse")?.shape).toBe("ellipse"));

    await userEvent.click(tool("Polygon"));
    drag([30, 30], [50, 50]);
    await waitFor(() => expect(named("Polygon")).toMatchObject({ shape: "polygon", sides: 6 }));

    // Back on Rectangle, corners are square again; the rounded tool remembers its radius.
    await userEvent.click(tool("Rectangle"));
    drag([65, 5], [85, 20]);
    await waitFor(() => expect(shapes()).toHaveLength(5));
    expect(shapes()[4].border.radius).toBe(0);
    await userEvent.click(tool("Rounded rectangle"));
    expect(tool("Rounded rectangle")).toHaveAttribute("aria-pressed", "true");
  });

  it("a rounded rectangle is live: its corner radius is still a setting", async () => {
    await setup();
    await userEvent.click(tool("Rounded rectangle"));
    drag([10, 10], [50, 40]);
    await waitFor(() => expect(named("Rounded rectangle")).toBeDefined());
    const corners = within(optionsBar()).getByLabelText(/^Corners/);
    fireEvent.change(corners, { target: { value: "8" } });
    await waitFor(() => expect(named("Rounded rectangle")?.border.radius).toBe(8));
    // Still a rectangle with a radius, not an outline of points.
    expect(named("Rounded rectangle")?.path).toBeUndefined();
  });

  it("the Line tool draws from where it is pressed to where it is let go, at any angle", async () => {
    await setup();
    await userEvent.click(tool("Line"));
    drag([10, 10], [40, 40]);
    await waitFor(() => expect(named("Line")).toBeDefined());
    const line = named("Line") as ShapeElement;
    expect(line.shape).toBe("line");
    expect(line.rotation).toBeCloseTo(45, 1);
    expect(line.width).toBeCloseTo(Math.hypot(30, 30), 1);
    // The box is centred on the line.
    expect(line.x + line.width / 2).toBeCloseTo(25, 1);
    expect(line.y + line.height / 2).toBeCloseTo(25, 1);
  });

  it("Shift holds a line to steps of 45°", async () => {
    await setup();
    await userEvent.click(tool("Line"));
    drag([10, 20], [50, 24], { shiftKey: true });
    await waitFor(() => expect(named("Line")).toBeDefined());
    expect(named("Line")?.rotation).toBe(0);
  });

  it("the custom slot keeps the other shapes, and remembers the last one drawn", async () => {
    await setup();
    fireEvent.contextMenu(tool("Shape").parentElement?.querySelector('[aria-label="Shape tool"]') as HTMLElement);
    await userEvent.click(await screen.findByRole("menuitemcheckbox", { name: "Heart" }));
    expect(screen.getByRole("button", { name: "Shape tool" })).toHaveAttribute("aria-pressed", "true");
    expect(screen.getByRole("button", { name: "Shape tool" })).toHaveAttribute("title", expect.stringMatching(/^Heart tool/));
    // Away to another shape tool and back: it is still the heart.
    await userEvent.click(tool("Ellipse"));
    expect(screen.getByRole("button", { name: "Shape tool" })).toHaveAttribute("title", expect.stringMatching(/^Heart tool/));
    await userEvent.click(screen.getByRole("button", { name: "Shape tool" }));
    drag([10, 10], [30, 30]);
    await waitFor(() => expect(named("Heart")?.shape).toBe("heart"));
  });
});

describe("combining shape layers", () => {
  it("is offered in the options bar once two shapes are selected, and leaves one layer with one outline", async () => {
    await setup([CARD, DISC]);
    await userEvent.click(layerRow("Card"));
    expect(within(optionsBar()).queryByRole("group", { name: "Combine shapes" })).toBeNull();
    fireEvent.click(layerRow("Disc"), { ctrlKey: true });
    const group = within(optionsBar()).getByRole("group", { name: "Combine shapes" });
    expect(within(group).getAllByRole("button").map((b) => b.getAttribute("aria-label")?.split(":")[0])).toEqual(["Unite", "Subtract front", "Intersect", "Exclude overlap"]);
    const before = savedDesign();

    await userEvent.click(within(group).getByRole("button", { name: /^Unite:/ }));
    await waitFor(() => expect(shapes()).toHaveLength(1));
    const result = shapes()[0];
    // The back shape stays, with its fill and stroke; the front one is gone.
    expect(result).toMatchObject({ id: "card", shape: "path", fill: "#fde68a", name: "Card" });
    expect(result.border).toMatchObject({ style: "solid", width: 0.5, color: "#111827" });
    expect(result.path?.subpaths).toHaveLength(1);
    expect(sameArea([outline(before, "card"), outline(before, "disc")], "combine", outline(savedDesign(), "card"))).toBe(true);
    // It is the selected layer, its outline on show for the path tools.
    expect(layerRow("Card").closest("[data-row-id]")?.getAttribute("aria-selected") ?? "true").toBe("true");
    expect(within(optionsBar()).queryByRole("group", { name: "Combine shapes" })).toBeNull();
  });

  it("is one undo step", async () => {
    await setup([CARD, DISC]);
    await pickBoth();
    await userEvent.click(within(optionsBar()).getByRole("button", { name: /^Intersect:/ }));
    await waitFor(() => expect(shapes()).toHaveLength(1));
    fireEvent.keyDown(document.body, { key: "z", code: "KeyZ", ctrlKey: true });
    await waitFor(() => expect(shapes().map((s) => [s.name, s.shape ?? "rectangle"])).toEqual([["Card", "rectangle"], ["Disc", "ellipse"]]));
  });

  it.each([
    ["Subtract front", "subtract", 1],
    ["Intersect", "intersect", 1],
    ["Exclude overlap", "exclude", 2],
  ] as const)("Layer ▸ Combine shapes ▸ %s", async (item, op, components) => {
    await setup([CARD, DISC]);
    const before = savedDesign();
    await pickBoth();
    await openMenu("Layer", "Combine shapes", item);
    await waitFor(() => expect(shapes()).toHaveLength(1));
    expect(shapes()[0].path?.subpaths).toHaveLength(components);
    expect(sameArea([outline(before, "card"), outline(before, "disc")], op, outline(savedDesign(), "card"))).toBe(true);
  });

  it("says so, and changes nothing, when nothing would be left", async () => {
    await setup([CARD, shape("Far", "ellipse", 75, 40, 10, 10, "#000000")]);
    await userEvent.click(layerRow("Card"));
    fireEvent.click(layerRow("Far"), { ctrlKey: true });
    await userEvent.click(within(optionsBar()).getByRole("button", { name: /^Intersect:/ }));
    expect(await screen.findByText(/nothing would be left/)).toBeInTheDocument();
    expect(shapes()).toHaveLength(2);
  });

  it("is in the layers' right-click menu too, and not offered for one shape", async () => {
    await setup([CARD, DISC]);
    await userEvent.click(layerRow("Card"));
    await userEvent.click(screen.getByRole("menuitem", { name: "Layer" }));
    expect(await screen.findByRole("menuitem", { name: "Combine shapes" })).toHaveAttribute("aria-disabled", "true");
    await userEvent.keyboard("{Escape}");
    fireEvent.click(layerRow("Disc"), { ctrlKey: true });
    fireEvent.contextMenu(layerRow("Disc"));
    await userEvent.click(await screen.findByRole("menuitem", { name: "Combine shapes" }));
    await userEvent.click(await screen.findByRole("menuitem", { name: "Unite" }));
    await waitFor(() => expect(shapes()).toHaveLength(1));
  });

  it("a combined shape is still a shape layer: restyled like any other, its path listed for the path tools", async () => {
    await setup([CARD, DISC]);
    await pickBoth();
    await userEvent.click(within(optionsBar()).getByRole("button", { name: /^Unite:/ }));
    await waitFor(() => expect(shapes()).toHaveLength(1));
    await userEvent.click(tool("Path selection"));
    // The layer's own outline is the active path.
    expect(await screen.findByRole("option", { name: "Card Shape Path" })).toBeInTheDocument();
    fireEvent.input(within(optionsBar()).getByLabelText("Fill"), { target: { value: "#00aa00" } });
    await waitFor(() => expect(shapes()[0].fill).toBe("#00aa00"));
    expect(shapes()[0].shape).toBe("path");
  });
});

describe("shapes and selections", () => {
  it("loads the selected shape layers as a selection", async () => {
    await setup([CARD, DISC]);
    await pickBoth();
    expect(ants()).toBeNull();
    await openMenu("Select", "Load from shape layers");
    await waitFor(() => expect(ants()).not.toBeNull());
    // The shapes themselves are untouched.
    expect(shapes().map((s) => s.shape ?? "rectangle")).toEqual(["rectangle", "ellipse"]);
  });

  it("makes a shape layer from the selection, with few anchors, and the selection gives way to it", async () => {
    await setup([DISC]);
    await userEvent.click(layerRow("Disc"));
    await userEvent.click(within(optionsBar()).getByRole("button", { name: "To selection" }));
    await waitFor(() => expect(ants()).not.toBeNull());
    await userEvent.click(within(optionsBar()).getByRole("button", { name: "From selection" }));
    await waitFor(() => expect(shapes()).toHaveLength(2));
    expect(ants()).toBeNull();
    const made = shapes().find((s) => s.id !== "disc") as ShapeElement;
    expect(made.shape).toBe("path");
    // A circle comes back as a handful of curves, not a point for every pixel step.
    expect(made.path?.subpaths).toHaveLength(1);
    expect(made.path?.subpaths[0].points.length).toBeLessThanOrEqual(12);
    // …in the same place, the same size (to within the selection's pixels).
    expect(made.x).toBeCloseTo(35, 0);
    expect(made.y).toBeCloseTo(25, 0);
    expect(made.width).toBeCloseTo(30, 0);
    expect(made.height).toBeCloseTo(30, 0);
  });

  it("offers neither without something to work on", async () => {
    await setup([CARD]);
    await userEvent.click(screen.getByRole("menuitem", { name: "Select" }));
    expect(await screen.findByRole("menuitem", { name: "Load from shape layers" })).toHaveAttribute("aria-disabled", "true");
    expect(screen.getByRole("menuitem", { name: "Make shape layer from selection" })).toHaveAttribute("aria-disabled", "true");
  });
});
