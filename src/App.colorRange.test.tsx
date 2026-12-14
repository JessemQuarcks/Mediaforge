import { afterEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import App from "./App";
import { STORAGE_KEY } from "./lib/storage";
import { ACTIONS_KEY } from "./lib/actions/store";
import { PX_PER_MM } from "./lib/units";
import type { AppState, LabelDesign } from "./types";
import type { Rgba } from "./lib/selection/wand";

/**
 * Select ▸ Color Range, end to end. jsdom has no 2D canvas to draw the label
 * with, so the label's pixels are a stand-in: the left half red, the right
 * half blue, with a green square in the blue.
 */
vi.mock("./lib/selection/compose", async (importOriginal) => {
  const actual = await importOriginal<typeof import("./lib/selection/compose")>();
  return {
    ...actual,
    composeRgba: vi.fn(async (design: LabelDesign, opts: { pxPerMm: number }): Promise<Rgba> => {
      const width = Math.round(design.width * opts.pxPerMm);
      const height = Math.round(design.height * opts.pxPerMm);
      const data = new Uint8ClampedArray(width * height * 4);
      for (let y = 0; y < height; y += 1) {
        for (let x = 0; x < width; x += 1) {
          const mm = { x: x / opts.pxPerMm, y: y / opts.pxPerMm };
          const green = mm.x >= 70 && mm.x < 80 && mm.y >= 20 && mm.y < 30;
          const rgb = green ? [0, 200, 0] : mm.x < 50 ? [230, 20, 20] : [20, 40, 220];
          data.set([...rgb, 255], (y * width + x) * 4);
        }
      }
      return { width, height, data };
    }),
  };
});

vi.setConfig({ testTimeout: 30_000 });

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
    elements: [],
  };
  const state: AppState = { version: 1, designs: [design], activeId: "d1", print: { startNumber: 1, count: 1, gap: 2 } };
  localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
};

const start = async () => {
  seed();
  render(<App />);
  // 100 %: 1 mm is PX_PER_MM screen pixels from the label's corner.
  await userEvent.keyboard("{Control>}1{/Control}");
};

const viewport = () => document.querySelector(".canvas-viewport") as HTMLElement;
const at = (mm: number) => mm * PX_PER_MM;
/** A click on the canvas at (x, y) mm. */
const pick = (x: number, y: number, mods: { shiftKey?: boolean; altKey?: boolean } = {}) => {
  fireEvent.pointerDown(viewport(), { button: 0, clientX: at(x), clientY: at(y), ...mods });
  fireEvent.pointerUp(window, { clientX: at(x), clientY: at(y) });
};
const panel = () => screen.getByRole("dialog", { name: "Color Range" });
const share = (): string => within(panel()).getByRole("status", { name: "Selected share" }).textContent ?? "";
const chips = () => within(panel()).queryAllByRole("button", { name: /^Remove (sampled|subtracted) colour/ }).map((b) => b.getAttribute("aria-label"));
const ants = () => document.querySelector('[data-testid="marching-ants"]');
const tint = () => document.querySelector('[data-testid="refine-preview"]');

const openColorRange = async () => {
  await userEvent.click(screen.getByRole("menuitem", { name: "Select" }));
  await userEvent.click(await screen.findByRole("menuitem", { name: "Color Range…" }));
  return screen.findByRole("dialog", { name: "Color Range" });
};

afterEach(() => vi.clearAllMocks());

