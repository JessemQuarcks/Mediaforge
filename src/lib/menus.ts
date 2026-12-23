import type { EditMode } from "./modes";
import { COMPOSING, EDIT_MODES, LAYOUT, MODE_LABELS, MOTION_ONLY, PAINTING, PIXEL_ONLY, STILL, TRACING, forMode, inMode } from "./modes";
import { canTrace } from "./trace/apply";
import type { FillContents } from "./fill/settings";
import type { ImageFit, LabelDesign, LabelElement, LayerColorTag } from "../types";
import type { Vision } from "./color/cvd";
import { VISIONS, VISION_MENU_LABELS } from "./color/cvd";
import { COLOR_TAGS } from "./layerPanel";
import type { MenuDef, MenuEntry } from "../components/Menu";
import type { Alignment, Distribution } from "./align";
import { ALIGNMENTS, DISTRIBUTIONS } from "./align";
import type { Preset } from "./defaults";
import type { ToolId } from "./tools";
import { TOOLS } from "./tools";
import type { CategoryId } from "./properties";
import type { DockSide, OptionsBarOverflow, PanelId, WorkspacePrefs } from "./workspace";
import { PANEL_TITLES } from "./workspace";
import { allWorkspaces, workspaceModified } from "./workspaces";
import { ZOOM_PRESETS } from "./zoom";
import { isCropped } from "./imageEdit";
import { EFFECT_DEFS, EFFECT_PRESETS, supportsEffects } from "./effects";
import type { PathOp, ShapeKind } from "../types";
import { COMBINE_OPS } from "./paths/combineShapes";
import { SHAPES } from "./shapes";
import type { AdjustmentKind } from "../types";
import { ADJUSTMENT_GROUPS, FILL_DEFS, isAdjustmentLayer } from "./adjustments";
import type { ModifyKind } from "./selection/useSelection";
import type { AddMaskKind } from "./layerOps";
import type { Capability } from "./ai/types";
import { TOOL_FAMILIES } from "./tools";
import type { TransformMode } from "./freeTransform";
import { TRANSFORM_MODES } from "./freeTransform";
import type { WarpStyle } from "../types";
import { WARP_STYLES } from "./transform";
import type { MemoryTab } from "./memory";
import type { BlurGalleryTool, FilterKind, SmartObjectSource } from "../types";
import { FILTER_DEFS, FILTER_GROUPS, filterLabel } from "./filters";
import type { OfferedCommand, OfferedFilter } from "./extensions/manager";
import { hasOptions } from "./extensions/manager";
import { BLUR_GALLERY_TOOLS } from "./filters/blurGallery";
import { filterTarget } from "./filterOps";
import type { ColorMode, GalleryFilterId } from "../types";
import { GALLERY_CATEGORIES, GALLERY_FILTERS } from "./filters/galleryCatalog";
import { BIT_DEPTHS, COLOR_MODELS, colorModeOf, galleryAllowed } from "./colorMode";
import { isSmartTransformed } from "./smartObjects";
import type { Unit } from "../types";
import type { AnnotationKind, AnnotationRef } from "./annotations/model";
import { annotationsOf, hasAnnotations } from "./annotations/model";

import { formatBinding, shortcutLabel as sc, toolShortcut } from "./shortcuts";
import { LOCALES, autoLocale, getLocaleChoice, tr } from "../i18n";
import type { LocaleChoice } from "../i18n";

export type BarKey = "showToolbar" | "showOptionsBar" | "showTabs" | "showStatusBar";

/** Everything a menu can do. Built once per render in App. */
export interface MenuCommands {
  /** Back to the Home screen. */
  home: () => void;
  /** The New project dialog: size and settings first. */
  newProject: () => void;
  newDesign: (preset: Preset) => void;
  openDesign: (id: string) => void;
  closeTab: (id: string) => void;
  placeEmbedded: () => void;
  importFile: () => void;
  exportAll: () => void;
  exportActive: () => void;
  /** File ▸ Export image or PDF… */
  /** Enter Quick Mask mode, or leave it with the mask as the selection. */
  toggleQuickMask: () => void;
  exportImage: () => void;
  /** Export the selected layer or group on its own, through the Export dialog. */
  quickExport: () => void;
  /** File ▸ Export animated GIF…: the Timeline panel's frames. */
  exportGif: () => void;
  /** File ▸ Save project…: everything open, as one project file. */
  saveProject: () => void;
  /** File ▸ Open project…: a project file in place of what is open. */
  openProject: () => void;
  /** File ▸ Autosave & recovery… */
  autosave: () => void;
  duplicateDesign: () => void;
  deleteDesign: () => void;
  print: () => void;
  /** File ▸ Print with annotations…: this one print carries the measurements, count markers and notes. */
  printAnnotated: () => void;
  /** View ▸ Annotations: show or hide the working overlay. */
  toggleAnnotations: () => void;
  /** View ▸ Slices: show the slices while other tools are in use. */
  toggleSlices: () => void;
  /** View ▸ Proof Colors: the canvas shows the design as it prints. */
  toggleProof: () => void;
  /** View ▸ Compare: the before/after view on or off. */
  toggleCompare: () => void;
  /** Flip between the whole label before and the whole label after. */
  flipCompare: () => void;
  /** Compare the label with and without the selected layers. */
  compareWithoutSelected: () => void;
  /** View ▸ Gamut Warning: what won't print is marked. */
  toggleGamutWarning: () => void;
  /** View ▸ Color Vision ▸ …: the canvas shows the design as this viewer sees it (normal vision turns it off). */
  colorVision: (vision: Vision) => void;
  /** View ▸ Color Vision ▸ Next: normal → protanopia → deuteranopia → tritanopia → normal. */
  nextColorVision: () => void;
  /** View ▸ Proof Setup…: the print condition, and the design's colours that won't print. */
  proofSetup: () => void;
  /** View ▸ Separations preview…: the label plate by plate, process and spot inks. */
  separationsPreview: () => void;
  /** File ▸ Export slices…: the Export dialog, on the slices. */
  exportSlices: () => void;
  clearSlices: () => void;
  removeSlice: (id: string) => void;
  /** Remove every measurement, count marker or note — or all three. */
  clearAnnotations: (kind: AnnotationKind | "all") => void;
  removeAnnotation: (ref: AnnotationRef) => void;
  /** File ▸ Batch process…: an action, a format, a size and a name for a folder of pictures. */
  batch: () => void;
  /** File ▸ Labels from CSV… */
  dataMerge: () => void;
  /** Image ▸ Artboards: a new one, a copy of the open one, its options, deleting it, or stepping to the next. */
  artboard: (action: "new" | "duplicate" | "options" | "delete" | "previous" | "next") => void;
  /** File ▸ Merge to Panorama… (and Edit ▸ Auto-Align Layers…, on the selected pictures). */
  panorama: () => void;
  /** File ▸ Focus Stack… (and Edit ▸ Auto-Blend Layers…, on the selected pictures). */
  focusStack: () => void;
  /** Edit ▸ Sky Replacement…, on the selected picture or pixel layer. */
  skyReplacement: () => void;

  undo: () => void;
  redo: () => void;
  duplicate: () => void;
  deleteSelection: () => void;
  selectAll: () => void;
  deselect: () => void;
  appearance: () => void;

  crop: () => void;
  clearCrop: () => void;
  /** Image ▸ Crop canvas: pick the Crop tool, on the canvas. */
  cropCanvas: () => void;
  /** Image ▸ Reveal all: grow the label to show what hangs over its edges. */
  revealAll: () => void;
  /** Image ▸ Image Size…: pixel dimensions, print size and resolution. */
  imageSize: () => void;
  /** Image Trace: the selected picture as vector shapes. */
  imageTrace: () => void;
  /** Image ▸ Canvas Size…: the working area, the artwork left at its size. */
  canvasSize: () => void;
  /** Open the Effects category for the selected layer. */
  effects: () => void;
  addEffect: (kind: (typeof EFFECT_DEFS)[number]["kind"]) => void;
  applyEffectPreset: (key: string) => void;
  clearEffects: () => void;
  flip: (axis: "x" | "y") => void;
  replaceImage: () => void;
  setFit: (fit: ImageFit) => void;

  addLayer: (type: "text" | "number" | "shape" | "barcode") => void;
  newPixelLayer: () => void;
  /** Add a fill or adjustment layer above the selection. */
  newAdjustmentLayer: (kind: AdjustmentKind) => void;
  /** Toggle "clip to layer below" on the selected adjustment layer. */
  toggleClip: () => void;
  group: () => void;
  ungroup: () => void;
  /** Turn the selection into an auto layout frame, or a frame back into a group. */
  addAutoLayout: () => void;
  removeAutoLayout: () => void;
  setShapeKind: (kind: ShapeKind) => void;
  arrange: (to: "front" | "back") => void;
  reorder: (direction: 1 | -1) => void;
  align: (alignment: Alignment) => void;
  alignToLabel: (alignment: Alignment) => void;
  distribute: (direction: Distribution) => void;
  toggleVisible: () => void;
  /** Colour-label the selected layers and groups in the Layers panel; null clears it. */
  setColorTag: (tag: LayerColorTag | null) => void;
  properties: (category?: CategoryId) => void;
  /** Open the Layer Style dialog on Blending Options. */
  blendingOptions: () => void;
  /** Layer ▸ Layer Style: copy the selected layer's style; paste the copied one onto every selected layer; clear theirs. */
  copyLayerStyle: () => void;
  pasteLayerStyle: () => void;
  clearLayerStyle: () => void;
  /** Edit ▸ Paste: a picture on the clipboard as a new layer. */
  pasteFromClipboard: () => void;

  zoomIn: () => void;
  zoomOut: () => void;
  fit: () => void;
  actualSize: () => void;
  /** Zoom to a percentage, about the middle of the view. */
  zoomTo: (percent: number) => void;
  toggleGrid: () => void;
  toggleSnap: () => void;

  // Rulers and guides (View menu).
  toggleRulers: () => void;
  toggleGuides: () => void;
  toggleLockGuides: () => void;
  toggleSnapGuides: () => void;
  toggleSmartGuides: () => void;
  /** New Guide… dialog. */
  newGuide: () => void;
  /** New Guide Layout… dialog. */
  newGuideLayout: () => void;
  /** Guides on the edges and centre of each selected layer. */
  guidesFromShape: () => void;
  /** Every guide. */
  clearGuides: () => void;
  /** Guides placed on the canvas: everything but the ones made from layers. */
  clearCanvasGuides: () => void;
  /** Guides made from the selected layers. */
  clearLayerGuides: () => void;
  guideOptions: () => void;
  editGuide: (id: string) => void;
  deleteGuide: (id: string) => void;
  setRulerUnit: (unit: Unit) => void;
  /** Distraction-free mode: everything but the canvas tucked away (F). */
  toggleFocus: () => void;
  togglePanel: (id: PanelId) => void;
  toggleBar: (key: BarKey) => void;
  /** Dock the tool strip on this edge of the window. */
  setToolbarSide: (side: DockSide) => void;
  /** When the tool options don't fit: wrap onto more rows, or scroll sideways. */
  setOptionsOverflow: (mode: OptionsBarOverflow) => void;
  /** Fold docks to icons while the window is too narrow for them. */
  toggleAutoCompact: () => void;
  resetWorkspace: () => void;
  /** Window ▸ Workspace: show a preset's or a saved workspace's arrangement. */
  switchWorkspace: (id: string) => void;
  /** Window ▸ Language: the editor's language, or "auto" for the browser's. */
  setLanguage: (choice: LocaleChoice) => void;
  /** Window ▸ Theme: switch to a built-in or saved theme. */
  switchTheme: (id: string) => void;
  /** Put the workspace in use back as it was saved. */
  resetLayout: () => void;
  /** Save the arrangement on screen over the saved workspace in use. */
  saveWorkspaceChanges: () => void;
  /** Ask for a name and save the arrangement on screen under it. */
  newWorkspace: () => void;
  /** Rename and delete saved workspaces. */
  manageWorkspaces: () => void;
  shortcuts: () => void;
  /** Help ▸ Help index…: search topics, tools, commands and keys. */
  helpIndex: () => void;
  /** Help ▸ Take the tour. */
  tour: () => void;
  /** Help ▸ Explain controls in tooltips: the learning aids on or off. */
  toggleLearningAids: () => void;
  /** Edit ▸ Preset library… */
  presetLibrary: () => void;
  /** Edit ▸ Find and replace… */
  findReplace: () => void;
  /** Edit ▸ Check spelling…: the Spelling panel, from the first word it doesn't know. */
  checkSpelling: () => void;
  /** Link the selected layers (or, with `all`, every layer) with the same layer on the other designs. */
  linkMatching: (all: boolean) => void;
  /** Take the selected layers out of their links. */
  unlinkLayers: () => void;
  /** Go to the same layer on the next (or previous) design. */
  stepLinked: (direction: 1 | -1) => void;
  /** Whether an edit to a linked layer reaches the others, and whether moves and resizes do. */
  setLinkSync: (patch: { sync?: boolean; geometry?: boolean }) => void;
  /** Memory & scratch disks, on one of its pages. */
  memory: (tab: MemoryTab) => void;
  /** Forget every undo/redo step, freeing the memory and scratch space they hold. */
  clearHistory: () => void;
  setTool: (tool: ToolId) => void;
  /** Arrange the editor for a mode (see lib/modes). */
  setMode: (mode: EditMode) => void;
  /** Motion mode's transport and clip commands. */
  motion: (command: MotionCommand) => void;

