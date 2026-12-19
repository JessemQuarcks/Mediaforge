import { tr } from "../i18n";
export type ToolId =
  | "move"
  | "hand"
  | "zoom"
  | "marquee-rect"
  | "marquee-ellipse"
  | "lasso"
  | "lasso-poly"
  | "object-select"
  | "quick-select"
  | "magic-wand"
  | "text"
  | "number"
  | "barcode"
  | "shape"
  | "brush"
  | "eraser"
  | "clone-stamp"
  | "spot-heal"
  | "dodge"
  | "burn"
  | "sponge"
  | "gradient"
  /** Freeform gradient: colour points or a mesh of colour nodes, as an editable fill layer (see lib/freeform). */
  | "freeform-gradient"
  | "paint-bucket"
  | "remove"
  | "crop"
  | "slice"
  | "measure"
  | "count"
  | "note"
  | "pen"
  | "freeform-pen"
  | "content-aware-trace"
  | "curvature-pen"
  | "add-anchor"
  | "delete-anchor"
  | "convert-point"
  | "path-select"
  | "direct-select"
  /** Whichever tool of an extension is picked (see lib/extensions): one slot for them all. */
  | "extension"
  /** Pins a comment on the work, in a shared project (see lib/collab). */
  | "comment";

export interface ToolDef {
  id: ToolId;
  label: string;
  /** Single key that selects the tool, shown in tooltips and menus. */
  shortcut: string;
  /** One-line hint for the status bar. */
  hint: string;
}

