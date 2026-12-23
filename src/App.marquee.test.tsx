import { afterEach, describe, expect, it } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import App from "./App";
import { STORAGE_KEY } from "./lib/storage";
import { PX_PER_MM } from "./lib/units";
import { getInfoGesture } from "./lib/info/store";
import type { AppState, LabelDesign } from "./types";

/**
 * Dragging out a marquee selection: its size read out beside the pointer as
 * it goes, Shift for a square and Alt to draw from the centre — whenever
 * they are pressed — and, with a selection already there, Shift and Alt
 * held at the press adding to it and taking from it as before.
 */

const setup = async (extra: Partial<LabelDesign> = {}) => {
  const design: LabelDesign = { id: "d1", name: "Jar", width: 100, height: 50, unit: "mm", background: "#ffffff", border: { style: "none", width: 0, color: "#000000", radius: 0 }, fonts: [], elements: [], ...extra };
  const state: AppState = { version: 1, designs: [design], activeId: "d1", print: { startNumber: 1, count: 1, gap: 4 } };
  localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
  render(<App />);
  // 100%: 1 mm is PX_PER_MM screen pixels from the label's corner.
  await userEvent.keyboard("{Control>}1{/Control}");
  await userEvent.keyboard("m");
  expect(screen.getByRole("button", { name: "Rectangular marquee tool" })).toHaveAttribute("aria-pressed", "true");
};

type Keys = { shiftKey?: boolean; altKey?: boolean };
const at = (mm: number) => mm * PX_PER_MM;
const viewport = () => document.querySelector(".canvas-viewport") as HTMLElement;
const press = (x: number, y: number, keys: Keys = {}) => fireEvent.pointerDown(viewport(), { button: 0, clientX: at(x), clientY: at(y), ...keys });
const move = (x: number, y: number, keys: Keys = {}) => fireEvent.pointerMove(window, { clientX: at(x), clientY: at(y), ...keys });
const release = (x: number, y: number) => fireEvent.pointerUp(window, { clientX: at(x), clientY: at(y) });
/** A key going down or coming up, with the keys held after it. */
const key = (type: "keyDown" | "keyUp", name: "Shift" | "Alt", held: Keys = {}) => {
  const event = new KeyboardEvent(type === "keyDown" ? "keydown" : "keyup", { key: name, bubbles: true, cancelable: true, shiftKey: !!held.shiftKey, altKey: !!held.altKey });
  fireEvent(window, event);
  return event;
};
/** A whole drag with the same keys held from before the press to the release. */
const drag = (from: [number, number], to: [number, number], keys: Keys = {}) => {
  press(from[0], from[1], keys);
  move((from[0] + to[0]) / 2, (from[1] + to[1]) / 2, keys);
  move(to[0], to[1], keys);
  release(to[0], to[1]);
};

// A drag left unfinished by a failed test must not carry its listeners into the next.
afterEach(() => void fireEvent.pointerUp(window));

const r1 = (n: number) => Math.round(n * 10) / 10;
/** The selection is as expected, to the nearest pixel of its grid (a selection's edges sit on whole pixels). */
const expectSelected = (box: [number, number, number, number]) =>
  waitFor(() => {
    const got = selected();
    expect(got).not.toBeNull();
    got!.forEach((v, i) => expect(Math.abs(v - box[i])).toBeLessThanOrEqual(0.15));
  });
/** The marquee as it is being dragged: [x, y, width, height] in mm. */
const dragging = () => {
  const el = document.querySelector('[data-testid="selection-draft"]')?.querySelector("rect, ellipse");
  if (!el) return null;
  const n = (a: string) => Number(el.getAttribute(a));
  return el.tagName === "rect" ? [n("x"), n("y"), n("width"), n("height")].map(r1) : [n("cx") - n("rx"), n("cy") - n("ry"), n("rx") * 2, n("ry") * 2].map(r1);
};
/** The selection there is: the bounds of its outline, [x, y, width, height] in mm. */
const selected = () => {
  const svg = document.querySelector('[data-testid="marching-ants"]');
  const d = svg?.querySelector("path")?.getAttribute("d");
  if (!svg || !d) return null;
  const k = Number(svg.getAttribute("viewBox")!.split(" ")[2]) / 100;
  const nums = (d.match(/-?\d+(\.\d+)?/g) ?? []).map(Number);
  const xs = nums.filter((_, i) => i % 2 === 0);
  const ys = nums.filter((_, i) => i % 2 === 1);
  return [Math.min(...xs) / k, Math.min(...ys) / k, (Math.max(...xs) - Math.min(...xs)) / k, (Math.max(...ys) - Math.min(...ys)) / k].map(r1);
};
const readout = () => document.querySelector<HTMLElement>("[data-marquee-size]");
/** The readout's lines: the size, the pixels, and the note (if any). */
const reads = () => (readout() ? [...readout()!.children].map((c) => (c.textContent ?? "").replace(/\s+/g, " ").trim()) : null);

