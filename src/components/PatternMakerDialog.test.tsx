import { describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import PatternMakerDialog from "./PatternMakerDialog";
import type { PatternMakerProps } from "./PatternMakerDialog";
import type { MadePattern, PatternSource } from "../lib/fill/patternMaker";

/**
 * The Pattern Maker dialog: a source picked, the repeat and edges set, the
 * result described as it changes, and saved. jsdom can't read the label, so
 * the picture is handed over; making the pattern is the real thing.
 */

vi.setConfig({ testTimeout: 30_000 });

const picture = (w: number, h: number, rgb: [number, number, number]): PatternSource => {
  const data = new Uint8ClampedArray(w * h * 4);
  for (let i = 0; i < w * h; i += 1) data.set([...rgb, 255], i * 4);
  return { img: { width: w, height: h, data }, widthMm: w / 10, heightMm: h / 10 };
};

const open = (props: Partial<PatternMakerProps> = {}) => {
  const capture = vi.fn<PatternMakerProps["capture"]>(async (from) => (from.kind === "layer" ? picture(40, 40, [200, 20, 20]) : picture(100, 60, [20, 120, 200])));
  const onSave = vi.fn<PatternMakerProps["onSave"]>();
  const onClose = vi.fn();
  render(<PatternMakerDialog sources={{ selection: true, layer: { id: "logo", name: "Logo" } }} capture={capture} count={2} onSave={onSave} onClose={onClose} {...props} />);
  return { capture, onSave, onClose };
};

const size = () => screen.getByTestId("unit-size").textContent ?? "";
const group = (name: string) => screen.getByRole("group", { name });

describe("Pattern Maker", () => {
  it("starts on the selection, says how big one repeat is, and remakes it as the settings change", async () => {
    const { capture } = open();
    await waitFor(() => expect(size()).toBe("Repeat unit 8.5 × 5.1 mm · 85 × 51 px"));
    expect(capture).toHaveBeenCalledWith({ kind: "selection" });
    expect(within(group("Source")).getByRole("button", { name: "Selection" })).toHaveAttribute("aria-pressed", "true");
    // No blend: the whole picture.
    fireEvent.change(screen.getByRole("slider", { name: /Wrap-around blend/ }), { target: { value: "0" } });
    await waitFor(() => expect(size()).toBe("Repeat unit 10 × 6 mm · 100 × 60 px"));
    expect(screen.getByText(/the edges are left as they are/)).toBeInTheDocument();
    // A half-drop of ⅓: three tiles across.
    await userEvent.click(within(group("Repeat type")).getByRole("button", { name: "Half-drop" }));
    await userEvent.selectOptions(screen.getByRole("combobox", { name: "Column drop" }), "1/3");
    await waitFor(() => expect(size()).toBe("Repeat unit 30 × 6 mm, 3 tiles · 300 × 60 px"));
    // Mirrored both ways: there is nothing to blend.
    await userEvent.click(within(group("Repeat type")).getByRole("button", { name: "Mirror" }));
    expect(screen.queryByRole("combobox", { name: "Column drop" })).toBeNull();
    expect(screen.getByText(/every edge meets its own reflection/)).toBeInTheDocument();
    await waitFor(() => expect(size()).toBe("Repeat unit 20 × 12 mm, 4 tiles · 200 × 120 px"));
  });

  it("makes a pattern from the selected layer, with spacing round it", async () => {
    const { capture } = open();
    await userEvent.click(within(group("Source")).getByRole("button", { name: "Layer" }));
    await waitFor(() => expect(capture).toHaveBeenLastCalledWith({ kind: "layer", id: "logo" }));
    expect(screen.getByText(/“Logo” alone, as it is seen/)).toBeInTheDocument();
    fireEvent.change(screen.getByRole("slider", { name: /Wrap-around blend/ }), { target: { value: "0" } });
    fireEvent.change(screen.getByRole("slider", { name: /Spacing/ }), { target: { value: "50" } });
    await waitFor(() => expect(size()).toBe("Repeat unit 6 × 6 mm · 60 × 60 px"));
  });

  it("offers only the sources there are", async () => {
    open({ sources: { selection: false, layer: null } });
    expect(within(group("Source")).getAllByRole("button").map((b) => b.textContent)).toEqual(["Whole label"]);
    await waitFor(() => expect(size()).toMatch(/^Repeat unit/));
  });

  it("says when there is nothing to read", async () => {
    open({ capture: async () => null });
    expect(await screen.findByText(/There is nothing to read here/)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Save to library" })).toBeDisabled();
  });

  it("saves the pattern under its name — or saves and goes on to fill with it", async () => {
    const { onSave } = open();
    await waitFor(() => expect(size()).toMatch(/^Repeat unit/));
    expect(screen.getByRole("textbox", { name: "Name" })).toHaveValue("Pattern 3");
    await userEvent.clear(screen.getByRole("textbox", { name: "Name" }));
    await userEvent.type(screen.getByRole("textbox", { name: "Name" }), "Denim");
    await userEvent.click(screen.getByRole("button", { name: "Save to library" }));
    expect(onSave).toHaveBeenCalledTimes(1);
    const [name, made, fillNow] = onSave.mock.calls[0];
    expect([name, fillNow]).toEqual(["Denim", false]);
    expect((made as MadePattern).img.width).toBe(85);
    await userEvent.click(screen.getByRole("button", { name: "Save and Fill…" }));
    expect(onSave.mock.calls[1][2]).toBe(true);
  });

  it("outlines one repeat unit on the preview, when asked", async () => {
    open();
    await waitFor(() => expect(screen.getByTestId("repeat-outline")).toBeInTheDocument());
    await userEvent.click(screen.getByRole("switch", { name: "Show repeat unit" }));
    expect(screen.queryByTestId("repeat-outline")).toBeNull();
  });
});
