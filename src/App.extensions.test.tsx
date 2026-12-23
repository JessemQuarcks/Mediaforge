import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import App from "./App";
import { STORAGE_KEY } from "./lib/storage";
import { PX_PER_MM } from "./lib/units";
import { LIMITS } from "./lib/extensions/host";
import { getExtensions, installExtension, resetExtensions, setExtensionEnabled } from "./lib/extensions/manager";
import { setSpawner } from "./lib/extensions/sandbox";
import type { AppState, LabelDesign, RasterElement, SmartObjectElement } from "./types";
import { INVERT_KIT } from "./test/extensionSamples";
import { inlineSpawner, killSandboxes } from "./test/extensionSandbox";

/**
 * Extensions, end to end: one added from its file in Edit ▸ Extensions…,
 * its filter run from the Filter menu with the options it describes, its
 * tool picked from the tool strip and painted with — and both gone again
 * when it is switched off. jsdom has no 2D canvas, so the pixels a stroke
 * commits are caught on their way to PNG.
 */

vi.setConfig({ testTimeout: 30_000 });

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
const saved = () => JSON.parse(localStorage.getItem(STORAGE_KEY) ?? "null") as AppState | null;
const el = <T,>(name: string) => saved()?.designs[0].elements.find((e) => e.name === name) as T | undefined;
const viewport = () => document.querySelector(".canvas-viewport") as HTMLElement;
const lastPaint = () => [...hoisted.encoded].reverse().find((img) => img.width === PX_W && img.height === PX_H);
const pixel = (x: number, y: number) => {
  const img = lastPaint()!;
  return Array.from(img.data.slice((y * img.width + x) * 4, (y * img.width + x) * 4 + 4));
};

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
    elements: [
      { id: "box", type: "shape", name: "Box A", x: 2, y: 2, width: 8, height: 5, rotation: 0, visible: true, fill: "#336699", border: { style: "none", width: 0, color: "#000000", radius: 0 } },
      { id: "paint", type: "raster", name: "Paint", x: 0, y: 0, width: 20, height: 10, rotation: 0, visible: true, src: "", pxWidth: PX_W, pxHeight: PX_H },
    ],
  };
  localStorage.setItem(STORAGE_KEY, JSON.stringify({ version: 1, designs: [design], activeId: "d1", print: { startNumber: 1, count: 1, gap: 2 } }));
};

const menu = async (...path: (string | RegExp)[]) => {
  for (const name of path) await userEvent.click(await screen.findByRole("menuitem", { name }));
};
const layer = (name: string) => within(screen.getByRole("list", { name: "Layers" })).getByRole("button", { name });
const at = (mm: number) => mm * PX_PER_MM;
const press = (p: [number, number]) => fireEvent.pointerDown(viewport(), { button: 0, clientX: at(p[0]), clientY: at(p[1]) });
const move = (p: [number, number]) => fireEvent.pointerMove(window, { clientX: at(p[0]), clientY: at(p[1]) });
const release = (p: [number, number]) => fireEvent.pointerUp(window, { clientX: at(p[0]), clientY: at(p[1]) });

const limits = { ...LIMITS };
beforeEach(() => {
  hoisted.encoded.length = 0;
  setSpawner(inlineSpawner);
  seed();
});
afterEach(() => {
  resetExtensions();
  killSandboxes();
  setSpawner(null);
  Object.assign(LIMITS, limits);
});

