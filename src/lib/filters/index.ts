/**
 * The filter catalogue (Filter ▸ Blur, Filter ▸ Distort, Filter ▸ Noise, Filter ▸ Other): names, defaults, limits and how
 * far each filter reaches. The code that runs filters over pixels is in stack.ts, so
 * that the editor can list and describe filters without loading the engines.
 */
import type { BlendMode, FilterKind, FilterSettings, SmartFilter } from "../../types";
import { BLUR_SHAPES } from "./blur";
import { DISPLACE_PRESETS, rippleReach } from "./distort";
import { defaultBlurGallery, galleryLabel, galleryReach } from "./blurGallery";
import { cameraRawLabel, defaultCameraRaw } from "./cameraRaw";
import { defaultFilterGallery, filterGalleryLabel } from "./filterGallery";
import { defaultLiquify, liquifyLabel } from "./liquify";
import { defaultVanishingPoint, vanishingPointLabel } from "./vanishingPoint";
import { defaultStyleTransfer, styleTransferLabel } from "../stylize/settings";
import { defaultPuppetWarp, puppetLabel, puppetOutset } from "./puppetWarp";
import { defaultPerspectiveWarp, perspectiveLabel, perspectiveOutset } from "./perspectiveWarp";
import { filterAvailable } from "../extensions/available";
import { tr } from "../../i18n";

export type { Pixels } from "./noise";

/**
 * "blurGallery" isn't a submenu of its own: Filter ▸ Blur Gallery lists its five tools (BLUR_GALLERY_TOOLS).
 * "cameraRaw" is Filter ▸ Camera Raw Filter…, an item at the top of the Filter menu.
 * "filterGallery" is Filter ▸ Filter Gallery…, likewise; its 47 filters are
 * listed by folder (Artistic, Brush Strokes, …) from GALLERY_FILTERS.
 * "liquify" and "vanishingPoint" are Filter ▸ Liquify… and Filter ▸ Vanishing Point…, items of their own too.
 * "styleTransfer" is Filter ▸ Style Transfer…, likewise (see lib/stylize).
 * "distort" shares Filter ▸ Distort with the Filter Gallery's folder of that name.
 * "puppetWarp" and "perspectiveWarp" are in the Edit menu, as in Photoshop: on a smart object they are smart filters all the same.
 * "extension" is every filter an extension provides (Filter ▸ Extensions lists them): one kind for them all, so adding one changes nothing here.
 */
export type FilterGroup = "blur" | "blurGallery" | "cameraRaw" | "filterGallery" | "liquify" | "vanishingPoint" | "styleTransfer" | "puppetWarp" | "perspectiveWarp" | "noise" | "sharpen" | "other" | "distort" | "extension";

export const FILTER_GROUPS: { group: FilterGroup; label: string }[] = [
  { group: "blur", get label() { return tr("filters.index.groupBlur"); } },
  { group: "distort", get label() { return tr("filters.index.groupDistort"); } },
  { group: "noise", get label() { return tr("filters.index.groupNoise"); } },
  { group: "sharpen", get label() { return tr("filters.index.groupSharpen"); } },
  { group: "other", get label() { return tr("filters.index.other"); } },
];

export interface FilterDef {
  kind: FilterKind;
  /** As the Layers panel lists it. */
  label: string;
  /** Opens a settings dialog first (menu label ends in "…"). */
  hasDialog: boolean;
  /** Which Filter submenu lists it, in catalogue order. */
  group: FilterGroup;
  /** One line for the dialog and tooltips. */
  description: string;
}

