import { describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import App from "./App";
import { STORAGE_KEY } from "./lib/storage";
import type { AppState, LabelDesign, LabelElement, SmartObjectElement, StyleTransferSettings } from "./types";

/**
 * Filter ▸ Style Transfer, end to end: from the menu, through its dialog,
 * onto a layer as a smart filter — re-opened and changed, limited to a
 * selection, put on a pixel layer by converting it, saved and undone.
 * (No AI server here: the built-in engine is what the filter is.)
 */

vi.setConfig({ testTimeout: 60_000 });

const PNG = "data:image/png;base64,iVBORw0KGgo=";
const saved = () => JSON.parse(localStorage.getItem(STORAGE_KEY) ?? "null") as AppState | null;
const doc = () => saved()?.designs.find((d) => d.id === "d1");
const layer = (name: string) => doc()?.elements.find((e) => e.name === name);
const smart = (name: string) => layer(name) as SmartObjectElement | undefined;
const style = (name: string, at = -1) => smart(name)?.filters?.at(at)?.settings as StyleTransferSettings | undefined;

const box: LabelElement = { id: "box", type: "shape", name: "Box A", x: 10, y: 10, width: 30, height: 20, rotation: 0, visible: true, fill: "#336699", border: { style: "solid", width: 0.5, color: "#000000", radius: 1 } } as LabelElement;
const photo: LabelElement = { id: "photo", type: "raster", name: "Photo", x: 50, y: 5, width: 40, height: 30, rotation: 0, visible: true, src: PNG, pxWidth: 40, pxHeight: 30 } as LabelElement;

const seed = () => {
  const design = { id: "d1", name: "Seeded", width: 100, height: 50, unit: "mm", background: "#ffffff", border: { style: "none", width: 0, color: "#000000", radius: 0 }, fonts: [], elements: [box, photo] } as LabelDesign;
  localStorage.setItem(STORAGE_KEY, JSON.stringify({ version: 1, designs: [design], activeId: "d1", print: { startNumber: 1, count: 1, gap: 4 } }));
};

const layers = () => screen.getByRole("list", { name: "Layers" });
const pick = (name: string) => userEvent.click(within(layers()).getByRole("button", { name }));
const menu = async (...path: (string | RegExp)[]) => {
  for (const label of path) await userEvent.click(screen.getByRole("menuitem", { name: label }));
};
const dialog = () => screen.findByRole("dialog", { name: "Style Transfer" });
const ok = async (d: HTMLElement) => userEvent.click(within(d).getByRole("button", { name: "OK" }));

const startOnSmartObject = async () => {
  seed();
  render(<App />);
  await pick("Box A");
  await menu("Layer", "Smart Objects", "Convert to Smart Object");
  await waitFor(() => expect(smart("Box A")?.type).toBe("smart"));
};

describe("Filter ▸ Style Transfer", () => {
  it("is in the Filter menu, and goes on a smart object as a smart filter that can be re-opened and changed", async () => {
    await startOnSmartObject();
    await menu("Filter", "Style Transfer…");
    let d = await dialog();
    expect(within(d).getByText(/A smart filter on “Box A” — the contents stay untouched/)).toBeInTheDocument();
    // No AI server: said, and not needed.
    expect(within(d).getByText(/The AI server isn’t running, so the built-in engine does the work/)).toBeInTheDocument();
    // On a smart object there is no output to choose: it is a smart filter.
    expect(within(d).queryByRole("group", { name: "Apply as" })).toBeNull();
    await userEvent.click(within(d).getByRole("radio", { name: "Pop poster" }));
    fireEvent.change(within(d).getByRole("slider", { name: /Strength/ }), { target: { value: "75" } });
    await ok(d);
    await waitFor(() => expect(style("Box A")).toMatchObject({ kind: "styleTransfer", style: { type: "preset", preset: "popPoster" }, strength: 75, simplify: 85, texture: 35, scale: 100, preserveColor: false }));
    expect(smart("Box A")?.filters).toHaveLength(1);
    expect(await screen.findByText(/Added Style Transfer as a smart filter/)).toBeInTheDocument();

    // In the Layers panel, by name; double-click re-opens it on its settings.
    await userEvent.dblClick(within(layers()).getByText("Style Transfer"));
    d = await dialog();
    expect(within(d).getByText(/Editing the smart filter on “Box A”/)).toBeInTheDocument();
    expect(within(d).getByRole("radio", { name: "Pop poster" })).toHaveAttribute("aria-checked", "true");
    expect(within(d).getByRole("slider", { name: /Strength/ })).toHaveValue("75");
    // Editing changes the filter's settings: nothing to limit or convert.
    expect(within(d).queryByRole("group", { name: "Limit to" })).toBeNull();
    fireEvent.change(within(d).getByRole("slider", { name: /Strength/ }), { target: { value: "40" } });
    await userEvent.click(within(d).getByRole("switch", { name: "Preserve colours" }));
    await ok(d);
    await waitFor(() => expect(style("Box A")).toMatchObject({ strength: 40, preserveColor: true, style: { type: "preset", preset: "popPoster" } }));
    expect(smart("Box A")?.filters).toHaveLength(1);

    // Each step undoes on its own: the edit, then the filter.
    await userEvent.keyboard("{Control>}z{/Control}");
    await waitFor(() => expect(style("Box A")?.strength).toBe(75));
    await userEvent.keyboard("{Control>}z{/Control}");
    await waitFor(() => expect(smart("Box A")?.filters ?? []).toHaveLength(0));
  });

  it("opens the next time with the style and sliders as they were left", async () => {
    await startOnSmartObject();
    await menu("Filter", "Style Transfer…");
    let d = await dialog();
    await userEvent.click(within(d).getByRole("radio", { name: "Kraft paper" }));
    fireEvent.change(within(d).getByRole("slider", { name: /Strength/ }), { target: { value: "20" } });
    await ok(d);
    await waitFor(() => expect(smart("Box A")?.filters).toHaveLength(1));
    await menu("Filter", "Style Transfer…");
    d = await dialog();
    expect(within(d).getByRole("radio", { name: "Kraft paper" })).toHaveAttribute("aria-checked", "true");
    expect(within(d).getByRole("slider", { name: /Strength/ })).toHaveValue("20");
    await userEvent.click(within(d).getByRole("button", { name: "Cancel" }));
    await waitFor(() => expect(screen.queryByRole("dialog", { name: "Style Transfer" })).not.toBeInTheDocument());
    // Cancel adds nothing.
    expect(smart("Box A")?.filters).toHaveLength(1);
  });

  it("with a pixel selection, shows only there: a filter mask is made from it — unless the whole layer is asked for", async () => {
    await startOnSmartObject();
    await menu("Select", /^All/);
    await pick("Box A");
    await menu("Filter", "Style Transfer…");
    let d = await dialog();
    await ok(d);
    await waitFor(() => expect(style("Box A")?.kind).toBe("styleTransfer"));
    expect(smart("Box A")?.filterMask).toMatchObject({ enabled: true });
    expect(smart("Box A")?.filterMask?.src).toMatch(/^data:image\/png;base64,/);

    // Back to no filter; this time over the whole layer, selection or not.
    await userEvent.keyboard("{Control>}z{/Control}");
    await waitFor(() => expect(smart("Box A")?.filters ?? []).toHaveLength(0));
    expect(smart("Box A")?.filterMask).toBeUndefined();
    await menu("Filter", "Style Transfer…");
    d = await dialog();
    const limit = await within(d).findByRole("group", { name: "Limit to" });
    expect(within(limit).getByRole("button", { name: "Selection" })).toHaveAttribute("aria-pressed", "true");
    await userEvent.click(within(limit).getByRole("button", { name: "Whole layer" }));
    await ok(d);
    await waitFor(() => expect(smart("Box A")?.filters).toHaveLength(1));
    expect(smart("Box A")?.filterMask).toBeUndefined();
  });

  it("on a pixel layer, converts it to a smart object and puts the filter on that — one undo for each", async () => {
    seed();
    render(<App />);
    await pick("Photo");
    await menu("Filter", "Style Transfer…");
    const d = await dialog();
    expect(within(d).getByText("On “Photo”")).toBeInTheDocument();
    const as = within(d).getByRole("group", { name: "Apply as" });
    expect(within(as).getByRole("button", { name: "Smart filter" })).toHaveAttribute("aria-pressed", "true");
    await userEvent.click(within(d).getByRole("radio", { name: "Watercolour" }));
    await ok(d);
    await waitFor(() => expect(smart("Photo")?.type).toBe("smart"));
    await waitFor(() => expect(style("Photo")).toMatchObject({ kind: "styleTransfer", style: { type: "preset", preset: "watercolor" }, strength: 60 }));
    // The picture itself is untouched, inside the smart object.
    const source = doc()?.smartObjects?.find((s) => s.id === smart("Photo")?.sourceId);
    expect(source?.elements[0]).toMatchObject({ type: "raster", src: PNG });
    await userEvent.keyboard("{Control>}z{/Control}");
    await waitFor(() => expect(smart("Photo")?.filters ?? []).toHaveLength(0));
    await userEvent.keyboard("{Control>}z{/Control}");
    await waitFor(() => expect(layer("Photo")?.type).toBe("raster"));
  });

  it("asks to convert a shape first, then carries on", async () => {
    seed();
    render(<App />);
    await pick("Box A");
    await menu("Filter", "Style Transfer…");
    await userEvent.click(await screen.findByRole("button", { name: /Convert to Smart Object/ }));
    const d = await dialog();
    await ok(d);
    await waitFor(() => expect(style("Box A")?.kind).toBe("styleTransfer"));
  });

  it("is kept in the saved design and comes back from it", async () => {
    await startOnSmartObject();
    await menu("Filter", "Style Transfer…");
    const d = await dialog();
    await userEvent.click(within(d).getByRole("radio", { name: "Ink sketch" }));
    await ok(d);
    await waitFor(() => expect(style("Box A")?.kind).toBe("styleTransfer"));
    const before = style("Box A");
    document.body.innerHTML = "";
    render(<App />);
    await waitFor(() => expect(within(layers()).getByText("Style Transfer")).toBeInTheDocument());
    expect(style("Box A")).toEqual(before);
  });
});
