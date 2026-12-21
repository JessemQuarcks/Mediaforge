import { describe, expect, it, vi } from "vitest";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import App from "./App";
import { STORAGE_KEY } from "./lib/storage";
import type { Rgba } from "./lib/panorama/features";
import type { AdjustmentElement, AppState, ImageElement, LabelDesign, RasterElement } from "./types";

/**
 * Sky Replacement, end to end: a photo on the label, selected, its sky
 * replaced from the Edit menu — a sky layer behind it, a mask on it and two
 * adjustments clipped to it — the mask left ready to paint, and all of it
 * undone in one step. jsdom can't draw the layer, so its pixels are handed
 * over; the rest is real.
 */

vi.setConfig({ testTimeout: 60_000 });

const noise = (x: number, y: number) => {
  let h = (x * 374761393 + y * 668265263) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967295;
};
const field = (w: number, h: number): Rgba => {
  const data = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y += 1) for (let x = 0; x < w; x += 1) {
    const t = y / h / 0.6;
    const n = noise(x, y) * 70;
    data.set(t < 1 ? [70 + 120 * t, 120 + 100 * t, 215 + 30 * t, 255] : [60 + n, 110 + n, 40 + n * 0.4, 255], (y * w + x) * 4);
  }
  return { width: w, height: h, data };
};
vi.mock("./lib/sky/load", () => ({ loadPhotoFrame: vi.fn(async () => field(400, 250)), loadPicture: vi.fn(async () => null) }));

const PNG = "data:image/png;base64,iVBORw0KGgo=";
// Small, as jsdom has no canvas to compress the pictures with and its storage holds a few MB.
const photo: RasterElement = { id: "photo", type: "raster", name: "Field", x: 10, y: 5, width: 32, height: 20, rotation: 0, visible: true, src: PNG, pxWidth: 400, pxHeight: 250 };
const title = { id: "title", type: "shape", name: "Badge", x: 70, y: 40, width: 20, height: 10, rotation: 0, visible: true, fill: "#cc0000", border: { style: "none", width: 0, color: "#000000", radius: 0 } };
const seed = () => {
  const design = { id: "d1", name: "Outdoor label", width: 100, height: 60, unit: "mm", background: "#ffffff", border: { style: "none", width: 0, color: "#000000", radius: 0 }, fonts: [], elements: [photo, title] } as LabelDesign;
  localStorage.setItem(STORAGE_KEY, JSON.stringify({ version: 1, designs: [design], activeId: "d1", print: { startNumber: 1, count: 1, gap: 4 } }));
};
const doc = () => (JSON.parse(localStorage.getItem(STORAGE_KEY) ?? "null") as AppState | null)?.designs[0];
const layerRow = (name: string) => within(screen.getByRole("list", { name: "Layers" })).getByRole("button", { name });
const menu = async (...path: string[]) => {
  for (const label of path) await userEvent.click(screen.getByRole("menuitem", { name: new RegExp(`^${label}( |$)`) }));
};

describe("Sky Replacement", () => {
  it("is in the Edit menu, for one picture or pixel layer", async () => {
    seed();
    render(<App />);
    await userEvent.click(layerRow("Badge"));
    await menu("Edit");
    expect(screen.getByRole("menuitem", { name: /^Sky Replacement…/ })).toHaveAttribute("aria-disabled", "true");
    await userEvent.keyboard("{Escape}");
    await userEvent.click(layerRow("Field"));
    await menu("Edit");
    expect(screen.getByRole("menuitem", { name: /^Sky Replacement…/ })).not.toHaveAttribute("aria-disabled", "true");
  });

  it("puts editable layers in place, leaves the mask ready to paint, and undoes in one step", async () => {
    seed();
    render(<App />);
    await userEvent.click(layerRow("Field"));
    await menu("Edit", "Sky Replacement…");
    const dialog = await screen.findByRole("dialog", { name: "Sky Replacement" });
    await within(dialog).findByText(/Sky found by the built-in finder/);
    await userEvent.click(within(dialog).getByRole("radio", { name: "Golden hour" }));
    await userEvent.click(within(dialog).getByRole("button", { name: "Replace sky" }));
    await waitFor(() => expect(screen.queryByRole("dialog", { name: "Sky Replacement" })).not.toBeInTheDocument(), { timeout: 30_000 });
    expect(await screen.findByText(/Sky replaced\. The photo’s layer mask is ready to paint/)).toBeInTheDocument();

    await waitFor(() => expect(doc()?.elements).toHaveLength(5));
    const els = doc()!.elements;
    expect(els.map((e) => e.name)).toEqual(["Sky – Golden hour", "Field", "Foreground colour", "Foreground lighting", "Badge"]);
    const sky = els[0] as ImageElement;
    expect(sky.type).toBe("image");
    expect(sky.src).toMatch(/^data:image\//);
    // Behind the photo, inside its box.
    expect(sky.x).toBeGreaterThanOrEqual(10 - 1e-6);
    expect(sky.x + sky.width).toBeLessThanOrEqual(42 + 1e-6);
    const masked = els[1] as RasterElement;
    expect(masked.src).toBe(PNG);
    expect(masked.mask).toMatchObject({ enabled: true });
    expect(masked.mask?.src).toMatch(/^data:image\/png;base64,/);
    const [colour, lighting] = els.slice(2, 4) as AdjustmentElement[];
    expect(colour).toMatchObject({ type: "adjustment", clip: true, adjustment: { kind: "photoFilter", preserveLuminosity: true } });
    expect(lighting).toMatchObject({ type: "adjustment", clip: true, adjustment: { kind: "exposure" } });

    // The photo stays selected, its mask the target: painting now tweaks the blend.
    expect(within(screen.getByRole("list", { name: "Layers" })).getByRole("button", { name: "Mask of Field" })).toHaveAttribute("aria-pressed", "true");

    await userEvent.keyboard("{Control>}z{/Control}");
    await waitFor(() => expect(doc()?.elements).toHaveLength(2));
    expect(doc()!.elements.map((e) => e.name)).toEqual(["Field", "Badge"]);
    expect(doc()!.elements[0].mask).toBeUndefined();
  });
});
