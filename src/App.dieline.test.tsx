import { afterEach, describe, expect, it, vi } from "vitest";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import App from "./App";
import { STORAGE_KEY } from "./lib/storage";
import { DEFAULT_DIELINE } from "./lib/dieline/model";
import { rectPath } from "./lib/vector/scene";
import type { AppState, DesignPath, LabelDesign, LabelElement } from "./types";

/**
 * Dielines in the editor: made from the label's edge, a shape or a path,
 * shown over the canvas, given their spot colour's name, and given room to
 * bleed.
 */

const saved = () => JSON.parse(localStorage.getItem(STORAGE_KEY) ?? "null") as AppState | null;
const savedDesign = () => saved()?.designs[0];
const dielines = () => (savedDesign()?.paths ?? []).filter((p) => p.dieline);

const box: LabelElement = {
  id: "box",
  type: "shape",
  name: "Box",
  x: 10,
  y: 10,
  width: 40,
  height: 20,
  rotation: 0,
  visible: true,
  fill: "#ff0000",
  border: { style: "none", width: 0, color: "#000000", radius: 0 },
} as LabelElement;

const setup = async (extra: Partial<LabelDesign> = {}) => {
  const design: LabelDesign = {
    id: "d1",
    name: "Jar",
    width: 100,
    height: 60,
    unit: "mm",
    background: "#ffffff",
    border: { style: "none", width: 0, color: "#000000", radius: 0 },
    fonts: [],
    elements: [box],
    ...extra,
  };
  localStorage.setItem(STORAGE_KEY, JSON.stringify({ version: 1, designs: [design], activeId: "d1", print: { startNumber: 1, count: 1, gap: 4 } }));
  render(<App />);
  await userEvent.keyboard("{Control>}1{/Control}");
};

const openMenu = async (...path: (string | RegExp)[]) => {
  for (const name of path) {
    const item = screen.queryByRole("menuitem", { name }) ?? (await screen.findByRole("menuitemcheckbox", { name }));
    await userEvent.click(item);
  }
};

const overlay = () => document.querySelector("[data-dielines]");
const cut: DesignPath = { id: "cut", name: "Dieline", path: rectPath(0, 0, 100, 60), dieline: { ...DEFAULT_DIELINE } };

afterEach(() => vi.restoreAllMocks());

describe("making a dieline", () => {
  it("from the label's outline: a saved path marked CutContour, shown over the canvas, and no layer", async () => {
    await setup();
    expect(overlay()).toBeNull();
    await openMenu("Image", "Dieline", "From Label Outline");
    await waitFor(() => expect(dielines()).toHaveLength(1));
    expect(dielines()[0]).toMatchObject({ name: "Dieline", dieline: { name: "CutContour", color: "#ff00ff", bleed: 2 } });
    expect(dielines()[0].path.subpaths[0].points.map((p) => [p.x, p.y])).toEqual([[0, 0], [100, 0], [100, 60], [0, 60]]);
    // Not artwork: the layers are what they were.
    expect(savedDesign()?.elements).toHaveLength(1);
    expect(overlay()?.querySelector("[data-dieline-line]")).not.toBeNull();
    expect(overlay()?.querySelector("[data-dieline-bleed]")).not.toBeNull();
    // The Paths panel opens on it, badged with its spot colour.
    const row = within(screen.getByRole("listbox", { name: "Paths" })).getByRole("option", { name: "Dieline" });
    expect(row.querySelector("[data-dieline-badge]")).toHaveTextContent("CutContour");
    // One undo takes it away again.
    await userEvent.keyboard("{Control>}z{/Control}");
    await waitFor(() => expect(dielines()).toHaveLength(0));
  });

  it("from an existing path: the Work Path is saved as the dieline", async () => {
    await setup({ paths: [{ id: "wp", name: "Work Path", work: true, path: rectPath(5, 5, 90, 50) }] });
    await openMenu("Window", "Paths");
    await userEvent.click(within(screen.getByRole("listbox", { name: "Paths" })).getByRole("option", { name: "Work Path" }));
    await openMenu("Image", "Dieline", "From Active Path");
    await waitFor(() => expect(dielines()).toHaveLength(1));
    expect(savedDesign()?.paths).toHaveLength(1);
    expect(dielines()[0]).toMatchObject({ id: "wp", name: "Dieline", dieline: { name: "CutContour" } });
    expect(dielines()[0].work).toBeUndefined();
  });
});

describe("a design with a dieline", () => {
  it("View ▸ Dielines hides and shows the overlay", async () => {
    await setup({ paths: [cut] });
    expect(overlay()).not.toBeNull();
    await openMenu("View", /^Dielines/);
    await waitFor(() => expect(overlay()).toBeNull());
    await openMenu("View", /^Dielines/);
    await waitFor(() => expect(overlay()).not.toBeNull());
  });

  it("Dieline Options names the spot colour, sets the bleed and overprint, and says what to check", async () => {
    await setup({ paths: [cut] });
    await openMenu("Image", "Dieline", "Dieline Options…");
    const dialog = await screen.findByRole("dialog", { name: "Dieline Options: Dieline" });
    // Cut at the label's own edge: there is nowhere for the bleed to go.
    expect(within(dialog).getByRole("list", { name: "To check" })).toHaveTextContent(/bleed runs 2 mm off the label/);
    await userEvent.click(within(dialog).getByRole("button", { name: "KissCut" }));
    await userEvent.click(within(dialog).getByRole("switch", { name: "Overprint" }));
    await userEvent.click(within(dialog).getByRole("button", { name: "OK" }));
    await waitFor(() => expect(dielines()[0].dieline).toMatchObject({ name: "KissCut", overprint: false, bleed: 2 }));
  });

  it("Add Bleed to Canvas grows the label by the bleed, the cut and the artwork staying where they are on it", async () => {
    await setup({ paths: [cut] });
    await openMenu("Image", "Dieline", "Add Bleed to Canvas");
    await waitFor(() => expect(savedDesign()).toMatchObject({ width: 104, height: 64 }));
    const points = dielines()[0].path.subpaths[0].points.map((p) => [p.x, p.y]);
    expect(points).toEqual([[2, 2], [102, 2], [102, 62], [2, 62]]);
    expect(savedDesign()?.elements[0]).toMatchObject({ x: 12, y: 12 });
  });

  it("Release Dieline in the path's menu makes it an ordinary path again", async () => {
    await setup({ paths: [cut] });
    await openMenu("Window", "Paths");
    await userEvent.pointer({ keys: "[MouseRight]", target: within(screen.getByRole("listbox", { name: "Paths" })).getByRole("option", { name: "Dieline" }) });
    await userEvent.click(await screen.findByRole("menuitem", { name: "Release Dieline" }));
    await waitFor(() => expect(dielines()).toHaveLength(0));
    expect(savedDesign()?.paths).toHaveLength(1);
    expect(overlay()).toBeNull();
  });
});
