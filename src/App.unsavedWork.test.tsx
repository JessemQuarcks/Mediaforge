import { describe, expect, it } from "vitest";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import App from "./App";
import { STORAGE_KEY } from "./lib/storage";
import { PX_PER_MM } from "./lib/units";
import type { AppState, LabelDesign, ShapeElement } from "./types";

/**
 * Warned before losing work — and only then. The editor keeps every change in
 * the browser by itself, and a closed tab's design stays in the library, so
 * closing a tab or reloading asks only while something exists nowhere else:
 * an edit still in progress, not yet applied.
 */

const box = (id: string, name: string, x: number, y: number, width: number, height: number): ShapeElement => ({
  id, type: "shape", name, x, y, width, height, rotation: 0, visible: true, fill: "#cccccc",
  border: { style: "none", width: 0, color: "#000000", radius: 0 },
});
const design = (id: string, name: string, elements: ShapeElement[]): LabelDesign => ({
  id, name, width: 100, height: 50, unit: "mm", background: "#ffffff",
  border: { style: "none", width: 0, color: "#000000", radius: 0 }, fonts: [], elements,
});

const saved = () => JSON.parse(localStorage.getItem(STORAGE_KEY) ?? "null") as AppState | null;
const savedBadge = () => saved()?.designs.find((d) => d.id === "d1")?.elements.find((e) => e.name === "Badge");

const mm = (v: number) => v * PX_PER_MM;
const hit = (name: string) => screen.getByRole("button", { name: `Select ${name}` });
const tabs = () => within(screen.getByRole("tablist", { name: "Open designs" })).getAllByRole("tab").map((t) => t.textContent);
const closeTab = (name: string) => userEvent.click(screen.getByRole("button", { name: `Close ${name} tab` }));
const asked = () => screen.queryByRole("dialog", { name: /^Close “/ });
const drag = (target: Element, from: { x: number; y: number }, to: { x: number; y: number }) => {
  fireEvent.pointerDown(target, { clientX: mm(from.x), clientY: mm(from.y) });
  fireEvent.pointerMove(window, { clientX: mm(to.x), clientY: mm(to.y) });
  fireEvent.pointerUp(window);
};
/** Whether the page asks before going (a reload, or the window closing). */
const leavingAsks = () => {
  const event = new Event("beforeunload", { cancelable: true });
  window.dispatchEvent(event);
  return event.defaultPrevented;
};

/** Two designs open in tabs, "Jar" in front (1 mm = PX_PER_MM px). */
const start = async () => {
  const state: AppState = {
    version: 1,
    designs: [design("d1", "Jar", [box("back", "Back", 0, 0, 100, 50), box("badge", "Badge", 30, 10, 40, 10)]), design("d2", "Bottle", [])],
    activeId: "d1",
    print: { startNumber: 1, count: 1, gap: 4 },
  };
  localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
  render(<App />);
  await userEvent.keyboard("{Control>}1{/Control}");
  expect(tabs()).toEqual(["Jar", "Bottle"]);
};

/** Free Transform on the badge, widened by 10 mm and not applied. */
const transformBadge = async () => {
  await userEvent.click(hit("Badge"));
  await userEvent.keyboard("{Control>}t{/Control}");
  drag(screen.getByRole("button", { name: "Transform handle (e)" }), { x: 0, y: 0 }, { x: 10, y: 0 });
};

