import { beforeAll, describe, expect, it } from "vitest";
import { breakGesture, currentGesture, installGestureTracking } from "./gesture";

/** Gestures, as the undo history sees them — here, runs of arrow-key presses (nudges). */

beforeAll(() => installGestureTracking());

const key = (k: string, init: KeyboardEventInit = {}, target: EventTarget = window) => target.dispatchEvent(new KeyboardEvent("keydown", { key: k, bubbles: true, ...init }));
const press = () => {
  window.dispatchEvent(new Event("pointerdown"));
  window.dispatchEvent(new Event("pointerup"));
};
const gesture = () => currentGesture().gesture;

describe("a run of arrow-key presses", () => {
  it("is one gesture, whichever way the arrows go, and says it is a run", () => {
    key("a");
    const before = gesture();
    expect(currentGesture().run).toBe(false);
    key("ArrowRight");
    const run = gesture();
    expect(run).toBe(before + 1);
    expect(currentGesture().run).toBe(true);
    for (const k of ["ArrowRight", "ArrowDown", "ArrowLeft", "ArrowUp", "ArrowRight"]) key(k);
    expect(gesture()).toBe(run);
    expect(currentGesture().run).toBe(true);
  });

  it("goes on through Shift pressed or let go, and through a key held down", () => {
    key("ArrowRight");
    const run = gesture();
    key("Shift");
    key("ArrowRight", { shiftKey: true });
    key("ArrowRight", { shiftKey: true, repeat: true });
    key("ArrowRight");
    expect(gesture()).toBe(run);
  });

  it.each([
    ["another key", () => key("v")],
    ["a click", press],
    ["an arrow with Ctrl (another shortcut)", () => key("ArrowRight", { ctrlKey: true })],
    ["an arrow with Alt", () => key("ArrowUp", { altKey: true })],
    ["an undo (the history breaks the gesture)", breakGesture],
  ])("ends with %s: the next arrow starts a new run", (_what, end) => {
    key("ArrowRight");
    key("ArrowRight");
    const first = gesture();
    end();
    expect(currentGesture().run).toBe(false);
    key("ArrowRight");
    expect(gesture()).toBeGreaterThan(first);
    expect(currentGesture().run).toBe(true);
    const second = gesture();
    key("ArrowLeft");
    expect(gesture()).toBe(second);
  });

  it("is left alone by arrows pressed while typing in a field", () => {
    const field = document.body.appendChild(document.createElement("input"));
    key("ArrowRight");
    const run = gesture();
    key("ArrowLeft", {}, field);
    key("x", {}, field);
    expect(gesture()).toBe(run);
    expect(currentGesture().run).toBe(true);
    field.remove();
  });
});
