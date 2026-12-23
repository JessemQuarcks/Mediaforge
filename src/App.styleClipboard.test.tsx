import { describe, expect, it } from "vitest";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import App from "./App";
import { STORAGE_KEY } from "./lib/storage";
import { defaultStyle } from "./lib/layerStyle";
import type { AppState, LabelElement, LayerStyle } from "./types";

/**
 * Copy, Paste and Clear Layer Style, in the running app: from a layer's
 * right-click menu and Layer ▸ Layer Style, onto one layer or several, and
 * by dragging in the Layers panel — Alt-drag to copy, the fx badge to move.
 */

const STYLE: LayerStyle = {
  blendMode: "multiply",
  fillOpacity: 80,
  dropShadow: defaultStyle("dropShadow"),
  colorOverlay: { ...defaultStyle("colorOverlay"), color: "#e11d48" },
  strokes: [
    { ...defaultStyle("stroke"), size: 0.8, color: "#1d4ed8" },
    { ...defaultStyle("stroke"), size: 1.6, color: "#facc15" },
  ],
  outerGlow: { ...defaultStyle("outerGlow"), enabled: false },
};

const shape = (id: string, name: string, extra: Partial<LabelElement> = {}): LabelElement =>
  ({ id, type: "shape", name, x: 0, y: 0, width: 20, height: 10, rotation: 0, visible: true, fill: "#cccccc", border: { style: "none", width: 0, color: "#000000", radius: 0 }, ...extra }) as LabelElement;

/** Bottom to top: Card, Box, Badge, a brightness adjustment, and Title — the one with a style. */
const start = () => {
  const elements = [
    shape("card", "Card"),
    shape("box", "Box"),
    shape("badge", "Badge", { opacity: 40, layerStyle: { innerGlow: defaultStyle("innerGlow") } }),
    { id: "adj", type: "adjustment", name: "Brighten", x: 0, y: 0, width: 100, height: 50, rotation: 0, visible: true, adjustment: { kind: "brightnessContrast", brightness: 10, contrast: 0, legacy: false } } as LabelElement,
    shape("title", "Title", { opacity: 70, layerStyle: STYLE }),
  ];
  const state: AppState = { version: 1, designs: [{ id: "d1", name: "Jar", width: 100, height: 50, unit: "mm", background: "#ffffff", border: { style: "none", width: 0, color: "#000000", radius: 0 }, fonts: [], elements }], activeId: "d1", print: { startNumber: 1, count: 1, gap: 4 } };
  localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
  render(<App />);
};

const saved = (name: string) => (JSON.parse(localStorage.getItem(STORAGE_KEY)!) as AppState).designs[0].elements.find((e) => e.name === name)!;
const styleOf = (name: string) => ({ opacity: saved(name).opacity ?? 100, layerStyle: saved(name).layerStyle });
const TITLE = { opacity: 70, layerStyle: STYLE };
const PLAIN = { opacity: 100, layerStyle: undefined };
const order = () => (JSON.parse(localStorage.getItem(STORAGE_KEY)!) as AppState).designs[0].elements.map((e) => e.name);

const layers = () => screen.getByRole("list", { name: "Layers" });
const row = (name: string) => within(layers()).getByRole("button", { name });
const rowBox = (name: string) => row(name).closest("[data-row-id]") as HTMLElement;
const toasts = () => [...document.querySelectorAll<HTMLElement>(".app-toast")].map((t) => t.querySelector('[role="status"], [role="alert"]')?.textContent);

/** Right-click a row; the menu's style entries, "(off)" when disabled. */
const rightClick = async (name: string) => {
  fireEvent.contextMenu(rowBox(name));
  await screen.findByRole("menuitem", { name: /^Copy Layer Style/ });
};
const styleItems = () =>
  screen.getAllByRole("menuitem").filter((m) => /Layer Style/.test(m.textContent ?? "") && !/^Layer Style$/.test(m.textContent ?? "")).map((m) => `${m.textContent}${m.getAttribute("aria-disabled") === "true" ? " (off)" : ""}`);
const choose = (label: RegExp) => userEvent.click(screen.getByRole("menuitem", { name: label }));

/** A drag event carrying `altKey` (jsdom's drag events don't keep it). */
const fireDrag = (type: "dragStart" | "dragEnter" | "dragOver" | "drop" | "dragEnd", target: Element, altKey = false) => {
  const event = new MouseEvent(type.toLowerCase(), { bubbles: true, cancelable: true, altKey, clientY: 0 });
  Object.defineProperty(event, "dataTransfer", { value: { setData: () => {}, getData: () => "", types: [], effectAllowed: "all", dropEffect: "none" } });
  fireEvent(target, event);
  return event;
};
const badge = (name: string) => rowBox(name).querySelector<HTMLElement>("[data-style-badge]");
const hint = () => document.querySelector<HTMLElement>("[data-style-drop]");

