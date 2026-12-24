import { normalizeMotion } from "./motion/motion";
import { repairGraph } from "./graph/model";
import type { GraphNode, GraphPort, NodeGraph } from "../types";
import { normalizeAdjustment, normalizeGlobalLight, normalizeLayerStyle } from "./styleStorage";
import type {
  AppState,
  ArtboardInfo,
  Border,
  CustomFont,
  DataBinding,
  EffectKind,
  GenerativeInfo,
  GenerativeKind,
  LayerMask,
  ImageCrop,
  LabelDesign,
  LabelElement,
  LayerEffect,
  LayerColorTag,
  LayerGroup,
  PrintData,
  PrintSettings,
} from "../types";
import { DEFAULT_BORDER, DEFAULT_PRINT } from "./defaults";
import { MAX_CELL_LENGTH, MAX_DATA_COLUMNS } from "./printData";
import { MAX_ARTBOARD_NAME, MAX_COPIES, repairArtboards } from "./artboards";
import { BINDING_PROPERTIES, MAX_BINDINGS, MAX_BINDING_IMAGES, MAX_RULES, RULE_OPS, overrideKey, resultIsUsable } from "./dataRules";
import {
  asBoolean,
  asCssValue,
  asEnum,
  asFontFamily,
  asFontSrc,
  asImageSrc,
  asInteger,
  asNonNegative,
  asNumber,
  asPositive,
  asString,
  isRecord,
} from "./sanitize";
import { newId } from "./units";
import { isCropped, MIN_CROP_FRACTION } from "./imageEdit";
import { EFFECT_DEFS, effectDef, migrateAdjustments } from "./effects";
import { SHAPE_KINDS } from "./shapes";
import { normalizeResolution, RASTER_MAX_PX } from "./raster";
import { canonicalize } from "./layers";
import { isMaskSrc, MASK_MAX_PX } from "./masks";
import { hasDistort, isFlatGrid, WARP_STYLES } from "./transform";
import type { Warp, WarpStyle } from "../types";
import type { AssetLink, FilterSettings, ReduceNoiseChannel, SmartFilter, SmartObjectSource } from "../types";
import { BLEND_MODES } from "./layerStyle";
import { DEFAULT_KERNEL, FILTER_DEFS } from "./filters";
import { BLUR_SHAPES } from "./filters/blur";
import { DISPLACE_MAP_MAX, DISPLACE_PRESETS, isDisplaceMapImage, shearPoints } from "./filters/distort";
import type { DisplaceMapImage } from "../types";
import { defaultBlurGallery, GALLERY_LIMITS, pinId } from "./filters/blurGallery";
import type { BlurGallerySettings, GalleryPoint } from "../types";
import { pruneSources } from "./smartObjects";
import { normalizeCameraRaw } from "./cameraRawStorage";
import { normalizeLiquify } from "./liquifyStorage";
import { normalizeVanishingPoint } from "./vanishingPointStorage";
import { normalizeStyleTransfer } from "./stylize/settings";
import { normalizePerspectiveWarp, normalizePuppetWarp } from "./warpStorage";
import type { ColorMode, FilterGallerySettings, GalleryEffect } from "../types";
import { isGalleryFilterId, normalizeParams } from "./filters/galleryCatalog";
import { effectId, GALLERY_EFFECT_MAX } from "./filters/filterGallery";
import { COLOR_MODELS } from "./colorMode";
import { normalizeGuides } from "./guides";
import { normalizeAnnotations } from "./annotations/model";
import { normalizeChannels } from "./channels/channels";
import { normalizeAnimation } from "./animation/frames";
import { normalizeSlices } from "./slices";
import { normalizeSpelling } from "./spelling/text";
import { normalizeColorVision } from "./color/visionCheck";
import { normalizeLayout, normalizeLayoutItem } from "./autoLayout/model";
import { normalizeSpotInks, normalizeSpots, pruneSpots } from "./spots/inks";
import { normalizeDuotone } from "./duotone/model";
import { normalizeStyleRefs, normalizeTextStyles, pruneStyleRefs } from "./type/styles";
import { normalizeBarcodeFields } from "./barcode";
import { normalizeDesignPaths, normalizeVectorMask, normalizeVectorPath } from "./paths/normalize";
import { normalizeTypography } from "./typography";
import { normalizeTextPath } from "./textLayout";
import { tr } from "../i18n";

export const STORAGE_KEY = "label-number-generator:state:v1";

/** Marks a project file (see project/format.ts). Here so Import can recognise one without a cycle. */
export const PROJECT_FORMAT = "label-studio-project";

/** Hard bounds — a label larger than this is almost certainly a bad import. */
export const MIN_SIZE_MM = 1;
export const MAX_SIZE_MM = 2000;
export const MAX_COUNT = 5000;
export const MAX_ELEMENTS = 200;
export const MAX_DESIGNS = 100;
export const MAX_FONTS = 12;
export const MAX_GROUPS = 100;
export const MAX_EFFECTS = 20;
export const MAX_SMART_OBJECTS = 100;
export const MAX_SMART_FILTERS = 20;

const BORDER_STYLES = [
  "none",
  "solid",
  "dashed",
  "dotted",
  "double",
  "groove",
  "ridge",
] as const;
const FITS = ["contain", "cover", "fill"] as const;
const UNITS = ["mm", "cm"] as const;

export const normalizeBorder = (value: unknown, fallback: Border = DEFAULT_BORDER): Border => {
  if (!isRecord(value)) return { ...fallback };
  return {
    style: asEnum(value.style, BORDER_STYLES, fallback.style),
    width: Math.min(asNonNegative(value.width, fallback.width), 100),
    color: asCssValue(value.color, fallback.color),
    radius: Math.min(asNonNegative(value.radius, fallback.radius), MAX_SIZE_MM),
  };
};

/**
 * A crop is four fractions of the full frame. Anything that would leave less
 * than a sliver visible is rejected outright rather than rendering nothing.
 */
const normalizeCrop = (value: unknown): ImageCrop | undefined => {
  if (!isRecord(value)) return undefined;
  const inset = (n: unknown) => Math.min(Math.max(asNumber(n, 0), 0), 1);
  const crop = {
    left: inset(value.left),
    top: inset(value.top),
    right: inset(value.right),
    bottom: inset(value.bottom),
  };
  if (1 - crop.left - crop.right < MIN_CROP_FRACTION) return undefined;
  if (1 - crop.top - crop.bottom < MIN_CROP_FRACTION) return undefined;
  return isCropped(crop) ? crop : undefined;
};

const EFFECT_KINDS = EFFECT_DEFS.map((d) => d.kind) as EffectKind[];

const normalizeEffect = (value: unknown): LayerEffect | null => {
  if (!isRecord(value)) return null;
  const kind = asEnum(value.kind, EFFECT_KINDS, "brightness");
  if (value.kind !== kind) return null;
  const def = effectDef(kind);
  const effect: LayerEffect = {
    id: asString(value.id, newId(), 100) || newId(),
    kind,
    enabled: asBoolean(value.enabled, true),
    amount: Math.min(Math.max(asNumber(value.amount, def.initial), def.min), def.max),
  };
  if (kind === "dropShadow" || kind === "glow") {
    effect.offsetX = Math.min(Math.max(asNumber(value.offsetX, 0), -50), 50);
    effect.offsetY = Math.min(Math.max(asNumber(value.offsetY, 0), -50), 50);
    effect.radius = Math.min(asNonNegative(value.radius, 1), 50);
    const color = typeof value.color === "string" && /^#[0-9a-f]{6}$/i.test(value.color) ? value.color : "#000000";
    effect.color = color;
  }
  return effect;
};

/**
 * The effect stack. Designs saved before stacks carry one `adjust` object
 * instead; it is converted so they keep their look.
 */
