import { describe, expect, it } from "vitest";
import type { Rgba } from "../selection/wand";
import type { ChannelView } from "./channels";
import {
  DEFAULT_CHANNEL_VIEW,
  channelPixels,
  colorRestriction,
  copyChannelName,
  mergeChannels,
  nextChannelName,
  normalizeChannels,
  pruneView,
  selectAlpha,
  selectColor,
  selectComposite,
  toggleEye,
  viewFilterId,
  viewMatrix,
  quickMaskOf,
  selectQuickMask,
  filmFilterId,
  SELECTED_FILTER_ID,
  OVERLAY_FILTER_ID,
} from "./channels";

const img = (...pixels: [number, number, number, number][]): Rgba => ({
  width: pixels.length,
  height: 1,
  data: Uint8ClampedArray.from(pixels.flat()),
});
const px = (r: Rgba, i = 0) => Array.from(r.data.slice(i * 4, i * 4 + 4));

const PNG = "data:image/png;base64,iVBORw0KGgo=";

describe("the channel view", () => {
  it("starts in full colour, editing every channel", () => {
    expect(DEFAULT_CHANNEL_VIEW.shown).toEqual(["r", "g", "b"]);
    expect(colorRestriction(DEFAULT_CHANNEL_VIEW)).toBeNull();
  });

  it("clicking a colour channel shows and targets it alone", () => {
    const v = selectColor(DEFAULT_CHANNEL_VIEW, "g");
    expect(v.shown).toEqual(["g"]);
    expect(colorRestriction(v)).toEqual(["g"]);
  });

  it("Shift-click adds a channel to the target, in r, g, b order, and takes it away again", () => {
    const two = selectColor(selectColor(DEFAULT_CHANNEL_VIEW, "b"), "r", true);
    expect(two.shown).toEqual(["r", "b"]);
    expect(colorRestriction(two)).toEqual(["r", "b"]);
    expect(colorRestriction(selectColor(two, "b", true))).toEqual(["r"]);
    // The last one stays.
    expect(colorRestriction(selectColor(selectColor(DEFAULT_CHANNEL_VIEW, "r"), "r", true))).toEqual(["r"]);
  });

  it("clicking the composite goes back to everything", () => {
    expect(selectComposite()).toEqual(DEFAULT_CHANNEL_VIEW);
  });

  it("clicking an alpha channel shows it alone and targets it", () => {
    const v = selectAlpha("a1");
    expect(v).toEqual({ shown: [], alphaShown: ["a1"], target: { kind: "alpha", id: "a1" } });
    expect(colorRestriction(v)).toBeNull();
  });

  it("an eye changes what is shown, never what is edited", () => {
    const v = toggleEye(DEFAULT_CHANNEL_VIEW, { kind: "color", channel: "g" });
    expect(v.shown).toEqual(["r", "b"]);
    expect(v.target).toEqual(DEFAULT_CHANNEL_VIEW.target);
    expect(toggleEye(v, { kind: "color", channel: "g" }).shown).toEqual(["r", "g", "b"]);
  });

  it("the last thing showing can't be hidden", () => {
    const red = selectColor(DEFAULT_CHANNEL_VIEW, "r");
    expect(toggleEye(red, { kind: "color", channel: "r" })).toBe(red);
    expect(toggleEye(DEFAULT_CHANNEL_VIEW, { kind: "composite" })).toBe(DEFAULT_CHANNEL_VIEW);
    const alpha = selectAlpha("a1");
    expect(toggleEye(alpha, { kind: "alpha", id: "a1" })).toBe(alpha);
  });

  it("the composite's eye brings the colour channels in beside an alpha channel, and takes them out", () => {
    const both = toggleEye(selectAlpha("a1"), { kind: "composite" });
    expect(both.shown).toEqual(["r", "g", "b"]);
    expect(both.alphaShown).toEqual(["a1"]);
    expect(both.target).toEqual({ kind: "alpha", id: "a1" });
    expect(toggleEye(both, { kind: "composite" }).shown).toEqual([]);
  });

  it("Alt-click on an eye shows that channel alone", () => {
    const v = toggleEye(toggleEye(DEFAULT_CHANNEL_VIEW, { kind: "alpha", id: "a1" }), { kind: "color", channel: "b" }, true);
    expect(v.shown).toEqual(["b"]);
    expect(v.alphaShown).toEqual([]);
  });

  it("a deleted alpha channel leaves the view on the composite, or on what is left", () => {
    expect(pruneView(selectAlpha("gone"), [])).toEqual(DEFAULT_CHANNEL_VIEW);
    const v: ChannelView = { shown: ["r"], alphaShown: ["gone", "kept"], target: { kind: "color", channels: ["r"] } };
    expect(pruneView(v, ["kept"])).toEqual({ ...v, alphaShown: ["kept"] });
    const same = selectAlpha("kept");
    expect(pruneView(same, ["kept"])).toBe(same);
  });

  it("names a filter for every partial set, and none for full colour", () => {
    expect(viewFilterId(["r", "g", "b"])).toBeNull();
    expect(viewMatrix(["b", "g", "r"])).toBeNull();
    expect(viewFilterId(["g", "r"])).toBe("channel-view-rg");
    expect(viewFilterId([])).toBe("channel-view-none");
    // One channel alone is a grey picture of it…
    expect(viewMatrix(["g"])).toBe("0 1 0 0 0  0 1 0 0 0  0 1 0 0 0  0 0 0 1 0");
    // …two keep their colours.
    expect(viewMatrix(["r", "b"])).toBe("1 0 0 0 0  0 0 0 0 0  0 0 1 0 0  0 0 0 1 0");
  });
});

