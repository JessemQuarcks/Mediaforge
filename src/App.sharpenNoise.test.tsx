import { describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import App from "./App";
import { STORAGE_KEY } from "./lib/storage";
import type { AppState, LabelDesign, SmartObjectElement } from "./types";

/**
 * Filter ▸ Sharpen ▸ Smart Sharpen and Filter ▸ Noise ▸ Reduce Noise, end to
 * end: from the menu, through the dialog with its preview, onto a smart
 * object — and back from a save. (Pixel layers and selections go through the
 * same filter pipeline as every other filter.)
 */

const saved = () => JSON.parse(localStorage.getItem(STORAGE_KEY) ?? "null") as AppState | null;
const smart = () => saved()?.designs[0].elements.find((e) => e.name === "Box A") as SmartObjectElement | undefined;
const lastFilter = () => smart()?.filters?.at(-1)?.settings;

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
      { id: "box", type: "shape", name: "Box A", x: 10, y: 10, width: 30, height: 20, rotation: 0, visible: true, fill: "#336699", border: { style: "solid", width: 0.5, color: "#000000", radius: 1 } },
    ],
  };
  localStorage.setItem(STORAGE_KEY, JSON.stringify({ version: 1, designs: [design], activeId: "d1", print: { startNumber: 1, count: 1, gap: 4 } }));
};

const menu = async (...path: string[]) => {
  for (const label of path) await userEvent.click(screen.getByRole("menuitem", { name: label }));
};
const slider = (dialog: HTMLElement, name: string | RegExp) => within(dialog).getByRole<HTMLInputElement>("slider", { name });
const slide = (dialog: HTMLElement, name: string | RegExp, value: string) => fireEvent.change(slider(dialog, name), { target: { value } });
const ok = (dialog: HTMLElement) => userEvent.click(within(dialog).getByRole("button", { name: "OK" }));

const start = async () => {
  seed();
  render(<App />);
  await userEvent.click(within(screen.getByRole("list", { name: "Layers" })).getByRole("button", { name: "Box A" }));
  await menu("Layer", "Smart Objects", "Convert to Smart Object");
  await waitFor(() => expect(smart()?.type).toBe("smart"));
};

vi.setConfig({ testTimeout: 30_000 });