const normalizeEffects = (value: Record<string, unknown>): { effects?: LayerEffect[]; opacity?: number } => {
  if (Array.isArray(value.effects)) {
    const effects = value.effects
      .slice(0, MAX_EFFECTS)
      .map(normalizeEffect)
      .filter((e): e is LayerEffect => e !== null);
    return effects.length ? { effects } : {};
  }
  if (isRecord(value.adjust)) {
    const migrated = migrateAdjustments(value.adjust);
    return {
      ...(migrated.effects.length ? { effects: migrated.effects } : {}),
      ...(migrated.opacity !== undefined ? { opacity: Math.min(Math.max(migrated.opacity, 0), 100) } : {}),
    };
  }
  return {};
};

/** A layer mask is only kept if it is an embedded PNG of sane size. */
const normalizeMask = (value: unknown): LayerMask | undefined => {
  if (!isRecord(value) || !isMaskSrc(value.src)) return undefined;
  return {
    src: value.src.trim(),
    pxWidth: Math.min(Math.max(asInteger(value.pxWidth, 1, 1), 1), MASK_MAX_PX),
    pxHeight: Math.min(Math.max(asInteger(value.pxHeight, 1, 1), 1), MASK_MAX_PX),
    enabled: asBoolean(value.enabled, true),
  };
};

const GENERATIVE_KINDS: GenerativeKind[] = ["fill", "replace", "remove", "expand", "generate", "similar", "edit"];

const normalizeGenerative = (value: unknown): GenerativeInfo | undefined => {
  if (!isRecord(value)) return undefined;
  const kind = asEnum(value.kind, GENERATIVE_KINDS, "fill");
  if (value.kind !== kind) return undefined;
  const model = asString(value.model, "", 100);
  const seed = asNumber(value.seed, Number.NaN);
  return {
    kind,
    prompt: asString(value.prompt, "", 1000),
    ...(model ? { model } : {}),
    ...(Number.isInteger(seed) && seed >= 0 ? { seed } : {}),
  };
};

const COLOR_TAGS = ["red", "orange", "yellow", "green", "blue", "violet", "gray"] as const;
const colorTagOf = (value: unknown): { colorTag?: LayerColorTag } =>
  COLOR_TAGS.includes(value as LayerColorTag) ? { colorTag: value as LayerColorTag } : {};

export const normalizeGroup = (value: unknown): LayerGroup | null => {
  if (!isRecord(value)) return null;
  const id = asString(value.id, "", 100);
  if (!id) return null;
  const parentId = asString(value.parentId, "", 100);
  return {
    id,
    name: asString(value.name, tr("common.group"), 120) || tr("common.group"),
    visible: asBoolean(value.visible, true),
    collapsed: asBoolean(value.collapsed, false),
    ...(parentId ? { parentId } : {}),
    ...colorTagOf(value.colorTag),
    ...(normalizeLayout(value.layout) ? { layout: normalizeLayout(value.layout)! } : {}),
    ...(normalizeLayoutItem(value.layoutItem) ? { layoutItem: normalizeLayoutItem(value.layoutItem)! } : {}),
  };
};

/** A finite fraction of the box, within reason (a corner may be pulled well outside it). */
const asFraction = (v: unknown) => typeof v === "number" && Number.isFinite(v) && Math.abs(v) <= 50;

const normalizeDistort = (value: unknown): number[] | undefined => {
  if (!Array.isArray(value) || value.length !== 8 || !value.every(asFraction)) return undefined;
  const distort = value as number[];
  return hasDistort({ distort }) ? distort.slice() : undefined;
};

const WARP_STYLE_VALUES = WARP_STYLES.map((w) => w.value) as WarpStyle[];

const normalizeWarp = (value: unknown): Warp | undefined => {
  if (!isRecord(value)) return undefined;
  const grid = value.grid;
  if (!Array.isArray(grid) || grid.length !== 32 || !grid.every(asFraction)) return undefined;
  if (isFlatGrid(grid as number[])) return undefined;
  const style = asEnum(value.style, WARP_STYLE_VALUES, "custom");
  const percent = (v: unknown) => Math.round(Math.min(Math.max(asNumber(v, 0), -100), 100));
  const preset = style !== "custom";
  const horizontal = preset ? percent(value.horizontal) : 0;
  const vertical = preset ? percent(value.vertical) : 0;
  const aspect = preset && typeof value.aspect === "number" && Number.isFinite(value.aspect) && value.aspect > 0 ? value.aspect : undefined;
  return {
    style,
    bend: Math.min(Math.max(asNumber(value.bend, 0), -100), 100),
    grid: (grid as number[]).slice(),
    ...(horizontal ? { horizontal } : {}),
    ...(vertical ? { vertical } : {}),
    ...(preset && value.axis === "vertical" ? { axis: "vertical" as const } : {}),
    ...(aspect ? { aspect } : {}),
  };
};

const within = (v: unknown, fallback: number, lo: number, hi: number) => Math.min(Math.max(asNumber(v, fallback), lo), hi);

const normalizeChannel = (value: unknown): ReduceNoiseChannel => {
  const v = isRecord(value) ? value : {};
  return { strength: Math.round(within(v.strength, 0, 0, 10)), preserveDetails: Math.round(within(v.preserveDetails, 0, 0, 100)) };
};

const FILTER_KINDS = [...FILTER_DEFS.map((d) => d.kind), "extension"];
const COLOR_TRIPLES = ["rgb", "hsb", "hsl"] as const;
const DISTORT_EDGES = ["wrap", "repeat"] as const;
const DISPLACE_MAPS = [...DISPLACE_PRESETS.map((p) => p.preset), "image" as const];

/** A picture loaded as Displace's map, if it is whole: its data as long as its size says. */
const normalizeDisplaceImage = (value: unknown): DisplaceMapImage | undefined => {
  if (!isRecord(value) || typeof value.data !== "string") return undefined;
  const whole = (v: unknown, max: number) => (typeof v === "number" && Number.isInteger(v) && v >= 1 && v <= max ? v : 0);
  const image: DisplaceMapImage = {
    name: typeof value.name === "string" ? value.name.slice(0, 120) : "Map",
    width: whole(value.width, 30000),
    height: whole(value.height, 30000),
    cols: whole(value.cols, DISPLACE_MAP_MAX),
    rows: whole(value.rows, DISPLACE_MAP_MAX),
    data: value.data,
  };
  return image.width && image.height && image.cols && image.rows && isDisplaceMapImage(image) ? image : undefined;
};
const BLUR_SHAPE_KINDS = BLUR_SHAPES.map((b) => b.shape);
const round1 = (v: number) => Math.round(v * 10) / 10;

/* ---------- Blur Gallery ---------- */

/** Pins may sit a little off the layer (Photoshop allows it), but not anywhere. */
const point = (v: Record<string, unknown>): GalleryPoint => ({ x: within(v.x, 0.5, -1, 2), y: within(v.y, 0.5, -1, 2) });
const pinIdOf = (v: Record<string, unknown>) => asString(v.id, "", 40) || pinId();
const size = (v: unknown, fallback: number) => within(v, fallback, 0.001, 4);
const records = (v: unknown, max: number) => (Array.isArray(v) ? v.filter(isRecord).slice(0, max) : []);
const pct = (v: unknown, fallback: number) => Math.round(within(v, fallback, 0, 100));
const gblur = (v: unknown, fallback = 15) => round1(within(v, fallback, GALLERY_LIMITS.blur.min, GALLERY_LIMITS.blur.max));