describe("Color Range", () => {
  it("selects the colour clicked on the canvas, previewing it live, and OK makes it the selection", async () => {
    await start();
    await openColorRange();
    expect(share()).toBe("Nothing picked yet.");
    // The canvas shows the preview (Quick Mask) while the panel is open.
    expect(tint()).not.toBeNull();

    pick(20, 20);
    await waitFor(() => expect(chips()).toEqual(["Remove sampled colour #e61414"]));
    await waitFor(() => expect(share()).toBe("50 % of the label selected."));

    await userEvent.click(within(panel()).getByRole("button", { name: "OK" }));
    expect(screen.queryByRole("dialog", { name: "Color Range" })).toBeNull();
    expect(tint()).toBeNull();
    await waitFor(() => expect(ants()).not.toBeNull());

    // One undo step.
    await userEvent.keyboard("{Control>}z{/Control}");
    await waitFor(() => expect(ants()).toBeNull());
  });

  it("Shift-click adds a colour, Alt-click takes one out, and a chip removes its colour", async () => {
    await start();
    await openColorRange();
    pick(20, 20);
    await waitFor(() => expect(share()).toBe("50 % of the label selected."));

    pick(60, 10, { shiftKey: true });
    // Red and blue: everything but the green square (100 of 5000 mm²).
    await waitFor(() => expect(share()).toBe("98 % of the label selected."));
    pick(75, 25, { shiftKey: true });
    await waitFor(() => expect(share()).toBe("100 % of the label selected."));

    pick(75, 25, { altKey: true });
    await waitFor(() => expect(chips()).toEqual(["Remove sampled colour #e61414", "Remove sampled colour #1428dc", "Remove sampled colour #00c800", "Remove subtracted colour #00c800"]));
    await waitFor(() => expect(share()).toBe("98 % of the label selected."));

    await userEvent.click(within(panel()).getByRole("button", { name: "Remove sampled colour #1428dc" }));
    await waitFor(() => expect(share()).toBe("50 % of the label selected."));
  });

  it("the panel's eyedroppers add and subtract with a plain click", async () => {
    await start();
    await openColorRange();
    await userEvent.click(within(panel()).getByRole("radio", { name: "Add colours" }));
    pick(20, 20);
    pick(60, 10);
    await waitFor(() => expect(chips()).toHaveLength(2));
    await userEvent.click(within(panel()).getByRole("radio", { name: "Subtract colours" }));
    pick(20, 20);
    await waitFor(() => expect(share()).toBe("48 % of the label selected."));
  });

  it("tolerance and fuzziness widen what a colour selects", async () => {
    await start();
    await openColorRange();
    pick(20, 20);
    await waitFor(() => expect(share()).toBe("50 % of the label selected."));
    const tolerance = within(panel()).getByLabelText("Tolerance");
    const fuzziness = within(panel()).getByLabelText("Fuzziness");
    fireEvent.change(fuzziness, { target: { value: "0" } });
    // Wide: the blue and green, far from red, come in part way.
    fireEvent.change(tolerance, { target: { value: "100" } });
    fireEvent.change(fuzziness, { target: { value: "200" } });
    await waitFor(() => expect(Number(/^(\d+)/.exec(share())?.[1])).toBeGreaterThan(80));
    expect(share()).not.toBe("100 % of the label selected.");
    fireEvent.change(tolerance, { target: { value: "0" } });
    fireEvent.change(fuzziness, { target: { value: "0" } });
    await waitFor(() => expect(share()).toBe("50 % of the label selected."));
  });

  it("selects by preset, and inverts", async () => {
    await start();
    await openColorRange();
    fireEvent.change(within(panel()).getByLabelText("Select"), { target: { value: "greens" } });
    await waitFor(() => expect(share()).toBe("2 % of the label selected."));
    // Tolerance belongs to sampled colours only.
    expect(within(panel()).queryByLabelText("Tolerance")).toBeNull();
    await userEvent.click(within(panel()).getByRole("switch", { name: "Invert" }));
    await waitFor(() => expect(share()).toBe("98 % of the label selected."));
    // A click on the canvas means "this colour" again.
    pick(20, 20);
    await waitFor(() => expect((within(panel()).getByLabelText("Select") as HTMLSelectElement).value).toBe("sampled"));
  });

  it("combines with the selection there was", async () => {
    await start();
    await userEvent.keyboard("{Control>}a{/Control}"); // all layers… with nothing to select, then pixels:
    await userEvent.click(screen.getByRole("menuitem", { name: "Select" }));
    await userEvent.click(await screen.findByRole("menuitem", { name: /^All/ }));
    await waitFor(() => expect(ants()).not.toBeNull());
    await openColorRange();
    pick(20, 20);
    await userEvent.click(within(panel()).getByRole("radio", { name: "Subtract" }));
    await waitFor(() => expect(share()).toBe("50 % of the label selected (with the selection there was)."));
    await userEvent.click(within(panel()).getByRole("radio", { name: "Intersect" }));
    await waitFor(() => expect(share()).toBe("50 % of the label selected (with the selection there was)."));
    await userEvent.click(within(panel()).getByRole("radio", { name: "Add" }));
    await waitFor(() => expect(share()).toBe("100 % of the label selected (with the selection there was)."));
  });

  it("Esc leaves the selection as it was; Enter keeps the result", async () => {
    await start();
    await openColorRange();
    pick(20, 20);
    await userEvent.keyboard("{Escape}");
    expect(screen.queryByRole("dialog", { name: "Color Range" })).toBeNull();
    expect(ants()).toBeNull();

    await openColorRange();
    pick(20, 20);
    await waitFor(() => expect(share()).toBe("50 % of the label selected."));
    // From the canvas, not a field: Enter is OK.
    viewport().focus();
    await userEvent.keyboard("{Enter}");
    expect(screen.queryByRole("dialog", { name: "Color Range" })).toBeNull();
    await waitFor(() => expect(ants()).not.toBeNull());
  });

  it("OK with nothing picked changes nothing, and says so", async () => {
    await start();
    await openColorRange();
    await userEvent.click(within(panel()).getByRole("button", { name: "OK" }));
    expect(await screen.findByText(/No colour was sampled/)).toBeInTheDocument();
    expect(ants()).toBeNull();
  });

  it("is recorded as a step of an action", async () => {
    await start();
    await userEvent.click(screen.getByRole("menuitem", { name: "Window" }));
    await userEvent.click(await screen.findByRole("menuitemcheckbox", { name: /^Actions/ }));
    const actions = screen.getByRole("region", { name: "Actions" });
    await userEvent.click(within(actions).getByRole("button", { name: "New action" }));
    await userEvent.click(within(actions).getByRole("button", { name: "Record" }));
    await openColorRange();
    pick(20, 20);
    await waitFor(() => expect(share()).toBe("50 % of the label selected."));
    await userEvent.click(within(panel()).getByRole("button", { name: "OK" }));
    await waitFor(() => expect(screen.getByRole("status", { name: "Recording an action" })).toHaveTextContent("· 1 step"));
    await userEvent.click(within(actions).getByRole("button", { name: "Stop and save" }));
    const saved = JSON.parse(localStorage.getItem(ACTIONS_KEY) ?? "null")?.actions as { steps: { label: string; ops: { command?: { type: string } }[] }[] }[];
    expect(saved[0].steps).toHaveLength(1);
    expect(saved[0].steps[0].label).toBe("Color Range");
    expect(saved[0].steps[0].ops[0].command?.type).toBe("colorRange");
  });
});