describe("Filter ▸ Sharpen ▸ Smart Sharpen", () => {
  it("is in the Filter menu, between Noise and the folders after it", async () => {
    await start();
    await menu("Filter");
    const groups = screen.getAllByRole("menuitem").map((m) => m.textContent ?? "");
    expect(groups.findIndex((t) => t.startsWith("Sharpen"))).toBeGreaterThan(groups.findIndex((t) => t.startsWith("Noise")));
    await menu("Sharpen");
    expect(screen.getByRole("menuitem", { name: "Smart Sharpen…" })).toBeInTheDocument();
  });

  it("opens with a preview, sets halos light and dark apart, and adds a smart filter", async () => {
    await start();
    await menu("Filter", "Sharpen", "Smart Sharpen…");
    const dialog = await screen.findByRole("dialog", { name: "Smart Sharpen" });
    expect(within(dialog).getByRole("checkbox", { name: "Preview" })).toBeChecked();
    expect(slider(dialog, "Reduce Light Halos").value).toBe("0");
    slide(dialog, "Reduce Light Halos", "70");
    slide(dialog, "Reduce Dark Halos", "25");
    slide(dialog, "Reduce Noise", "30");
    // The angle is for a motion blur only.
    expect(within(dialog).queryByRole("spinbutton", { name: /Angle/ })).toBeNull();
    await userEvent.selectOptions(within(dialog).getByRole("combobox", { name: "Remove" }), "Motion Blur");
    fireEvent.change(within(dialog).getByRole("spinbutton", { name: /Angle/ }), { target: { value: "30" } });
    fireEvent.blur(within(dialog).getByRole("spinbutton", { name: /Angle/ }));
    // Shadows and Highlights fold away until wanted.
    expect(within(dialog).queryByRole("slider", { name: "Fade Amount" })).toBeNull();
    await userEvent.click(within(dialog).getByRole("button", { name: /Shadows \/ Highlights/ }));
    slide(within(dialog).getByRole("group", { name: "Highlights" }), "Fade Amount", "40");
    await ok(dialog);
    await waitFor(() =>
      expect(lastFilter()).toMatchObject({ kind: "smartSharpen", amount: 200, radius: 1, reduceNoise: 30, remove: "motion", angle: 30, lightHalos: 70, darkHalos: 25 })
    );
    expect(lastFilter()).toMatchObject({ highlights: { fade: 40, tonalWidth: 50, radius: 1 }, shadows: { fade: 0 } });
    // Listed on the layer like any smart filter, with its settings in the tooltip.
    expect(within(screen.getByRole("list", { name: "Layers" })).getByText("Smart Sharpen")).toBeInTheDocument();
  });

  it("has nothing to reset on a fresh filter, until a control moves", async () => {
    await start();
    await menu("Filter", "Sharpen", "Smart Sharpen…");
    const dialog = await screen.findByRole("dialog", { name: "Smart Sharpen" });
    const reset = () => within(dialog).getByRole("button", { name: "Reset to defaults" });
    expect(reset()).toBeDisabled();
    slide(dialog, "Reduce Light Halos", "55");
    await userEvent.click(within(dialog).getByRole("button", { name: /Shadows \/ Highlights/ }));
    slide(within(dialog).getByRole("group", { name: "Highlights" }), "Fade Amount", "40");
    expect(reset()).toBeEnabled();
    await userEvent.click(reset());
    expect(slider(dialog, "Reduce Light Halos").value).toBe("0");
    expect(slider(within(dialog).getByRole("group", { name: "Highlights" }), "Fade Amount").value).toBe("0");
    expect(reset()).toBeDisabled();
  });

  it("re-opens with its settings, and Reset goes back to the factory ones with the halos off", async () => {
    await start();
    await menu("Filter", "Sharpen", "Smart Sharpen…");
    let dialog = await screen.findByRole("dialog", { name: "Smart Sharpen" });
    slide(dialog, "Reduce Light Halos", "55");
    await ok(dialog);
    await waitFor(() => expect(lastFilter()).toMatchObject({ lightHalos: 55 }));
    await userEvent.dblClick(within(screen.getByRole("list", { name: "Layers" })).getByText("Smart Sharpen"));
    dialog = await screen.findByRole("dialog", { name: "Smart Sharpen" });
    expect(slider(dialog, "Reduce Light Halos").value).toBe("55");
    await userEvent.click(within(dialog).getByRole("button", { name: "Reset to defaults" }));
    expect(slider(dialog, "Reduce Light Halos").value).toBe("0");
    expect(within(dialog).getByRole("button", { name: "Reset to defaults" })).toBeDisabled();
    await ok(dialog);
    await waitFor(() => expect(lastFilter()).toMatchObject({ lightHalos: 0, amount: 200 }));
  });
});

describe("Filter ▸ Noise ▸ Reduce Noise", () => {
  it("has a slider for luminance noise and one for colour noise", async () => {
    await start();
    await menu("Filter", "Noise", "Reduce Noise…");
    const dialog = await screen.findByRole("dialog", { name: "Reduce Noise" });
    expect(within(dialog).getByRole("group", { name: "Luminance Noise" })).toBeInTheDocument();
    expect(within(dialog).getByRole("group", { name: "Colour Noise" })).toBeInTheDocument();
    // Strength 6 is 60 %.
    expect(slider(dialog, "Luminance").value).toBe("60");
    expect(slider(dialog, "Colour").value).toBe("45");
    slide(dialog, "Luminance", "35");
    slide(dialog, "Colour", "80");
    await ok(dialog);
    await waitFor(() => expect(lastFilter()).toMatchObject({ kind: "reduceNoise", strength: 3.5, reduceColorNoise: 80, preserveDetails: 60 }));
  });
});