const normalizeBlurGallery = (value: Record<string, unknown>): BlurGallerySettings => {
  const d = defaultBlurGallery(Math.max(1, asInteger(value.seed, 1, 1) >>> 0));
  const en = isRecord(value.enabled) ? value.enabled : {};
  const path = isRecord(value.path) ? value.path : {};
  const fx = isRecord(value.effects) ? value.effects : {};
  const mo = isRecord(value.motion) ? value.motion : {};
  const nz = isRecord(value.noise) ? value.noise : {};
  return {
    ...d,
    enabled: {
      field: asBoolean(en.field, true),
      iris: asBoolean(en.iris, true),
      tiltShift: asBoolean(en.tiltShift, true),
      path: asBoolean(en.path, true),
      spin: asBoolean(en.spin, true),
    },
    field: records(value.field, GALLERY_LIMITS.pins).map((p) => ({ id: pinIdOf(p), ...point(p), blur: gblur(p.blur) })),
    iris: records(value.iris, GALLERY_LIMITS.pins).map((p) => ({
      id: pinIdOf(p),
      ...point(p),
      blur: gblur(p.blur),
      rx: size(p.rx, 0.22),
      ry: size(p.ry, 0.16),
      rotation: round1(within(p.rotation, 0, -360, 360)),
      roundness: pct(p.roundness, 0),
      feather: pct(p.feather, 45),
      focus: pct(p.focus, 100),
    })),
    tiltShift: records(value.tiltShift, GALLERY_LIMITS.pins).map((p) => ({
      id: pinIdOf(p),
      ...point(p),
      blur: gblur(p.blur),
      angle: round1(within(p.angle, 0, -360, 360)),
      focus: within(p.focus, 0.08, 0, 4),
      feather: within(p.feather, 0.18, 0, 4),
      distortion: Math.round(within(p.distortion, 0, -100, 100)),
      symmetric: asBoolean(p.symmetric, false),
    })),
    paths: records(value.paths, GALLERY_LIMITS.pins)
      .map((p) => ({
        id: pinIdOf(p),
        points: records(p.points, GALLERY_LIMITS.points).map(point),
        startSpeed: Math.round(within(p.startSpeed, 60, GALLERY_LIMITS.endSpeed.min, GALLERY_LIMITS.endSpeed.max)),
        endSpeed: Math.round(within(p.endSpeed, 60, GALLERY_LIMITS.endSpeed.min, GALLERY_LIMITS.endSpeed.max)),
      }))
      .filter((p) => p.points.length >= 2),
    spin: records(value.spin, GALLERY_LIMITS.pins).map((p) => ({
      id: pinIdOf(p),
      ...point(p),
      rx: size(p.rx, 0.18),
      ry: size(p.ry, 0.18),
      rotation: round1(within(p.rotation, 0, -360, 360)),
      angle: Math.round(within(p.angle, 15, 0, 360)),
      feather: pct(p.feather, 12),
    })),
    path: {
      speed: Math.round(within(path.speed, 50, 0, 500)),
      taper: pct(path.taper, 0),
      centered: asBoolean(path.centered, true),
      flash: path.flash === "rearSync" ? "rearSync" : "basic",
    },
    effects: {
      bokeh: pct(fx.bokeh, 0),
      bokehColor: pct(fx.bokehColor, 0),
      lightLow: Math.round(within(fx.lightLow, 191, 0, 255)),
      lightHigh: Math.round(within(fx.lightHigh, 255, 0, 255)),
    },
    motion: {
      strobeStrength: pct(mo.strobeStrength, 0),
      strobeFlashes: Math.round(within(mo.strobeFlashes, 2, 1, 100)),
      strobeDuration: Math.round(within(mo.strobeDuration, 10, 0, 360)),
    },
    noise: {
      type: asEnum(nz.type, ["uniform", "gaussian", "grain"] as const, "gaussian"),
      amount: pct(nz.amount, 0),
      size: pct(nz.size, 25),
      roughness: pct(nz.roughness, 50),
      color: pct(nz.color, 0),
      highlights: pct(nz.highlights, 100),
    },
    highQuality: asBoolean(value.highQuality, false),
  };
};

/* ---------- Filter Gallery ---------- */

const HEX6 = /^#[0-9a-f]{6}$/i;
const hex6 = (v: unknown, fallback: string) => (typeof v === "string" && HEX6.test(v) ? v.toLowerCase() : fallback);

const normalizeFilterGallery = (value: Record<string, unknown>): FilterGallerySettings => {
  const seen = new Set<string>();
  const effects = (Array.isArray(value.effects) ? value.effects : [])
    .filter(isRecord)
    .filter((e) => isGalleryFilterId(e.filter))
    .slice(0, GALLERY_EFFECT_MAX)
    .map((e): GalleryEffect => {
      const filter = e.filter as GalleryEffect["filter"];
      let id = asString(e.id, "", 40);
      if (!id || seen.has(id)) id = effectId();
      seen.add(id);
      return {
        id,
        filter,
        params: normalizeParams(filter, e.params),
        visible: asBoolean(e.visible, true),
        opacity: Math.round(within(e.opacity, 100, 0, 100)),
        blendMode: asEnum(e.blendMode, BLEND_MODES, "normal"),
      };
    });
  return {
    kind: "filterGallery",
    effects,
    foreground: hex6(value.foreground, "#000000"),
    background: hex6(value.background, "#ffffff"),
    seed: Math.max(1, asInteger(value.seed, 1, 1) >>> 0),
  };
};

const COLOR_MODEL_IDS = COLOR_MODELS.map((m) => m.model);

/** Image ▸ Mode; undefined for the default (RGB, 8-bit), so older saves round-trip unchanged. */
export const normalizeColorMode = (value: unknown): ColorMode | undefined => {
  if (!isRecord(value)) return undefined;
  const model = asEnum(value.model, COLOR_MODEL_IDS, "rgb");
  const depth = value.depth === 16 ? 16 : 8;
  return model === "rgb" && depth === 8 ? undefined : { model, depth };
};