export const FILTER_DEFS: FilterDef[] = [
  {
    kind: "average",
    get label() { return tr("filters.index.average"); },
    hasDialog: false,
    group: "blur",
    get description() { return tr("filters.index.fillsTheLayerOrSelectionWith"); },
  },
  {
    kind: "blur",
    get label() { return tr("common.blur"); },
    hasDialog: false,
    group: "blur",
    get description() { return tr("filters.index.softensHardEdgesALittleBy"); },
  },
  {
    kind: "blurMore",
    get label() { return tr("filters.index.blurMore"); },
    hasDialog: false,
    group: "blur",
    get description() { return tr("filters.index.likeBlurThreeToFourTimes"); },
  },
  {
    kind: "boxBlur",
    get label() { return tr("filters.index.boxBlur"); },
    hasDialog: true,
    group: "blur",
    get description() { return tr("filters.index.blursWithThePlainAverageOf"); },
  },
  {
    kind: "gaussianBlur",
    get label() { return tr("filters.index.gaussianBlur"); },
    hasDialog: true,
    group: "blur",
    get description() { return tr("filters.index.aSmoothHazyBlurWeightedBy"); },
  },
  {
    kind: "lensBlur",
    get label() { return tr("common.lensBlur"); },
    hasDialog: true,
    group: "blur",
    get description() { return tr("filters.index.anOutOfFocusLookIn"); },
  },
  {
    kind: "motionBlur",
    get label() { return tr("filters.index.motionBlur"); },
    hasDialog: true,
    group: "blur",
    get description() { return tr("filters.index.blursAlongAStraightLineAt"); },
  },
  {
    kind: "radialBlur",
    get label() { return tr("filters.index.radialBlur"); },
    hasDialog: true,
    group: "blur",
    get description() { return tr("filters.index.spinBlursAroundACentreLike"); },
  },
  {
    kind: "shapeBlur",
    get label() { return tr("filters.index.shapeBlur"); },
    hasDialog: true,
    group: "blur",
    get description() { return tr("filters.index.blursWithAKernelInThe"); },
  },
  {
    kind: "smartBlur",
    get label() { return tr("filters.index.smartBlur"); },
    hasDialog: true,
    group: "blur",
    get description() { return tr("filters.index.flattensAreasOfSimilarToneAnd"); },
  },
  {
    kind: "surfaceBlur",
    get label() { return tr("filters.index.surfaceBlur"); },
    hasDialog: true,
    group: "blur",
    get description() { return tr("filters.index.blursWhilePreservingEdgesRemovesNoise"); },
  },
  {
    kind: "blurGallery",
    get label() { return tr("common.blurGallery"); },
    hasDialog: true,
    group: "blurGallery",
    get description() { return tr("filters.index.fieldIrisTiltShiftPathAnd"); },
  },
  {
    kind: "cameraRaw",
    get label() { return tr("filters.index.cameraRawFilter"); },
    hasDialog: true,
    group: "cameraRaw",
    get description() { return tr("filters.index.photoshopsPhotoEditorAsAFilter"); },
  },
  {
    kind: "filterGallery",
    get label() { return tr("common.filterGallery"); },
    hasDialog: true,
    group: "filterGallery",
    get description() { return tr("filters.index.artisticBrushStrokesDistortSketchStylize"); },
  },
  {
    kind: "liquify",
    get label() { return tr("filters.index.liquify"); },
    hasDialog: true,
    group: "liquify",
    get description() { return tr("filters.index.pushPullTwirlPuckerAndBloat"); },
  },
  {
    kind: "vanishingPoint",
    get label() { return tr("filters.index.vanishingPoint"); },
    hasDialog: true,
    group: "vanishingPoint",
    get description() { return tr("filters.index.drawThePerspectivePlanesOfA"); },
  },
  {
    kind: "styleTransfer",
    get label() { return tr("common.styleTransfer"); },
    hasDialog: true,
    group: "styleTransfer",
    get description() { return tr("filters.index.restyleTheLayerAfterAReference"); },
  },
  {
    kind: "puppetWarp",
    get label() { return tr("common.puppetWarp"); },
    hasDialog: true,
    group: "puppetWarp",
    get description() { return tr("filters.index.dropPinsOnTheLayerAnd"); },
  },
  {
    kind: "perspectiveWarp",
    get label() { return tr("common.perspectiveWarp"); },
    hasDialog: true,
    group: "perspectiveWarp",
    get description() { return tr("filters.index.layPlanesOverTheFacesOf"); },
  },
  {
    kind: "addNoise",
    get label() { return tr("filters.index.addNoise"); },
    hasDialog: true,
    group: "noise",
    get description() { return tr("filters.index.addsRandomPixelsLikeFilmGrain"); },
  },
  {
    kind: "despeckle",
    get label() { return tr("filters.index.despeckle"); },
    hasDialog: false,
    group: "noise",
    get description() { return tr("filters.index.blursEverythingExceptEdgesRemovingSpecks"); },
  },
  {
    kind: "dustScratches",
    get label() { return tr("filters.index.dustScratches"); },
    hasDialog: true,
    group: "noise",
    get description() { return tr("filters.index.replacesPixelsThatDifferFromTheir"); },
  },
  {
    kind: "median",
    get label() { return tr("filters.index.median"); },
    hasDialog: true,
    group: "noise",
    get description() { return tr("filters.index.replacesEachPixelWithTheMedian"); },
  },
  {
    kind: "reduceNoise",
    get label() { return tr("filters.index.reduceNoise"); },
    hasDialog: true,
    group: "noise",
    get description() { return tr("filters.index.smoothsLuminanceAndColourNoiseWhile"); },
  },
  {
    kind: "smartSharpen",
    get label() { return tr("filters.index.smartSharpen"); },
    hasDialog: true,
    group: "sharpen",
    get description() { return tr("filters.index.smartSharpenDescription"); },
  },
  {
    kind: "convertToAlpha",
    get label() { return tr("filters.index.convertToAlpha"); },
    hasDialog: true,
    group: "other",
    get description() { return tr("filters.index.takesAColourOutOfThe"); },
  },
  {
    kind: "custom",
    get label() { return tr("common.custom"); },
    hasDialog: true,
    group: "other",
    get description() { return tr("filters.index.aFilterOfYourOwnEach"); },
  },
  {
    kind: "highPass",
    get label() { return tr("filters.index.highPass"); },
    hasDialog: true,
    group: "other",
    get description() { return tr("filters.index.keepsEdgesAndFineDetailWithin"); },
  },
  {
    kind: "hsbHsl",
    get label() { return tr("filters.index.hsbHsl"); },
    hasDialog: true,
    group: "other",
    get description() { return tr("filters.index.rewritesTheRedGreenAndBlue"); },
  },
  {
    kind: "maximum",
    get label() { return tr("filters.index.maximum"); },
    hasDialog: true,
    group: "other",
    get description() { return tr("filters.index.eachPixelTakesTheBrightestValue"); },
  },
  {
    kind: "minimum",
    get label() { return tr("filters.index.minimum"); },
    hasDialog: true,
    group: "other",
    get description() { return tr("filters.index.eachPixelTakesTheDarkestValue"); },
  },
  {
    kind: "offset",
    get label() { return tr("common.offset"); },
    hasDialog: true,
    group: "other",
    get description() { return tr("filters.index.movesThePictureAcrossAndDown"); },
  },
  {
    kind: "displace",
    get label() { return tr("filters.index.displace"); },
    hasDialog: true,
    group: "distort",
    get description() { return tr("filters.index.movesEachPixelByWhatA"); },
  },
  {
    kind: "pinch",
    get label() { return tr("filters.index.pinch"); },
    hasDialog: true,
    group: "distort",
    get description() { return tr("filters.index.squeezesThePictureTowardsItsCentre"); },
  },
  {
    kind: "polarCoordinates",
    get label() { return tr("filters.index.polarCoordinates"); },
    hasDialog: true,
    group: "distort",
    get description() { return tr("filters.index.wrapsThePictureRoundItsCentre"); },
  },
  {
    kind: "ripple",
    get label() { return tr("filters.index.ripple"); },
    hasDialog: true,
    group: "distort",
    get description() { return tr("filters.index.smallWavesAllOverThePicture"); },
  },
  {
    kind: "shear",
    get label() { return tr("filters.index.shear"); },
    hasDialog: true,
    group: "distort",
    get description() { return tr("filters.index.slidesEachRowOfThePicture"); },
  },
  {
    kind: "spherize",
    get label() { return tr("filters.index.spherize"); },
    hasDialog: true,
    group: "distort",
    get description() { return tr("filters.index.wrapsThePictureRoundABall"); },
  },
  {
    kind: "twirl",
    get label() { return tr("filters.index.twirl"); },
    hasDialog: true,
    group: "distort",
    get description() { return tr("filters.index.turnsThePictureRoundItsCentre"); },
  },
  {
    kind: "wave",
    get label() { return tr("filters.index.wave"); },
    hasDialog: true,
    group: "distort",
    get description() { return tr("filters.index.severalWavesOfDifferingLengthAnd"); },
  },
  {
    kind: "zigzag",
    get label() { return tr("filters.index.zigzag"); },
    hasDialog: true,
    group: "distort",
    get description() { return tr("filters.index.ringsRoundTheCentreAsA"); },
  },
];