  // Pixel selection (Select menu).
  selectAllPixels: () => void;
  deselectPixels: () => void;
  reselect: () => void;
  inverse: () => void;
  selectSubject: () => void;
  selectBackground: () => void;
  selectSky: () => void;
  selectByDescription: () => void;
  selectAndMask: () => void;
  /** Select ▸ Color Range…: everything of the colours picked on the canvas. */
  colorRange: () => void;
  modifySelection: (kind: ModifyKind) => void;
  loadLayerPixels: () => void;
  loadLayerMask: () => void;
  /** Select ▸ Save Selection…: the selection as a named alpha channel (Channels panel). */
  saveSelection: () => void;
  /** Select ▸ Load Selection: an alpha channel as the selection. */
  loadChannel: (id: string) => void;
  layerViaCopy: () => void;

  // Layer masks.
  addMask: (kind: AddMaskKind) => void;
  toggleMask: () => void;
  invertMask: () => void;
  applyMask: () => void;
  deleteMask: () => void;
  editMask: () => void;

  // Free Transform.
  /** Start Free Transform on the selection, in a mode (or switch mode mid-transform). */
  transform: (mode: TransformMode) => void;
  /** Edit ▸ Content-Aware Scale: scale the one selected pixel layer, carving the background rather than stretching. */
  contentAwareScale: () => void;
  /** Rotate the selection (or the running transform) by 90/-90/180 degrees. */
  transformRotate: (deg: number) => void;
  transformFlip: (axis: "x" | "y") => void;
  applyTransform: () => void;
  cancelTransform: () => void;
  resetTransform: () => void;
  warpStyle: (style: WarpStyle) => void;

  // Fills (Edit ▸ Fill…, the quick-fill keys, Define Pattern).
  /** The Fill dialog, optionally starting on a kind of contents. */
  fill: (contents?: FillContents) => void;
  /** Fill the selection (or layer) with the foreground or background colour at once. */
  quickFill: (contents: "foreground" | "background") => void;
  /** Edit ▸ Define Pattern…: the selection's pixels as a pattern tile. */
  definePattern: () => void;
  /** Edit ▸ Pattern Maker…: a seamless repeating tile from the selection, a layer or the label, saved to the pattern library. */
  patternMaker: () => void;
  /** Edit ▸ Color Palette…: colours that go together, from one colour by a wheel rule ("harmony") or out of a picture ("image"), into the asset library. */
  colorPalette: (tab?: "harmony" | "image") => void;

  // Generative AI.
  generativeFill: () => void;
  generativeRemove: () => void;
  generativeExpand: () => void;
  removeBackground: () => void;
  generateSimilar: () => void;
  generateImage: () => void;
  /** Hardware-based model recommendations, downloads and setup. */
  aiModels: () => void;

  // Smart objects (Layer ▸ Smart Objects).
  convertToSmartObject: () => void;
  smartObjectViaCopy: () => void;
  editContents: () => void;
  replaceContents: () => void;
  exportContents: () => void;
  resetSmartTransform: () => void;
  convertToLayers: () => void;
  /** Layer ▸ Rasterize: the selected layer as a pixel layer. */
  rasterize: () => void;

  // Filters (Filter menu).
  /** Run a filter on the selected layer: a smart filter on a smart object, on the pixels otherwise. */
  filter: (kind: FilterKind) => void;
  /** Filter ▸ Extensions ▸ …: a filter an extension provides. */
  extensionFilter: (filter: OfferedFilter) => void;
  /** Edit ▸ Extensions…: add, switch on and off, remove. */
  extensions: () => void;
  /** File ▸ Scripts ▸ Script console… */
  scriptConsole: () => void;
  /** File ▸ Scripts ▸ a saved script: run it. */
  runSavedScript: (id: string) => void;
  /** File ▸ Scripts ▸ an extension's command: run it (after its options, if it has any). */
  extensionCommand: (command: OfferedCommand) => void;
  /** End the script that is running. */
  stopScript: () => void;
  /** File ▸ Shared projects…, Share…, Leave shared project, and the account. */
  collab: (action: "projects" | "share" | "leave" | "account") => void;
  /** Open the selected layer's filter graph (converting it to a smart object first, if it isn't one). */
  filterGraph: () => void;
  /** Filter ▸ Blur Gallery ▸ …: open the gallery with a pin of that blur. */
  blurGallery: (tool: BlurGalleryTool) => void;
  /** Filter ▸ Filter Gallery… — or, from Filter ▸ Artistic ▸ … and the like, the gallery open on that filter. */
  filterGallery: (filter?: GalleryFilterId) => void;
  /** Image ▸ Mode ▸ … */
  setColorMode: (mode: ColorMode) => void;
  /** Filter ▸ Last Filter: the last filter again, with the same settings. */
  lastFilter: () => void;
  /** Filter ▸ Convert for Smart Filters. */
  convertForSmartFilters: () => void;

  // Paths (Pen tools, Paths panel, vector masks).
  /** Make Selection… from the active path. */
  pathMakeSelection: () => void;
  /** Fill Path… / Stroke Path… on the active path. */
  pathFill: () => void;
  pathStroke: () => void;
  /** Make Work Path… from the pixel selection. */
  makeWorkPath: () => void;
  /** Layer ▸ Combine shapes: the selected shape layers as one outline. */
  combineShapes: (op: PathOp) => void;
  /** One shape layer's components, with their operations, merged into one outline. */
  mergeShapeComponents: () => void;
  /** The area the selected shape layers cover, as a selection. */
  selectionFromShapes: () => void;
  /** The selection traced as a new shape layer. */
  shapeFromSelection: () => void;
  /** Image ▸ Dieline: a cut line from the active path, the selected shapes, the pixel selection or the label's edge — or drawn with the pen. */
  dielineFromPath: () => void;
  dielineFromShapes: () => void;
  dielineFromSelection: () => void;
  dielineFromLabel: () => void;
  drawDieline: () => void;
  /** Its spot colour's name, line, overprint and bleed. */
  dielineOptions: () => void;
  /** Grow the label so the artwork can run past the cut by the bleed. */
  addBleedToCanvas: () => void;
  /** View ▸ Dielines: show or hide them on the canvas. */
  toggleDielines: () => void;
  newPath: () => void;
  /** Layer ▸ Vector Mask ▸ Reveal All / Hide All / Current Path. */
  vectorMask: (kind: "reveal" | "hide" | "path") => void;
  toggleVectorMask: () => void;
  deleteVectorMask: () => void;
  /** Bake the vector mask into the pixel mask. */
  rasterizeVectorMask: () => void;
}

export type MotionCommand = "toggle" | "start" | "end" | "back" | "forward" | "loop" | "trimIn" | "trimOut" | "export";

export interface MenuContext {
  /** Motion mode: whether the preview is playing, and whether it loops. */
  motion?: { playing: boolean; loop: boolean };
  /** The mode the editor is arranged for: the menus offer its entries (see lib/modes). Unset, all of them. */
  mode?: EditMode;
  /** Help ▸ Explain controls in tooltips is on. */
  learningAids?: boolean;
  /** The selected group, if the primary selection is a group. */
  groupSelected: boolean;
  /** The selected group is an auto layout frame. */
  frameSelected?: boolean;
  designs: LabelDesign[];
  activeDesign: LabelDesign;
  openIds: string[];
  presets: Preset[];
  selected: LabelElement | null;
  selectedCount: number;
  /** Every selected layer and group id. */
  selectedIds: string[];
  canUndo: boolean;
  canRedo: boolean;
  /** What Undo and Redo would undo and redo ("Brush Tool"), for the menu. */
  undoLabel?: string;
  redoLabel?: string;
  showGrid: boolean;
  /** The canvas zoom, as a whole percentage, and whether it is following Fit on screen. */
  zoomPercent: number;
  zoomIsFit: boolean;
  snap: boolean;
  workspace: WorkspacePrefs;
  /** The themes there are to switch to (built-in, then saved), which is in use, and whether the look has been changed since. */
  themes: { id: string; name: string; builtin?: boolean }[];
  activeTheme: string;
  themeModified: boolean;
  tool: ToolId;
  cmd: MenuCommands;
  /** A pixel selection exists. */
  hasPixelSelection: boolean;
  /** The design is in Quick Mask mode: the selection is being painted as a mask. */
  quickMask?: boolean;
  /** View ▸ Compare is on. */
  compareOn?: boolean;
  /** A batch (File ▸ Batch process…) is running in the background. */
  batchRunning?: boolean;
  /** The running Free Transform, if any. */
  transform: { mode: TransformMode; canWarp: boolean; warpStyle: WarpStyle | null; contentAware?: boolean } | null;
  canReselect: boolean;
  /** Whether the local AI server can do this right now. */
  aiCan: (capability: Capability) => boolean;
  /** The layer whose mask the brush is painting on. */
  maskTarget: string | null;
  /** The selected smart object's contents, if a smart object is selected. */
  smartSource?: SmartObjectSource | null;
  /** The last filter run, for Filter ▸ Last Filter. */
  lastFilter?: FilterKind | null;
  /** A path is active (shown in the Paths panel and on the canvas). */
  hasActivePath?: boolean;
  /**
   * Copy, Paste and Clear Layer Style (lib/styleClipboard.ts): whether the
   * one selected layer has a style to copy, whether any selected layer has
   * one to clear, and the layer the copied style came from (null with
   * nothing copied yet).
   */
  layerStyles?: { canCopy: boolean; canClear: boolean; copiedFrom: string | null };
  /** Shape layers in the selection: how many can be combined, whether the one selected has components to merge, and how many there are at all. */
  shapeOps?: { combinable: number; mergeable: boolean; shapes: number };
  /** The design's dielines: how many, and whether their bleed runs off the label. */
  dielines?: { count: number; bleedShort: boolean };
  /** The filters of the extensions that are running (see lib/extensions). */
  extensionFilters?: OfferedFilter[];
  /** The commands of the extensions that are running, and the user's saved scripts (see lib/scripting): File ▸ Scripts. */
  extensionCommands?: OfferedCommand[];
  scripts?: { id: string; name: string }[];
  /** What is running in the script sandbox right now, if anything. */
  scriptRunning?: string | null;
  /** Collaboration: whether someone is signed in, and whether a shared project is open. */
  collab?: { signedIn: boolean; live: boolean };
  /** How many artboards the document on screen has (0 for smart object contents, which have none). */
  artboards?: number;
  /** Picture and pixel layers in the selection: two or more can be merged into a panorama. */
  photoLayers?: number;
  /** Layers reach past the label's edges (a non-destructive crop, say): Image ▸ Reveal all has something to show. */
  hasHiddenContent?: boolean;
  /** The design's alpha channels (saved selections), for Select ▸ Load Selection. */
  alphaChannels?: { id: string; name: string }[];
  /** Linked layers: the syncing switches, and what the selection has to do with links. */
  link?: {
    sync: boolean;
    geometry: boolean;
    /** A selected layer is linked to a layer on another design. */
    selectedLinked: boolean;
    /** There is another design to link with. */
    otherDesigns: boolean;
  };
}

const sep: MenuEntry = { kind: "separator" };

/** View ▸ Guides: everything for making and clearing guides. */
export const guideItems = (ctx: MenuContext): MenuEntry[] => {
  const { cmd } = ctx;
  const guides = ctx.activeDesign.guides ?? [];
  const canvasGuides = guides.filter((g) => !g.layerId).length;
  const layerGuides = guides.filter((g) => g.layerId && ctx.selectedIds.includes(g.layerId)).length;
  return [
    { label: tr("menus.newGuide"), onSelect: cmd.newGuide },
    { label: tr("menus.newGuideLayout"), onSelect: cmd.newGuideLayout },
    {
      label: tr("menus.newGuidesFromShape"),
      onSelect: cmd.guidesFromShape,
      disabled: ctx.selectedCount === 0,
    },
    sep,
    { label: tr("menus.clearSelectedLayerGuides"), onSelect: cmd.clearLayerGuides, disabled: layerGuides === 0 },
    { label: tr("menus.clearCanvasGuides"), onSelect: cmd.clearCanvasGuides, disabled: canvasGuides === 0 },
    { label: tr("menus.clearGuides"), onSelect: cmd.clearGuides, disabled: guides.length === 0, danger: guides.length > 0 },
    sep,
    { label: tr("menus.guideOptions"), onSelect: cmd.guideOptions },
  ];
};

/** Clearing the working overlay: each kind, or everything. */
export const annotationItems = (ctx: MenuContext): MenuEntry[] => {
  const a = annotationsOf(ctx.activeDesign);
  const { cmd } = ctx;
  const total = a.measures.length + a.counts.length + a.notes.length;
  return [
    { label: tr("menus.clearMeasurements"), onSelect: () => cmd.clearAnnotations("measure"), disabled: a.measures.length === 0 },
    { label: tr("menus.clearCount"), onSelect: () => cmd.clearAnnotations("count"), disabled: a.counts.length === 0 },
    { label: tr("menus.clearNotes"), onSelect: () => cmd.clearAnnotations("note"), disabled: a.notes.length === 0 },
    { label: tr("menus.clearAllAnnotations"), onSelect: () => cmd.clearAnnotations("all"), disabled: total === 0, danger: total > 0 },
  ];
};

/** Right-click on a measurement, a count marker or a note. */
export const annotationMenuItems = (ctx: MenuContext, ref: AnnotationRef): MenuEntry[] => {
  const clear = annotationItems(ctx);
  return [
    { label: ref.kind === "count" ? tr("menus.removeMarker") : tr("menus.deleteWhat", { kind: ref.kind }), onSelect: () => ctx.cmd.removeAnnotation(ref), danger: true },
    sep,
    clear[ref.kind === "measure" ? 0 : ref.kind === "count" ? 1 : 2],
    clear[3],
    sep,
    { label: tr("menus.showAnnotations"), checked: ctx.workspace.annotations.show, onSelect: ctx.cmd.toggleAnnotations },
  ];
};

