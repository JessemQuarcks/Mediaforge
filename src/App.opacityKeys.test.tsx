import { describe, expect, it } from "vitest";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import App from "./App";
import { STORAGE_KEY } from "./lib/storage";
import { DIGIT_PAIR_MS } from "./lib/opacityKeys";
import type { AppState, LabelDesign, LabelElement } from "./types";

/**
 * Photoshop's opacity shortcut: with layers selected, a number key sets
 * their opacity — 5 is 50%, 0 is 100% — and two digits typed quickly are the
 * exact figure.
 */

const shape = (id: string, name: string, x: number, extra: Partial<LabelElement> = {}): LabelElement =>
  ({ id, type: "shape", name, x, y: 10, width: 20, height: 12, rotation: 0, visible: true, fill: "#cccccc", border: { style: "none", width: 0, color: "#000000", radius: 0 }, ...extra }) as LabelElement;

const saved = () => JSON.parse(localStorage.getItem(STORAGE_KEY) ?? "null") as AppState;
const opacityOf = (name: string) => saved().designs[0].elements.find((e) => e.name === name)!.opacity ?? 100;
const expectOpacity = (name: string, value: number) => waitFor(() => expect(opacityOf(name)).toBe(value));
const pause = () => new Promise((r) => setTimeout(r, DIGIT_PAIR_MS + 80));

let user = userEvent.setup();
const setup = async () => {
  user = userEvent.setup();
  const design: LabelDesign = { id: "d1", name: "Jar", width: 100, height: 50, unit: "mm", background: "#ffffff", border: { style: "none", width: 0, color: "#000000", radius: 0 }, fonts: [], elements: [shape("a", "Alpha", 10), shape("b", "Beta", 60, { opacity: 80 })] };
  localStorage.setItem(STORAGE_KEY, JSON.stringify({ version: 1, designs: [design], activeId: "d1", print: { startNumber: 1, count: 1, gap: 4 } }));
  render(<App />);
  await user.click(screen.getByRole("button", { name: "Select Alpha" }));
};
const keys = (text: string) => user.keyboard(text);
const undo = () => keys("{Control>}z{/Control}");
const rowOpacity = (name: string) => within(screen.getByRole("list", { name: "Layers" })).getByRole("spinbutton", { name: `Opacity of ${name}` });

describe("a number key with a layer selected", () => {
  it("sets its opacity in tens: 5 is 50%, 1 is 10%, 0 is 100%", async () => {
    await setup();
    await keys("5");
    await expectOpacity("Alpha", 50);
    expect(rowOpacity("Alpha")).toHaveValue("50");
    await pause();
    await keys("1");
    await expectOpacity("Alpha", 10);
    await pause();
    await keys("0");
    await expectOpacity("Alpha", 100);
    // Only the selected layer.
    expect(opacityOf("Beta")).toBe(80);
  });

  it("takes two digits typed quickly as the exact figure: 4 then 5 is 45%", async () => {
    await setup();
    await keys("45");
    await expectOpacity("Alpha", 45);
    await pause();
    await keys("07");
    await expectOpacity("Alpha", 7);
    await pause();
    await keys("00");
    await expectOpacity("Alpha", 0);
  });

  it("takes two digits typed slowly as two settings", async () => {
    await setup();
    await keys("4");
    await pause();
    await keys("5");
    await expectOpacity("Alpha", 50);
  });

  it("starts over at a third digit", async () => {
    await setup();
    await keys("456");
    await expectOpacity("Alpha", 60);
  });

  it("works from the number pad too", async () => {
    await setup();
    // (Sent directly: the test keyboard has no number pad.)
    fireEvent.keyDown(document.body, { key: "3", code: "Numpad3" });
    fireEvent.keyDown(document.body, { key: "5", code: "Numpad5" });
    await expectOpacity("Alpha", 35);
  });

  it("sets every selected layer", async () => {
    await setup();
    fireEvent.click(within(screen.getByRole("list", { name: "Layers" })).getByRole("button", { name: "Beta" }), { ctrlKey: true });
    await keys("25");
    await expectOpacity("Alpha", 25);
    await expectOpacity("Beta", 25);
  });

  it("is one undo step for a pair, and a step each for separate presses", async () => {
    await setup();
    await keys("45");
    await expectOpacity("Alpha", 45);
    await pause();
    await keys("7");
    await expectOpacity("Alpha", 70);
    await undo();
    await expectOpacity("Alpha", 45);
    await undo();
    // Straight back to where it began: the 40% on the way to 45% was never a step of its own.
    await expectOpacity("Alpha", 100);
  });
});

describe("when the number keys mean something else", () => {
  it("0 still fits the view on screen with nothing selected, and changes no layer", async () => {
    await setup();
    await keys("{Escape}");
    await waitFor(() => expect(screen.getByRole("button", { name: "Select Alpha" })).toHaveAttribute("aria-pressed", "false"));
    await keys("{Control>}={/Control}");
    const zoom = screen.getByRole("textbox", { name: "Zoom" }) as HTMLInputElement;
    const zoomedIn = zoom.value;
    await keys("0");
    await waitFor(() => expect(zoom.value).not.toBe(zoomedIn));
    await keys("5");
    await new Promise((r) => setTimeout(r, 400));
    expect(opacityOf("Alpha")).toBe(100);
    expect(opacityOf("Beta")).toBe(80);
  });

  it("types digits in a field instead", async () => {
    await setup();
    const field = rowOpacity("Alpha");
    await user.click(field);
    await keys("{Control>}a{/Control}37");
    expect(field).toHaveValue("37");
    expect(opacityOf("Alpha")).toBe(100);
    await keys("{Enter}");
    await expectOpacity("Alpha", 37);
  });

  it("leaves Ctrl+digit to the view shortcuts", async () => {
    await setup();
    await keys("{Control>}1{/Control}{Control>}0{/Control}");
    await new Promise((r) => setTimeout(r, 400));
    expect(opacityOf("Alpha")).toBe(100);
  });

  it("does nothing behind an open dialog", async () => {
    await setup();
    await user.click(screen.getByRole("menuitem", { name: "Image" }));
    await user.click(screen.getByRole("menuitem", { name: /^Canvas Size/ }));
    const dialog = await screen.findByRole("dialog");
    within(dialog).getAllByRole("button")[0].focus();
    await keys("5");
    await new Promise((r) => setTimeout(r, 400));
    expect(opacityOf("Alpha")).toBe(100);
  });

  it("leaves a running Free Transform alone", async () => {
    await setup();
    await keys("{Control>}t{/Control}");
    expect(screen.getByRole("group", { name: "Free transform" })).toBeInTheDocument();
    await keys("5{Escape}");
    await new Promise((r) => setTimeout(r, 400));
    expect(opacityOf("Alpha")).toBe(100);
  });
});
