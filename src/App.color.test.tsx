import { afterEach, describe, expect, it, vi } from "vitest";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import App from "./App";
import { ColorInput } from "./components/controls";
import { GamutContext } from "./lib/color/gamutContext";
import { BUILTIN_CONDITIONS } from "./lib/color/press";
import { checkColor } from "./lib/color/proof";
import { srgbProfile } from "./lib/color/srgbProfile";
import { profileOf } from "./lib/color/testProfile";
import { STORAGE_KEY } from "./lib/storage";
import { WORKSPACE_KEY } from "./lib/workspace";
import type { AppState, LabelDesign, LabelElement } from "./types";

/** Colour management: Proof Colors, the gamut warning, Proof Setup and pulling colours back. */

vi.setConfig({ testTimeout: 30_000 });

const [coated] = BUILTIN_CONDITIONS;
const saved = () => JSON.parse(localStorage.getItem(STORAGE_KEY) ?? "null") as AppState | null;
const savedDesign = () => saved()!.designs[0];
const savedColor = () => JSON.parse(localStorage.getItem(WORKSPACE_KEY) ?? "{}").color;
const nearest = (hex: string) => checkColor(coated, hex)!.nearest;

const shape = (id: string, fill: string): LabelElement =>
  ({
    id,
    type: "shape",
    name: id,
    x: 10,
    y: 10,
    width: 30,
    height: 20,
    rotation: 0,
    visible: true,
    fill,
    border: { style: "none", width: 0, color: "#000000", radius: 0 },
  }) as LabelElement;

const start = (extra: Partial<LabelDesign> = {}) => {
  const design: LabelDesign = {
    id: "d1",
    name: "Seeded",
    width: 100,
    height: 50,
    unit: "mm",
    background: "#ffffff",
    border: { style: "none", width: 0, color: "#000000", radius: 0 },
    fonts: [],
    elements: [shape("red", "#ff0000"), shape("blue", "#0000ff"), shape("brick", "#b0503c")],
    ...extra,
  };
  localStorage.setItem(STORAGE_KEY, JSON.stringify({ version: 1, designs: [design], activeId: "d1", print: { startNumber: 1, count: 1, gap: 4 } }));
  render(<App />);
};

const menu = async (...path: string[]) => {
  for (const label of path) {
    const el = screen.queryByRole("menuitem", { name: label }) ?? screen.getByRole("menuitemcheckbox", { name: new RegExp(`^${label}( |$)`) });
    await userEvent.click(el);
  }
};

const setup = () => screen.getByRole("dialog", { name: "Proof Setup" });

afterEach(() => localStorage.clear());

describe("the gamut warning", () => {
  it("is off to begin with, and says how many of the design's colours won't print once on", async () => {
    start();
    expect(screen.queryByTestId("proof-status")).toBeNull();
    await menu("View", "Gamut Warning");
    expect(screen.getByTestId("proof-status")).toHaveTextContent("⚠ 2 colours won't print");
    await waitFor(() => expect(savedColor()).toMatchObject({ gamutWarning: true, proof: false, conditionId: "coated" }));
    // Checked in the menu; choosing it again switches it off.
    await userEvent.click(screen.getByRole("menuitem", { name: "View" }));
    expect(screen.getByRole("menuitemcheckbox", { name: /^Gamut Warning/ })).toHaveAttribute("aria-checked", "true");
    await userEvent.click(screen.getByRole("menuitemcheckbox", { name: /^Gamut Warning/ }));
    expect(screen.queryByTestId("proof-status")).toBeNull();
  });

  it("has a shortcut, as Proof Colors does", async () => {
    start();
    await userEvent.keyboard("{Control>}{Shift>}y{/Shift}{/Control}");
    expect(screen.getByTestId("proof-status")).toHaveTextContent("2 colours won't print");
    await userEvent.keyboard("{Control>}{Shift>}y{/Shift}{/Control}");
    await userEvent.keyboard("{Control>}{Alt>}y{/Alt}{/Control}");
    await waitFor(() => expect(savedColor()).toMatchObject({ proof: true, gamutWarning: false }));
  });

  it("says what it is proofing against when every colour prints", async () => {
    start({ elements: [shape("brick", "#b0503c")] });
    await menu("View", "Proof Colors");
    expect(screen.getByTestId("proof-status")).toHaveTextContent("Proof: Coated paper, offset (ISO 12647-2, FOGRA39)");
  });
});

