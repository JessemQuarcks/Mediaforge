import { afterEach, describe, expect, it, vi } from "vitest";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import App from "./App";
import { STORAGE_KEY } from "./lib/storage";
import type { AppState, LabelDesign, LabelElement, ShapeElement } from "./types";

/** Spot inks: Window ▸ Spot inks, Properties ▸ Spot ink, and View ▸ Separations preview. */

vi.setConfig({ testTimeout: 30_000 });

const saved = () => JSON.parse(localStorage.getItem(STORAGE_KEY) ?? "null") as AppState | null;
const savedDesign = () => saved()!.designs[0];

const shape = (id: string, name: string): LabelElement =>
  ({
    id,
    type: "shape",
    name,
    x: 10,
    y: 10,
    width: 30,
    height: 20,
    rotation: 0,
    visible: true,
    fill: "#336699",
    border: { style: "solid", width: 1, color: "#000000", radius: 0 },
  }) as LabelElement;

const start = (extra: Partial<LabelDesign> = {}) => {
  const design: LabelDesign = {
    id: "d1",
    name: "Jar",
    width: 100,
    height: 50,
    unit: "mm",
    background: "#ffffff",
    border: { style: "none", width: 0, color: "#000000", radius: 0 },
    fonts: [],
    elements: [shape("box", "Box"), shape("badge", "Badge")],
    ...extra,
  };
  localStorage.setItem(STORAGE_KEY, JSON.stringify({ version: 1, designs: [design], activeId: "d1", print: { startNumber: 1, count: 1, gap: 4 } }));
  render(<App />);
};

const menu = async (...path: string[]) => {
  for (const label of path) {
    const el = screen.queryByRole("menuitem", { name: label }) ?? screen.getByRole("menuitemcheckbox", { name: new RegExp(`^${label}( |$)`) });
    await userEvent.click(el);
  }
};

const red = { id: "red", name: "PANTONE 186 C", color: "#c8102e", kind: "spot" as const };
const varnish = { id: "gloss", name: "Gloss varnish", color: "#e9e3c8", kind: "varnish" as const };

afterEach(() => localStorage.clear());

describe("Window ▸ Spot inks", () => {
  it("adds an ink, names it, and puts the selected layer's fill in it", async () => {
    start();
    await menu("Window", "Spot inks");
    const panel = within(screen.getByRole("list", { name: "Spot inks" }).parentElement!);
    expect(panel.getByText(/No spot inks yet/)).toBeInTheDocument();

    await userEvent.click(panel.getByRole("button", { name: /Spot colour/ }));
    await waitFor(() => expect(savedDesign().spotInks).toHaveLength(1));
    const name = panel.getByLabelText("Ink name");
    await userEvent.clear(name);
    await userEvent.type(name, "PANTONE 186 C");
    await waitFor(() => expect(savedDesign().spotInks![0].name).toBe("PANTONE 186 C"));

    // With nothing selected, there is nothing to assign.
    expect(panel.getByRole("button", { name: "Assign" })).toBeDisabled();
    await userEvent.click(screen.getByRole("button", { name: "Select Box" }));
    await userEvent.selectOptions(panel.getByLabelText("Part"), "fill");
    await userEvent.click(panel.getByRole("button", { name: "Assign" }));
    await waitFor(() => expect(savedDesign().elements[0].spots).toEqual([{ inkId: savedDesign().spotInks![0].id, part: "fill" }]));
    // The fill shows in the ink's colour; the stroke stays as it was.
    const box = savedDesign().elements[0] as ShapeElement;
    expect(box.fill).toBe(savedDesign().spotInks![0].color);
    expect(box.border.color).toBe("#000000");
    expect(within(screen.getByRole("list", { name: "Layers printed in PANTONE 186 C" })).getByText("Box")).toBeInTheDocument();
  });

  it("lists the layers each ink prints and selects one when clicked", async () => {
    start({
      spotInks: [red, varnish],
      elements: [
        { ...shape("box", "Box"), spots: [{ inkId: "red", part: "fill", tint: 40 }] },
        { ...shape("badge", "Badge"), spots: [{ inkId: "gloss", part: "layer" }] },
      ],
    });
    await menu("Window", "Spot inks");
    await userEvent.click(screen.getByRole("button", { name: /PANTONE 186 C/ }));
    const users = within(screen.getByRole("list", { name: "Layers printed in PANTONE 186 C" }));
    expect(users.getByText("Fill")).toBeInTheDocument();
    expect(users.getByText("40 %")).toBeInTheDocument();
    expect(users.queryByText("Badge")).toBeNull();
    await userEvent.click(users.getByRole("button", { name: /Box/ }));
    // Selected: Properties shows the box's spot ink.
    await userEvent.click(screen.getByRole("tab", { name: "Spot ink" }));
    expect(screen.getByLabelText("Fill")).toHaveValue("red");
    expect(screen.getByLabelText("Stroke")).toHaveValue("");
  });

  it("deletes an ink and puts its layers back in process colour", async () => {
    start({ spotInks: [red], elements: [{ ...shape("box", "Box"), spots: [{ inkId: "red", part: "layer" }] }] });
    await menu("Window", "Spot inks");
    await userEvent.click(screen.getByRole("button", { name: /PANTONE 186 C/ }));
    await userEvent.click(screen.getByRole("button", { name: "Delete ink" }));
    await waitFor(() => expect(savedDesign().spotInks).toBeUndefined());
    expect(savedDesign().elements[0].spots).toBeUndefined();
  });
});

describe("Properties ▸ Spot ink", () => {
  it("puts the whole layer in an ink at a tint, and back", async () => {
    start({ spotInks: [red] });
    await userEvent.click(screen.getByRole("button", { name: "Select Badge" }));
    await userEvent.click(screen.getByRole("tab", { name: "Spot ink" }));
    await userEvent.selectOptions(screen.getByLabelText("Whole layer"), "red");
    await waitFor(() => expect(savedDesign().elements[1].spots).toEqual([{ inkId: "red", part: "layer" }]));
    // A layer in an ink whole has no separate fill and stroke.
    expect(screen.queryByLabelText("Fill")).toBeNull();
    expect((savedDesign().elements[1] as ShapeElement).fill).toBe("#c8102e");

    await userEvent.selectOptions(screen.getByLabelText("Whole layer"), "");
    await waitFor(() => expect(savedDesign().elements[1].spots).toBeUndefined());
  });

  it("offers to add an ink when the design has none", async () => {
    start();
    await userEvent.click(screen.getByRole("button", { name: "Select Box" }));
    await userEvent.click(screen.getByRole("tab", { name: "Spot ink" }));
    await userEvent.click(screen.getByRole("button", { name: "Add a spot ink…" }));
    expect(screen.getByRole("list", { name: "Spot inks" })).toBeInTheDocument();
  });
});

describe("View ▸ Separations preview", () => {
  it("opens, and says where it can't draw", async () => {
    start({ spotInks: [red] });
    await menu("View", "Separations Preview…");
    const dialog = screen.getByRole("dialog", { name: "Separations preview" });
    // Tests have no canvas to draw on: the dialog says so instead of hanging.
    await waitFor(() => expect(within(dialog).getByText(/could not draw/i)).toBeInTheDocument());
    await userEvent.click(within(dialog).getByRole("button", { name: "Done" }));
    expect(screen.queryByRole("dialog", { name: "Separations preview" })).toBeNull();
  });
});
