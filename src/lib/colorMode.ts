/**
 * Image ▸ Mode: the document's colour model and bit depth, and what each
 * allows — as in Photoshop, where the Filter Gallery (Artistic, Brush
 * Strokes, Sketch, Texture, …) runs on 8-bit RGB and Grayscale documents
 * only.
 *
 * Changing mode here never throws colour away: Grayscale shows and prints
 * the design in grey, and switching back to RGB brings its colour back.
 */
import type { ColorMode, ColorModel, LabelDesign, LabelElement, SmartFilter, SmartObjectSource } from "../types";
import { tr } from "../i18n";
import { enterDuotone } from "./duotone/model";

export const DEFAULT_COLOR_MODE: ColorMode = { model: "rgb", depth: 8 };

export const COLOR_MODELS: { model: ColorModel; label: string; short: string }[] = [
  { model: "rgb", get label() { return tr("colorMode.rgbColor"); }, short: "RGB" },
  { model: "grayscale", get label() { return tr("colorMode.grayscale"); }, get short() { return tr("common.gray"); } },
  { model: "duotone", get label() { return tr("colorMode.duotone"); }, get short() { return tr("colorMode.duotone"); } },
  { model: "cmyk", get label() { return tr("colorMode.cmykColor"); }, short: "CMYK" },
  { model: "lab", get label() { return tr("colorMode.labColor"); }, get short() { return tr("colorMode.lab"); } },
];

export const BIT_DEPTHS: { depth: ColorMode["depth"]; label: string }[] = [
  { depth: 8, get label() { return tr("colorMode.n8BitsChannel"); } },
  { depth: 16, get label() { return tr("colorMode.n16BitsChannel"); } },
];

export const colorModeOf = (design: Pick<LabelDesign, "colorMode"> | null | undefined): ColorMode => design?.colorMode ?? DEFAULT_COLOR_MODE;

export const isGrayscale = (design: Pick<LabelDesign, "colorMode"> | null | undefined) => colorModeOf(design).model === "grayscale";

/** Whether the mode has no colour of its own to pick: Grayscale, and Duotone, whose picture is a grey one printed in its inks. */
export const picksGrey = (mode: ColorMode) => mode.model === "grayscale" || mode.model === "duotone";

/** "RGB/8", as Photoshop's document tab shows it. */
export const colorModeTag = (mode: ColorMode) => `${COLOR_MODELS.find((m) => m.model === mode.model)?.short ?? "RGB"}/${mode.depth}`;

export const colorModeLabel = (mode: ColorMode) =>
  tr("colorMode.modelDepthBitsChannel", { model: COLOR_MODELS.find((m) => m.model === mode.model)?.label ?? tr("colorMode.rgbColor"), depth: mode.depth });

/**
 * Can the Filter Gallery run in this mode? As in Photoshop: 8-bit RGB,
 * Grayscale or Duotone only. `reason` says what to change when it can't.
 */
export const filterGalleryAvailability = (mode: ColorMode): { ok: true } | { ok: false; reason: string } => {
  if (mode.model !== "rgb" && !picksGrey(mode)) {
    return { ok: false, reason: tr("colorMode.theFilterGalleryNeedsRgbColor", { mode: colorModeLabel(mode) }) };
  }
  if (mode.depth !== 8) {
    return { ok: false, reason: tr("colorMode.theFilterGalleryNeeds8Bits", { depth: mode.depth }) };
  }
  return { ok: true };
};

export const galleryAllowed = (mode: ColorMode) => filterGalleryAvailability(mode).ok;

/* -------------------------------------------------------------------------
 * Converting
 * ---------------------------------------------------------------------- */

const isGalleryFilter = (f: SmartFilter) => f.settings.kind === "filterGallery";

/** How many Filter Gallery smart filters are switched on, in the design and in every smart object's contents. */
export const enabledGalleryFilters = (design: Pick<LabelDesign, "elements" | "smartObjects">): number => {
  const count = (els: LabelElement[]) =>
    els.reduce((n, e) => n + (e.type === "smart" ? (e.filters ?? []).filter((f) => f.enabled && isGalleryFilter(f)).length : 0), 0);
  return count(design.elements) + (design.smartObjects ?? []).reduce((n, s) => n + count(s.elements), 0);
};

const offGallery = (els: LabelElement[]): LabelElement[] =>
  els.map((e) =>
    e.type === "smart" && e.filters?.some((f) => f.enabled && isGalleryFilter(f))
      ? { ...e, filters: e.filters.map((f) => (isGalleryFilter(f) ? { ...f, enabled: false } : f)) }
      : e
  );

/**
 * The design in another mode. Moving to a mode the Filter Gallery can't run
 * in switches its smart filters off (they stay in the Layers panel, to be
 * switched on again in RGB or Grayscale), as Photoshop does with filters a
 * mode doesn't support. Moving to Duotone brings back the duotone the design
 * last had (a black monotone, if it never had one): see `duotone/model.ts`.
 */
export const convertColorMode = (design: LabelDesign, next: ColorMode): Partial<LabelDesign> => {
  const isDefault = next.model === DEFAULT_COLOR_MODE.model && next.depth === DEFAULT_COLOR_MODE.depth;
  const patch: Partial<LabelDesign> = next.model === "duotone" ? enterDuotone(design, next.depth) : { colorMode: isDefault ? undefined : next };
  if (!galleryAllowed(next) && enabledGalleryFilters(design) > 0) {
    patch.elements = offGallery(design.elements);
    if (design.smartObjects) {
      patch.smartObjects = design.smartObjects.map((s): SmartObjectSource => ({ ...s, elements: offGallery(s.elements) }));
    }
  }
  return patch;
};

/** Rec. 601 luma of a #rrggbb colour, as a grey #rrggbb — how Grayscale mode shows that colour. */
export const grayHex = (hex: string): string => {
  const m = /^#?([0-9a-f]{6})$/i.exec(hex.trim());
  if (!m) return hex;
  const n = parseInt(m[1], 16);
  const y = Math.round(0.299 * (n >> 16) + 0.587 * ((n >> 8) & 255) + 0.114 * (n & 255));
  const h = y.toString(16).padStart(2, "0");
  return `#${h}${h}${h}`;
};
