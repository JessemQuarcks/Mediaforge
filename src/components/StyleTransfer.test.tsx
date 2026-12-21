import { StrictMode } from "react";
import { describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { StyleTransfer } from "./StyleTransfer";
import type { StyleApply, StyleTransferProps } from "./StyleTransfer";
import type { StyleRender, StyleTransferSettings } from "../types";
import type { Pixels } from "../lib/filters";
import type { StyleAi } from "../lib/stylize/ai";
import { AiError } from "../lib/ai/types";
import { registerStylePicture } from "../lib/stylize/render";
import { defaultStyleTransfer, pictureSignature, renderFits, styleKey } from "../lib/stylize/settings";

/**
 * The Style Transfer dialog: a style picked, the look shaped, an AI
 * rendering asked for and kept, the limit and the output chosen. jsdom has
 * no canvas and decodes no pictures, so a reference's pixels are handed
 * over; the settings, the preview's filter run and the fingerprints are real.
 */

vi.setConfig({ testTimeout: 30_000 });

const sample: Pixels = (() => {
  const w = 120;
  const h = 80;
  const data = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y += 1) for (let x = 0; x < w; x += 1) data.set(y < 44 ? [90 + y * 2, 150, 225, 255] : [70 + ((x * 7) % 40), 125, 55, 255], (y * w + x) * 4);
  return { width: w, height: h, data };
})();

const REF = "data:image/jpeg;base64,cGluay1yZWZlcmVuY2U=";
vi.mock("../lib/stylize/reference", () => {
  class ReferenceTooLarge extends Error {}
  return {
    ReferenceTooLarge,
    loadReference: vi.fn(async (file: File) => {
      if (file.name.startsWith("huge")) throw new ReferenceTooLarge();
      return { name: file.name.replace(/\.[^.]+$/, ""), src: "data:image/jpeg;base64,cGluay1yZWZlcmVuY2U=", pixels: null };
    }),
  };
});

const pink: Pixels = { width: 32, height: 32, data: Uint8ClampedArray.from({ length: 32 * 32 * 4 }, (_, i) => [230, 60, 170, 255][i % 4]) };

const open = (props: Partial<StyleTransferProps> = {}) => {
  const onChange = vi.fn<(s: StyleTransferSettings) => void>();
  const onOk = vi.fn<(s: StyleTransferSettings, a: StyleApply) => void>();
  const onCancel = vi.fn();
  const utils = render(<StyleTransfer settings={defaultStyleTransfer(5)} target="On “Photo”" sample={sample} onChange={onChange} onOk={onOk} onCancel={onCancel} {...props} />);
  const last = () => onChange.mock.calls.at(-1)?.[0] as StyleTransferSettings;
  return { onChange, onOk, onCancel, last, ...utils };
};

const ok = () => userEvent.click(screen.getByRole("button", { name: "OK" }));
const fakeRender = (s: StyleTransferSettings, picture: Pixels): StyleRender => ({ src: "data:image/webp;base64,cmVuZGVy", width: picture.width, height: picture.height, model: "neural-style", strength: s.strength, styleKey: styleKey(s), signature: pictureSignature(picture) });
const readyAi = (patch: Partial<StyleAi> = {}): StyleAi => ({
  status: "ready",
  model: { id: "neural-style", name: "Neural style (VGG-19)", fit: "slow", fitNote: "Works, but slow without a graphics card" },
  progress: null,
  render: vi.fn(async (picture: Pixels, s: StyleTransferSettings) => fakeRender(s, picture)),
  cancel: vi.fn(),
  ...patch,
});

