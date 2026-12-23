import { describe, expect, it } from "vitest";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import App from "./App";
import { STORAGE_KEY } from "./lib/storage";
import type { AppState, LabelDesign, LabelElement } from "./types";

/**
 * Nudging the selected layers with the arrow keys: a document pixel a press
 * (ten with Shift) at any zoom, a run of presses as one undo step, and never
 * while the arrows are being used for something else.
 */

/** One document pixel at 300 per inch, in mm. */
const PX = 25.4 / 300;

const shape = (id: string, name: string, x: number): LabelElement =>
  ({ id, type: "shape", name, x, y: 10, width: 20, height: 12, rotation: 0, visible: true, fill: "#cccccc", border: { style: "none", width: 0, color: "#000000", radius: 0 } }) as LabelElement;

const saved = () => JSON.parse(localStorage.getItem(STORAGE_KEY) ?? "null") as AppState;
const el = (name: string) => saved().designs[0].elements.find((e) => e.name === name)!;
/** How far a layer has moved from where it was seeded, in document pixels. */
const movedPx = (name: string, from: [number, number], ppi = 300) => [((el(name).x - from[0]) * ppi) / 25.4, ((el(name).y - from[1]) * ppi) / 25.4];
const ALPHA: [number, number] = [10, 10];
const BETA: [number, number] = [60, 10];
const expectMoved = (name: string, from: [number, number], px: [number, number], ppi = 300) =>
  waitFor(() => {
    const [dx, dy] = movedPx(name, from, ppi);
    expect(dx).toBeCloseTo(px[0], 2);
    expect(dy).toBeCloseTo(px[1], 2);
  });

let user = userEvent.setup();
const setup = async (extra: Partial<LabelDesign> = {}) => {
  user = userEvent.setup();
  const design: LabelDesign = { id: "d1", name: "Jar", width: 100, height: 50, unit: "mm", background: "#ffffff", border: { style: "none", width: 0, color: "#000000", radius: 0 }, fonts: [], elements: [shape("a", "Alpha", 10), shape("b", "Beta", 60)], ...extra };
  localStorage.setItem(STORAGE_KEY, JSON.stringify({ version: 1, designs: [design], activeId: "d1", print: { startNumber: 1, count: 1, gap: 4 } }));
  render(<App />);
  await user.click(screen.getByRole("button", { name: "Select Alpha" }));
};
const keys = (text: string) => user.keyboard(text);
const undo = () => keys("{Control>}z{/Control}");

describe("how far", () => {
  it("moves one document pixel a press, and ten with Shift", async () => {
    await setup();
    await keys("{ArrowRight}");
    await expectMoved("Alpha", ALPHA, [1, 0]);
    expect(el("Alpha").x).toBeCloseTo(10 + PX, 6);
    await keys("{Shift>}{ArrowDown}{/Shift}");
    await expectMoved("Alpha", ALPHA, [1, 10]);
    await keys("{ArrowLeft}{ArrowLeft}{ArrowUp}");
    await expectMoved("Alpha", ALPHA, [-1, 9]);
    // Only the selected layer.
    expect(el("Beta")).toMatchObject({ x: 60, y: 10 });
  });

  it("moves the same distance on the label however far in the view is zoomed", async () => {
    await setup();
    await keys("{ArrowRight}");
    await expectMoved("Alpha", ALPHA, [1, 0]);
    await keys("{Control>}={/Control}{Control>}={/Control}{Control>}={/Control}");
    await user.click(screen.getByRole("button", { name: "Select Alpha" }));
    await keys("{ArrowRight}{Shift>}{ArrowRight}{/Shift}");
    await expectMoved("Alpha", ALPHA, [12, 0]);
    await keys("{Control>}-{/Control}{Control>}-{/Control}{Control>}-{/Control}{Control>}-{/Control}{Control>}-{/Control}");
    await user.click(screen.getByRole("button", { name: "Select Alpha" }));
    await keys("{ArrowRight}");
    await expectMoved("Alpha", ALPHA, [13, 0]);
  });

  it("goes by the document's own resolution", async () => {
    await setup({ resolution: 72 });
    await keys("{ArrowRight}{Shift>}{ArrowDown}{/Shift}");
    await expectMoved("Alpha", ALPHA, [1, 10], 72);
    expect(el("Alpha").x).toBeCloseTo(10 + 25.4 / 72, 6);
  });

  it("moves every selected layer by the same amount, and there and back is exactly where they were", async () => {
    await setup();
    fireEvent.click(within(screen.getByRole("list", { name: "Layers" })).getByRole("button", { name: "Beta" }), { ctrlKey: true });
    await keys("{ArrowRight}{ArrowRight}{ArrowRight}{Shift>}{ArrowDown}{/Shift}");
    await expectMoved("Alpha", ALPHA, [3, 10]);
    await expectMoved("Beta", BETA, [3, 10]);
    await keys("{ArrowLeft}{ArrowLeft}{ArrowLeft}{Shift>}{ArrowUp}{/Shift}");
    await waitFor(() => expect(el("Alpha")).toMatchObject({ x: 10, y: 10 }));
    expect(el("Beta")).toMatchObject({ x: 60, y: 10 });
  });

  it("leaves arrows with Ctrl or Alt to other shortcuts", async () => {
    await setup();
    await keys("{Control>}{ArrowRight}{/Control}{Alt>}{ArrowDown}{/Alt}{ArrowRight}");
    await expectMoved("Alpha", ALPHA, [1, 0]);
  });
});

