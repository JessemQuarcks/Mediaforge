import { describe, expect, it } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import App from "./App";
import { STORAGE_KEY } from "./lib/storage";
import { PX_PER_MM } from "./lib/units";
import { defaultWorkspace, layoutOf, normalizeLayout } from "./lib/workspace";
import type { AppState, LabelDesign } from "./types";

/**
 * The Channels panel through the real editor: what the eyes and rows do to
 * the canvas view, and selections saved as alpha channels and loaded back.
 * (What an edit does to the pixels of one channel is covered, on pixels, by
 * lib/channels/channels.test.ts — jsdom has no 2D canvas to paint on.)
 */

const saved = () => JSON.parse(localStorage.getItem(STORAGE_KEY) ?? "null") as AppState | null;
const savedChannels = () => saved()?.designs[0].channels ?? [];
const viewport = () => document.querySelector(".canvas-viewport") as HTMLElement;
const surface = () => document.querySelector("[data-label-surface]") as HTMLElement;
const ants = () => document.querySelector('[data-testid="marching-ants"]');
const overlays = () => [...document.querySelectorAll("[data-channel-overlay]")].map((o) => o.getAttribute("data-channel-overlay"));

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
    elements: [
      {
        id: "box",
        type: "shape",
        name: "Box",
        x: 10,
        y: 10,
        width: 40,
        height: 20,
        rotation: 0,
        visible: true,
        fill: "#ff0000",
        border: { style: "none", width: 0, color: "#000000", radius: 0 },
      },
    ],
    ...extra,
  };
  const state: AppState = { version: 1, designs: [design], activeId: "d1", print: { startNumber: 1, count: 1, gap: 2 } };
  localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
};

const at = (mm: number) => mm * PX_PER_MM;
const drag = (from: [number, number], to: [number, number]) => {
  fireEvent.pointerDown(viewport(), { button: 0, clientX: at(from[0]), clientY: at(from[1]) });
  fireEvent.pointerMove(window, { clientX: at((from[0] + to[0]) / 2), clientY: at((from[1] + to[1]) / 2) });
  fireEvent.pointerMove(window, { clientX: at(to[0]), clientY: at(to[1]) });
  fireEvent.pointerUp(window, { clientX: at(to[0]), clientY: at(to[1]) });
};

/** The editor at 100%, with the Channels tab (behind Layers by default) brought to the front. */
const setup = async (extra?: Partial<LabelDesign>) => {
  seed(extra);
  render(<App />);
  await userEvent.keyboard("{Control>}1{/Control}");
  await userEvent.click(screen.getByRole("tab", { name: "Channels" }));
};

const list = () => screen.getByRole("listbox", { name: "Channels" });
const row = (name: string) => within(list()).getByRole("option", { name });
const eye = (name: string) => within(row(name)).getByRole("button", { name: new RegExp(`^(Hide|Show) ${name} channel$`) });
const names = () => within(list()).getAllByRole("option").map((o) => o.getAttribute("aria-label"));

/** Drag a marquee and save it as a channel called `name`. */
const saveMarquee = async (name: string, from: [number, number] = [20, 10], to: [number, number] = [60, 30]) => {
  await userEvent.keyboard("m");
  drag(from, to);
  await waitFor(() => expect(ants()).not.toBeNull());
  await userEvent.click(screen.getByRole("button", { name: "Save selection as a channel" }));
  const dialog = await screen.findByRole("dialog", { name: "Save Selection" });
  const field = within(dialog).getByRole("textbox", { name: "Name" });
  await userEvent.clear(field);
  await userEvent.type(field, name);
  await userEvent.click(within(dialog).getByRole("button", { name: "OK" }));
  await waitFor(() => expect(savedChannels().map((c) => c.name)).toContain(name));
};