describe("channel pixels", () => {
  it("takes one channel out of a picture; transparent pixels are black", () => {
    const p = img([200, 100, 50, 255], [200, 100, 50, 0]);
    expect(Array.from(channelPixels(p, "r"))).toEqual([200, 0]);
    expect(Array.from(channelPixels(p, "b"))).toEqual([50, 0]);
    expect(Array.from(channelPixels(img([255, 255, 255, 255], [0, 0, 0, 255]), "rgb"))).toEqual([255, 0]);
  });

  it("an edit held to one channel leaves the others as they were", () => {
    const before = img([10, 20, 30, 255]);
    const after = img([200, 200, 200, 255]);
    expect(px(mergeChannels(before, after, ["r"]))).toEqual([200, 20, 30, 255]);
    expect(px(mergeChannels(before, after, ["g", "b"]))).toEqual([10, 200, 200, 255]);
    expect(px(mergeChannels(before, after, ["r", "g", "b"]))).toEqual([200, 200, 200, 255]);
  });

  it("paint over nothing has only the targeted channel: white in Red alone is red", () => {
    expect(px(mergeChannels(null, img([255, 255, 255, 255]), ["r"]))).toEqual([255, 0, 0, 255]);
    expect(px(mergeChannels(img([9, 9, 9, 0]), img([255, 255, 255, 128]), ["g"]))).toEqual([0, 255, 0, 128]);
  });

  it("erasing empties the targeted channel and keeps the layer opaque", () => {
    const before = img([200, 100, 50, 255]);
    expect(px(mergeChannels(before, img([200, 100, 50, 0]), ["r"]))).toEqual([0, 100, 50, 255]);
    expect(px(mergeChannels(before, img([200, 100, 50, 128]), ["r"]))).toEqual([100, 100, 50, 255]);
  });

  it("untouched pixels come through unchanged", () => {
    const before = img([1, 2, 3, 77], [0, 0, 0, 0]);
    expect(mergeChannels(before, before, ["b"]).data).toEqual(before.data);
  });
});

describe("alpha channels on a design", () => {
  it("names new channels and copies", () => {
    expect(nextChannelName([])).toBe("Alpha 1");
    expect(nextChannelName([{ name: "Alpha 1" }, { name: "Alpha 3" }])).toBe("Alpha 2");
    expect(copyChannelName("Red", [])).toBe("Red copy");
    expect(copyChannelName("Red", [{ name: "Red copy" }])).toBe("Red copy 2");
  });

  it("reads stored channels back, dropping what isn't one", () => {
    const out = normalizeChannels([
      { id: "a", name: "Sky", src: PNG, pxWidth: 10, pxHeight: 5 },
      { id: "a", name: "", src: PNG, pxWidth: 10, pxHeight: 5 },
      { id: "b", name: "Remote", src: "https://example.com/x.png", pxWidth: 10, pxHeight: 5 },
      { id: "c", name: "Huge", src: PNG, pxWidth: 1e6, pxHeight: 5 },
      "nonsense",
    ]);
    expect(out).toHaveLength(2);
    expect(out[0]).toEqual({ id: "a", name: "Sky", src: PNG, pxWidth: 10, pxHeight: 5 });
    expect(out[1].id).not.toBe("a");
    expect(out[1].name).toBe("Alpha");
    expect(normalizeChannels(undefined)).toEqual([]);
  });

  it("keeps a design's Quick Mask, and only one", () => {
    const out = normalizeChannels([
      { id: "a", name: "Sky", src: PNG, pxWidth: 10, pxHeight: 5 },
      { id: "q", name: "Quick Mask", src: PNG, pxWidth: 10, pxHeight: 5, quick: true },
      { id: "r", name: "Quick Mask", src: PNG, pxWidth: 10, pxHeight: 5, quick: true },
      { id: "s", name: "Odd", src: PNG, pxWidth: 10, pxHeight: 5, quick: "yes" },
    ]);
    expect(out.map((c) => !!c.quick)).toEqual([false, true, false, false]);
    expect(quickMaskOf(out)?.id).toBe("q");
    expect(quickMaskOf(out.slice(0, 1))).toBeNull();
  });
});

describe("Quick Mask", () => {
  it("shows the label in colour under the mask, and sends edits to the mask", () => {
    const v = selectQuickMask("q");
    expect(v).toEqual({ shown: ["r", "g", "b"], alphaShown: ["q"], target: { kind: "alpha", id: "q" } });
    // Edits reach every colour channel of nothing: they go to the mask.
    expect(colorRestriction(v)).toBeNull();
    // Leaving the mode removes the channel: the view is the ordinary one again.
    expect(pruneView(v, [])).toEqual(DEFAULT_CHANNEL_VIEW);
  });

  it("draws its film over the selected areas, or the masked ones", () => {
    expect(filmFilterId("selected")).toBe(SELECTED_FILTER_ID);
    expect(filmFilterId("overlay")).toBe(OVERLAY_FILTER_ID);
    expect(filmFilterId("gray")).toBeNull();
  });
});
