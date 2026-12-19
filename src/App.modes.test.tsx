import { describe, expect, it, vi } from "vitest";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import App from "./App";
import { WORKSPACE_KEY } from "./lib/workspace";

/**
 * Modes, end to end: the switcher in the menu bar arranges the tool strip,
 * the menus and the panels for one kind of work. (The other tests run in
 * All tools mode; these start from a workspace of their own.)
 */

vi.setConfig({ testTimeout: 30_000 });

const stored = () => JSON.parse(localStorage.getItem(WORKSPACE_KEY) ?? "{}");
const strip = () => screen.getByRole("navigation", { name: "Tools" });
const tools = () =>
  within(strip())
    .getAllByRole("button")
    .map((b) => b.getAttribute("aria-label") ?? "")
    .filter((l) => l.endsWith(" tool"))
    .map((l) => l.replace(/ tool$/, ""));
const switcher = () => screen.getByRole("group", { name: "Editing mode" });
const pick = (mode: string) => userEvent.click(within(switcher()).getByRole("button", { name: mode }));
const menuBar = () =>
  within(screen.getByRole("menubar"))
    .getAllByRole("menuitem")
    .map((m) => m.textContent?.trim());
const openMenu = async (name: string) => userEvent.click(within(screen.getByRole("menubar")).getByRole("menuitem", { name }));
const menuLabels = () =>
  Array.from(screen.getAllByRole("menu").at(-1)!.querySelectorAll('[role^="menuitem"]')).map((m) => m.textContent?.replace(/\s+/g, " ").trim() ?? "");

/** Start as someone who has used the editor in a mode before. */
const start = (mode: string, extra: object = {}) => {
  localStorage.setItem(WORKSPACE_KEY, JSON.stringify({ mode, ...extra }));
  render(<App />);
};