describe("the size beside the pointer", () => {
  it("shows the width and height as the marquee is dragged, in the document's unit and in pixels, and goes on release", async () => {
    await setup();
    expect(readout()).toBeNull();
    press(10, 10);
    expect(readout()).toBeNull();
    move(25, 15);
    expect(reads()).toEqual(["W 15.0 mm H 5.0 mm", "177 × 59 px"]);
    move(40, 25);
    expect(reads()).toEqual(["W 30.0 mm H 15.0 mm", "354 × 177 px"]);
    release(40, 25);
    expect(readout()).toBeNull();
    await expectSelected([10, 10, 30, 15]);
  });

  it("reads in centimetres on a design measured in them, and by the document's own resolution", async () => {
    await setup({ unit: "cm", resolution: 72 });
    press(10, 10);
    move(40, 25);
    expect(reads()).toEqual(["W 3.00 cm H 1.50 cm", "85 × 43 px"]);
    release(40, 25);
  });

  it("reads the part of the marquee on the label: what will be selected", async () => {
    await setup();
    press(80, 30);
    move(130, 70);
    expect(dragging()).toEqual([80, 30, 50, 40]);
    expect(reads()).toEqual(["W 20.0 mm H 20.0 mm", "236 × 236 px"]);
    // The Info panel is told the same size, not the size of the outline hanging off the label.
    expect(getInfoGesture()).toEqual({ kind: "box", x: 80, y: 30, width: 20, height: 20 });
    release(130, 70);
    await expectSelected([80, 30, 20, 20]);
  });

  it("doesn't show for a click, which drops the selection as before", async () => {
    await setup();
    drag([10, 10], [40, 25]);
    await waitFor(() => expect(selected()).not.toBeNull());
    press(60, 30);
    expect(readout()).toBeNull();
    release(60, 30);
    await waitFor(() => expect(selected()).toBeNull());
  });
});

describe("Shift and Alt, with no selection yet", () => {
  it("Shift held before the press keeps the marquee square", async () => {
    await setup();
    press(10, 10, { shiftKey: true });
    move(40, 25, { shiftKey: true });
    expect(dragging()).toEqual([10, 10, 30, 30]);
    expect(reads()).toEqual(["W 30.0 mm H 30.0 mm", "354 × 354 px", "Square"]);
    release(40, 25);
    await expectSelected([10, 10, 30, 30]);
  });

  it("Alt held before the press draws it outward from the centre", async () => {
    await setup();
    press(50, 25, { altKey: true });
    move(65, 32, { altKey: true });
    expect(dragging()).toEqual([35, 18, 30, 14]);
    expect(reads()?.[2]).toBe("From the centre");
    release(65, 32);
    await expectSelected([35, 18, 30, 14]);
  });

  it("both together: a square from the centre", async () => {
    await setup();
    drag([50, 25], [60, 29], { shiftKey: true, altKey: true });
    await expectSelected([40, 15, 20, 20]);
  });

  it("a square holds whichever way the drag goes", async () => {
    await setup();
    press(50, 30, { shiftKey: true });
    move(30, 22, { shiftKey: true });
    expect(dragging()).toEqual([30, 10, 20, 20]);
    release(30, 22);
  });

  it("follows a key pressed or let go part-way through, at once, without the pointer moving", async () => {
    await setup();
    press(10, 10);
    move(40, 25);
    expect(dragging()).toEqual([10, 10, 30, 15]);
    key("keyDown", "Shift", { shiftKey: true });
    expect(dragging()).toEqual([10, 10, 30, 30]);
    expect(reads()).toEqual(["W 30.0 mm H 30.0 mm", "354 × 354 px", "Square"]);
    key("keyUp", "Shift");
    expect(dragging()).toEqual([10, 10, 30, 15]);
    key("keyDown", "Alt", { altKey: true });
    // From the centre it runs off the label's top-left: the size is of the part on it.
    expect(dragging()).toEqual([-20, -5, 60, 30]);
    expect(reads()).toEqual(["W 40.0 mm H 25.0 mm", "472 × 295 px", "From the centre"]);
    key("keyUp", "Alt");
    expect(dragging()).toEqual([10, 10, 30, 15]);
    expect(reads()).toEqual(["W 30.0 mm H 15.0 mm", "354 × 177 px"]);
    release(40, 25);
    await expectSelected([10, 10, 30, 15]);
  });

  it("keeps Alt from opening the browser's menu during the drag, and leaves it alone otherwise", async () => {
    await setup();
    expect(key("keyDown", "Alt", { altKey: true }).defaultPrevented).toBe(false);
    key("keyUp", "Alt");
    press(10, 10);
    move(40, 25);
    expect(key("keyDown", "Alt", { altKey: true }).defaultPrevented).toBe(true);
    expect(key("keyUp", "Alt").defaultPrevented).toBe(true);
    release(40, 25);
    expect(key("keyDown", "Alt", { altKey: true }).defaultPrevented).toBe(false);
  });
});

