import { describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import App from "./App";
import { STORAGE_KEY } from "./lib/storage";
import type { PhotoSource } from "./lib/panorama/sources";
import type { AppState, ImageElement, LabelDesign, RasterElement } from "./types";
import { scene, turned } from "./lib/panorama/scenes.test-helpers";

/**
 * Merge to Panorama, end to end: three overlapping photos on the label,
 * selected, merged from the Edit menu into a group of masked pixel layers —
 * and back with one undo. jsdom can't decode pictures, so each layer's
 * pixels are handed over by its name; the merge itself is real.
 */

vi.setConfig({ testTimeout: 60_000 });

const world = scene(1400, 420);
const shots: Record<string, ReturnType<typeof turned>> = { Left: turned(world, 330, -0.5), Middle: turned(world, 330, 0), Right: turned(world, 330, 0.5) };
vi.mock("./lib/panorama/load", () => ({ loadPhoto: vi.fn(async (source: PhotoSource) => shots[source.name] ?? null) }));

const PNG = "data:image/png;base64,iVBORw0KGgo=";
const picture = (id: string, name: string, x: number): ImageElement => ({ id, type: "image", name, x, y: 5, width: 30, height: 22, rotation: 0, visible: true, src: PNG, fit: "fill" });
const seed = () => {
  const design = {
    id: "d1",
    name: "Panorama label",
    width: 120,
    height: 40,
    unit: "mm",
    background: "#ffffff",
    border: { style: "none", width: 0, color: "#000000", radius: 0 },
    fonts: [],
    elements: [picture("p1", "Left", 0), picture("p2", "Middle", 40), picture("p3", "Right", 80)],
  } as LabelDesign;
  localStorage.setItem(STORAGE_KEY, JSON.stringify({ version: 1, designs: [design], activeId: "d1", print: { startNumber: 1, count: 1, gap: 4 } }));
};
const saved = () => JSON.parse(localStorage.getItem(STORAGE_KEY) ?? "null") as AppState | null;
const doc = () => saved()?.designs[0];
const layerRow = (name: string) => within(screen.getByRole("list", { name: "Layers" })).getByRole("button", { name });
const menu = async (...path: string[]) => {
  for (const label of path) await userEvent.click(screen.getByRole("menuitem", { name: new RegExp(`^${label}( |$)`) }));
};

describe("Merge to Panorama", () => {
  it("is in the File menu always, and in the Edit menu with two pictures selected", async () => {
    seed();
    render(<App />);
    await userEvent.click(layerRow("Left"));
    await menu("Edit");
    expect(screen.getByRole("menuitem", { name: /^Auto-Align Layers…/ })).toHaveAttribute("aria-disabled", "true");
    await userEvent.keyboard("{Escape}");
    await menu("File");
    expect(screen.getByRole("menuitem", { name: /^Merge to Panorama…/ })).not.toHaveAttribute("aria-disabled", "true");
  });

  it("merges the selected pictures into a group of masked layers, hides them, and undoes in one step", async () => {
    seed();
    render(<App />);
    await userEvent.click(layerRow("Left"));
    fireEvent.click(layerRow("Right"), { shiftKey: true });
    await menu("Edit", "Auto-Align Layers…");
    const dialog = await screen.findByRole("dialog", { name: "Merge to Panorama" });
    expect(within(dialog).getAllByRole("listitem").map((li) => li.querySelector("div > div")?.textContent)).toEqual(["Left", "Middle", "Right"]);
    await userEvent.click(within(dialog).getByRole("button", { name: "Merge 3 photos" }));
    await waitFor(() => expect(screen.queryByRole("dialog", { name: "Merge to Panorama" })).not.toBeInTheDocument(), { timeout: 30_000 });
    expect(await screen.findByText(/Merged 3 photos into a panorama \((Perspective|Cylindrical)\)\./)).toBeInTheDocument();

    await waitFor(() => expect(doc()?.elements).toHaveLength(6));
    const d = doc()!;
    const group = d.groups?.find((g) => g.name === "Panorama");
    expect(group).toBeDefined();
    const made = d.elements.slice(3) as RasterElement[];
    expect(made.map((e) => [e.type, e.name, e.groupId])).toEqual([
      ["raster", "Left", group!.id],
      ["raster", "Middle", group!.id],
      ["raster", "Right", group!.id],
    ]);
    for (const e of made) {
      expect(e.src).toMatch(/^data:image\/png;base64,/);
      expect(e.mask?.enabled).toBe(true);
      expect(e.mask?.src).toMatch(/^data:image\/png;base64,/);
      // Inside the label.
      expect(e.x).toBeGreaterThanOrEqual(0);
      expect(e.x + e.width).toBeLessThanOrEqual(120.001);
    }
    // The originals are kept, hidden.
    expect(d.elements.slice(0, 3).map((e) => e.visible)).toEqual([false, false, false]);
    expect(layerRow("Panorama")).toBeInTheDocument();

    await userEvent.keyboard("{Control>}z{/Control}");
    await waitFor(() => expect(doc()?.elements).toHaveLength(3));
    expect(doc()!.elements.map((e) => e.visible)).toEqual([true, true, true]);
    expect(doc()!.groups ?? []).toEqual([]);
  });
});