describe("modes", () => {
  it("opens a workspace from before modes in Vector, laid out for it, keeping the old arrangement for All tools", async () => {
    localStorage.removeItem(WORKSPACE_KEY);
    render(<App />);
    await waitFor(() => expect(stored().mode).toBe("vector"));
    expect(within(switcher()).getByRole("button", { name: "Vector" })).toHaveAttribute("aria-pressed", "true");
    expect(stored().activeWorkspace).toBe("vectorLayout");
    expect(stored().panels.channels.visible).toBe(false);
    // What was on screen before is kept: All tools brings it back.
    expect(stored().modeLayouts.all.workspace).toBe("essentials");
    await pick("All tools");
    expect(stored().panels.channels.visible).toBe(true);
  });

  it("shows each mode's tools on the strip, and only those", async () => {
    start("vector");
    expect(tools()).toEqual(["Move", "Hand", "Zoom", "Text", "Serial number", "Barcode", "Rectangle", "Rounded rectangle", "Ellipse", "Line", "Polygon", "Shape", "Pen", "Path selection", "Crop", "Measure", "Comment"]);
    // No painting here: no Quick Mask, and the Layers panel makes no pixel layers.
    expect(screen.queryByRole("button", { name: "Quick Mask mode: paint the selection" })).toBeNull();
    expect(screen.queryByRole("button", { name: "New pixel layer" })).toBeNull();

    await pick("Pixel");
    expect(tools()).toEqual(["Move", "Hand", "Zoom", "Rectangular marquee", "Lasso", "Object selection", "Brush", "Eraser", "Gradient", "Crop", "Comment"]);
    expect(screen.getByRole("button", { name: "Quick Mask mode: paint the selection" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "New pixel layer" })).toBeInTheDocument();

    await pick("Retouch");
    expect(tools()).toEqual(["Move", "Hand", "Zoom", "Rectangular marquee", "Lasso", "Object selection", "Spot healing brush", "Clone stamp", "Dodge", "Brush", "Eraser", "Crop", "Comment"]);

    await pick("All tools");
    expect(tools()).toEqual(expect.arrayContaining(["Text", "Pen", "Brush", "Clone stamp", "Gradient", "Measure"]));
  });

  it("offers each mode's menus and menu entries", async () => {
    start("vector");
    expect(menuBar()).toEqual(["File", "Edit", "Image", "Layer", "View", "Window", "Help"]);
    await openMenu("Edit");
    expect(menuLabels()).toEqual(expect.arrayContaining([expect.stringMatching(/^Find and replace/), expect.stringMatching(/^Check spelling/)]));
    expect(menuLabels().some((l) => /^Fill|Define Pattern|Puppet Warp/.test(l))).toBe(false);
    await userEvent.keyboard("{Escape}");

    await pick("Retouch");
    expect(menuBar()).toEqual(["File", "Edit", "Image", "Layer", "Select", "Filter", "View", "Window", "Help"]);
    await openMenu("Edit");
    expect(menuLabels()).toEqual(expect.arrayContaining([expect.stringMatching(/^Fill…/), expect.stringMatching(/^Puppet Warp/)]));
    expect(menuLabels().some((l) => /^Find and replace|^Define Pattern/.test(l))).toBe(false);
    await userEvent.keyboard("{Escape}");

    // Window ▸ Mode says which is in use, and switches.
    await openMenu("Window");
    expect(screen.getByRole("menuitemcheckbox", { name: /^Retouch/ })).toHaveAttribute("aria-checked", "true");
    await userEvent.click(screen.getByRole("menuitemcheckbox", { name: /^Vector/ }));
    expect(stored().mode).toBe("vector");
  });

  it("switches with Alt and a number, and a tool the new mode has not gives way to Move", async () => {
    start("pixel");
    await userEvent.keyboard("b");
    expect(within(strip()).getByRole("button", { name: "Brush tool" })).toHaveAttribute("aria-pressed", "true");
    await userEvent.keyboard("{Alt>}2{/Alt}");
    expect(stored().mode).toBe("vector");
    expect(within(strip()).getByRole("button", { name: "Move tool" })).toHaveAttribute("aria-pressed", "true");
    await userEvent.keyboard("{Alt>}3{/Alt}");
    expect(stored().mode).toBe("retouch");
    await userEvent.keyboard("{Alt>}0{/Alt}");
    expect(stored().mode).toBe("all");
  });

  it("lends a tool of another mode, picked by its key, with the way to its own mode", async () => {
    start("vector");
    await userEvent.keyboard("b");
    const lent = screen.getByRole("group", { name: "Tool from another mode" });
    expect(within(lent).getByRole("button", { name: "Brush tool" })).toHaveAttribute("aria-pressed", "true");
    // Back to a tool of the mode: the loan ends.
    await userEvent.keyboard("t");
    expect(screen.queryByRole("group", { name: "Tool from another mode" })).toBeNull();

    await userEvent.keyboard("s");
    await userEvent.click(screen.getByRole("button", { name: "Switch to Retouch mode for this tool and its relatives" }));
    expect(stored().mode).toBe("retouch");
    expect(screen.queryByRole("group", { name: "Tool from another mode" })).toBeNull();
    expect(within(strip()).getByRole("button", { name: "Clone stamp tool" })).toHaveAttribute("aria-pressed", "true");
  });

  it("remembers where each mode left its panels", async () => {
    start("pixel");
    await pick("Retouch");
    expect(stored().activeWorkspace).toBe("retouching");
    // Close the Navigator in Retouch; Pixel keeps its own; back in Retouch it is still closed.
    await openMenu("Window");
    await userEvent.click(screen.getByRole("menuitemcheckbox", { name: "Navigator" }));
    expect(stored().panels.navigator.visible).toBe(false);
    await pick("Pixel");
    expect(stored().panels.navigator.visible).toBe(true);
    await pick("Retouch");
    expect(stored().panels.navigator.visible).toBe(false);
  });
});