/** Right-click on a slice with the Slice tool. */
export const sliceMenuItems = (ctx: MenuContext, id: string): MenuEntry[] => [
  { label: tr("menus.deleteSlice"), shortcut: "Delete", onSelect: () => ctx.cmd.removeSlice(id), danger: true },
  { label: tr("menus.clearAllSlices"), onSelect: ctx.cmd.clearSlices },
  sep,
  { label: tr("menus.exportSlices"), onSelect: ctx.cmd.exportSlices },
  sep,
  { label: tr("menus.showSlices"), checked: ctx.workspace.slices.show, onSelect: ctx.cmd.toggleSlices },
];

/** Image ▸ Dieline: where the label is cut (see lib/dieline). */
const dielineItems = (ctx: MenuContext): MenuEntry[] => [
  { label: tr("menus.dielineFromSelectedShape"), onSelect: ctx.cmd.dielineFromShapes, disabled: !ctx.shapeOps?.shapes },
  { label: tr("menus.dielineFromSelection"), onSelect: ctx.cmd.dielineFromSelection, disabled: !ctx.hasPixelSelection },
  { label: tr("menus.dielineFromActivePath"), onSelect: ctx.cmd.dielineFromPath, disabled: !ctx.hasActivePath },
  { label: tr("menus.dielineFromLabelOutline"), onSelect: ctx.cmd.dielineFromLabel },
  { label: tr("menus.drawDielineWithThePen"), onSelect: ctx.cmd.drawDieline },
  sep,
  { label: tr("menus.dielineOptions"), onSelect: ctx.cmd.dielineOptions, disabled: !ctx.dielines?.count },
  { label: tr("menus.addBleedToCanvas"), onSelect: ctx.cmd.addBleedToCanvas, disabled: !ctx.dielines?.bleedShort },
  sep,
  { label: tr("menus.showDielines"), checked: ctx.workspace.dielines.show, onSelect: ctx.cmd.toggleDielines },
];

/** Show / lock / snap toggles for rulers and guides. */
export const guideToggleItems = (ctx: MenuContext): MenuEntry[] => {
  const g = ctx.workspace.guides;
  const { cmd } = ctx;
  return [
    { label: tr("common.rulers"), shortcut: sc("view.rulers"), checked: g.showRulers, onSelect: cmd.toggleRulers },
    { label: tr("common.guides"), shortcut: sc("view.guides"), checked: g.showGuides, onSelect: cmd.toggleGuides },
    { label: tr("common.lockGuides"), shortcut: sc("view.lockGuides"), checked: g.locked, onSelect: cmd.toggleLockGuides },
    { label: tr("common.snapToGuides"), shortcut: sc("view.snapGuides"), checked: g.snap, onSelect: cmd.toggleSnapGuides },
    { label: tr("common.smartGuides"), shortcut: sc("view.smartGuides"), checked: g.smart, onSelect: cmd.toggleSmartGuides },
  ];
};

/** Right-click on a ruler. */
export const rulerMenuItems = (ctx: MenuContext): MenuEntry[] => [
  { kind: "heading", label: tr("menus.rulerUnits") },
  { label: tr("common.millimetres"), checked: ctx.activeDesign.unit === "mm", onSelect: () => ctx.cmd.setRulerUnit("mm") },
  { label: tr("common.centimetres"), checked: ctx.activeDesign.unit === "cm", onSelect: () => ctx.cmd.setRulerUnit("cm") },
  sep,
  ...guideToggleItems(ctx),
  sep,
  ...guideItems(ctx),
];

/** Right-click on a guide. */
export const guideMenuItems = (ctx: MenuContext, id: string): MenuEntry[] => {
  const locked = ctx.workspace.guides.locked;
  return [
    { label: tr("menus.editGuide"), onSelect: () => ctx.cmd.editGuide(id), disabled: locked },
    { label: tr("menus.deleteGuide"), onSelect: () => ctx.cmd.deleteGuide(id), disabled: locked, danger: !locked },
    sep,
    { label: tr("common.lockGuides"), checked: locked, onSelect: ctx.cmd.toggleLockGuides },
    { label: tr("common.snapToGuides"), checked: ctx.workspace.guides.snap, onSelect: ctx.cmd.toggleSnapGuides },
    { label: tr("common.smartGuides"), checked: ctx.workspace.guides.smart, onSelect: ctx.cmd.toggleSmartGuides },
    sep,
    { label: tr("menus.clearGuides"), onSelect: ctx.cmd.clearGuides },
    { label: tr("menus.guideOptions"), onSelect: ctx.cmd.guideOptions },
  ];
};

/** Image ▸ Artboards: the canvases of this document. */
export const artboardItems = (ctx: MenuContext): MenuEntry[] => {
  const count = ctx.artboards ?? 0;
  return [
    { label: tr("menus.newArtboard"), onSelect: () => ctx.cmd.artboard("new"), disabled: count === 0 },
    { label: tr("menus.duplicateArtboard"), onSelect: () => ctx.cmd.artboard("duplicate"), disabled: count === 0 },
    { label: tr("menus.artboardOptions"), onSelect: () => ctx.cmd.artboard("options"), disabled: count === 0 },
    sep,
    { label: tr("menus.previousArtboard"), onSelect: () => ctx.cmd.artboard("previous"), disabled: count < 2 },
    { label: tr("menus.nextArtboard"), onSelect: () => ctx.cmd.artboard("next"), disabled: count < 2 },
    sep,
    { label: tr("menus.deleteArtboard"), onSelect: () => ctx.cmd.artboard("delete"), disabled: count < 2, danger: true },
  ];
};

export const newDesignItems = (ctx: MenuContext): MenuEntry[] => [
  { label: tr("menus.newProject"), onSelect: ctx.cmd.newProject },
  { label: tr("menus.newArtboard"), onSelect: () => ctx.cmd.artboard("new"), disabled: (ctx.artboards ?? 0) === 0 },
  sep,
  { kind: "heading", label: tr("menus.newDesign") },
  ...ctx.presets.map((preset) => ({ label: preset.label, onSelect: () => ctx.cmd.newDesign(preset) })),
  ...(ctx.designs.length > ctx.openIds.length
    ? [
        sep,
        { kind: "heading" as const, label: tr("menus.reopen") },
        ...ctx.designs
          .filter((d) => !ctx.openIds.includes(d.id))
          .map((d) => ({ label: d.name, onSelect: () => ctx.cmd.openDesign(d.id) })),
      ]
    : []),
];

const arrangeItems = (ctx: MenuContext, disabled: boolean): MenuEntry[] => [
  { label: tr("common.bringToFront"), shortcut: sc("layer.front"), onSelect: () => ctx.cmd.arrange("front"), disabled },
  {
    label: tr("common.bringForward"),
    shortcut: sc("layer.forward"),
    onSelect: () => ctx.cmd.reorder(1),
    disabled: disabled || ctx.selectedCount !== 1,
  },
  {
    label: tr("common.sendBackward"),
    shortcut: sc("layer.backward"),
    onSelect: () => ctx.cmd.reorder(-1),
    disabled: disabled || ctx.selectedCount !== 1,
  },
  { label: tr("common.sendToBack"), shortcut: sc("layer.back"), onSelect: () => ctx.cmd.arrange("back"), disabled },
];

const alignItems = (ctx: MenuContext, toLabel: boolean, disabled: boolean): MenuEntry[] => [
  ...ALIGNMENTS.map((a) => ({
    label: a.label,
    disabled,
    onSelect: () => (toLabel ? ctx.cmd.alignToLabel(a.key) : ctx.cmd.align(a.key)),
  })),
  ...(toLabel
    ? []
    : [
        sep,
        ...DISTRIBUTIONS.map((d) => ({
          label: d.label,
          disabled: ctx.selectedCount < 2,
          onSelect: () => ctx.cmd.distribute(d.key),
        })),
      ]),
];

/** Effects work on images and pixel layers. */
/** Photoshop's "New Fill Layer" entries. */
export const fillLayerItems = (cmd: MenuCommands): MenuEntry[] =>
  FILL_DEFS.map((d) => ({ label: `${d.label}…`, onSelect: () => cmd.newAdjustmentLayer(d.kind) }));

/** Photoshop's "New Adjustment Layer" entries, in its groups. */
export const adjustmentLayerItems = (cmd: MenuCommands): MenuEntry[] =>
  ADJUSTMENT_GROUPS.flatMap((group, i) => [
    ...(i > 0 ? [sep] : []),
    ...group.map((d) => ({ label: `${d.label}…`, onSelect: () => cmd.newAdjustmentLayer(d.kind) })),
  ]);

/** Both, as the Layers panel's half-circle button shows them. */
export const fillOrAdjustmentItems = (cmd: MenuCommands): MenuEntry[] => [
  ...fillLayerItems(cmd),
  sep,
  ...adjustmentLayerItems(cmd),
];

const effectItems = (ctx: MenuContext): MenuEntry[] => {
  const layer = ctx.selected && supportsEffects(ctx.selected) && ctx.selectedCount === 1 ? ctx.selected : null;
  const none = !layer;
  return [
    {
      kind: "submenu",
      label: tr("menus.addEffect"),
      disabled: none,
      items: EFFECT_DEFS.map((d) => ({ label: d.label, onSelect: () => ctx.cmd.addEffect(d.kind) })),
    },
    {
      kind: "submenu",
      label: tr("menus.quickLooks"),
      disabled: none,
      items: EFFECT_PRESETS.map((p) => ({ label: p.label, onSelect: () => ctx.cmd.applyEffectPreset(p.key) })),
    },
    { label: tr("menus.effects"), onSelect: ctx.cmd.effects, disabled: none },
    { label: tr("menus.removeAllEffects"), onSelect: ctx.cmd.clearEffects, disabled: none || !layer?.effects?.length },
  ];
};

/** The Shape tool's shapes; right-click on the tool, or Shift+U to cycle. */
export const shapeItems = (ctx: MenuContext, current: ShapeKind): MenuEntry[] => [
  { kind: "heading", label: tr("menus.shapesShiftUCycles") },
  ...SHAPES.filter((s) => s.group === "basic").map((s) => ({
    label: s.label,
    checked: current === s.kind,
    onSelect: () => ctx.cmd.setShapeKind(s.kind),
  })),
  { kind: "separator" },
  { kind: "heading", label: tr("menus.customShapes") },
  ...SHAPES.filter((s) => s.group === "custom").map((s) => ({
    label: s.label,
    checked: current === s.kind,
    onSelect: () => ctx.cmd.setShapeKind(s.kind),
  })),
];

/** Layer ▸ Layer Mask. */
const maskItems = (ctx: MenuContext): MenuEntry[] => {
  const { cmd, selected, selectedCount, hasPixelSelection } = ctx;
  const layer = selectedCount === 1 ? selected : null;
  const mask = layer?.mask;
  return [
    { label: tr("menus.revealAll"), onSelect: () => cmd.addMask("reveal-all"), disabled: !layer },
    { label: tr("menus.hideAll"), onSelect: () => cmd.addMask("hide-all"), disabled: !layer },
    { label: tr("menus.revealSelection"), onSelect: () => cmd.addMask("reveal-selection"), disabled: !layer || !hasPixelSelection },
    { label: tr("menus.hideSelection"), onSelect: () => cmd.addMask("hide-selection"), disabled: !layer || !hasPixelSelection },
    sep,
    {
      label: tr("menus.paintOnMask"),
      checked: !!layer && ctx.maskTarget === layer.id,
      onSelect: cmd.editMask,
      disabled: !mask,
    },
    { label: mask?.enabled === false ? tr("menus.enable") : tr("menus.disable"), onSelect: cmd.toggleMask, disabled: !mask },
    { label: tr("menus.invertMask"), onSelect: cmd.invertMask, disabled: !mask },
    { label: tr("menus.loadAsSelection"), onSelect: cmd.loadLayerMask, disabled: !mask },
    { label: tr("common.apply"), onSelect: cmd.applyMask, disabled: !mask || layer?.type !== "raster" },
    { label: tr("common.delete"), onSelect: cmd.deleteMask, disabled: !mask, danger: true },
  ];
};

/** Layer ▸ Combine shapes: two or more shape layers into one outline that stays editable. */
export const combineShapeItems = (ctx: MenuContext): MenuEntry[] => {
  const few = (ctx.shapeOps?.combinable ?? 0) < 2;
  return [
    ...COMBINE_OPS.map((o) => ({ label: o.label, onSelect: () => ctx.cmd.combineShapes(o.op), disabled: few })),
    sep,
    { label: tr("menus.mergeShapeComponents"), onSelect: ctx.cmd.mergeShapeComponents, disabled: !ctx.shapeOps?.mergeable },
  ];
};

/** Layer ▸ Vector mask. */
export const vectorMaskItems = (ctx: MenuContext): MenuEntry[] => {
  const { cmd } = ctx;
  const layer = ctx.selectedCount === 1 ? ctx.selected : null;
  const vm = layer?.vectorMask;
  return [
    { label: tr("menus.revealAll"), onSelect: () => cmd.vectorMask("reveal"), disabled: !layer },
    { label: tr("menus.hideAll"), onSelect: () => cmd.vectorMask("hide"), disabled: !layer },
    { label: tr("menus.currentPath"), onSelect: () => cmd.vectorMask("path"), disabled: !layer || !ctx.hasActivePath },
    sep,
    { label: vm?.enabled === false ? tr("menus.enable") : tr("menus.disable"), onSelect: cmd.toggleVectorMask, disabled: !vm },
    { label: tr("menus.rasterizeIntoTheLayerMask"), onSelect: cmd.rasterizeVectorMask, disabled: !vm },
    { label: tr("common.delete"), onSelect: cmd.deleteVectorMask, disabled: !vm, danger: true },
  ];
};

