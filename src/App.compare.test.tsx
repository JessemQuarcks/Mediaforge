import { describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import App from "./App";
import HistoryPanel from "./components/HistoryPanel";
import { STORAGE_KEY } from "./lib/storage";
import { DEFAULT_TYPOGRAPHY } from "./lib/defaults";
import type { AppState, LabelDesign } from "./types";

/**
 * View ▸ Compare, end to end: the label as it was over the label as it is,
 * by key, menu and bar; what it can be compared against; and that comparing
 * never changes the document.
 */

vi.setConfig({ testTimeout: 30_000 });

const saved = () => JSON.parse(localStorage.getItem(STORAGE_KEY) ?? "null") as AppState | null;
const names = () => saved()?.designs[0].elements.map((e) => e.name);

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
    elements: [
      { id: "t1", type: "text", name: "Title", x: 5, y: 5, width: 60, height: 10, rotation: 0, visible: true, text: "Lemon", typography: { ...DEFAULT_TYPOGRAPHY } },
      { id: "t2", type: "text", name: "Tag", x: 5, y: 25, width: 60, height: 10, rotation: 0, visible: true, text: "Organic", typography: { ...DEFAULT_TYPOGRAPHY } },
    ],
  };
  localStorage.setItem(STORAGE_KEY, JSON.stringify({ version: 1, designs: [design], activeId: "d1", print: { startNumber: 1, count: 1, gap: 4 } }));
};

const viewport = () => document.querySelector(".canvas-viewport") as HTMLElement;
const before = () => screen.queryByTestId("compare-before");
const beforeHas = (text: string) => !!before() && within(before() as HTMLElement).queryByText(text) !== null;
const bar = () => screen.getByRole("toolbar", { name: "Compare" });
const layerRow = (name: string) => within(screen.getByRole("list", { name: "Layers" })).getByRole("button", { name });
const press = (keys: string) => userEvent.keyboard(keys);
/** Take the Tag layer off the label: an edit to look back past. */
const deleteTag = async () => {
  await userEvent.click(layerRow("Tag"));
  await press("{Delete}");
  await waitFor(() => expect(names()).toEqual(["Title"]));
};