describe("closing a tab", () => {
  it("just closes when nothing would be lost: the design stays saved", async () => {
    await start();
    await closeTab("Jar");
    expect(asked()).toBeNull();
    expect(tabs()).toEqual(["Bottle"]);
  });

  it("doesn't ask over a Free Transform that hasn't moved anything", async () => {
    await start();
    await userEvent.click(hit("Badge"));
    await userEvent.keyboard("{Control>}t{/Control}");
    await closeTab("Jar");
    expect(asked()).toBeNull();
    expect(tabs()).toEqual(["Bottle"]);
  });

  it("asks before throwing away a Free Transform in progress, and Keep editing keeps it", async () => {
    await start();
    await transformBadge();
    await closeTab("Jar");
    const dialog = asked()!;
    expect(dialog).toHaveAccessibleName("Close “Jar”?");
    expect(within(within(dialog).getByRole("list", { name: "Would be lost" })).getAllByRole("listitem").map((li) => li.textContent)).toEqual([
      "A Free Transform not yet applied",
    ]);
    expect(dialog).toHaveTextContent("The design itself stays saved");

    await userEvent.click(within(dialog).getByRole("button", { name: "Keep editing" }));
    expect(asked()).toBeNull();
    expect(tabs()).toEqual(["Jar", "Bottle"]);
    // Still there, still to be applied.
    expect(screen.getByRole("group", { name: "Free transform" })).toBeInTheDocument();
    await userEvent.keyboard("{Enter}");
    await waitFor(() => expect(savedBadge()?.width).toBeCloseTo(50));
  });

  it("keeps editing on Esc, too: only the one button discards", async () => {
    await start();
    await transformBadge();
    await closeTab("Jar");
    await userEvent.keyboard("{Escape}");
    expect(asked()).toBeNull();
    expect(tabs()).toEqual(["Jar", "Bottle"]);
  });

  it("closes, dropping the transform but not the design, on Discard and close", async () => {
    await start();
    await transformBadge();
    await closeTab("Jar");
    await userEvent.click(within(asked()!).getByRole("button", { name: "Discard and close" }));
    expect(tabs()).toEqual(["Bottle"]);
    expect(savedBadge()?.width).toBe(40);
    expect(saved()?.designs.map((d) => d.name)).toContain("Jar");
  });

  it("asks only about the tab being closed", async () => {
    await start();
    await transformBadge();
    await closeTab("Bottle");
    expect(asked()).toBeNull();
    expect(tabs()).toEqual(["Jar"]);
  });

  it("asks from File ▸ Close tab as well", async () => {
    await start();
    await transformBadge();
    await userEvent.click(screen.getByRole("menuitem", { name: "File" }));
    await userEvent.click(screen.getByRole("menuitem", { name: "Close tab" }));
    expect(asked()).toHaveAccessibleName("Close “Jar”?");
  });
});

describe("reloading or closing the window", () => {
  it("doesn't ask when every change is already kept", async () => {
    await start();
    await userEvent.click(hit("Badge"));
    expect(leavingAsks()).toBe(false);
  });

  it("asks while a Free Transform is in progress, and stops once it is applied or cancelled", async () => {
    await start();
    await transformBadge();
    expect(leavingAsks()).toBe(true);
    await userEvent.keyboard("{Enter}");
    expect(leavingAsks()).toBe(false);

    await transformBadge();
    expect(leavingAsks()).toBe(true);
    await userEvent.keyboard("{Escape}");
    expect(leavingAsks()).toBe(false);
  });
});

describe("a filter dialog", () => {
  const menu = async (...path: string[]) => {
    for (const label of path) await userEvent.click(screen.getByRole("menuitem", { name: label }));
  };

  it("counts as unsaved only once its settings change, and not after Cancel", async () => {
    await start();
    await userEvent.click(within(screen.getByRole("list", { name: "Layers" })).getByRole("button", { name: "Badge" }));
    await menu("Layer", "Smart Objects", "Convert to Smart Object");
    await waitFor(() => expect(savedBadge()?.type).toBe("smart"));
    await menu("Filter", "Sharpen", "Smart Sharpen…");
    const dialog = await screen.findByRole("dialog", { name: "Smart Sharpen" });
    // Just opened: nothing to lose.
    expect(leavingAsks()).toBe(false);
    fireEvent.change(within(dialog).getByRole("slider", { name: "Reduce Light Halos" }), { target: { value: "55" } });
    expect(leavingAsks()).toBe(true);
    // Back where it started: nothing to lose again.
    fireEvent.change(within(dialog).getByRole("slider", { name: "Reduce Light Halos" }), { target: { value: "0" } });
    expect(leavingAsks()).toBe(false);
    fireEvent.change(within(dialog).getByRole("slider", { name: "Reduce Light Halos" }), { target: { value: "55" } });
    await userEvent.click(within(dialog).getByRole("button", { name: "Cancel" }));
    expect(leavingAsks()).toBe(false);
  });
});
