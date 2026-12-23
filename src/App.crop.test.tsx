import { describe, expect, it } from "vitest";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import App from "./App";
import { STORAGE_KEY } from "./lib/storage";
import { PX_PER_MM } from "./lib/units";
import type { AppState, LabelDesign, LabelElement } from "./types";

/**
 * The Crop tool on the canvas, through the real editor: the box and its
 * handles, ratios, the thirds while dragging, Straighten, cropping without
 * deleting (and Reveal All), deleting what is outside, and guides, the
 * selection and undo keeping up. (What deleting does to a layer's pixels is
 * covered on pixels by lib/crop/canvasCrop.test.ts — jsdom has no canvas.)
 */

const saved = () => (JSON.parse(localStorage.getItem(STORAGE_KEY) ?? "null") as AppState | null)?.designs[0];
const el = (name: string) => saved()?.elements.find((e) => e.name === name);
const viewport = () => document.querySelector(".canvas-viewport") as HTMLElement;
const ants = () => document.querySelector('[data-testid="marching-ants"]');
const at = (mm: number) => mm * PX_PER_MM;

const box = (name: string, x: number, y: number, extra: Partial<LabelElement> = {}): LabelElement =>
  ({
    id: name.toLowerCase(),
    type: "shape",
    name,
    x,
    y,
    width: 20,
    height: 10,
    rotation: 0,
    visible: true,
    fill: "#ff0000",
    border: { style: "none", width: 0, color: "#000000", radius: 0 },
    ...extra,
  }) as LabelElement;

const seed = (extra: Partial<LabelDesign> = {}) => {
  const design: LabelDesign = {
    id: "d1",
    name: "Seeded",
    width: 100,
    height: 60,
    unit: "mm",
    background: "#ffffff",
    border: { style: "none", width: 0, color: "#000000", radius: 0 },
    fonts: [],
    elements: [box("Left", 10, 10), box("Right", 70, 40)],
    guides: [
      { id: "gv", orientation: "vertical", position: 30 },
      { id: "gh", orientation: "horizontal", position: 45 },
    ],
    ...extra,
  };
  const state: AppState = { version: 1, designs: [design], activeId: "d1", print: { startNumber: 1, count: 1, gap: 2 } };
  localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
};

/** The editor at 100% (1 mm is PX_PER_MM px from the label's corner) with the Crop tool picked. */
const setup = async (extra?: Partial<LabelDesign>) => {
  seed(extra);
  render(<App />);
  await userEvent.keyboard("{Control>}1{/Control}");
  await userEvent.keyboard("c");
};

const cropBox = () => screen.getByRole("group", { name: "Crop canvas" });
/** The crop box, in label mm: x, y, width, height. */
const boxMm = () => (cropBox().getAttribute("data-crop-box") ?? "").split(",").map(Number);
const handle = (key: string) => within(cropBox()).getByRole("button", { name: `Crop handle ${key}` });
const options = () => screen.getByRole("toolbar", { name: "Crop tool options" });
const option = (name: string | RegExp) => within(options()).getByRole("button", { name });

/** Drag a handle by (dx, dy) mm. */
const dragHandle = (key: string, dx: number, dy = 0, init: Record<string, unknown> = {}) => {
  fireEvent.pointerDown(handle(key), { button: 0, clientX: 500, clientY: 500, ...init });
  fireEvent.pointerMove(window, { clientX: 500 + at(dx) / 2, clientY: 500 + at(dy) / 2, ...init });
  fireEvent.pointerMove(window, { clientX: 500 + at(dx), clientY: 500 + at(dy), ...init });
  fireEvent.pointerUp(window, { clientX: 500 + at(dx), clientY: 500 + at(dy) });
};

/** Drag on the canvas between two label points, mm. */
const drag = (from: [number, number], to: [number, number], init: Record<string, unknown> = {}) => {
  fireEvent.pointerDown(viewport(), { button: 0, clientX: at(from[0]), clientY: at(from[1]), ...init });
  fireEvent.pointerMove(window, { clientX: at((from[0] + to[0]) / 2), clientY: at((from[1] + to[1]) / 2), ...init });
  fireEvent.pointerMove(window, { clientX: at(to[0]), clientY: at(to[1]), ...init });
  fireEvent.pointerUp(window, { clientX: at(to[0]), clientY: at(to[1]) });
};

const setRatio = async (label: string) => userEvent.selectOptions(within(options()).getByRole("combobox", { name: "Ratio" }), label);