export const TOOLS: ToolDef[] = [
  {
    id: "move",
    get label() { return tr("tools.move"); },
    shortcut: "V",
    get hint() { return tr("tools.clickToSelectShiftClickAdd"); },
  },
  {
    id: "hand",
    get label() { return tr("tools.hand"); },
    shortcut: "H",
    get hint() { return tr("tools.dragToPanTheViewHold"); },
  },
  {
    id: "zoom",
    get label() { return tr("common.zoom"); },
    shortcut: "Z",
    get hint() { return tr("tools.clickToZoomInAltClick"); },
  },
  {
    id: "marquee-rect",
    get label() { return tr("tools.rectangularMarquee"); },
    shortcut: "M",
    get hint() { return tr("tools.dragToSelectShiftAddsOr"); },
  },
  {
    id: "marquee-ellipse",
    get label() { return tr("tools.ellipticalMarquee"); },
    shortcut: "M",
    get hint() { return tr("tools.dragToSelectAnEllipseShift"); },
  },
  {
    id: "lasso",
    get label() { return tr("tools.lasso"); },
    shortcut: "L",
    get hint() { return tr("tools.dragAroundAnAreaToSelect"); },
  },
  {
    id: "lasso-poly",
    get label() { return tr("tools.polygonalLasso"); },
    shortcut: "L",
    get hint() { return tr("tools.clickToPlaceCornersClickThe"); },
  },
  {
    id: "object-select",
    get label() { return tr("common.objectSelection"); },
    shortcut: "W",
    get hint() { return tr("tools.aiClickAnObjectToSelect"); },
  },
  {
    id: "quick-select",
    get label() { return tr("tools.quickSelection"); },
    shortcut: "W",
    get hint() { return tr("tools.paintOverAnAreaToSelect"); },
  },
  {
    id: "magic-wand",
    get label() { return tr("tools.magicWand"); },
    shortcut: "W",
    get hint() { return tr("tools.clickAColourToSelectIt"); },
  },
  {
    id: "text",
    get label() { return tr("common.text"); },
    shortcut: "T",
    get hint() { return tr("tools.clickToPlaceTextOrDrag"); },
  },
  {
    id: "number",
    get label() { return tr("common.serialNumber"); },
    shortcut: "N",
    get hint() { return tr("tools.clickOrDragToPlaceThe"); },
  },
  {
    id: "barcode",
    get label() { return tr("tools.barcode"); },
    shortcut: "Q",
    get hint() { return tr("tools.clickToDropAQrCode"); },
  },
  {
    id: "shape",
    get label() { return tr("common.shape"); },
    shortcut: "U",
    get hint() { return tr("tools.dragToDrawAShapeLayer"); },
  },
  {
    id: "pen",
    get label() { return tr("tools.pen"); },
    shortcut: "P",
    get hint() { return tr("tools.clickForACornerDragCurve"); },
  },
  {
    id: "freeform-pen",
    get label() { return tr("tools.freeformPen"); },
    shortcut: "P",
    get hint() { return tr("tools.dragToDrawAPathFreehand"); },
  },
  {
    id: "content-aware-trace",
    get label() { return tr("tools.contentAwareTracing"); },
    shortcut: "P",
    get hint() { return tr("tools.hoverAnEdgeInThePicture"); },
  },
  {
    id: "curvature-pen",
    get label() { return tr("tools.curvaturePen"); },
    shortcut: "P",
    get hint() { return tr("tools.clickToPlacePointsTheCurve"); },
  },
  {
    id: "add-anchor",
    get label() { return tr("tools.addAnchorPoint"); },
    shortcut: "P",
    get hint() { return tr("tools.clickASegmentOfThePath"); },
  },
  {
    id: "delete-anchor",
    get label() { return tr("tools.deleteAnchorPoint"); },
    shortcut: "P",
    get hint() { return tr("tools.clickAnAnchorToRemoveIt"); },
  },
  {
    id: "convert-point",
    get label() { return tr("tools.convertPoint"); },
    shortcut: "P",
    get hint() { return tr("tools.clickASmoothAnchorToMake"); },
  },
  {
    id: "path-select",
    get label() { return tr("tools.pathSelection"); },
    shortcut: "A",
    get hint() { return tr("tools.clickAPathOrShapeTo"); },
  },
  {
    id: "direct-select",
    get label() { return tr("tools.directSelection"); },
    shortcut: "A",
    get hint() { return tr("tools.clickOrMarqueeAnchorsToSelect"); },
  },
  {
    id: "brush",
    get label() { return tr("common.brush"); },
    shortcut: "B",
    get hint() { return tr("tools.paintOnAPixelLayerOne"); },
  },
  {
    id: "eraser",
    get label() { return tr("common.eraser"); },
    shortcut: "E",
    get hint() { return tr("tools.erasePixelsFromTheSelectedPixel"); },
  },
  {
    id: "clone-stamp",
    get label() { return tr("tools.cloneStamp"); },
    shortcut: "S",
    get hint() { return tr("tools.altClickToSetTheSource"); },
  },
  {
    id: "spot-heal",
    get label() { return tr("tools.spotHealingBrush"); },
    shortcut: "J",
    get hint() { return tr("tools.paintOverABlemishOrSpot"); },
  },
  {
    id: "dodge",
    get label() { return tr("tools.dodge"); },
    shortcut: "O",
    get hint() { return tr("tools.dodgeHint"); },
  },
  {
    id: "burn",
    get label() { return tr("tools.burn"); },
    shortcut: "O",
    get hint() { return tr("tools.burnHint"); },
  },
  {
    id: "sponge",
    get label() { return tr("tools.sponge"); },
    shortcut: "O",
    get hint() { return tr("tools.spongeHint"); },
  },
  {
    id: "gradient",
    get label() { return tr("common.gradient"); },
    shortcut: "G",
    get hint() { return tr("tools.gradientHint"); },
  },
  {
    id: "freeform-gradient",
    get label() { return tr("tools.freeformGradient"); },
    shortcut: "G",
    get hint() { return tr("tools.freeformGradientHint"); },
  },
  {
    id: "paint-bucket",
    get label() { return tr("tools.paintBucket"); },
    shortcut: "G",
    get hint() { return tr("tools.clickToFillSimilarColoursWith"); },
  },
  {
    id: "remove",
    get label() { return tr("common.remove"); },
    shortcut: "J",
    get hint() { return tr("tools.aiPaintOverSomethingToRemove"); },
  },
  {
    id: "crop",
    get label() { return tr("common.crop"); },
    shortcut: "C",
    get hint() { return tr("tools.dragTheHandlesOrDragOut"); },
  },
  {
    id: "slice",
    get label() { return tr("tools.slice"); },
    shortcut: "C",
    get hint() { return tr("tools.dragToDrawASliceEach"); },
  },
  {
    id: "measure",
    get label() { return tr("tools.measure"); },
    shortcut: "I",
    get hint() { return tr("tools.dragALineToReadIts"); },
  },
  {
    id: "count",
    get label() { return tr("common.count"); },
    shortcut: "I",
    get hint() { return tr("tools.clickToDropANumberedMarker"); },
  },
  {
    id: "note",
    get label() { return tr("tools.note"); },
    shortcut: "I",
    get hint() { return tr("tools.clickToPinANoteAnd"); },
  },
  {
    id: "comment",
    get label() { return tr("tools.comment"); },
    shortcut: "K",
    get hint() { return tr("tools.clickToPinAComment"); },
  },
];

export const toolById = (id: ToolId): ToolDef =>
  TOOLS.find((t) => t.id === id) ?? TOOLS[0];

export const toolForKey = (key: string): ToolId | null =>
  TOOLS.find((t) => t.shortcut.toLowerCase() === key.toLowerCase())?.id ?? null;

