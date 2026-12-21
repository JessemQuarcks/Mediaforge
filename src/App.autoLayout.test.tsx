import { afterEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import App from "./App";
import { STORAGE_KEY } from "./lib/storage";
import type { AppState, AutoLayout, LabelDesign, LabelElement } from "./types";

/**
 * Auto layout frames, end to end: layers made a frame from the Layer menu
 * and the keyboard, its controls in Properties, a layer growing and its
 * siblings moving along, a layer stretched and pinned, undo, and the frame
 * saved with the design. jsdom lays nothing out, so type isn't measured
 * here (the engine's own tests and a real browser cover that); a shape
 * growing stands in for it.
 */

vi.setConfig({ testTimeout: 30_000 });

const NB = { style: "none", width: 0, color: "#000000", radius: 0 } as const;
const saved = () => JSON.parse(localStorage.getItem(STORAGE_KEY) ?? "null") as AppState | null;
const design = () => saved()!.designs[0];
const at = (name: string) => {
  const e = design().elements.find((x) => x.name === name) as LabelElement;
  return [e.x, e.y, e.width, e.height];
};
const layout = () => design().groups?.[0]?.layout as AutoLayout | undefined;

const box = (name: string, x: number, y: number, width: number, height: number): LabelElement =>
  ({ id: name.toLowerCase(), type: "shape", name, x, y, width, height, rotation: 0, visible: true, shape: "rectangle", fill: "#336699", border: { ...NB } }) as LabelElement;

const start = (elements: LabelElement[] = [box("Alpha", 10, 10, 10, 10), box("Beta", 23, 10, 20, 10), box("Gamma", 46, 10, 10, 10)]) => {
  const d: LabelDesign = { id: "d1", name: "Seeded", width: 100, height: 50, unit: "mm", background: "#ffffff", border: { ...NB }, fonts: [], elements };
  localStorage.setItem(STORAGE_KEY, JSON.stringify({ version: 1, designs: [d], activeId: "d1", print: { startNumber: 1, count: 1, gap: 4 } }));
  return render(<App />);
};

const layers = () => screen.getByRole("list", { name: "Layers" });
const pick = async (...names: string[]) => {
  const user = userEvent.setup();
  for (const [i, name] of names.entries()) {
    if (i) await user.keyboard("{Control>}");
    await user.click(within(layers()).getByRole("button", { name }));
    if (i) await user.keyboard("{/Control}");
  }
};
const menu = async (...path: (string | RegExp)[]) => {
  for (const label of path) await userEvent.click(screen.getByRole("menuitem", { name: label }));
};
const type = (input: HTMLElement, value: string) => {
  fireEvent.change(input, { target: { value } });
  fireEvent.blur(input);
};
const frameUi = () => screen.getByTestId("auto-layout-frame");
const itemUi = () => screen.getByTestId("auto-layout-item");
const makeFrame = async () => {
  await pick("Alpha", "Beta", "Gamma");
  await menu("Layer", /^Add Auto Layout/);
  await waitFor(() => expect(layout()).toBeDefined());
};

afterEach(() => localStorage.clear());

describe("auto layout frames", () => {
  it("makes a frame of the selected layers that keeps the row they were in", async () => {
    start();
    await makeFrame();
    expect(layout()).toMatchObject({ direction: "row", gap: 3, x: 10, y: 10, width: 46, height: 10, widthMode: "hug", heightMode: "hug" });
    expect(design().groups?.[0].name).toBe("Frame 1");
    expect(at("Alpha")).toEqual([10, 10, 10, 10]);
    expect(at("Beta")).toEqual([23, 10, 20, 10]);
    expect(at("Gamma")).toEqual([46, 10, 10, 10]);
    // The frame is selected, and Properties shows its controls.
    expect(within(frameUi()).getByRole("button", { name: "Row" })).toHaveAttribute("aria-pressed", "true");
    expect((within(frameUi()).getByRole("spinbutton", { name: /^Gap/ }) as HTMLInputElement).value).toBe("3");
  });

  it("moves the siblings along when a layer grows, and the frame with them; undo puts it back", async () => {
    start();
    await makeFrame();
    await pick("Alpha");
    await userEvent.click(screen.getByRole("tab", { name: "Layer" }));
    type(screen.getByRole("spinbutton", { name: /^Width/ }), "25");
    await waitFor(() => expect(at("Alpha")).toEqual([10, 10, 25, 10]));
    expect(at("Beta")).toEqual([38, 10, 20, 10]);
    expect(at("Gamma")).toEqual([61, 10, 10, 10]);
    expect(layout()).toMatchObject({ x: 10, width: 61 });
    await userEvent.keyboard("{Control>}z{/Control}");
    await waitFor(() => expect(at("Beta")).toEqual([23, 10, 20, 10]));
    expect(layout()).toMatchObject({ width: 46 });
  });

  it("lays out again when direction, gap, padding and alignment change", async () => {
    start([box("Alpha", 10, 10, 10, 10), box("Beta", 23, 10, 20, 6), box("Gamma", 46, 10, 10, 10)]);
    await makeFrame();
    type(within(frameUi()).getByRole("spinbutton", { name: /^Gap/ }), "5");
    await waitFor(() => expect(at("Beta")).toEqual([25, 10, 20, 6]));
    type(within(frameUi()).getByRole("spinbutton", { name: /^Left/ }), "2");
    type(within(frameUi()).getByRole("spinbutton", { name: /^Top/ }), "1");
    await waitFor(() => expect(at("Alpha")).toEqual([12, 11, 10, 10]));
    // Across a row the alignment is top, middle, bottom.
    await userEvent.click(within(within(frameUi()).getByRole("group", { name: "Alignment" })).getByRole("button", { name: "Bottom" }));
    await waitFor(() => expect(at("Beta")).toEqual([27, 15, 20, 6]));
    await userEvent.click(within(frameUi()).getByRole("button", { name: "Column" }));
    await waitFor(() => expect(layout()?.direction).toBe("column"));
    // One above another, 5 mm apart, right edges level (the end of a column's cross axis).
    expect(at("Alpha")).toEqual([22, 11, 10, 10]);
    expect(at("Beta")).toEqual([12, 26, 20, 6]);
    expect(at("Gamma")).toEqual([22, 37, 10, 10]);
    expect(layout()).toMatchObject({ x: 10, y: 10, width: 22, height: 37 });
  });

  it("stretches a child across the frame, and pins one out of the flow", async () => {
    start([box("Alpha", 10, 10, 10, 10), box("Beta", 23, 10, 20, 6), box("Gamma", 46, 10, 10, 10)]);
    await makeFrame();
    await pick("Beta");
    await userEvent.click(screen.getByRole("tab", { name: "Arrange" }));
    await userEvent.click(within(within(itemUi()).getByRole("group", { name: "Height" })).getByRole("button", { name: "Stretch" }));
    await waitFor(() => expect(at("Beta")).toEqual([23, 10, 20, 10]));
    // Pinned where it stands: Gamma closes up behind it.
    await userEvent.click(within(itemUi()).getByRole("button", { name: "Pinned" }));
    await waitFor(() => expect(at("Gamma")).toEqual([23, 10, 10, 10]));
    expect(at("Beta")).toEqual([23, 10, 20, 10]);
    expect((design().elements.find((e) => e.name === "Beta") as LabelElement).layoutItem?.pin).toMatchObject({ h: "left", v: "top", left: 13, top: 0 });
    // And back into the row.
    await userEvent.click(within(itemUi()).getByRole("button", { name: "In the flow" }));
    await waitFor(() => expect(at("Gamma")).toEqual([46, 10, 10, 10]));
  });

  it("puts a background behind the content that grows with the frame", async () => {
    start();
    await makeFrame();
    await userEvent.click(within(frameUi()).getByRole("button", { name: "Add background" }));
    await waitFor(() => expect(design().elements).toHaveLength(4));
    expect(design().elements[0].name).toBe("Background");
    expect(at("Background")).toEqual([10, 10, 46, 10]);
    type(within(frameUi()).getByRole("spinbutton", { name: /^Right/ }), "4");
    await waitFor(() => expect(at("Background")).toEqual([10, 10, 50, 10]));
  });

  it("takes the layout off again from the keyboard, leaving the layers where they are, and saves a frame with the design", async () => {
    const view = start();
    await makeFrame();
    type(within(frameUi()).getByRole("spinbutton", { name: /^Gap/ }), "6");
    await waitFor(() => expect(at("Gamma")).toEqual([52, 10, 10, 10]));
    // Saved, and read back as a frame.
    view.unmount();
    render(<App />);
    await pick("Frame 1");
    expect((within(frameUi()).getByRole("spinbutton", { name: /^Gap/ }) as HTMLInputElement).value).toBe("6");
    // The Layer menu offers to remove it; Ctrl+Alt+G does the same.
    await userEvent.click(screen.getByRole("menuitem", { name: "Layer" }));
    expect(screen.getByRole("menuitem", { name: /^Remove Auto Layout/ })).toBeInTheDocument();
    await userEvent.keyboard("{Escape}");
    await pick("Frame 1");
    await userEvent.keyboard("{Control>}{Alt>}g{/Alt}{/Control}");
    await waitFor(() => expect(layout()).toBeUndefined());
    expect(at("Gamma")).toEqual([52, 10, 10, 10]);
    expect(screen.queryByTestId("auto-layout-frame")).toBeNull();
    expect(screen.getByRole("button", { name: "Add auto layout" })).toBeInTheDocument();
  });
});