/**
 * What stands for every extension's filter. Not in the catalogue above: that lists the editor's own filters, each
 * with factory settings, and an extension's filter is known only by the extension that provides it.
 */
export const EXTENSION_FILTER_DEF: FilterDef = {
  kind: "extension",
  get label() { return tr("filters.index.extensionFilter"); },
  hasDialog: true,
  group: "extension",
  get description() { return tr("filters.index.aFilterAnExtensionProvides"); },
};

export const filterDef = (kind: FilterKind): FilterDef => (kind === "extension" ? EXTENSION_FILTER_DEF : (FILTER_DEFS.find((d) => d.kind === kind) ?? FILTER_DEFS[0]));

/** A filter's name. An extension's filter goes by its own — and says so when its extension isn't there to run it. */
export const filterLabel = (s: FilterSettings | FilterKind): string => {
  if (typeof s !== "string" && s.kind === "extension") {
    const name = s.name || filterDef(s.kind).label;
    return filterAvailable(s.extension, s.filter) ? name : tr("filters.index.nameExtensionMissing", { name });
  }
  return filterDef(typeof s === "string" ? s : s.kind).label;
};

/** Numeric limits of the blur dialogs' controls, as in Photoshop. */
export const BLUR_LIMITS = {
  boxRadius: { min: 1, max: 2000 },
  gaussianRadius: { min: 0.1, max: 1000 },
  lensRadius: { min: 0, max: 100 },
  motionAngle: { min: -360, max: 360 },
  motionDistance: { min: 1, max: 2000 },
  radialAmount: { min: 1, max: 100 },
  shapeRadius: { min: 5, max: 1000 },
  smartRadius: { min: 0.1, max: 100 },
  smartThreshold: { min: 0.1, max: 100 },
  surfaceRadius: { min: 1, max: 100 },
  surfaceThreshold: { min: 2, max: 255 },
} as const;

