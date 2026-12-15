/**
 * Filter ▸ Filter Gallery: the catalogue. Photoshop's six folders and their
 * 47 filters, each with its controls — ranges and factory settings as in
 * Photoshop. The controls drive everything else: the settings panel shows
 * them, new effect layers start from their defaults, and saved files are
 * checked against them.
 */
import type { GalleryCategory, GalleryFilterId, GalleryParams } from "../../types";
import { perLocale, tr } from "../../i18n";

export type GalleryControl =
  | { key: string; label: string; type: "range"; min: number; max: number; step?: number; default: number; suffix?: string; hint?: string }
  | { key: string; label: string; type: "select"; options: { value: string; label: string }[]; default: string; hint?: string }
  | { key: string; label: string; type: "checkbox"; default: boolean; hint?: string }
  | { key: string; label: string; type: "color"; default: string; hint?: string };

export interface GalleryFilterDef {
  id: GalleryFilterId;
  label: string;
  category: GalleryCategory;
  description: string;
  controls: GalleryControl[];
  /** Draws with the foreground and background colours (the Sketch filters, Neon Glow, …). */
  usesColors?: boolean;
}

export const GALLERY_CATEGORIES: { category: GalleryCategory; label: string }[] = [
  { category: "artistic", get label() { return tr("filters.galleryCatalog.artistic"); } },
  { category: "brushStrokes", get label() { return tr("filters.galleryCatalog.brushStrokes"); } },
  { category: "distort", get label() { return tr("filters.index.groupDistort"); } },
  { category: "sketch", get label() { return tr("filters.galleryCatalog.sketch"); } },
  { category: "stylize", get label() { return tr("filters.galleryCatalog.stylize"); } },
  { category: "texture", get label() { return tr("filters.galleryCatalog.groupTexture"); } },
];

/* -------------------------------------------------------------------------
 * Shared controls
 * ---------------------------------------------------------------------- */

const range = (key: string, label: string, min: number, max: number, def: number, extra: { step?: number; suffix?: string; hint?: string } = {}): GalleryControl => ({
  key,
  label,
  type: "range",
  min,
  max,
  default: def,
  ...extra,
});

export const LIGHT_DIRECTIONS = [
  { value: "bottom", get label() { return tr("common.bottom"); } },
  { value: "bottomLeft", get label() { return tr("filters.galleryCatalog.bottomLeft"); } },
  { value: "left", get label() { return tr("common.left"); } },
  { value: "topLeft", get label() { return tr("filters.galleryCatalog.topLeft"); } },
  { value: "top", get label() { return tr("common.top"); } },
  { value: "topRight", get label() { return tr("filters.galleryCatalog.topRight"); } },
  { value: "right", get label() { return tr("common.right"); } },
  { value: "bottomRight", get label() { return tr("filters.galleryCatalog.bottomRight"); } },
];

export const STROKE_DIRECTIONS = [
  { value: "rightDiagonal", get label() { return tr("filters.galleryCatalog.rightDiagonal"); } },
  { value: "horizontal", get label() { return tr("common.horizontal"); } },
  { value: "leftDiagonal", get label() { return tr("filters.galleryCatalog.leftDiagonal"); } },
  { value: "vertical", get label() { return tr("common.vertical"); } },
];

const light = (def: string): GalleryControl => ({ key: "light", label: tr("common.light"), type: "select", options: LIGHT_DIRECTIONS, default: def });

/** The Texturizer controls, which Rough Pastels, Underpainting and Conté Crayon share. */
const textureControls = (relief: number, lightDef = "top"): GalleryControl[] => [
  {
    key: "texture",
    label: tr("common.texture"),
    type: "select",
    options: [
      { value: "brick", label: tr("filters.galleryCatalog.brick") },
      { value: "burlap", label: tr("filters.galleryCatalog.burlap") },
      { value: "canvas", label: tr("filters.galleryCatalog.canvas") },
      { value: "sandstone", label: tr("filters.galleryCatalog.sandstone") },
    ],
    default: "canvas",
  },
  range("scaling", tr("filters.galleryCatalog.scaling"), 50, 200, 100, { suffix: " %" }),
  range("relief", tr("filters.galleryCatalog.relief"), 0, 50, relief),
  light(lightDef),
  { key: "invert", label: tr("common.invert"), type: "checkbox", default: false },
];