/** AI actions on the selected layer's pixels. */
const generativeLayerItems = (ctx: MenuContext): MenuEntry[] => {
  const layer = ctx.selectedCount === 1 && ctx.selected && (ctx.selected.type === "image" || ctx.selected.type === "raster") ? ctx.selected : null;
  return [
    { label: tr("common.removeBackground"), onSelect: ctx.cmd.removeBackground, disabled: !layer },
    { label: tr("common.generateSimilar"), onSelect: ctx.cmd.generateSimilar, disabled: !layer || !ctx.aiCan("variations") },
    {
      label: tr("menus.generativeExpand"),
      onSelect: ctx.cmd.generativeExpand,
      disabled: layer?.type !== "image" || (!ctx.aiCan("inpaint") && !ctx.aiCan("remove")),
    },
  ];
};

const imageItems = (ctx: MenuContext): MenuEntry[] => {
  const image = ctx.selected?.type === "image" ? ctx.selected : null;
  const none = !image || ctx.selectedCount !== 1;
  const noSrc = none || !image?.src;
  return [
    { label: tr("menus.cropImageLayer"), onSelect: ctx.cmd.crop, disabled: noSrc },
    { label: tr("common.clearCrop"), onSelect: ctx.cmd.clearCrop, disabled: none || !isCropped(image?.crop) },
    sep,
    ...effectItems(ctx),
    sep,
    { label: tr("common.flipHorizontal"), onSelect: () => ctx.cmd.flip("x"), disabled: none, checked: !!image?.flipX },
    { label: tr("common.flipVertical"), onSelect: () => ctx.cmd.flip("y"), disabled: none, checked: !!image?.flipY },
    {
      kind: "submenu",
      label: tr("menus.fitInBox"),
      disabled: none,
      items: (
        [
          ["contain", tr("menus.containShowItAll")],
          ["cover", tr("menus.coverFillAndTrim")],
          ["fill", tr("menus.stretch")],
        ] as [ImageFit, string][]
      ).map(([fit, label]) => ({ label, checked: image?.fit === fit, onSelect: () => ctx.cmd.setFit(fit) })),
    },
    sep,
    { label: image?.src ? tr("menus.replaceImage") : tr("menus.chooseImage"), onSelect: ctx.cmd.replaceImage, disabled: none },
    sep,
    ...generativeLayerItems(ctx),
  ];
};

/**
 * Transform commands, as in Photoshop's Edit ▸ Transform: the modes start
 * Free Transform (or switch it), rotations and flips apply straight away.
 */
export const transformItems = (ctx: MenuContext): MenuEntry[] => {
  const { cmd } = ctx;
  // Content-Aware Scale only scales: nothing else joins it.
  const none = (ctx.selectedCount === 0 && !ctx.transform) || !!ctx.transform?.contentAware;
  const multi = ctx.selectedCount > 1 || ctx.groupSelected;
  return [
    ...TRANSFORM_MODES.filter((m) => m.value !== "free").map((m) => ({
      label: m.label,
      onSelect: () => cmd.transform(m.value),
      checked: ctx.transform ? ctx.transform.mode === m.value : undefined,
      disabled: none || (m.value === "warp" && (ctx.transform ? !ctx.transform.canWarp : multi)),
    })),
    sep,
    { label: tr("menus.rotate180"), onSelect: () => cmd.transformRotate(180), disabled: none },
    { label: tr("menus.rotate90Clockwise"), onSelect: () => cmd.transformRotate(90), disabled: none },
    { label: tr("menus.rotate90CounterClockwise"), onSelect: () => cmd.transformRotate(-90), disabled: none },
    sep,
    { label: tr("common.flipHorizontal"), onSelect: () => cmd.transformFlip("x"), disabled: none },
    { label: tr("common.flipVertical"), onSelect: () => cmd.transformFlip("y"), disabled: none },
  ];
};

/** Right-click while Free Transform is running. */
export const buildTransformMenu = (ctx: MenuContext): MenuEntry[] => {
  const { cmd } = ctx;
  const t = ctx.transform;
  if (!t) return [];
  if (t.contentAware) {
    return [
      { kind: "heading", label: tr("contentAwareScale.title") },
      { label: tr("common.reset"), onSelect: cmd.resetTransform },
      { label: tr("common.apply"), shortcut: "Enter", onSelect: cmd.applyTransform },
      { label: tr("common.cancel"), shortcut: "Esc", onSelect: cmd.cancelTransform },
    ];
  }
  return [
    { kind: "heading", label: tr("common.transform") },
    ...TRANSFORM_MODES.map((m) => ({
      label: m.label,
      onSelect: () => cmd.transform(m.value),
      checked: t.mode === m.value,
      disabled: m.value === "warp" && !t.canWarp,
    })),
    ...(t.mode === "warp"
      ? [
          {
            kind: "submenu" as const,
            label: tr("menus.warpStyle"),
            items: WARP_STYLES.map((w) => ({
              label: w.label,
              checked: (t.warpStyle ?? "custom") === w.value,
              onSelect: () => cmd.warpStyle(w.value),
            })),
          },
        ]
      : []),
    sep,
    { label: tr("menus.rotate180"), onSelect: () => cmd.transformRotate(180) },
    { label: tr("menus.rotate90Clockwise"), onSelect: () => cmd.transformRotate(90) },
    { label: tr("menus.rotate90CounterClockwise"), onSelect: () => cmd.transformRotate(-90) },
    sep,
    { label: tr("common.flipHorizontal"), onSelect: () => cmd.transformFlip("x") },
    { label: tr("common.flipVertical"), onSelect: () => cmd.transformFlip("y") },
    sep,
    { label: tr("common.reset"), onSelect: cmd.resetTransform },
    { label: tr("common.apply"), shortcut: "Enter", onSelect: cmd.applyTransform },
    { label: tr("common.cancel"), shortcut: "Esc", onSelect: cmd.cancelTransform },
  ];
};

/** The Move tool's layer picker: every layer under the pointer, topmost first. */
export const layerPickerItems = (
  layers: { id: string; name: string }[],
  selectedIds: string[],
  onPick: (id: string) => void
): MenuEntry[] =>
  layers.length === 0
    ? []
    : [
        { kind: "heading", label: tr("menus.selectLayer") },
        ...layers.map((l) => ({
          label: l.name || tr("menus.untitledLayer"),
          checked: selectedIds.includes(l.id),
          onSelect: () => onPick(l.id),
        })),
      ];


/** Layer ▸ Smart Objects. */
export const smartObjectItems = (ctx: MenuContext): MenuEntry[] => {
  const { cmd, selected, selectedCount, groupSelected } = ctx;
  const smart = selectedCount === 1 && selected?.type === "smart" ? selected : null;
  const canConvert = selectedCount > 0 || groupSelected;
  return [
    { label: tr("common.convertToSmartObject"), onSelect: cmd.convertToSmartObject, disabled: !canConvert },
    { label: tr("menus.newSmartObjectViaCopy"), onSelect: cmd.smartObjectViaCopy, disabled: !smart },
    sep,
    { label: tr("menus.editContents"), onSelect: cmd.editContents, disabled: !smart },
    { label: tr("menus.replaceContents"), onSelect: cmd.replaceContents, disabled: !smart },
    { label: tr("menus.exportContents"), onSelect: cmd.exportContents, disabled: !smart },
    sep,
    {
      label: tr("common.resetTransform"),
      onSelect: cmd.resetSmartTransform,
      disabled: !smart || !isSmartTransformed(smart, ctx.smartSource ?? null),
    },
    { label: tr("common.convertToLayers"), onSelect: cmd.convertToLayers, disabled: !smart },
    { label: tr("common.rasterize"), onSelect: cmd.rasterize, disabled: !smart },
  ];
};

/** Layer ▸ Rasterize: each kind of layer that has no pixels of its own. */
export const rasterizeItems = (ctx: MenuContext): MenuEntry[] => {
  const el = ctx.selectedCount === 1 ? ctx.selected : null;
  const t = el?.type;
  const fill = el?.type === "adjustment" && !isAdjustmentLayer(el);
  return [
    { label: tr("common.type"), onSelect: ctx.cmd.rasterize, disabled: t !== "text" && t !== "number" },
    { label: tr("common.shape"), onSelect: ctx.cmd.rasterize, disabled: t !== "shape" },
    { label: tr("menus.fillContent"), onSelect: ctx.cmd.rasterize, disabled: !fill },
    { label: tr("common.smartObject"), onSelect: ctx.cmd.rasterize, disabled: t !== "smart" },
    sep,
    {
      label: tr("common.layer"),
      onSelect: ctx.cmd.rasterize,
      disabled: !el || !(t === "text" || t === "number" || t === "shape" || t === "smart" || fill),
    },
  ];
};

/** The Filter menu. */
export const filterItems = (ctx: MenuContext): MenuEntry[] => {
  const { cmd } = ctx;
  const el = ctx.selectedCount === 1 ? ctx.selected : null;
  const target = filterTarget(el);
  const none = target === "none";
  const galleryOk = galleryAllowed(colorModeOf(ctx.activeDesign));
  return [
    {
      label: ctx.lastFilter ? tr("menus.lastFilterLastfilter", { lastFilter: filterLabel(ctx.lastFilter) }) : tr("menus.lastFilter"),
      shortcut: sc("filter.last"),
      onSelect: cmd.lastFilter,
      disabled: !ctx.lastFilter || none,
    },
    sep,
    {
      label: tr("menus.convertForSmartFilters"),
      onSelect: cmd.convertForSmartFilters,
      disabled: !el || target === "smart" || none,
    },
    { label: tr("menus.filterGraph"), onSelect: cmd.filterGraph, disabled: !el || none },
    sep,
    {
      label: tr("menus.cameraRawFilter"),
      shortcut: sc("filter.cameraRaw"),
      onSelect: () => cmd.filter("cameraRaw"),
      disabled: none,
    },
    sep,
    {
      label: galleryOk ? tr("menus.filterGallery") : tr("menus.filterGalleryNeedsRgb8"),
      onSelect: () => cmd.filterGallery(),
      disabled: none,
    },
    {
      label: tr("common.liquify"),
      shortcut: sc("filter.liquify"),
      onSelect: () => cmd.filter("liquify"),
      disabled: none,
    },
    {
      label: tr("common.vanishingPoint"),
      shortcut: sc("filter.vanishingPoint"),
      onSelect: () => cmd.filter("vanishingPoint"),
      disabled: none,
    },
    {
      label: tr("menus.styleTransfer"),
      onSelect: () => cmd.filter("styleTransfer"),
      disabled: none,
    },
    sep,
    // Photoshop's folders in its order: the Filter Gallery's six among Blur and Noise, and Other last.
    // Distort is one folder: its own nine filters, then the Filter Gallery's.
    ...[...FILTER_GROUPS.filter((g) => g.group !== "distort").map((g) => ({ ...g, gallery: false })), ...GALLERY_CATEGORIES.map((c) => ({ group: c.category, label: c.label, gallery: true }))]
      .sort((a, b) => Number(a.group === "other") - Number(b.group === "other") || a.label.localeCompare(b.label))
      .flatMap(({ group, label, gallery }): MenuEntry[] =>
        gallery
          ? [
              {
                kind: "submenu",
                label,
                disabled: none,
                items: [
                  ...(group === "distort"
                    ? [
                        ...FILTER_DEFS.filter((d) => d.group === "distort").map((d) => ({
                          label: d.hasDialog ? `${d.label}…` : d.label,
                          onSelect: () => cmd.filter(d.kind),
                        })),
                        sep,
                      ]
                    : []),
                  ...GALLERY_FILTERS.filter((f) => f.category === group).map((f) => ({
                    label: tr("menus.labelLabelNeedsRgb8", { label: f.label, galleryOk }),
                    onSelect: () => cmd.filterGallery(f.id),
                  })),
                ],
              },
            ]
          : [
              {
                kind: "submenu",
                label,
                disabled: none,
                items: FILTER_DEFS.filter((d) => d.group === group).map((d) => ({
                  label: d.hasDialog ? `${d.label}…` : d.label,
                  onSelect: () => cmd.filter(d.kind),
                })),
              },
              // Filter ▸ Blur Gallery: the on-canvas blurs, each opening the gallery workspace with a pin of its own.
              ...(group === "blur"
                ? [
                    {
                      kind: "submenu" as const,
                      label: tr("common.blurGallery"),
                      disabled: none,
                      items: BLUR_GALLERY_TOOLS.map((t) => ({ label: `${t.label}…`, onSelect: () => cmd.blurGallery(t.tool) })),
                    },
                  ]
                : []),
            ]
      ),
    sep,
    { kind: "submenu", label: tr("menus.extensions"), items: extensionFilterItems(ctx, none) },
  ];
};

/** The most saved scripts File ▸ Scripts lists: the rest are in the console. */
const MENU_SCRIPTS = 20;