describe("Crop tool: the box", () => {
  it("starts round the whole label, with eight handles, and nothing to apply", async () => {
    await setup();
    expect(boxMm()).toEqual([0, 0, 100, 60]);
    for (const key of ["nw", "n", "ne", "e", "se", "s", "sw", "w"]) expect(handle(key)).toBeInTheDocument();
    expect(option(/Apply/)).toBeDisabled();
    // Layers can't be picked by accident while cropping.
    expect(screen.queryByRole("button", { name: "Select Left" })).toBeNull();
  });

  it("crops with the handles and Enter: the label shrinks and everything keeps its place in the picture", async () => {
    await setup();
    dragHandle("e", -40);
    dragHandle("w", 5);
    dragHandle("n", 0, 5);
    expect(boxMm()).toEqual([5, 5, 55, 55]);
    expect(option(/Apply/)).toBeEnabled();
    await userEvent.keyboard("{Enter}");

    await waitFor(() => expect(saved()?.width).toBe(55));
    expect(saved()?.height).toBe(55);
    expect(el("Left")).toMatchObject({ x: 5, y: 5, width: 20, height: 10 });
    // Nothing is deleted: the layer the crop left out is still there, off the right edge.
    expect(el("Right")).toMatchObject({ x: 65, y: 35 });
    // Guides moved with the picture.
    expect(saved()?.guides?.map((g) => g.position)).toEqual([25, 40]);
    // The box is back round the (new) label.
    expect(boxMm()).toEqual([0, 0, 55, 55]);

    // One undo step.
    await userEvent.keyboard("{Control>}z{/Control}");
    await waitFor(() => expect(saved()?.width).toBe(100));
    expect(el("Left")).toMatchObject({ x: 10, y: 10 });
    expect(saved()?.guides?.map((g) => g.position)).toEqual([30, 45]);
  });

  it("shows the rule of thirds only while the box is being dragged", async () => {
    await setup();
    expect(screen.queryByTestId("crop-thirds")).toBeNull();
    fireEvent.pointerDown(handle("e"), { button: 0, clientX: 500, clientY: 500 });
    fireEvent.pointerMove(window, { clientX: 500 - at(20), clientY: 500 });
    expect(within(cropBox()).getByTestId("crop-thirds")).toBeInTheDocument();
    fireEvent.pointerUp(window, { clientX: 500 - at(20), clientY: 500 });
    expect(screen.queryByTestId("crop-thirds")).toBeNull();
  });

  it("drags out a new box, slides it from inside, and never leaves the label", async () => {
    await setup();
    drag([20, 10], [60, 40]);
    expect(boxMm()).toEqual([20, 10, 40, 30]);
    // From inside, a drag slides it…
    drag([40, 25], [50, 30]);
    expect(boxMm()).toEqual([30, 15, 40, 30]);
    // …and it stops at the label's edge.
    drag([50, 30], [150, 30]);
    expect(boxMm()).toEqual([60, 15, 40, 30]);
    // A handle can't be dragged off the label either.
    dragHandle("s", 0, 200);
    expect(boxMm()).toEqual([60, 15, 40, 45]);
    expect(within(cropBox()).getByTestId("crop-size")).toHaveTextContent("40 × 45 mm");
  });

  it("Esc resets the box; leaving the tool drops the crop instead of applying it", async () => {
    await setup();
    dragHandle("e", -40);
    await userEvent.keyboard("{Escape}");
    expect(boxMm()).toEqual([0, 0, 100, 60]);

    dragHandle("e", -40);
    await userEvent.keyboard("v");
    expect(screen.queryByRole("group", { name: "Crop canvas" })).toBeNull();
    expect(screen.getByText(/crop was not applied/i)).toBeInTheDocument();
    await userEvent.keyboard("c");
    expect(boxMm()).toEqual([0, 0, 100, 60]);
    expect(saved()?.updatedAt).toBeUndefined();
  });

  it("applies on a double-click inside the box", async () => {
    await setup();
    dragHandle("e", -50);
    for (let i = 0; i < 2; i += 1) {
      fireEvent.pointerDown(viewport(), { button: 0, clientX: at(20), clientY: at(20) });
      fireEvent.pointerUp(window, { clientX: at(20), clientY: at(20) });
    }
    await waitFor(() => expect(saved()?.width).toBe(50));
  });
});