export const normalizeFilterSettings = (value: unknown): FilterSettings | null => {
  if (!isRecord(value)) return null;
  if (typeof value.kind !== "string" || !(FILTER_KINDS as readonly string[]).includes(value.kind)) return null;
  const kind = value.kind as FilterSettings["kind"];
  switch (kind) {
    case "addNoise":
      return {
        kind,
        amount: Math.round(within(value.amount, 12.5, 0.1, 400) * 10) / 10,
        distribution: value.distribution === "gaussian" ? "gaussian" : "uniform",
        monochromatic: asBoolean(value.monochromatic, false),
        seed: Math.max(1, asInteger(value.seed, 1, 1) >>> 0),
      };
    case "despeckle":
      return { kind };
    case "dustScratches":
      return { kind, radius: Math.round(within(value.radius, 1, 1, 500)), threshold: Math.round(within(value.threshold, 0, 0, 255)) };
    case "median":
      return { kind, radius: Math.round(within(value.radius, 1, 1, 500)) };
    case "reduceNoise": {
      const pc = isRecord(value.perChannel) ? value.perChannel : null;
      const perChannel = pc ? { red: normalizeChannel(pc.red), green: normalizeChannel(pc.green), blue: normalizeChannel(pc.blue) } : null;
      const anyChannel = perChannel && [perChannel.red, perChannel.green, perChannel.blue].some((c) => c.strength > 0);
      return {
        kind,
        // Tenths: the Luminance slider moves in whole percent.
        strength: Math.round(within(value.strength, 6, 0, 10) * 10) / 10,
        preserveDetails: Math.round(within(value.preserveDetails, 60, 0, 100)),
        reduceColorNoise: Math.round(within(value.reduceColorNoise, 45, 0, 100)),
        sharpenDetails: Math.round(within(value.sharpenDetails, 25, 0, 100)),
        removeJpegArtifact: asBoolean(value.removeJpegArtifact, false),
        ...(perChannel && anyChannel ? { perChannel } : {}),
      };
    }
    case "smartSharpen": {
      const tonal = (v: unknown) => {
        const t = isRecord(v) ? v : {};
        return {
          fade: Math.round(within(t.fade, 0, 0, 100)),
          tonalWidth: Math.round(within(t.tonalWidth, 50, 0, 100)),
          radius: Math.round(within(t.radius, 1, 1, 100)),
        };
      };
      return {
        kind,
        amount: Math.round(within(value.amount, 200, 1, 500)),
        radius: Math.round(within(value.radius, 1, 0.1, 64) * 10) / 10,
        reduceNoise: Math.round(within(value.reduceNoise, 10, 0, 100)),
        remove: asEnum(value.remove, ["gaussian", "lens", "motion"] as const, "lens"),
        angle: Math.round(within(value.angle, 0, -180, 180)),
        lightHalos: Math.round(within(value.lightHalos, 0, 0, 100)),
        darkHalos: Math.round(within(value.darkHalos, 0, 0, 100)),
        shadows: tonal(value.shadows),
        highlights: tonal(value.highlights),
      };
    }
    case "convertToAlpha": {
      const transparencyThreshold = Math.round(within(value.transparencyThreshold, 0, 0, 100));
      return {
        kind,
        color: hex6(value.color, "#ffffff"),
        transparencyThreshold,
        opacityThreshold: Math.max(transparencyThreshold, Math.round(within(value.opacityThreshold, 100, 0, 100))),
      };
    }
    case "custom": {
      const given = Array.isArray(value.kernel) && value.kernel.length === DEFAULT_KERNEL.length ? (value.kernel as unknown[]) : null;
      return {
        kind,
        kernel: given ? given.map((w) => Math.round(within(w, 0, -999, 999))) : [...DEFAULT_KERNEL],
        scale: Math.round(within(value.scale, 1, 1, 9999)),
        offset: Math.round(within(value.offset, 0, -9999, 9999)),
      };
    }
    case "highPass":
      return { kind, radius: round1(within(value.radius, 10, 0.1, 1000)) };
    case "hsbHsl":
      return { kind, input: asEnum(value.input, COLOR_TRIPLES, "rgb"), output: asEnum(value.output, COLOR_TRIPLES, "hsb") };
    case "maximum":
    case "minimum":
      return { kind, radius: round1(within(value.radius, 1, 0.2, 500)), preserve: value.preserve === "roundness" ? "roundness" : "squareness" };
    case "offset":
      return {
        kind,
        horizontal: Math.round(within(value.horizontal, 0, -30000, 30000)),
        vertical: Math.round(within(value.vertical, 0, -30000, 30000)),
        undefinedAreas: asEnum(value.undefinedAreas, ["transparent", "repeat", "wrap"] as const, "wrap"),
      };
    case "displace": {
      const image = normalizeDisplaceImage(value.image);
      const map = asEnum(value.map, DISPLACE_MAPS, "clouds");
      return {
        kind,
        horizontalScale: Math.round(within(value.horizontalScale, 10, -999, 999)),
        verticalScale: Math.round(within(value.verticalScale, 10, -999, 999)),
        mapMode: value.mapMode === "tile" ? "tile" : "stretch",
        undefinedAreas: asEnum(value.undefinedAreas, DISTORT_EDGES, "repeat"),
        // A map that can't be read falls back to a built-in one.
        map: map === "image" && !image ? "clouds" : map,
        ...(image ? { image } : {}),
      };
    }
    case "pinch":
      return { kind, amount: Math.round(within(value.amount, 50, -100, 100)) };
    case "polarCoordinates":
      return { kind, mode: value.mode === "polarToRectangular" ? "polarToRectangular" : "rectangularToPolar" };
    case "ripple":
      return { kind, amount: Math.round(within(value.amount, 100, -999, 999)), size: asEnum(value.size, ["small", "medium", "large"] as const, "medium") };
    case "shear":
      return {
        kind,
        points: shearPoints(
          (Array.isArray(value.points) ? value.points : []).filter(
            (p): p is [number, number] => Array.isArray(p) && p.length === 2 && typeof p[0] === "number" && typeof p[1] === "number"
          )
        ),
        undefinedAreas: asEnum(value.undefinedAreas, DISTORT_EDGES, "wrap"),
      };
    case "spherize":
      return {
        kind,
        amount: Math.round(within(value.amount, 100, -100, 100)),
        mode: asEnum(value.mode, ["normal", "horizontal", "vertical"] as const, "normal"),
      };
    case "twirl":
      return { kind, angle: Math.round(within(value.angle, 50, -999, 999)) };
    case "wave": {
      const wavelengthMin = Math.round(within(value.wavelengthMin, 10, 1, 999));
      const amplitudeMin = Math.round(within(value.amplitudeMin, 5, 1, 999));
      return {
        kind,
        generators: Math.round(within(value.generators, 5, 1, 999)),
        wavelengthMin,
        wavelengthMax: Math.max(wavelengthMin, Math.round(within(value.wavelengthMax, 120, 1, 999))),
        amplitudeMin,
        amplitudeMax: Math.max(amplitudeMin, Math.round(within(value.amplitudeMax, 35, 1, 999))),
        scaleH: Math.round(within(value.scaleH, 100, 0, 100)),
        scaleV: Math.round(within(value.scaleV, 100, 0, 100)),
        type: asEnum(value.type, ["sine", "triangle", "square"] as const, "sine"),
        undefinedAreas: asEnum(value.undefinedAreas, DISTORT_EDGES, "repeat"),
        seed: Math.max(1, asInteger(value.seed, 1, 1) >>> 0),
      };
    }
    case "zigzag":
      return {
        kind,
        amount: Math.round(within(value.amount, 10, -100, 100)),
        ridges: Math.round(within(value.ridges, 5, 0, 20)),
        style: asEnum(value.style, ["aroundCenter", "outFromCenter", "pondRipples"] as const, "pondRipples"),
      };
    case "average":
    case "blur":
    case "blurMore":
      return { kind };
    case "boxBlur":
      return { kind, radius: Math.round(within(value.radius, 5, 1, 2000)) };
    case "gaussianBlur":
      return { kind, radius: round1(within(value.radius, 2, 0.1, 1000)) };
    case "lensBlur":
      return {
        kind,
        depthSource: value.depthSource === "transparency" ? "transparency" : "none",
        focalDistance: Math.round(within(value.focalDistance, 0, 0, 255)),
        invertDepth: asBoolean(value.invertDepth, false),
        blades: Math.round(within(value.blades, 6, 3, 8)),
        radius: Math.round(within(value.radius, 15, 0, 100)),
        bladeCurvature: Math.round(within(value.bladeCurvature, 0, 0, 100)),
        rotation: Math.round(within(value.rotation, 0, 0, 360)),
        brightness: Math.round(within(value.brightness, 0, 0, 100)),
        threshold: Math.round(within(value.threshold, 255, 0, 255)),
        noiseAmount: Math.round(within(value.noiseAmount, 0, 0, 100)),
        noiseDistribution: value.noiseDistribution === "gaussian" ? "gaussian" : "uniform",
        noiseMonochromatic: asBoolean(value.noiseMonochromatic, false),
        seed: Math.max(1, asInteger(value.seed, 1, 1) >>> 0),
      };
    case "motionBlur":
      return { kind, angle: Math.round(within(value.angle, 0, -360, 360)), distance: Math.round(within(value.distance, 10, 1, 2000)) };
    case "radialBlur":
      return {
        kind,
        amount: Math.round(within(value.amount, 10, 1, 100)),
        method: value.method === "zoom" ? "zoom" : "spin",
        quality: asEnum(value.quality, ["draft", "good", "best"] as const, "good"),
        centerX: within(value.centerX, 0.5, 0, 1),
        centerY: within(value.centerY, 0.5, 0, 1),
      };
    case "shapeBlur":
      return { kind, radius: Math.round(within(value.radius, 5, 5, 1000)), shape: asEnum(value.shape, BLUR_SHAPE_KINDS, "circle") };
    case "smartBlur":
      return {
        kind,
        radius: round1(within(value.radius, 3, 0.1, 100)),
        threshold: round1(within(value.threshold, 25, 0.1, 100)),
        quality: asEnum(value.quality, ["low", "medium", "high"] as const, "low"),
        mode: asEnum(value.mode, ["normal", "edgeOnly", "overlayEdge"] as const, "normal"),
      };
    case "surfaceBlur":
      return { kind, radius: Math.round(within(value.radius, 5, 1, 100)), threshold: Math.round(within(value.threshold, 15, 2, 255)) };
    case "blurGallery":
      return normalizeBlurGallery(value);
    case "cameraRaw":
      return normalizeCameraRaw(value);
    case "filterGallery":
      return normalizeFilterGallery(value);
    case "liquify":
      return normalizeLiquify(value);
    case "vanishingPoint":
      return normalizeVanishingPoint(value);
    case "styleTransfer":
      return normalizeStyleTransfer(value);
    case "puppetWarp":
      return normalizePuppetWarp(value);
    case "perspectiveWarp":
      return normalizePerspectiveWarp(value);
    case "extension": {
      const id = (v: unknown) => (typeof v === "string" && /^[a-z0-9][a-z0-9._-]{0,63}$/.test(v) ? v : "");
      const extension = id(value.extension);
      const filter = id(value.filter);
      if (!extension || !filter) return null;
      const values: Record<string, number | boolean | string> = {};
      for (const [key, v] of Object.entries(isRecord(value.values) ? value.values : {}).slice(0, 60)) {
        if (!id(key)) continue;
        if (typeof v === "boolean") values[key] = v;
        else if (typeof v === "number" && Number.isFinite(v)) values[key] = v;
        else if (typeof v === "string") values[key] = v.slice(0, 2000);
      }
      const reach = within(value.reach, 0, 0, 2000);
      return { kind, extension, filter, name: asString(value.name, "", 80), values, ...(reach > 0 ? { reach } : {}) };
    }
  }
};