/** File ▸ Scripts: the console, the saved scripts to run again, and what extensions add through the same API. */
const scriptItems = (ctx: MenuContext): MenuEntry[] => {
  const scripts = ctx.scripts ?? [];
  const commands = ctx.extensionCommands ?? [];
  const busy = !!ctx.scriptRunning;
  const names = [...new Set(commands.map((c) => c.extensionName))];
  return [
    { label: tr("menus.scriptConsole"), shortcut: sc("file.scripts"), onSelect: ctx.cmd.scriptConsole },
    ...(busy ? [{ label: tr("menus.stopName", { name: ctx.scriptRunning ?? "" }), onSelect: ctx.cmd.stopScript, danger: true }] : []),
    ...(scripts.length ? [{ kind: "separator" as const }, { kind: "heading" as const, label: tr("menus.savedScripts") }] : []),
    ...scripts.slice(0, MENU_SCRIPTS).map((s) => ({ label: s.name, onSelect: () => ctx.cmd.runSavedScript(s.id), disabled: busy })),
    ...(scripts.length > MENU_SCRIPTS ? [{ label: tr("menus.moreInTheConsole", { count: scripts.length - MENU_SCRIPTS }), onSelect: ctx.cmd.scriptConsole }] : []),
    ...names.flatMap((name): MenuEntry[] => [
      { kind: "separator" },
      { kind: "heading", label: name },
      ...commands.filter((c) => c.extensionName === name).map((c) => ({ label: hasOptions(c) ? `${c.name}…` : c.name, onSelect: () => ctx.cmd.extensionCommand(c), disabled: busy })),
    ]),
  ];
};

/** Filter ▸ Extensions: every filter the running extensions provide, under its extension's name — and the way to manage them. */
const extensionFilterItems = (ctx: MenuContext, noLayer: boolean): MenuEntry[] => {
  const filters = ctx.extensionFilters ?? [];
  const names = [...new Set(filters.map((f) => f.extensionName))];
  return [
    ...(filters.length === 0 ? [{ label: tr("menus.noExtensionFilters"), onSelect: () => undefined, disabled: true }] : []),
    ...names.flatMap((name): MenuEntry[] => [
      { kind: "heading", label: name },
      ...filters
        .filter((f) => f.extensionName === name)
        .map((f) => ({ label: hasOptions(f) ? `${f.name}…` : f.name, onSelect: () => ctx.cmd.extensionFilter(f), disabled: noLayer })),
    ]),
    sep,
    { label: tr("menus.manageExtensions"), onSelect: ctx.cmd.extensions },
  ];
};

/** Image ▸ Mode: the design's colour model and bit depth. */
export const modeItems = (ctx: MenuContext): MenuEntry[] => {
  const mode = colorModeOf(ctx.activeDesign);
  return [
    // Duotone asks for its inks first (and again, to change them, when the design is one already).
    ...COLOR_MODELS.map((m) => ({ label: m.model === "duotone" ? `${m.label}…` : m.label, checked: mode.model === m.model, onSelect: () => ctx.cmd.setColorMode({ ...mode, model: m.model }) })),
    sep,
    ...BIT_DEPTHS.map((b) => ({ label: b.label, checked: mode.depth === b.depth, onSelect: () => ctx.cmd.setColorMode({ ...mode, depth: b.depth }) })),
  ];
};

/** Right-click on a smart filter row (or, with no filter, on the "Smart Filters" row). */
export const buildSmartFilterMenu = (
  actions: {
    blending?: () => void;
    edit?: () => void;
    toggle?: () => void;
    remove?: () => void;
    toggleAll: () => void;
    toggleMask: () => void;
    addMask: () => void;
    deleteMask: () => void;
    invertMask: () => void;
    clear: () => void;
    /** Open the layer's filter graph. */
    graph?: () => void;
  },
  state: { enabled?: boolean; allEnabled: boolean; hasMask: boolean; maskEnabled: boolean }
): MenuEntry[] => [
  ...(actions.graph ? [{ label: tr("menus.filterGraph"), onSelect: actions.graph }, sep] : []),
  ...(actions.edit
    ? [
        { label: tr("menus.editSmartFilterBlendingOptions"), onSelect: actions.blending ?? (() => {}) },
        { label: tr("menus.editSmartFilter"), onSelect: actions.edit },
        { label: state.enabled ? tr("menus.disableSmartFilter") : tr("menus.enableSmartFilter"), onSelect: actions.toggle ?? (() => {}) },
        { label: tr("menus.deleteSmartFilter"), onSelect: actions.remove ?? (() => {}), danger: true },
        sep,
      ]
    : [{ label: state.allEnabled ? tr("menus.disableSmartFilters") : tr("menus.enableSmartFilters"), onSelect: actions.toggleAll }, sep]),
  ...(state.hasMask
    ? [
        { label: state.maskEnabled ? tr("menus.disableFilterMask") : tr("menus.enableFilterMask"), onSelect: actions.toggleMask },
        { label: tr("menus.invertFilterMask"), onSelect: actions.invertMask },
        { label: tr("menus.deleteFilterMask"), onSelect: actions.deleteMask },
      ]
    : [{ label: tr("menus.addFilterMaskFromTheSelection"), onSelect: actions.addMask }]),
  sep,
  { label: tr("menus.clearSmartFilters"), onSelect: actions.clear, danger: true },
];

/** The Select menu. */
const selectItems = (ctx: MenuContext): MenuEntry[] => {
  const { cmd, hasPixelSelection } = ctx;
  const layer = ctx.selectedCount === 1 ? ctx.selected : null;
  return [
    { label: tr("common.all"), shortcut: sc("select.all"), onSelect: cmd.selectAllPixels },
    { label: tr("common.deselect"), shortcut: sc("select.deselect"), onSelect: cmd.deselectPixels, disabled: !hasPixelSelection },
    { label: tr("common.reselect"), shortcut: sc("select.reselect"), onSelect: cmd.reselect, disabled: !ctx.canReselect },
    { label: tr("menus.inverse"), shortcut: sc("select.inverse"), onSelect: cmd.inverse },
    sep,
    { label: tr("menus.colorRange"), shortcut: sc("select.colorRange"), onSelect: cmd.colorRange },
    sep,
    { kind: "heading", label: "AI" },
    // These two fall back to the built-in subject finder when the AI server is not running.
    { label: tr("menus.subject"), onSelect: cmd.selectSubject },
    { label: tr("common.background"), onSelect: cmd.selectBackground },
    { label: tr("menus.sky"), onSelect: cmd.selectSky, disabled: !ctx.aiCan("segment_text") },
    { label: tr("menus.objectsByDescription"), onSelect: cmd.selectByDescription, disabled: !ctx.aiCan("segment_text") },
    sep,
    { label: tr("common.selectAndMask"), shortcut: sc("select.refine"), onSelect: cmd.selectAndMask, disabled: !hasPixelSelection },
    { label: tr("menus.editInQuickMaskMode"), shortcut: sc("select.quickMask"), checked: !!ctx.quickMask, onSelect: cmd.toggleQuickMask },
    {
      kind: "submenu",
      label: tr("menus.modify"),
      disabled: !hasPixelSelection,
      items: [
        { label: tr("menus.border"), onSelect: () => cmd.modifySelection("border") },
        { label: tr("menus.smooth"), onSelect: () => cmd.modifySelection("smooth") },
        { label: tr("menus.expand"), onSelect: () => cmd.modifySelection("expand") },
        { label: tr("menus.contract"), onSelect: () => cmd.modifySelection("contract") },
        { label: tr("menus.feather"), shortcut: sc("select.feather"), onSelect: () => cmd.modifySelection("feather") },
      ],
    },
    sep,
    { label: tr("menus.saveSelection"), onSelect: cmd.saveSelection, disabled: !hasPixelSelection },
    {
      kind: "submenu",
      label: tr("common.loadSelection"),
      disabled: !ctx.alphaChannels?.length,
      items: (ctx.alphaChannels ?? []).map((c) => ({ label: c.name, onSelect: () => cmd.loadChannel(c.id) })),
    },
    { label: tr("menus.loadFromLayerPixels"), onSelect: cmd.loadLayerPixels, disabled: !layer },
    { label: tr("menus.loadFromLayerMask"), onSelect: cmd.loadLayerMask, disabled: !layer?.mask },
    { label: tr("menus.loadFromPath"), shortcut: sc("select.fromPath"), onSelect: cmd.pathMakeSelection, disabled: !ctx.hasActivePath },
    { label: tr("menus.loadFromShapeLayers"), onSelect: cmd.selectionFromShapes, disabled: !ctx.shapeOps?.shapes },
    { label: tr("menus.makeWorkPathFromSelection"), onSelect: cmd.makeWorkPath, disabled: !hasPixelSelection },
    { label: tr("menus.makeShapeLayerFromSelection"), onSelect: cmd.shapeFromSelection, disabled: !hasPixelSelection },
    sep,
    { kind: "heading", label: tr("common.tools") },
    ...TOOL_FAMILIES.filter((f) => ["marquee", "lasso", "select"].includes(f.id)).flatMap((f) => f.tools).map((id) => {
      const t = TOOLS.find((x) => x.id === id);
      return { label: t?.label ?? id, shortcut: toolShortcut(id), checked: ctx.tool === id, onSelect: () => cmd.setTool(id) };
    }),
  ];
};

/**
 * Window ▸ Workspace, and the menu bar's workspace switcher: the presets and
 * the saved workspaces to switch between, and what can be done with the one in use.
 */
export const workspaceItems = (ctx: Pick<MenuContext, "workspace" | "cmd">): MenuEntry[] => {
  const ws = ctx.workspace;
  const list = allWorkspaces(ws);
  const active = list.find((w) => w.id === ws.activeWorkspace) ?? list[0];
  const saved = list.filter((w) => !w.preset);
  const changed = workspaceModified(ws);
  return [
    ...list
      .filter((w) => w.preset)
      .map((w) => ({ label: w.name, checked: w.id === active.id, onSelect: () => ctx.cmd.switchWorkspace(w.id) })),
    ...(saved.length ? [sep, ...saved.map((w) => ({ label: w.name, checked: w.id === active.id, onSelect: () => ctx.cmd.switchWorkspace(w.id) }))] : []),
    sep,
    { label: tr("menus.resetName", { name: active.name }), disabled: !changed, onSelect: ctx.cmd.resetLayout },
    ...(active.preset ? [] : [{ label: tr("menus.saveChangesToName", { name: active.name }), disabled: !changed, onSelect: ctx.cmd.saveWorkspaceChanges }]),
    { label: tr("menus.newWorkspace"), onSelect: ctx.cmd.newWorkspace },
    { label: tr("menus.manageWorkspaces"), disabled: !saved.length, onSelect: ctx.cmd.manageWorkspaces },
  ];
};

/** Window ▸ Theme: the built-in and saved themes, and the way into the settings. */
export const themeItems = (ctx: Pick<MenuContext, "themes" | "activeTheme" | "themeModified" | "cmd">): MenuEntry[] => {
  const item = (t: MenuContext["themes"][number]): MenuEntry => ({
    label: t.id === ctx.activeTheme && ctx.themeModified ? tr("menus.nameChanged", { name: t.name }) : t.name,
    checked: t.id === ctx.activeTheme,
    onSelect: () => ctx.cmd.switchTheme(t.id),
  });
  const saved = ctx.themes.filter((t) => !t.builtin);
  return [
    ...ctx.themes.filter((t) => t.builtin).map(item),
    ...(saved.length ? [sep, ...saved.map(item)] : []),
    sep,
    { label: tr("menus.customise"), onSelect: ctx.cmd.appearance },
  ];
};

/** Which edge the tool strip docks on (Window ▸ Layout ▸ Tools, and right-click on the strip). */
export const toolbarSideItems = (ctx: MenuContext): MenuEntry[] =>
  (["left", "right"] as const).map((side) => ({
    label: tr("menus.dockOnTheSide", { side }),
    checked: ctx.workspace.toolbarSide === side,
    onSelect: () => ctx.cmd.setToolbarSide(side),
  }));

/** Wrap or scroll the options bar (Window ▸ Layout, and right-click on the bar). */
export const optionsOverflowItems = (ctx: MenuContext): MenuEntry[] => [
  { label: tr("menus.wrapOntoMoreRows"), checked: ctx.workspace.optionsBarOverflow === "wrap", onSelect: () => ctx.cmd.setOptionsOverflow("wrap") },
  { label: tr("menus.scrollSideways"), checked: ctx.workspace.optionsBarOverflow === "scroll", onSelect: () => ctx.cmd.setOptionsOverflow("scroll") },
];

/** Right-click on the tool strip's background. */
export const toolbarStripMenu = (ctx: MenuContext): MenuEntry[] => [
  ...toolbarSideItems(ctx),
  sep,
  { label: tr("menus.hideTools"), onSelect: () => ctx.cmd.toggleBar("showToolbar") },
  { label: tr("menus.distractionFreeMode"), shortcut: sc("view.focus"), onSelect: ctx.cmd.toggleFocus },
];

/** Right-click on the options bar's background. */
export const optionsBarMenu = (ctx: MenuContext): MenuEntry[] => [
  { kind: "heading", label: tr("menus.whenTheOptionsDontFit") },
  ...optionsOverflowItems(ctx),
  sep,
  { label: tr("menus.hideToolOptionsBar"), onSelect: () => ctx.cmd.toggleBar("showOptionsBar") },
];

export const buildMenuBar = (ctx: MenuContext): MenuDef[] => {
  const mode = ctx.mode ?? "all";
  // Each menu as the mode offers it: other modes' entries out, and menus left with nothing out altogether.
  return allMenus(ctx)
    .filter((m) => inMode(m.modes, mode))
    .map((m) => ({ ...m, items: forMode(m.items, mode) }))
    .filter((m) => m.items.length > 0);
};

