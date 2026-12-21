import { afterEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import App from "./App";
import { STORAGE_KEY } from "./lib/storage";
import { PX_PER_MM } from "./lib/units";
import { makeWarp } from "./lib/warpText";
import { outward } from "./lib/textLayout";
import type { AppState, LabelDesign, LabelElement, NumberElement, TextElement } from "./types";

/**
 * Warp for type, and type round a closed shape, through the real editor:
 * the Warp controls in Properties, the warp drawn as type (a mesh of cells
 * that each hold the words), the words changed while the warp stays, and a
 * Type tool click on a circle's outline. jsdom lays nothing out, so how it
 * looks is checked in a browser; what is stored and what is drawn with is
 * checked here.
 */

vi.setConfig({ testTimeout: 30_000 });

const saved = () => JSON.parse(localStorage.getItem(STORAGE_KEY) ?? "null") as AppState | null;
const layer = (name: string) => saved()?.designs[0].elements.find((e) => e.name === name);
const warpOf = (name: string) => layer(name)?.warp;

const TYPOGRAPHY = {
  fontFamily: "Arial, Helvetica, sans-serif",
  fontSize: 18,
  fontWeight: 700,
  italic: false,
  underline: false,
  color: "#000000",
  align: "center",
  verticalAlign: "middle",
  letterSpacing: 0,
  lineHeight: 1.2,
  textTransform: "none",
} as const;
const NB = { style: "none", width: 0, color: "#000000", radius: 0 } as const;

const headline = (extra: Partial<TextElement> = {}): LabelElement =>
  ({ id: "head", type: "text", name: "Headline", x: 10, y: 20, width: 80, height: 10, rotation: 0, visible: true, text: "Wildflower honey", typography: { ...TYPOGRAPHY }, ...extra }) as LabelElement;

const start = async (elements: LabelElement[]) => {
  const design: LabelDesign = { id: "d1", name: "Warp", width: 100, height: 60, unit: "mm", background: "#ffffff", border: { ...NB }, fonts: [], elements };
  localStorage.setItem(STORAGE_KEY, JSON.stringify({ version: 1, designs: [design], activeId: "d1", print: { startNumber: 1, count: 1, gap: 4 } }));
  render(<App />);
  await userEvent.keyboard("{Control>}1{/Control}");
};

const viewport = () => document.querySelector(".canvas-viewport") as HTMLElement;
const pick = async (name: string, tab: string) => {
  await userEvent.click(screen.getByRole("button", { name: `Select ${name}` }));
  await userEvent.click(screen.getByRole("tab", { name: tab }));
};
const warpUi = () => within(screen.getByTestId("warp-text"));
const setSlider = (name: RegExp, value: number) => fireEvent.change(warpUi().getByRole("slider", { name }), { target: { value: String(value) } });
/** The cells the canvas draws a warped layer with. */
const cells = () => [...document.querySelectorAll<HTMLElement>(".canvas-viewport [data-warped-type] > div")];

afterEach(() => localStorage.clear());

describe("Warp on a type layer", () => {
  it("bends the layer with a style, a bend and the two distortions, each as it is set", async () => {
    await start([headline()]);
    await pick("Headline", "Text");
    expect(warpUi().getByRole("combobox", { name: "Style" })).toHaveValue("none");
    // Nothing to slide until there is a style.
    expect(warpUi().queryByRole("slider", { name: /^Bend/ })).toBeNull();

    await userEvent.selectOptions(warpUi().getByRole("combobox", { name: "Style" }), "arc");
    await waitFor(() => expect(warpOf("Headline")).toMatchObject({ style: "arc", bend: 50, aspect: 8 }));
    expect(warpOf("Headline")?.grid).toEqual(makeWarp({ width: 80, height: 10 }, "arc", 50).grid);

    setSlider(/^Bend/, -30);
    await waitFor(() => expect(warpOf("Headline")?.bend).toBe(-30));
    setSlider(/^Horizontal distortion/, 25);
    setSlider(/^Vertical distortion/, -40);
    await waitFor(() => expect(warpOf("Headline")).toMatchObject({ style: "arc", bend: -30, horizontal: 25, vertical: -40 }));
    await userEvent.click(warpUi().getByRole("button", { name: "Vertical" }));
    await waitFor(() => expect(warpOf("Headline")?.axis).toBe("vertical"));
    expect(warpOf("Headline")?.grid).toEqual(makeWarp({ width: 80, height: 10 }, "arc", -30, { horizontal: 25, vertical: -40, axis: "vertical" }).grid);
    // The six styles asked for are all there (with the rest of the Warp Style menu).
    const offered = within(warpUi().getByRole("combobox", { name: "Style" })).getAllByRole("option").map((o) => o.textContent);
    for (const name of ["None", "Arc", "Arch", "Flag", "Wave", "Bulge", "Rise"]) expect(offered).toContain(name);
    expect(offered).not.toContain("Custom (Free Transform)");
  });

  it("draws the warped layer as type: the words in every cell of a mesh, and no picture of them", async () => {
    await start([headline({ warp: makeWarp({ width: 80, height: 10 }, "flag", 50) })]);
    await waitFor(() => expect(cells().length).toBeGreaterThan(10));
    for (const cell of cells()) {
      expect(cell.textContent).toBe("Wildflower honey");
      expect(cell.style.transform).toMatch(/^matrix\(/);
      expect(cell.style.clipPath).toMatch(/^polygon\(/);
    }
    // The words are met once by the spell check and by assistive tech.
    expect(cells().filter((c) => c.getAttribute("data-text-layer") === "head")).toHaveLength(1);
    expect(cells().filter((c) => c.getAttribute("aria-hidden") !== "true")).toHaveLength(1);
    // No displacement filter stands in for it.
    const frame = document.querySelector<HTMLElement>(".canvas-viewport [data-warped-type]")!;
    expect(frame.style.filter).toBe("");
  });

  it("the words change and the warp stays; a resized box gets the arc made again for it", async () => {
    await start([headline({ warp: makeWarp({ width: 80, height: 10 }, "arc", 50, { horizontal: 20 }) })]);
    await pick("Headline", "Text");
    const content = screen.getByRole("textbox", { name: "Content" });
    fireEvent.change(content, { target: { value: "Raw & unfiltered" } });
    await waitFor(() => expect((layer("Headline") as TextElement).text).toBe("Raw & unfiltered"));
    expect(warpOf("Headline")).toMatchObject({ style: "arc", bend: 50, horizontal: 20 });
    await waitFor(() => expect(cells()[0].textContent).toBe("Raw & unfiltered"));
    expect(cells().every((c) => c.textContent === "Raw & unfiltered")).toBe(true);
    // The controls still show the warp, ready to change.
    expect(warpUi().getByRole("combobox", { name: "Style" })).toHaveValue("arc");
    expect(warpUi().getByRole("slider", { name: /^Bend/ })).toHaveValue("50");

    // A narrower box: the arc is made again for it, the same quarter turn.
    await userEvent.click(screen.getByRole("tab", { name: "Layer" }));
    const width = screen.getByRole("spinbutton", { name: /^Width/ });
    fireEvent.change(width, { target: { value: "40" } });
    fireEvent.blur(width);
    await waitFor(() => expect(layer("Headline")?.width).toBe(40));
    expect(warpOf("Headline")).toMatchObject({ style: "arc", bend: 50, horizontal: 20, aspect: 4 });
    expect(warpOf("Headline")?.grid).toEqual(makeWarp({ width: 40, height: 10 }, "arc", 50, { horizontal: 20 }).grid);
  });

  it("None takes the warp off, and undo brings it back", async () => {
    await start([headline({ warp: makeWarp({ width: 80, height: 10 }, "bulge", 60) })]);
    await pick("Headline", "Text");
    await userEvent.selectOptions(warpUi().getByRole("combobox", { name: "Style" }), "none");
    await waitFor(() => expect(warpOf("Headline")).toBeUndefined());
    expect(cells()).toHaveLength(0);
    (document.activeElement as HTMLElement | null)?.blur();
    await userEvent.keyboard("{Control>}z{/Control}");
    await waitFor(() => expect(warpOf("Headline")).toMatchObject({ style: "bulge", bend: 60 }));
    expect(cells().length).toBeGreaterThan(0);
  });

  it("a serial number can be warped too, and counts on under the warp", async () => {
    const serial = { id: "n", type: "number", name: "Serial", x: 10, y: 20, width: 40, height: 8, rotation: 0, visible: true, prefix: "No. ", suffix: "", padTo: 3, typography: { ...TYPOGRAPHY } } as NumberElement;
    await start([serial]);
    await pick("Serial", "Numbering");
    await userEvent.selectOptions(warpUi().getByRole("combobox", { name: "Style" }), "rise");
    await waitFor(() => expect(warpOf("Serial")).toMatchObject({ style: "rise", bend: 50 }));
    await waitFor(() => expect(cells().length).toBeGreaterThan(0));
    expect(cells()[0].textContent).toBe("No. 001");
  });

  it("opens from the Type tool's options bar", async () => {
    await start([headline()]);
    await userEvent.click(screen.getByRole("button", { name: "Select Headline" }));
    await userEvent.keyboard("t");
    await userEvent.click(screen.getByRole("button", { name: /^Warp…/ }));
    expect(screen.getByTestId("warp-text")).toBeInTheDocument();
  });
});

describe("Type round a shape", () => {
  const ring = { id: "ring", type: "shape", name: "Ring", x: 30, y: 10, width: 40, height: 40, rotation: 0, visible: true, shape: "ellipse", fill: "#f6e7b0", border: { ...NB } } as LabelElement;
  const at = (mm: number) => mm * PX_PER_MM;

  it("a Type tool click on a circle's outline sets the type round its outside, centred where it was clicked", async () => {
    await start([ring]);
    await userEvent.click(screen.getByRole("button", { name: "Select Ring" }));
    await userEvent.keyboard("t");
    // Over the outline the pointer says a click will set type along it; a little way off it is still within reach.
    fireEvent.pointerMove(viewport(), { clientX: at(50), clientY: at(8.5) });
    expect(viewport().style.cursor).toContain("data:image/svg+xml");
    fireEvent.pointerMove(viewport(), { clientX: at(50), clientY: at(30) });
    expect(viewport().style.cursor).not.toContain("data:image/svg+xml");

    fireEvent.pointerDown(viewport(), { button: 0, clientX: at(50), clientY: at(8.5) });
    fireEvent.pointerUp(window, { clientX: at(50), clientY: at(8.5) });
    await waitFor(() => expect(saved()?.designs[0].elements).toHaveLength(2));
    const el = saved()?.designs[0].elements[1] as TextElement;
    expect(el).toMatchObject({ x: 30, y: 10, width: 40, height: 40 });
    const sp = el.textPath!.path.subpaths[0];
    expect(sp.closed).toBe(true);
    // Clockwise, so the type stands outside the ring.
    expect(outward(sp)).toEqual(sp);
    // Anchored at the click even though the tool's type is not left-aligned by then.
    expect(el.textPath?.offset).toBeDefined();
    const drawn = document.querySelector(".canvas-viewport [data-type-on-path] textPath");
    expect(drawn?.textContent).toBe("New text");
  });
});
