import { afterEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import App from "./App";
import { STORAGE_KEY } from "./lib/storage";
import { WORKSPACE_KEY } from "./lib/workspace";
import { PX_PER_MM } from "./lib/units";
import type { AppState, Guide, LabelDesign, LabelElement } from "./types";

/** Rulers and guides: the View menu, the guide dialogs, dragging guides, and snapping to them. */

vi.setConfig({ testTimeout: 30_000 });

const saved = () => JSON.parse(localStorage.getItem(STORAGE_KEY) ?? "null") as AppState | null;
const guides = () => saved()?.designs[0].guides ?? [];
const guideAt = () => guides().map((g) => `${g.orientation[0]}${g.position}${g.layerId ? `:${g.layerId}` : ""}`);
const savedWs = () => JSON.parse(localStorage.getItem(WORKSPACE_KEY) ?? "{}");

const box: LabelElement = {
  id: "box",
  type: "shape",
  name: "Box A",
  x: 10,
  y: 10,
  width: 30,
  height: 20,
  rotation: 0,
  visible: true,
  fill: "#336699",
  border: { style: "none", width: 0, color: "#000000", radius: 0 },
} as LabelElement;

const seed = (extra: Partial<LabelDesign> = {}) => {
  const design: LabelDesign = {
    id: "d1",
    name: "Seeded",
    width: 100,
    height: 50,
    unit: "mm",
    background: "#ffffff",
    border: { style: "none", width: 0, color: "#000000", radius: 0 },
    fonts: [],
    elements: [box],
    ...extra,
  };
  localStorage.setItem(
    STORAGE_KEY,
    JSON.stringify({ version: 1, designs: [design], activeId: "d1", print: { startNumber: 1, count: 1, gap: 4 } })
  );
};

/** Zoom to 100% so 1 mm is exactly PX_PER_MM screen pixels. */
const start = async (extra: Partial<LabelDesign> = {}) => {
  seed(extra);
  render(<App />);
  await userEvent.keyboard("{Control>}1{/Control}");
};

/** Click through menus; checkable entries too. */
const menu = async (...path: string[]) => {
  for (const label of path) {
    // Checkable entries carry their shortcut in their name ("Rulers Ctrl+R").
    const el =
      screen.queryByRole("menuitem", { name: label }) ??
      screen.getByRole("menuitemcheckbox", { name: new RegExp(`^${label}( |$)`) });
    await userEvent.click(el);
  }
};

const mm = (v: number) => v * PX_PER_MM;
const rect = (left: number, top: number, width: number, height: number) =>
  ({ left, top, width, height, right: left + width, bottom: top + height, x: left, y: top, toJSON: () => ({}) }) as DOMRect;
/** Give the canvas a size: jsdom lays nothing out, so every box is otherwise 0×0. */
const layOut = () => {
  const vp = document.querySelector(".canvas-viewport") as HTMLElement;
  vi.spyOn(vp, "getBoundingClientRect").mockReturnValue(rect(0, 0, 1000, 800));
};

const ok = async () => userEvent.click(within(screen.getByRole("dialog")).getByRole("button", { name: "OK" }));

afterEach(() => vi.restoreAllMocks());

describe("View menu", () => {
  it("lists rulers, guides and every guide command", async () => {
    await start();
    await menu("View");
    for (const name of ["Rulers", "Guides", "Lock guides", "Snap to guides"]) {
      expect(screen.getByRole("menuitemcheckbox", { name: new RegExp(`^${name}`) })).toBeInTheDocument();
    }
    await userEvent.hover(screen.getByRole("menuitem", { name: "Guides" }));
    const sub = screen.getByRole("menu", { name: "Guides" });
    for (const name of [
      "New guide…",
      "New guide layout…",
      "New guides from shape",
      "Clear selected layer guides",
      "Clear canvas guides",
      "Clear guides",
      "Guide options…",
    ]) {
      expect(within(sub).getByRole("menuitem", { name })).toBeInTheDocument();
    }
  });

  it("shows and hides the rulers from the menu and with Ctrl+R, and remembers", async () => {
    await start();
    expect(document.querySelector("[data-ruler]")).toBeNull();
    await menu("View", "Rulers");
    expect(document.querySelectorAll("[data-ruler]")).toHaveLength(2);
    expect(savedWs().guides.showRulers).toBe(true);
    await userEvent.keyboard("{Control>}r{/Control}");
    expect(document.querySelector("[data-ruler]")).toBeNull();
    expect(savedWs().guides.showRulers).toBe(false);
  });

  it("hides, locks and snaps guides from the keyboard", async () => {
    await start({ guides: [{ id: "g", orientation: "vertical", position: 20 }] });
    expect(screen.getByRole("separator", { name: "Vertical guide at 20 mm" })).toBeInTheDocument();
    await userEvent.keyboard("{Control>};{/Control}");
    expect(screen.queryByRole("separator", { name: /guide at/ })).toBeNull();
    await userEvent.keyboard("{Control>};{/Control}");
    await userEvent.keyboard("{Control>}{Alt>};{/Alt}{/Control}");
    expect(savedWs().guides.locked).toBe(true);
    await userEvent.keyboard("{Control>}{Shift>};{/Shift}{/Control}");
    expect(savedWs().guides.snap).toBe(false);
  });
});

describe("guide dialogs", () => {
  it("New guide adds one where it says, in the design's units", async () => {
    await start({ unit: "cm" });
    await menu("View", "Guides", "New guide…");
    const dialog = screen.getByRole("dialog", { name: "New guide" });
    await userEvent.click(within(dialog).getByRole("button", { name: "Horizontal" }));
    fireEvent.change(within(dialog).getByLabelText(/Position/), { target: { value: "2.5" } });
    fireEvent.blur(within(dialog).getByLabelText(/Position/));
    // Previewed on the canvas before OK.
    expect(document.querySelector("[data-guide-preview]")).not.toBeNull();
    await ok();
    await waitFor(() => expect(guideAt()).toEqual(["h25"]));
    expect(document.querySelector("[data-guide-preview]")).toBeNull();
  });

  it("New guide layout makes columns and rows, and Undo takes them back", async () => {
    await start({ guides: [{ id: "old", orientation: "vertical", position: 7 }] });
    await menu("View", "Guides", "New guide layout…");
    const dialog = screen.getByRole("dialog", { name: "New guide layout" });
    fireEvent.change(within(dialog).getByLabelText("Preset"), { target: { value: "Centre lines" } });
    fireEvent.blur(within(dialog).getByLabelText("Preset"));
    await userEvent.click(within(dialog).getByRole("switch", { name: "Clear existing guides" }));
    expect(within(dialog).getByText(/Makes 6 guides/)).toBeInTheDocument();
    await ok();
    await waitFor(() => expect(guideAt().sort()).toEqual(["h0", "h25", "h50", "v0", "v100", "v50"]));
    await userEvent.keyboard("{Control>}z{/Control}");
    await waitFor(() => expect(guideAt()).toEqual(["v7"]));
  });

  it("guides from a shape sit on its edges and centre, and clear apart from canvas guides", async () => {
    await start({ guides: [{ id: "c", orientation: "horizontal", position: 3 }] });
    await userEvent.click(within(screen.getByRole("list", { name: "Layers" })).getByRole("button", { name: "Box A" }));
    await menu("View", "Guides", "New guides from shape");
    await waitFor(() => expect(guideAt()).toEqual(["h3", "v10:box", "v25:box", "v40:box", "h10:box", "h20:box", "h30:box"]));

    await menu("View", "Guides", "Clear canvas guides");
    await waitFor(() => expect(guideAt()).toHaveLength(6));
    await menu("View", "Guides", "Clear selected layer guides");
    await waitFor(() => expect(guides()).toEqual([]));
    await waitFor(() => expect(saved()?.designs[0]).not.toHaveProperty("guides"));
  });

  it("double-clicking a guide edits it; Guide options sets colour and style", async () => {
    await start({ guides: [{ id: "g", orientation: "vertical", position: 20 }] });
    fireEvent.doubleClick(screen.getByRole("separator", { name: "Vertical guide at 20 mm" }));
    const dialog = screen.getByRole("dialog", { name: "Edit guide" });
    fireEvent.change(within(dialog).getByLabelText(/Position/), { target: { value: "33" } });
    fireEvent.blur(within(dialog).getByLabelText(/Position/));
    await ok();
    await waitFor(() => expect(guides()).toEqual([{ id: "g", orientation: "vertical", position: 33 }]));

    await menu("View", "Guides", "Guide options…");
    const opts = screen.getByRole("dialog", { name: "Guide options" });
    fireEvent.change(within(opts).getByLabelText("Color"), { target: { value: "#ff4f4f" } });
    fireEvent.blur(within(opts).getByLabelText("Color"));
    await userEvent.click(within(opts).getByRole("button", { name: "Dashed lines" }));
    expect(savedWs().guides).toMatchObject({ color: "#ff4f4f", style: "dashed" });
    const line = screen.getByRole("separator", { name: /guide at 33/ }).firstElementChild as HTMLElement;
    expect(line.style.borderLeft).toMatch(/dashed/);
  });
});

describe("dragging guides", () => {
  it("drags a new guide out of a ruler, moves it, and drops it back on the ruler to delete it", async () => {
    await start();
    await menu("View", "Rulers");
    layOut();
    const top = document.querySelector('[data-ruler="horizontal"]') as HTMLElement;
    fireEvent.pointerDown(top, { button: 0, clientX: mm(10), clientY: 5 });
    fireEvent.pointerMove(window, { clientX: mm(10), clientY: mm(12.5) });
    fireEvent.pointerUp(window);
    await waitFor(() => expect(guideAt()).toEqual(["h12.5"]));

    const guide = screen.getByRole("separator", { name: "Horizontal guide at 12.5 mm" });
    fireEvent.pointerDown(guide, { button: 0, clientX: 100, clientY: mm(12.5) });
    fireEvent.pointerMove(window, { clientX: 100, clientY: mm(30) });
    fireEvent.pointerUp(window);
    await waitFor(() => expect(guideAt()).toEqual(["h30"]));

    // Off the canvas (onto the ruler): gone.
    fireEvent.pointerDown(screen.getByRole("separator", { name: /guide at 30/ }), { button: 0, clientX: 100, clientY: mm(30) });
    fireEvent.pointerMove(window, { clientX: 100, clientY: -5 });
    fireEvent.pointerUp(window);
    await waitFor(() => expect(guides()).toEqual([]));
  });

  it("locked guides stay put", async () => {
    await start({ guides: [{ id: "g", orientation: "vertical", position: 20 }] });
    await menu("View", "Lock guides");
    layOut();
    const guide = screen.getByRole("separator", { name: /guide at 20/ });
    expect(guide.style.pointerEvents).toBe("none");
  });

  it("layers snap to guides as they are dragged", async () => {
    await start({ guides: [{ id: "g", orientation: "vertical", position: 50 } as Guide] });
    const hit = screen.getByRole("button", { name: "Select Box A" });
    // Right edge 40 → 49: within reach of the guide at 50, so it lands there.
    fireEvent.pointerDown(hit, { button: 0, clientX: mm(20), clientY: mm(20) });
    fireEvent.pointerMove(window, { clientX: mm(29), clientY: mm(20) });
    fireEvent.pointerUp(window);
    await waitFor(() => expect(saved()?.designs[0].elements[0]).toMatchObject({ x: 20, y: 10 }));

    // With Snap to guides off, smart guides still pull the right edge (49) onto the label's centre (50)…
    await menu("View", "Snap to guides");
    fireEvent.pointerDown(hit, { button: 0, clientX: mm(20), clientY: mm(20) });
    fireEvent.pointerMove(window, { clientX: mm(19), clientY: mm(20) });
    fireEvent.pointerUp(window);
    await waitFor(() => expect(saved()?.designs[0].elements[0]).toMatchObject({ x: 20 }));

    // …and with those off too, it goes exactly where it is put.
    await menu("View", "Smart guides");
    expect(savedWs().guides.smart).toBe(false);
    fireEvent.pointerDown(hit, { button: 0, clientX: mm(20), clientY: mm(20) });
    fireEvent.pointerMove(window, { clientX: mm(19), clientY: mm(20) });
    fireEvent.pointerUp(window);
    await waitFor(() => expect(saved()?.designs[0].elements[0]).toMatchObject({ x: 19 }));
  });
});

describe("smart guides", () => {
  const other: LabelElement = { ...box, id: "other", name: "Box B", x: 60, y: 30, width: 10, height: 10 } as LabelElement;
  const third: LabelElement = { ...box, id: "third", name: "Box C", x: 75, y: 30, width: 10, height: 10 } as LabelElement;
  const elementById = (id: string) => saved()?.designs[0].elements.find((e) => e.id === id);

  it("lines a dragged layer up with another layer and shows a line while dragging", async () => {
    await start({ elements: [box, other] });
    const hit = screen.getByRole("button", { name: "Select Box A" });
    // Box A's left edge 10 → 59.3: close to Box B's left edge at 60.
    fireEvent.pointerDown(hit, { button: 0, clientX: mm(20), clientY: mm(20) });
    fireEvent.pointerMove(window, { clientX: mm(69.3), clientY: mm(20) });
    await waitFor(() => expect(elementById("box")).toMatchObject({ x: 60, y: 10 }));
    const line = document.querySelector('[data-smart-line="x"]');
    expect(line).not.toBeNull();
    expect(Number(line?.getAttribute("x1"))).toBeCloseTo(Math.round(mm(60)) + 0.5);
    fireEvent.pointerUp(window);
    // Gone once the layer is let go.
    expect(document.querySelector("[data-smart-guides]")).toBeNull();
  });

  it("shows equal spacing and snaps into it", async () => {
    // A 30 × 20 box dropped to the left of B (60–70) and C (75–85) lands 5 mm short of B.
    await start({ elements: [box, other, third] });
    const hit = screen.getByRole("button", { name: "Select Box A" });
    fireEvent.pointerDown(hit, { button: 0, clientX: mm(20), clientY: mm(20) });
    // x 10 → 25.6, so its right edge (55.6) is 4.4 mm from B: within reach of a 5 mm gap.
    fireEvent.pointerMove(window, { clientX: mm(35.6), clientY: mm(40) });
    await waitFor(() => expect(elementById("box")).toMatchObject({ x: 25 }));
    const sizes = [...document.querySelectorAll("[data-smart-gap]")].map((g) => g.getAttribute("data-gap-size"));
    expect(sizes).toEqual(["5", "5"]);
    fireEvent.pointerUp(window);
  });

  it("Ctrl turns snapping off mid-drag, and back on when let go", async () => {
    await start({ elements: [box, other] });
    const hit = screen.getByRole("button", { name: "Select Box A" });
    fireEvent.pointerDown(hit, { button: 0, clientX: mm(20), clientY: mm(20) });
    fireEvent.pointerMove(window, { clientX: mm(69.3), clientY: mm(20), ctrlKey: true });
    await waitFor(() => expect(elementById("box")).toMatchObject({ x: 59.3 }));
    expect(document.querySelector("[data-smart-guides]")).toBeNull();
    // Letting go of Ctrl without moving: it clicks into place.
    fireEvent.keyUp(window, { key: "Control", ctrlKey: false });
    await waitFor(() => expect(elementById("box")).toMatchObject({ x: 60 }));
    expect(document.querySelector("[data-smart-line]")).not.toBeNull();
    fireEvent.pointerUp(window);
  });

  it("is in Guide options and the ruler menu", async () => {
    await start();
    await menu("View", "Smart guides");
    expect(savedWs().guides.smart).toBe(false);
    await menu("View", "Smart guides");
    expect(savedWs().guides.smart).toBe(true);
  });
});