/* -------------------------------------------------------------------------
 * The filters
 * ---------------------------------------------------------------------- */

export const GALLERY_FILTERS: GalleryFilterDef[] = perLocale(() => ([
  // ---------------- Artistic ----------------
  {
    id: "coloredPencil",
    label: tr("filters.galleryCatalog.coloredPencil"),
    category: "artistic",
    description: tr("filters.galleryCatalog.redrawsThePictureWithColouredPencils"),
    controls: [range("pencilWidth", tr("filters.galleryCatalog.pencilWidth"), 1, 24, 4), range("strokePressure", tr("filters.galleryCatalog.strokePressure"), 0, 15, 8), range("paperBrightness", tr("filters.galleryCatalog.paperBrightness"), 0, 50, 25)],
  },
  {
    id: "cutout",
    label: tr("filters.galleryCatalog.cutout"),
    category: "artistic",
    description: tr("filters.galleryCatalog.buildsThePictureFromAFew"),
    controls: [range("levels", tr("filters.galleryCatalog.numberOfLevels"), 2, 8, 4), range("simplicity", tr("filters.galleryCatalog.edgeSimplicity"), 0, 10, 4), range("fidelity", tr("filters.galleryCatalog.edgeFidelity"), 1, 3, 2)],
  },
  {
    id: "dryBrush",
    label: tr("filters.galleryCatalog.dryBrush"),
    category: "artistic",
    description: tr("filters.galleryCatalog.paintsWithADryBrushColours"),
    controls: [range("brushSize", tr("filters.galleryCatalog.brushSize"), 0, 10, 2), range("brushDetail", tr("filters.galleryCatalog.brushDetail"), 0, 10, 8), range("texture", tr("common.texture"), 1, 3, 1)],
  },
  {
    id: "filmGrain",
    label: tr("filters.galleryCatalog.filmGrain"),
    category: "artistic",
    description: tr("filters.galleryCatalog.evenGrainInShadowsAndMidtones"),
    controls: [range("grain", tr("common.grain"), 0, 20, 4), range("highlightArea", tr("filters.galleryCatalog.highlightArea"), 0, 20, 0), range("intensity", tr("filters.galleryCatalog.intensity"), 0, 10, 10)],
  },
  {
    id: "fresco",
    label: tr("filters.galleryCatalog.fresco"),
    category: "artistic",
    description: tr("filters.galleryCatalog.coarseQuickRoundedDaubsOfPaint"),
    controls: [range("brushSize", tr("filters.galleryCatalog.brushSize"), 0, 10, 2), range("brushDetail", tr("filters.galleryCatalog.brushDetail"), 0, 10, 8), range("texture", tr("common.texture"), 1, 3, 1)],
  },
  {
    id: "neonGlow",
    label: tr("filters.galleryCatalog.neonGlow"),
    category: "artistic",
    description: tr("filters.galleryCatalog.softensThePictureIntoForegroundAnd"),
    usesColors: true,
    controls: [
      range("glowSize", tr("filters.galleryCatalog.glowSize"), -24, 24, 5),
      range("glowBrightness", tr("filters.galleryCatalog.glowBrightness"), 0, 50, 15),
      { key: "glowColor", label: tr("filters.galleryCatalog.glowColor"), type: "color", default: "#2f6bff" },
    ],
  },
  {
    id: "paintDaubs",
    label: tr("filters.galleryCatalog.paintDaubs"),
    category: "artistic",
    description: tr("filters.galleryCatalog.painterlyDabsInAChoiceOf"),
    controls: [
      range("brushSize", tr("filters.galleryCatalog.brushSize"), 1, 50, 8),
      range("sharpness", tr("filters.galleryCatalog.sharpness"), 0, 40, 7),
      {
        key: "brushType",
        label: tr("filters.galleryCatalog.brushType"),
        type: "select",
        options: [
          { value: "simple", label: tr("filters.galleryCatalog.simple") },
          { value: "lightRough", label: tr("filters.galleryCatalog.lightRough") },
          { value: "darkRough", label: tr("filters.galleryCatalog.darkRough") },
          { value: "wideSharp", label: tr("filters.galleryCatalog.wideSharp") },
          { value: "wideBlurry", label: tr("filters.galleryCatalog.wideBlurry") },
          { value: "sparkle", label: tr("filters.galleryCatalog.sparkle") },
        ],
        default: "simple",
      },
    ],
  },
  {
    id: "paletteKnife",
    label: tr("filters.galleryCatalog.paletteKnife"),
    category: "artistic",
    description: tr("filters.galleryCatalog.laysPaintOnThinlyWithA"),
    controls: [range("strokeSize", tr("filters.galleryCatalog.strokeSize"), 1, 50, 25), range("strokeDetail", tr("filters.galleryCatalog.strokeDetail"), 1, 3, 3), range("softness", tr("filters.galleryCatalog.softness"), 0, 10, 0)],
  },
  {
    id: "plasticWrap",
    label: tr("filters.galleryCatalog.plasticWrap"),
    category: "artistic",
    description: tr("filters.galleryCatalog.wrapsThePictureInShinyPlastic"),
    controls: [range("highlightStrength", tr("filters.galleryCatalog.highlightStrength"), 0, 20, 15), range("detail", tr("common.detail"), 1, 15, 9), range("smoothness", tr("filters.galleryCatalog.smoothness"), 1, 15, 7)],
  },
  {
    id: "posterEdges",
    label: tr("filters.galleryCatalog.posterEdges"),
    category: "artistic",
    description: tr("filters.galleryCatalog.posterisesTheColoursAndDrawsBlack"),
    controls: [range("edgeThickness", tr("filters.galleryCatalog.edgeThickness"), 0, 10, 2), range("edgeIntensity", tr("filters.galleryCatalog.edgeIntensity"), 0, 10, 1), range("posterization", tr("filters.galleryCatalog.posterization"), 0, 6, 2)],
  },
  {
    id: "roughPastels",
    label: tr("filters.galleryCatalog.roughPastels"),
    category: "artistic",
    description: tr("filters.galleryCatalog.chalkyPastelStrokesOnATextured"),
    controls: [range("strokeLength", tr("filters.galleryCatalog.strokeLength"), 0, 40, 6), range("strokeDetail", tr("filters.galleryCatalog.strokeDetail"), 1, 20, 4), ...textureControls(20, "bottom")],
  },
  {
    id: "smudgeStick",
    label: tr("filters.galleryCatalog.smudgeStick"),
    category: "artistic",
    description: tr("filters.galleryCatalog.shortDiagonalStrokesSmudgeTheDarker"),
    controls: [range("strokeLength", tr("filters.galleryCatalog.strokeLength"), 0, 10, 2), range("highlightArea", tr("filters.galleryCatalog.highlightArea"), 0, 20, 0), range("intensity", tr("filters.galleryCatalog.intensity"), 0, 10, 0)],
  },
  {
    id: "sponge",
    label: tr("filters.galleryCatalog.sponge"),
    category: "artistic",
    description: tr("filters.galleryCatalog.dabbedOnWithASpongeHighly"),
    controls: [range("brushSize", tr("filters.galleryCatalog.brushSize"), 0, 10, 2), range("definition", tr("filters.galleryCatalog.definition"), 0, 25, 12), range("smoothness", tr("filters.galleryCatalog.smoothness"), 1, 15, 5)],
  },
  {
    id: "underpainting",
    label: tr("filters.galleryCatalog.underpainting"),
    category: "artistic",
    description: tr("filters.galleryCatalog.paintsThePictureOntoATextured"),
    controls: [range("brushSize", tr("filters.galleryCatalog.brushSize"), 0, 40, 6), range("textureCoverage", tr("filters.galleryCatalog.textureCoverage"), 0, 40, 16), ...textureControls(4)],
  },
  {
    id: "watercolor",
    label: tr("filters.galleryCatalog.watercolor"),
    category: "artistic",
    description: tr("filters.galleryCatalog.watercolourSimplifiedDetailSaturatedWashes"),
    controls: [range("brushDetail", tr("filters.galleryCatalog.brushDetail"), 1, 14, 9), range("shadowIntensity", tr("filters.galleryCatalog.shadowIntensity"), 0, 10, 1), range("texture", tr("common.texture"), 1, 3, 1)],
  },

  // ---------------- Brush Strokes ----------------
  {
    id: "accentedEdges",
    label: tr("filters.galleryCatalog.accentedEdges"),
    category: "brushStrokes",
    description: tr("filters.galleryCatalog.accentsTheEdgesWithHighBrightness"),
    controls: [range("edgeWidth", tr("filters.galleryCatalog.edgeWidth"), 1, 14, 2), range("edgeBrightness", tr("filters.galleryCatalog.edgeBrightness"), 0, 50, 38), range("smoothness", tr("filters.galleryCatalog.smoothness"), 1, 15, 5)],
  },
  {
    id: "angledStrokes",
    label: tr("filters.galleryCatalog.angledStrokes"),
    category: "brushStrokes",
    description: tr("filters.galleryCatalog.repaintsWithDiagonalStrokesLightAreas"),
    controls: [range("directionBalance", tr("filters.galleryCatalog.directionBalance"), 0, 100, 50), range("strokeLength", tr("filters.galleryCatalog.strokeLength"), 3, 50, 15), range("sharpness", tr("filters.galleryCatalog.sharpness"), 0, 10, 3)],
  },
  {
    id: "crosshatch",
    label: tr("filters.galleryCatalog.crosshatch"),
    category: "brushStrokes",
    description: tr("filters.galleryCatalog.keepsTheDetailAndColoursBut"),
    controls: [range("strokeLength", tr("filters.galleryCatalog.strokeLength"), 3, 50, 9), range("sharpness", tr("filters.galleryCatalog.sharpness"), 0, 20, 6), range("strength", tr("common.strength"), 1, 3, 1)],
  },
  {
    id: "darkStrokes",
    label: tr("filters.galleryCatalog.darkStrokes"),
    category: "brushStrokes",
    description: tr("filters.galleryCatalog.darkAreasGetShortTightDark"),
    controls: [range("balance", tr("filters.galleryCatalog.balance"), 0, 10, 5), range("blackIntensity", tr("filters.galleryCatalog.blackIntensity"), 0, 10, 6), range("whiteIntensity", tr("filters.galleryCatalog.whiteIntensity"), 0, 10, 2)],
  },
  {
    id: "inkOutlines",
    label: tr("filters.galleryCatalog.inkOutlines"),
    category: "brushStrokes",
    description: tr("filters.galleryCatalog.redrawsWithFineNarrowLinesOver"),
    controls: [range("strokeLength", tr("filters.galleryCatalog.strokeLength"), 1, 50, 4), range("darkIntensity", tr("filters.galleryCatalog.darkIntensity"), 0, 50, 20), range("lightIntensity", tr("filters.galleryCatalog.lightIntensity"), 0, 50, 10)],
  },
  {
    id: "spatter",
    label: tr("filters.galleryCatalog.spatter"),
    category: "brushStrokes",
    description: tr("filters.galleryCatalog.theEffectOfASpatterAirbrush"),
    controls: [range("sprayRadius", tr("filters.galleryCatalog.sprayRadius"), 0, 25, 10), range("smoothness", tr("filters.galleryCatalog.smoothness"), 1, 15, 5)],
  },
  {
    id: "sprayedStrokes",
    label: tr("filters.galleryCatalog.sprayedStrokes"),
    category: "brushStrokes",
    description: tr("filters.galleryCatalog.repaintsWithThePicturesDominantColours"),
    controls: [
      range("strokeLength", tr("filters.galleryCatalog.strokeLength"), 0, 20, 12),
      range("sprayRadius", tr("filters.galleryCatalog.sprayRadius"), 0, 25, 7),
      { key: "direction", label: tr("filters.galleryCatalog.strokeDirection"), type: "select", options: STROKE_DIRECTIONS, default: "rightDiagonal" },
    ],
  },
  {
    id: "sumiE",
    label: tr("filters.galleryCatalog.sumiE"),
    category: "brushStrokes",
    description: tr("filters.galleryCatalog.japaneseInkPaintingAWetBrush"),
    controls: [range("strokeWidth", tr("filters.galleryCatalog.strokeWidth"), 3, 15, 10), range("strokePressure", tr("filters.galleryCatalog.strokePressure"), 0, 15, 2), range("contrast", tr("common.contrast"), 0, 40, 16)],
  },

  // ---------------- Distort ----------------
  {
    id: "diffuseGlow",
    label: tr("filters.galleryCatalog.diffuseGlow"),
    category: "distort",
    description: tr("filters.galleryCatalog.looksThroughASoftDiffusionFilter"),
    usesColors: true,
    controls: [range("graininess", tr("filters.galleryCatalog.graininess"), 0, 10, 6), range("glowAmount", tr("filters.galleryCatalog.glowAmount"), 0, 20, 10), range("clearAmount", tr("filters.galleryCatalog.clearAmount"), 0, 20, 15)],
  },
  {
    id: "glass",
    label: tr("filters.galleryCatalog.glass"),
    category: "distort",
    description: tr("filters.galleryCatalog.seenThroughGlassOfAChosen"),
    controls: [
      range("distortion", tr("common.distortion"), 0, 20, 5),
      range("smoothness", tr("filters.galleryCatalog.smoothness"), 1, 15, 3),
      {
        key: "texture",
        label: tr("common.texture"),
        type: "select",
        options: [
          { value: "blocks", label: tr("filters.galleryCatalog.blocks") },
          { value: "canvas", label: tr("filters.galleryCatalog.canvas") },
          { value: "frosted", label: tr("filters.galleryCatalog.frosted") },
          { value: "tinyLens", label: tr("filters.galleryCatalog.tinyLens") },
        ],
        default: "frosted",
      },
      range("scaling", tr("filters.galleryCatalog.scaling"), 50, 200, 100, { suffix: " %" }),
      { key: "invert", label: tr("common.invert"), type: "checkbox", default: false },
    ],
  },
  {
    id: "oceanRipple",
    label: tr("filters.galleryCatalog.oceanRipple"),
    category: "distort",
    description: tr("filters.galleryCatalog.randomlySpacedRipplesAsIfThe"),
    controls: [range("rippleSize", tr("filters.galleryCatalog.rippleSize"), 1, 15, 9), range("rippleMagnitude", tr("filters.galleryCatalog.rippleMagnitude"), 0, 20, 9)],
  },

  // ---------------- Sketch ----------------
  {
    id: "basRelief",
    label: tr("filters.galleryCatalog.basRelief"),
    category: "sketch",
    description: tr("filters.galleryCatalog.carvesThePictureInLowRelief"),
    usesColors: true,
    controls: [range("detail", tr("common.detail"), 1, 15, 13), range("smoothness", tr("filters.galleryCatalog.smoothness"), 1, 15, 3), light("bottom")],
  },
  {
    id: "chalkCharcoal",
    label: tr("filters.galleryCatalog.chalkCharcoal"),
    category: "sketch",
    description: tr("filters.galleryCatalog.highlightsAndMidtonesInCoarseChalk"),
    usesColors: true,
    controls: [range("charcoalArea", tr("filters.galleryCatalog.charcoalArea"), 0, 20, 6), range("chalkArea", tr("filters.galleryCatalog.chalkArea"), 0, 20, 6), range("strokePressure", tr("filters.galleryCatalog.strokePressure"), 0, 5, 1)],
  },
  {
    id: "charcoal",
    label: tr("filters.galleryCatalog.charcoal"),
    category: "sketch",
    description: tr("filters.galleryCatalog.aSmudgedPosterisedCharcoalDrawingBold"),
    usesColors: true,
    controls: [range("thickness", tr("filters.galleryCatalog.charcoalThickness"), 1, 7, 1), range("detail", tr("common.detail"), 0, 5, 5), range("balance", tr("filters.galleryCatalog.lightDarkBalance"), 0, 100, 50)],
  },
  {
    id: "chrome",
    label: tr("filters.galleryCatalog.chrome"),
    category: "sketch",
    description: tr("filters.galleryCatalog.asIfTheSurfaceWerePolished"),
    controls: [range("detail", tr("common.detail"), 0, 10, 4), range("smoothness", tr("filters.galleryCatalog.smoothness"), 0, 10, 7)],
  },
  {
    id: "conteCrayon",
    label: tr("filters.galleryCatalog.conteCrayon"),
    category: "sketch",
    description: tr("filters.galleryCatalog.denseDarkAndPureWhiteConte"),
    usesColors: true,
    controls: [range("foregroundLevel", tr("filters.galleryCatalog.foregroundLevel"), 1, 15, 11), range("backgroundLevel", tr("filters.galleryCatalog.backgroundLevel"), 1, 15, 7), ...textureControls(4)],
  },
  {
    id: "graphicPen",
    label: tr("filters.galleryCatalog.graphicPen"),
    category: "sketch",
    description: tr("filters.galleryCatalog.fineStraightInkStrokesCaptureThe"),
    usesColors: true,
    controls: [
      range("strokeLength", tr("filters.galleryCatalog.strokeLength"), 1, 15, 15),
      range("balance", tr("filters.galleryCatalog.lightDarkBalance"), 0, 100, 50),
      { key: "direction", label: tr("filters.galleryCatalog.strokeDirection"), type: "select", options: STROKE_DIRECTIONS, default: "rightDiagonal" },
    ],
  },
  {
    id: "halftonePattern",
    label: tr("filters.galleryCatalog.halftonePattern"),
    category: "sketch",
    description: tr("filters.galleryCatalog.aHalftoneScreenOfDotsLines"),
    usesColors: true,
    controls: [
      range("size", tr("common.size"), 1, 12, 1),
      range("contrast", tr("common.contrast"), 0, 50, 5),
      {
        key: "pattern",
        label: tr("filters.galleryCatalog.patternType"),
        type: "select",
        options: [
          { value: "circle", label: tr("common.circle") },
          { value: "dot", label: tr("filters.galleryCatalog.dot") },
          { value: "line", label: tr("filters.galleryCatalog.line") },
        ],
        default: "dot",
      },
    ],
  },
  {
    id: "notePaper",
    label: tr("filters.galleryCatalog.notePaper"),
    category: "sketch",
    description: tr("filters.galleryCatalog.asIfMadeOfHandmadePaper"),
    usesColors: true,
    controls: [range("imageBalance", tr("filters.galleryCatalog.imageBalance"), 0, 50, 25), range("graininess", tr("filters.galleryCatalog.graininess"), 0, 20, 10), range("relief", tr("filters.galleryCatalog.relief"), 0, 25, 11)],
  },
  {
    id: "photocopy",
    label: tr("filters.galleryCatalog.photocopy"),
    category: "sketch",
    description: tr("filters.galleryCatalog.aPhotocopyLargeDarkAreasCopy"),
    usesColors: true,
    controls: [range("detail", tr("common.detail"), 1, 24, 7), range("darkness", tr("filters.galleryCatalog.darkness"), 1, 50, 8)],
  },
  {
    id: "plaster",
    label: tr("filters.galleryCatalog.plaster"),
    category: "sketch",
    description: tr("filters.galleryCatalog.mouldedFromPlasterDarkAreasRaised"),
    usesColors: true,
    controls: [range("imageBalance", tr("filters.galleryCatalog.imageBalance"), 0, 50, 20), range("smoothness", tr("filters.galleryCatalog.smoothness"), 1, 15, 2), light("top")],
  },
  {
    id: "reticulation",
    label: tr("filters.galleryCatalog.reticulation"),
    category: "sketch",
    description: tr("filters.galleryCatalog.theControlledShrinkingAndDistortingOf"),
    usesColors: true,
    controls: [range("density", tr("common.density"), 0, 50, 12), range("foregroundLevel", tr("filters.galleryCatalog.foregroundLevel"), 0, 50, 40), range("backgroundLevel", tr("filters.galleryCatalog.backgroundLevel"), 0, 50, 5)],
  },
  {
    id: "stamp",
    label: tr("filters.galleryCatalog.stamp"),
    category: "sketch",
    description: tr("filters.galleryCatalog.asIfMadeWithARubber"),
    usesColors: true,
    controls: [range("balance", tr("filters.galleryCatalog.lightDarkBalance"), 0, 50, 25), range("smoothness", tr("filters.galleryCatalog.smoothness"), 1, 50, 5)],
  },
  {
    id: "tornEdges",
    label: tr("filters.galleryCatalog.tornEdges"),
    category: "sketch",
    description: tr("filters.galleryCatalog.raggedTornPiecesOfPaperIn"),
    usesColors: true,
    controls: [range("imageBalance", tr("filters.galleryCatalog.imageBalance"), 0, 50, 25), range("smoothness", tr("filters.galleryCatalog.smoothness"), 1, 15, 11), range("contrast", tr("common.contrast"), 1, 25, 17)],
  },
  {
    id: "waterPaper",
    label: tr("filters.galleryCatalog.waterPaper"),
    category: "sketch",
    description: tr("filters.galleryCatalog.blotchyDaubsThatSeemPaintedOnto"),
    controls: [range("fiberLength", tr("filters.galleryCatalog.fiberLength"), 3, 50, 15), range("brightness", tr("common.brightness"), 0, 100, 60), range("contrast", tr("common.contrast"), 0, 100, 80)],
  },

  // ---------------- Stylize ----------------
  {
    id: "glowingEdges",
    label: tr("filters.galleryCatalog.glowingEdges"),
    category: "stylize",
    description: tr("filters.galleryCatalog.findsTheEdgesInTheirOwn"),
    controls: [range("edgeWidth", tr("filters.galleryCatalog.edgeWidth"), 1, 14, 2), range("edgeBrightness", tr("filters.galleryCatalog.edgeBrightness"), 0, 20, 6), range("smoothness", tr("filters.galleryCatalog.smoothness"), 1, 15, 5)],
  },

  // ---------------- Texture ----------------
  {
    id: "craquelure",
    label: tr("filters.galleryCatalog.craquelure"),
    category: "texture",
    description: tr("filters.galleryCatalog.paintsThePictureOntoAHigh"),
    controls: [range("crackSpacing", tr("filters.galleryCatalog.crackSpacing"), 2, 100, 15), range("crackDepth", tr("filters.galleryCatalog.crackDepth"), 0, 10, 6), range("crackBrightness", tr("filters.galleryCatalog.crackBrightness"), 0, 10, 9)],
  },
  {
    id: "grain",
    label: tr("common.grain"),
    category: "texture",
    description: tr("filters.galleryCatalog.tenKindsOfGrainFromRegular"),
    usesColors: true,
    controls: [
      range("intensity", tr("filters.galleryCatalog.intensity"), 0, 100, 40),
      range("contrast", tr("common.contrast"), 0, 100, 50),
      {
        key: "grainType",
        label: tr("filters.galleryCatalog.grainType"),
        type: "select",
        options: [
          { value: "regular", label: tr("filters.galleryCatalog.regular") },
          { value: "soft", label: tr("filters.galleryCatalog.soft") },
          { value: "sprinkles", label: tr("filters.galleryCatalog.sprinkles") },
          { value: "clumped", label: tr("filters.galleryCatalog.clumped") },
          { value: "contrasty", label: tr("filters.galleryCatalog.contrasty") },
          { value: "enlarged", label: tr("filters.galleryCatalog.enlarged") },
          { value: "stippled", label: tr("filters.galleryCatalog.stippled") },
          { value: "horizontal", label: tr("common.horizontal") },
          { value: "vertical", label: tr("common.vertical") },
          { value: "speckle", label: tr("filters.galleryCatalog.speckle") },
        ],
        default: "regular",
      },
    ],
  },
  {
    id: "mosaicTiles",
    label: tr("filters.galleryCatalog.mosaicTiles"),
    category: "texture",
    description: tr("filters.galleryCatalog.smallChipsOrTilesWithGrout"),
    controls: [range("tileSize", tr("filters.galleryCatalog.tileSize"), 2, 100, 12), range("groutWidth", tr("filters.galleryCatalog.groutWidth"), 1, 15, 3), range("lightenGrout", tr("filters.galleryCatalog.lightenGrout"), 0, 10, 9)],
  },
  {
    id: "patchwork",
    label: tr("filters.galleryCatalog.patchwork"),
    category: "texture",
    description: tr("filters.galleryCatalog.squaresFilledWithThePicturesColour"),
    controls: [range("squareSize", tr("filters.galleryCatalog.squareSize"), 0, 10, 4), range("relief", tr("filters.galleryCatalog.relief"), 0, 25, 8)],
  },
  {
    id: "stainedGlass",
    label: tr("filters.galleryCatalog.stainedGlass"),
    category: "texture",
    description: tr("filters.galleryCatalog.singleColouredCellsOfGlassLeaded"),
    usesColors: true,
    controls: [range("cellSize", tr("filters.galleryCatalog.cellSize"), 2, 50, 10), range("borderThickness", tr("filters.galleryCatalog.borderThickness"), 1, 20, 4), range("lightIntensity", tr("filters.galleryCatalog.lightIntensity"), 0, 10, 3)],
  },
  {
    id: "texturizer",
    label: tr("filters.galleryCatalog.texturizer"),
    category: "texture",
    description: tr("filters.galleryCatalog.appliesATextureBrickBurlapCanvas"),
    controls: textureControls(4),
  },
]));