describe("Shift and Alt, with a selection already there", () => {
  const first = async () => {
    await setup();
    drag([5, 5], [25, 20]);
    await expectSelected([5, 5, 20, 15]);
  };

  it("Shift held at the press adds to it, and doesn't square the marquee", async () => {
    await first();
    press(40, 10, { shiftKey: true });
    move(70, 22, { shiftKey: true });
    expect(dragging()).toEqual([40, 10, 30, 12]);
    expect(reads()).toEqual(["W 30.0 mm H 12.0 mm", "354 × 142 px", "Adding to the selection"]);
    release(70, 22);
    await expectSelected([5, 5, 65, 17]);
  });

  it("Shift let go and pressed again squares it, and it still adds", async () => {
    await first();
    press(40, 10, { shiftKey: true });
    move(70, 22, { shiftKey: true });
    key("keyUp", "Shift");
    expect(dragging()).toEqual([40, 10, 30, 12]);
    key("keyDown", "Shift", { shiftKey: true });
    expect(dragging()).toEqual([40, 10, 30, 30]);
    expect(reads()?.[2]).toBe("Adding to the selection · Square");
    release(70, 22);
    await expectSelected([5, 5, 65, 35]);
  });

  it("Alt held at the press subtracts, and doesn't draw from the centre", async () => {
    await first();
    press(15, 0, { altKey: true });
    move(40, 30, { altKey: true });
    expect(dragging()).toEqual([15, 0, 25, 30]);
    expect(reads()?.[2]).toBe("Subtracting from the selection");
    release(40, 30);
    await expectSelected([5, 5, 10, 15]);
  });

  it("a key first pressed once the drag has begun shapes the new marquee, which replaces the selection", async () => {
    await first();
    press(40, 10);
    move(70, 22);
    key("keyDown", "Shift", { shiftKey: true });
    expect(reads()?.[2]).toBe("Square");
    move(70, 22, { shiftKey: true });
    release(70, 22);
    await expectSelected([40, 10, 30, 30]);
  });
});

describe("the elliptical marquee", () => {
  it("has the same readout, and Shift makes a circle", async () => {
    await setup();
    await userEvent.keyboard("{Shift>}M{/Shift}");
    expect(screen.getByRole("button", { name: "Elliptical marquee tool" })).toHaveAttribute("aria-pressed", "true");
    press(10, 10, { shiftKey: true });
    move(40, 25, { shiftKey: true });
    expect(dragging()).toEqual([10, 10, 30, 30]);
    expect(reads()).toEqual(["W 30.0 mm H 30.0 mm", "354 × 354 px", "Circle"]);
    release(40, 25);
    await expectSelected([10, 10, 30, 30]);
  });
});
