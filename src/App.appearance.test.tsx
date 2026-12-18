import { afterEach, describe, expect, it, vi } from "vitest";
import { render, screen, waitFor, within, fireEvent } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import App from "./App";
import type { ThemeStore } from "./lib/theme";
import { THEME_KEY } from "./lib/theme";
import { WORKSPACE_KEY } from "./lib/workspace";

/** Appearance: mode, accent, density, corners, canvas background, component styles, and saved themes. */

vi.setConfig({ testTimeout: 30_000 });

const root = () => document.documentElement;
const cssVar = (name: string) => root().style.getPropertyValue(name);
const stored = () => JSON.parse(localStorage.getItem(THEME_KEY) ?? "null") as ThemeStore | null;

const menu = async (...path: string[]) => {
  for (const label of path) {
    const el = screen.queryByRole("menuitem", { name: label }) ?? screen.getByRole("menuitemcheckbox", { name: new RegExp(`^${label}( |$)`) });
    await userEvent.click(el);
  }
};

const open = async (tab?: string) => {
  await userEvent.click(screen.getByRole("button", { name: "Appearance" }));
  const dialog = await screen.findByRole("dialog", { name: "Appearance & workspace" });
  if (tab) await userEvent.click(within(dialog).getByRole("tab", { name: tab }));
  return dialog;
};
const pick = (dialog: HTMLElement, group: string, option: string) =>
  userEvent.click(within(within(dialog).getByRole("group", { name: group })).getByRole("button", { name: option }));
const slide = (dialog: HTMLElement, label: string, value: number) => fireEvent.change(within(dialog).getByLabelText(label), { target: { value: String(value) } });
const chip = (dialog: HTMLElement, name: string | RegExp) => within(within(dialog).getByRole("group", { name: "Themes" })).getByRole("button", { name });

afterEach(() => {
  localStorage.clear();
  vi.restoreAllMocks();
});

