import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen, within } from "@testing-library/react";
import { ToastStack } from "./Toasts";
import { useToasts, type Toasts } from "./useToasts";

/** The toasts as the app shows them: a stack fed by useToasts. */

let toasts: Toasts;
const Host = () => {
  toasts = useToasts();
  return <ToastStack toasts={toasts.list} onDismiss={toasts.dismiss} />;
};
const show: Toasts["show"] = (tone, message) => act(() => toasts.show(tone, message));
const pass = (ms: number) => act(() => void vi.advanceTimersByTime(ms));
const shown = () => [...document.querySelectorAll<HTMLElement>(".app-toast")].map((t) => [t.dataset.tone, t.querySelector('[role="status"], [role="alert"]')?.textContent]);

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

describe("ToastStack", () => {
  it("shows nothing until there is something to say", () => {
    render(<Host />);
    expect(screen.queryByRole("region", { name: "Notifications" })).toBeNull();
  });

  it("stacks a few fired at once, in order, each in its own style", () => {
    render(<Host />);
    show("success", "Exported Jar.png (2 KB).");
    show("info", "3 photos merged.");
    show("error", "The AI server stopped answering.");
    expect(shown()).toEqual([
      ["success", "Exported Jar.png (2 KB)."],
      ["info", "3 photos merged."],
      ["error", "The AI server stopped answering."],
    ]);
    const stack = screen.getByRole("region", { name: "Notifications" });
    // An error interrupts a screen reader; the others wait their turn.
    expect(within(stack).getAllByRole("status")).toHaveLength(2);
    expect(within(stack).getByRole("alert")).toHaveTextContent("The AI server stopped answering.");
  });

  it("lets each go on its own after a few seconds, an error last", () => {
    render(<Host />);
    show("success", "Saved.");
    show("error", "Failed.");
    pass(3900);
    expect(shown()).toHaveLength(2);
    pass(200);
    expect(shown()).toEqual([["error", "Failed."]]);
    pass(3000);
    expect(shown()).toEqual([]);
    expect(screen.queryByRole("region", { name: "Notifications" })).toBeNull();
  });

  it("goes at once with its ×, leaving the others", () => {
    render(<Host />);
    show("success", "Saved.");
    show("info", "Tip.");
    fireEvent.click(within(screen.getByText("Saved.").closest<HTMLElement>(".app-toast")!).getByRole("button", { name: "Dismiss" }));
    expect(shown()).toEqual([["info", "Tip."]]);
  });

  it("waits while the pointer rests on it, and starts its time over after", () => {
    render(<Host />);
    show("info", "Read me.");
    pass(3000);
    fireEvent.pointerEnter(screen.getByRole("status"));
    pass(60_000);
    expect(shown()).toHaveLength(1);
    fireEvent.pointerLeave(screen.getByRole("status"));
    pass(3900);
    expect(shown()).toHaveLength(1);
    pass(200);
    expect(shown()).toEqual([]);
  });

  it("shows a repeated message once, with its time started over", () => {
    render(<Host />);
    show("info", "Select a layer first.");
    pass(3000);
    show("info", "Select a layer first.");
    expect(shown()).toHaveLength(1);
    pass(3000);
    expect(shown()).toHaveLength(1);
    pass(1100);
    expect(shown()).toEqual([]);
  });
});
