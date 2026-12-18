import { describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import App from "./App";
import { WORKSPACE_KEY } from "./lib/workspace";

/**
 * Motion mode, end to end: a workspace of its own — project, preview, layers
 * and a timeline — where layers are animated with keyframes.
 */

vi.setConfig({ testTimeout: 30_000 });

const start = (mode = "motion") => {
  localStorage.setItem(WORKSPACE_KEY, JSON.stringify({ mode }));
  render(<App />);
};
const switcher = () => screen.getByRole("group", { name: "Editing mode" });
const region = (name: string) => screen.getByRole("region", { name });
const timeline = () => region("Timeline");
const time = () => within(timeline()).getByTestId("motion-time").textContent;
const keyframes = (prop: string) => within(timeline()).queryAllByRole("button", { name: new RegExp(`^${prop} keyframe at `) });
const menuLabels = () =>
  Array.from(screen.getAllByRole("menu").at(-1)!.querySelectorAll('[role^="menuitem"]')).map((m) => m.textContent?.replace(/\s+/g, " ").trim() ?? "");
const openMenu = async (name: string) => userEvent.click(within(screen.getByRole("menubar")).getByRole("menuitem", { name }));
const selectLayer = async (name: string) => userEvent.click(within(timeline()).getByRole("button", { name: `Select ${name}` }));

describe("motion mode", () => {
  it("swaps the editor for a project area, a preview, layers and a timeline — and back", async () => {
    start("pixel");
    expect(screen.getByRole("navigation", { name: "Tools" })).toBeInTheDocument();
    expect(screen.queryByRole("region", { name: "Timeline" })).toBeNull();

    await userEvent.click(within(switcher()).getByRole("button", { name: "Motion" }));
    for (const name of ["Project", "Preview", "Layers & arrangement", "Timeline"]) expect(region(name)).toBeInTheDocument();
    expect(screen.queryByRole("navigation", { name: "Tools" })).toBeNull();
    expect(JSON.parse(localStorage.getItem(WORKSPACE_KEY)!).mode).toBe("motion");
    // The composition is the open design; its layers each have a row.
    expect(within(region("Project")).getByRole("button", { name: /0:05\.00/ })).toBeInTheDocument();
    expect(within(timeline()).getByRole("button", { name: "Select Product name" })).toBeInTheDocument();
    expect(within(screen.getByRole("menubar")).getByRole("menuitem", { name: "Motion" })).toBeInTheDocument();

    await userEvent.click(within(switcher()).getByRole("button", { name: "Pixel" }));
    expect(screen.getByRole("navigation", { name: "Tools" })).toBeInTheDocument();
    expect(screen.queryByRole("region", { name: "Timeline" })).toBeNull();
    expect(within(screen.getByRole("menubar")).queryByRole("menuitem", { name: "Motion" })).toBeNull();
  });

  it("is reached with Alt+4", async () => {
    start("pixel");
    await userEvent.keyboard("{Alt>}4{/Alt}");
    expect(region("Timeline")).toBeInTheDocument();
  });

  it("animates a property: a keyframe where it starts, another wherever it is changed later", async () => {
    start();
    await selectLayer("Product name");
    const inspector = region("Motion of Product name");
    const x = () => within(inspector).getByRole("spinbutton", { name: /Position X/ }) as HTMLInputElement;
    const from = x().value;
    expect(keyframes("Position")).toHaveLength(0);

    await userEvent.click(within(inspector).getByRole("button", { name: "Animate Position" }));
    expect(keyframes("Position")).toHaveLength(1);

    // A second later, somewhere else.
    const next = within(region("Preview")).getByRole("button", { name: "Next frame" });
    for (let i = 0; i < 30; i++) fireEvent.click(next);
    expect(time()).toBe("0:01.00");
    fireEvent.change(x(), { target: { value: "42" } });
    fireEvent.blur(x());
    await waitFor(() => expect(keyframes("Position")).toHaveLength(2));
    expect(x().value).toBe("42");

    // Back at the start it is where it was; halfway, in between.
    await userEvent.click(within(region("Preview")).getByRole("button", { name: "Go to start" }));
    expect(time()).toBe("0:00.00");
    expect(x().value).toBe(from);
    for (let i = 0; i < 15; i++) fireEvent.click(next);
    expect(Number(x().value)).toBeCloseTo((Number(from) + 42) / 2, 1);

    // Undo takes the keyframe away again.
    await userEvent.click(screen.getByRole("button", { name: "Undo" }));
    expect(keyframes("Position")).toHaveLength(1);

    // Stopping removes the keyframes.
    await userEvent.click(within(inspector).getByRole("button", { name: "Animate Position" }));
    expect(keyframes("Position")).toHaveLength(0);
  });

  it("trims a layer's clip to the playhead", async () => {
    start();
    await selectLayer("Product name");
    const next = within(region("Preview")).getByRole("button", { name: "Next frame" });
    for (let i = 0; i < 30; i++) fireEvent.click(next);
    await userEvent.click(within(region("Motion of Product name")).getByRole("button", { name: "In to playhead" }));
    expect(within(timeline()).getByLabelText("Clip of Product name, 0:01.00 to 0:05.00")).toBeInTheDocument();
  });

  it("plays and pauses", async () => {
    start();
    const preview = region("Preview");
    await userEvent.click(within(preview).getByRole("button", { name: "Play" }));
    expect(within(preview).getByRole("button", { name: "Pause" })).toBeInTheDocument();
    expect(screen.getByTestId("motion-playback")).toBeInTheDocument();
    await userEvent.click(within(preview).getByRole("button", { name: "Pause" }));
    expect(within(preview).getByRole("button", { name: "Play" })).toBeInTheDocument();
    expect(screen.queryByTestId("motion-playback")).toBeNull();
  });

  it("keeps to its own keys", async () => {
    start();
    const preview = region("Preview");
    const pressed = (name: string) => within(preview).getByRole("button", { name }).getAttribute("aria-pressed");
    await userEvent.keyboard("h");
    expect(pressed("Hand tool")).toBe("true");
    // The Brush's key belongs to Pixel: nothing happens here.
    await userEvent.keyboard("b");
    expect(pressed("Hand tool")).toBe("true");
    await userEvent.keyboard("v");
    expect(pressed("Move tool")).toBe("true");
    // Space plays, and the frame keys step.
    await userEvent.keyboard(".");
    expect(time()).toBe("0:00.01");
    await userEvent.keyboard("{End}");
    expect(time()).toBe("0:05.00");
    await userEvent.keyboard("{Home}");
    expect(time()).toBe("0:00.00");
  });

  it("has menus of its own and none of the still-picture ones", async () => {
    start();
    await openMenu("Motion");
    expect(menuLabels()).toEqual(expect.arrayContaining([expect.stringMatching(/^Play/), expect.stringMatching(/^Go to start/), "Loop playback", "Trim in point to playhead", "Export video or GIF…"]));
    await userEvent.keyboard("{Escape}");
    await openMenu("File");
    const file = menuLabels();
    expect(file).toContain("Export video or GIF…");
    expect(file.some((l) => l.startsWith("Export animated GIF"))).toBe(false);
  });

  it("changes the composition's length and offers an export of it", async () => {
    start();
    const comp = region("Composition");
    const duration = within(comp).getByRole("spinbutton", { name: /Duration/ });
    fireEvent.change(duration, { target: { value: "2" } });
    fireEvent.blur(duration);
    await waitFor(() => expect(within(region("Preview")).getByText(/0:02\.00/)).toBeInTheDocument());

    await userEvent.click(within(region("Preview")).getByRole("button", { name: "Export…" }));
    const dialog = screen.getByRole("dialog", { name: "Export motion" });
    // No video recorder in the test browser: a GIF it is.
    expect(within(dialog).getByTestId("motion-export-summary").textContent).toMatch(/40 frames at 20 fps · 0:02\.00/);
  });
});