const normalizeSmartFilter = (value: unknown): SmartFilter | null => {
  if (!isRecord(value)) return null;
  const settings = normalizeFilterSettings(value.settings);
  if (!settings) return null;
  return {
    id: asString(value.id, newId(), 100) || newId(),
    enabled: asBoolean(value.enabled, true),
    settings,
    blendMode: asEnum(value.blendMode, BLEND_MODES, "normal"),
    opacity: Math.round(within(value.opacity, 100, 0, 100)),
  };
};

const GRAPH_PORTS: GraphPort[] = ["in", "base", "top", "a", "b", "mask"];

/** A node of a filter graph, or null when it is not one this editor can draw. */
const normalizeGraphNode = (value: unknown): GraphNode | null => {
  if (!isRecord(value)) return null;
  const id = asString(value.id, "", 100);
  if (!id) return null;
  const name = asString(value.name, "", 120);
  const base = {
    id,
    x: Math.round(within(value.x, 0, -100000, 100000)),
    y: Math.round(within(value.y, 0, -100000, 100000)),
    ...(value.enabled === false ? { enabled: false } : {}),
    ...(name ? { name } : {}),
  };
  const blend = { blendMode: asEnum(value.blendMode, BLEND_MODES, "normal"), opacity: Math.round(within(value.opacity, 100, 0, 100)) };
  switch (value.kind) {
    case "source":
    case "output":
      return { ...base, kind: value.kind };
    case "layer": {
      const layerId = asString(value.layerId, "", 100);
      return layerId ? { ...base, kind: "layer", layerId, fit: value.fit === "stretch" ? "stretch" : "place" } : null;
    }
    case "mask": {
      const from = asEnum(value.from, ["filterMask", "layerMask", "channel", "own"] as const, "filterMask");
      const own = from === "own" ? normalizeMask(value.own) : undefined;
      const channelId = asString(value.channelId, "", 100);
      if (from === "own" && !own) return null;
      return {
        ...base,
        kind: "mask",
        from,
        ...(from === "channel" && channelId ? { channelId } : {}),
        ...(own ? { own: { src: own.src, pxWidth: own.pxWidth, pxHeight: own.pxHeight } } : {}),
        ...(value.invert === true ? { invert: true } : {}),
      };
    }
    case "filter": {
      const settings = normalizeFilterSettings(value.settings);
      return settings ? { ...base, kind: "filter", settings, ...blend } : null;
    }
    case "adjustment": {
      const adjustment = normalizeAdjustment(value.adjustment);
      return adjustment ? { ...base, kind: "adjustment", adjustment } : null;
    }
    case "blend":
      return { ...base, kind: "blend", ...blend };
    case "mix":
      return { ...base, kind: "mix", ...(value.invert === true ? { invert: true } : {}) };
    default:
      return null;
  }
};

/** A filter graph read from a file: its nodes checked one by one, its wiring made sound. */
const normalizeGraph = (value: unknown): NodeGraph | undefined => {
  if (!isRecord(value) || !Array.isArray(value.nodes)) return undefined;
  const nodes = value.nodes.slice(0, 200).map(normalizeGraphNode).filter((n): n is GraphNode => n !== null);
  const wires = (Array.isArray(value.wires) ? value.wires : [])
    .slice(0, 1000)
    .filter(isRecord)
    .map((w) => ({ from: asString(w.from, "", 100), to: asString(w.to, "", 100), port: asEnum(w.port, GRAPH_PORTS, "in") }))
    .filter((w) => w.from && w.to);
  return nodes.length ? repairGraph({ nodes, wires }) : undefined;
};

/** A smart object's link to the asset library, as saved. */
export const normalizeAssetLink = (value: unknown): AssetLink | undefined => {
  if (!isRecord(value)) return undefined;
  const id = asString(value.id, "", 100);
  if (!id || typeof value.revision !== "number" || !Number.isFinite(value.revision)) return undefined;
  return { id, revision: Math.max(0, Math.round(value.revision)), ...(value.edited === true ? { edited: true } : {}) };
};

export const normalizeSource = (value: unknown, depth: number): SmartObjectSource | null => {
  if (!isRecord(value)) return null;
  const id = asString(value.id, "", 100);
  if (!id) return null;
  const elements = Array.isArray(value.elements)
    ? value.elements
        .slice(0, MAX_ELEMENTS)
        .map((e) => normalizeElement(e, depth + 1))
        .filter((e): e is LabelElement => e !== null)
    : [];
  const groups = Array.isArray(value.groups)
    ? value.groups
        .slice(0, MAX_GROUPS)
        .map(normalizeGroup)
        .filter((g): g is LayerGroup => g !== null)
    : [];
  const layers = canonicalize({ elements, groups });
  return {
    id,
    name: asString(value.name, tr("common.smartObject"), 120) || tr("common.smartObject"),
    width: Math.min(Math.max(asPositive(value.width, 20), 0.1), MAX_SIZE_MM),
    height: Math.min(Math.max(asPositive(value.height, 20), 0.1), MAX_SIZE_MM),
    elements: layers.elements,
    ...(layers.groups.length ? { groups: layers.groups } : {}),
    ...(() => {
      const asset = normalizeAssetLink(value.asset);
      return asset ? { asset } : {};
    })(),
  };
};

