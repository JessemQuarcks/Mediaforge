import { describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import App from "./App";
import { STORAGE_KEY } from "./lib/storage";
import { PX_PER_MM } from "./lib/units";
import type { AppState, GradientLine, LabelDesign } from "./types";

/**
 * The Gradient tool and the Gradient window, end to end. jsdom has no 2D
 * canvas, so the pixels each gradient writes are caught on their way to PNG.
 */

const hoisted = vi.hoisted(() => ({ encoded: [] as { width: number; height: number; data: Uint8ClampedArray }[] }));

vi.mock("./lib/selection/pixels", async (importOriginal) => {
  const actual = await importOriginal<typeof import("./lib/selection/pixels")>();
  return {
    ...actual,
    encodeRgbaPng: (img: { width: number; height: number; data: Uint8ClampedArray }) => {
      hoisted.encoded.push({ width: img.width, height: img.height, data: new Uint8ClampedArray(img.data) });
      return actual.encodeRgbaPng(img);
    },
  };
});

const PX_W = 40;
const PX_H = 20;

type SavedEl = { id: string; type: string; name: string; src?: string; opacity?: number; mask?: object; layerStyle?: { blendMode?: string }; adjustment?: { kind: string; style: string; reverse: boolean; line?: GradientLine; gradient: { stops: { color: string }[] } } };
const saved = () => JSON.parse(localStorage.getItem(STORAGE_KEY) ?? "null") as AppState | null;
const els = () => (saved()?.designs[0].elements ?? []) as unknown as SavedEl[];
const fills = () => els().filter((e) => e.adjustment?.kind === "gradientFill");
const viewport = () => document.querySelector(".canvas-viewport") as HTMLElement;
const ants = () => document.querySelector('[data-testid="marching-ants"]');
const toolButton = (label: string) => screen.getByRole("button", { name: `${label} tool` });
const lastPaint = () => [...hoisted.encoded].reverse().find((img) => img.width === PX_W && img.height === PX_H);
const pixel = (x: number, y: number) => {
  const img = lastPaint()!;
  return Array.from(img.data.slice((y * img.width + x) * 4, (y * img.width + x) * 4 + 4));
};
const standIn = () => document.querySelector('[data-fill-layer]');
const gradientLine = () => document.querySelector("[data-gradient-line]");

const seed = () => {
  const design: LabelDesign = {
    id: "d1",
    name: "Seeded",
    width: 20,
    height: 10,
    unit: "mm",
    background: "#ffffff",
    border: { style: "none", width: 0, color: "#000000", radius: 0 },
    fonts: [],
    elements: [{ id: "paint", type: "raster", name: "Paint", x: 0, y: 0, width: 20, height: 10, rotation: 0, visible: true, src: "", pxWidth: PX_W, pxHeight: PX_H }],
  };
  const state: AppState = { version: 1, designs: [design], activeId: "d1", print: { startNumber: 1, count: 1, gap: 2 } };
  localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
};

const at = (mm: number) => mm * PX_PER_MM;
const press = (p: [number, number]) => fireEvent.pointerDown(viewport(), { button: 0, clientX: at(p[0]), clientY: at(p[1]) });
const move = (p: [number, number], init: object = {}) => fireEvent.pointerMove(window, { clientX: at(p[0]), clientY: at(p[1]), ...init });
const release = (p: [number, number]) => fireEvent.pointerUp(window, { clientX: at(p[0]), clientY: at(p[1]) });
const drag = (from: [number, number], to: [number, number]) => {
  press(from);
  move([(from[0] + to[0]) / 2, (from[1] + to[1]) / 2]);
  move(to);
  release(to);
};

const openMenu = async (...path: (string | RegExp)[]) => {
  for (const name of path) await userEvent.click(await screen.findByRole("menuitem", { name }));
};

const setup = async () => {
  hoisted.encoded.length = 0;
  seed();
  render(<App />);
  await userEvent.keyboard("{Control>}1{/Control}");
  const layers = screen.getByRole("list", { name: "Layers" });
  await userEvent.click(within(layers).getByRole("button", { name: "Paint" }));
  await userEvent.keyboard("g");
  expect(toolButton("Gradient")).toHaveAttribute("aria-pressed", "true");
};

const selectLeftHalf = async () => {
  await userEvent.keyboard("m");
  drag([0, 0], [10, 10]);
  await waitFor(() => expect(ants()).not.toBeNull());
  await userEvent.keyboard("g");
};

const optionsBar = () => screen.getByRole("toolbar", { name: /Gradient tool options/i });
const gradientWindow = () => screen.getByRole("dialog", { name: "Gradient fill" });

describe("the Gradient tool", { timeout: 20_000 }, () => {
  it("lays a gradient where it is dragged: from the press to the release, onto the selected pixel layer", async () => {
    await setup();
    drag([0, 5], [20, 5]);
    await waitFor(() => expect(lastPaint()).toBeDefined());
    // Black where the drag began, white where it ended, grey half-way.
    expect(pixel(0, 10)[0]).toBeLessThan(8);
    expect(pixel(39, 10)[0]).toBeGreaterThan(247);
    expect(Math.abs(pixel(20, 10)[0] - 128)).toBeLessThan(6);
    expect(pixel(20, 0)[3]).toBe(255);
    await waitFor(() => expect(els().find((e) => e.name === "Paint")?.src).toMatch(/^data:image\/png/));
    // Pixels, not a layer: nothing was added.
    expect(els()).toHaveLength(1);
  });

  it("shows the fill while it is dragged, and writes nothing until the button is let go", async () => {
    await setup();
    press([2, 5]);
    expect(standIn()).toBeNull();
    move([10, 5]);
    await waitFor(() => expect(standIn()).not.toBeNull());
    expect(gradientLine()).not.toBeNull();
    const end = () => Number(gradientLine()?.querySelector('[data-gradient-handle="b"]')?.getAttribute("cx"));
    expect(end()).toBeCloseTo(at(10));
    move([18, 5]);
    // It follows the pointer.
    await waitFor(() => expect(end()).toBeCloseTo(at(18)));
    expect(standIn()).not.toBeNull();
    expect(lastPaint()).toBeUndefined();
    release([18, 5]);
    await waitFor(() => expect(lastPaint()).toBeDefined());
    await waitFor(() => expect(standIn()).toBeNull());
    expect(gradientLine()).toBeNull();
  });

  it("is abandoned with Esc, and a click without a drag lays nothing", async () => {
    await setup();
    press([2, 5]);
    move([15, 5]);
    await waitFor(() => expect(standIn()).not.toBeNull());
    fireEvent.keyDown(window, { key: "Escape" });
    await waitFor(() => expect(standIn()).toBeNull());
    release([15, 5]);
    press([5, 5]);
    release([5, 5]);
    await new Promise((r) => setTimeout(r, 50));
    expect(lastPaint()).toBeUndefined();
    expect(els().find((e) => e.name === "Paint")?.src ?? "").toBe("");
  });

  it("stays inside the selection", async () => {
    await setup();
    await selectLeftHalf();
    drag([0, 5], [20, 5]);
    await waitFor(() => expect(lastPaint()).toBeDefined());
    expect(pixel(5, 5)[3]).toBe(255);
    expect(pixel(35, 5)[3]).toBe(0);
  });

  it("keeps Shift-drags to 45° steps", async () => {
    await setup();
    press([2, 2]);
    move([10, 3], { shiftKey: true });
    move([18, 4], { shiftKey: true });
    release([18, 4]);
    await waitFor(() => expect(lastPaint()).toBeDefined());
    // A level line: every row is the same.
    expect(pixel(20, 2)).toEqual(pixel(20, 17));
  });

  it("has style, reverse, blend mode and opacity in the options bar", async () => {
    await setup();
    await userEvent.selectOptions(screen.getByLabelText("Style"), "radial");
    await userEvent.click(screen.getByRole("switch", { name: "Reverse" }));
    fireEvent.change(screen.getByLabelText("Opacity"), { target: { value: "50" } });
    fireEvent.blur(screen.getByLabelText("Opacity"));
    expect((screen.getByLabelText("Mode") as HTMLSelectElement).value).toBe("normal");
    drag([10, 5], [20, 5]);
    await waitFor(() => expect(lastPaint()).toBeDefined());
    // Radial and reversed: white at the press, black as far out as the release; at half strength.
    expect(pixel(20, 10)[0]).toBeGreaterThan(240);
    expect(pixel(39, 10)[0]).toBeLessThan(15);
    expect(pixel(20, 10)[3]).toBe(128);
  });
});

describe("an editable gradient fill layer", { timeout: 20_000 }, () => {
  it("is what a drag leaves with Editable fill layer on, masked to the selection", async () => {
    await setup();
    await selectLeftHalf();
    await userEvent.click(screen.getByRole("switch", { name: "Editable fill layer" }));
    drag([2, 5], [18, 5]);
    await waitFor(() => expect(fills()).toHaveLength(1));
    const layer = fills()[0];
    expect(layer.name).toBe("Gradient");
    expect(layer.adjustment?.line).toEqual({ x1: 0.1, y1: 0.5, x2: 0.9, y2: 0.5 });
    expect(layer.mask).toBeDefined();
    // The selection became the layer's mask.
    await waitFor(() => expect(ants()).toBeNull());
    // No pixels were painted.
    expect(els().find((e) => e.name === "Paint")?.src ?? "").toBe("");
  });

  it("is re-laid by dragging again, moved by an end, and each drag is one undo step", async () => {
    await setup();
    await userEvent.click(screen.getByRole("switch", { name: "Editable fill layer" }));
    drag([2, 5], [18, 5]);
    await waitFor(() => expect(fills()).toHaveLength(1));
    // The new layer is selected: its line is shown, and the options bar edits it.
    await waitFor(() => expect(gradientLine()).not.toBeNull());
    expect(screen.getByText("Editing: Gradient")).toBeInTheDocument();

    drag([4, 2], [4, 8]);
    await waitFor(() => expect(fills()[0].adjustment?.line).toEqual({ x1: 0.2, y1: 0.2, x2: 0.2, y2: 0.8 }));
    expect(fills()).toHaveLength(1);

    // Drag the far end alone: the start stays where it was.
    drag([4, 8], [16, 8]);
    await waitFor(() => expect(fills()[0].adjustment?.line).toEqual({ x1: 0.2, y1: 0.2, x2: 0.8, y2: 0.8 }));

    await userEvent.selectOptions(within(optionsBar()).getByLabelText("Style"), "diamond");
    await waitFor(() => expect(fills()[0].adjustment?.style).toBe("diamond"));

    // Out of the list, so the keys go to the editor.
    (document.activeElement as HTMLElement).blur();
    await userEvent.keyboard("{Control>}z{/Control}");
    await waitFor(() => expect(fills()[0].adjustment?.style).toBe("linear"));
    await userEvent.keyboard("{Control>}z{/Control}");
    await waitFor(() => expect(fills()[0].adjustment?.line).toEqual({ x1: 0.2, y1: 0.2, x2: 0.2, y2: 0.8 }));
  });

  it("carries the tool's blend mode and opacity", async () => {
    await setup();
    await userEvent.click(screen.getByRole("switch", { name: "Editable fill layer" }));
    await userEvent.selectOptions(screen.getByLabelText("Mode"), "multiply");
    fireEvent.change(screen.getByLabelText("Opacity"), { target: { value: "60" } });
    fireEvent.blur(screen.getByLabelText("Opacity"));
    drag([2, 5], [18, 5]);
    await waitFor(() => expect(fills()).toHaveLength(1));
    expect(fills()[0]).toMatchObject({ opacity: 60, layerStyle: { blendMode: "multiply" } });
  });
});

describe("the Gradient window", { timeout: 20_000 }, () => {
  const newGradientFill = async () => {
    hoisted.encoded.length = 0;
    seed();
    render(<App />);
    await userEvent.keyboard("{Control>}1{/Control}");
    await openMenu("Layer", "New fill layer", "Gradient…");
    await waitFor(() => expect(fills()).toHaveLength(1));
    return gradientWindow();
  };

  it("opens when a gradient fill layer is made, with the Gradient tool ready to drag", async () => {
    const win = await newGradientFill();
    expect(toolButton("Gradient")).toHaveAttribute("aria-pressed", "true");
    // Simple to begin with: swatches, style, reverse. The stop editor is folded away.
    expect(within(win).getByRole("group", { name: "Gradients" })).toBeInTheDocument();
    expect(within(win).getByRole("group", { name: "Style" })).toBeInTheDocument();
    expect(within(win).queryByLabelText("Gradient preset")).toBeNull();
    // Not dragged yet: it is fitted to the layer by angle and scale.
    expect(within(win).getByLabelText("Angle")).toBeInTheDocument();

    await userEvent.click(within(win).getByRole("button", { name: "Sunset" }));
    await userEvent.click(within(win).getByRole("button", { name: "Radial" }));
    await waitFor(() => expect(fills()[0].adjustment).toMatchObject({ style: "radial" }));
    expect(fills()[0].adjustment?.gradient.stops).toHaveLength(4);

    await userEvent.click(within(win).getByRole("button", { name: /Edit colours and stops/ }));
    expect(within(win).getByLabelText("Gradient preset")).toBeInTheDocument();
  });

  it("lets the canvas be dragged while it is open; then angle and scale give way to the line", async () => {
    const win = await newGradientFill();
    drag([2, 5], [18, 5]);
    await waitFor(() => expect(fills()[0].adjustment?.line).toEqual({ x1: 0.1, y1: 0.5, x2: 0.9, y2: 0.5 }));
    expect(within(win).queryByLabelText("Angle")).toBeNull();
    await userEvent.click(within(win).getByRole("button", { name: "Fit to layer" }));
    await waitFor(() => expect(fills()[0].adjustment?.line).toBeUndefined());
    expect(within(win).getByLabelText("Angle")).toBeInTheDocument();
  });

  it("OK keeps the layer and goes back to the tool in use before", async () => {
    const win = await newGradientFill();
    await userEvent.click(within(win).getByRole("button", { name: "OK" }));
    expect(screen.queryByRole("dialog", { name: "Gradient fill" })).toBeNull();
    expect(fills()).toHaveLength(1);
    expect(toolButton("Move")).toHaveAttribute("aria-pressed", "true");
  });

  it("Cancel takes the new layer away again", async () => {
    const win = await newGradientFill();
    await userEvent.click(within(win).getByRole("button", { name: "Cancel" }));
    await waitFor(() => expect(fills()).toHaveLength(0));
    expect(screen.queryByRole("dialog", { name: "Gradient fill" })).toBeNull();
    expect(toolButton("Move")).toHaveAttribute("aria-pressed", "true");
  });

  it("opens from the tool's gradient swatch for the tool's own gradient", async () => {
    await setup();
    await userEvent.click(screen.getByRole("button", { name: "Choose a gradient" }));
    const win = screen.getByRole("dialog", { name: "Gradient" });
    // The tool's gradient has no layer to be fitted to, and nothing to cancel.
    expect(within(win).queryByLabelText("Angle")).toBeNull();
    expect(within(win).queryByRole("button", { name: "OK" })).toBeNull();
    await userEvent.click(within(win).getByRole("button", { name: "Violet, orange" }));
    await userEvent.click(within(win).getByRole("button", { name: "Close the Gradient window" }));
    drag([0, 5], [20, 5]);
    await waitFor(() => expect(lastPaint()).toBeDefined());
    // Violet (#2f1b6b) where the drag began.
    const [r, g, b] = pixel(0, 10);
    expect(Math.abs(r - 47) + Math.abs(g - 27) + Math.abs(b - 107)).toBeLessThan(10);
  });
});
