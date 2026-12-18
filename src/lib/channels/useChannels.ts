/**
 * The Channels panel's state and commands for the active design: what is
 * shown and targeted (view state, per document), and everything that makes,
 * loads, renames or removes an alpha channel. Alpha channels live on the
 * design, so each change is an undo step and is saved with the project.
 */
import { useCallback, useMemo, useRef, useState } from "react";
import type { AlphaChannel, LabelDesign } from "../../types";
import { isGrayscale } from "../colorMode";
import { newId } from "../units";
import type { Selection, SelectionMode, SelectionSize } from "../selection/mask";
import { resizeGray, withData } from "../selection/mask";
import { composeRgba } from "../selection/compose";
import { decodeToGray, encodeGrayPng } from "../selection/pixels";
import type { ChannelView, ColorChannel, EyeKey } from "./channels";
import {
  COLOR_CHANNEL_NAMES,
  COLOR_CHANNELS,
  DEFAULT_CHANNEL_VIEW,
  MAX_ALPHA_CHANNELS,
  channelPixels,
  copyChannelName,
  nextChannelName,
  pruneView,
  quickMaskOf,
  selectAlpha,
  selectColor,
  selectComposite,
  selectQuickMask,
  toggleEye,
} from "./channels";
import { tr } from "../../i18n";

/** A channel to read: the composite, a colour channel, or an alpha channel. */
export type ChannelSource = { kind: "composite" } | { kind: "color"; channel: ColorChannel } | { kind: "alpha"; id: string };

interface Deps {
  design: LabelDesign;
  /** The selection grid of the design. */
  size: SelectionSize;
  selection: Selection | null;
  /** Combine a shape with the selection, as an undo step. */
  applySelection: (shape: Selection, mode: SelectionMode, label?: string) => void;
  /** Change the design from its latest state, as an undo step called `label`. */
  updateDesign: (updater: (design: LabelDesign) => LabelDesign, key: string, label?: string) => void;
  previewNumber: number;
  notify: (tone: "info" | "error", message: string) => void;
}

const NONE: AlphaChannel[] = [];

/**
 * Pixels of the channels used lately, by their PNG. Saving a selection and
 * loading it back (the usual round trip) then never waits on a PNG decode.
 */
const pixelCache = new Map<string, Uint8ClampedArray>();
const PIXEL_CACHE_SIZE = 8;
const remember = (src: string, data: Uint8ClampedArray) => {
  pixelCache.delete(src);
  pixelCache.set(src, data);
  while (pixelCache.size > PIXEL_CACHE_SIZE) pixelCache.delete(pixelCache.keys().next().value as string);
};

/** An alpha channel's pixels at its own size, or null where this browser can't decode it. */
export const alphaPixels = async (ch: AlphaChannel): Promise<Uint8ClampedArray | null> => {
  const hit = pixelCache.get(ch.src);
  if (hit) return hit;
  const data = await decodeToGray(ch.src, ch.pxWidth, ch.pxHeight);
  if (data) remember(ch.src, data);
  return data;
};

const withChannels = (d: LabelDesign, channels: AlphaChannel[]): LabelDesign => {
  const { channels: _old, ...rest } = d;
  void _old;
  return channels.length ? { ...rest, channels } : rest;
};

