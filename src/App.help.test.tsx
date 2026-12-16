import { describe, expect, it } from "vitest";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import App from "./App";
import { HELP_KEY } from "./lib/help/prefs";
import { SHORTCUTS_KEY } from "./lib/shortcuts";

/**
 * The help: the tour (offered once to a new user, from the Help menu for
 * anyone), the tooltips, and the help index. A user who knows the app —
 * every test here unless it says otherwise, as the test set-up leaves the
 * editor's own settings behind — is never offered anything.
 */

const entry = async (name: string | RegExp) => {
  const matches = () =>
    Array.from(document.querySelectorAll<HTMLElement>('[role^="menuitem"]')).filter((e) =>
      typeof name === "string" ? (e.textContent ?? "").startsWith(name) : name.test(e.textContent ?? "")
    );
  await waitFor(() => expect(matches().length).toBeGreaterThan(0));
  return matches().at(-1)!;
};
const menu = async (top: string, ...path: (string | RegExp)[]) => {
  await userEvent.click(screen.getByRole("menuitem", { name: top }));
  for (const item of path) await userEvent.click(await entry(item));
};

const callout = () => screen.getByRole("dialog");
const stepTitle = () => within(callout()).getByRole("heading").textContent;
const next = () => userEvent.click(within(callout()).getByRole("button", { name: /^(Next|Done)$/ }));
const helpPrefs = () => JSON.parse(localStorage.getItem(HELP_KEY) ?? "null");
const seedNewUser = () => localStorage.setItem(HELP_KEY, JSON.stringify({ version: 1, aids: true, invited: false, toured: false, firstRun: true }));
const tip = async (el: HTMLElement) => {
  fireEvent.pointerOver(el);
  return screen.findByRole("tooltip");
};

