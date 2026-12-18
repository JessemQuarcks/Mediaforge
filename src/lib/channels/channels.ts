/**
 * Channels: the label's red, green and blue channels, the composite, and
 * alpha channels (saved selections).
 *
 * Two things live here, both pure. The *view* — which channels are shown on
 * the canvas and which ones edits land on — is per-document view state, like
 * zoom: never saved, never an undo step. The *pixels* — taking one channel
 * out of a picture, and writing a stroke into some channels of a layer while
 * the others stay as they were.
 */
import type { AlphaChannel } from "../../types";
import { isMaskSrc } from "../masks";
import { asString, isRecord } from "../sanitize";
import { newId } from "../units";
import type { Rgba } from "../selection/wand";
import { tr } from "../../i18n";

export type ColorChannel = "r" | "g" | "b";

export const COLOR_CHANNELS: ColorChannel[] = ["r", "g", "b"];

export const COLOR_CHANNEL_NAMES: Record<ColorChannel, string> = { get r() { return tr("common.red"); }, get g() { return tr("common.green"); }, get b() { return tr("common.blue"); } };

const OFFSET: Record<ColorChannel, number> = { r: 0, g: 1, b: 2 };

/** What edits land on: some (usually all) of the colour channels, or one alpha channel. */
export type ChannelTarget = { kind: "color"; channels: ColorChannel[] } | { kind: "alpha"; id: string };

export interface ChannelView {
  /** The colour channels shown. All three is the ordinary, full-colour view. */
  shown: ColorChannel[];
  /** The alpha channels shown, by id. */
  alphaShown: string[];
  target: ChannelTarget;
}

export const DEFAULT_CHANNEL_VIEW: ChannelView = {
  shown: COLOR_CHANNELS,
  alphaShown: [],
  target: { kind: "color", channels: COLOR_CHANNELS },
};

/** In r, g, b order, without repeats. */
const ordered = (channels: Iterable<ColorChannel>): ColorChannel[] => {
  const set = new Set(channels);
  return COLOR_CHANNELS.filter((c) => set.has(c));
};

export const isDefaultView = (v: ChannelView) =>
  v.shown.length === 3 && v.alphaShown.length === 0 && v.target.kind === "color" && v.target.channels.length === 3;

/** Click the composite row: everything shown in colour, edits on all of it. */
export const selectComposite = (): ChannelView => DEFAULT_CHANNEL_VIEW;

/**
 * Click a colour channel's row: it alone is shown (in grey) and edited.
 * With `extend` (Shift-click) it joins or leaves the channels already
 * targeted instead — two channels show in their colours.
 */
export const selectColor = (view: ChannelView, channel: ColorChannel, extend = false): ChannelView => {
  if (!extend || view.target.kind !== "color") return { shown: [channel], alphaShown: [], target: { kind: "color", channels: [channel] } };
  const now = new Set(view.target.channels);
  if (now.has(channel)) now.delete(channel);
  else now.add(channel);
  // The last one can't be dropped: something is always targeted.
  const channels = now.size ? ordered(now) : [channel];
  return { shown: channels, alphaShown: [], target: { kind: "color", channels } };
};

/** The Quick Mask channel of a design, while it is in Quick Mask mode. */
export const quickMaskOf = (alpha: AlphaChannel[]): AlphaChannel | null => alpha.find((c) => c.quick) ?? null;

/** Quick Mask mode: the label in full colour with the mask as a film over it, and edits on the mask. */
export const selectQuickMask = (id: string): ChannelView => ({ shown: COLOR_CHANNELS, alphaShown: [id], target: { kind: "alpha", id } });

/** Click an alpha channel's row: it alone is shown (as a grey picture) and edited. */
export const selectAlpha = (id: string): ChannelView => ({ shown: [], alphaShown: [id], target: { kind: "alpha", id } });

/** What an eye belongs to: the composite, a colour channel, or an alpha channel (by id). */
export type EyeKey = { kind: "composite" } | { kind: "color"; channel: ColorChannel } | { kind: "alpha"; id: string };

/**
 * Click an eye. Only what is shown changes, never what is edited. The
 * composite's eye shows all three colour channels (and hides them all only
 * when an alpha channel is left to look at); the last thing showing can't be
 * hidden. With `solo` (Alt-click) everything else is hidden instead.
 */
