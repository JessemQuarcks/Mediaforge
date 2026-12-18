import { describe, expect, it, vi } from "vitest";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import App from "./App";
import { STORAGE_KEY } from "./lib/storage";
import type { Pixels } from "./lib/filters/noise";
import type { AppState, LabelDesign, ShapeElement } from "./types";

/**
 * Image ▸ Image Trace…, end to end: from the menu, through the dialog, to
 * shape layers (or paths) on the design — and back with one undo. jsdom has
 * no canvas to read a layer's pixels from, so those are handed over here;
 * the trace itself is real.
 */

vi.setConfig({ testTimeout: 30_000 });

/** A black square on white with a white hole in it, 100 × 50: the picture the "logo" layer holds. */
const pixels = (): Pixels => {
  const w = 100;
  const h = 50;
  const data = new Uint8ClampedArray(w * h * 4).fill(255);
  for (let y = 10; y < 40; y += 1) {
    for (let x = 20; x < 50; x += 1) {
      if (x >= 30 && x < 40 && y >= 20 && y < 30) continue;
      data.set([0, 0, 0, 255], (y * w + x) * 4);
    }
  }
  return { width: w, height: h, data };
};

vi.mock("./lib/trace/apply", async (importOriginal) => {
  const actual = await importOriginal<typeof import("./lib/trace/apply")>();
  return { ...actual, traceSource: vi.fn(async () => pixels()) };
});

const saved = () => JSON.parse(localStorage.getItem(STORAGE_KEY) ?? "null") as AppState | null;
const doc = () => saved()?.designs[0];
const names = () => doc()?.elements.map((e) => e.name);

const seed = () => {
  const design: LabelDesign = {
    id: "d1",
    name: "Seeded",
    width: 100,
    height: 50,
    unit: "mm",
    background: "#ffffff",
    border: { style: "none", width: 0, color: "#000000", radius: 0 },
    fonts: [],
    elements: [
      { id: "logo", type: "image", name: "Logo", x: 10, y: 5, width: 80, height: 40, rotation: 0, visible: true, src: "data:image/png;base64,iVBORw0KGgo=", fit: "fill" },
      { id: "title", type: "shape", name: "Box", x: 0, y: 0, width: 5, height: 5, rotation: 0, visible: true, fill: "#336699", border: { style: "none", width: 0, color: "#000000", radius: 0 } },
    ],
  } as LabelDesign;
  localStorage.setItem(STORAGE_KEY, JSON.stringify({ version: 1, designs: [design], activeId: "d1", print: { startNumber: 1, count: 1, gap: 4 } }));
};

const layerRow = (name: string) => within(screen.getByRole("list", { name: "Layers" })).getByRole("button", { name });
const openTrace = async () => {
  await userEvent.click(layerRow("Logo"));
  await userEvent.click(screen.getByRole("menuitem", { name: "Image" }));
  await userEvent.click(screen.getByRole("menuitem", { name: "Image Trace…" }));
  const dialog = await screen.findByRole("dialog", { name: "Image Trace — Logo" });
  await waitFor(() => expect(within(dialog).getByTestId("trace-stats")).toHaveTextContent(/anchor points/));
  return dialog;
};

describe("Image Trace", () => {
  it("is offered for pictures and pixel layers only", async () => {
    seed();
    render(<App />);
    await userEvent.click(layerRow("Box"));
    await userEvent.click(screen.getByRole("menuitem", { name: "Image" }));
    expect(screen.getByRole("menuitem", { name: "Image Trace…" })).toHaveAttribute("aria-disabled", "true");
  });

  it("turns a picture into an editable shape layer, hiding the original, as one undo step", async () => {
    seed();
    render(<App />);
    const dialog = await openTrace();
    expect(within(dialog).getByTestId("trace-stats")).toHaveTextContent(/^1 colour · 2 paths/);
    await userEvent.click(within(dialog).getByRole("button", { name: "Trace" }));

    await waitFor(() => expect(names()).toEqual(["Logo", "Logo trace", "Box"]));
    expect(screen.queryByRole("dialog", { name: "Image Trace — Logo" })).toBeNull();
    expect(doc()?.elements[0].visible).toBe(false);
    const shape = doc()?.elements[1] as ShapeElement;
    // A real vector shape: black fill, the square and its hole, in a box drawn tightly round it.
    expect(shape).toMatchObject({ type: "shape", shape: "path", fill: "#000000", visible: true });
    expect(shape.path?.subpaths.map((sp) => sp.op)).toEqual(["combine", "subtract"]);
    expect(shape.path?.subpaths[0].points).toHaveLength(4);
    // The picture's 100 px lie over the layer's 80 mm: the square at 20–50 px is 16–40 mm in, from x = 10.
    expect(shape.x).toBeCloseTo(26, 0);
    expect(shape.width).toBeCloseTo(24, 0);
    expect(shape.y).toBeCloseTo(13, 0);
    expect(shape.height).toBeCloseTo(24, 0);
    // It is the selected layer, with a fill to change like any shape's.
    expect(screen.getByRole("tab", { name: "Fill" })).toBeInTheDocument();
    expect(await screen.findByText(/Traced into 1 shape layer/)).toBeInTheDocument();

    await userEvent.keyboard("{Control>}z{/Control}");
    await waitFor(() => expect(names()).toEqual(["Logo", "Box"]));
    expect(doc()?.elements[0].visible).toBe(true);
  });

  it("makes one layer per colour, in a group, and can replace the original", async () => {
    seed();
    render(<App />);
    const dialog = await openTrace();
    await userEvent.selectOptions(within(dialog).getByLabelText("Preset"), "colors3");
    await waitFor(() => expect(within(dialog).getByTestId("trace-stats")).toHaveTextContent(/^2 colours/));
    await userEvent.click(within(dialog).getByRole("switch", { name: /Keep the original/ }));
    await userEvent.click(within(dialog).getByRole("button", { name: "Trace" }));

    await waitFor(() => expect(names()).toEqual(["Logo #FFFFFF", "Logo #000000", "Box"]));
    expect(doc()?.groups).toMatchObject([{ name: "Logo trace" }]);
    const group = doc()?.groups?.[0].id;
    expect(doc()?.elements.slice(0, 2).every((e) => e.groupId === group)).toBe(true);
    // Stacked: the paper is one plain rectangle under the square, not a sheet with the square cut out.
    expect((doc()?.elements[0] as ShapeElement).path?.subpaths).toHaveLength(1);
    expect((doc()?.elements[1] as ShapeElement).path?.subpaths.map((sp) => sp.op)).toEqual(["combine", "subtract"]);
  });

  it("can give paths instead, leaving the picture as it is", async () => {
    seed();
    render(<App />);
    const dialog = await openTrace();
    await userEvent.click(within(dialog).getByRole("button", { name: "Paths" }));
    await userEvent.click(within(dialog).getByRole("button", { name: "Trace" }));
    await waitFor(() => expect(doc()?.paths?.map((p) => p.name)).toEqual(["Logo trace"]));
    expect(names()).toEqual(["Logo", "Box"]);
    expect(doc()?.elements[0].visible).toBe(true);
    // In label millimetres: the square's left edge is 26 mm in.
    const xs = doc()?.paths?.[0].path.subpaths[0].points.map((p) => p.x) ?? [];
    expect(Math.min(...xs)).toBeCloseTo(26, 0);
  });
});