/** Every menu with every entry, each tagged with the modes that offer it. */
const allMenus = (ctx: MenuContext): MenuDef[] => {
  const { cmd, selected, selectedCount, workspace: ws } = ctx;
  const nothing = selectedCount === 0;
  return [
    {
      label: tr("common.file"),
      items: [
        { label: tr("common.home"), onSelect: cmd.home },
        { label: tr("menus.newProject"), onSelect: cmd.newProject },
        { kind: "submenu", label: tr("menus.newDesign"), items: ctx.presets.map((p) => ({ label: p.label, onSelect: () => cmd.newDesign(p) })) },
        {
          kind: "submenu",
          label: tr("menus.openDesign"),
          items: ctx.designs.map((d) => ({
            label: d.name,
            checked: d.id === ctx.activeDesign.id,
            onSelect: () => cmd.openDesign(d.id),
          })),
        },
        {
          label: tr("menus.closeTab"),
          onSelect: () => cmd.closeTab(ctx.activeDesign.id),
          disabled: ctx.openIds.length <= 1,
        },
        sep,
        { label: tr("menus.openProject"), onSelect: cmd.openProject },
        { label: tr("menus.saveProject"), shortcut: sc("file.save"), onSelect: cmd.saveProject },
        { label: tr("menus.autosaveRecovery"), onSelect: cmd.autosave },
        sep,
        { label: tr("menus.sharedProjects"), onSelect: () => cmd.collab("projects") },
        { label: tr("menus.shareProject"), onSelect: () => cmd.collab("share"), disabled: !ctx.collab?.live },
        ...(ctx.collab?.live ? [{ label: tr("menus.leaveSharedProject"), onSelect: () => cmd.collab("leave") }] : []),
        { label: ctx.collab?.signedIn ? tr("menus.yourAccount") : tr("menus.signIn"), onSelect: () => cmd.collab("account") },
        sep,
        { label: tr("menus.placeEmbedded"), onSelect: cmd.placeEmbedded },
        { label: tr("common.import2"), shortcut: sc("file.import"), onSelect: cmd.importFile },
        { label: tr("menus.exportImageOrPdf"), shortcut: sc("file.export"), onSelect: cmd.exportImage },
        { label: tr("menus.quickExportLayer"), onSelect: cmd.quickExport, disabled: ctx.selectedCount === 0 },
        { label: tr("menus.exportSlices"), onSelect: cmd.exportSlices, disabled: !ctx.activeDesign.slices?.length, modes: LAYOUT },
        { label: tr("menus.exportAnimatedGif"), onSelect: cmd.exportGif, modes: STILL },
        { label: tr("menus.exportMotion"), onSelect: () => cmd.motion("export"), modes: MOTION_ONLY },
        { label: tr("menus.exportThisDesign"), onSelect: cmd.exportActive },
        { label: tr("menus.exportAllDesigns"), onSelect: cmd.exportAll },
        sep,
        { label: tr("menus.duplicateDesign"), onSelect: cmd.duplicateDesign },
        { label: tr("menus.deleteDesign"), onSelect: cmd.deleteDesign, disabled: ctx.designs.length <= 1, danger: true },
        sep,
        { label: ctx.batchRunning ? tr("menus.batchProcessRunning") : tr("menus.batchProcess"), shortcut: sc("file.batch"), onSelect: cmd.batch },
        { kind: "submenu", label: tr("menus.scripts"), items: scriptItems(ctx) },
        { label: tr("menus.mergeToPanorama"), onSelect: cmd.panorama, modes: STILL },
        { label: tr("menus.focusStack"), onSelect: cmd.focusStack, modes: STILL },
        sep,
        { label: tr("menus.labelsFromCsv"), onSelect: cmd.dataMerge },
        { label: tr("menus.print"), shortcut: sc("file.print"), onSelect: cmd.print },
        {
          label: tr("menus.printWithAnnotations"),
          shortcut: sc("file.printAnnotations"),
          onSelect: cmd.printAnnotated,
          disabled: !hasAnnotations(ctx.activeDesign),
        },
      ],
    },
    {
      label: tr("common.edit"),
      items: [
        { label: ctx.canUndo && ctx.undoLabel ? tr("menus.undoUndolabel", { undoLabel: ctx.undoLabel }) : tr("common.undo"), shortcut: sc("edit.undo"), onSelect: cmd.undo, disabled: !ctx.canUndo },
        { label: ctx.canRedo && ctx.redoLabel ? tr("menus.redoRedolabel", { redoLabel: ctx.redoLabel }) : tr("common.redo"), shortcut: sc("edit.redo"), onSelect: cmd.redo, disabled: !ctx.canRedo },
        sep,
        { label: tr("menus.paste"), shortcut: formatBinding("Mod+V"), onSelect: cmd.pasteFromClipboard },
        { label: tr("common.duplicate"), shortcut: sc("edit.duplicate"), onSelect: cmd.duplicate, disabled: nothing },
        { label: tr("common.delete"), shortcut: sc("edit.delete"), onSelect: cmd.deleteSelection, disabled: nothing },
        sep,
        { label: tr("common.selectAllLayers"), shortcut: sc("edit.selectAllLayers"), onSelect: cmd.selectAll },
        { label: tr("common.deselect"), shortcut: "Esc", onSelect: cmd.deselect, disabled: nothing },
        sep,
        { label: tr("menus.autoAlignLayers"), onSelect: cmd.panorama, disabled: (ctx.photoLayers ?? 0) < 2, modes: STILL },
        { label: tr("menus.autoBlendLayers"), onSelect: cmd.focusStack, disabled: (ctx.photoLayers ?? 0) < 2, modes: STILL },
        {
          label: tr("menus.skyReplacement"),
          onSelect: cmd.skyReplacement,
          disabled: ctx.selectedCount !== 1 || !(ctx.selected?.type === "image" || ctx.selected?.type === "raster") || !ctx.selected.src,
          modes: STILL,
        },
        { label: tr("menus.findAndReplace"), shortcut: sc("edit.findReplace"), onSelect: cmd.findReplace, modes: LAYOUT },
        { label: tr("menus.checkSpelling"), shortcut: sc("edit.spelling"), onSelect: cmd.checkSpelling, modes: LAYOUT },
        sep,
        {
          label: tr("common.freeTransform"),
          shortcut: sc("edit.transform"),
          onSelect: () => cmd.transform("free"),
          disabled: (nothing && !ctx.transform) || !!ctx.transform?.contentAware,
          checked: ctx.transform && !ctx.transform.contentAware ? ctx.transform.mode === "free" : undefined,
          // In Motion a layer's place and size belong to the timeline: it is moved and sized in the preview, keyframe by keyframe.
          modes: STILL,
        },
        { kind: "submenu", label: tr("common.transform"), items: transformItems(ctx), disabled: (nothing && !ctx.transform) || !!ctx.transform?.contentAware, modes: STILL },
        // As in Photoshop, the two mesh warps sit with the transforms. On a smart object each is a smart filter.
        { label: tr("common.puppetWarp"), onSelect: () => cmd.filter("puppetWarp"), disabled: ctx.selectedCount !== 1 || ctx.groupSelected, modes: PAINTING },
        { label: tr("common.perspectiveWarp"), onSelect: () => cmd.filter("perspectiveWarp"), disabled: ctx.selectedCount !== 1 || ctx.groupSelected, modes: PAINTING },
        // Content-Aware Scale sits with the transforms too, after the warps.
        {
          label: tr("contentAwareScale.menuLabel"),
          shortcut: sc("edit.contentAwareScale"),
          onSelect: cmd.contentAwareScale,
          disabled: ctx.transform ? !ctx.transform.contentAware : ctx.selectedCount !== 1 || ctx.groupSelected,
          checked: ctx.transform?.contentAware ? true : undefined,
          modes: PAINTING,
        },
        sep,
        { label: tr("common.fill2"), shortcut: sc("edit.fill"), onSelect: () => cmd.fill(), modes: PAINTING },
        { label: tr("menus.fillWithForegroundColour"), shortcut: sc("edit.fillForeground"), onSelect: () => cmd.quickFill("foreground"), modes: PAINTING },
        { label: tr("menus.fillWithBackgroundColour"), shortcut: sc("edit.fillBackground"), onSelect: () => cmd.quickFill("background"), modes: PAINTING },
        { label: tr("menus.contentAwareFill"), onSelect: () => cmd.fill("content-aware"), disabled: !ctx.hasPixelSelection, modes: PAINTING },
        { label: tr("menus.definePattern"), onSelect: cmd.definePattern, modes: PIXEL_ONLY },
        { label: tr("menus.patternMaker"), onSelect: cmd.patternMaker, modes: STILL },
        { label: tr("menus.colorPalette"), onSelect: () => cmd.colorPalette() },
        sep,
        { kind: "heading", label: tr("menus.generativeAi") },
        {
          label: tr("menus.generativeFill"),
          onSelect: cmd.generativeFill,
          disabled: !ctx.hasPixelSelection || (!ctx.aiCan("inpaint") && !ctx.aiCan("remove")),
          modes: PAINTING,
        },
        {
          label: tr("menus.removeSelectedNoPrompt"),
          onSelect: cmd.generativeRemove,
          disabled: !ctx.hasPixelSelection || (!ctx.aiCan("remove") && !ctx.aiCan("inpaint")),
          modes: PAINTING,
        },
        { label: tr("menus.generateImage"), onSelect: cmd.generateImage },
        { label: tr("menus.aiModels"), onSelect: cmd.aiModels },
        sep,
        { label: tr("menus.clearUndoHistory"), onSelect: cmd.clearHistory, disabled: !ctx.canUndo && !ctx.canRedo },
        { label: tr("menus.memoryScratchDisks"), onSelect: () => cmd.memory("usage") },
        { label: tr("menus.presetLibrary"), onSelect: cmd.presetLibrary },
        { label: tr("menus.manageExtensions"), onSelect: cmd.extensions },
        { label: tr("menus.appearanceWorkspace"), onSelect: cmd.appearance },
      ],
    },
    {
      label: tr("common.image"),
      items: [
        { kind: "submenu", label: tr("common.mode"), items: modeItems(ctx) },
        sep,
        { label: tr("imageSize.imageSizeMenu"), shortcut: sc("image.imageSize"), onSelect: ctx.cmd.imageSize },
        { label: tr("imageSize.canvasSizeMenu"), shortcut: sc("image.canvasSize"), onSelect: ctx.cmd.canvasSize },
        { kind: "submenu", label: tr("menus.artboards"), items: artboardItems(ctx) },
        { kind: "submenu", label: tr("menus.dieline"), items: dielineItems(ctx) },
        { label: tr("menus.imageTrace"), onSelect: ctx.cmd.imageTrace, disabled: ctx.selectedCount !== 1 || !canTrace(ctx.selected), modes: TRACING },
        sep,
        { label: tr("menus.cropCanvas"), shortcut: toolShortcut("crop"), onSelect: ctx.cmd.cropCanvas },
        { label: tr("menus.revealAll"), onSelect: ctx.cmd.revealAll, disabled: !ctx.hasHiddenContent },
        sep,
        ...imageItems(ctx),
      ],
    },
    {
      label: tr("common.layer"),
      items: [
        {
          kind: "submenu",
          label: tr("menus.newLayer"),
          items: [
            { label: tr("common.text"), shortcut: toolShortcut("text"), onSelect: () => cmd.addLayer("text"), modes: COMPOSING },
            { label: tr("common.serialNumber"), shortcut: toolShortcut("number"), onSelect: () => cmd.addLayer("number"), modes: COMPOSING },
            { label: tr("menus.barcodeOrQrCode"), shortcut: toolShortcut("barcode"), onSelect: () => cmd.addLayer("barcode"), modes: COMPOSING },
            { label: tr("common.shape"), shortcut: toolShortcut("shape"), onSelect: () => cmd.addLayer("shape"), modes: COMPOSING },
            { label: tr("menus.pixelLayer"), onSelect: cmd.newPixelLayer, modes: PAINTING },
            { label: tr("menus.imagePlaceEmbedded"), onSelect: cmd.placeEmbedded },
            sep,
            { label: tr("common.layerViaCopy"), shortcut: sc("layer.viaCopy"), onSelect: cmd.layerViaCopy, disabled: !ctx.hasPixelSelection, modes: PAINTING },
            { label: tr("menus.selectionAsShape"), onSelect: cmd.shapeFromSelection, disabled: !ctx.hasPixelSelection, modes: PIXEL_ONLY },
          ],
        },
        { kind: "submenu", label: tr("menus.newFillLayer"), items: fillLayerItems(cmd) },
        { kind: "submenu", label: tr("menus.newAdjustmentLayer"), items: adjustmentLayerItems(cmd), modes: PAINTING },
        { kind: "submenu", label: tr("menus.layerMask"), items: maskItems(ctx), disabled: selectedCount !== 1 },
        { kind: "submenu", label: tr("menus.vectorMask"), items: vectorMaskItems(ctx), disabled: selectedCount !== 1 },
        { kind: "submenu", label: tr("common.combineShapes"), items: combineShapeItems(ctx), disabled: (ctx.shapeOps?.combinable ?? 0) < 2 && !ctx.shapeOps?.mergeable, modes: LAYOUT },
        { label: tr("menus.groupLayers"), shortcut: sc("layer.group"), onSelect: cmd.group, disabled: nothing },
        { label: tr("common.ungroup"), shortcut: sc("layer.ungroup"), onSelect: cmd.ungroup, disabled: !ctx.groupSelected },
        ctx.frameSelected
          ? { label: tr("menus.removeAutoLayout"), shortcut: sc("layer.autoLayout"), onSelect: cmd.removeAutoLayout }
          : { label: tr("menus.addAutoLayout"), shortcut: sc("layer.autoLayout"), onSelect: cmd.addAutoLayout, disabled: nothing },
        sep,
        { kind: "submenu", label: tr("menus.smartObjects"), items: smartObjectItems(ctx) },
        { kind: "submenu", label: tr("menus.linkedLayers"), items: linkedItems(ctx) },
        { kind: "submenu", label: tr("common.rasterize"), items: rasterizeItems(ctx), disabled: selectedCount !== 1 },
        sep,
        ...effectItems(ctx),
        { label: tr("menus.blendingOptions"), onSelect: () => cmd.blendingOptions(), disabled: selectedCount !== 1 },
        { kind: "submenu", label: tr("common.layerStyle"), items: layerStyleItems(ctx) },
        { label: tr("menus.layerProperties"), onSelect: () => cmd.properties(), disabled: selectedCount !== 1 },
        {
          label: selected?.visible === false ? tr("menus.showLayer") : tr("menus.hideLayer"),
          onSelect: cmd.toggleVisible,
          disabled: selectedCount !== 1,
        },
        sep,
        { kind: "submenu", label: tr("common.arrange"), items: arrangeItems(ctx, nothing), disabled: nothing },
        {
          kind: "submenu",
          label: selectedCount > 1 ? tr("menus.alignSelection") : tr("menus.alignToLabel"),
          items: alignItems(ctx, false, nothing),
          disabled: nothing,
        },
      ],
    },
    {
      label: tr("menus.motion"),
      modes: MOTION_ONLY,
      items: [
        { label: ctx.motion?.playing ? tr("menus.motionPause") : tr("menus.motionPlay"), shortcut: tr("menus.keySpace"), onSelect: () => cmd.motion("toggle") },
        { label: tr("menus.motionGoToStart"), shortcut: "Home", onSelect: () => cmd.motion("start") },
        { label: tr("menus.motionGoToEnd"), shortcut: "End", onSelect: () => cmd.motion("end") },
        { label: tr("menus.motionPreviousFrame"), shortcut: ",", onSelect: () => cmd.motion("back") },
        { label: tr("menus.motionNextFrame"), shortcut: ".", onSelect: () => cmd.motion("forward") },
        { label: tr("menus.motionLoop"), checked: !!ctx.motion?.loop, onSelect: () => cmd.motion("loop") },
        sep,
        { label: tr("menus.motionTrimIn"), onSelect: () => cmd.motion("trimIn"), disabled: nothing },
        { label: tr("menus.motionTrimOut"), onSelect: () => cmd.motion("trimOut"), disabled: nothing },
        sep,
        { label: tr("menus.exportMotion"), onSelect: () => cmd.motion("export") },
      ],
    },
    { label: tr("common.select"), items: selectItems(ctx), modes: PAINTING },
    { label: tr("common.filter"), items: filterItems(ctx), modes: PAINTING },
    {
      label: tr("common.view"),
      items: [
        { label: tr("common.zoomIn"), shortcut: sc("view.zoomIn"), onSelect: cmd.zoomIn },
        { label: tr("common.zoomOut"), shortcut: sc("view.zoomOut"), onSelect: cmd.zoomOut },
        { label: tr("menus.fitOnScreen"), shortcut: sc("view.fit"), checked: ctx.zoomIsFit, onSelect: cmd.fit },
        { label: tr("menus.actualSize"), shortcut: sc("view.actualSize"), onSelect: cmd.actualSize },
        {
          kind: "submenu",
          label: tr("menus.zoomTo"),
          items: ZOOM_PRESETS.map((pct) => ({
            label: `${pct}%`,
            checked: !ctx.zoomIsFit && ctx.zoomPercent === pct,
            onSelect: () => cmd.zoomTo(pct),
          })),
        },
        {
          label: tr("menus.navigator"),
          checked: ws.panels.navigator.visible && !ws.focusMode,
          onSelect: () => cmd.togglePanel("navigator"),
        },
        sep,
        { label: tr("menus.compareBeforeAfter"), shortcut: sc("view.compare"), checked: !!ctx.compareOn, onSelect: cmd.toggleCompare },
        { label: tr("menus.showBeforeAfter"), shortcut: sc("view.compareFlip"), onSelect: cmd.flipCompare },
        sep,
        { label: tr("menus.proofSetup"), onSelect: cmd.proofSetup },
        { label: tr("menus.proofColors"), shortcut: sc("view.proofColors"), checked: ws.color.proof, onSelect: cmd.toggleProof },
        { label: tr("menus.gamutWarning"), shortcut: sc("view.gamutWarning"), checked: ws.color.gamutWarning, onSelect: cmd.toggleGamutWarning },
        {
          kind: "submenu",
          label: tr("menus.colorVision"),
          items: [
            ...VISIONS.map((vision): MenuEntry => ({ label: VISION_MENU_LABELS[vision], checked: ws.color.vision === vision, onSelect: () => cmd.colorVision(vision) })),
            sep,
            { label: tr("menus.nextColorVision"), shortcut: sc("view.colorVision"), onSelect: cmd.nextColorVision },
          ],
        },
        { label: tr("menus.separationsPreview"), onSelect: cmd.separationsPreview },
        sep,
        { label: tr("common.grid"), shortcut: sc("view.grid"), checked: ctx.showGrid, onSelect: cmd.toggleGrid },
        { label: tr("menus.snapToGrid"), checked: ctx.snap, onSelect: cmd.toggleSnap },
        sep,
        ...guideToggleItems(ctx),
        { kind: "submenu", label: tr("common.guides"), items: guideItems(ctx) },
        { label: tr("menus.annotations"), shortcut: sc("view.annotations"), checked: ctx.workspace.annotations.show, onSelect: cmd.toggleAnnotations, modes: LAYOUT },
        { label: tr("common.slices"), checked: ctx.workspace.slices.show, onSelect: cmd.toggleSlices, modes: LAYOUT },
        { label: tr("menus.dielines"), checked: ctx.workspace.dielines.show, onSelect: cmd.toggleDielines },
        { kind: "submenu", label: tr("menus.clearAnnotations"), items: annotationItems(ctx), modes: LAYOUT },
        {
          kind: "submenu",
          label: tr("menus.rulerUnits"),
          items: [
            { label: tr("common.millimetres"), checked: ctx.activeDesign.unit === "mm", onSelect: () => cmd.setRulerUnit("mm") },
            { label: tr("common.centimetres"), checked: ctx.activeDesign.unit === "cm", onSelect: () => cmd.setRulerUnit("cm") },
          ],
        },
        sep,
        { label: tr("menus.distractionFreeMode"), shortcut: sc("view.focus"), checked: ws.focusMode, onSelect: cmd.toggleFocus },
      ],
    },
    {
      label: tr("menus.window"),
      items: [
        { kind: "heading", label: tr("menus.mode") },
        ...EDIT_MODES.map((m) => ({ label: MODE_LABELS[m], shortcut: sc(`mode.${m}`), checked: ctx.mode === m, onSelect: () => cmd.setMode(m) })),
        sep,
        { kind: "submenu", label: tr("common.workspace"), items: workspaceItems(ctx) },
        sep,
        { kind: "heading", label: tr("menus.panels") },
        ...(Object.keys(PANEL_TITLES) as PanelId[]).map((id) => ({
          label: PANEL_TITLES[id],
          ...(id === "info" ? { shortcut: sc("view.info") } : {}),
          checked: ws.panels[id].visible && !ws.focusMode,
          onSelect: () => cmd.togglePanel(id),
        })),
        sep,
        { kind: "heading", label: tr("menus.bars") },
        { label: tr("common.tools"), checked: ws.showToolbar, onSelect: () => cmd.toggleBar("showToolbar") },
        { label: tr("menus.toolOptions"), checked: ws.showOptionsBar, onSelect: () => cmd.toggleBar("showOptionsBar") },
        { label: tr("menus.documentTabs"), checked: ws.showTabs, onSelect: () => cmd.toggleBar("showTabs") },
        { label: tr("menus.statusBar"), checked: ws.showStatusBar, onSelect: () => cmd.toggleBar("showStatusBar") },
        sep,
        { kind: "heading", label: tr("common.layout") },
        { kind: "submenu", label: tr("common.tools"), items: toolbarSideItems(ctx) },
        { kind: "submenu", label: tr("menus.toolOptionsThatDontFit"), items: optionsOverflowItems(ctx) },
        {
          label: tr("menus.foldDocksInNarrowWindows"),
          checked: ws.autoCompact,
          onSelect: cmd.toggleAutoCompact,
        },
        { label: tr("menus.distractionFreeMode"), shortcut: sc("view.focus"), checked: ws.focusMode, onSelect: cmd.toggleFocus },
        sep,
        { kind: "submenu", label: tr("menus.theme"), items: themeItems(ctx) },
        {
          kind: "submenu",
          label: tr("menus.language"),
          items: [
            { label: tr("menus.automaticLanguage", { language: LOCALES.find((l) => l.id === autoLocale())?.name ?? "English" }), checked: getLocaleChoice() === "auto", onSelect: () => cmd.setLanguage("auto") },
            sep,
            // Each language by its own name: that is how its readers look for it.
            ...LOCALES.map((l) => ({ label: l.name, checked: getLocaleChoice() === l.id, onSelect: () => cmd.setLanguage(l.id) })),
          ],
        },
        // Resetting the panels is Workspace ▸ Reset “…” (above); the full reset is in this dialog.
        { label: tr("menus.appearanceWorkspace"), onSelect: cmd.appearance },
      ],
    },
    {
      label: tr("menus.help"),
      id: "help",
      items: [
        { label: tr("help.helpIndexMenu"), shortcut: sc("help.index"), onSelect: cmd.helpIndex },
        { label: tr("help.takeTheTour"), shortcut: sc("help.tour"), onSelect: cmd.tour },
        { label: tr("help.explainControls"), checked: ctx.learningAids, onSelect: cmd.toggleLearningAids },
        sep,
        { label: tr("common.keyboardShortcuts"), shortcut: sc("help.shortcuts"), onSelect: cmd.shortcuts },
        { label: tr("menus.reduceMemoryUse"), onSelect: () => cmd.memory("tips") },
        sep,
        { kind: "heading", label: tr("common.tools") },
        ...TOOLS.map((t) => ({
          label: tr("menus.labelTool", { label: t.label }),
          shortcut: toolShortcut(t.id),
          checked: ctx.tool === t.id,
          onSelect: () => cmd.setTool(t.id),
        })),
      ],
    },
  ];
};