describe("the theme", () => {
  it("applies each setting to the page as it is chosen, and keeps it", async () => {
    render(<App />);
    expect(root().dataset).toMatchObject({ theme: "dark", contrast: "normal", density: "comfortable", canvas: "theme" });
    const dialog = await open();

    await pick(dialog, "Mode", "Light");
    expect(root().dataset.theme).toBe("light");
    await pick(dialog, "Mode", "High contrast");
    expect(root().dataset).toMatchObject({ theme: "dark", contrast: "more" });
    expect(cssVar("--focus-width")).toBe("3px");

    await userEvent.click(within(dialog).getByRole("button", { name: "Teal accent" }));
    expect(cssVar("--accent")).toBe("#2fb8a6");
    expect(within(dialog).getByRole("button", { name: "Teal accent" })).toHaveAttribute("aria-pressed", "true");

    await pick(dialog, "Density", "Compact");
    expect(root().dataset.density).toBe("compact");
    slide(dialog, "Corner radius", 12);
    expect(cssVar("--radius")).toBe("12px");

    await waitFor(() => expect(stored()?.appearance).toMatchObject({ mode: "contrast", accent: "teal", density: "compact", radius: 12 }));
  });

  it("sets what is behind the label: the theme's colour, a grey, or a checkerboard", async () => {
    render(<App />);
    const dialog = await open();
    expect(within(dialog).queryByLabelText("Shade")).toBeNull();
    await pick(dialog, "Background behind the label", "Shade");
    expect(root().dataset.canvas).toBe("shade");
    expect(cssVar("--canvas-bg")).toBe("#333333");
    slide(dialog, "Shade", 50);
    expect(cssVar("--canvas-bg")).toBe("#808080");
    await pick(dialog, "Common shades", "White");
    expect(cssVar("--canvas-bg")).toBe("#ffffff");
    await pick(dialog, "Background behind the label", "Checker");
    expect(root().dataset.canvas).toBe("checker");
    expect(cssVar("--canvas-bg")).toBe("");
    // The shade is remembered for next time.
    await pick(dialog, "Background behind the label", "Shade");
    expect(cssVar("--canvas-bg")).toBe("#ffffff");
  });

  it("takes a colour of the user's own, and says when it will be hard to see", async () => {
    render(<App />);
    const dialog = await open();
    fireEvent.change(within(dialog).getByLabelText("Custom accent colour"), { target: { value: "#1d2b8f" } });
    expect(cssVar("--accent")).toBe("#1d2b8f");
    expect(cssVar("--accent-text")).toBe("#ffffff");
    expect(within(dialog).getByRole("status")).toHaveTextContent(/faint against the dark panels/);
    // High contrast lightens it rather than leave it unreadable.
    await pick(dialog, "Mode", "High contrast");
    expect(cssVar("--accent")).not.toBe("#1d2b8f");
    expect(within(dialog).queryByRole("status")).toBeNull();
    expect(dialog).toHaveTextContent(/High contrast uses a lighter custom/);
    // On white the same colour is plain to see.
    await pick(dialog, "Mode", "Light");
    expect(cssVar("--accent")).toBe("#1d2b8f");
    expect(within(dialog).queryByRole("status")).toBeNull();
  });

  it("is still there after a reload", async () => {
    const first = render(<App />);
    const dialog = await open();
    await pick(dialog, "Mode", "Light");
    await pick(dialog, "Density", "Compact");
    await userEvent.click(within(dialog).getByRole("button", { name: "Rose accent" }));
    await waitFor(() => expect(stored()?.appearance.accent).toBe("rose"));
    first.unmount();
    root().removeAttribute("style");
    delete root().dataset.theme;
    delete root().dataset.density;

    render(<App />);
    expect(root().dataset).toMatchObject({ theme: "light", density: "compact" });
    expect(cssVar("--accent")).toBe("#f2708c");
  });

  it("brings the corners and canvas backdrop over from where they used to be kept", async () => {
    localStorage.setItem(THEME_KEY, JSON.stringify({ mode: "light", accent: "violet" }));
    localStorage.setItem(WORKSPACE_KEY, JSON.stringify({ mode: "all", corners: "round", canvasBackdrop: "checker" }));
    render(<App />);
    expect(root().dataset).toMatchObject({ theme: "light", canvas: "checker" });
    expect(cssVar("--radius")).toBe("12px");
    expect(cssVar("--accent")).toBe("#9b7cf6");
    await waitFor(() => expect(stored()?.appearance).toMatchObject({ mode: "light", accent: "violet", radius: 12, canvas: { style: "checker" } }));
  });

  it("switches between light and dark from the button in the bar", async () => {
    render(<App />);
    await userEvent.click(screen.getByRole("button", { name: "Switch to light" }));
    expect(root().dataset.theme).toBe("light");
    await userEvent.click(screen.getByRole("button", { name: "Switch to dark" }));
    expect(root().dataset.theme).toBe("dark");
  });
});