describe("Crop tool: ratios", () => {
  it("a preset reshapes the box and the handles keep it", async () => {
    await setup();
    await setRatio("1 : 1 (Square)");
    expect(boxMm()).toEqual([20, 0, 60, 60]);
    dragHandle("se", -30, -5);
    const [, , w, h] = boxMm();
    expect(w).toBeCloseTo(h);
    expect(w).toBeCloseTo(55);
    // An edge handle grows the box evenly about its middle.
    dragHandle("e", -15);
    const [x, y, w2, h2] = boxMm();
    expect(w2).toBeCloseTo(h2);
    expect(w2).toBeCloseTo(40);
    expect([x, y]).toEqual([20, 7.5]);
  });

  it("swaps a ratio onto its side, and takes a custom one", async () => {
    await setup();
    await setRatio("2 : 3 (4 : 6)");
    let [, , w, h] = boxMm();
    expect(w / h).toBeCloseTo(2 / 3);
    await userEvent.click(option("Swap width and height"));
    [, , w, h] = boxMm();
    expect(w / h).toBeCloseTo(3 / 2);

    await setRatio("Custom…");
    const width = within(options()).getByRole("spinbutton", { name: "W" });
    await userEvent.clear(width);
    await userEvent.type(width, "5{Enter}");
    const height = within(options()).getByRole("spinbutton", { name: "H" });
    await userEvent.clear(height);
    await userEvent.type(height, "1{Enter}");
    [, , w, h] = boxMm();
    expect(w / h).toBeCloseTo(5);
  });

  it("a new box is drawn to the ratio", async () => {
    await setup();
    await setRatio("16 : 9");
    // Picking a ratio reshapes the box; Reset puts it back, so the next drag draws a new one.
    await userEvent.click(option("Reset"));
    drag([10, 10], [58, 12]);
    const [x, y, w, h] = boxMm();
    expect([x, y]).toEqual([10, 10]);
    expect(w / h).toBeCloseTo(16 / 9);
  });
});

describe("Crop tool: straighten", () => {
  it("a line drawn along something tilted turns the picture and re-crops inside it", async () => {
    await setup();
    await userEvent.click(option("Straighten"));
    expect(option("Straighten")).toHaveAttribute("aria-pressed", "true");
    // A line falling 10° to the right.
    drag([20, 20], [70, 20 + 50 * Math.tan((10 * Math.PI) / 180)]);
    expect(option("Straighten")).toHaveAttribute("aria-pressed", "false");
    const [x, y, w, h] = boxMm();
    // Smaller, the same shape, still centred on the label.
    expect(w).toBeLessThan(100);
    expect(w / h).toBeCloseTo(100 / 60, 2);
    expect(x + w / 2).toBeCloseTo(50, 1);
    expect(y + h / 2).toBeCloseTo(30, 1);
    // The picture is shown turned.
    expect((document.querySelector("[data-crop-stage]") as HTMLElement).style.transform).toMatch(/^rotate\(-10(\.\d+)?deg\)$/);

    await userEvent.keyboard("{Enter}");
    await waitFor(() => expect(saved()?.width).toBeCloseTo(w, 2));
    expect(el("Left")?.rotation).toBeCloseTo(-10, 1);
    expect(el("Right")?.rotation).toBeCloseTo(-10, 1);
    // Sizes are untouched; only place and angle change.
    expect(el("Left")).toMatchObject({ width: 20, height: 10 });
    // Guides stay level.
    expect(saved()?.guides?.map((g) => g.orientation)).toEqual(["vertical", "horizontal"]);
  });

  it("Ctrl-drag straightens without arming the button; the Angle field sets it exactly and 0 undoes it", async () => {
    await setup();
    drag([20, 20], [70, 20 - 50 * Math.tan((5 * Math.PI) / 180)], { ctrlKey: true });
    const angle = within(options()).getByRole("spinbutton", { name: "Angle" }) as HTMLInputElement;
    expect(Number(angle.value)).toBeCloseTo(5, 1);
    expect(boxMm()[2]).toBeLessThan(100);

    await userEvent.clear(angle);
    await userEvent.type(angle, "0{Enter}");
    expect(boxMm()).toEqual([0, 0, 100, 60]);
    expect(option(/Apply/)).toBeDisabled();
  });

  it("a straightened box can't be dragged out over the empty corners", async () => {
    await setup();
    const angle = within(options()).getByRole("spinbutton", { name: "Angle" });
    await userEvent.clear(angle);
    await userEvent.type(angle, "8{Enter}");
    const before = boxMm();
    dragHandle("e", 60);
    // Already as large as fits: it stays where it was.
    const after = boxMm();
    expect(after[2]).toBeCloseTo(before[2], 1);
  });
});