export const useChannels = ({ design, size, selection, applySelection, updateDesign, previewNumber, notify }: Deps) => {
  const [views, setViews] = useState<Record<string, ChannelView>>({});
  const alpha = design.channels ?? NONE;
  const gray = isGrayscale(design);

  const stored = views[design.id] ?? DEFAULT_CHANNEL_VIEW;
  const view = useMemo(() => {
    const pruned = pruneView(
      stored,
      alpha.map((c) => c.id)
    );
    // A grey document has one colour channel: it is shown and edited whole.
    if (!gray) return pruned;
    const partial = pruned.shown.length > 0 && pruned.shown.length < 3;
    const held = pruned.target.kind === "color" && pruned.target.channels.length < 3;
    if (!partial && !held) return pruned;
    return { ...pruned, shown: partial ? COLOR_CHANNELS : pruned.shown, target: held ? DEFAULT_CHANNEL_VIEW.target : pruned.target };
  }, [stored, alpha, gray]);

  const latest = useRef({ design, size, selection, view, previewNumber, alpha });
  latest.current = { design, size, selection, view, previewNumber, alpha };

  const setView = useCallback((next: ChannelView | ((v: ChannelView) => ChannelView)) => {
    const id = latest.current.design.id;
    const value = typeof next === "function" ? next(latest.current.view) : next;
    latest.current = { ...latest.current, view: value };
    setViews((m) => ({ ...m, [id]: value }));
  }, []);

  const showComposite = useCallback(() => setView(selectComposite()), [setView]);
  const pickColor = useCallback((channel: ColorChannel, extend = false) => setView((v) => selectColor(v, channel, extend)), [setView]);
  const pickAlpha = useCallback((id: string) => setView(selectAlpha(id)), [setView]);
  const eye = useCallback((key: EyeKey, solo = false) => setView((v) => toggleEye(v, key, solo)), [setView]);

  /* ---------- alpha channels ---------- */

  const add = useCallback(
    (name: string | undefined, data: Uint8ClampedArray, width: number, height: number, label: string, quick = false): string | null => {
      if (latest.current.alpha.length >= MAX_ALPHA_CHANNELS) {
        notify("error", tr("channels.useChannels.aDesignCanHoldMaxalphachannelsAlpha", { maxAlphaChannels: MAX_ALPHA_CHANNELS }));
        return null;
      }
      const src = encodeGrayPng(data, width, height);
      remember(src, data);
      const id = newId();
      updateDesign(
        (d) => {
          const now = d.channels ?? [];
          if (now.length >= MAX_ALPHA_CHANNELS) return d;
          // Never two Quick Masks.
          if (quick && now.some((c) => c.quick)) return d;
          return withChannels(d, [
            ...now,
            { id, name: name?.trim() || nextChannelName(now), src, pxWidth: width, pxHeight: height, ...(quick ? { quick: true as const } : {}) },
          ]);
        },
        `channel:add:${id}`,
        label
      );
      return id;
    },
    [notify, updateDesign]
  );

  /** Select ▸ Save Selection: the selection as a new alpha channel. Returns its id. */
  const saveSelection = useCallback(
    (name?: string): string | null => {
      const { selection: s } = latest.current;
      if (!s) {
        notify("info", tr("channels.useChannels.makeASelectionFirstThenSave"));
        return null;
      }
      return add(name, s.data, s.width, s.height, "Save Selection");
    },
    [add, notify]
  );

  /** A new, empty (black: nothing selected) alpha channel, ready to paint on. */
  const create = useCallback((): string | null => {
    const { size: sz } = latest.current;
    const id = add(undefined, new Uint8ClampedArray(sz.width * sz.height), sz.width, sz.height, "New Channel");
    if (id) pickAlpha(id);
    return id;
  }, [add, pickAlpha]);

  /** A channel's pixels over the selection grid. */
  const read = useCallback(
    async (source: ChannelSource): Promise<Uint8ClampedArray | null> => {
      const { design: d, size: sz, previewNumber: n, alpha: list } = latest.current;
      if (source.kind === "alpha") {
        const ch = list.find((c) => c.id === source.id);
        const data = ch ? await alphaPixels(ch) : null;
        return ch && data ? resizeGray(data, ch.pxWidth, ch.pxHeight, sz.width, sz.height) : null;
      }
      const rgba = await composeRgba(d, { pxPerMm: sz.pxPerMm, number: n });
      if (!rgba || rgba.width !== sz.width || rgba.height !== sz.height) return null;
      return channelPixels(rgba, source.kind === "composite" || isGrayscale(d) ? "rgb" : source.channel);
    },
    []
  );

  const nameOf = useCallback((source: ChannelSource): string => {
    const { design: d, alpha: list } = latest.current;
    if (source.kind === "alpha") return list.find((c) => c.id === source.id)?.name ?? tr("channels.useChannels.alpha");
    if (source.kind === "composite") return isGrayscale(d) ? tr("common.gray") : "RGB";
    return COLOR_CHANNEL_NAMES[source.channel];
  }, []);

  /** Load a channel as the selection: its light parts are selected. Ctrl-click in the panel. */
  const load = useCallback(
    async (source: ChannelSource, mode: SelectionMode = "new") => {
      const data = await read(source);
      if (!data) {
        notify("error", tr("channels.useChannels.couldntReadTheSourceChannelIn", { source: nameOf(source) }));
        return;
      }
      applySelection(withData(latest.current.size, data), mode, tr("common.loadSelection"));
    },
    [applySelection, nameOf, notify, read]
  );

  /** Duplicate Channel: any channel — a colour one too — as a new alpha channel. */
  const duplicate = useCallback(
    async (source: ChannelSource): Promise<string | null> => {
      const data = await read(source);
      if (!data) {
        notify("error", tr("channels.useChannels.couldntReadTheSourceChannelIn", { source: nameOf(source) }));
        return null;
      }
      const { size: sz, alpha: list } = latest.current;
      return add(copyChannelName(nameOf(source), list), data, sz.width, sz.height, "Duplicate Channel");
    },
    [add, nameOf, notify, read]
  );

  const rename = useCallback(
    (id: string, name: string) => {
      const clean = name.trim();
      if (!clean) return;
      updateDesign(
        (d) => withChannels(d, (d.channels ?? []).map((c) => (c.id === id && c.name !== clean ? { ...c, name: clean } : c))),
        `channel:rename:${id}`,
        tr("channels.useChannels.renameChannel")
      );
    },
    [updateDesign]
  );

  const remove = useCallback(
    (id: string, label = tr("channels.useChannels.deleteChannel")) =>
      updateDesign(
        (d) => (d.channels?.some((c) => c.id === id) ? withChannels(d, d.channels.filter((c) => c.id !== id)) : d),
        `channel:remove:${id}:${Date.now()}`,
        label
      ),
    [updateDesign]
  );

  /* ---------- Quick Mask ---------- */

  /**
   * Enter Quick Mask mode: the selection (or, with none, nothing) becomes a
   * channel to paint on. Returns its id; null when the design is already in
   * the mode or can hold no more channels.
   */
  const enterQuick = useCallback(
    (label: string): string | null => {
      const { selection: s, size: sz, alpha: list } = latest.current;
      if (list.some((c) => c.quick)) return null;
      const data = s && s.width === sz.width && s.height === sz.height ? s.data : new Uint8ClampedArray(sz.width * sz.height);
      return add(tr("channels.useChannels.quickMask"), data, sz.width, sz.height, label, true);
    },
    [add]
  );

  /** Show the label with the Quick Mask as a film over it, and send edits to the mask. */
  const pickQuick = useCallback((id: string) => setView(selectQuickMask(id)), [setView]);

  /** Swap what the Quick Mask selects and what it leaves out, as an undo step called `label`. */
  const invertAlpha = useCallback(
    async (id: string, label: string): Promise<boolean> => {
      const ch = latest.current.alpha.find((c) => c.id === id);
      const data = ch ? await alphaPixels(ch) : null;
      if (!ch || !data) return false;
      const inverted = Uint8ClampedArray.from(data, (v) => 255 - v);
      const src = encodeGrayPng(inverted, ch.pxWidth, ch.pxHeight);
      remember(src, inverted);
      updateDesign(
        (d) => withChannels(d, (d.channels ?? []).map((c) => (c.id === id ? { ...c, src } : c))),
        `channel:invert:${id}:${Date.now()}`,
        label
      );
      return true;
    },
    [updateDesign]
  );

  /** New pixels for an alpha channel (a brush stroke, a fill), as an undo step called `label`. */
  const write = useCallback(
    (id: string, src: string, pxWidth: number, pxHeight: number, label: string) =>
      updateDesign(
        (d) => withChannels(d, (d.channels ?? []).map((c) => (c.id === id ? { ...c, src, pxWidth, pxHeight } : c))),
        `channel:paint:${id}:${Date.now()}`,
        label
      ),
    [updateDesign]
  );

  const target = view.target;
  /** The alpha channel edits go to, if one is targeted. */
  const targetAlpha = target.kind === "alpha" ? alpha.find((c) => c.id === target.id) ?? null : null;

  return {
    /** The alpha channels, in panel order. */
    alpha,
    /** The Quick Mask channel: the design is in Quick Mask mode while it has one. */
    quick: quickMaskOf(alpha),
    enterQuick,
    pickQuick,
    invertAlpha,
    /** A channel's pixels over the selection grid; null where this browser can't read them. */
    read,
    /** A grey document: one colour channel, "Gray". */
    gray,
    view,
    targetAlpha,
    showComposite,
    pickColor,
    pickAlpha,
    eye,
    saveSelection,
    create,
    load,
    duplicate,
    rename,
    remove,
    write,
  };
};

export type ChannelsApi = ReturnType<typeof useChannels>;