export const toggleEye = (view: ChannelView, key: EyeKey, solo = false): ChannelView => {
  if (solo) {
    if (key.kind === "composite") return { ...view, shown: COLOR_CHANNELS, alphaShown: [] };
    if (key.kind === "color") return { ...view, shown: [key.channel], alphaShown: [] };
    return { ...view, shown: [], alphaShown: [key.id] };
  }
  if (key.kind === "composite") {
    const all = view.shown.length === 3;
    if (all && view.alphaShown.length === 0) return view;
    return { ...view, shown: all ? [] : COLOR_CHANNELS };
  }
  if (key.kind === "color") {
    const on = view.shown.includes(key.channel);
    if (on && view.shown.length === 1 && view.alphaShown.length === 0) return view;
    return { ...view, shown: on ? view.shown.filter((c) => c !== key.channel) : ordered([...view.shown, key.channel]) };
  }
  const on = view.alphaShown.includes(key.id);
  if (on && view.alphaShown.length === 1 && view.shown.length === 0) return view;
  return { ...view, alphaShown: on ? view.alphaShown.filter((id) => id !== key.id) : [...view.alphaShown, key.id] };
};

/** The view once alpha channels have gone (deleted, undone): never left looking at, or editing, nothing. */
export const pruneView = (view: ChannelView, alphaIds: string[]): ChannelView => {
  const alphaShown = view.alphaShown.filter((id) => alphaIds.includes(id));
  const targetGone = view.target.kind === "alpha" && !alphaIds.includes(view.target.id);
  if (alphaShown.length === view.alphaShown.length && !targetGone) return view;
  if (targetGone) return DEFAULT_CHANNEL_VIEW;
  return { ...view, alphaShown, shown: view.shown.length === 0 && alphaShown.length === 0 ? COLOR_CHANNELS : view.shown };
};

/** The colour channels edits are held to, or null when they reach all of them (or go to an alpha channel). */
export const colorRestriction = (view: ChannelView): ColorChannel[] | null =>
  view.target.kind === "color" && view.target.channels.length < 3 ? view.target.channels : null;

/* -------------------------------------------------------------------------
 * The canvas view
 * ---------------------------------------------------------------------- */

/**
 * The colour matrix (feColorMatrix "matrix" values) that shows only these
 * channels: one alone as a grey picture, two in their own colours, none as
 * black. Null for all three — nothing to change.
 */
export const viewMatrix = (shown: ColorChannel[]): string | null => {
  const on = ordered(shown);
  if (on.length === 3) return null;
  const row = (cols: [number, number, number]) => `${cols.join(" ")} 0 0`;
  const alpha = "0 0 0 1 0";
  if (on.length === 1) {
    const pick: [number, number, number] = [on[0] === "r" ? 1 : 0, on[0] === "g" ? 1 : 0, on[0] === "b" ? 1 : 0];
    return [row(pick), row(pick), row(pick), alpha].join("  ");
  }
  const keep = (c: ColorChannel): [number, number, number] =>
    on.includes(c) ? [c === "r" ? 1 : 0, c === "g" ? 1 : 0, c === "b" ? 1 : 0] : [0, 0, 0];
  return [row(keep("r")), row(keep("g")), row(keep("b")), alpha].join("  ");
};

/** The id of the SVG filter (see ChannelFilters) for a set of shown channels; null for all three. */
export const viewFilterId = (shown: ColorChannel[]): string | null => {
  const on = ordered(shown);
  return on.length === 3 ? null : `channel-view-${on.join("") || "none"}`;
};

/** The CSS `filter` that shows only these colour channels; undefined for all three. */
export const viewFilterCss = (shown: ColorChannel[]): string | undefined => {
  const id = viewFilterId(shown);
  return id ? `url(#${id})` : undefined;
};

/** Every set of shown channels that needs a filter. */
export const VIEW_FILTER_SETS: ColorChannel[][] = [[], ["r"], ["g"], ["b"], ["r", "g"], ["r", "b"], ["g", "b"]];

/** The filter that turns a grey alpha-channel picture into a red overlay over what it leaves unselected. */
export const OVERLAY_FILTER_ID = "channel-view-overlay";
/** The same film the other way round: red over what the channel selects (Quick Mask, colour on selected areas). */
export const SELECTED_FILTER_ID = "channel-view-overlay-selected";

/** How an alpha channel shows on the canvas: a grey picture, or a red film over its unselected ("overlay") or selected parts. */
export type ChannelFilm = "gray" | "overlay" | "selected";

/** The filter that draws a channel as this film; null for the plain grey picture. */
export const filmFilterId = (film: ChannelFilm): string | null =>
  film === "overlay" ? OVERLAY_FILTER_ID : film === "selected" ? SELECTED_FILTER_ID : null;

/* -------------------------------------------------------------------------
 * Pixels
 * ---------------------------------------------------------------------- */