describe("the compare view", () => {
  it("opens with Y on a divider between the label as opened and the label as it is, and closes with Y", async () => {
    seed();
    render(<App />);
    await deleteTag();
    expect(before()).toBeNull();

    await press("y");
    expect(bar()).toBeInTheDocument();
    // Before: the label as it was opened, Tag and all — cut off at the divider, half way across.
    expect(beforeHas("Organic")).toBe(true);
    expect(before()).toHaveStyle({ clipPath: "inset(0 50% 0 0)" });
    expect(screen.getByTestId("compare-chip-before")).toHaveTextContent("Before · As opened");
    expect(screen.getByTestId("compare-chip-after")).toHaveTextContent("After");
    expect(within(bar()).getByRole("button", { name: "Split" })).toHaveAttribute("aria-pressed", "true");
    expect(screen.getByText(/^Compare · drag the divider/)).toBeInTheDocument();
    // Comparing is not an edit.
    expect(names()).toEqual(["Title"]);

    await press("y");
    expect(screen.queryByRole("toolbar", { name: "Compare" })).toBeNull();
    expect(before()).toBeNull();
  });

  it("flips between the whole label before and after with \\, and a press on the before brings the after back", async () => {
    seed();
    render(<App />);
    await deleteTag();
    // Straight to the whole label as it was: no need to open the view first.
    await press("\\");
    expect(screen.getByTestId("compare-chip")).toHaveTextContent("Before · As opened");
    expect(before()?.style.clipPath).toBe("");
    expect(beforeHas("Organic")).toBe(true);
    await press("\\");
    expect(screen.getByTestId("compare-chip")).toHaveTextContent("After");
    expect(before()).toBeNull();

    await press("\\");
    expect(before()).not.toBeNull();
    // A press on the canvas while the before shows: back to the label as it is, and nothing else happens.
    await userEvent.click(layerRow("Title"));
    fireEvent.pointerDown(viewport(), { button: 0, clientX: 30, clientY: 30 });
    fireEvent.pointerUp(window, { clientX: 30, clientY: 30 });
    expect(screen.getByTestId("compare-chip")).toHaveTextContent("After");
    // (A press on empty canvas would otherwise have let go of the selection.)
    expect(screen.getByRole("button", { name: "Select Title" })).toHaveAttribute("aria-pressed", "true");
  });

  it("moves the divider from the keyboard, turns it on its side and swaps the sides", async () => {
    seed();
    render(<App />);
    await userEvent.click(screen.getByRole("menuitem", { name: "View" }));
    await userEvent.click(screen.getByRole("menuitemcheckbox", { name: /Compare before \/ after/ }));
    const divider = screen.getByRole("slider", { name: "Divider between before and after" });
    expect(divider).toHaveAttribute("aria-valuenow", "50");
    divider.focus();
    await press("{ArrowLeft}{ArrowLeft}");
    expect(divider).toHaveAttribute("aria-valuenow", "48");
    await press("{Shift>}{ArrowRight}{/Shift}");
    expect(divider).toHaveAttribute("aria-valuenow", "58");
    await press("{Home}");
    expect(divider).toHaveAttribute("aria-valuenow", "2");
    fireEvent.doubleClick(divider);
    expect(divider).toHaveAttribute("aria-valuenow", "50");

    await userEvent.click(within(bar()).getByRole("button", { name: "Divide top and bottom" }));
    expect(before()).toHaveStyle({ clipPath: "inset(0 0 50% 0)" });
    await userEvent.click(within(bar()).getByRole("button", { name: "Swap sides" }));
    expect(before()).toHaveStyle({ clipPath: "inset(50% 0 0 0)" });
    // The menu says it is on.
    await userEvent.click(screen.getByRole("menuitem", { name: "View" }));
    expect(screen.getByRole("menuitemcheckbox", { name: /Compare before \/ after/ })).toHaveAttribute("aria-checked", "true");
  });

  it("compares with and without a layer from its menu, following the label as it changes", async () => {
    seed();
    render(<App />);
    fireEvent.contextMenu(layerRow("Tag"));
    await userEvent.click(await screen.findByRole("menuitem", { name: "Compare with and without this layer" }));
    expect(within(bar()).getByLabelText("Compare with")).toHaveValue("withoutSelected");
    expect(screen.getByTestId("compare-chip-before")).toHaveTextContent('Before · without "Tag"');
    // Before: everything but Tag.
    expect(beforeHas("Lemon")).toBe(true);
    expect(beforeHas("Organic")).toBe(false);

    // The layer goes: there is nothing selected to compare without, and the bar says what to do.
    await press("{Delete}");
    await waitFor(() => expect(names()).toEqual(["Title"]));
    expect(before()).toBeNull();
    expect(within(bar()).getByRole("status")).toHaveTextContent("Select a layer to compare with and without.");
  });

  it("looks back at any step of the history, and at a pinned state", async () => {
    seed();
    render(<App />);
    await press("y");
    const pick = within(bar()).getByLabelText("Compare with");
    // Nothing has been done yet: as opened is the label as it is.
    expect(within(bar()).getByRole("status")).toHaveTextContent("Nothing differs yet.");

    // Pin the label as it is, then change it: the pin is the before.
    await userEvent.click(within(bar()).getByRole("button", { name: "Pin current" }));
    expect((pick as HTMLSelectElement).value).toMatch(/^pin:/);
    await deleteTag();
    expect(beforeHas("Organic")).toBe(true);
    expect(screen.getByTestId("compare-chip-before")).toHaveTextContent(/^Before · Pinned at /);
    expect(within(bar()).queryByRole("status")).toBeNull();

    // The history: the newest step is the label as it is; the start still has Tag.
    const steps = within(pick).getAllByRole("option").filter((o) => (o as HTMLOptionElement).value.startsWith("history:"));
    expect(steps.map((o) => o.textContent?.replace(/ — .*/, ""))).toEqual(["Step 1: Delete Layer (now)", "Start of history (Open)"]);
    await userEvent.selectOptions(pick, (steps[0] as HTMLOptionElement).value);
    await waitFor(() => expect(within(bar()).getByRole("status")).toHaveTextContent("Nothing differs yet."));
    await userEvent.selectOptions(pick, (steps[1] as HTMLOptionElement).value);
    await waitFor(() => expect(beforeHas("Organic")).toBe(true));
    expect(screen.getByTestId("compare-chip-before")).toHaveTextContent("Before · Start of history (Open)");

    // Removing the pin while it is not the choice leaves the choice alone; a step that leaves the history is said to be gone.
    await press("{Control>}z{/Control}");
    await waitFor(() => expect(names()).toEqual(["Title", "Tag"]));
    await userEvent.selectOptions(pick, (steps[0] as HTMLOptionElement).value);
    await userEvent.click(layerRow("Title"));
    await press("{Delete}");
    await waitFor(() => expect(names()).toEqual(["Tag"]));
    await waitFor(() => expect(within(bar()).getByRole("status")).toHaveTextContent(/no longer in the history/));
    expect(before()).toBeNull();
    expect(pick).toHaveDisplayValue("(no longer available)");
  });
});

describe("the History panel", () => {
  it("has a compare button on every step but the one showing", async () => {
    const onCompare = vi.fn();
    const items = [
      { id: 1, label: "Open", designId: null, at: 0 },
      { id: 2, label: "Brush Tool", designId: "d1", at: 0 },
      { id: 3, label: "Curves", designId: "d1", at: 0 },
    ];
    render(<HistoryPanel items={items} cursor={2} activeId="d1" designNames={{ d1: "Label" }} canUndo canRedo={false} onJump={vi.fn()} onCompare={onCompare} onUndo={vi.fn()} onRedo={vi.fn()} onClear={vi.fn()} />);
    expect(screen.queryByRole("button", { name: "Compare with Curves" })).toBeNull();
    await userEvent.click(screen.getByRole("button", { name: "Compare with Brush Tool" }));
    expect(onCompare).toHaveBeenCalledWith(2);
  });
});
