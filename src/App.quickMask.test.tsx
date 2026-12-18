import { describe, expect, it } from "vitest";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import App from "./App";
import { STORAGE_KEY } from "./lib/storage";
import { WORKSPACE_KEY } from "./lib/workspace";
import type { AppState, LabelDesign } from "./types";

/**
 * Quick Mask mode, end to end: into it and out of it, by key, menu, toolbar
 * and task bar. jsdom has no 2D canvas, so the painting itself is not here:
 * the brush on an alpha channel has its own tests.
 */

const saved = () => JSON.parse(localStorage.getItem(STORAGE_KEY) ?? "null") as AppState | null;
const channels = () => saved()?.designs[0].channels ?? [];
const ants = () => document.querySelector('[data-testid="marching-ants"]');
const film = () => document.querySelector("[data-channel-overlay]");
const toolButton = (label: string) => screen.getByRole("button", { name: `${label} tool` });
const modeButton = () => screen.getByRole("button", { name: "Quick Mask mode: paint the selection" });
const colours = () => [
  (screen.getByLabelText("Foreground colour") as HTMLInputElement).value,
  (screen.getByLabelText("Background colour") as HTMLInputElement).value,
];
const openMenu = async (...path: (string | RegExp)[]) => {
  for (const name of path) await userEvent.click(await screen.findByRole("menuitem", { name }));
};

const setup = async () => {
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
  render(<App />);
};

/** Select everything, with a selection tool in hand. */
const selectAll = async () => {
  await userEvent.keyboard("m");
  await openMenu("Select", /^All/);
  await waitFor(() => expect(ants()).not.toBeNull());
};

describe("Quick Mask mode", () => {
  it("turns the selection into a red film to paint, and back into a selection, with Shift+Q", async () => {
    await setup();
    await selectAll();
    expect(colours()).toEqual(["#000000", "#ffffff"]);

    await userEvent.keyboard("{Shift>}Q{/Shift}");
    await waitFor(() => expect(channels()).toHaveLength(1));
    expect(channels()[0]).toMatchObject({ name: "Quick Mask", quick: true });
    // The film is the selection now: no ants, the brush in hand, white to add and black to take away.
    await waitFor(() => expect(film()).toHaveAttribute("data-channel-overlay", "selected"));
    expect(ants()).toBeNull();
    expect(toolButton("Brush")).toHaveAttribute("aria-pressed", "true");
    expect(colours()).toEqual(["#ffffff", "#000000"]);
    expect(modeButton()).toHaveAttribute("aria-pressed", "true");
    expect(screen.getByText(/Quick Mask · paint white to add to the selection/)).toBeInTheDocument();

    await userEvent.keyboard("{Shift>}Q{/Shift}");
    await waitFor(() => expect(channels()).toHaveLength(0));
    // Back where it was: the selection, the tool and the colours.
    await waitFor(() => expect(ants()).not.toBeNull());
    expect(film()).toBeNull();
    expect(toolButton("Rectangular marquee")).toHaveAttribute("aria-pressed", "true");
    expect(colours()).toEqual(["#000000", "#ffffff"]);
    expect(modeButton()).toHaveAttribute("aria-pressed", "false");
  }, 15000);

  it("is entered from the toolbar with nothing selected, and left from the task bar or the Select menu", async () => {
    await setup();
    await userEvent.click(modeButton());
    await waitFor(() => expect(channels()).toHaveLength(1));
    const bar = await screen.findByRole("group", { name: "Quick Mask" });

    // The film can lie over the selection or over what is masked; the choice is remembered.
    await userEvent.click(within(bar).getByRole("button", { name: "Red: selection" }));
    await waitFor(() => expect(film()).toHaveAttribute("data-channel-overlay", "overlay"));
    await waitFor(() => expect(JSON.parse(localStorage.getItem(WORKSPACE_KEY) ?? "{}").toolDefaults.select.quickMaskTint).toBe("masked"));
    await userEvent.click(within(bar).getByRole("button", { name: "Red: masked" }));
    await waitFor(() => expect(film()).toHaveAttribute("data-channel-overlay", "selected"));

    await userEvent.click(within(bar).getByRole("button", { name: "Done" }));
    await waitFor(() => expect(channels()).toHaveLength(0));
    // Nothing was painted: there is nothing selected.
    expect(ants()).toBeNull();
    expect(screen.queryByRole("group", { name: "Quick Mask" })).toBeNull();

    await userEvent.click(screen.getByRole("menuitem", { name: "Select" }));
    const item = await screen.findByRole("menuitemcheckbox", { name: /Edit in Quick Mask mode/ });
    expect(item).toHaveAttribute("aria-checked", "false");
    await userEvent.click(item);
    await waitFor(() => expect(channels()).toHaveLength(1));
    await userEvent.click(screen.getByRole("menuitem", { name: "Select" }));
    const on = await screen.findByRole("menuitemcheckbox", { name: /Edit in Quick Mask mode/ });
    expect(on).toHaveAttribute("aria-checked", "true");
    await userEvent.click(on);
    await waitFor(() => expect(channels()).toHaveLength(0));
  }, 15000);

  it("turns the mask over with Invert, and undo walks back out of the mode", async () => {
    await setup();
    await selectAll();
    await userEvent.click(screen.getByRole("button", { name: "Quick Mask" }));
    await waitFor(() => expect(channels()).toHaveLength(1));
    const before = channels()[0].src;
    const bar = await screen.findByRole("group", { name: "Quick Mask" });
    await userEvent.click(within(bar).getByRole("button", { name: "Invert" }));
    await waitFor(() => expect(channels()[0].src).not.toBe(before));

    // Everything was selected; turned over, nothing is.
    await userEvent.click(within(bar).getByRole("button", { name: "Done" }));
    await waitFor(() => expect(channels()).toHaveLength(0));
    expect(ants()).toBeNull();

    // Undo: back in the mode, the mask as it was. Twice more: out of it, the selection as it was.
    await userEvent.keyboard("{Control>}z{/Control}");
    await waitFor(() => expect(channels()).toHaveLength(1));
    expect(channels()[0].src).not.toBe(before);
    await userEvent.keyboard("{Control>}z{/Control}");
    await waitFor(() => expect(channels()[0].src).toBe(before));
    await userEvent.keyboard("{Control>}z{/Control}");
    await waitFor(() => expect(channels()).toHaveLength(0));
    await waitFor(() => expect(ants()).not.toBeNull());
  }, 15000);
});
