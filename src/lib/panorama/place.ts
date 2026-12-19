/**
 * A merged panorama put on the label: a group with a pixel layer per photo,
 * each with its layer mask, fitted inside the label and centred, above
 * everything else — as one edit. Pure, so it is tested as it is.
 */
import type { LabelDesign, LabelElement, LayerGroup, RasterElement } from "../../types";
import type { ResolvedLayout } from "./align";
import { MAX_ELEMENTS } from "../storage";
import { round } from "../units";

/** One photo of the panorama, its pixels and mask encoded. */
export interface MergedLayer {
  name: string;
  /** Its place and size in the panorama, px. */
  x: number;
  y: number;
  width: number;
  height: number;
  /** PNG data URL. */
  src: string;
  mask: { src: string; pxWidth: number; pxHeight: number } | null;
}

/** A panorama ready to place. */
export interface Merged {
  width: number;
  height: number;
  /** Bottom first. */
  layers: MergedLayer[];
  layout: ResolvedLayout;
  /** Names of the photos that overlapped none of the others and were left out. */
  dropped: string[];
  notes: ("perspectiveTooWide" | "perspectiveFailed")[];
  cropped: boolean;
}

export interface Placed {
  design: LabelDesign;
  groupId: string;
}

/**
 * The design with the panorama on it, or null when the design has no room
 * for that many layers. `hide` are layers to hide (the photos it was made
 * from, when they were layers); `name` names the group.
 */
export const placePanorama = (design: LabelDesign, merged: Pick<Merged, "width" | "height" | "layers">, opts: { hide: readonly string[]; name: string }, makeId: () => string): Placed | null => {
  if (design.elements.length + merged.layers.length > MAX_ELEMENTS || merged.layers.length === 0) return null;
  // Fitted inside the label, centred: nothing of the panorama is out of sight.
  const mmPerPx = Math.min(design.width / merged.width, design.height / merged.height);
  const left = (design.width - merged.width * mmPerPx) / 2;
  const top = (design.height - merged.height * mmPerPx) / 2;
  const group: LayerGroup = { id: makeId(), name: opts.name, visible: true, collapsed: false };
  const layers = merged.layers.map((l): RasterElement => ({
    id: makeId(),
    type: "raster",
    name: l.name,
    x: round(left + l.x * mmPerPx, 4),
    y: round(top + l.y * mmPerPx, 4),
    width: round(l.width * mmPerPx, 4),
    height: round(l.height * mmPerPx, 4),
    rotation: 0,
    visible: true,
    groupId: group.id,
    src: l.src,
    pxWidth: l.width,
    pxHeight: l.height,
    ...(l.mask ? { mask: { src: l.mask.src, pxWidth: l.mask.pxWidth, pxHeight: l.mask.pxHeight, enabled: true } } : {}),
  }));
  const hide = new Set(opts.hide);
  const elements: LabelElement[] = design.elements.map((e) => (hide.has(e.id) && e.visible ? { ...e, visible: false } : e));
  return {
    design: { ...design, elements: [...elements, ...layers], groups: [...(design.groups ?? []), group] },
    groupId: group.id,
  };
};