describe("the right-click menu", () => {
  it("copies a layer's whole style and pastes it onto another", async () => {
    start();
    await userEvent.click(row("Title"));
    await rightClick("Title");
    expect(styleItems()).toEqual(["Copy Layer Style", "Paste Layer Style (off)", "Clear Layer Style"]);
    await choose(/^Copy Layer Style/);
    expect(toasts()).toContain("Copied the layer style of “Title”. Right-click another layer to paste it.");

    await userEvent.click(row("Card"));
    await rightClick("Card");
    // Card has nothing to copy or clear; there is a style to paste, and the menu says whose.
    expect(styleItems()).toEqual(["Copy Layer Style (off)", "Paste Layer Style (from “Title”)", "Clear Layer Style (off)"]);
    await choose(/^Paste Layer Style/);
    await waitFor(() => expect(styleOf("Card")).toEqual(TITLE));
    expect(toasts()).toContain("Pasted the layer style onto “Card”.");
    // The source is untouched.
    expect(styleOf("Title")).toEqual(TITLE);
  });

  it("pastes onto every selected layer at once, replacing their own styles, as one undo step", async () => {
    start();
    await userEvent.click(row("Title"));
    await rightClick("Title");
    await choose(/^Copy Layer Style/);

    await userEvent.click(row("Card"));
    fireEvent.click(row("Box"), { ctrlKey: true });
    fireEvent.click(row("Badge"), { ctrlKey: true });
    await rightClick("Badge");
    expect(styleItems()).toContain("Paste Layer Style (from “Title”)");
    await choose(/^Paste Layer Style/);
    await waitFor(() => expect(styleOf("Badge")).toEqual(TITLE));
    expect(styleOf("Box")).toEqual(TITLE);
    expect(styleOf("Card")).toEqual(TITLE);
    expect(toasts()).toContain("Pasted the layer style onto 3 layers.");

    await userEvent.keyboard("{Control>}z{/Control}");
    await waitFor(() => expect(styleOf("Card")).toEqual(PLAIN));
    expect(styleOf("Box")).toEqual(PLAIN);
    // Badge has its own style back.
    expect(styleOf("Badge")).toEqual({ opacity: 40, layerStyle: { innerGlow: defaultStyle("innerGlow") } });
  });

  it("gives an adjustment layer only the blend mode and opacity", async () => {
    start();
    await userEvent.click(row("Title"));
    await rightClick("Title");
    await choose(/^Copy Layer Style/);
    await userEvent.click(row("Brighten"));
    await rightClick("Brighten");
    await choose(/^Paste Layer Style/);
    await waitFor(() => expect(styleOf("Brighten")).toEqual({ opacity: 70, layerStyle: { blendMode: "multiply" } }));
  });

  it("clears the style of every selected layer, leaving them plain", async () => {
    start();
    await userEvent.click(row("Title"));
    fireEvent.click(row("Badge"), { ctrlKey: true });
    await rightClick("Badge");
    expect(styleItems()).toContain("Clear Layer Style");
    await choose(/^Clear Layer Style/);
    await waitFor(() => expect(styleOf("Title")).toEqual(PLAIN));
    expect(styleOf("Badge")).toEqual(PLAIN);
    expect(toasts()).toContain("Cleared the layer style of 2 layers.");
    // Nothing left to clear (or copy).
    await rightClick("Badge");
    expect(styleItems()).toEqual(["Copy Layer Style (off)", "Paste Layer Style (off)", "Clear Layer Style (off)"]);
  });

  it("says so, and adds no undo step, when the layer already has that style", async () => {
    start();
    await userEvent.click(row("Title"));
    await rightClick("Title");
    await choose(/^Copy Layer Style/);
    await rightClick("Title");
    await choose(/^Paste Layer Style/);
    expect(toasts()).toContain("“Title” already has that style.");
  });
});

describe("Layer ▸ Layer Style", () => {
  it("has Copy, Paste and Clear Layer Style too", async () => {
    start();
    await userEvent.click(row("Title"));
    await userEvent.click(screen.getByRole("menuitem", { name: "Layer" }));
    await userEvent.click(screen.getByRole("menuitem", { name: "Layer Style" }));
    await choose(/^Copy Layer Style/);
    await userEvent.click(row("Box"));
    await userEvent.click(screen.getByRole("menuitem", { name: "Layer" }));
    await userEvent.click(screen.getByRole("menuitem", { name: "Layer Style" }));
    await choose(/^Paste Layer Style \(from “Title”\)/);
    await waitFor(() => expect(styleOf("Box")).toEqual(TITLE));
  });
});