export const IRIS_SHAPES: { blades: number; label: string }[] = [
  { blades: 3, get label() { return tr("filters.index.triangle3"); } },
  { blades: 4, get label() { return tr("filters.index.square4"); } },
  { blades: 5, get label() { return tr("filters.index.pentagon5"); } },
  { blades: 6, get label() { return tr("filters.index.hexagon6"); } },
  { blades: 7, get label() { return tr("filters.index.heptagon7"); } },
  { blades: 8, get label() { return tr("filters.index.octagon8"); } },
];

/** Numeric limits of each dialog control, as in Photoshop. */
export const FILTER_LIMITS = {
  amount: { min: 0.1, max: 400, step: 0.1 },
  radius: { min: 1, max: 500, step: 1 },
  threshold: { min: 0, max: 255, step: 1 },
  strength: { min: 0, max: 10, step: 1 },
  percent: { min: 0, max: 100, step: 1 },
} as const;

/** Numeric limits of Smart Sharpen's controls: Photoshop's, and the halo sliders' own. */
export const SHARPEN_LIMITS = {
  amount: { min: 1, max: 500 },
  radius: { min: 0.1, max: 64 },
  angle: { min: -180, max: 180 },
  tonalRadius: { min: 1, max: 100 },
} as const;

/** Smart Sharpen ▸ Remove, as the dialog lists it. */
export const SHARPEN_REMOVE_LABELS = {
  get gaussian() { return tr("filters.index.gaussianBlur"); },
  get lens() { return tr("common.lensBlur"); },
  get motion() { return tr("filters.index.motionBlur"); },
} as const;

/** Numeric limits of the Filter ▸ Other dialogs' controls, as in Photoshop. */
export const OTHER_LIMITS = {
  highPassRadius: { min: 0.1, max: 1000 },
  morphRadius: { min: 0.2, max: 500 },
  offset: { min: -30000, max: 30000 },
  kernelWeight: { min: -999, max: 999 },
  kernelScale: { min: 1, max: 9999 },
  kernelOffset: { min: -9999, max: 9999 },
} as const;

/** Custom's factory kernel: a light sharpen — the pixel five times over, less its four neighbours. */
export const DEFAULT_KERNEL: readonly number[] = [0, 0, 0, 0, 0, 0, 0, -1, 0, 0, 0, -1, 5, -1, 0, 0, 0, -1, 0, 0, 0, 0, 0, 0, 0];

/** Numeric limits of the Filter ▸ Distort dialogs' controls, as in Photoshop. */
export const DISTORT_LIMITS = {
  displaceScale: { min: -999, max: 999 },
  pinchAmount: { min: -100, max: 100 },
  rippleAmount: { min: -999, max: 999 },
  spherizeAmount: { min: -100, max: 100 },
  twirlAngle: { min: -999, max: 999 },
  waveGenerators: { min: 1, max: 999 },
  waveLength: { min: 1, max: 999 },
  waveScale: { min: 0, max: 100 },
  zigzagAmount: { min: -100, max: 100 },
  zigzagRidges: { min: 0, max: 20 },
} as const;