export const normalizeElement = (value: unknown, depth = 0): LabelElement | null => {
  if (!isRecord(value)) return null;
  const TYPES = ["text", "number", "image", "shape", "raster", "adjustment", "smart", "barcode"] as const;
  // A kind of layer this editor doesn't know (a newer version's, or nonsense) can't be shown: it's left out, not made an
  // empty text layer. (A layer with no type at all is from before layers had types: those were all text.)
  if (typeof value.type === "string" && !(TYPES as readonly string[]).includes(value.type)) return null;
  const type = asEnum(value.type, TYPES, "text");

  const base = {
    id: asString(value.id, newId(), 100) || newId(),
    name: asString(value.name, tr("storage.element"), 120),
    x: Math.min(Math.max(asNumber(value.x, 0), -MAX_SIZE_MM), MAX_SIZE_MM),
    y: Math.min(Math.max(asNumber(value.y, 0), -MAX_SIZE_MM), MAX_SIZE_MM),
    width: Math.min(asPositive(value.width, 20), MAX_SIZE_MM),
    height: Math.min(asPositive(value.height, 10), MAX_SIZE_MM),
    rotation: Math.min(Math.max(asNumber(value.rotation, 0), -360), 360),
    visible: asBoolean(value.visible, true),
    ...colorTagOf(value.colorTag),
    ...(typeof value.groupId === "string" && value.groupId ? { groupId: value.groupId.slice(0, 100) } : {}),
    ...(typeof value.opacity === "number" && Number.isFinite(value.opacity) && value.opacity !== 100
      ? { opacity: Math.min(Math.max(value.opacity, 0), 100) }
      : {}),
    ...(() => {
      const mask = normalizeMask(value.mask);
      return mask ? { mask } : {};
    })(),
    ...(() => {
      const layerStyle = normalizeLayerStyle(value.layerStyle);
      return layerStyle ? { layerStyle } : {};
    })(),
    // Transform fields are only written when set, so plain layers round-trip unchanged.
    ...(value.flipX === true ? { flipX: true } : {}),
    ...(value.flipY === true ? { flipY: true } : {}),
    ...(value.lockAspect === true ? { lockAspect: true } : {}),
    ...(typeof value.linkId === "string" && value.linkId ? { linkId: value.linkId.slice(0, 100) } : {}),
    ...(normalizeLayoutItem(value.layoutItem) ? { layoutItem: normalizeLayoutItem(value.layoutItem)! } : {}),
    ...(() => {
      const spots = normalizeSpots(value.spots, type);
      return spots.length ? { spots } : {};
    })(),
    ...(() => {
      const distort = normalizeDistort(value.distort);
      return distort ? { distort } : {};
    })(),
    ...(() => {
      const warp = normalizeWarp(value.warp);
      return warp ? { warp } : {};
    })(),
    ...(() => {
      const vectorMask = normalizeVectorMask(value.vectorMask);
      return vectorMask ? { vectorMask } : {};
    })(),
  };

  switch (type) {
    case "text":
      return {
        ...base,
        type: "text",
        text: asString(value.text, "", 5000),
        typography: normalizeTypography(value.typography),
        ...normalizeStyleRefs(value),
        ...(() => {
          // Type on a path has no box mode of its own.
          const textPath = normalizeTextPath(value.textPath);
          return textPath ? { textPath } : value.textMode === "point" ? { textMode: "point" as const } : {};
        })(),
      };
    case "barcode":
      return { ...base, type: "barcode", ...normalizeBarcodeFields(value) };
    case "number":
      return {
        ...base,
        type: "number",
        prefix: asString(value.prefix, "", 40),
        suffix: asString(value.suffix, "", 40),
        padTo: Math.min(asInteger(value.padTo, 3, 0), 12),
        typography: normalizeTypography(value.typography),
        ...normalizeStyleRefs(value),
      };
    case "image": {
      const crop = normalizeCrop(value.crop);
      const { effects, opacity } = normalizeEffects(value);
      return {
        ...base,
        ...(opacity !== undefined && base.opacity === undefined ? { opacity } : {}),
        type: "image",
        src: asImageSrc(value.src, ""),
        fit: asEnum(value.fit, FITS, "contain"),
        // Optional fields are only written when set, so older saves and the
        // default case round-trip unchanged.
        ...(crop ? { crop } : {}),
        ...(effects ? { effects } : {}),
        ...(() => {
          const generative = normalizeGenerative(value.generative);
          return generative ? { generative } : {};
        })(),
      };
    }
    case "shape": {
      const path = value.shape === "path" ? normalizeVectorPath(value.path) : null;
      // A path shape without a readable outline has nothing to draw: fall back to a rectangle.
      const shape = path ? "path" : asEnum(value.shape, SHAPE_KINDS, "rectangle");
      return {
        ...base,
        type: "shape",
        ...(shape !== "rectangle" ? { shape } : {}),
        ...(path ? { path } : {}),
        ...(typeof value.sides === "number" ? { sides: Math.min(Math.max(Math.round(value.sides), 3), 64) } : {}),
        ...(typeof value.innerRadius === "number"
          ? { innerRadius: Math.min(Math.max(value.innerRadius, 5), 95) }
          : {}),
        fill: asCssValue(value.fill, "#e5e7eb"),
        border: normalizeBorder(value.border, { ...DEFAULT_BORDER, style: "none", width: 0 }),
      };
    }
    case "raster": {
      const src = asImageSrc(value.src, "");
      const { effects } = normalizeEffects(value);
      return {
        ...base,
        type: "raster",
        // Pixel layers only ever hold embedded PNG data, never a URL.
        src: /^data:image\/png;base64,/i.test(src) ? src : "",
        pxWidth: Math.min(Math.max(asInteger(value.pxWidth, 1, 1), 1), RASTER_MAX_PX),
        pxHeight: Math.min(Math.max(asInteger(value.pxHeight, 1, 1), 1), RASTER_MAX_PX),
        ...(effects ? { effects } : {}),
      };
    }
    case "adjustment": {
      const adjustment = normalizeAdjustment(value.adjustment);
      // An adjustment layer of an unknown kind can't be drawn; drop it.
      if (!adjustment) return null;
      return {
        ...base,
        type: "adjustment",
        adjustment,
        ...(value.clip === true ? { clip: true } : {}),
      };
    }
    case "smart": {
      const sourceId = asString(value.sourceId, "", 100);
      if (!sourceId || depth > 16) return null;
      const filters = Array.isArray(value.filters)
        ? value.filters
            .slice(0, MAX_SMART_FILTERS)
            .map(normalizeSmartFilter)
            .filter((f): f is SmartFilter => f !== null)
        : [];
      const filterMask = normalizeMask(value.filterMask);
      // A filter graph stands in for the list: a file with both keeps the graph.
      const graph = normalizeGraph(value.graph);
      const filtered = filters.length > 0 || !!graph;
      return {
        ...base,
        type: "smart",
        sourceId,
        ...(filters.length && !graph ? { filters } : {}),
        ...(filtered && value.filtersEnabled === false ? { filtersEnabled: false } : {}),
        ...(filtered && filterMask ? { filterMask } : {}),
        ...(graph ? { graph } : {}),
      };
    }
  }
};

const WEIGHT_PATTERN = /^(normal|bold|[1-9]00( [1-9]00)?)$/;

export const normalizeFont = (value: unknown): CustomFont | null => {
  if (!isRecord(value)) return null;
  const src = asFontSrc(value.src, "");
  const family = asFontFamily(value.family, "");
  // A font with no usable file or no name can never resolve, so drop it
  // rather than register a face that silently does nothing.
  if (!src || !family) return null;
  const weight = asString(value.weight, "normal", 20);
  return {
    id: asString(value.id, newId(), 100) || newId(),
    family,
    src,
    weight: WEIGHT_PATTERN.test(weight) ? weight : "normal",
    style: value.style === "italic" ? "italic" : "normal",
  };
};

/** A design's place among its document's artboards, or undefined when it stands alone. */
const normalizeArtboard = (value: unknown): ArtboardInfo | undefined => {
  if (!isRecord(value)) return undefined;
  const documentId = asString(value.documentId, "", 100);
  const name = asString(value.name, "", MAX_ARTBOARD_NAME).trim();
  if (!documentId || !name) return undefined;
  const copies = Math.min(asInteger(value.copies, 1, 1), MAX_COPIES);
  return { documentId, name, ...(value.skip === true ? { skip: true } : {}), ...(copies > 1 ? { copies } : {}) };
};

