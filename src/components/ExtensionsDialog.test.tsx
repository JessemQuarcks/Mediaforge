import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import ExtensionsDialog from "./ExtensionsDialog";
import { ExtensionOptions } from "./ExtensionOptions";
import { LIMITS } from "../lib/extensions/host";
import { getExtensions, installExtension, resetExtensions, runExtensionFilter } from "../lib/extensions/manager";
import { setSpawner } from "../lib/extensions/sandbox";
import { INVERT_KIT, filterExtension } from "../test/extensionSamples";
import { inlineSpawner, killSandboxes, liveSandboxes, threadSpawner } from "../test/extensionSandbox";

const file = (name: string, source: string) => new File([source], name, { type: "text/javascript" });
const open = () => {
  const notify = vi.fn();
  const onClose = vi.fn();
  render(<ExtensionsDialog notify={notify} onClose={onClose} />);
  return { notify, onClose };
};
const add = (f: File) => userEvent.upload(screen.getByLabelText("Extension file"), f);
const row = (id: string) => document.querySelector(`[data-extension="${id}"]`) as HTMLElement;
const status = (id: string) => within(row(id)).getByTestId("extension-status").textContent;

const limits = { ...LIMITS };
beforeEach(() => setSpawner(inlineSpawner));
afterEach(() => {
  resetExtensions();
  killSandboxes();
  setSpawner(null);
  Object.assign(LIMITS, limits);
  vi.restoreAllMocks();
});

