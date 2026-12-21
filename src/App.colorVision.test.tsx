import { afterEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import App from "./App";
import { STORAGE_KEY } from "./lib/storage";
import { WORKSPACE_KEY } from "./lib/workspace";
import type { AppState, LabelDesign, LabelElement, PrintData } from "./types";

/**
 * View ▸ Color Vision and the colour vision check, end to end: the canvas
 * switched to a colour vision from the menu and the keyboard, the status
 * bar, and Proof Setup's findings — selected, fixed (one undo step),
 * ignored with the design and shown again. jsdom can't draw the simulation
 * itself (no canvas); what drives it and everything around it is real.
 */

vi.setConfig({ testTimeout: 30_000 });

const saved = () => JSON.parse(localStorage.getItem(STORAGE_KEY) ?? "null") as AppState | null;
const savedDesign = () => saved()!.designs[0];
const savedColor = () => JSON.parse(localStorage.getItem(WORKSPACE_KEY) ?? "{}").color;
const fill = (name: string) => (savedDesign().elements.find((e) => e.name === name) as { fill: string }).fill;

let n = 0;
const badge = (name: string, colour: string): LabelElement =>
  ({ id: name.toLowerCase(), type: "shape", name, x: 5 + (n += 15), y: 10, width: 10, height: 10, rotation: 0, visible: true, shape: "ellipse", fill: colour, border: { style: "none", width: 0, color: "#000000", radius: 0 } }) as LabelElement;

const start = (elements: LabelElement[] = [badge("Stop", "#d62728"), badge("Caution", "#ffb000"), badge("Go", "#2ca02c")], data?: PrintData) => {
  n = 0;
  const design: LabelDesign = { id: "d1", name: "Seeded", width: 100, height: 50, unit: "mm", background: "#ffffff", border: { style: "none", width: 0, color: "#000000", radius: 0 }, fonts: [], elements };
  localStorage.setItem(STORAGE_KEY, JSON.stringify({ version: 1, designs: [design], activeId: "d1", print: { startNumber: 1, count: 1, gap: 4, ...(data ? { data } : {}) } }));
  render(<App />);
};

const item = (label: string | RegExp) => screen.queryByRole("menuitem", { name: label }) ?? screen.getByRole("menuitemcheckbox", { name: label });
const menu = async (...path: (string | RegExp)[]) => {
  for (const label of path) await userEvent.click(item(label));
};
const setup = () => screen.getByRole("dialog", { name: "Proof Setup" });
const status = () => screen.queryByTestId("proof-status");

afterEach(() => localStorage.clear());

describe("View ▸ Color Vision", () => {
  it("lists normal vision and the three deficiencies, switches the canvas to one, and back", async () => {
    start();
    expect(status()).toBeNull();
    await menu("View", "Color Vision");
    const names = ["Normal Vision", "Protanopia (No Red Cones)", "Deuteranopia (No Green Cones)", "Tritanopia (No Blue Cones)"];
    for (const name of names) expect(item(new RegExp(`^${name.replace(/[()]/g, "\\$&")}`))).toBeInTheDocument();
    expect(item(/^Normal Vision/)).toHaveAttribute("aria-checked", "true");
    await userEvent.click(item(/^Deuteranopia/));
    await waitFor(() => expect(savedColor()).toMatchObject({ vision: "deuteranopia", visionSeverity: 100 }));
    expect(await screen.findByText(/the canvas shows the design as someone with Deuteranopia sees it/)).toBeInTheDocument();
    // The traffic light's red and green look alike to them: the status bar says so, and leads to Proof Setup.
    expect(status()).toHaveTextContent("⚠ 1 colour pair looks alike");
    await userEvent.click(status()!);
    expect(within(setup()).getAllByTestId("vision-issue")).toHaveLength(1);
    await userEvent.click(within(setup()).getByRole("button", { name: "Done" }));
    // Checked in the menu; choosing it again turns it off.
    await menu("View", "Color Vision");
    expect(item(/^Deuteranopia/)).toHaveAttribute("aria-checked", "true");
    await userEvent.click(item(/^Deuteranopia/));
    await waitFor(() => expect(savedColor().vision).toBe("normal"));
    expect(status()).toBeNull();
  });

  it("steps through the visions from the keyboard, and shows which in the status bar", async () => {
    start([badge("Only", "#336699")]);
    const next = () => userEvent.keyboard("{Control>}{Alt>}{Shift>}y{/Shift}{/Alt}{/Control}");
    await next();
    await waitFor(() => expect(savedColor().vision).toBe("protanopia"));
    expect(status()).toHaveTextContent("Protanopia");
    await next();
    await waitFor(() => expect(savedColor().vision).toBe("deuteranopia"));
    await next();
    await waitFor(() => expect(savedColor().vision).toBe("tritanopia"));
    expect(status()).toHaveTextContent("Tritanopia");
    await next();
    await waitFor(() => expect(savedColor().vision).toBe("normal"));
    expect(status()).toBeNull();
  });

  it("sits beside Proof Colors: the status bar names the print and the viewer together", async () => {
    start([badge("Only", "#336699")]);
    await menu("View", /^Proof Colors/);
    await menu("View", "Color Vision", /^Tritanopia/);
    await waitFor(() => expect(savedColor()).toMatchObject({ proof: true, vision: "tritanopia" }));
    await waitFor(() => expect(status()).toHaveTextContent(/Proof: .+ · Tritanopia/));
  });
});

describe("Proof Setup ▸ Colour vision", () => {
  it("chooses the viewer and how severe, and checks at that severity", async () => {
    start();
    await menu("View", "Proof Setup…");
    const dialog = setup();
    await userEvent.selectOptions(within(dialog).getByRole("combobox", { name: "Simulate on the canvas" }), "protanopia");
    await waitFor(() => expect(savedColor().vision).toBe("protanopia"));
    fireEvent.change(within(dialog).getByRole("slider", { name: /Severity/ }), { target: { value: "30" } });
    await waitFor(() => expect(savedColor().visionSeverity).toBe(30));
    // At 30 % the red and green are told apart well enough.
    expect(within(dialog).getByTestId("vision-clear")).toBeInTheDocument();
    fireEvent.change(within(dialog).getByRole("slider", { name: /Severity/ }), { target: { value: "100" } });
    expect(await within(dialog).findAllByTestId("vision-issue")).toHaveLength(1);
  });

  it("shows a finding with who can't tell it apart and where, and puts it right in one undo step", async () => {
    start();
    await menu("View", "Proof Setup…");
    const [row] = within(setup()).getAllByTestId("vision-issue");
    expect(row).toHaveTextContent("Hard to tell apart for: Deuteranopia");
    expect(row).toHaveTextContent("Layers told apart only by colour: Stop, Go");
    expect(within(row).getByRole("img", { name: "As designed: #2CA02C and #D62728" })).toBeInTheDocument();
    expect(within(row).getByRole("img", { name: "As someone with Deuteranopia sees them" })).toBeInTheDocument();
    // The swatches and arrow are decoration: the button says what it does.
    const fix = within(row).getByRole("button", { name: /^Use #[0-9A-F]{6}$/ });
    const to = /#[0-9A-F]{6}/.exec(fix.textContent ?? "")![0].toLowerCase();
    await userEvent.click(fix);
    await waitFor(() => expect([fill("Stop"), fill("Go")]).toContain(to));
    // Fixed: nothing left to find.
    expect(within(setup()).getByTestId("vision-clear")).toBeInTheDocument();
    expect(await screen.findByText(/which colour-blind viewers can tell apart/)).toBeInTheDocument();
    await userEvent.click(within(setup()).getByRole("button", { name: "Done" }));
    await userEvent.keyboard("{Control>}z{/Control}");
    await waitFor(() => expect([fill("Stop"), fill("Go")]).toEqual(["#d62728", "#2ca02c"]));
  });

  it("ignores a finding for this design — kept with it, and shown again on request", async () => {
    start();
    await menu("View", "Proof Setup…");
    await userEvent.click(within(within(setup()).getByTestId("vision-issue")).getByRole("button", { name: "Ignore" }));
    await waitFor(() => expect(savedDesign().colorVision).toEqual({ ignored: ["coded:#2ca02c:#d62728"] }));
    expect(within(setup()).getByTestId("vision-clear")).toBeInTheDocument();
    expect(within(setup()).getByText("1 finding ignored for this design.")).toBeInTheDocument();
    await userEvent.click(within(setup()).getByRole("button", { name: "Show again" }));
    await waitFor(() => expect(savedDesign().colorVision).toBeUndefined());
    expect(within(setup()).getAllByTestId("vision-issue")).toHaveLength(1);
  });

  it("selects the layers a finding is about, and leaves the dialog to show them", async () => {
    start();
    await menu("View", "Proof Setup…");
    await userEvent.click(within(within(setup()).getByTestId("vision-issue")).getByRole("button", { name: "Select" }));
    expect(screen.queryByRole("dialog", { name: "Proof Setup" })).toBeNull();
    // The red and the green — not the amber.
    expect(await screen.findByText("2 layers selected")).toBeInTheDocument();
    await waitFor(() => expect(screen.getByRole("list", { name: "Layers" })).toBeInTheDocument());
  });

  it("checks the colours the data chooses, and fixes them in the data's rules", async () => {
    const data: PrintData = {
      fileName: "products.csv",
      designId: "d1",
      columns: ["kind"],
      rows: [["organic"], ["regular"]],
      mapping: {},
      bindings: [
        {
          id: "b1",
          layerId: "dot",
          property: "color",
          rules: [
            { id: "r1", column: 0, op: "is", value: "organic", result: "green" },
            { id: "r2", column: 0, op: "is", value: "regular", result: "red" },
          ],
        },
      ],
    };
    start([badge("Dot", "#999999")], data);
    await menu("View", "Proof Setup…");
    const [row] = within(setup()).getAllByTestId("vision-issue");
    expect(row).toHaveTextContent("Colours the data gives Dot, one for each kind of record");
    await userEvent.click(within(row).getByRole("button", { name: /Use #/ }));
    await waitFor(() => {
      const results = saved()!.print.data!.bindings![0].rules.map((r) => r.result);
      expect(results).not.toEqual(["green", "red"]);
      expect(results.filter((r) => /^#[0-9a-f]{6}$/.test(r))).toHaveLength(1);
    });
    expect(within(setup()).getByTestId("vision-clear")).toBeInTheDocument();
    // The layer itself is as designed: only the data changed.
    expect(fill("Dot")).toBe("#999999");
  });
});