describe("Style Transfer", () => {
  it("offers the built-in styles and applies the one picked, with its own starting values", async () => {
    const { onOk, last } = open();
    const styles = screen.getByRole("radiogroup", { name: "Built-in styles" });
    expect(within(styles).getAllByRole("radio").map((r) => r.getAttribute("title"))).toEqual(["Oil paint", "Watercolour", "Ink sketch", "Pop poster", "Vintage print", "Pastel chalk", "Two-ink print", "Kraft paper", "Linen canvas"]);
    expect(within(styles).getByRole("radio", { name: "Oil paint" })).toHaveAttribute("aria-checked", "true");
    expect(await screen.findByText(/Drawn by the built-in engine/)).toBeInTheDocument();
    await userEvent.click(within(styles).getByRole("radio", { name: "Linen canvas" }));
    expect(last()).toMatchObject({ style: { type: "preset", preset: "linenCanvas" }, preserveColor: true, texture: 100, simplify: 0 });
    expect(screen.getByRole("switch", { name: "Preserve colours" })).toHaveAttribute("aria-checked", "true");
    await ok();
    expect(onOk).toHaveBeenCalledWith(expect.objectContaining({ kind: "styleTransfer", style: { type: "preset", preset: "linenCanvas" }, strength: 60, seed: 5 }), { limit: "all", output: "smart" });
  });

  it("dials the strength and shapes the look", async () => {
    const { last, onOk } = open();
    fireEvent.change(screen.getByRole("slider", { name: /Strength/ }), { target: { value: "85" } });
    await userEvent.click(screen.getByRole("button", { name: "Shape the look" }));
    fireEvent.change(screen.getByRole("slider", { name: /Simplify/ }), { target: { value: "10" } });
    fireEvent.change(screen.getByRole("slider", { name: /Texture/ }), { target: { value: "30" } });
    fireEvent.change(screen.getByRole("slider", { name: /Mark size/ }), { target: { value: "200" } });
    await userEvent.click(screen.getByRole("switch", { name: "Preserve colours" }));
    expect(last()).toMatchObject({ strength: 85, simplify: 10, texture: 30, scale: 200, preserveColor: true });
    await ok();
    expect(onOk.mock.calls[0][0]).toMatchObject({ strength: 85, scale: 200 });
  });

  it("takes a reference image of the user's own, and offers it again after trying a built-in style", async () => {
    registerStylePicture(REF, pink);
    const { last } = open();
    await userEvent.upload(screen.getByLabelText("Reference image"), new File([new Uint8Array([255, 216, 255])], "brand-sheet.jpg", { type: "image/jpeg" }));
    const mine = await screen.findByRole("radio", { name: "brand-sheet" });
    expect(mine).toHaveAttribute("aria-checked", "true");
    expect(last().style).toEqual({ type: "reference", name: "brand-sheet", src: REF });
    // A flat pink reference: nothing to simplify toward, little surface.
    expect(last().texture).toBeLessThanOrEqual(30);
    await userEvent.click(screen.getByRole("radio", { name: "Ink sketch" }));
    expect(mine).toHaveAttribute("aria-checked", "false");
    await userEvent.click(mine);
    expect(last().style).toEqual({ type: "reference", name: "brand-sheet", src: REF });
  });

  it("refuses what isn't a picture, and a picture it can't keep", async () => {
    open();
    await userEvent.upload(screen.getByLabelText("Reference image"), new File(["x"], "notes.txt", { type: "text/plain" }), { applyAccept: false });
    expect(await screen.findByRole("alert")).toHaveTextContent("Choose a picture file");
    await userEvent.upload(screen.getByLabelText("Reference image"), new File([new Uint8Array([137, 80])], "huge.png", { type: "image/png" }));
    await waitFor(() => expect(screen.getByRole("alert")).toHaveTextContent("too large to keep with the filter"));
  });

  it("limits the look to the selection by default when there is one, or to the layer's mask", async () => {
    const mask = new Uint8ClampedArray(120 * 80).fill(255);
    const { onOk } = open({ limits: { selection: true, mask: true }, limitMasks: { selection: mask, mask } });
    const group = screen.getByRole("group", { name: "Limit to" });
    expect(within(group).getAllByRole("button").map((b) => b.textContent)).toEqual(["Whole layer", "Selection", "Layer mask"]);
    await ok();
    expect(onOk.mock.calls[0][1].limit).toBe("selection");
    await userEvent.click(within(group).getByRole("button", { name: "Layer mask" }));
    await ok();
    expect(onOk.mock.calls[1][1].limit).toBe("mask");
    await userEvent.click(within(group).getByRole("button", { name: "Whole layer" }));
    await ok();
    expect(onOk.mock.calls[2][1].limit).toBe("all");
  });

  it("has nothing to limit to without a selection or a mask, and no output to choose on a smart object", () => {
    open();
    expect(screen.queryByRole("group", { name: "Limit to" })).toBeNull();
    expect(screen.queryByRole("group", { name: "Apply as" })).toBeNull();
  });

  it("applies as a smart filter unless the layer's pixels are asked for", async () => {
    const { onOk } = open({ outputs: ["smart", "pixels"] });
    const group = screen.getByRole("group", { name: "Apply as" });
    expect(screen.getByText(/The layer becomes a smart object/)).toBeInTheDocument();
    await ok();
    expect(onOk.mock.calls[0][1].output).toBe("smart");
    await userEvent.click(within(group).getByRole("button", { name: "Layer pixels" }));
    expect(screen.getByText(/the filter can’t be re-opened/)).toBeInTheDocument();
    await ok();
    expect(onOk.mock.calls[1][1].output).toBe("pixels");
  });

  describe("AI rendering", () => {
    it("says why not when the server is off or has no model, and leads to the model manager", async () => {
      const { rerender } = render(<StyleTransfer settings={defaultStyleTransfer(1)} target="" sample={sample} onChange={() => {}} onOk={() => {}} onCancel={() => {}} />);
      expect(screen.getByText(/The AI server isn’t running, so the built-in engine does the work/)).toBeInTheDocument();
      expect(screen.queryByRole("button", { name: "Render with AI" })).toBeNull();
      const manage = vi.fn();
      rerender(<StyleTransfer settings={defaultStyleTransfer(1)} target="" sample={sample} ai={readyAi({ status: "noModel", model: null, manage })} onChange={() => {}} onOk={() => {}} onCancel={() => {}} />);
      expect(screen.getByText(/has no style model installed/)).toBeInTheDocument();
      await userEvent.click(screen.getByRole("button", { name: "AI models…" }));
      expect(manage).toHaveBeenCalled();
    });

    it("renders with the model for this computer and keeps the result in the settings", async () => {
      const ai = readyAi();
      // The same layer, at twice the sample's size.
      const big: Pixels = { width: 240, height: 160, data: new Uint8ClampedArray(240 * 160 * 4) };
      for (let y = 0; y < 160; y += 1) for (let x = 0; x < 240; x += 1) big.data.set(sample.data.subarray(((y >> 1) * 120 + (x >> 1)) * 4, ((y >> 1) * 120 + (x >> 1)) * 4 + 4), (y * 240 + x) * 4);
      const { last, onOk } = open({ ai, picture: big });
      expect(screen.getByText(/Neural style \(VGG-19\) re-draws the layer in the style.*Works, but slow without a graphics card\./)).toBeInTheDocument();
      await userEvent.click(screen.getByRole("button", { name: "Render with AI" }));
      // The model is sent the larger picture, and the settings as they stand.
      await waitFor(() => expect(ai.render).toHaveBeenCalledWith(big, expect.objectContaining({ strength: 60, style: { type: "preset", preset: "oilPaint" } })));
      await waitFor(() => expect(last().render).toMatchObject({ model: "neural-style", strength: 60 }));
      expect(renderFits(last())).toBe(true);
      expect(screen.getByRole("button", { name: "Render again" })).toBeInTheDocument();
      await ok();
      expect(onOk.mock.calls[0][0].render?.src).toBe("data:image/webp;base64,cmVuZGVy");
    });

    it("keeps the rendering in development too, where React mounts every component twice", async () => {
      const ai = readyAi();
      const onChange = vi.fn<(s: StyleTransferSettings) => void>();
      render(
        <StrictMode>
          <StyleTransfer settings={defaultStyleTransfer(5)} target="" sample={sample} ai={ai} onChange={onChange} onOk={() => {}} onCancel={() => {}} />
        </StrictMode>
      );
      await userEvent.click(screen.getByRole("button", { name: "Render with AI" }));
      expect(await screen.findByText("Showing the AI rendering by neural-style.")).toBeInTheDocument();
      expect(onChange.mock.calls.at(-1)?.[0].render).toMatchObject({ model: "neural-style" });
      expect(screen.queryByRole("progressbar")).toBeNull();
      expect(screen.getByRole("button", { name: "OK" })).toBeEnabled();
    });

    it("shows the rendering while it still fits, and says when it no longer does", async () => {
      const { last } = open({ ai: readyAi() });
      await userEvent.click(screen.getByRole("button", { name: "Render with AI" }));
      expect(await screen.findByText("Showing the AI rendering by neural-style.")).toBeInTheDocument();
      // A lower strength fades it: still the rendering.
      fireEvent.change(screen.getByRole("slider", { name: /Strength/ }), { target: { value: "30" } });
      expect(screen.getByText("Showing the AI rendering by neural-style.")).toBeInTheDocument();
      // A higher one is more than was rendered.
      fireEvent.change(screen.getByRole("slider", { name: /Strength/ }), { target: { value: "90" } });
      expect(screen.getByText("The AI rendering was made at 60 %: render again to push further.")).toBeInTheDocument();
      // Another style: the rendering is of something else, and is dropped with it.
      await userEvent.click(screen.getByRole("radio", { name: "Kraft paper" }));
      expect(last().render).toBeUndefined();
      expect(screen.getByText(/Drawn by the built-in engine/)).toBeInTheDocument();
      expect(screen.getByRole("button", { name: "Render with AI" })).toBeInTheDocument();
    });

    it("says so when another mark size makes the rendering out of date, and removes it when asked", async () => {
      const { last } = open({ ai: readyAi() });
      await userEvent.click(screen.getByRole("button", { name: "Render with AI" }));
      await screen.findByText("Showing the AI rendering by neural-style.");
      await userEvent.click(screen.getByRole("button", { name: "Shape the look" }));
      fireEvent.change(screen.getByRole("slider", { name: /Mark size/ }), { target: { value: "180" } });
      expect(screen.getByText(/The AI rendering no longer matches/)).toBeInTheDocument();
      await userEvent.click(screen.getByRole("button", { name: "Remove rendering" }));
      expect(last().render).toBeUndefined();
      expect(screen.queryByRole("button", { name: "Remove rendering" })).toBeNull();
    });

    it("shows progress with a way to stop, and an error when the model fails", async () => {
      let fail: (e: Error) => void = () => {};
      const ai = readyAi({ render: vi.fn(() => new Promise<StyleRender>((_, reject) => (fail = reject))), progress: { fraction: 0.4, message: "Restyling with neural-style…" } });
      open({ ai });
      await userEvent.click(screen.getByRole("button", { name: "Render with AI" }));
      const bar = await screen.findByRole("progressbar");
      expect(bar).toHaveAttribute("aria-valuenow", "40");
      expect(screen.getByText("Restyling with neural-style…")).toBeInTheDocument();
      expect(screen.getByRole("button", { name: "OK" })).toBeDisabled();
      await userEvent.click(screen.getByRole("button", { name: "Stop" }));
      expect(ai.cancel).toHaveBeenCalled();
      fail(new Error("out of memory"));
      expect(await screen.findByRole("alert")).toHaveTextContent("out of memory");
      expect(screen.queryByRole("progressbar")).toBeNull();
      expect(screen.getByRole("button", { name: "OK" })).toBeEnabled();
    });

    it("says nothing when a rendering was stopped, and stops the model when closed mid-render", async () => {
      const ai = readyAi({ render: vi.fn(async () => Promise.reject(new AiError("Cancelled", "cancelled"))) });
      open({ ai });
      await userEvent.click(screen.getByRole("button", { name: "Render with AI" }));
      await waitFor(() => expect(screen.getByRole("button", { name: "OK" })).toBeEnabled());
      expect(screen.queryByRole("alert")).toBeNull();

      const hanging = readyAi({ render: vi.fn(() => new Promise<StyleRender>(() => {})) });
      const second = render(<StyleTransfer settings={defaultStyleTransfer(1)} target="" sample={sample} ai={hanging} onChange={() => {}} onOk={() => {}} onCancel={() => {}} />);
      await userEvent.click(within(second.container).getByRole("button", { name: "Render with AI" }));
      second.unmount();
      expect(hanging.cancel).toHaveBeenCalled();
    });
  });

  it("compares with the layer as it is, and applies even where the layer can't be previewed", async () => {
    const { onOk, rerender } = open();
    await userEvent.click(screen.getByRole("button", { name: "Show original" }));
    expect(screen.getByRole("button", { name: "Show result" })).toBeInTheDocument();
    rerender(<StyleTransfer settings={defaultStyleTransfer(5)} target="" sample={null} onChange={() => {}} onOk={onOk} onCancel={() => {}} />);
    expect(screen.getAllByText("Reading the layer…").length).toBeGreaterThan(0);
    await ok();
    expect(onOk).toHaveBeenCalled();
  });
});