/** One channel of a picture as a grey buffer; the composite ("rgb") is its luminance. Transparent pixels are black. */
export const channelPixels = (img: Rgba, channel: ColorChannel | "rgb"): Uint8ClampedArray => {
  const n = img.width * img.height;
  const out = new Uint8ClampedArray(n);
  const d = img.data;
  if (channel === "rgb") {
    for (let i = 0; i < n; i += 1) {
      const lum = 0.299 * d[i * 4] + 0.587 * d[i * 4 + 1] + 0.114 * d[i * 4 + 2];
      out[i] = Math.round((lum * d[i * 4 + 3]) / 255);
    }
    return out;
  }
  const o = OFFSET[channel];
  for (let i = 0; i < n; i += 1) out[i] = Math.round((d[i * 4 + o] * d[i * 4 + 3]) / 255);
  return out;
};

/**
 * An edit held to some colour channels. `after` is the layer as the tool
 * left it (painted, filled, retouched — on every channel); `before` is the
 * layer as it was (null: a new, empty one). The result takes the targeted
 * channels from `after` and keeps the rest from `before`.
 *
 * Transparency is shared by all channels, so: where the edit added paint
 * over nothing, the untargeted channels are 0 (painting white in Red alone
 * gives red); where it erased, the layer keeps its opacity and the targeted
 * channels fade to 0 instead — erasing a channel empties that channel.
 */
export const mergeChannels = (before: Rgba | null, after: Rgba, channels: ColorChannel[]): Rgba => {
  const n = after.width * after.height;
  const out = new Uint8ClampedArray(after.data);
  if (channels.length === 3) return { width: after.width, height: after.height, data: out };
  const old = before && before.width === after.width && before.height === after.height ? before.data : null;
  const targeted = [false, false, false];
  for (const c of channels) targeted[OFFSET[c]] = true;
  for (let i = 0; i < n; i += 1) {
    const p = i * 4;
    const a0 = old ? old[p + 3] : 0;
    const a1 = after.data[p + 3];
    const erased = a1 < a0;
    for (let k = 0; k < 3; k += 1) {
      if (targeted[k]) {
        if (erased) out[p + k] = Math.round((old![p + k] * a1) / a0);
      } else {
        out[p + k] = a0 > 0 ? old![p + k] : 0;
      }
    }
    if (erased) out[p + 3] = a0;
  }
  return { width: after.width, height: after.height, data: out };
};

/* -------------------------------------------------------------------------
 * Alpha channels on a design
 * ---------------------------------------------------------------------- */

export const MAX_ALPHA_CHANNELS = 50;
/** Longest side of a stored channel, px (the selection grid never exceeds it). */
const MAX_CHANNEL_PX = 4096;

/** "Alpha 1", "Alpha 2", …: the first not in use. */
export const nextChannelName = (channels: Pick<AlphaChannel, "name">[]): string => {
  const used = new Set(channels.map((c) => c.name));
  let n = 1;
  while (used.has(`Alpha ${n}`)) n += 1;
  return tr("channels.channels.alphaN", { n });
};

/** "Red copy", then "Red copy 2", … */
export const copyChannelName = (name: string, channels: Pick<AlphaChannel, "name">[]): string => {
  const used = new Set(channels.map((c) => c.name));
  const base = tr("channels.channels.nameCopy", { name });
  if (!used.has(base)) return base;
  let n = 2;
  while (used.has(`${base} ${n}`)) n += 1;
  return `${base} ${n}`;
};

/** Stored alpha channels, checked one by one: ids unique, only embedded PNGs, sane sizes. */
export const normalizeChannels = (v: unknown): AlphaChannel[] => {
  if (!Array.isArray(v)) return [];
  const seen = new Set<string>();
  const out: AlphaChannel[] = [];
  let quick = false;
  for (const item of v) {
    if (out.length >= MAX_ALPHA_CHANNELS) break;
    if (!isRecord(item) || !isMaskSrc(item.src)) continue;
    const w = Number(item.pxWidth);
    const h = Number(item.pxHeight);
    if (!Number.isInteger(w) || !Number.isInteger(h) || w < 1 || h < 1 || w > MAX_CHANNEL_PX || h > MAX_CHANNEL_PX) continue;
    let id = asString(item.id, "", 100) || newId();
    if (seen.has(id)) id = newId();
    seen.add(id);
    out.push({
      id,
      name: asString(item.name, tr("channels.channels.alpha"), 120) || tr("channels.channels.alpha"),
      src: item.src,
      pxWidth: w,
      pxHeight: h,
      // One Quick Mask at most: a second would be a mode within a mode.
      ...(item.quick === true && !quick ? { quick: true as const } : {}),
    });
    if (item.quick === true) quick = true;
  }
  return out;
};