describe("the tour", { timeout: 20_000 }, () => {
  it("is not offered to someone who already used the editor", async () => {
    render(<App />);
    await screen.findByRole("menuitem", { name: "Help" });
    expect(screen.queryByRole("complementary", { name: "Getting started" })).toBeNull();
    expect(helpPrefs()).toMatchObject({ invited: true, aids: false, firstRun: false });
  });

  it("is offered to a new user once, in a corner, and never again", async () => {
    seedNewUser();
    const { unmount } = render(<App />);
    const card = await screen.findByRole("complementary", { name: "Getting started" });
    // It waits to be asked: the editor stays usable, nothing is dimmed.
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(helpPrefs().invited).toBe(true);
    await userEvent.click(within(card).getByRole("button", { name: "No thanks" }));
    expect(screen.queryByRole("complementary", { name: "Getting started" })).toBeNull();

    unmount();
    render(<App />);
    await screen.findByRole("menuitem", { name: "Help" });
    expect(screen.queryByRole("complementary", { name: "Getting started" })).toBeNull();
  });

  it("starts from the card, walks the toolbar, options, canvas, layers and print run, and is remembered as done", async () => {
    seedNewUser();
    render(<App />);
    const card = await screen.findByRole("complementary", { name: "Getting started" });
    await userEvent.click(within(card).getByRole("button", { name: "Show me around" }));

    const seen: (string | null)[] = [stepTitle()];
    expect(within(callout()).getByText("Step 1 of 7")).toBeInTheDocument();
    for (let i = 0; i < 6; i += 1) {
      await next();
      seen.push(stepTitle());
    }
    expect(seen).toEqual(["A quick look around", "Tools", "Tool options", "Canvas", "Layers", "Print run", "Help when you want it"]);
    expect(within(callout()).getByRole("button", { name: "Done" })).toBeInTheDocument();
    await next();
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(helpPrefs().toured).toBe(true);
  });

  it("runs again from the Help menu, steps back and forth with the keys, and Esc leaves it", async () => {
    render(<App />);
    await menu("Help", "Take the tour");
    expect(stepTitle()).toBe("A quick look around");
    await userEvent.keyboard("{ArrowRight}");
    expect(stepTitle()).toBe("Tools");
    // The tour has the keyboard: the editor's own keys do nothing meanwhile.
    await userEvent.keyboard("b");
    expect(screen.getByRole("button", { name: "Brush tool" })).toHaveAttribute("aria-pressed", "false");
    await userEvent.keyboard("{ArrowLeft}");
    expect(stepTitle()).toBe("A quick look around");
    await userEvent.keyboard("{Escape}");
    expect(screen.queryByRole("dialog")).toBeNull();
    // Skipped, not finished.
    expect(helpPrefs().toured).toBe(false);

    await menu("Help", "Take the tour");
    await userEvent.click(within(callout()).getByRole("button", { name: "Skip tour" }));
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("opens a closed panel to point at it, and closes it again afterwards", async () => {
    render(<App />);
    await menu("Window", "Print run");
    expect(document.querySelector('[data-panel="print"]')).toBeNull();

    await menu("Help", "Take the tour");
    while (stepTitle() !== "Print run") await next();
    expect(document.querySelector('[data-panel="print"]')).not.toBeNull();
    await userEvent.keyboard("{Escape}");
    await waitFor(() => expect(document.querySelector('[data-panel="print"]')).toBeNull());
  });

  it("leaves out an area that is hidden, like the tool strip", async () => {
    render(<App />);
    await userEvent.click(screen.getByRole("menuitem", { name: "Window" }));
    await userEvent.click(screen.getByRole("menuitemcheckbox", { name: "Tools" }));
    await menu("Help", "Take the tour");
    expect(within(callout()).getByText("Step 1 of 6")).toBeInTheDocument();
    await next();
    expect(stepTitle()).toBe("Tool options");
  });
});

describe("tooltips", { timeout: 20_000 }, () => {
  it("give a standard user a tool's name and key, and nothing more", async () => {
    render(<App />);
    const t = await tip(screen.getByRole("button", { name: "Brush tool" }));
    expect(t).toHaveTextContent(/^Brush toolB$/);
    expect(screen.getByRole("button", { name: "Brush tool" })).toHaveAttribute("aria-describedby", "help-tip");
  });

  it("also say what it does with the learning aids on, from Help ▸ Explain controls in tooltips", async () => {
    render(<App />);
    await menu("Help", "Explain controls in tooltips");
    expect(helpPrefs().aids).toBe(true);
    const t = await tip(screen.getByRole("button", { name: "Brush tool" }));
    expect(t).toHaveTextContent("Paint on a pixel layer");
    fireEvent.pointerDown(document.body);
    expect(screen.queryByRole("tooltip")).toBeNull();

    await userEvent.click(screen.getByRole("menuitem", { name: "Help" }));
    expect(await entry("Explain controls in tooltips")).toHaveAttribute("aria-checked", "true");
  });

  it("show at once for a control reached with Tab, but not for focus the editor moved itself", async () => {
    render(<App />);
    const brush = screen.getByRole("button", { name: "Brush tool" });
    // Focus put back by a dialog closing, say: no tooltip.
    brush.focus();
    await new Promise((r) => setTimeout(r, 600));
    expect(screen.queryByRole("tooltip")).toBeNull();
    brush.blur();
    fireEvent.keyDown(document.body, { key: "Tab", code: "Tab" });
    brush.focus();
    expect(await screen.findByRole("tooltip", {}, { timeout: 300 })).toHaveTextContent(/^Brush tool/);
  });

  it("show the user's own keys on the buttons that had them written in", async () => {
    localStorage.setItem(SHORTCUTS_KEY, JSON.stringify({ version: 1, overrides: { "edit.swapColors": ["Alt+X"], "view.fit": ["Mod+9"] } }));
    render(<App />);
    expect(await tip(screen.getByRole("button", { name: "Swap colours" }))).toHaveTextContent("Alt+X");
    fireEvent.pointerDown(document.body);
    expect(await tip(screen.getByRole("button", { name: "Undo" }))).toHaveTextContent("Ctrl+Z");
    fireEvent.pointerDown(document.body);
    const fit = screen.getAllByRole("button", { name: "Fit" }).find((b) => b.dataset.help === "action:view.fit")!;
    expect(await tip(fit)).toHaveTextContent("Ctrl+9");
  });
});

describe("the help index", { timeout: 20_000 }, () => {
  const index = () => screen.getByRole("dialog", { name: "Help index" });
  const search = () => within(index()).getByRole("combobox", { name: "Search help" });

  it("opens with F1 and from the Help menu, on the topics", async () => {
    render(<App />);
    await screen.findByRole("menuitem", { name: "Help" });
    fireEvent.keyDown(document.body, { key: "F1", code: "F1" });
    expect(await screen.findByRole("dialog", { name: "Help index" })).toBeInTheDocument();
    expect(within(index()).getAllByRole("option").length).toBeGreaterThan(5);
    expect(within(index()).getByRole("option", { name: /Print runs and the print sheet/ })).toBeInTheDocument();
    await userEvent.keyboard("{Escape}");
    await menu("Help", "Help index…");
    expect(index()).toBeInTheDocument();
  });

  it("finds a menu command with its path and the user's key, and runs it", async () => {
    localStorage.setItem(SHORTCUTS_KEY, JSON.stringify({ version: 1, overrides: { "view.grid": ["Mod+K"] } }));
    render(<App />);
    await menu("Help", "Help index…");
    await waitFor(() => expect(search()).toHaveFocus());
    await userEvent.type(search(), "feather");
    expect(within(index()).getAllByRole("option")[0]).toHaveTextContent(/Feather….*Select ▸ Modify.*Shift\+F6/);

    await userEvent.clear(search());
    await userEvent.type(search(), "grid");
    const grid = within(index()).getAllByRole("option").find((o) => /^CommandGrid/.test(o.textContent ?? ""))!;
    expect(grid).toHaveTextContent("Ctrl+K");
  });

  it("picks a tool with Enter", async () => {
    render(<App />);
    await menu("Help", "Help index…");
    await userEvent.type(search(), "brush tool{Enter}");
    expect(screen.queryByRole("dialog", { name: "Help index" })).toBeNull();
    expect(screen.getByRole("button", { name: "Brush tool" })).toHaveAttribute("aria-pressed", "true");
  });

  it("finds what a key does, typed as the key", async () => {
    render(<App />);
    await menu("Help", "Help index…");
    await userEvent.type(search(), "ctrl+shift+e");
    expect(within(index()).getAllByRole("option")[0]).toHaveTextContent("Export image or PDF");
  });

  it("lights up the area a topic is about", async () => {
    render(<App />);
    await menu("Help", "Help index…");
    await userEvent.type(search(), "layers panel");
    expect(within(index()).getAllByRole("option")[0]).toHaveTextContent(/^TopicLayers/);
    await userEvent.keyboard("{Enter}");
    expect(stepTitle()).toBe("Layers");
    // One area on its own: no counter, and one button.
    expect(within(callout()).queryByText(/Step \d/)).toBeNull();
    await userEvent.click(within(callout()).getByRole("button", { name: "Got it" }));
    expect(screen.queryByRole("dialog")).toBeNull();
  });
});