export const normalizeDesign = (value: unknown): LabelDesign | null => {
  if (!isRecord(value)) return null;
  const elements = Array.isArray(value.elements)
    ? value.elements
        .slice(0, MAX_ELEMENTS)
        .map((el) => normalizeElement(el))
        .filter((e): e is LabelElement => e !== null)
    : [];
  const fonts = Array.isArray(value.fonts)
    ? value.fonts
        .slice(0, MAX_FONTS)
        .map(normalizeFont)
        .filter((f): f is CustomFont => f !== null)
    : [];
  const rawGroups = Array.isArray(value.groups)
    ? value.groups
        .slice(0, MAX_GROUPS)
        .map(normalizeGroup)
        .filter((g): g is LayerGroup => g !== null)
    : [];
  // Repairs dangling group references, cycles and split groups.
  const layers = canonicalize({ elements, groups: rawGroups });
  const seenSources = new Set<string>();
  const smartObjects = Array.isArray(value.smartObjects)
    ? value.smartObjects
        .slice(0, MAX_SMART_OBJECTS)
        .map((v) => normalizeSource(v, 0))
        .filter((s): s is SmartObjectSource => {
          if (!s || seenSources.has(s.id)) return false;
          seenSources.add(s.id);
          return true;
        })
    : [];

  // Smart objects whose contents are missing can't show anything: drop them.
  const known = new Set(smartObjects.map((s) => s.id));
  const keep = (e: LabelElement) => e.type !== "smart" || known.has(e.sourceId);
  const repaired = canonicalize({ elements: layers.elements.filter(keep), groups: layers.groups });
  const sources = smartObjects.map((s) => (s.elements.every(keep) ? s : { ...s, elements: s.elements.filter(keep) }));

  const spotInks = normalizeSpotInks(value.spotInks);
  const duotone = normalizeDuotone(value.duotone, spotInks);
  // Duotone mode with no duotone left to print (its inks are gone) is Grayscale: the same picture, in black.
  const savedMode = normalizeColorMode(value.colorMode);
  const colorMode = savedMode?.model === "duotone" && !duotone ? { ...savedMode, model: "grayscale" as const } : savedMode;

  const textStyles = normalizeTextStyles(value.textStyles);

  return pruneStyleRefs(pruneSpots(pruneSources({
    id: asString(value.id, newId(), 100) || newId(),
    name: asString(value.name, tr("storage.importedLabel"), 120) || tr("storage.importedLabel"),
    width: Math.min(Math.max(asPositive(value.width, 120), MIN_SIZE_MM), MAX_SIZE_MM),
    height: Math.min(Math.max(asPositive(value.height, 90), MIN_SIZE_MM), MAX_SIZE_MM),
    unit: asEnum(value.unit, UNITS, "mm"),
    ...(normalizeResolution(value.resolution) !== undefined ? { resolution: normalizeResolution(value.resolution) } : {}),
    background: asCssValue(value.background, "#ffffff"),
    border: normalizeBorder(value.border),
    elements: repaired.elements,
    fonts,
    // Only written when used, so older saves round-trip unchanged.
    ...(repaired.groups.length ? { groups: repaired.groups } : {}),
    ...(sources.length ? { smartObjects: sources } : {}),
    ...(normalizeGlobalLight(value.globalLight) ? { globalLight: normalizeGlobalLight(value.globalLight) } : {}),
    ...(colorMode ? { colorMode } : {}),
    ...(duotone ? { duotone } : {}),
    ...(spotInks.length ? { spotInks } : {}),
    ...(textStyles ? { textStyles } : {}),
    // Still the untouched sample: an edit stamps it, and it is the user's from then on.
    ...(value.starter === true && typeof value.updatedAt !== "number" ? { starter: true as const } : {}),
    ...(normalizeGuides(value.guides).length ? { guides: normalizeGuides(value.guides) } : {}),
    ...(normalizeAnnotations(value.annotations) ? { annotations: normalizeAnnotations(value.annotations)! } : {}),
    ...(normalizeDesignPaths(value.paths).length ? { paths: normalizeDesignPaths(value.paths) } : {}),
    ...(normalizeChannels(value.channels).length ? { channels: normalizeChannels(value.channels) } : {}),
    ...(normalizeAnimation(value.animation) ? { animation: normalizeAnimation(value.animation)! } : {}),
    ...(normalizeMotion(value.motion) ? { motion: normalizeMotion(value.motion)! } : {}),
    ...slicesField(value.slices, value.width, value.height),
    ...(normalizeSpelling(value.spelling) ? { spelling: normalizeSpelling(value.spelling)! } : {}),
    ...(normalizeColorVision(value.colorVision) ? { colorVision: normalizeColorVision(value.colorVision)! } : {}),
    ...(normalizeArtboard(value.artboard) ? { artboard: normalizeArtboard(value.artboard)! } : {}),
    ...(typeof value.updatedAt === "number" && Number.isFinite(value.updatedAt) && value.updatedAt > 0
      ? { updatedAt: Math.round(value.updatedAt) }
      : {}),
  })));
};

/** Stored slices, kept on the label as it is read back (its size clamped as `normalizeDesign` clamps it). */
const slicesField = (value: unknown, width: unknown, height: unknown): { slices?: LabelDesign["slices"] } => {
  const label = {
    width: Math.min(Math.max(asPositive(width, 120), MIN_SIZE_MM), MAX_SIZE_MM),
    height: Math.min(Math.max(asPositive(height, 90), MIN_SIZE_MM), MAX_SIZE_MM),
  };
  const slices = normalizeSlices(value, label);
  return slices.length ? { slices } : {};
};

/** An open smart object's contents tab: its edits already live on the parent, so it never outlives the session. */
const isContentsTab = (value: unknown) => isRecord(value) && isRecord(value.smartContentOf);

/** The layers a run's data shows, colours and pictures: only what can be read, pointing at columns there are. */
const normalizeBindings = (value: unknown, width: number): DataBinding[] => {
  if (!Array.isArray(value)) return [];
  const column = (v: unknown) => (Number.isInteger(v) && (v as number) >= 0 && (v as number) < width ? (v as number) : -1);
  const out: DataBinding[] = [];
  const seen = new Set<string>();
  for (const b of value.filter(isRecord).slice(0, MAX_BINDINGS)) {
    const layerId = asString(b.layerId, "", 100);
    const property = asEnum(b.property, BINDING_PROPERTIES, "visible");
    if (!layerId || b.property !== property || seen.has(overrideKey(layerId, property))) continue;
    const images =
      property === "image" && Array.isArray(b.images)
        ? b.images
            .filter(isRecord)
            .slice(0, MAX_BINDING_IMAGES)
            .map((i) => ({ name: asString(i.name, "", 200), src: asImageSrc(i.src) }))
            .filter((i) => i.name && i.src)
        : [];
    const result = (v: unknown) => {
      const text = asString(v, "", 2000).trim();
      return text && resultIsUsable({ property, images }, text) ? text : "";
    };
    const rules = (Array.isArray(b.rules) ? b.rules : [])
      .filter(isRecord)
      .slice(0, MAX_RULES)
      .map((r, i) => ({
        id: asString(r.id, "", 100) || `rule-${i}`,
        column: column(r.column),
        op: asEnum(r.op, RULE_OPS, "is"),
        value: asString(r.value, "", 200),
        result: result(r.result),
      }))
      .filter((r) => r.column >= 0 && r.result);
    const direct = column(b.column);
    if (direct < 0 && rules.length === 0) continue;
    const otherwise = result(b.otherwise);
    seen.add(overrideKey(layerId, property));
    out.push({
      id: asString(b.id, "", 100) || `binding-${out.length}`,
      layerId,
      property,
      ...(direct >= 0 ? { column: direct } : {}),
      rules,
      ...(otherwise ? { otherwise } : {}),
      ...(images.length ? { images } : {}),
    });
  }
  return out;
};

/** A CSV-driven run, or undefined when what was stored cannot drive one. */
const normalizePrintData = (value: unknown): PrintData | undefined => {
  if (!isRecord(value) || !Array.isArray(value.columns) || !Array.isArray(value.rows)) return undefined;
  const designId = asString(value.designId, "", 100);
  const columns = value.columns.slice(0, MAX_DATA_COLUMNS).map((c, i) => asString(c, "", 200) || tr("storage.columnI", { i: i + 1 }));
  if (!designId || !columns.length) return undefined;
  const rows = value.rows
    .filter(Array.isArray)
    .slice(0, MAX_COUNT)
    .map((row: unknown[]) => columns.map((_, i) => asString(row[i], "", MAX_CELL_LENGTH)));
  if (!rows.length) return undefined;
  const mapping: Record<string, number> = {};
  if (isRecord(value.mapping)) {
    for (const [id, column] of Object.entries(value.mapping).slice(0, 500)) {
      if (id.length <= 100 && Number.isInteger(column) && (column as number) >= 0 && (column as number) < columns.length) {
        mapping[id] = column as number;
      }
    }
  }
  const bindings = normalizeBindings(value.bindings, columns.length);
  const bound = new Set(bindings.map((b) => overrideKey(b.layerId, b.property)));
  const overrides: Record<string, Record<string, string>> = {};
  if (isRecord(value.overrides)) {
    for (const [index, entries] of Object.entries(value.overrides).slice(0, MAX_COUNT)) {
      const at = Number(index);
      if (!/^\d+$/.test(index) || at >= rows.length || !isRecord(entries)) continue;
      const row: Record<string, string> = {};
      for (const [key, v] of Object.entries(entries).slice(0, 200)) {
        if (typeof v === "string" && key.length <= 110 && (key.endsWith(":text") || bound.has(key))) row[key] = v.slice(0, MAX_CELL_LENGTH);
      }
      if (Object.keys(row).length) overrides[at] = row;
    }
  }
  return {
    fileName: asString(value.fileName, "", 200) || "data.csv",
    designId,
    columns,
    rows,
    mapping,
    ...(bindings.length ? { bindings } : {}),
    ...(Object.keys(overrides).length ? { overrides } : {}),
  };
};

