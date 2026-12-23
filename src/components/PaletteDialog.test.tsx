import { describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import PaletteDialog from "./PaletteDialog";
import type { PaletteDialogProps } from "./PaletteDialog";
import type { Pixels } from "../lib/color/extract";
import { defaultHarmony, harmonyColors, hexToWheel } from "../lib/color/palette";
import { parseHex } from "../lib/color/spaces";

/**
 * The Color Palette dialog: a scheme made from a colour and nudged on the
 * wheel, colours pulled out of a picture and picked from it, and either set
 * handed over to go into the library. jsdom can't read the label or draw the
 * wheel, so the picture is handed over; the colour work is the real thing.
 */

vi.setConfig({ testTimeout: 30_000 });

/** A picture of stripes: each [colour, how many columns wide]. */
const stripes = (parts: [string, number][], height = 20): Pixels => {
  const width = parts.reduce((n, [, w]) => n + w, 0);
  const data = new Uint8ClampedArray(width * height * 4);
  let x0 = 0;
  for (const [hex, w] of parts) {
    const rgb = parseHex(hex)!.map((v) => Math.round(v * 255));
    for (let y = 0; y < height; y += 1) for (let x = x0; x < x0 + w; x += 1) data.set([...rgb, 255], (y * width + x) * 4);
    x0 += w;
  }
  return { width, height, data };
};

const photo = stripes([["#9fae8c", 50], ["#5c3b22", 30], ["#f0a72a", 12], ["#f5ecda", 6], ["#c8102e", 2]]);

const open = (props: Partial<PaletteDialogProps> = {}) => {
  const capture = vi.fn<PaletteDialogProps["capture"]>(async () => photo);
  const onSave = vi.fn<PaletteDialogProps["onSave"]>();
  const onClose = vi.fn();
  render(
    <PaletteDialog
      initialColor="#c0392b"
      sources={{ selection: false, layer: { id: "photo", name: "Honey photo" } }}
      capture={capture}
      collections={[{ id: "brand", name: "Krauter brand", swatches: 4 }]}
      onSave={onSave}
      onClose={onClose}
      {...props}
    />
  );
  return { capture, onSave, onClose };
};

/** The palette's colours, as the swatch strip names them. */
const shown = () => within(screen.getByRole("radiogroup", { name: "Palette colours" })).getAllByRole("radio").map((r) => /#[0-9A-F]{6}/.exec(r.getAttribute("aria-label") ?? "")?.[0]);
const swatch = (n: number) => screen.getByRole("radio", { name: new RegExp(`^Colour ${n},`) });
const marker = (i: number) => screen.getByTestId(`palette-marker-${i}`);
const setSlider = (name: RegExp, value: number) => fireEvent.change(screen.getByRole("slider", { name }), { target: { value: String(value) } });
/** Type a colour into a field and set it, as Enter does. */
const setColour = (label: string, hex: string) => {
  const field = screen.getByRole("textbox", { name: label });
  fireEvent.change(field, { target: { value: hex } });
  fireEvent.keyDown(field, { key: "Enter" });
};

describe("Color Palette: from a colour", () => {
  it("starts from the colour it is given, with five colours by the complementary rule on the painter's wheel", () => {
    const { capture } = open();
    expect(shown()).toEqual(harmonyColors(defaultHarmony("#c0392b")).map((c) => c.toUpperCase()));
    expect(shown()[0]).toBe("#C0392B");
    expect(swatch(1)).toHaveAccessibleName("Colour 1, #C0392B, base colour");
    expect(screen.getByRole("combobox", { name: "Rule" })).toHaveValue("complementary");
    expect(screen.getByRole("combobox", { name: "Colour wheel" })).toHaveValue("artist");
    // Five markers on the wheel, the base among them.
    expect(screen.getAllByRole("slider", { name: /on the wheel/ })).toHaveLength(5);
    // Nothing read until the picture tab is opened.
    expect(capture).not.toHaveBeenCalled();
  });

  it("offers each rule, with a spread for the two that have one", async () => {
    open();
    const rules = within(screen.getByRole("combobox", { name: "Rule" })).getAllByRole("option").map((o) => o.textContent);
    expect(rules).toEqual(["Complementary", "Analogous", "Triadic", "Split complementary", "Square", "Monochromatic"]);
    expect(screen.queryByRole("slider", { name: /^Spread/ })).toBeNull();
    await userEvent.selectOptions(screen.getByRole("combobox", { name: "Rule" }), "split");
    expect(screen.getByRole("slider", { name: /^Spread/ })).toHaveValue("30");
    const before = shown();
    setSlider(/^Spread/, 60);
    // The two either side of the complement move; the base and its tints stay.
    const after = shown();
    expect(after[0]).toBe(before[0]);
    expect(after[3]).toBe(before[3]);
    expect(after[1]).not.toBe(before[1]);
    expect(after[2]).not.toBe(before[2]);
    await userEvent.selectOptions(screen.getByRole("combobox", { name: "Rule" }), "triadic");
    expect(screen.queryByRole("slider", { name: /^Spread/ })).toBeNull();
  });

  it("the base marker turns the whole scheme; another marker is nudged on its own, and can be put back", async () => {
    open({ initialColor: "#2f6db5" });
    await userEvent.selectOptions(screen.getByRole("combobox", { name: "Rule" }), "triadic");
    const start = shown();
    // Base: shift-right three times is 30° round.
    marker(0).focus();
    for (let i = 0; i < 3; i += 1) fireEvent.keyDown(marker(0), { key: "ArrowRight", shiftKey: true });
    const turned = shown();
    expect(turned[0]).not.toBe(start[0]);
    expect(turned[1]).not.toBe(start[1]);
    expect(turned[2]).not.toBe(start[2]);
    expect(Number(marker(0).getAttribute("aria-valuenow"))).toBe(Math.round((hexToWheel("#2f6db5", "artist")!.hue + 30) % 360));
    expect(screen.queryByRole("button", { name: /Put every colour back/ })).toBeNull();

    // Colour 2 alone: in towards the grey centre.
    for (let i = 0; i < 4; i += 1) fireEvent.keyDown(marker(1), { key: "ArrowDown", shiftKey: true });
    const nudged = shown();
    expect(nudged[0]).toBe(turned[0]);
    expect(nudged[2]).toBe(turned[2]);
    expect(nudged[1]).not.toBe(turned[1]);
    expect(swatch(2)).toHaveAttribute("aria-checked", "true");
    await userEvent.click(screen.getByRole("button", { name: /Put every colour back/ }));
    expect(shown()).toEqual(turned);
  });

  it("dragging a marker on the wheel moves it to the point under the pointer", () => {
    open();
    const wheel = marker(0).parentElement as HTMLElement;
    wheel.getBoundingClientRect = () => ({ left: 0, top: 0, width: 232, height: 232, right: 232, bottom: 232, x: 0, y: 0, toJSON: () => ({}) }) as DOMRect;
    fireEvent.pointerDown(marker(0), { pointerId: 1, clientX: 116, clientY: 10 });
    // Straight down from the centre, halfway out: 180° round, half as colourful as it can be.
    fireEvent.pointerMove(wheel, { pointerId: 1, clientX: 116, clientY: 116 + 58 });
    fireEvent.pointerUp(wheel, { pointerId: 1 });
    expect(marker(0)).toHaveAttribute("aria-valuenow", "180");
    expect(marker(0).getAttribute("aria-valuetext")).toMatch(/^Hue 180°, colourfulness 50%/);
  });

  it("the selected colour can be typed in or made lighter, and the base colour typed in moves everything", () => {
    open();
    fireEvent.click(swatch(4));
    setColour("Colour", "#3d9970");
    expect(shown()[3]).toBe("#3D9970");
    const lightness = screen.getByRole("slider", { name: /^Lightness/ });
    const before = Number((lightness as HTMLInputElement).value);
    setSlider(/^Lightness/, before + 20);
    expect(shown()[3]).not.toBe("#3D9970");
    setColour("Base colour", "#0074d9");
    expect(shown()[0]).toBe("#0074D9");
  });

  it("the wheel of light gives a different complement", async () => {
    open({ initialColor: "#0000ff" });
    const painter = shown()[3];
    await userEvent.selectOptions(screen.getByRole("combobox", { name: "Colour wheel" }), "light");
    expect(shown()[0]).toBe("#0000FF");
    expect(shown()[3]).not.toBe(painter);
  });

  it("goes into a new collection named for it, or into one that is there", async () => {
    const { onSave } = open();
    expect(screen.getByRole("textbox", { name: "Name" })).toHaveValue("Complementary #C0392B");
    expect(screen.getByText(/into a new collection named after the palette/)).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Add 5 colours to the library" }));
    expect(onSave).toHaveBeenLastCalledWith({ newName: "Complementary #C0392B" }, "Complementary #C0392B", harmonyColors(defaultHarmony("#c0392b")));

    fireEvent.change(screen.getByRole("textbox", { name: "Name" }), { target: { value: "Brick" } });
    await userEvent.selectOptions(screen.getByRole("combobox", { name: "Add to" }), "brand");
    expect(screen.getByRole("option", { name: "Krauter brand (4 swatches)" })).toBeInTheDocument();
    expect(screen.getByText(/go into “Krauter brand” as swatches/)).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Add 5 colours to the library" }));
    expect(onSave).toHaveBeenLastCalledWith({ collectionId: "brand" }, "Brick", expect.any(Array));
  });
});

describe("Color Palette: from an image", () => {
  const toImage = async () => {
    await userEvent.click(screen.getByRole("button", { name: "From an image" }));
    await waitFor(() => expect(shown()).toHaveLength(5));
  };

  it("reads the selected layer and gives its main colours, the largest first, with their shares", async () => {
    const { capture } = open();
    await toImage();
    expect(capture).toHaveBeenCalledWith({ kind: "layer", id: "photo" });
    expect(shown()).toEqual(["#9FAE8C", "#5C3B22", "#F0A72A", "#F5ECDA", "#C8102E"]);
    expect(within(screen.getByTestId("palette-swatches")).getByText("50%")).toBeInTheDocument();
    expect(screen.getAllByTestId("palette-spot")).toHaveLength(5);
    expect(screen.getByRole("textbox", { name: "Name" })).toHaveValue("From Honey photo");
    // Fewer colours: the smallest areas go first.
    setSlider(/^Colours/, 3);
    await waitFor(() => expect(shown()).toEqual(["#9FAE8C", "#5C3B22", "#F0A72A"]));
  });

  it("favouring vivid colours brings a small bright one in", async () => {
    open();
    await toImage();
    // Four places: the wall, the wood, the honey and the cream; the red berry (2%) has none.
    setSlider(/^Colours/, 4);
    await waitFor(() => expect(shown()).not.toContain("#C8102E"));
    await userEvent.click(screen.getByRole("switch", { name: "Favour vivid colours" }));
    await waitFor(() => expect(shown()).toContain("#C8102E"));
  });

  it("a click on the picture takes the colour there for the selected swatch, and a new count starts over", async () => {
    open();
    await toImage();
    fireEvent.click(swatch(1));
    const picture = screen.getByTestId("palette-picture");
    // The picture is 100 px wide, shown 100 px wide: x 95 is in the berry-red stripe... no, the cream one (92–98).
    picture.getBoundingClientRect = () => ({ left: 0, top: 0, width: 100, height: 20, right: 100, bottom: 20, x: 0, y: 0, toJSON: () => ({}) }) as DOMRect;
    fireEvent.click(picture, { clientX: 95, clientY: 10 });
    expect(shown()[0]).toBe("#F5ECDA");
    // Its dot goes: the colour is not where the dot was any more.
    expect(screen.getAllByTestId("palette-spot")).toHaveLength(4);
    setSlider(/^Colours/, 4);
    await waitFor(() => expect(shown()[0]).toBe("#9FAE8C"));
  });

  it("an extracted colour can be the base of a scheme", async () => {
    open();
    await toImage();
    fireEvent.click(swatch(3));
    await userEvent.click(screen.getByRole("button", { name: "Make a scheme from this colour" }));
    expect(screen.getByRole("button", { name: "From a colour" })).toHaveAttribute("aria-pressed", "true");
    expect(shown()[0]).toBe("#F0A72A");
  });

  it("says so when there is nothing to read, and saves what it pulled", async () => {
    const { onSave } = open({ capture: vi.fn(async () => null) });
    await userEvent.click(screen.getByRole("button", { name: "From an image" }));
    expect(await screen.findByText(/nothing to take colours from here/)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Add 0 colours to the library" })).toBeDisabled();
    expect(onSave).not.toHaveBeenCalled();
  });

  it("the whole label is a source too, and the colours go to the library", async () => {
    const { capture, onSave } = open({ sources: { selection: true, layer: null } });
    await userEvent.click(screen.getByRole("button", { name: "From an image" }));
    await waitFor(() => expect(capture).toHaveBeenCalledWith({ kind: "selection" }));
    await userEvent.click(screen.getByRole("button", { name: "Whole label" }));
    await waitFor(() => expect(capture).toHaveBeenLastCalledWith({ kind: "label" }));
    await waitFor(() => expect(shown()).toHaveLength(5));
    await userEvent.click(screen.getByRole("button", { name: "Add 5 colours to the library" }));
    expect(onSave).toHaveBeenCalledWith({ newName: "From Whole label" }, "From Whole label", ["#9fae8c", "#5c3b22", "#f0a72a", "#f5ecda", "#c8102e"]);
  });
});