describe("undo", () => {
  it("takes back a whole run of nudges in one step, whichever way they went", async () => {
    await setup();
    for (let i = 0; i < 20; i += 1) await keys(i % 4 === 3 ? "{Shift>}{ArrowDown}{/Shift}" : "{ArrowRight}");
    await expectMoved("Alpha", ALPHA, [15, 50]);
    await undo();
    await waitFor(() => expect(el("Alpha")).toMatchObject({ x: 10, y: 10 }));
    // …and redo brings the whole run back.
    await keys("{Control>}{Shift>}z{/Shift}{/Control}");
    await expectMoved("Alpha", ALPHA, [15, 50]);
  });

  it("keeps a run going however long the pause between presses", async () => {
    await setup();
    await keys("{ArrowRight}");
    await new Promise((r) => setTimeout(r, 900));
    await keys("{ArrowRight}");
    await expectMoved("Alpha", ALPHA, [2, 0]);
    await undo();
    await waitFor(() => expect(el("Alpha").x).toBe(10));
  });

  it("starts a new step after anything else: a click, another layer, an undo", async () => {
    await setup();
    await keys("{ArrowRight}{ArrowRight}");
    await expectMoved("Alpha", ALPHA, [2, 0]);
    // A click on the same layer, then more nudges: a second step.
    await user.click(screen.getByRole("button", { name: "Select Alpha" }));
    await keys("{ArrowDown}{ArrowDown}{ArrowDown}");
    await expectMoved("Alpha", ALPHA, [2, 3]);
    // Another layer: a third.
    await user.click(screen.getByRole("button", { name: "Select Beta" }));
    await keys("{ArrowRight}");
    await expectMoved("Beta", BETA, [1, 0]);

    await undo();
    await waitFor(() => expect(el("Beta").x).toBe(60));
    await expectMoved("Alpha", ALPHA, [2, 3]);
    await undo();
    await expectMoved("Alpha", ALPHA, [2, 0]);
    // Nudging after an undo is a new step too, not part of the one before it.
    await user.click(screen.getByRole("button", { name: "Select Alpha" }));
    await keys("{ArrowUp}");
    await expectMoved("Alpha", ALPHA, [2, -1]);
    await undo();
    await expectMoved("Alpha", ALPHA, [2, 0]);
    await undo();
    await waitFor(() => expect(el("Alpha")).toMatchObject({ x: 10, y: 10 }));
  });
});

