import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import ImageTraceDialog, { TRACE_SETTINGS_KEY } from "./ImageTraceDialog";
import type { Pixels } from "../lib/filters/noise";

/**
 * The Image Trace dialog: the trace is real (it runs here, on a small
 * picture), so what is checked is what the settings do to the result.
 */

vi.setConfig({ testTimeout: 20_000 });

/** Red and blue discs on white, 120 × 80. */
const flag = (): Pixels => {
  const w = 120;
  const h = 80;
  const data = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y += 1) {
    for (let x = 0; x < w; x += 1) {
      const inDisc = (cx: number) => (x + 0.5 - cx) ** 2 + (y + 0.5 - 40) ** 2 <= 22 * 22;
      data.set(inDisc(35) ? [220, 30, 30, 255] : inDisc(85) ? [30, 60, 200, 255] : [255, 255, 255, 255], (y * w + x) * 4);
    }
  }
  return { width: w, height: h, data };
};

const open = (source: Pixels | null | undefined = flag()) => {
  const onApply = vi.fn();
  const onClose = vi.fn();
  render(<ImageTraceDialog name="Logo" source={source} onApply={onApply} onClose={onClose} />);
  return { onApply, onClose };
};
const stats = () => screen.getByTestId("trace-stats").textContent ?? "";
const traced = (text: RegExp) => waitFor(() => expect(stats()).toMatch(text));
const shapesDrawn = () => screen.getByTestId("trace-preview").querySelectorAll("path");
const slider = (name: string) => screen.getByRole("slider", { name });

beforeEach(() => localStorage.removeItem(TRACE_SETTINGS_KEY));

describe("the Image Trace dialog", () => {
  it("opens on a black-and-white threshold trace, previewed as it will be applied", async () => {
    open();
    expect(screen.getByRole("dialog", { name: "Image Trace — Logo" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Threshold" })).toHaveAttribute("aria-pressed", "true");
    // Both discs are darker than the threshold: one black layer of two shapes.
    await traced(/^1 colour · 2 paths/);
    expect(shapesDrawn()).toHaveLength(1);
    expect(shapesDrawn()[0]).toHaveAttribute("fill", "#000000");
    expect(screen.getByRole("button", { name: "Trace" })).toBeEnabled();
  });

  it("moves with the threshold, and says when nothing is left to trace", async () => {
    open();
    await traced(/2 paths/);
    // The blue disc is darker than the red one: a threshold between them keeps only the blue.
    fireEvent.change(slider("Threshold"), { target: { value: "70" } });
    await traced(/^1 colour · 1 paths/);
    fireEvent.change(slider("Threshold"), { target: { value: "5" } });
    await traced(/Nothing to trace/);
    expect(screen.getByRole("button", { name: "Trace" })).toBeDisabled();
  });

  it("posterizes to colours, each a layer that can be recoloured or left out before it is applied", async () => {
    const { onApply } = open();
    await userEvent.click(screen.getByRole("button", { name: "Colour" }));
    expect(screen.queryByRole("slider", { name: "Threshold" })).toBeNull();
    expect(slider("Colours")).toHaveValue("6");
    // Colour mode came from black and white, where white is left out: two discs.
    await traced(/^2 colours · 2 paths/);
    await userEvent.click(screen.getByRole("switch", { name: /Ignore white/ }));
    await traced(/^3 colours · 3 paths/);

    const palette = screen.getByRole("group", { name: "Colours of the result" });
    fireEvent.change(within(palette).getByLabelText("Colour #DC1E1E"), { target: { value: "#00aa55" } });
    await userEvent.click(within(palette).getByLabelText("Include #FFFFFF"));
    await traced(/^2 colours · 2 paths/);
    expect(Array.from(shapesDrawn()).map((p) => p.getAttribute("fill"))).toEqual(["#00aa55", "#1e3cc8"]);

    await userEvent.click(screen.getByRole("button", { name: "Trace" }));
    expect(onApply).toHaveBeenCalledTimes(1);
    const [layers, options] = onApply.mock.calls[0];
    expect(layers.map((l: { color: string }) => l.color)).toEqual(["#00aa55", "#1e3cc8"]);
    expect(layers[0].path.subpaths[0].closed).toBe(true);
    expect(options).toEqual({ output: "shapes", keepOriginal: true });
  });

  it("trades detail for tidier paths as the slider moves", async () => {
    open();
    await traced(/anchor points/);
    const anchors = () => Number(/· (\d+) anchor points/.exec(stats())?.[1]);
    fireEvent.change(slider("Detail"), { target: { value: "100" } });
    await waitFor(() => expect(anchors()).toBeGreaterThan(8));
    const fine = anchors();
    fireEvent.change(slider("Detail"), { target: { value: "0" } });
    await waitFor(() => expect(anchors()).toBeLessThan(fine));
  });

  it("offers paths instead of shape layers, and a preset list", async () => {
    const { onApply } = open();
    await traced(/2 paths/);
    await userEvent.click(screen.getByRole("button", { name: "Paths" }));
    expect(screen.queryByRole("switch", { name: /Keep the original/ })).toBeNull();
    await userEvent.selectOptions(screen.getByLabelText("Preset"), "colors3");
    expect(screen.getByRole("button", { name: "Colour" })).toHaveAttribute("aria-pressed", "true");
    expect(slider("Colours")).toHaveValue("3");
    await traced(/^3 colours/);
    await userEvent.click(screen.getByRole("button", { name: "Trace" }));
    expect(onApply.mock.calls[0][1]).toMatchObject({ output: "paths" });
  });

  it("shows outlines over the original, and the original alone", async () => {
    open();
    await traced(/2 paths/);
    await userEvent.click(screen.getByRole("button", { name: "Outlines" }));
    const preview = screen.getByTestId("trace-preview");
    expect(preview.querySelector("image")).not.toBeNull();
    expect(preview.querySelector("path")).toHaveAttribute("fill", "none");
    await userEvent.click(screen.getByRole("button", { name: "Original" }));
    expect(preview.querySelectorAll("path")).toHaveLength(0);
    expect(preview.querySelector("image")).not.toBeNull();
  });

  it("remembers its settings, and Reset brings the defaults back", async () => {
    open();
    await userEvent.click(screen.getByRole("button", { name: "Greys" }));
    fireEvent.change(slider("Greys"), { target: { value: "4" } });
    await waitFor(() => expect(JSON.parse(localStorage.getItem(TRACE_SETTINGS_KEY) ?? "{}").settings).toMatchObject({ mode: "grayscale", colors: 4 }));
    await userEvent.click(screen.getByRole("button", { name: "Reset to defaults" }));
    expect(screen.getByRole("button", { name: "Threshold" })).toHaveAttribute("aria-pressed", "true");
    expect(slider("Threshold")).toHaveValue("128");
  });

  it("waits for the layer's pixels, and says so when they can't be read", () => {
    render(<ImageTraceDialog name="Logo" source={undefined} onApply={vi.fn()} onClose={vi.fn()} />);
    expect(screen.getByText("Reading the layer…")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Trace" })).toBeDisabled();
  });

  it("can't trace a layer whose pixels this browser won't give", () => {
    open(null);
    expect(screen.getByText(/pixels can't be read/)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Trace" })).toBeDisabled();
  });
});