describe("Crop tool: hiding or deleting what is outside", () => {
  it("a crop hides, and the Crop tool brings it back: the box can grow over what was cropped away", async () => {
    await setup();
    dragHandle("e", -50);
    await userEvent.keyboard("{Enter}");
    await waitFor(() => expect(saved()?.width).toBe(50));
    expect(el("Right")).toMatchObject({ x: 70, y: 40 });

    // "Right" hangs over the edge: the stage reaches out to it, and so can the box.
    dragHandle("e", 30);
    expect(boxMm()).toEqual([0, 0, 80, 60]);
    await userEvent.keyboard("{Enter}");
    await waitFor(() => expect(saved()?.width).toBe(80));
  });

  it("Reveal all grows the label to everything hidden, from the options bar or the Image menu", async () => {
    await setup();
    expect(screen.queryByRole("button", { name: "Reveal all" })).toBeNull();
    dragHandle("w", 20);
    dragHandle("e", -50);
    await userEvent.keyboard("{Enter}");
    await waitFor(() => expect(saved()?.width).toBe(30));
    expect(el("Left")).toMatchObject({ x: -10, y: 10 });

    await userEvent.click(option("Reveal all"));
    await waitFor(() => expect(saved()?.width).toBe(80));
    expect(el("Left")).toMatchObject({ x: 0, y: 10 });
    expect(el("Right")).toMatchObject({ x: 60, y: 40 });

    // Nothing is hidden now.
    await userEvent.click(screen.getByRole("menuitem", { name: "Image" }));
    expect(await screen.findByRole("menuitem", { name: "Reveal all" })).toHaveAttribute("aria-disabled", "true");
  });

  it("Delete cropped pixels empties pixel layers and removes pictures the crop leaves out; other layers stay whole", async () => {
    const px = "data:image/png;base64,iVBORw0KGgo=";
    await setup({
      elements: [
        box("Left", 10, 10),
        { id: "paint", type: "raster", name: "Paint", x: 70, y: 0, width: 20, height: 20, rotation: 0, visible: true, src: px, pxWidth: 20, pxHeight: 20 },
        { id: "photo", type: "image", name: "Photo", x: 70, y: 30, width: 20, height: 20, rotation: 0, visible: true, src: px, fit: "cover" },
        box("Right", 70, 45),
      ],
    });
    const toggle = within(options()).getByRole("switch", { name: "Delete cropped pixels" });
    expect(toggle).toHaveAttribute("aria-checked", "false");
    await userEvent.click(toggle);
    dragHandle("e", -50);
    await userEvent.keyboard("{Enter}");
    await waitFor(() => expect(saved()?.width).toBe(50));
    expect((el("Paint") as { src: string }).src).toBe("");
    expect(el("Photo")).toBeUndefined();
    // A shape is not pixels: it is hidden, not deleted.
    expect(el("Right")).toMatchObject({ x: 70, y: 45 });

    await userEvent.keyboard("{Control>}z{/Control}");
    await waitFor(() => expect(el("Photo")).toBeDefined());
    expect((el("Paint") as { src: string }).src).toBe(px);
  });
});

describe("Crop tool: guides and the selection", () => {
  it("an edge dragged near a guide lands on it", async () => {
    await setup();
    dragHandle("w", 29.2);
    expect(boxMm()[0]).toBe(30);
    dragHandle("s", 0, -14.4);
    expect(boxMm()[3]).toBe(45);
  });

  it("with a selection, the crop starts round it, and what stays selected moves with the picture", async () => {
    seed();
    render(<App />);
    await userEvent.keyboard("{Control>}1{/Control}");
    await userEvent.keyboard("m");
    drag([20, 10], [60, 40]);
    await waitFor(() => expect(ants()).not.toBeNull());

    const before = ants()?.querySelector("path")?.getAttribute("d");
    await userEvent.keyboard("c");
    const [x, y, w, h] = boxMm();
    expect([x, y, w, h].map((v) => Math.round(v))).toEqual([20, 10, 40, 30]);
    // The ants are put away while cropping.
    expect(ants()).toBeNull();
    await userEvent.keyboard("{Enter}");
    await waitFor(() => expect(saved()?.width).toBeCloseTo(40, 0));

    // Still selected, now at the label's corner rather than 20 mm in.
    await userEvent.keyboard("m");
    await waitFor(() => expect(ants()).not.toBeNull());
    const after = ants()?.querySelector("path")?.getAttribute("d");
    expect(after).not.toBe(before);
    expect(after).toMatch(/^M\s*0[ ,]/);
  });

  it("still crops a single image layer, from the tool's options", async () => {
    await setup({
      elements: [{ id: "photo", type: "image", name: "Photo", x: 10, y: 10, width: 60, height: 30, rotation: 0, visible: true, src: "data:image/png;base64,iVBORw0KGgo=", fit: "cover" }],
    });
    expect(screen.queryByRole("button", { name: "Crop this image" })).toBeNull();
    await userEvent.keyboard("v");
    await userEvent.click(screen.getByRole("button", { name: "Select Photo" }));
    await userEvent.keyboard("c");
    await userEvent.click(option("Crop this image"));
    expect(screen.getByRole("group", { name: "Crop Photo" })).toBeInTheDocument();
    expect(screen.queryByRole("group", { name: "Crop canvas" })).toBeNull();
    await userEvent.keyboard("{Escape}");
    // Back to cropping the canvas.
    expect(cropBox()).toBeInTheDocument();
  });
});
