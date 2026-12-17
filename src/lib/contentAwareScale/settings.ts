/**
 * Content-Aware Scale's options, as Photoshop's options bar has them, and
 * which layers it can work on.
 */
import type { LabelElement } from "../../types";
import { hasDistort, hasWarp } from "../transform";
import { asBoolean, asNumber, isRecord } from "../sanitize";
import { tr } from "../../i18n";

export interface ContentAwareSettings {
  /** 0–100 %: how much of the change is content-aware; the rest is a plain resize. */
  amount: number;
  /** What seams stay out of: "selection", an alpha channel's id, or nothing. */
  protect: string | null;
  /** Keep seams out of skin tones (people). */
  skin: boolean;
}

/** What the workspace remembers between uses (the protected area belongs to one design, so isn't kept). */
export interface ContentAwareScalePrefs {
  amount: number;
  skin: boolean;
}

export const DEFAULT_CONTENT_AWARE_SCALE: ContentAwareScalePrefs = { amount: 100, skin: false };

export const normalizeContentAwareScale = (value: unknown): ContentAwareScalePrefs => {
  const v = isRecord(value) ? value : {};
  return {
    amount: Math.round(Math.min(100, Math.max(0, asNumber(v.amount, DEFAULT_CONTENT_AWARE_SCALE.amount)))),
    skin: asBoolean(v.skin, DEFAULT_CONTENT_AWARE_SCALE.skin),
  };
};

/** The protection choice meaning the current pixel selection. */
export const PROTECT_SELECTION = "selection";

/** Why Content-Aware Scale can't work on a layer, said for the user; null when it can. */
export const contentAwareProblem = (el: LabelElement): string | null => {
  if (el.type === "smart") return tr("contentAwareScale.smartObjectsCantBeScaled", { name: el.name });
  if (el.type !== "raster" && el.type !== "image") return tr("contentAwareScale.rasterizeFirst", { name: el.name });
  if (!el.src) return tr("contentAwareScale.noPixels", { name: el.name });
  if (hasDistort(el) || hasWarp(el)) return tr("contentAwareScale.distortedOrWarped", { name: el.name });
  return null;
};

/**
 * The layer as the canvas shows it mid-scale: its new box, showing the
 * carved preview picture. A picture's crop, fit and flips are in the preview
 * pixels already, so it shows as a plain pixel layer.
 */
export const withPreviewPixels = (el: LabelElement, preview: { src: string; pxWidth: number; pxHeight: number }): LabelElement => {
  const { id, name, x, y, width, height, rotation, visible, groupId, opacity, mask, layerStyle, vectorMask, colorTag, linkId } = el;
  const flips = el.type === "raster" ? { flipX: el.flipX, flipY: el.flipY } : {};
  const effects = el.type === "raster" || el.type === "image" ? el.effects : undefined;
  return { id, name, x, y, width, height, rotation, visible, groupId, opacity, mask, layerStyle, vectorMask, colorTag, linkId, ...flips, effects, type: "raster", src: preview.src, pxWidth: preview.pxWidth, pxHeight: preview.pxHeight };
};