describe("components", () => {
  it("restyles the standard controls, each with a live sample", async () => {
    render(<App />);
    const dialog = await open("Components");
    const section = (name: string) => within(dialog).getByRole("region", { name });

    await pick(section("Buttons"), "Main button", "Outline");
    await pick(section("Buttons"), "Shape", "Pill");
    expect(root().dataset.button).toBe("outline");
    expect(cssVar("--btn-radius")).toBe("999px");
    expect(within(section("Buttons")).getByRole("button", { name: "Main" })).toHaveClass("ui-btn", "ui-btn-primary");

    await pick(section("Text fields & dropdowns"), "Style", "Underline");
    expect(root().dataset.field).toBe("underline");
    expect(within(section("Text fields & dropdowns")).getByLabelText("Text field")).toHaveClass("ui-field");

    await pick(section("Checkboxes & radio buttons"), "Size", "Large");
    await pick(section("Checkboxes & radio buttons"), "Checkbox shape", "Circle");
    await pick(section("Checkboxes & radio buttons"), "Chosen radio button", "Dot");
    expect(cssVar("--check-size")).toBe("17px");
    expect(cssVar("--check-radius")).toBe("50%");
    expect(root().dataset.radio).toBe("dot");
    // The samples can be tried.
    await userEvent.click(within(section("Checkboxes & radio buttons")).getByRole("checkbox", { name: "Not ticked" }));
    expect(within(section("Checkboxes & radio buttons")).getByRole("checkbox", { name: "Not ticked" })).toBeChecked();

    await pick(section("Switches"), "Shape", "Square");
    expect(cssVar("--switch-radius")).toBe("4px");
    await pick(section("Sliders"), "Handle", "Bar");
    await pick(section("Sliders"), "Track", "Thick");
    expect(root().dataset.slider).toBe("bar");
    expect(cssVar("--slider-track")).toBe("6px");
    await pick(section("Menus & chosen options"), "Highlight", "Soft");
    expect(root().dataset.highlight).toBe("soft");
    await pick(section("Keyboard focus"), "Ring thickness", "Thick");
    expect(cssVar("--focus-width")).toBe("3px");

    await waitFor(() =>
      expect(stored()?.appearance.components).toEqual({
        buttonStyle: "outline",
        buttonShape: "pill",
        fieldStyle: "underline",
        checkSize: "large",
        checkboxShape: "circle",
        radioStyle: "dot",
        switchShape: "square",
        sliderThumb: "bar",
        sliderTrack: "thick",
        highlight: "soft",
        focusRing: 3,
      })
    );
  });
});