export const DISTORT_EDGE_LABELS = { get wrap() { return tr("filters.index.wrapAround"); }, get repeat() { return tr("filters.index.repeatEdgePixels"); } } as const;
export const POLAR_MODE_LABELS = { get rectangularToPolar() { return tr("filters.index.rectangularToPolar"); }, get polarToRectangular() { return tr("filters.index.polarToRectangular"); } } as const;
export const RIPPLE_SIZE_LABELS = { get small() { return tr("common.small"); }, get medium() { return tr("common.medium"); }, get large() { return tr("common.large"); } } as const;
export const SPHERIZE_MODE_LABELS = { get normal() { return tr("common.normal"); }, get horizontal() { return tr("filters.index.horizontalOnly"); }, get vertical() { return tr("filters.index.verticalOnly"); } } as const;
export const WAVE_TYPE_LABELS = { get sine() { return tr("filters.index.sine"); }, get triangle() { return tr("common.triangle"); }, get square() { return tr("common.square"); } } as const;
export const ZIGZAG_STYLE_LABELS = { get aroundCenter() { return tr("filters.index.aroundCenter"); }, get outFromCenter() { return tr("filters.index.outFromCenter"); }, get pondRipples() { return tr("filters.index.pondRipples"); } } as const;

const COLOR_TRIPLE_LABELS = { rgb: "RGB", hsb: "HSB", hsl: "HSL" } as const;
const OFFSET_EDGE_LABELS = { get transparent() { return tr("filters.index.setToTransparent"); }, get repeat() { return tr("filters.index.repeatEdgePixels"); }, get wrap() { return tr("filters.index.wrapAround"); } } as const;

/** Reduce Noise's luminance setting (Strength, 0–10) as the percentage its slider shows. */
export const luminancePercent = (strength: number) => Math.round(strength * 10);

export const newSeed = () => (Math.random() * 0xffffffff) >>> 0 || 1;