const BY_ID = perLocale(() => new Map(GALLERY_FILTERS.map((f) => [f.id, f])));

export const GALLERY_FILTER_IDS = GALLERY_FILTERS.map((f) => f.id);

export const galleryFilterDef = (id: GalleryFilterId): GalleryFilterDef => BY_ID.get(id) ?? GALLERY_FILTERS[0];

export const isGalleryFilterId = (v: unknown): v is GalleryFilterId => typeof v === "string" && BY_ID.has(v as GalleryFilterId);

export const galleryCategoryLabel = (c: GalleryCategory) => GALLERY_CATEGORIES.find((x) => x.category === c)?.label ?? "";

/** A filter's factory settings. */
export const defaultParams = (id: GalleryFilterId): GalleryParams => {
  const out: GalleryParams = {};
  for (const c of galleryFilterDef(id).controls) out[c.key] = c.default;
  return out;
};

const HEX = /^#[0-9a-f]{6}$/i;

/** One control's value, checked: within range, one of the options, a colour. Anything else gets the default. */
export const controlValue = (c: GalleryControl, v: unknown): number | string | boolean => {
  switch (c.type) {
    case "range": {
      const n = typeof v === "number" ? v : typeof v === "string" ? Number(v) : NaN;
      if (!Number.isFinite(n)) return c.default;
      const step = c.step ?? 1;
      const clamped = Math.min(c.max, Math.max(c.min, n));
      return step >= 1 ? Math.round(clamped) : Math.round(clamped / step) * step;
    }
    case "select":
      return typeof v === "string" && c.options.some((o) => o.value === v) ? v : c.default;
    case "checkbox":
      return typeof v === "boolean" ? v : c.default;
    case "color":
      return typeof v === "string" && HEX.test(v) ? v.toLowerCase() : c.default;
  }
};

/** A filter's settings with every control present and valid. */
export const normalizeParams = (id: GalleryFilterId, value: unknown): GalleryParams => {
  const src = value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : {};
  const out: GalleryParams = {};
  for (const c of galleryFilterDef(id).controls) out[c.key] = controlValue(c, src[c.key]);
  return out;
};

/** Typed reads of a filter's settings, for the engine. */
export const num = (p: GalleryParams, key: string, fallback = 0): number => (typeof p[key] === "number" ? (p[key] as number) : fallback);
export const str = (p: GalleryParams, key: string, fallback = ""): string => (typeof p[key] === "string" ? (p[key] as string) : fallback);
export const bool = (p: GalleryParams, key: string): boolean => p[key] === true;