/** Right-click on one or more layers. */
/** Colour labels for the selected rows of the Layers panel, as Photoshop's layer colours. */
export const colorTagItems = (ctx: MenuContext): MenuEntry[] => {
  const id = ctx.selectedCount === 1 ? ctx.selectedIds[0] : undefined;
  const one = id
    ? (ctx.activeDesign.elements.find((e) => e.id === id) ?? ctx.activeDesign.groups?.find((g) => g.id === id))?.colorTag
    : undefined;
  return [
    { label: tr("menus.noColour"), checked: ctx.selectedCount === 1 && !one, onSelect: () => ctx.cmd.setColorTag(null) },
    sep,
    ...COLOR_TAGS.map((c) => ({ label: c.label, checked: one === c.tag, onSelect: () => ctx.cmd.setColorTag(c.tag) })),
  ];
};

/** Copy, Paste and Clear Layer Style: the right-click menu's, and Layer ▸ Layer Style's. */
const layerStyleItems = (ctx: MenuContext): MenuEntry[] => {
  const { cmd, layerStyles: ls } = ctx;
  const layers = ctx.selectedCount > 0;
  return [
    { label: tr("menus.copyLayerStyle"), onSelect: cmd.copyLayerStyle, disabled: !ls?.canCopy },
    {
      label: ls?.copiedFrom ? tr("menus.pasteLayerStyleFrom", { name: ls.copiedFrom }) : tr("menus.pasteLayerStyle"),
      onSelect: cmd.pasteLayerStyle,
      disabled: !ls?.copiedFrom || !layers,
    },
    { label: tr("menus.clearLayerStyle"), onSelect: cmd.clearLayerStyle, disabled: !ls?.canClear },
  ];
};