/** Photoshop's factory settings for each filter. */
export const defaultSettings = (kind: FilterKind): FilterSettings => {
  switch (kind) {
    case "addNoise":
      return { kind, amount: 12.5, distribution: "uniform", monochromatic: false, seed: newSeed() };
    case "despeckle":
      return { kind };
    case "dustScratches":
      return { kind, radius: 1, threshold: 0 };
    case "median":
      return { kind, radius: 1 };
    case "reduceNoise":
      return { kind, strength: 6, preserveDetails: 60, reduceColorNoise: 45, sharpenDetails: 25, removeJpegArtifact: false };
    case "smartSharpen":
      return {
        kind,
        amount: 200,
        radius: 1,
        reduceNoise: 10,
        remove: "lens",
        angle: 0,
        // Off by default, so the factory result is ordinary Smart Sharpen.
        lightHalos: 0,
        darkHalos: 0,
        shadows: { fade: 0, tonalWidth: 50, radius: 1 },
        highlights: { fade: 0, tonalWidth: 50, radius: 1 },
      };
    case "convertToAlpha":
      return { kind, color: "#ffffff", transparencyThreshold: 0, opacityThreshold: 100 };
    case "custom":
      return { kind, kernel: [...DEFAULT_KERNEL], scale: 1, offset: 0 };
    case "highPass":
      return { kind, radius: 10 };
    case "hsbHsl":
      return { kind, input: "rgb", output: "hsb" };
    case "maximum":
    case "minimum":
      return { kind, radius: 1, preserve: "squareness" };
    case "offset":
      return { kind, horizontal: 0, vertical: 0, undefinedAreas: "wrap" };
    case "displace":
      return { kind, horizontalScale: 10, verticalScale: 10, mapMode: "stretch", undefinedAreas: "repeat", map: "clouds" };
    case "pinch":
      return { kind, amount: 50 };
    case "polarCoordinates":
      return { kind, mode: "rectangularToPolar" };
    case "ripple":
      return { kind, amount: 100, size: "medium" };
    case "shear":
      return {
        kind,
        points: [
          [0, 0],
          [0, 1],
        ],
        undefinedAreas: "wrap",
      };
    case "spherize":
      return { kind, amount: 100, mode: "normal" };
    case "twirl":
      return { kind, angle: 50 };
    case "wave":
      return {
        kind,
        generators: 5,
        wavelengthMin: 10,
        wavelengthMax: 120,
        amplitudeMin: 5,
        amplitudeMax: 35,
        scaleH: 100,
        scaleV: 100,
        type: "sine",
        undefinedAreas: "repeat",
        seed: newSeed(),
      };
    case "zigzag":
      return { kind, amount: 10, ridges: 5, style: "pondRipples" };
    case "average":
    case "blur":
    case "blurMore":
      return { kind };
    case "boxBlur":
      return { kind, radius: 5 };
    case "gaussianBlur":
      return { kind, radius: 2 };
    case "lensBlur":
      return {
        kind,
        depthSource: "none",
        focalDistance: 0,
        invertDepth: false,
        blades: 6,
        radius: 15,
        bladeCurvature: 0,
        rotation: 0,
        brightness: 0,
        threshold: 255,
        noiseAmount: 0,
        noiseDistribution: "uniform",
        noiseMonochromatic: false,
        seed: newSeed(),
      };
    case "motionBlur":
      return { kind, angle: 0, distance: 10 };
    case "radialBlur":
      return { kind, amount: 10, method: "spin", quality: "good", centerX: 0.5, centerY: 0.5 };
    case "shapeBlur":
      return { kind, radius: 5, shape: "circle" };
    case "smartBlur":
      return { kind, radius: 3, threshold: 25, quality: "low", mode: "normal" };
    case "surfaceBlur":
      return { kind, radius: 5, threshold: 15 };
    case "blurGallery":
      return defaultBlurGallery(newSeed());
    case "cameraRaw":
      return defaultCameraRaw(newSeed());
    case "filterGallery":
      return defaultFilterGallery(newSeed());
    case "liquify":
      return defaultLiquify();
    case "vanishingPoint":
      return defaultVanishingPoint();
    case "styleTransfer":
      return defaultStyleTransfer(newSeed());
    case "puppetWarp":
      return defaultPuppetWarp();
    case "perspectiveWarp":
      return defaultPerspectiveWarp();
    case "extension":
      // Which filter of which extension is for whoever starts it to say (see lib/extensions).
      return { kind, extension: "", filter: "", name: "", values: {} };
  }
};