describe("Proof Setup", () => {
  it("lists the colours that won't print and pulls one back, as an undo step", async () => {
    start();
    await menu("View", "Proof Setup…");
    const list = within(setup()).getByRole("list", { name: "Colours that won't print" });
    expect(within(list).getAllByRole("listitem")).toHaveLength(2);
    expect(list).toHaveTextContent("#ff0000");
    expect(list).toHaveTextContent(nearest("#ff0000"));
    expect(list).not.toHaveTextContent("#b0503c");

    await userEvent.click(within(within(list).getAllByRole("listitem")[1]).getByRole("button", { name: "Pull back" }));
    await waitFor(() => expect(savedDesign().elements.map((e) => (e as { fill?: string }).fill)).toEqual([nearest("#ff0000"), "#0000ff", "#b0503c"]));
    expect(within(setup()).getAllByRole("listitem")).toHaveLength(1);

    await userEvent.click(within(setup()).getByRole("button", { name: "Done" }));
    await userEvent.keyboard("{Control>}z{/Control}");
    await waitFor(() => expect((savedDesign().elements[0] as { fill?: string }).fill).toBe("#ff0000"));
  });

  it("pulls every colour back at once, after which the design is clear", async () => {
    start({ background: "#00ff00" });
    await menu("View", "Proof Setup…");
    await userEvent.click(within(setup()).getByRole("button", { name: "Pull all 3 back" }));
    await waitFor(() => expect(savedDesign().background).toBe(nearest("#00ff00")));
    expect((savedDesign().elements[1] as { fill?: string }).fill).toBe(nearest("#0000ff"));
    expect(within(setup()).getByTestId("gamut-clear")).toBeInTheDocument();
    // One undo step for the lot.
    await userEvent.click(within(setup()).getByRole("button", { name: "Done" }));
    await userEvent.keyboard("{Control>}z{/Control}");
    await waitFor(() => expect(savedDesign().background).toBe("#00ff00"));
    expect((savedDesign().elements[0] as { fill?: string }).fill).toBe("#ff0000");
  });

  it("chooses the print condition and how it is rendered, and remembers it", async () => {
    start();
    await menu("View", "Proof Setup…");
    expect(setup()).toHaveTextContent("sRGB IEC61966-2.1");
    await userEvent.selectOptions(within(setup()).getByLabelText("Device to simulate"), "uncoated");
    await userEvent.click(within(setup()).getByRole("switch", { name: /Simulate paper colour/ }));
    await userEvent.click(within(setup()).getByRole("switch", { name: /Black point compensation/ }));
    await userEvent.click(within(setup()).getByRole("switch", { name: /Proof Colors/ }));
    await waitFor(() => expect(savedColor()).toMatchObject({ conditionId: "uncoated", paper: true, blackPoint: false, proof: true }));
    // The built-in conditions render one way.
    expect(within(within(setup()).getByLabelText("Rendering intent")).getAllByRole("option").map((o) => o.textContent)).toEqual(["Relative colorimetric"]);
  });

  it("loads an ICC profile, proofs against it, and refuses a file that is no printer's profile", async () => {
    start();
    await menu("View", "Proof Setup…");
    const input = within(setup()).getByLabelText("ICC profile file");
    await userEvent.upload(input, new File([srgbProfile() as BlobPart], "sRGB.icc"), { applyAccept: false });
    expect(await within(setup()).findByRole("alert")).toHaveTextContent(/screen or a working space, not a printer/);

    await userEvent.upload(input, new File([profileOf(coated, "My Press", { toDeviceGrid: 9, toLabGrid: 5 }) as BlobPart], "press.icc"), { applyAccept: false });
    await waitFor(() => expect(within(setup()).getByLabelText("Device to simulate")).toHaveDisplayValue("My Press (ICC profile)"));
    expect(within(setup()).queryByRole("alert")).toBeNull();
    expect(savedColor().conditionId).toMatch(/^icc-/);
    expect(within(within(setup()).getByLabelText("Rendering intent")).getAllByRole("option").map((o) => o.textContent)).toEqual(["Relative colorimetric", "Perceptual"]);

    await userEvent.click(within(setup()).getByRole("button", { name: "Remove this profile" }));
    await waitFor(() => expect(savedColor().conditionId).toBe("coated"));
    expect(within(setup()).getByLabelText("Device to simulate")).toHaveDisplayValue("Coated paper, offset (ISO 12647-2, FOGRA39)");
  });
});