describe("the Extensions dialog", () => {
  it("starts empty, and says what an extension is and which API this editor provides", () => {
    open();
    expect(screen.getByText(/Each runs walled off in a sandbox of its own/)).toHaveTextContent("extension API version 1");
    expect(screen.getByText("No extensions yet. Add one from its .js file.")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Switch all off" })).not.toBeInTheDocument();
  });

  it("adds an extension from its file and shows what it provides and that it is running", async () => {
    const { notify } = open();
    await add(file("invert-kit.js", INVERT_KIT));
    await waitFor(() => expect(status("test.invert")).toBe("Running"));
    const kit = within(row("test.invert"));
    expect(kit.getByText("Invert kit")).toBeInTheDocument();
    expect(kit.getByText("1.2.0 · by Tests")).toBeInTheDocument();
    expect(kit.getByText("Inverts things.")).toBeInTheDocument();
    expect(kit.getByText("Filters: Invert, Glow, Flip.")).toBeInTheDocument();
    expect(kit.getByText("Tools: Stamp.")).toBeInTheDocument();
    expect(kit.getByText("invert-kit.js · API 1")).toBeInTheDocument();
    expect(kit.getByRole("switch", { name: "Invert kit on" })).toHaveAttribute("aria-checked", "true");
    expect(notify).toHaveBeenCalledWith("info", "Added the extension “Invert kit” 1.2.0.");
  });

  it("adds nothing from a file that doesn't load, and says what is wrong with it", async () => {
    open();
    await add(file("broken.js", "labelStudio.register({ api: 9, id: 'x', filters: [{ id: 'f', apply() {} }] })"));
    expect(await screen.findByRole("alert")).toHaveTextContent("broken.js: It was written for extension API version 9; this version of the editor provides 1, 2.");
    expect(screen.queryByRole("list", { name: "Installed extensions" })).not.toBeInTheDocument();
    await add(file("empty.js", "// nothing"));
    await waitFor(() => expect(screen.getByRole("alert")).toHaveTextContent("empty.js: The file did not register an extension"));
    expect(getExtensions()).toEqual([]);
  });

  it("switches an extension off and on, restarts it, and removes it", async () => {
    vi.spyOn(window, "confirm").mockReturnValue(true);
    open();
    await add(file("invert-kit.js", INVERT_KIT));
    await waitFor(() => expect(status("test.invert")).toBe("Running"));
    const toggle = () => within(row("test.invert")).getByRole("switch", { name: "Invert kit on" });

    await userEvent.click(toggle());
    await waitFor(() => expect(status("test.invert")).toBe("Switched off"));
    expect(liveSandboxes()).toBe(0);
    expect(within(row("test.invert")).getByRole("button", { name: "Restart" })).toBeDisabled();

    await userEvent.click(toggle());
    await waitFor(() => expect(status("test.invert")).toBe("Running"));
    expect(liveSandboxes()).toBe(1);
    await userEvent.click(within(row("test.invert")).getByRole("button", { name: "Restart" }));
    await waitFor(() => expect(status("test.invert")).toBe("Running"));
    expect(liveSandboxes()).toBe(1);

    await userEvent.click(screen.getByRole("button", { name: "Switch all off" }));
    await waitFor(() => expect(status("test.invert")).toBe("Switched off"));

    await userEvent.click(within(row("test.invert")).getByRole("button", { name: "Remove" }));
    await waitFor(() => expect(row("test.invert")).toBeNull());
    expect(window.confirm).toHaveBeenCalledWith(expect.stringMatching(/^Remove “Invert kit”\? Smart filters that use it stay on their layers/));
    expect(getExtensions()).toEqual([]);
  });

  it("shows why an extension was stopped, and that it was switched off after the third time", async () => {
    setSpawner(threadSpawner);
    LIMITS.preview = 250;
    open();
    await add(file("looper.js", filterExtension("looper", "for (;;) {}")));
    await waitFor(() => expect(status("looper")).toBe("Running"));
    const hang = () => runExtensionFilter({ kind: "extension", extension: "looper", filter: "f", name: "F", values: {} }, { width: 1, height: 1, data: new Uint8ClampedArray(4) }, { scale: 1, margin: 0, preview: true }).catch(() => null);
    await hang();
    await waitFor(() => expect(within(row("looper")).getByTestId("extension-problem")).toHaveTextContent("It did not finish within 1 seconds and was stopped."));
    expect(status("looper")).toBe("Running");
    await hang();
    await hang();
    await waitFor(() => expect(status("looper")).toBe("Switched off"));
    expect(within(row("looper")).getByTestId("extension-problem")).toHaveTextContent(/^Switched off after failing 3 times in a row/);
    expect(within(row("looper")).getByRole("switch", { name: "looper on" })).toHaveAttribute("aria-checked", "false");
  });

  it("says so where extensions can't run at all", () => {
    setSpawner(null);
    open();
    expect(screen.getByRole("alert")).toHaveTextContent("Extensions can't run in this browser");
    expect(screen.getByRole("button", { name: "Add extension…" })).toBeDisabled();
  });
});

describe("an extension's options, drawn by the editor", () => {
  const show = (id: string, values = {}) => {
    const onChange = vi.fn();
    const ui = render(<ExtensionOptions kind="filter" extension="test.invert" id={id} values={values} onChange={onChange} />);
    return { onChange, ...ui };
  };

  it("draws each control the extension described, at its default", async () => {
    await installExtension("invert-kit.js", INVERT_KIT);
    const { onChange } = show("invert");
    expect(screen.getByRole("slider", { name: "Strength" })).toHaveValue("100");
    const toggle = screen.getByRole("switch", { name: "Invert transparency too" });
    expect(toggle).toHaveAttribute("aria-checked", "false");
    await userEvent.click(toggle);
    expect(onChange).toHaveBeenCalledWith({ strength: 100, alpha: true });
  });

  it("asks the extension again when its controls depend on the values", async () => {
    await installExtension("invert-kit.js", INVERT_KIT);
    const { rerender, onChange } = show("glow", { mode: "soft" });
    expect(screen.getByRole("combobox", { name: "Mode" })).toHaveValue("soft");
    expect(screen.queryByLabelText("Tint")).not.toBeInTheDocument();
    await userEvent.selectOptions(screen.getByRole("combobox", { name: "Mode" }), "hard");
    expect(onChange).toHaveBeenCalledWith({ radius: 4, mode: "hard" });
    rerender(<ExtensionOptions kind="filter" extension="test.invert" id="glow" values={{ radius: 4, mode: "hard" }} onChange={onChange} />);
    expect(await screen.findByLabelText("Tint")).toHaveValue("#ff0000");
  });

  it("says a filter with nothing to set has no options, and that an extension that is off can't show any", async () => {
    const ui = show("flip");
    expect(screen.getByText(/The extension this belongs to is not running/)).toBeInTheDocument();
    ui.unmount();
    await installExtension("invert-kit.js", INVERT_KIT);
    show("flip");
    expect(screen.getByText("This has no options.")).toBeInTheDocument();
  });
});