/** A short summary of the settings, for tooltips: "12.5 % · Gaussian · Mono". */
export const settingsSummary = (s: FilterSettings): string => {
  switch (s.kind) {
    case "addNoise":
      return [`${s.amount} %`, s.distribution === "gaussian" ? tr("filters.index.gaussian") : tr("filters.index.uniform"), ...(s.monochromatic ? [tr("filters.index.monochromatic")] : [])].join(" · ");
    case "despeckle":
      return tr("filters.index.noSettings");
    case "dustScratches":
      return tr("filters.index.radiusRadiusPxThresholdThreshold", { radius: s.radius, threshold: s.threshold });
    case "median":
      return tr("filters.index.radiusRadiusPx", { radius: s.radius });
    case "reduceNoise":
      return tr("filters.index.reduceNoiseSummary", {
        luminance: luminancePercent(s.strength),
        preserveDetails: s.preserveDetails,
        color: s.reduceColorNoise,
        sharpenDetails: s.sharpenDetails,
        removeJpegArtifact: s.removeJpegArtifact,
      });
    case "smartSharpen":
      return [
        tr("filters.index.smartSharpenSummary", { amount: s.amount, radius: s.radius, reduceNoise: s.reduceNoise }),
        SHARPEN_REMOVE_LABELS[s.remove],
        ...(s.lightHalos > 0 || s.darkHalos > 0 ? [tr("filters.index.smartSharpenHalos", { light: s.lightHalos, dark: s.darkHalos })] : []),
      ].join(" · ");
    case "convertToAlpha":
      return [
        s.color.toUpperCase(),
        ...(s.transparencyThreshold > 0 ? [tr("filters.index.transparentToTransparencythresh", { transparencyThreshold: s.transparencyThreshold })] : []),
        ...(s.opacityThreshold < 100 ? [tr("filters.index.opaqueFromOpacitythreshold", { opacityThreshold: s.opacityThreshold })] : []),
      ].join(" · ");
    case "custom":
      return [tr("filters.index.countWeights", { count: s.kernel.filter((w) => w !== 0).length }), tr("filters.index.scaleScale", { scale: s.scale }), ...(s.offset ? [tr("filters.index.offsetOffset", { offset: s.offset })] : [])].join(" · ");
    case "highPass":
      return tr("filters.index.radiusRadiusPx", { radius: s.radius });
    case "hsbHsl":
      return `${COLOR_TRIPLE_LABELS[s.input]} → ${COLOR_TRIPLE_LABELS[s.output]}`;
    case "maximum":
    case "minimum":
      return tr("filters.index.radiusRadiusPxRoundnessSquareness", { radius: s.radius, isRoundness: s.preserve === "roundness" });
    case "offset":
      return tr("filters.index.horizontalPxRightVerticalDown", { horizontal: s.horizontal, vertical: s.vertical, offsetEdgeLabels: OFFSET_EDGE_LABELS[s.undefinedAreas] });
    case "displace":
      return [
        tr("filters.index.horizontalscaleAcrossVerticalscaleDown", { horizontalScale: s.horizontalScale, verticalScale: s.verticalScale }),
        s.map === "image" ? (s.image?.name ?? "Map") : (DISPLACE_PRESETS.find((p) => p.preset === s.map)?.label ?? "Map"),
        s.mapMode === "tile" ? tr("filters.index.tile") : tr("filters.index.stretchToFit"),
      ].join(" · ");
    case "pinch":
      return tr("filters.index.amountAmount", { amount: s.amount });
    case "polarCoordinates":
      return POLAR_MODE_LABELS[s.mode];
    case "ripple":
      return tr("filters.index.amountAmountRipplesizelabels", { amount: s.amount, rippleSizeLabels: RIPPLE_SIZE_LABELS[s.size] });
    case "shear":
      return tr("filters.index.countPointsDistortedgelabels", { count: s.points.length, distortEdgeLabels: DISTORT_EDGE_LABELS[s.undefinedAreas] });
    case "spherize":
      return tr("filters.index.amountAmountSpherizemodelabels", { amount: s.amount, spherizeModeLabels: s.mode === "normal" ? "" : SPHERIZE_MODE_LABELS[s.mode], isNormal: s.mode === "normal" });
    case "twirl":
      return tr("filters.index.angleAngle", { angle: s.angle });
    case "wave":
      return tr("filters.index.generatorsGeneratorWavetypelabelsWavelength", { generators: s.generators, waveTypeLabels: WAVE_TYPE_LABELS[s.type], wavelengthMin: s.wavelengthMin, wavelengthMax: s.wavelengthMax, amplitudeMin: s.amplitudeMin, amplitudeMax: s.amplitudeMax });
    case "zigzag":
      return tr("filters.index.amountAmountRidgesRidgesZigzagstylelabels", { amount: s.amount, ridges: s.ridges, zigzagStyleLabels: ZIGZAG_STYLE_LABELS[s.style] });
    case "average":
    case "blur":
    case "blurMore":
      return tr("filters.index.noSettings");
    case "boxBlur":
    case "gaussianBlur":
      return tr("filters.index.radiusRadiusPx", { radius: s.radius });
    case "lensBlur":
      return [
        `${IRIS_SHAPES.find((i) => i.blades === s.blades)?.label.split(" ")[0] ?? tr("filters.index.iris")} ${s.radius} px`,
        ...(s.brightness > 0 && s.threshold < 255 ? [tr("filters.index.highlightsBrightness", { brightness: s.brightness })] : []),
        ...(s.depthSource !== "none" ? [tr("filters.index.depthTransparency")] : []),
        ...(s.noiseAmount > 0 ? [tr("filters.index.noiseNoiseamount", { noiseAmount: s.noiseAmount })] : []),
      ].join(" · ");
    case "motionBlur":
      return `${s.angle}° · ${s.distance} px`;
    case "radialBlur":
      return tr("filters.index.spinAmountDraftGoodBestZoom", { isSpin: s.method === "spin", amount: s.amount, isGood: s.quality === "draft" ? "" : s.quality === "good", isDraft: s.quality === "draft" });
    case "shapeBlur":
      return tr("filters.index.shapeRadiusPx", { shape: BLUR_SHAPES.find((b) => b.shape === s.shape)?.label ?? tr("common.shape"), radius: s.radius });
    case "smartBlur":
      return tr("filters.index.radiusRadiusPxThresholdThresholdEdge", { radius: s.radius, threshold: s.threshold, isOverlayEdge: s.mode === "edgeOnly" ? "" : s.mode === "overlayEdge", isEdgeOnly: s.mode === "edgeOnly" });
    case "surfaceBlur":
      return tr("filters.index.radiusRadiusPxThresholdThreshold", { radius: s.radius, threshold: s.threshold });
    case "blurGallery":
      return galleryLabel(s);
    case "cameraRaw":
      return cameraRawLabel(s);
    case "filterGallery":
      return filterGalleryLabel(s);
    case "liquify":
      return liquifyLabel(s);
    case "vanishingPoint":
      return vanishingPointLabel(s);
    case "styleTransfer":
      return styleTransferLabel(s);
    case "puppetWarp":
      return puppetLabel(s);
    case "perspectiveWarp":
      return perspectiveLabel(s);
    case "extension":
      return Object.entries(s.values)
        .slice(0, 6)
        .map(([key, value]) => `${key}: ${typeof value === "number" ? Math.round(value * 100) / 100 : String(value)}`)
        .join(" · ") || tr("filters.index.noSettings");
  }
};