describe("Image ▸ Mode ▸ CMYK Color", () => {
  it("switches Proof Colors on: a design meant for process colour is shown as process colour", async () => {
    start();
    await menu("Image", "Mode", "CMYK Color");
    await waitFor(() => expect(savedColor().proof).toBe(true));
    expect(screen.getByTestId("proof-status")).toBeInTheDocument();
  });
});

describe("exporting", () => {
  it("offers a PDF in CMYK for the print condition, and embeds the profile unless told not to", async () => {
    start();
    await userEvent.keyboard("{Control>}{Shift>}e{/Shift}{/Control}");
    const dialog = await screen.findByRole("dialog", { name: /Export/ });
    expect(within(dialog).getByRole("switch", { name: "Embed colour profile" })).toHaveAttribute("aria-checked", "true");
    expect(dialog).toHaveTextContent(/carries sRGB IEC61966-2\.1/);
    expect(within(dialog).queryByLabelText("Colour")).toBeNull();

    await userEvent.selectOptions(within(dialog).getByLabelText("Format"), "pdf");
    await userEvent.selectOptions(within(dialog).getByLabelText("Colour"), "cmyk");
    expect(dialog).toHaveTextContent(/Converted to process inks/);
    expect(dialog).toHaveTextContent(/names FOGRA39 as the printing it is made for/);
    // Process colour is stored without loss: no quality to choose.
    expect(within(dialog).queryByLabelText("Quality")).toBeNull();
    await userEvent.click(within(dialog).getByRole("switch", { name: "Embed colour profile" }));
    expect(dialog).toHaveTextContent(/bare numbers/);
  });
});

describe("a colour field", () => {
  it("flags a colour that won't print and pulls it back at a click, while colours are being checked", async () => {
    const onChange = vi.fn();
    const { rerender } = render(
      <GamutContext.Provider value={(hex) => checkColor(coated, hex)}>
        <ColorInput label="Fill" value="#ff0000" onChange={onChange} />
      </GamutContext.Provider>
    );
    await userEvent.click(screen.getByRole("button", { name: /Fill won't print as shown/ }));
    expect(onChange).toHaveBeenCalledWith(nearest("#ff0000"));
    // A colour that prints has nothing to flag; nor has any colour while nothing is checking.
    rerender(
      <GamutContext.Provider value={(hex) => checkColor(coated, hex)}>
        <ColorInput label="Fill" value={nearest("#ff0000")} onChange={onChange} />
      </GamutContext.Provider>
    );
    expect(screen.queryByRole("button", { name: /won't print/ })).toBeNull();
    rerender(<ColorInput label="Fill" value="#ff0000" onChange={onChange} />);
    expect(screen.queryByRole("button", { name: /won't print/ })).toBeNull();
  });
});