describe("Channels panel: the view", () => {
  it("sits as a tab beside Layers and lists the composite and the three colour channels, all shown", async () => {
    await setup();
    expect(screen.getByRole("tab", { name: "Layers" })).toBeInTheDocument();
    expect(names()).toEqual(["RGB", "Red", "Green", "Blue"]);
    for (const name of ["RGB", "Red", "Green", "Blue"]) {
      expect(row(name)).toHaveAttribute("aria-selected", "true");
      expect(eye(name)).toHaveAttribute("aria-pressed", "true");
    }
    expect(surface().style.filter).toBe("");
  });

  it("clicking a channel solos it; clicking RGB brings back full colour", async () => {
    await setup();
    await userEvent.click(row("Red"));
    expect(surface().style.filter).toBe("url(#channel-view-r)");
    expect(document.getElementById("channel-view-r")).not.toBeNull();
    expect(row("Red")).toHaveAttribute("aria-selected", "true");
    expect(row("Green")).toHaveAttribute("aria-selected", "false");
    expect(eye("Green")).toHaveAttribute("aria-pressed", "false");
    expect(eye("RGB")).toHaveAttribute("aria-pressed", "false");

    await userEvent.click(row("RGB"));
    expect(surface().style.filter).toBe("");
    expect(row("Green")).toHaveAttribute("aria-selected", "true");
  });

  it("each eye switches its own channel; the last one showing stays on", async () => {
    await setup();
    await userEvent.click(eye("Blue"));
    expect(surface().style.filter).toBe("url(#channel-view-rg)");
    // Hiding a channel doesn't change what edits land on.
    expect(row("Blue")).toHaveAttribute("aria-selected", "true");
    await userEvent.click(eye("Green"));
    expect(surface().style.filter).toBe("url(#channel-view-r)");
    await userEvent.click(eye("Red"));
    expect(surface().style.filter).toBe("url(#channel-view-r)");
    // The composite's eye shows them all again.
    await userEvent.click(eye("RGB"));
    expect(surface().style.filter).toBe("");
  });

  it("Alt-click on an eye shows that channel alone", async () => {
    await setup();
    fireEvent.click(eye("Green"), { altKey: true });
    expect(surface().style.filter).toBe("url(#channel-view-g)");
  });

  it("Shift-click targets two channels, shown in their colours", async () => {
    await setup();
    await userEvent.click(row("Red"));
    fireEvent.click(row("Blue"), { shiftKey: true });
    expect(surface().style.filter).toBe("url(#channel-view-rb)");
    expect(row("Red")).toHaveAttribute("aria-selected", "true");
    expect(row("Blue")).toHaveAttribute("aria-selected", "true");
    expect(row("Green")).toHaveAttribute("aria-selected", "false");
  });

  it("the view is not an edit: the design is untouched", async () => {
    await setup();
    await userEvent.click(row("Green"));
    await userEvent.click(eye("Red"));
    // Every edit stamps the design; looking at a channel doesn't.
    expect(saved()?.designs[0].updatedAt).toBeUndefined();
  });

  it("a grey document has one colour channel", async () => {
    await setup({ colorMode: { model: "grayscale", depth: 8 } });
    expect(names()).toEqual(["Gray"]);
  });
});