export const buildLayerMenu = (ctx: MenuContext): MenuEntry[] => {
  const { cmd, selected, selectedCount, groupSelected } = ctx;
  if (!selected && !groupSelected) return [];
  const multi = selectedCount > 1;
  const typeItems: MenuEntry[] = [];
  if (!multi && selected) {
    if (selected.type === "text") {
      typeItems.push(
        { label: tr("menus.editText"), onSelect: () => cmd.properties("text") },
        { label: tr("menus.character"), onSelect: () => cmd.properties("character") },
        { label: tr("menus.paragraph"), onSelect: () => cmd.properties("paragraph") },
        ...(selected.textPath ? [] : [{ label: tr("menus.warpText"), onSelect: () => cmd.properties("text") }]),
        sep
      );
    } else if (selected.type === "number") {
      typeItems.push(
        { label: tr("menus.numbering"), onSelect: () => cmd.properties("numbering") },
        { label: tr("menus.character"), onSelect: () => cmd.properties("character") },
        { label: tr("menus.warpText"), onSelect: () => cmd.properties("numbering") },
        sep
      );
    } else if (selected.type === "shape") {
      typeItems.push(
        { label: tr("menus.shape"), onSelect: () => cmd.properties("shape") },
        { label: tr("common.fill2"), onSelect: () => cmd.properties("fill") },
        { label: tr("menus.stroke"), onSelect: () => cmd.properties("border") },
        sep
      );
    } else if (selected.type === "image") {
      typeItems.push({ kind: "submenu", label: tr("common.image"), items: imageItems(ctx) }, { label: tr("menus.imageTrace"), onSelect: cmd.imageTrace, disabled: !selected.src }, sep);
    } else if (selected.type === "raster") {
      typeItems.push(...effectItems(ctx), sep, ...generativeLayerItems(ctx), { label: tr("menus.imageTrace"), onSelect: cmd.imageTrace, disabled: !selected.src }, sep);
    } else if (selected.type === "smart") {
      typeItems.push(
        { label: tr("menus.editContents"), onSelect: cmd.editContents },
        { label: tr("menus.newSmartObjectViaCopy"), onSelect: cmd.smartObjectViaCopy },
        { label: tr("menus.replaceContents"), onSelect: cmd.replaceContents },
        { label: tr("menus.exportContents"), onSelect: cmd.exportContents },
        { label: tr("menus.filterGraph"), onSelect: cmd.filterGraph },
        { label: tr("menus.imageTrace"), onSelect: cmd.imageTrace },
        {
          label: tr("common.resetTransform"),
          onSelect: cmd.resetSmartTransform,
          disabled: !isSmartTransformed(selected, ctx.smartSource ?? null),
        },
        { label: tr("common.convertToLayers"), onSelect: cmd.convertToLayers },
        { label: tr("menus.rasterizeLayer"), onSelect: cmd.rasterize },
        { kind: "submenu", label: tr("common.filter"), items: filterItems(ctx), modes: PAINTING },
        sep
      );
    } else if (selected.type === "adjustment") {
      typeItems.push(
        { label: tr("menus.editAdjustment"), onSelect: () => cmd.properties("adjustment") },
        ...(isAdjustmentLayer(selected)
          ? [{ label: tr("menus.clipToLayerBelow"), checked: !!selected.clip, onSelect: () => cmd.toggleClip() }]
          : []),
        sep
      );
    }
    const kindOfLayer = selected.type;
    const fillLayer = selected.type === "adjustment" && !isAdjustmentLayer(selected);
    if (kindOfLayer === "text" || kindOfLayer === "number" || kindOfLayer === "shape" || fillLayer) {
      typeItems.push({
        label: kindOfLayer === "shape" ? tr("menus.rasterizeShape") : fillLayer ? tr("menus.rasterizeFill") : tr("menus.rasterizeType"),
        onSelect: cmd.rasterize,
      });
    }
    if (selected.type === "image" || selected.type === "raster") {
      typeItems.push({ kind: "submenu", label: tr("common.filter"), items: filterItems(ctx), modes: PAINTING });
    }
    typeItems.push(
      { label: tr("menus.blendingOptions"), onSelect: () => cmd.blendingOptions() },
      { kind: "submenu", label: tr("menus.layerMask"), items: maskItems(ctx) },
      { kind: "submenu", label: tr("menus.vectorMask"), items: vectorMaskItems(ctx) },
      sep
    );
  }
  const visibleLabel = groupSelected ? tr("menus.showHideGroup") : selected?.visible ? tr("menus.hideLayer") : tr("menus.showLayer");
  return [
    ...(multi ? [{ kind: "heading" as const, label: tr("menus.selectedcountItems", { selectedCount }) }] : []),
    ...typeItems,
    ...layerStyleItems(ctx),
    sep,
    ...(!multi
      ? [
          {
            label: groupSelected ? tr("menus.groupProperties") : tr("menus.layerProperties"),
            onSelect: () => cmd.properties(groupSelected ? "group" : "layer"),
          },
        ]
      : []),
    { label: tr("common.duplicate"), shortcut: sc("edit.duplicate"), onSelect: cmd.duplicate },
    { label: tr("menus.quickExport"), onSelect: cmd.quickExport },
    { label: tr("menus.compareWithoutThis", { count: multi ? 2 : 1 }), onSelect: cmd.compareWithoutSelected },
    { label: tr("common.delete"), shortcut: sc("edit.delete"), onSelect: cmd.deleteSelection, danger: true },
    ...(!multi ? [{ label: visibleLabel, onSelect: cmd.toggleVisible }] : []),
    { kind: "submenu", label: tr("common.colour"), items: colorTagItems(ctx) },
    sep,
    { label: tr("common.freeTransform"), shortcut: sc("edit.transform"), onSelect: () => cmd.transform("free"), modes: STILL },
    { kind: "submenu", label: tr("common.transform"), items: transformItems(ctx), modes: STILL },
    ...(!multi && !groupSelected
      ? [
          { label: tr("common.puppetWarp"), onSelect: () => cmd.filter("puppetWarp"), modes: PAINTING },
          { label: tr("common.perspectiveWarp"), onSelect: () => cmd.filter("perspectiveWarp"), modes: PAINTING },
        ]
      : []),
    ...(!multi && !groupSelected && (selected?.type === "raster" || selected?.type === "image")
      ? [
          { label: tr("contentAwareScale.menuLabel"), shortcut: sc("edit.contentAwareScale"), onSelect: cmd.contentAwareScale, modes: PAINTING },
          { label: tr("menus.extractPalette"), onSelect: () => cmd.colorPalette("image") },
        ]
      : []),
    sep,
    ...((ctx.shapeOps?.combinable ?? 0) >= 2 || ctx.shapeOps?.mergeable ? [{ kind: "submenu" as const, label: tr("common.combineShapes"), items: combineShapeItems(ctx), modes: LAYOUT }] : []),
    ...(ctx.shapeOps?.shapes ? [{ label: tr("menus.loadAsSelection"), onSelect: cmd.selectionFromShapes }] : []),
    { label: tr("menus.groupLayers"), shortcut: sc("layer.group"), onSelect: cmd.group },
    ...(groupSelected ? [{ label: tr("common.ungroup"), shortcut: sc("layer.ungroup"), onSelect: cmd.ungroup }] : []),
    ctx.frameSelected
      ? { label: tr("menus.removeAutoLayout"), shortcut: sc("layer.autoLayout"), onSelect: cmd.removeAutoLayout }
      : { label: tr("menus.addAutoLayout"), shortcut: sc("layer.autoLayout"), onSelect: cmd.addAutoLayout },
    ...(selected?.type === "smart" && !multi ? [] : [{ label: tr("common.convertToSmartObject"), onSelect: cmd.convertToSmartObject }]),
    { kind: "submenu" as const, label: tr("menus.linkedLayers"), items: linkedItems(ctx) },
    sep,
    { kind: "submenu", label: tr("common.arrange"), items: arrangeItems(ctx, false) },
    ...(multi
      ? [{ kind: "submenu" as const, label: tr("menus.alignSelection"), items: alignItems(ctx, false, false) }]
      : []),
    { kind: "submenu", label: tr("menus.alignToLabel"), items: alignItems(ctx, true, false) },
  ];
};

/** Layer ▸ Linked layers: the same layer on several designs, kept in step. */
const linkedItems = (ctx: MenuContext): MenuEntry[] => {
  const { cmd, link } = ctx;
  const none = ctx.selectedCount === 0;
  const can = !!link?.otherDesigns;
  return [
    { label: tr("menus.linkWithTheSameLayerOn"), onSelect: () => cmd.linkMatching(false), disabled: none || !can },
    { label: tr("menus.linkEveryLayerWithItsMatch"), onSelect: () => cmd.linkMatching(true), disabled: !can },
    { label: tr("menus.unlink"), onSelect: cmd.unlinkLayers, disabled: !link?.selectedLinked },
    sep,
    { label: tr("menus.nextLinkedLayer"), shortcut: sc("layer.nextLinked"), onSelect: () => cmd.stepLinked(1), disabled: !link?.selectedLinked },
    { label: tr("menus.previousLinkedLayer"), shortcut: sc("layer.prevLinked"), onSelect: () => cmd.stepLinked(-1), disabled: !link?.selectedLinked },
    sep,
    { label: tr("menus.syncEditsToLinkedLayers"), checked: !!link?.sync, onSelect: () => cmd.setLinkSync({ sync: !link?.sync }) },
    { label: tr("menus.syncPositionAndSizeToo"), checked: !!link?.geometry, onSelect: () => cmd.setLinkSync({ geometry: !link?.geometry }), disabled: !link?.sync },
  ];
};

/** Right-click on an effect row in the Layers panel. */
export const buildEffectMenu = (
  actions: { toggle: () => void; duplicate: () => void; remove: () => void; open: () => void },
  enabled: boolean
): MenuEntry[] => [
  { label: enabled ? tr("menus.turnEffectOff") : tr("menus.turnEffectOn"), onSelect: actions.toggle },
  { label: tr("menus.duplicateEffect"), onSelect: actions.duplicate },
  { label: tr("menus.deleteEffect"), onSelect: actions.remove, danger: true },
  { kind: "separator" },
  { label: tr("menus.editInProperties"), onSelect: actions.open },
];

/** Right-click on empty canvas. */
export const buildCanvasMenu = (ctx: MenuContext): MenuEntry[] => {
  const { cmd } = ctx;
  const selectionMenu: MenuEntry[] = ctx.hasPixelSelection
    ? [
        { label: tr("common.deselect"), onSelect: cmd.deselectPixels },
        { label: tr("menus.selectInverse"), onSelect: cmd.inverse },
        { label: tr("common.selectAndMask"), onSelect: cmd.selectAndMask },
        { label: tr("menus.feather"), onSelect: () => cmd.modifySelection("feather") },
        { label: tr("common.layerViaCopy"), onSelect: cmd.layerViaCopy },
        { label: tr("common.fill2"), onSelect: () => cmd.fill() },
        { label: tr("menus.contentAwareFill"), onSelect: () => cmd.fill("content-aware") },
        { label: tr("menus.definePattern"), onSelect: cmd.definePattern },
        { label: tr("menus.patternMaker"), onSelect: cmd.patternMaker },
        { label: tr("menus.generativeFill"), onSelect: cmd.generativeFill, disabled: !ctx.aiCan("inpaint") && !ctx.aiCan("remove") },
        { label: tr("common.remove"), onSelect: cmd.generativeRemove, disabled: !ctx.aiCan("remove") && !ctx.aiCan("inpaint") },
        sep,
      ]
    : [];
  return [
    ...selectionMenu,
    { label: tr("menus.placeEmbedded"), onSelect: cmd.placeEmbedded },
    {
      kind: "submenu",
      label: tr("menus.newLayer"),
      items: [
        { label: tr("common.text"), onSelect: () => cmd.addLayer("text") },
        { label: tr("common.serialNumber"), onSelect: () => cmd.addLayer("number") },
        { label: tr("menus.barcodeOrQrCode"), onSelect: () => cmd.addLayer("barcode") },
        { label: tr("common.shape"), onSelect: () => cmd.addLayer("shape") },
        { label: tr("menus.pixelLayer"), onSelect: cmd.newPixelLayer },
      ],
    },
    { kind: "submenu", label: tr("common.newFillOrAdjustmentLayer"), items: fillOrAdjustmentItems(cmd) },
    sep,
    { label: tr("common.selectAllLayers"), shortcut: sc("edit.selectAllLayers"), onSelect: cmd.selectAll },
    { label: tr("common.undo"), shortcut: sc("edit.undo"), onSelect: cmd.undo, disabled: !ctx.canUndo },
    sep,
    { label: tr("menus.fitOnScreen"), shortcut: sc("view.fit"), onSelect: cmd.fit },
    { label: tr("menus.actualSize"), shortcut: sc("view.actualSize"), onSelect: cmd.actualSize },
    { label: tr("common.grid"), shortcut: sc("view.grid"), checked: ctx.showGrid, onSelect: cmd.toggleGrid },
    { label: tr("menus.snapToGrid"), checked: ctx.snap, onSelect: cmd.toggleSnap },
    { label: tr("common.rulers"), shortcut: sc("view.rulers"), checked: ctx.workspace.guides.showRulers, onSelect: cmd.toggleRulers },
    { kind: "submenu", label: tr("common.guides"), items: [...guideToggleItems(ctx).slice(1), sep, ...guideItems(ctx)] },
    sep,
    { label: tr("menus.labelProperties"), onSelect: () => cmd.properties("document") },
  ];
};

/** Right-click on a tool button. */
export const buildToolMenu = (ctx: MenuContext, tool: ToolId, resetDefaults: () => void): MenuEntry[] => {
  const def = TOOLS.find((t) => t.id === tool);
  const hasDefaults = tool === "text" || tool === "number" || tool === "shape" || tool === "brush";
  const family = TOOL_FAMILIES.find((f) => f.tools.includes(tool));
  if (family) {
    return [
      {
        kind: "heading",
        label: sc(`toolCycle.${family.id}`) ? tr("menus.labelShortcutCycles", { label: family.label, shortcut: sc(`toolCycle.${family.id}`) ?? "" }) : family.label,
      },
      ...family.tools.map((id) => {
        const t = TOOLS.find((x) => x.id === id);
        return { label: t?.label ?? id, shortcut: toolShortcut(id), checked: ctx.tool === id, onSelect: () => ctx.cmd.setTool(id) };
      }),
      sep,
      { label: tr("menus.showToolOptionsBar"), checked: ctx.workspace.showOptionsBar, onSelect: () => ctx.cmd.toggleBar("showOptionsBar") },
    ];
  }
  return [
    { kind: "heading", label: toolShortcut(tool) ? tr("menus.labelToolShortcut", { label: def?.label ?? "", shortcut: toolShortcut(tool) ?? "" }) : tr("menus.labelTool", { label: def?.label ?? "" }) },
    { label: tr("menus.useThisTool"), onSelect: () => ctx.cmd.setTool(tool), checked: ctx.tool === tool },
    ...(hasDefaults ? [{ label: tr("menus.resetToolDefaults"), onSelect: resetDefaults }] : []),
    sep,
    { label: tr("menus.showToolOptionsBar"), checked: ctx.workspace.showOptionsBar, onSelect: () => ctx.cmd.toggleBar("showOptionsBar") },
    { label: tr("menus.keyboardShortcuts"), onSelect: ctx.cmd.shortcuts },
  ];
};

/** Right-click on a layer's mask thumbnail. */
export const buildMaskMenu = (ctx: MenuContext): MenuEntry[] => [
  { kind: "heading", label: tr("menus.layerMask") },
  ...maskItems(ctx).filter((item) => !("label" in item) || ![tr("menus.revealAll"), tr("menus.hideAll")].includes(item.label)),
];