describe("extensions in the editor", () => {
  it("has nothing of an extension's until one is added", async () => {
    render(<App />);
    expect(screen.queryByRole("button", { name: /^Extension tools/ })).not.toBeInTheDocument();
    await menu("Filter", "Extensions");
    expect(screen.getByRole("menuitem", { name: "No extension filters" })).toHaveAttribute("aria-disabled", "true");
    expect(screen.getByRole("menuitem", { name: "Extensions…" })).toBeInTheDocument();
  });

  it("adds an extension from the Edit menu, and its filters and tools appear", async () => {
    render(<App />);
    await menu("Edit", "Extensions…");
    const dialog = await screen.findByRole("dialog", { name: "Extensions" });
    await userEvent.upload(within(dialog).getByLabelText("Extension file"), new File([INVERT_KIT], "invert-kit.js", { type: "text/javascript" }));
    await waitFor(() => expect(within(dialog).getByTestId("extension-status")).toHaveTextContent("Running"));
    await userEvent.click(within(dialog).getByRole("button", { name: "Done" }));

    expect(await screen.findByRole("button", { name: "Extension tools" })).toBeInTheDocument();
    await menu("Filter", "Extensions");
    // Under the extension's name; "…" where there are options to set first.
    expect(["Invert…", "Glow…", "Flip"].map((name) => !!screen.queryByRole("menuitem", { name }))).toEqual([true, true, true]);
  });

  it("runs an extension's filter with its own options, as a smart filter that can be edited again", async () => {
    await installExtension("invert-kit.js", INVERT_KIT);
    render(<App />);
    await userEvent.click(layer("Box A"));
    await menu("Layer", "Smart Objects", "Convert to Smart Object");
    await waitFor(() => expect(el<SmartObjectElement>("Box A")?.type).toBe("smart"));

    await menu("Filter", "Extensions", "Invert…");
    const dialog = await screen.findByRole("dialog", { name: "Invert" });
    expect(within(dialog).getByText(/Turns every colour into its opposite\. From the extension “Invert kit”\./)).toBeInTheDocument();
    expect(within(dialog).getByRole("slider", { name: "Strength" })).toHaveValue("100");
    fireEvent.change(within(dialog).getByRole("slider", { name: "Strength" }), { target: { value: "40" } });
    fireEvent.blur(within(dialog).getByRole("slider", { name: "Strength" }));
    await userEvent.click(within(dialog).getByRole("switch", { name: "Invert transparency too" }));
    await userEvent.click(within(dialog).getByRole("button", { name: "OK" }));

    await waitFor(() => expect(el<SmartObjectElement>("Box A")?.filters?.map((f) => f.settings)).toEqual([{ kind: "extension", extension: "test.invert", filter: "invert", name: "Invert", values: { strength: 40, alpha: true } }]));
    expect(await screen.findByText(/Added Invert as a smart filter/)).toBeInTheDocument();

    // The next time it opens on the values it was last run with; Reset goes back to the extension's defaults.
    await menu("Filter", "Extensions", "Invert…");
    const again = await screen.findByRole("dialog", { name: "Invert" });
    expect(within(again).getByRole("slider", { name: "Strength" })).toHaveValue("40");
    await userEvent.click(within(again).getByRole("button", { name: "Reset to defaults" }));
    expect(within(again).getByRole("slider", { name: "Strength" })).toHaveValue("100");
    await userEvent.click(within(again).getByRole("button", { name: "Cancel" }));
    expect(el<SmartObjectElement>("Box A")?.filters).toHaveLength(1);

    // One undo takes the filter off again.
    await userEvent.keyboard("{Control>}z{/Control}");
    await waitFor(() => expect(el<SmartObjectElement>("Box A")?.filters ?? []).toEqual([]));
  });

  it("runs a filter with nothing to set straight away, and keeps how far a filter reaches with its values", async () => {
    await installExtension("invert-kit.js", INVERT_KIT);
    render(<App />);
    await userEvent.click(layer("Box A"));
    await menu("Layer", "Smart Objects", "Convert to Smart Object");
    await waitFor(() => expect(el<SmartObjectElement>("Box A")?.type).toBe("smart"));

    await menu("Filter", "Extensions", "Flip");
    await waitFor(() => expect(el<SmartObjectElement>("Box A")?.filters?.map((f) => f.settings.kind === "extension" && f.settings.filter)).toEqual(["flip"]));
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();

    await menu("Filter", "Extensions", "Glow…");
    const dialog = await screen.findByRole("dialog", { name: "Glow" });
    fireEvent.change(within(dialog).getByRole("spinbutton", { name: "Radius" }), { target: { value: "10" } });
    fireEvent.blur(within(dialog).getByRole("spinbutton", { name: "Radius" }));
    // Its controls depend on its values: picking "hard" brings a colour.
    await userEvent.selectOptions(within(dialog).getByRole("combobox", { name: "Mode" }), "hard");
    expect(await within(dialog).findByLabelText("Tint")).toHaveValue("#ff0000");
    await userEvent.click(within(dialog).getByRole("button", { name: "OK" }));
    await waitFor(() =>
      expect(el<SmartObjectElement>("Box A")?.filters?.at(-1)?.settings).toEqual({ kind: "extension", extension: "test.invert", filter: "glow", name: "Glow", values: { radius: 10, mode: "hard", tint: "#ff0000" }, reach: 20 })
    );
  });

  it("keeps a design that uses an extension's filter when the extension is switched off, and says the filter is missing", async () => {
    await installExtension("invert-kit.js", INVERT_KIT);
    render(<App />);
    await userEvent.click(layer("Box A"));
    await menu("Layer", "Smart Objects", "Convert to Smart Object");
    await waitFor(() => expect(el<SmartObjectElement>("Box A")?.type).toBe("smart"));
    await menu("Filter", "Extensions", "Flip");
    await waitFor(() => expect(el<SmartObjectElement>("Box A")?.filters).toHaveLength(1));
    expect(within(screen.getByRole("list", { name: "Layers" })).getByText("Flip")).toBeInTheDocument();

    await setExtensionEnabled("test.invert", false);
    expect(await within(screen.getByRole("list", { name: "Layers" })).findByText("Flip (extension missing)")).toBeInTheDocument();
    await menu("Filter", "Extensions");
    expect(screen.getByRole("menuitem", { name: "No extension filters" })).toBeInTheDocument();
    // The filter is still on the layer, as it was saved.
    expect(el<SmartObjectElement>("Box A")?.filters).toHaveLength(1);
  });

  it("paints with an extension's tool on the selected pixel layer, as one undo step", async () => {
    await installExtension("invert-kit.js", INVERT_KIT);
    render(<App />);
    // At 100 %, so that pointer positions are label millimetres.
    await userEvent.keyboard("{Control>}1{/Control}");
    await userEvent.click(layer("Paint"));
    await userEvent.click(await screen.findByRole("button", { name: "Extension tools" }));
    await userEvent.click(await screen.findByRole("menuitemcheckbox", { name: "Stamp — Invert kit" }));
    expect(screen.getByRole("button", { name: "Extension tools — Stamp" })).toHaveAttribute("aria-pressed", "true");
    // Its options are in the options bar, as the extension describes them.
    const bar = screen.getByRole("toolbar", { name: "Stamp tool options" });
    fireEvent.change(within(bar).getByRole("spinbutton", { name: "Size" }), { target: { value: "3" } });
    fireEvent.blur(within(bar).getByRole("spinbutton", { name: "Size" }));

    // 2 px to the mm: pressed at (2 mm, 1 mm), dragged to (10 mm, 5 mm).
    press([2, 1]);
    move([10, 5]);
    release([10, 5]);
    await waitFor(() => expect(el<RasterElement>("Paint")?.src).toMatch(/^data:image\/png/));
    // Black is the foreground colour; each stamp is 3 × 3 px from where the pointer was.
    expect(pixel(4, 2)).toEqual([0, 0, 0, 255]);
    expect(pixel(6, 4)).toEqual([0, 0, 0, 255]);
    expect(pixel(7, 4)).toEqual([0, 0, 0, 0]);
    expect(pixel(20, 10)).toEqual([0, 0, 0, 255]);
    expect(pixel(22, 12)).toEqual([0, 0, 0, 255]);
    expect(pixel(30, 15)).toEqual([0, 0, 0, 0]);

    await userEvent.keyboard("{Control>}z{/Control}");
    await waitFor(() => expect(el<RasterElement>("Paint")?.src).toBe(""));
  });

  it("leaves the layer as it was when the tool fails, and says why", async () => {
    await installExtension("invert-kit.js", INVERT_KIT);
    render(<App />);
    await userEvent.keyboard("{Control>}1{/Control}");
    await userEvent.click(layer("Paint"));
    await userEvent.click(await screen.findByRole("button", { name: "Extension tools" }));
    await userEvent.click(await screen.findByRole("menuitemcheckbox", { name: "Stamp — Invert kit" }));
    const bar = screen.getByRole("toolbar", { name: "Stamp tool options" });
    // At its largest size the tool's last step throws.
    fireEvent.change(within(bar).getByRole("spinbutton", { name: "Size" }), { target: { value: "8" } });
    fireEvent.blur(within(bar).getByRole("spinbutton", { name: "Size" }));
    press([2, 1]);
    release([2, 1]);
    expect(await screen.findByText("Stamp stopped: Invert kit: too big to finish The layer is as it was.")).toBeInTheDocument();
    expect(el<RasterElement>("Paint")?.src).toBe("");
    expect(lastPaint()).toBeUndefined();
  });

  it("puts the Move tool back when the picked tool's extension is switched off", async () => {
    await installExtension("invert-kit.js", INVERT_KIT);
    render(<App />);
    await userEvent.click(await screen.findByRole("button", { name: "Extension tools" }));
    await userEvent.click(await screen.findByRole("menuitemcheckbox", { name: "Stamp — Invert kit" }));
    expect(screen.getByRole("toolbar", { name: "Stamp tool options" })).toBeInTheDocument();
    await setExtensionEnabled("test.invert", false);
    await waitFor(() => expect(screen.getByRole("button", { name: "Move tool" })).toHaveAttribute("aria-pressed", "true"));
    expect(screen.queryByRole("button", { name: /^Extension tools/ })).not.toBeInTheDocument();
    expect(getExtensions()[0].status).toBe("off");
  });
});