/**
 * Tools that share a toolbar slot and a shortcut, as in Photoshop: the slot
 * shows the last one used, its key picks it, Shift+key cycles through them.
 */
export interface ToolFamily {
  id: string;
  label: string;
  tools: ToolId[];
  /** The tools Shift+key cycles through, when not all of them (as Shift+P skips the anchor tools). */
  cycle?: ToolId[];
}

export const TOOL_FAMILIES: ToolFamily[] = [
  { id: "marquee", get label() { return tr("tools.marqueeTools"); }, tools: ["marquee-rect", "marquee-ellipse"] },
  { id: "lasso", get label() { return tr("tools.lassoTools"); }, tools: ["lasso", "lasso-poly"] },
  { id: "select", get label() { return tr("tools.selectionTools"); }, tools: ["object-select", "quick-select", "magic-wand"] },
  {
    id: "pen",
    get label() { return tr("tools.penTools"); },
    tools: ["pen", "freeform-pen", "content-aware-trace", "curvature-pen", "add-anchor", "delete-anchor", "convert-point"],
    cycle: ["pen", "freeform-pen", "content-aware-trace", "curvature-pen"],
  },
  { id: "pathSelect", get label() { return tr("tools.pathSelectionTools"); }, tools: ["path-select", "direct-select"] },
  { id: "heal", get label() { return tr("tools.healingTools"); }, tools: ["spot-heal", "remove"] },
  { id: "toning", get label() { return tr("tools.toningTools"); }, tools: ["dodge", "burn", "sponge"] },
  // Its id is the Paint Bucket's own, so a key set for the bucket still picks the slot.
  { id: "paint-bucket", get label() { return tr("tools.fillTools"); }, tools: ["gradient", "paint-bucket", "freeform-gradient"] },
  // Its id is the Crop tool's own, so a key set for Crop still picks the slot.
  { id: "crop", get label() { return tr("tools.cropAndSliceTools"); }, tools: ["crop", "slice"] },
  { id: "annotate", get label() { return tr("tools.measureCountAndNoteTools"); }, tools: ["measure", "count", "note"] },
];

/** The working-overlay tools: they mark up the canvas, never the label. */
export const ANNOTATION_TOOLS: ToolId[] = ["measure", "count", "note"];

export const isAnnotationTool = (tool: ToolId) => ANNOTATION_TOOLS.includes(tool);

/** The toning tools: they paint with the brush tip and lighten, darken or (de)saturate what is there. */
export const TONING_TOOLS: ToolId[] = ["dodge", "burn", "sponge"];

export const isToningTool = (tool: ToolId): tool is "dodge" | "burn" | "sponge" => TONING_TOOLS.includes(tool);

/** The retouching tools: they paint with the brush tip but take their pixels from the picture. */
export const RETOUCH_TOOLS: ToolId[] = ["clone-stamp", "spot-heal", ...TONING_TOOLS];

export const isRetouchTool = (tool: ToolId) => RETOUCH_TOOLS.includes(tool);

export const familyOf = (tool: ToolId): ToolFamily | undefined => TOOL_FAMILIES.find((f) => f.tools.includes(tool));

export const familyForKey = (key: string): ToolFamily | undefined => {
  const tool = toolForKey(key);
  return tool ? familyOf(tool) : undefined;
};

/** The family member after `tool`, wrapping. */
export const nextInFamily = (tool: ToolId): ToolId => {
  const family = familyOf(tool);
  if (!family) return tool;
  const ring = family.cycle ?? family.tools;
  const at = ring.indexOf(tool);
  return ring[(at + 1) % ring.length];
};

/** Tools that make or change the pixel selection. */
export const SELECTION_TOOLS: ToolId[] = [
  "marquee-rect",
  "marquee-ellipse",
  "lasso",
  "lasso-poly",
  "object-select",
  "quick-select",
  "magic-wand",
];

export const isSelectionTool = (tool: ToolId) => SELECTION_TOOLS.includes(tool);

/** The Pen tools and the path selection tools: they draw and edit vector paths. */
export const PATH_TOOLS: ToolId[] = [
  "pen",
  "freeform-pen",
  "content-aware-trace",
  "curvature-pen",
  "add-anchor",
  "delete-anchor",
  "convert-point",
  "path-select",
  "direct-select",
];

export const isPathTool = (tool: ToolId) => PATH_TOOLS.includes(tool);

/** Tools that create path components (and so care about Shape / Path mode). */
export const PATH_DRAWING_TOOLS: ToolId[] = ["pen", "freeform-pen", "content-aware-trace", "curvature-pen"];