export const normalizePrint = (value: unknown): PrintSettings => {
  if (!isRecord(value)) return { ...DEFAULT_PRINT };
  const data = normalizePrintData(value.data);
  return {
    ...(data ? { data } : {}),
    startNumber: Math.min(asInteger(value.startNumber, DEFAULT_PRINT.startNumber, 0), 10 ** 9),
    count: Math.min(
      Math.max(asInteger(value.count, DEFAULT_PRINT.count, 1), 1),
      MAX_COUNT
    ),
    gap: Math.min(asNonNegative(value.gap, DEFAULT_PRINT.gap), 200),
  };
};

export const normalizeState = (value: unknown): AppState | null => {
  if (!isRecord(value)) return null;
  const rawDesigns = Array.isArray(value.designs) ? value.designs.filter((d) => !isContentsTab(d)) : [];
  const designs = repairArtboards(
    rawDesigns
      .slice(0, MAX_DESIGNS)
      .map(normalizeDesign)
      .filter((d): d is LabelDesign => d !== null)
  );
  if (designs.length === 0) return null;

  const activeId = asString(value.activeId, "", 100);
  return {
    version: 1,
    designs,
    activeId: designs.some((d) => d.id === activeId) ? activeId : designs[0].id,
    print: normalizePrint(value.print),
  };
};

/**
 * Why the projects kept in this browser could not be read: the saved copy is
 * there but damaged ("damaged"), or the browser won't let its storage be
 * read at all ("blocked": private browsing in some browsers, site data
 * switched off).
 */
export type LoadProblem = "damaged" | "blocked";

export interface StoredState {
  /** The saved projects; null when there are none, or they could not be read. */
  state: AppState | null;
  /** Set when there was something to read and it could not be. */
  problem: LoadProblem | null;
  /** The damaged copy as it was found, so it can be handed back rather than lost. */
  raw?: string;
}

/** Where a copy that could not be read is put aside, before the editor's own state is saved over it. */
export const DAMAGED_KEY = `${STORAGE_KEY}:unreadable`;

const damagedCopy = (): string | null => {
  try {
    return localStorage.getItem(DAMAGED_KEY);
  } catch {
    return null;
  }
};

/** The damaged copy is no longer wanted: recovered from elsewhere, downloaded, or let go. */
export const clearDamagedCopy = (): void => {
  try {
    localStorage.removeItem(DAMAGED_KEY);
  } catch {
    // Nothing to remove where storage can't be reached.
  }
};

/** What is saved in this browser, and whether reading it went wrong. */
export const readStoredState = (): StoredState => {
  let raw: string | null;
  try {
    raw = localStorage.getItem(STORAGE_KEY);
  } catch {
    return { state: null, problem: "blocked" };
  }
  // A damaged copy put aside by an earlier start-up, and not dealt with since: still said, however often the page is reloaded.
  const aside = damagedCopy();
  const unresolved = aside !== null ? { problem: "damaged" as const, raw: aside } : { problem: null };
  if (!raw) return { state: null, ...unresolved };
  let state: AppState | null = null;
  try {
    state = normalizeState(JSON.parse(raw));
  } catch {
    state = null;
  }
  if (state) return { state, ...unresolved };
  // Kept beside the live copy: the editor is about to save a fresh project where this one was.
  try {
    localStorage.setItem(DAMAGED_KEY, raw);
  } catch {
    // No room for a second copy: it is still held in memory for this session.
  }
  return { state: null, problem: "damaged", raw };
};

export const loadState = (): AppState | null => readStoredState().state;

/**
 * Save to localStorage. Returns false when the browser refuses — usually the
 * storage quota (a few MB), which embedded images and AI results can fill —
 * so the editor can warn before work is lost on reload.
 */
export const saveState = (state: AppState): boolean => {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
    return true;
  } catch {
    // Quota exceeded or storage blocked (private mode) — designs stay in memory.
    return false;
  }
};

/**
 * When the state in localStorage was last changed (ms since 1970). Autosave
 * compares it with its own newest version to tell which copy is ahead.
 */
export const REVISION_KEY = "label-number-generator:state-revision:v1";

export const loadRevision = (): number | null => {
  try {
    const n = Number(localStorage.getItem(REVISION_KEY));
    return Number.isFinite(n) && n > 0 ? n : null;
  } catch {
    return null;
  }
};

export const saveRevision = (revision: number) => {
  try {
    localStorage.setItem(REVISION_KEY, String(revision));
  } catch {
    // The state itself was saved; a missing stamp only makes autosave look newer.
  }
};

export interface ImportResult {
  designs: LabelDesign[];
  print?: PrintSettings;
}

/** Why a file read for import gave nothing to import. */
export class ImportProblem extends Error {
  constructor(
    message: string,
    readonly reason: "not-json" | "no-designs" | "newer"
  ) {
    super(message);
    this.name = "ImportProblem"; // i18n-ignore (a class name, never shown)
  }
}

/**
 * Evidence that a value is a label design — it has layers, or a size — and
 * not just any object. (Normalising would make a design of anything at all:
 * an npm package.json, `{}`. Imports only take what was a design.)
 */
export const isDesignLike = (value: unknown): boolean =>
  isRecord(value) &&
  (Array.isArray(value.elements) ||
    (typeof value.width === "number" && Number.isFinite(value.width) && typeof value.height === "number" && Number.isFinite(value.height)));

const noDesigns = () => new ImportProblem(tr("storage.noUsableLabelDesignsFoundIn"), "no-designs");

/**
 * The designs in parsed JSON: a full exported state (`{ version, designs, ... }`),
 * a saved project, a bare array of designs, or a single design object. Only
 * what looks like a design counts; anything else throws `ImportProblem`.
 */
export const importFromParsed = (parsed: unknown): ImportResult => {
  if (Array.isArray(parsed)) {
    const designs = repairArtboards(
      parsed
        .filter((d) => isDesignLike(d) && !isContentsTab(d))
        .slice(0, MAX_DESIGNS)
        .map(normalizeDesign)
        .filter((d): d is LabelDesign => d !== null)
    );
    if (!designs.length) throw noDesigns();
    return { designs };
  }

  // A saved project: its designs are imported alongside the ones open (File ▸ Open project replaces them).
  if (isRecord(parsed) && parsed.format === PROJECT_FORMAT) {
    if (asNumber(parsed.formatVersion, 0) > 1) throw new ImportProblem(tr("project.format.thatProjectWasSavedByA"), "newer");
    if (!isRecord(parsed.body) || !isRecord(parsed.body.project)) throw noDesigns();
    parsed = parsed.body.project;
  }

  if (isRecord(parsed) && Array.isArray(parsed.designs)) {
    const state = normalizeState({ ...parsed, designs: parsed.designs.filter(isDesignLike) });
    if (!state || !state.designs.length) throw noDesigns();
    return { designs: state.designs, print: state.print };
  }

  if (!isDesignLike(parsed)) throw noDesigns();
  const single = normalizeDesign(parsed);
  if (!single) throw noDesigns();
  return { designs: [single] };
};

/** `importFromParsed`, from the file's text. */
export const parseImport = (text: string): ImportResult => {
  let parsed: unknown;
  try {
    parsed = JSON.parse(text.replace(/^\uFEFF/, ""));
  } catch {
    throw new ImportProblem(tr("storage.thatFileIsNotValidJson"), "not-json");
  }
  return importFromParsed(parsed);
};

export const exportState = (designs: LabelDesign[], print: PrintSettings): string =>
  JSON.stringify({ version: 1, designs: designs.filter((d) => !d.smartContentOf), print }, null, 2);