describe("saved themes", () => {
  const save = async (dialog: HTMLElement, name: string) => {
    await userEvent.click(within(dialog).getByRole("button", { name: "Save as new theme…" }));
    await userEvent.type(within(dialog).getByLabelText("Name for the new theme"), name);
    await userEvent.click(within(dialog).getByRole("button", { name: "Save theme" }));
  };

  it("saves the look under a name, and switches between themes", async () => {
    render(<App />);
    const dialog = await open();
    expect(chip(dialog, "Dark")).toHaveAttribute("aria-pressed", "true");
    await userEvent.click(within(dialog).getByRole("button", { name: "Amber accent" }));
    await pick(dialog, "Density", "Compact");
    expect(chip(dialog, /^Dark \(changed\)/)).toHaveAttribute("aria-pressed", "true");

    await save(dialog, "Workshop");
    expect(chip(dialog, "Workshop")).toHaveAttribute("aria-pressed", "true");
    await waitFor(() => expect(stored()?.themes.map((t) => t.name)).toEqual(["Workshop"]));

    await userEvent.click(chip(dialog, "Light"));
    expect(root().dataset).toMatchObject({ theme: "light", density: "comfortable" });
    expect(cssVar("--accent")).toBe("#4f8ef7");
    await userEvent.click(chip(dialog, "Workshop"));
    expect(root().dataset).toMatchObject({ theme: "dark", density: "compact" });
    expect(cssVar("--accent")).toBe("#e0a33a");
  });

  it("refuses a name that is taken, and can be cancelled", async () => {
    render(<App />);
    const dialog = await open();
    await save(dialog, "light");
    expect(within(dialog).getByRole("alert")).toHaveTextContent(/“Light” is a built-in theme/);
    expect(stored()?.themes ?? []).toEqual([]);
    await userEvent.click(within(dialog).getByRole("button", { name: "Cancel" }));
    expect(within(dialog).queryByRole("alert")).toBeNull();
    expect(within(dialog).getByRole("button", { name: "Save as new theme…" })).toBeInTheDocument();
  });

  it("keeps changes to a saved theme only when asked, and can put it back", async () => {
    render(<App />);
    const dialog = await open();
    await save(dialog, "Mine");
    expect(within(dialog).getByRole("button", { name: "Save changes" })).toBeDisabled();

    slide(dialog, "Corner radius", 0);
    expect(chip(dialog, /^Mine \(changed\)/)).toBeInTheDocument();
    await userEvent.click(within(dialog).getByRole("button", { name: "Revert changes" }));
    expect(cssVar("--radius")).toBe("7px");
    expect(within(dialog).queryByRole("button", { name: "Revert changes" })).toBeNull();

    slide(dialog, "Corner radius", 0);
    await userEvent.click(within(dialog).getByRole("button", { name: "Save changes" }));
    await waitFor(() => expect(stored()?.themes[0].appearance.radius).toBe(0));
    // The footer's button does the same as Revert changes.
    slide(dialog, "Corner radius", 16);
    await userEvent.click(within(dialog).getByRole("button", { name: "Revert to “Mine”" }));
    expect(cssVar("--radius")).toBe("0px");
  });

  it("renames and deletes a saved theme, never a built-in one", async () => {
    render(<App />);
    const dialog = await open();
    expect(within(dialog).queryByRole("button", { name: "Rename…" })).toBeNull();
    expect(within(dialog).queryByRole("button", { name: "Delete" })).toBeNull();
    await userEvent.click(within(dialog).getByRole("button", { name: "Lime accent" }));
    await save(dialog, "Mine");

    await userEvent.click(within(dialog).getByRole("button", { name: "Rename…" }));
    const field = within(dialog).getByLabelText("Theme name");
    expect(field).toHaveValue("Mine");
    await userEvent.clear(field);
    await userEvent.type(field, "Bench{Enter}");
    expect(chip(dialog, "Bench")).toHaveAttribute("aria-pressed", "true");

    const confirm = vi.spyOn(window, "confirm").mockReturnValue(false);
    await userEvent.click(within(dialog).getByRole("button", { name: "Delete" }));
    expect(confirm).toHaveBeenCalledWith(expect.stringContaining("“Bench”"));
    expect(chip(dialog, "Bench")).toBeInTheDocument();
    confirm.mockReturnValue(true);
    await userEvent.click(within(dialog).getByRole("button", { name: "Delete" }));
    expect(within(within(dialog).getByRole("group", { name: "Themes" })).queryByRole("button", { name: "Bench" })).toBeNull();
    // The look stays; it is now a changed Dark.
    expect(cssVar("--accent")).toBe("#86bf3f");
    expect(chip(dialog, /^Dark \(changed\)/)).toHaveAttribute("aria-pressed", "true");
    await waitFor(() => expect(stored()?.themes).toEqual([]));
  });

  it("are in the Window menu too", async () => {
    localStorage.setItem(
      THEME_KEY,
      JSON.stringify({ appearance: { mode: "dark", accent: "blue" }, activeTheme: "dark", themes: [{ id: "user:p", name: "Paper", appearance: { mode: "light", accent: "teal", density: "compact" } }] })
    );
    render(<App />);
    await menu("Window", "Theme");
    expect(screen.getByRole("menuitemcheckbox", { name: /^Dark/ })).toHaveAttribute("aria-checked", "true");
    await userEvent.click(screen.getByRole("menuitemcheckbox", { name: /^Paper/ }));
    expect(root().dataset).toMatchObject({ theme: "light", density: "compact" });
    expect(cssVar("--accent")).toBe("#2fb8a6");
    await waitFor(() => expect(stored()?.activeTheme).toBe("user:p"));
  });
});

describe("the workspace's settings", () => {
  it("are on their own tab, and Reset workspace leaves the appearance alone", async () => {
    render(<App />);
    const dialog = await open();
    await pick(dialog, "Mode", "Light");
    await userEvent.click(within(dialog).getByRole("tab", { name: "Workspace" }));
    expect(within(dialog).getByRole("tab", { name: "Workspace" })).toHaveAttribute("aria-selected", "true");
    await userEvent.click(within(dialog).getByRole("switch", { name: "Status bar" }));
    await userEvent.click(within(dialog).getByRole("button", { name: "Reset workspace" }));
    expect(within(dialog).getByRole("switch", { name: "Status bar" })).toHaveAttribute("aria-checked", "true");
    expect(root().dataset.theme).toBe("light");
  });
});