describe("dragging in the Layers panel", () => {
  it("copies a style when a layer is Alt-dragged onto another, without moving the layer", async () => {
    start();
    await userEvent.click(row("Title"));
    fireDrag("dragStart", rowBox("Title"), true);
    const over = fireDrag("dragOver", rowBox("Card"), true);
    expect(over.defaultPrevented).toBe(true);
    expect(hint()).toHaveTextContent("Copy style here");
    expect(hint()?.closest("[data-row-id]")).toBe(rowBox("Card"));
    // No insertion line: this drop restyles, it doesn't reorder.
    expect(document.querySelector(".drop-line")).toBeNull();
    fireDrag("drop", rowBox("Card"), true);
    await waitFor(() => expect(styleOf("Card")).toEqual(TITLE));
    expect(styleOf("Title")).toEqual(TITLE);
    expect(order()).toEqual(["Card", "Box", "Badge", "Brighten", "Title"]);
    expect(hint()).toBeNull();
    expect(toasts()).toContain("Copied the style of “Title” onto “Card”.");
  });

  it("copies when Alt is pressed partway through the drag, too", async () => {
    start();
    await userEvent.click(row("Title"));
    fireDrag("dragStart", rowBox("Title"));
    fireDrag("dragOver", rowBox("Card"), true);
    fireDrag("drop", rowBox("Card"), true);
    await waitFor(() => expect(styleOf("Card")).toEqual(TITLE));
  });

  it("still reorders without Alt, and when the layer dragged has no style", async () => {
    start();
    await userEvent.click(row("Card"));
    fireDrag("dragStart", rowBox("Card"), true);
    fireDrag("dragOver", rowBox("Box"), true);
    expect(hint()).toBeNull();
    fireDrag("drop", rowBox("Box"), true);
    await waitFor(() => expect(order()).toEqual(["Box", "Card", "Badge", "Brighten", "Title"]));
    expect(styleOf("Box")).toEqual(PLAIN);
  });

  it("moves the style when the fx badge is dragged onto another layer, and copies it with Alt", async () => {
    start();
    expect(badge("Title")).toHaveAttribute("draggable", "true");
    fireDrag("dragStart", badge("Title")!);
    fireDrag("dragOver", rowBox("Box"));
    expect(hint()).toHaveTextContent("Move style here");
    fireDrag("drop", rowBox("Box"));
    await waitFor(() => expect(styleOf("Box")).toEqual(TITLE));
    expect(styleOf("Title")).toEqual(PLAIN);
    expect(order()).toEqual(["Card", "Box", "Badge", "Brighten", "Title"]);
    expect(toasts()).toContain("Moved the style of “Title” onto “Box”.");

    fireDrag("dragStart", badge("Box")!, true);
    fireDrag("dragOver", rowBox("Card"), true);
    expect(hint()).toHaveTextContent("Copy style here");
    fireDrag("drop", rowBox("Card"), true);
    await waitFor(() => expect(styleOf("Card")).toEqual(TITLE));
    expect(styleOf("Box")).toEqual(TITLE);

    // Each drag is its own undo step.
    await userEvent.keyboard("{Control>}z{/Control}");
    await waitFor(() => expect(styleOf("Card")).toEqual(PLAIN));
    expect(styleOf("Box")).toEqual(TITLE);
  });

  it("doesn't drop a style on the layer it came from", async () => {
    start();
    fireDrag("dragStart", badge("Title")!);
    const over = fireDrag("dragOver", rowBox("Title"));
    expect(over.defaultPrevented).toBe(false);
    expect(hint()).toBeNull();
    fireDrag("drop", rowBox("Title"));
    fireDrag("dragEnd", badge("Title")!);
    expect(styleOf("Title")).toEqual(TITLE);
  });

  it("works in a filtered Layers panel, where rows don't reorder", async () => {
    start();
    await userEvent.click(screen.getByRole("button", { name: "Shapes" }));
    fireDrag("dragStart", badge("Title")!, true);
    fireDrag("dragOver", rowBox("Card"), true);
    fireDrag("drop", rowBox("Card"), true);
    await waitFor(() => expect(styleOf("Card")).toEqual(TITLE));
  });
});
