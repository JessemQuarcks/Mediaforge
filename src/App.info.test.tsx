import { afterEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import App from "./App";
import { STORAGE_KEY } from "./lib/storage";
import { WORKSPACE_KEY } from "./lib/workspace";
import { PX_PER_MM } from "./lib/units";
import type { LabelDesign, LabelElement } from "./types";

/**
 * The Info panel: the colour under the pointer, where the pointer is, the
 * size of what is selected or dragged, the Measure tool's readings and the
 * selected layer's details.
 */

vi.setConfig({ testTimeout: 30_000 });

// There is no canvas under test: the label reads as 1 px per mm, red on its left half and blue on its right.
vi.mock("./lib/selection/compose", async (original) => ({
  ...(await original<typeof import("./lib/selection/compose")>()),
  composeRgba: vi.fn(async (design: LabelDesign) => {
    const width = Math.round(design.width);
    const height = Math.round(design.height);
    const data = new Uint8ClampedArray(width * height * 4);
    for (let y = 0; y < height; y += 1) {
      for (let x = 0; x < width; x += 1) data.set(x < width / 2 ? [255, 0, 0, 255] : [0, 0, 255, 255], (y * width + x) * 4);
    }
    return { width, height, data };
  }),
}));

const box = (id: string, x: number, y: number, width: number, height: number, more: Record<string, unknown> = {}): LabelElement =>
  ({
    id,
    name: `Box ${id}`,
    type: "shape",
    shape: "rect",
    x,
    y,
    width,
    height,
    rotation: 0,
    visible: true,
    fill: "#ff0000",
    border: { style: "none", width: 0, color: "#000000", radius: 0 },
    ...more,
  }) as unknown as LabelElement;

const start = async (extra: Partial<LabelDesign> = {}) => {
  const design: LabelDesign = {
    id: "d1",
    name: "Seeded",
    width: 100,
    height: 50,
    unit: "mm",
    background: "#ffffff",
    border: { style: "none", width: 0, color: "#000000", radius: 0 },
    fonts: [],
    elements: [],
    ...extra,
  };
  localStorage.setItem(STORAGE_KEY, JSON.stringify({ version: 1, designs: [design], activeId: "d1", print: { startNumber: 1, count: 1, gap: 4 } }));
  render(<App />);
  // 100 %: 1 mm is exactly PX_PER_MM screen pixels.
  await userEvent.keyboard("{Control>}1{/Control}");
};

const mm = (v: number) => v * PX_PER_MM;
const at = (x: number, y: number, more: Record<string, unknown> = {}) => ({ button: 0, clientX: mm(x), clientY: mm(y), ...more });
const viewport = () => document.querySelector(".canvas-viewport") as HTMLElement;
const savedWs = () => JSON.parse(localStorage.getItem(WORKSPACE_KEY) ?? "{}");

/** Bring the Info tab to the front of the group it shares with the Navigator. */
const showInfo = async () => {
  await userEvent.click(screen.getByRole("tab", { name: "Info" }));
  return screen.getByRole("region", { name: "Info panel" });
};
const panel = () => screen.getByRole("region", { name: "Info panel" });
const group = (name: string) => within(panel()).getByRole("group", { name });
/** The value beside a label ("X", "W", …) in one part of the panel. */
const value = (part: string, label: string) => (group(part).querySelector(`[data-info-row="${label}"] [data-info-value]`)?.textContent ?? "").trim();
const line = (part: string, label: string) => (group(part).querySelector(`[data-info-line="${label}"]`)?.textContent ?? "").trim();

afterEach(() => vi.restoreAllMocks());

describe("the Info panel in the workspace", () => {
  it("is a tab beside the Navigator, and comes to the front when its tab is clicked", async () => {
    await start();
    expect(screen.getByRole("region", { name: "Navigator panel" })).toBeInTheDocument();
    expect(screen.queryByRole("region", { name: "Info panel" })).toBeNull();
    const info = await showInfo();
    expect(within(info).getByRole("group", { name: "First colour readout" })).toBeInTheDocument();
    expect(screen.queryByRole("region", { name: "Navigator panel" })).toBeNull();
  });

  it("opens and closes with F8 and from the Window menu", async () => {
    await start();
    await showInfo();
    await userEvent.keyboard("{F8}");
    expect(screen.queryByRole("region", { name: "Info panel" })).toBeNull();
    expect(savedWs().panels.info.visible).toBe(false);
    await userEvent.keyboard("{F8}");
    expect(panel()).toBeInTheDocument();
    await userEvent.click(screen.getByRole("menuitem", { name: "Window" }));
    await userEvent.click(screen.getByRole("menuitemcheckbox", { name: /^Info( |$)/ }));
    expect(screen.queryByRole("region", { name: "Info panel" })).toBeNull();
  });

  it("can be pulled out of its tab group like any other panel", async () => {
    await start();
    const info = await showInfo();
    await userEvent.click(within(info).getByRole("button", { name: "Options for Info panel" }));
    await userEvent.click(screen.getByRole("menuitem", { name: "Separate Info from tabs" }));
    expect(screen.getByRole("region", { name: "Navigator panel" })).toBeInTheDocument();
    expect(panel()).toBeInTheDocument();
    expect(savedWs().panels.info.group).toBeNull();
  });
});

describe("following the pointer", () => {
  it("shows where the pointer is on the label, and nothing once it leaves", async () => {
    await start();
    await showInfo();
    expect(value("Pointer position", "X")).toBe("");
    fireEvent.pointerMove(viewport(), at(12.5, 30));
    expect(value("Pointer position", "X")).toBe("12.5");
    expect(value("Pointer position", "Y")).toBe("30");
    fireEvent.pointerMove(viewport(), at(80.25, 4));
    expect(value("Pointer position", "X")).toBe("80.25");
    fireEvent.pointerLeave(viewport());
    expect(value("Pointer position", "X")).toBe("");
    expect(value("Pointer position", "Y")).toBe("");
  });

  it("reads the colour under the pointer in both readouts", async () => {
    await start();
    await showInfo();
    fireEvent.pointerMove(viewport(), at(10, 10));
    await waitFor(() => expect(value("First colour readout", "R")).toBe("255"));
    expect(value("First colour readout", "G")).toBe("0");
    expect(value("First colour readout", "B")).toBe("0");
    // The second readout separates the same pixel into inks.
    expect(value("Second colour readout", "C")).toMatch(/^\d+%!?$/);
    expect(value("Second colour readout", "K")).toMatch(/^\d+%!?$/);
    fireEvent.pointerMove(viewport(), at(90, 10));
    expect(value("First colour readout", "R")).toBe("0");
    expect(value("First colour readout", "B")).toBe("255");
    // Off the label there is no pixel to read.
    fireEvent.pointerMove(viewport(), at(150, 10));
    expect(value("First colour readout", "R")).toBe("");
  });

  it("lets each readout be switched from its eyedropper, and remembers the choice", async () => {
    await start();
    await showInfo();
    fireEvent.pointerMove(viewport(), at(10, 10));
    await waitFor(() => expect(value("First colour readout", "R")).toBe("255"));
    await userEvent.selectOptions(within(group("Second colour readout")).getByRole("combobox", { name: "Second colour readout" }), "HSB Colour");
    expect(value("Second colour readout", "H")).toBe("0°");
    expect(value("Second colour readout", "S")).toBe("100%");
    await userEvent.selectOptions(within(group("First colour readout")).getByRole("combobox", { name: "First colour readout" }), "Web Colour");
    expect(value("First colour readout", "#")).toBe("FF0000");
    expect(savedWs().infoPanel).toMatchObject({ first: "web", second: "hsb" });
  });

  it("shows coordinates in the unit picked, pixels at the document's resolution", async () => {
    await start({ resolution: 254 });
    await showInfo();
    fireEvent.pointerMove(viewport(), at(10, 20));
    expect(value("Pointer position", "X")).toBe("10");
    await userEvent.selectOptions(within(group("Pointer position")).getByRole("combobox", { name: "Units" }), "Pixels");
    expect(value("Pointer position", "X")).toBe("100");
    expect(value("Pointer position", "Y")).toBe("200");
    expect(savedWs().infoPanel.unit).toBe("px");
  });
});

describe("the Measure tool's readings", () => {
  it("follows a measurement while it is dragged, and keeps it afterwards", async () => {
    await start();
    await showInfo();
    expect(within(panel()).queryByRole("group", { name: "Measure" })).toBeNull();
    await userEvent.keyboard("i");
    fireEvent.pointerDown(viewport(), at(10, 10));
    fireEvent.pointerMove(window, at(40, 50));
    // Still dragging: the line's own numbers take the second readout's place.
    expect(value("Drag readout", "L")).toBe("50");
    expect(value("Drag readout", "A")).toBe("-53.1°");
    expect(value("Size", "W")).toBe("30");
    expect(value("Size", "H")).toBe("40");
    expect(value("Measure", "L")).toBe("50 mm");
    fireEvent.pointerMove(window, at(40, 10));
    expect(value("Measure", "L")).toBe("30 mm");
    expect(value("Measure", "A")).toBe("0°");
    fireEvent.pointerUp(window, at(40, 10));
    // Let go: the readouts are back, and the measurement stays.
    await waitFor(() => expect(within(panel()).queryByRole("group", { name: "Drag readout" })).toBeNull());
    expect(group("Second colour readout")).toBeInTheDocument();
    expect(value("Measure", "X")).toBe("10");
    expect(value("Measure", "Y")).toBe("10");
    expect(value("Measure", "W")).toBe("30");
    expect(value("Measure", "H")).toBe("0");
    expect(value("Measure", "L")).toBe("30 mm");
  });

  it("reads a protractor's two lengths and the angle between them, and counts markers", async () => {
    await start({
      annotations: {
        measures: [{ id: "m", a: { x: 10, y: 10 }, b: { x: 40, y: 10 }, c: { x: 10, y: 30 } }],
        counts: [
          { id: "c1", x: 5, y: 5 },
          { id: "c2", x: 6, y: 6 },
        ],
        notes: [],
      },
    });
    await showInfo();
    expect(value("Measure", "L1")).toBe("30 mm");
    expect(value("Measure", "L2")).toBe("20 mm");
    expect(value("Measure", "A")).toBe("90°");
    expect(line("Measure", "Count")).toBe("Count:2");
  });
});

describe("the current layer", () => {
  it("says there is none until one is selected, then gives its details", async () => {
    await start({ elements: [box("a", 10, 5, 30, 20, { opacity: 60, rotation: 15 })] });
    await showInfo();
    expect(within(group("Layer")).getByText("No layer selected")).toBeInTheDocument();
    expect(value("Size", "W")).toBe("");
    fireEvent.pointerDown(document.querySelector('[data-element-id="a"]') as HTMLElement, at(20, 15));
    fireEvent.pointerUp(window, at(20, 15));
    await waitFor(() => expect(group("Layer").querySelector("[data-info-layer-name]")?.textContent).toBe("Box a"));
    expect(value("Layer", "X")).toBe("10");
    expect(value("Layer", "Y")).toBe("5");
    expect(value("Layer", "W")).toBe("30");
    expect(value("Layer", "H")).toBe("20");
    expect(line("Layer", "Kind")).toBe("Kind:Shape");
    expect(line("Layer", "Rotation")).toBe("Rotation:15°");
    expect(line("Layer", "Opacity")).toBe("Opacity:60%");
    expect(line("Layer", "Blend mode")).toBe("Blend mode:Normal");
    // With nothing dragged or selected in pixels, the size is the layer's.
    expect(value("Size", "W")).toBe("30");
    expect(value("Size", "H")).toBe("20");
  });

  it("follows a layer as it is dragged: how far it has moved, and where it is now", async () => {
    await start({ elements: [box("a", 10, 5, 30, 20)] });
    await showInfo();
    const el = document.querySelector('[data-element-id="a"]') as HTMLElement;
    fireEvent.pointerDown(el, at(20, 15));
    fireEvent.pointerMove(window, at(26, 23, { ctrlKey: true }));
    expect(value("Drag readout", "ΔX")).toBe("6");
    expect(value("Drag readout", "ΔY")).toBe("8");
    expect(value("Drag readout", "L")).toBe("10");
    expect(value("Layer", "X")).toBe("16");
    expect(value("Layer", "Y")).toBe("13");
    fireEvent.pointerUp(window, at(26, 23, { ctrlKey: true }));
    await waitFor(() => expect(within(panel()).queryByRole("group", { name: "Drag readout" })).toBeNull());
    expect(value("Layer", "X")).toBe("16");
  });

  it("sums up several selected layers", async () => {
    await start({ elements: [box("a", 10, 5, 30, 20), box("b", 50, 10, 20, 30)] });
    await showInfo();
    await userEvent.keyboard("{Control>}a{/Control}");
    await waitFor(() => expect(within(group("Layer")).getByText("2 layers selected")).toBeInTheDocument());
    expect(value("Layer", "X")).toBe("10");
    expect(value("Layer", "W")).toBe("60");
    expect(value("Layer", "H")).toBe("35");
  });
});

describe("document status, hints and the panel's options", () => {
  it("shows the document's size and profile, and the hint of the tool in hand", async () => {
    await start({ resolution: 254 });
    await showInfo();
    expect(line("Document", "Dimensions")).toBe("Dimensions:100 × 50 mm (1,000 × 500 px) · 254 ppi");
    expect(line("Document", "Profile")).toBe("Profile:RGB/8 · sRGB IEC61966-2.1");
    const hint = () => panel().querySelector("[data-info-hint]")?.textContent ?? "";
    const before = hint();
    expect(before.length).toBeGreaterThan(10);
    await userEvent.keyboard("i");
    expect(hint()).not.toBe(before);
    expect(hint().length).toBeGreaterThan(10);
  });

  it("chooses what is shown from its options, and keeps the choices", async () => {
    await start();
    await showInfo();
    await userEvent.click(within(panel()).getByRole("button", { name: "Info panel options" }));
    const dialog = screen.getByRole("dialog", { name: "Info panel options" });
    await userEvent.click(within(dialog).getByRole("switch", { name: "Layer details" }));
    await userEvent.click(within(dialog).getByRole("switch", { name: "Tool hints" }));
    await userEvent.click(within(dialog).getByRole("switch", { name: "Zoom" }));
    await userEvent.click(within(dialog).getByRole("switch", { name: "Tool" }));
    await userEvent.selectOptions(within(dialog).getByRole("combobox", { name: "Units" }), "Inches");
    await userEvent.click(within(dialog).getByRole("button", { name: "Done" }));
    expect(within(panel()).queryByRole("group", { name: "Layer" })).toBeNull();
    expect(panel().querySelector("[data-info-hint]")?.textContent).toBe("");
    expect(line("Document", "Zoom")).toBe("Zoom:100%");
    expect(line("Document", "Tool")).toBe("Tool:Move");
    expect(line("Document", "Dimensions")).toContain("3.937 × 1.969 in");
    expect(savedWs().infoPanel).toMatchObject({ showLayer: false, showHints: false, unit: "in", status: { zoom: true, tool: true } });

    // Reset puts everything back.
    await userEvent.click(within(panel()).getByRole("button", { name: "Info panel options" }));
    await userEvent.click(within(screen.getByRole("dialog", { name: "Info panel options" })).getByRole("button", { name: "Reset to defaults" }));
    expect(savedWs().infoPanel).toMatchObject({ showLayer: true, showHints: true, unit: "document" });
  });
});