/**
 * How far a filter spreads what is drawn past where it was, in buffer
 * pixels — for a W × H buffer at `pxScale` buffer pixels per document
 * pixel. Zero for filters that stay inside the shape.
 */
export const filterReach = (s: FilterSettings, pxScale: number, W: number, H: number): number => {
  switch (s.kind) {
    case "blur":
      return 1;
    case "blurMore":
      return 2;
    case "boxBlur":
    case "shapeBlur":
    case "lensBlur":
      return s.radius * pxScale;
    case "gaussianBlur":
      return s.radius * pxScale * 3;
    case "motionBlur":
      return (s.distance * pxScale) / 2;
    case "radialBlur":
      // Zoom pushes the far edge outwards; Spin swings the corners of a box that isn't square.
      return s.method === "zoom"
        ? (s.amount / 200) * (Math.max(W, H) / 2)
        : Math.min(1, (s.amount * Math.PI) / 360) * (Math.abs(W - H) / 2);
    case "blurGallery":
      return galleryReach(s) * pxScale;
    case "maximum":
      // What is drawn spreads by the radius.
      return s.radius * pxScale;
    case "ripple":
      // The layer's edge ripples too, outwards as well as in.
      return rippleReach(s.amount, s.size) * pxScale;
    case "puppetWarp":
    case "perspectiveWarp": {
      // What the warp pulls past the layer's edge must have somewhere to land.
      const out = warpOutset(s, W, H);
      return Math.max(out.x * W, out.y * H);
    }
    case "extension":
      return (s.reach ?? 0) * pxScale;
    default:
      return 0;
  }
};

const outsets = new WeakMap<object, { x: number; y: number; aspect: number }>();
/** A warp's outset (see puppetOutset, perspectiveOutset), worked out once per settings object. */
const warpOutset = (s: Extract<FilterSettings, { kind: "puppetWarp" | "perspectiveWarp" }>, W: number, H: number) => {
  // The buffer may carry a margin already, so its shape is only roughly the layer's: near enough to tell which plane is nearest.
  const aspect = W > 0 && H > 0 ? W / H : 1;
  const hit = outsets.get(s);
  if (hit && (s.kind === "puppetWarp" || Math.abs(hit.aspect - aspect) < 0.2 * aspect)) return hit;
  const out = { ...(s.kind === "puppetWarp" ? puppetOutset(s) : perspectiveOutset(s, aspect)), aspect };
  outsets.set(s, out);
  return out;
};

/** The most a buffer is grown on each side for blurs to spread into. */
export const BLEED_MAX = 512;

/** The transparent margin (buffer px per side) a stack of filters needs around a W × H buffer. */
export const stackBleed = (stack: { settings: FilterSettings }[], pxScale: number, W: number, H: number): number => {
  let reach = 0;
  for (const f of stack) reach += filterReach(f.settings, pxScale, W, H);
  return reach > 0 ? Math.min(BLEED_MAX, Math.ceil(reach)) : 0;
};

export interface StackEntry {
  settings: FilterSettings;
  blendMode: BlendMode;
  opacity: number;
}

/** The enabled smart filters, in the order they apply. */
export const activeFilters = (filters: SmartFilter[] | undefined, allOn = true): StackEntry[] =>
  allOn ? (filters ?? []).filter((f) => f.enabled) : [];