describe("when the arrows are something else's", () => {
  it("doesn't nudge while typing in a field", async () => {
    await setup();
    const opacity = within(screen.getByRole("list", { name: "Layers" })).getByRole("spinbutton", { name: "Opacity of Alpha" });
    await user.click(opacity);
    await keys("{ArrowDown}{ArrowDown}{ArrowLeft}{ArrowRight}");
    expect(opacity).toHaveValue("98");
    await keys("{Escape}");
    await new Promise((r) => setTimeout(r, 400));
    expect(el("Alpha")).toMatchObject({ x: 10, y: 10 });
  });

  it("doesn't nudge while a text layer is being edited: the arrows move the caret", async () => {
    await setup();
    await keys("t");
    fireEvent.pointerDown(document.querySelector(".canvas-viewport")!, { button: 0, clientX: 300, clientY: 150 });
    fireEvent.pointerUp(window, { clientX: 300, clientY: 150 });
    const editor = await waitFor(() => {
      const a = document.activeElement as HTMLTextAreaElement;
      expect(a.tagName).toBe("TEXTAREA");
      return a;
    });
    await user.clear(editor);
    await user.type(editor, "abcd{ArrowLeft}{ArrowLeft}X{ArrowUp}{ArrowDown}");
    expect(editor).toHaveValue("abXcd");
    await new Promise((r) => setTimeout(r, 400));
    expect(el("Alpha")).toMatchObject({ x: 10, y: 10 });
    expect(el("Beta")).toMatchObject({ x: 60, y: 10 });
  });

  it("doesn't nudge the layer behind an open dialog", async () => {
    await setup();
    await user.click(screen.getByRole("menuitem", { name: "Image" }));
    await user.click(screen.getByRole("menuitem", { name: /^Canvas Size/ }));
    const dialog = await screen.findByRole("dialog");
    await keys("{ArrowRight}{Shift>}{ArrowDown}{/Shift}");
    within(dialog).getAllByRole("button")[0].focus();
    await keys("{ArrowRight}");
    await new Promise((r) => setTimeout(r, 400));
    expect(el("Alpha")).toMatchObject({ x: 10, y: 10 });
  });

  it("doesn't nudge while a menu is open", async () => {
    await setup();
    await user.click(screen.getByRole("menuitem", { name: "Edit" }));
    await keys("{ArrowDown}{ArrowDown}{Escape}");
    await new Promise((r) => setTimeout(r, 400));
    expect(el("Alpha")).toMatchObject({ x: 10, y: 10 });
  });

  it("still nudges after clicking a layer row, a tab or a switch in the panels", async () => {
    await setup();
    await user.click(within(screen.getByRole("list", { name: "Layers" })).getByRole("button", { name: "Alpha" }));
    await keys("{ArrowRight}");
    await expectMoved("Alpha", ALPHA, [1, 0]);
    await user.click(screen.getByRole("tab", { name: "Fill" }));
    await keys("{ArrowRight}");
    await expectMoved("Alpha", ALPHA, [2, 0]);
    await user.click(screen.getByRole("switch", { name: "Grid" }));
    await keys("{ArrowRight}");
    await expectMoved("Alpha", ALPHA, [3, 0]);
  });

  it("does nothing with no layer selected", async () => {
    await setup();
    await keys("{Escape}");
    fireEvent.pointerDown(document.querySelector(".canvas-viewport")!, { button: 0, clientX: 5, clientY: 5 });
    fireEvent.pointerUp(window, { clientX: 5, clientY: 5 });
    await waitFor(() => expect(screen.getByRole("button", { name: "Select Alpha" })).toHaveAttribute("aria-pressed", "false"));
    await keys("{ArrowRight}{ArrowDown}");
    await new Promise((r) => setTimeout(r, 400));
    expect(el("Alpha")).toMatchObject({ x: 10, y: 10 });
    expect(el("Beta")).toMatchObject({ x: 60, y: 10 });
  });
});

describe("Free Transform", () => {
  it("nudges its frame by the same pixels, applied with Enter", async () => {
    await setup();
    await keys("{Control>}t{/Control}");
    expect(screen.getByRole("group", { name: "Free transform" })).toBeInTheDocument();
    await keys("{ArrowRight}{Shift>}{ArrowDown}{/Shift}");
    // Only previewed so far.
    expect(el("Alpha")).toMatchObject({ x: 10, y: 10 });
    await keys("{Enter}");
    await expectMoved("Alpha", ALPHA, [1, 10]);
  });
});