describe("Channels panel: saved selections", () => {
  it("saves the selection as a named alpha channel and loads it back after deselecting", async () => {
    await setup();
    expect(screen.getByRole("button", { name: "Save selection as a channel" })).toBeDisabled();
    await saveMarquee("Sky");
    expect(names()).toEqual(["RGB", "Red", "Green", "Blue", "Sky"]);
    const [channel] = savedChannels();
    expect(channel.src).toMatch(/^data:image\/png;base64,/);
    expect(channel.pxWidth).toBeGreaterThan(0);
    const outline = ants()?.querySelector("path")?.getAttribute("d");

    await userEvent.keyboard("{Control>}d{/Control}");
    await waitFor(() => expect(ants()).toBeNull());

    // Ctrl-click the thumbnail: the same selection again.
    fireEvent.click(row("Sky").querySelector("img")!, { ctrlKey: true });
    await waitFor(() => expect(ants()?.querySelector("path")?.getAttribute("d")).toBe(outline));
    // That did not target the channel.
    expect(row("Sky")).toHaveAttribute("aria-selected", "false");
  });

  it("Select ▸ Load Selection lists the saved channels", async () => {
    await setup();
    await saveMarquee("Edges");
    await userEvent.keyboard("{Control>}d{/Control}");
    await waitFor(() => expect(ants()).toBeNull());
    await userEvent.click(screen.getByRole("menuitem", { name: "Select" }));
    await userEvent.click(await screen.findByRole("menuitem", { name: /^Load Selection/ }));
    await userEvent.click(await screen.findByRole("menuitem", { name: "Edges" }));
    await waitFor(() => expect(ants()).not.toBeNull());
  });

  it("adds a loaded channel to the selection with Ctrl+Shift-click", async () => {
    await setup();
    await saveMarquee("Left", [10, 10], [30, 30]);
    drag([60, 10], [80, 30]);
    await waitFor(() => expect(ants()).not.toBeNull());
    const right = ants()?.querySelector("path")?.getAttribute("d");
    fireEvent.click(row("Left").querySelector("img")!, { ctrlKey: true, shiftKey: true });
    await waitFor(() => expect(ants()?.querySelector("path")?.getAttribute("d")).not.toBe(right));
    // Two separate boxes: two closed loops.
    expect(ants()?.querySelector("path")?.getAttribute("d")?.match(/M/g)?.length).toBe(2);
  });

  it("clicking an alpha channel shows it alone, as a grey picture; its eye beside RGB makes it a red film", async () => {
    await setup();
    await saveMarquee("Sky");
    expect(overlays()).toEqual([]);
    await userEvent.click(row("Sky"));
    expect(row("Sky")).toHaveAttribute("aria-selected", "true");
    expect(row("RGB")).toHaveAttribute("aria-selected", "false");
    expect(overlays()).toEqual(["gray"]);
    expect(surface().style.filter).toBe("url(#channel-view-none)");

    await userEvent.click(eye("RGB"));
    expect(overlays()).toEqual(["overlay"]);
    expect(surface().style.filter).toBe("");

    await userEvent.click(row("RGB"));
    expect(overlays()).toEqual([]);
  });

  it("renames in place, deletes from the footer, and both undo", async () => {
    await setup();
    await saveMarquee("Sky");
    await userEvent.dblClick(row("Sky"));
    const field = within(list()).getByRole("textbox", { name: "Channel name" });
    await userEvent.clear(field);
    await userEvent.type(field, "Clouds{Enter}");
    await waitFor(() => expect(savedChannels()[0].name).toBe("Clouds"));

    await userEvent.click(row("Clouds"));
    await userEvent.click(screen.getByRole("button", { name: "Delete channel" }));
    await waitFor(() => expect(savedChannels()).toEqual([]));
    // With its channel gone, the view is back on the composite.
    expect(row("RGB")).toHaveAttribute("aria-selected", "true");
    expect(surface().style.filter).toBe("");

    await userEvent.keyboard("{Control>}z{/Control}");
    await waitFor(() => expect(savedChannels().map((c) => c.name)).toEqual(["Clouds"]));
  });

  it("a new channel is empty, targeted and shown", async () => {
    await setup();
    await userEvent.click(screen.getByRole("button", { name: "Create new channel" }));
    await waitFor(() => expect(savedChannels().map((c) => c.name)).toEqual(["Alpha 1"]));
    expect(row("Alpha 1")).toHaveAttribute("aria-selected", "true");
    expect(overlays()).toEqual(["gray"]);
    expect(screen.getByRole("button", { name: "Delete channel" })).toBeEnabled();
  });

  it("channels come back with the design after a reload", async () => {
    await setup();
    await saveMarquee("Sky");
    cleanup();
    render(<App />);
    // The workspace remembers which tab was in front.
    if (!screen.queryByRole("listbox", { name: "Channels" })) await userEvent.click(screen.getByRole("tab", { name: "Channels" }));
    expect(names()).toEqual(["RGB", "Red", "Green", "Blue", "Sky"]);
  });
});

describe("Channels panel: the workspace", () => {
  it("joins Layers as a tab in an arrangement saved before it existed", () => {
    const old = layoutOf(defaultWorkspace());
    const { channels: _gone, ...panels } = old.panels;
    void _gone;
    const stored = {
      ...old,
      panels: { ...panels, layers: { ...panels.layers, group: null, dock: "right" } },
      panelOrder: old.panelOrder.filter((id) => id !== "channels"),
    };
    const next = normalizeLayout(JSON.parse(JSON.stringify(stored)));
    expect(next.panels.channels.group).toBeTruthy();
    expect(next.panels.channels.group).toBe(next.panels.layers.group);
    expect(next.panels.channels.dock).toBe("right");
    expect(next.panelOrder.indexOf("channels")).toBe(next.panelOrder.indexOf("layers") + 1);
  });
});
