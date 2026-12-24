import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { frameOfItem } from "./lib/autoLayout/commands";
import { isFrame } from "./lib/autoLayout/model";
import type { AutoLayoutActions } from "./components/AutoLayoutFields";
import type { ImageElement, LabelElement, LayerColorTag, NumberElement, TextElement, TextStyles, Typography } from "./types";
import { MM_PER_PT, isPathText, isPointText, measurePointText, typeSubpath } from "./lib/textLayout";
import { patchTypography } from "./lib/typography";
import { Button, NumberInput, PrintSheet } from "./components";
import Canvas from "./components/Canvas";
import type { ChannelOverlay, CreatableType, CropSession, PaintCommit, PaintTarget } from "./components/Canvas";
import AiPanel from "./components/AiPanel";
import TaskBar from "./components/TaskBar";
import ModeSwitcher from "./components/ModeSwitcher";
import MotionWorkspace from "./components/motion/MotionWorkspace";
import MotionExportDialog from "./components/motion/MotionExportDialog";
import { projectMedia } from "./lib/motion/media";
import type { MediaItem } from "./lib/motion/media";
import { useMotion } from "./lib/motion/useMotion";
import type { EditMode } from "./lib/modes";
import { DEFAULT_MODE, forMode, motionShortcut, toolInMode } from "./lib/modes";
import CompareBar from "./components/CompareBar";
import type { CanvasCompare } from "./components/CompareOverlay";
import { useCompare } from "./lib/compare/useCompare";
import { compareOptions, sourceLabel } from "./lib/compare/options";
import { DescribeDialog, ExpandDialog, ModifyDialog, SelectAndMaskPanel } from "./components/AiDialogs";
import { ColorRangePanel } from "./components/ColorRangePanel";
import type { RefineOutput } from "./components/AiDialogs";
import LayerList from "./components/LayerList";
import Properties from "./components/Properties";
import Toolbar from "./components/Toolbar";
import OptionsBar from "./components/OptionsBar";
import DocumentTabs from "./components/DocumentTabs";
import StatusBar from "./components/StatusBar";
import ActivityIndicator from "./components/ActivityIndicator";
import { usePanelLayout } from "./components/usePanelLayout";
import type { PanelChrome } from "./components/Dock";
import { ContextMenu, MenuBar } from "./components/Menu";
import type { ContextMenuState } from "./components/Menu";
import ShortcutsDialog from "./components/ShortcutsDialog";
import HelpIndexDialog from "./components/HelpIndexDialog";
import GradientWindow from "./components/GradientWindow";
import NewAdjustmentDialog from "./components/NewAdjustmentDialog";
import type { GradientBinding } from "./components/GradientWindow";
import { gradientFillLayer, useGradientTool } from "./lib/gradient/useGradientTool";
import { useFreeformTool } from "./lib/freeform/useFreeformTool";
import HelpTooltips from "./components/HelpTooltips";
import Tour, { TourInvite } from "./components/Tour";
import { audienceOf, setHelpPrefs, useHelpPrefs } from "./lib/help/prefs";
import { buildHelpIndex } from "./lib/help/helpIndex";
import type { TourStep, TourStepId } from "./lib/help/tour";
import { tourSteps } from "./lib/help/tour";
import { ManageWorkspacesDialog, SaveWorkspaceDialog, WorkspaceSwitcher } from "./components/WorkspaceDialogs";
import { switchMode, useSavedWorkspaces } from "./lib/workspaces";
import { DistractionFreeExit } from "./components/DistractionFree";
import { Icon } from "./components/icons";
import FontManager from "./components/FontManager";
import FontWarnings from "./components/FontWarnings";
import { useDesigns } from "./lib/useDesigns";
import { createElement, createImageOverlayPreset, DEFAULT_TYPOGRAPHY, PRESETS } from "./lib/defaults";
import type { Preset } from "./lib/defaults";
import { MAX_COUNT, MAX_DESIGNS, MAX_ELEMENTS } from "./lib/storage";
import { MAX_ARTBOARDS } from "./lib/artboards";
import { activeData, runLength } from "./lib/printData";
import type { NewArtboard } from "./lib/artboards";
import {
  addArtboard,
  artboardCopies,
  artboardIncluded,
  artboardName,
  artboardTitle,
  artboardsOf,
  documentHeads,
  documentKey,
  documentRunLength,
  documentRuns,
  duplicateDocument,
  makeArtboard,
  moveArtboard,
  removeArtboard,
  removeDocument,
  renameArtboard,
  renameDocument,
  setArtboardOutput,
} from "./lib/artboards";
import type { ArtboardOptions } from "./components/Artboards";
import { ArtboardBar, ArtboardDialog, ArtboardRunList } from "./components/Artboards";
import type { OptionValues } from "./lib/extensions/api";
import { useCollab } from "./lib/collab/useCollab";
import type { Peer, CommentThread } from "./lib/collab/protocol";
import type { AccountMode } from "./components/Collab";
import { AccountDialog, CollabHeader, CollabPanel, ProjectsDialog, ShareDialog } from "./components/Collab";
import type { CommentDraft } from "./components/CollabCanvas";
import { CommentLayer, RemoteLayer } from "./components/CollabCanvas";
import { anchorAt } from "./lib/collab/present";
import type { OfferedCommand, OfferedTool } from "./lib/extensions/manager";
import { hasOptions as commandHasOptions, initExtensions, offeredCommands, offeredFilters, offeredTools, onExtensionNotice } from "./lib/extensions/manager";
import type { ScriptHost } from "./lib/scripting/engine";
import { runCommand as runApiCommand, runScript } from "./lib/scripting/engine";
import { startRun, stopRun, useRuns } from "./lib/scripting/runs";
import { useScripts } from "./lib/scripting/store";
import { allActions, getActions } from "./lib/actions/store";
import { useExtensions } from "./lib/extensions/useExtensions";
import { ExtensionOptions } from "./components/ExtensionOptions";
import type { PhotoSource } from "./lib/panorama/sources";
import { isPhotoLayer, sourceFromLayer } from "./lib/panorama/sources";
import type { Merged } from "./lib/panorama/place";
import { placePanorama } from "./lib/panorama/place";
import type { SkyReplacement } from "./lib/sky/place";
import { placeSkyReplacement } from "./lib/sky/place";
import type { Stacked } from "./lib/focusStack/sources";
import type { ExportJob } from "./lib/export/plan";
import type { AutosaveDisk } from "./lib/autosave/disks";
import { defaultAutosaveDisk } from "./lib/autosave/disks";
import { formatWhen, useAutosave } from "./lib/autosave/useAutosave";
import { ProjectError, projectFileName, projectName, serializeProject } from "./lib/project/format";
import { couldnt, readDesignsToImport, readProjectToOpen } from "./lib/documentFiles";
import { FileRefused, kindName, sniffFile } from "./lib/fileKind";
import { notAPictureMessage, readPicture } from "./lib/pictureFiles";
import { PX_PER_MM } from "./lib/units";
import { useTheme } from "./lib/theme";
import { lastNumber } from "./lib/numbering";
import { waitForDesignFonts } from "./lib/fontLoader";
import { useFontsReady } from "./lib/useFontsReady";
import { findMissingFonts, fontSignature } from "./lib/fontAvailability";
import { FONT_OPTIONS } from "./lib/fonts";
import type { ToolId } from "./lib/tools";
import { familyOf, isSelectionTool, nextInFamily, TOOL_FAMILIES, TOOLS, toolById } from "./lib/tools";
import { actionsFor, eventToBinding, formatBinding, getKeymap, shortcutLabel, useKeymap } from "./lib/shortcuts";
import { useAi } from "./lib/ai/useAi";
import { cameraRawAi } from "./lib/cameraRawAi";
import { styleAi } from "./lib/stylize/ai";
import { liquifyFaceFinder } from "./lib/liquifyAi";
import type { ColorMode } from "./types";
import { colorModeLabel, colorModeOf, convertColorMode, enabledGalleryFilters, galleryAllowed } from "./lib/colorMode";
import { duotoneInks, duotoneTypeLabel } from "./lib/duotone/model";
import { designColors, replaceColors } from "./lib/color/designColors";
import type { Vision } from "./lib/color/cvd";
import { VISION_LABELS, nextVision, simFor } from "./lib/color/cvd";
import type { VisionIssue } from "./lib/color/visionCheck";
import { checkVision, replaceDataColor } from "./lib/color/visionCheck";
import { proofColor } from "./lib/color/proof";
import { parseHex, toHex } from "./lib/color/spaces";
import { GamutContext } from "./lib/color/gamutContext";
import type { ColorPrefs } from "./lib/color/prefs";
import { useColorManagement } from "./lib/color/useColorManagement";
import ProofSetupDialog from "./components/ProofSetupDialog";
import { useModelManager } from "./lib/ai/useModelManager";
import { FilterGraphEditor, ImageTraceDialog, AppearanceDialog, AutosaveDialog, BatchDialog, CanvasSizeDialog, DataMergeDialog, PanoramaDialog, FocusStackDialog, PatternMakerDialog, PaletteDialog, SkyReplacementDialog, ExtensionsDialog, ExportDialog, SeparationsDialog, DuotoneDialog, TextStyleDialog, ScriptConsole, CommandDialog, GifExportDialog, ImageSizeDialog, HomeSettingsDialog, LayerStyleDialog, MemoryDialog, ModelManagerDialog, FindReplaceDialog, NewProjectDialog, PresetLibraryDialog } from "./components/lazy";
import LinkedLayerBar from "./components/LinkedLayerBar";
import ActionsPanel from "./components/ActionsPanel";
import type { ActionCommand, ActionDef, StepOp } from "./lib/actions/model";
import { isUnsupported, layerTypeName, playable } from "./lib/actions/model";
import { toSteps } from "./lib/actions/recorder";
import { editPatches, resolveTarget, selectionFor } from "./lib/actions/apply";
import { appendSteps, createAction } from "./lib/actions/store";
import { newId } from "./lib/units";
import type { ReplaceOutcome } from "./lib/findReplace";
import { linkFamily, linkMatching, linkSizes as countLinks, setLinkPrefs, stepLinked, unlinkLayers, useLinkPrefs } from "./lib/linkedLayers";
import type { LayerStyleDraft, LayerStylePage } from "./components/LayerStyleDialog";
import { DEFAULT_GLOBAL_LIGHT, tidyStyle } from "./lib/layerStyle";
import { useGenerative } from "./lib/ai/useGenerative";
import { SKY_PROMPT, useSelection } from "./lib/selection/useSelection";
import type { ModifyKind } from "./lib/selection/useSelection";
import type { AddMaskKind } from "./lib/layerOps";
import {
  applyMaskToRaster,
  buildMask,
  clearRasterPixels,
  hideSelectionInMask,
  invertMask as invertMaskOf,
  layerViaCopy as copySelectedPixels,
} from "./lib/layerOps";
import { maskFrame, maskPixelSize, toGrey } from "./lib/masks";
import type { PanelId, ToolDefaults } from "./lib/workspace";
import { DEFAULT_TOOL_DEFAULTS, useWorkspace } from "./lib/workspace";
import type { CategoryId } from "./lib/properties";
import { kindOf, resolveCategory } from "./lib/properties";
import type { Alignment, Distribution } from "./lib/align";
import { align, alignReference, distribute } from "./lib/align";
import {
  applyCrop,
  centredCropForRatio,
  clearCrop,
  fullFrame,
  NO_CROP,
} from "./lib/imageEdit";
import type { Rect } from "./lib/imageEdit";
import {
  imageNameOf,
  isImageFile,
  isJsonFile,
  placementsFor,
  clearOfTaken,
} from "./lib/imageFiles";
import type { MenuCommands, MenuContext } from "./lib/menus";
import { buildEffectMenu, fillOrAdjustmentItems, guideMenuItems, optionsBarMenu, rulerMenuItems, shapeItems, toolbarStripMenu, workspaceItems } from "./lib/menus";
import type { Guide } from "./types";
import type { GuidePrefs } from "./lib/guides";
import { applyLayout, guidesFromBox, makeGuide, mergeGuides } from "./lib/guides";
import { outlineOf } from "./lib/transform";
import { GuideLayoutDialog, GuideOptionsDialog, NewGuideDialog } from "./components/GuideDialogs";
import type { AnnotationKind, AnnotationRef } from "./lib/annotations/model";
import { annotationsOf, clearAnnotations, hasAnnotation, hasAnnotations, removeAnnotation } from "./lib/annotations/model";
import { annotationMenuItems, sliceMenuItems } from "./lib/menus";
import { clampToLabel, cleanSliceName, divideSlices, slicesFromGuides, slicesOf, withSlices } from "./lib/slices";
import type { ExportSource } from "./lib/export/plan";
import { layerExportTarget, useDragOut } from "./lib/export/dragOut";
import { filterTarget } from "./lib/filterOps";
import { applyTrace, canTrace, traceSource } from "./lib/trace/apply";
import type { ApplyOptions } from "./lib/trace/apply";
import type { TraceLayer } from "./lib/trace/trace";
import type { Pixels } from "./lib/filters/noise";
import { isAnnotationTool } from "./lib/tools";
import { countsOf, useBatchRun } from "./lib/batch/store";
import { adjustmentDef, createAdjustment, isAdjustmentLayer } from "./lib/adjustments";
import type { Histogram } from "./lib/histogram";
import { computeHistogram, equalizeLut } from "./lib/histogram";
import { composeRgba } from "./lib/selection/compose";
import BrushPanel from "./components/BrushPanel";
import type { AdjustmentElement, AdjustmentKind, EffectKind, LayerEffect, RasterElement } from "./types";
import { createEffect, duplicateEffect, presetEffects, supportsEffects } from "./lib/effects";
import { expandSelection, itemBounds, membersOf, topLevelItems } from "./lib/layers";
import type { ShapeToolId } from "./lib/shapes";
import { CUSTOM_SHAPE_KINDS, DEFAULT_CUSTOM_SHAPE, DEFAULT_ROUNDED_RADIUS, nextShape, shapeDef, SHAPE_TOOLS } from "./lib/shapes";
import { combinableShapes, combineLabel, combineShapeLayers, hasComponentsToMerge, mergeShapeComponents, mergeWouldChange } from "./lib/paths/combineShapes";
import type { CombineOutcome } from "./lib/paths/combineShapes";
import { applyOp } from "./lib/paths/region";
import type { TransformMode, TransformSession } from "./lib/freeTransform";
import {
  beginTransform,
  canWarp,
  flipSession,
  isChanged,
  previewElements,
  resetSession,
  rotateSession,
  setWarpStyle,
  TRANSFORM_MODES,
  transformPatches,
  transformValues,
} from "./lib/freeTransform";
import type { MoveToolPrefs } from "./lib/workspace";
import HomeScreen from "./components/HomeScreen";
import { useSmartFilters } from "./useSmartFilters";
import { exportState } from "./lib/storage";
import { ToastStack } from "./components/Toasts";
import CloseTabDialog from "./components/CloseTabDialog";
import { ErrorBoundary } from "./components/ErrorBoundary";
import EditorCrashed from "./components/EditorCrashed";
import { useUnsavedWork } from "./components/useUnsavedWork";
import { guardUnload, unsavedWorkIn, type UnsavedWork } from "./lib/unsavedWork";
import { spaceIsTheHand, watchFocusOrigin } from "./lib/spaceHand";
import { opacityFromDigits, plainDigit } from "./lib/opacityKeys";
import { digitPair } from "./lib/gesture";
import { someNames } from "./lib/imageDrop";
import { copyStyle, hasLayerStyle, styleChanges, type CopiedStyle } from "./lib/styleClipboard";
import { ClipboardUnavailable, fetchPicture, pastedName, picturesFromPaste, readClipboardPictures, type ClipboardPictures } from "./lib/clipboardImages";
import { guardStrayFileDrops } from "./lib/fileDropGuard";
import { sameSettings } from "./lib/sameSettings";
import { useToasts } from "./components/useToasts";
import type { ToastTone } from "./lib/toasts";
import { isContentsDesign, sourceOfElement } from "./lib/smartObjects";
import { ensureSmartRenders } from "./lib/smartRender";
import type { MemoryTab } from "./lib/memory";
import { editorBytes, formatBytes } from "./lib/memory";
import type { TipAction } from "./lib/memoryTips";
import { buildTips } from "./lib/memoryTips";
import { useMemoryChecks } from "./lib/useMemoryChecks";
import { ScratchStore } from "./lib/scratch/store";
import { useScratch } from "./lib/scratch/useScratch";
import type { PresetChoice } from "./components/NewProjectDialog";
import { ownProjects, useHomePrefs, useSavedPresets } from "./lib/home";
import type { ProjectsLoad } from "./lib/home";
import type { LabelDesign } from "./types";
import type { PathOp, ShapeKind, Slice, VectorPath } from "./types";
import type { MenuEntry } from "./components/Menu";
import { releaseFromPath, typeOnPathPatch, typePathAt, usePaths } from "./lib/paths/usePaths";
import type { PathTarget } from "./lib/paths/targets";
import { nextPathName, readTarget, sameTarget } from "./lib/paths/targets";
import { pathToSelection, selectionToPath } from "./lib/paths/region";
import { rasterizeVectorMask as rasterizeVectorMaskOf, strokePathPixels } from "./lib/paths/paint";
import type { PresetKind } from "./lib/presets/library";
import { useFill } from "./lib/fill/useFill";
import { selectionCoverage } from "./lib/fill/engine";
import type { RetouchBegin } from "./components/Retouch";
import type { FillContents, FillSettings } from "./lib/fill/settings";
import FillDialog, { DefinePatternDialog } from "./components/FillDialog";
import type { EdgeMap } from "./lib/paths/edges";
import { edgeMap } from "./lib/paths/edges";
import { arrangeComponents, componentKeys, componentsOf, deleteAnchors, deleteComponents, parseKey, setOps, toCorner, toSmooth, updatePoint } from "./lib/paths/edit";
import type { CanvasPaths } from "./components/PathTools";
import PathsPanel from "./components/PathsPanel";
import ChannelsPanel, { ChannelFilters } from "./components/ChannelsPanel";
import TimelinePanel from "./components/TimelinePanel";
import SpellingPanel from "./components/SpellingPanel";
import SpotInksPanel from "./components/SpotInksPanel";
import StylesPanel from "./components/StylesPanel";
import GlyphsPanel from "./components/GlyphsPanel";
import { TypeStylesContext } from "./components/typeStylesContext";
import type { TypeStylesApi } from "./components/typeStylesContext";
import type { StyleKey, StyleKind } from "./lib/type/styles";
import {
  addStyle,
  applyStyle,
  clearOverrides,
  duplicateStyle,
  moveStyle,
  newStyle,
  overridesByKind,
  propsFrom,
  redefineFrom,
  removeStyle,
  resolvedParagraph,
  stylesOf,
  withTextStyles,
} from "./lib/type/styles";
import { caretFor, insertAtCaret, restoreCaret } from "./lib/glyphs/caret";
import { rememberGlyph } from "./lib/glyphs/sets";
import AssetsPanel from "./components/AssetsPanel";
import type { AssetLinkInfo } from "./components/SmartObjectPanel";
import { LibraryFullError, addAsset, addSwatches, updateAssetContent, useAssetLibrary } from "./lib/assets/library";
import type { Asset, Placement } from "./lib/assets/model";
import { colorOfLayer, contentFromLayers, contentOfSource, isPlainInstance, linkStatus, placeAsset, relinkSource, syncDesign, unlinkSource, withColor } from "./lib/assets/model";
import type { PaletteTab } from "./components/PaletteDialog";
import { paletteStart } from "./lib/color/palette";
import { designFrom, importSummary, isSvgFile, layersFrom, readSvgFile } from "./lib/vector/svgFiles";
import { canUnderline, useSpellingHighlights } from "./components/spellingHighlights";
import { useSpelling } from "./lib/spelling/useSpelling";
import type { SpellIssue } from "./lib/spelling/text";
import { languageLabel, replaceIssue } from "./lib/spelling/text";
import { useAnimation } from "./lib/animation/useAnimation";
import type { GifSettings } from "./lib/animation/export";
import { withActivity } from "./lib/jobs/activity";
import type { ContentAwarePreview } from "./lib/contentAwareScale/useContentAwareScale";
import { useContentAwareScale } from "./lib/contentAwareScale/useContentAwareScale";
import type { ContentAwareSettings } from "./lib/contentAwareScale/settings";
import { contentAwareProblem, withPreviewPixels } from "./lib/contentAwareScale/settings";
import { applyContentAwareScale } from "./lib/contentAwareScale/apply";
import { isCancelled } from "./lib/jobs/cancel";
import { useChannels } from "./lib/channels/useChannels";
import type { ChannelSource } from "./lib/channels/useChannels";
import { COLOR_CHANNEL_NAMES, colorRestriction, nextChannelName, viewFilterCss } from "./lib/channels/channels";
import { channelStandIn, holdToChannels } from "./lib/channels/paint";
import { useCanvasCropSession } from "./lib/crop/useCanvasCrop";
import type { ImageSizePlan } from "./lib/imageSize/model";
import { applyImageSize } from "./lib/imageSize/apply";
import type { ImageSizeResult } from "./lib/imageSize/apply";
import { newBarcodeFields, symbologyDef } from "./lib/barcode";
import { checkRun } from "./lib/barcode/run";
import { pictureReason, pictureWarning } from "./lib/barcode/print";
import CharacterPanel from "./components/CharacterPanel";
import Navigator from "./components/Navigator";
import InfoPanel from "./components/InfoPanel";
import { clampZoom, nextZoomStep } from "./lib/zoom";
import HistoryPanel from "./components/HistoryPanel";
import { MakeSelectionDialog, MakeWorkPathDialog, PathNameDialog, StrokePathDialog } from "./components/PathDialogs";
import { DielineDialog } from "./components/DielineDialog";
import { addDieline, bleedOverrun, dielineProblems, dielinesOf, isDieline, nextDieline, nextDielinePathName, setDieline } from "./lib/dieline/model";
import { rectPath } from "./lib/vector/scene";
import type { StrokePathOptions } from "./components/PathDialogs";
import { featherSelection } from "./lib/selection/morph";
import type { SelectionMode } from "./lib/selection/mask";
import { boundsToMm, selectionBounds, withData } from "./lib/selection/mask";
import { isPathTool, isToningTool, TONING_TOOLS } from "./lib/tools";
import type { Rgba } from "./lib/selection/wand";
import { byCodeUnit } from "./lib/sort";

/** The tools that put pixels down: what the Channels panel's target decides the destination of. */
const PAINT_TOOLS: ToolId[] = ["brush", "eraser", "clone-stamp", "spot-heal", ...TONING_TOOLS, "gradient", "paint-bucket"];
/** The brush-tip tools that can work on a layer's mask as well as its pixels. */
const MASK_BRUSH_TOOLS: ToolId[] = ["brush", "eraser", "clone-stamp", "spot-heal", ...TONING_TOOLS];
/** The tools that paint at the brush's opacity: with one in hand, the number keys set that, not the layer's. */
const BRUSH_OPACITY_TOOLS: ToolId[] = ["brush", "eraser", "clone-stamp", "spot-heal"];

const shapeLabel = (kind: Parameters<typeof shapeDef>[0]) => shapeDef(kind).label;
import { stepBrushSize } from "./lib/brush";
import type { BrushSettings } from "./lib/brush";
import {
  buildCanvasMenu,
  buildLayerMenu,
  buildMaskMenu,
  buildMenuBar,
  buildToolMenu,
  buildTransformMenu,
  layerPickerItems,
  newDesignItems,
} from "./lib/menus";
import { setLocale, tr, trRich, useLocale } from "./i18n";



const isTypingTarget = (target: EventTarget | null) => {
  const el = target as HTMLElement | null;
  return !!el && (/^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName) || el.isContentEditable);
};

/** Adjustments with nothing to set: adding one is all there is to it, so no settings window opens. */
const NO_SETTINGS: ReadonlySet<AdjustmentKind> = new Set(["invert", "desaturate", "equalize"]);

function App({ autosaveDisk }: { /** Where autosaves go; left out, the build's own (browser storage, or files on desktop). */ autosaveDisk?: AutosaveDisk | null } = {}) {
  // The language on screen: when it changes, the editor is drawn again, and everything under it with it.
  useLocale();
  /** Where old undo steps go to free memory; configured from the workspace below. */
  const [scratchStore] = useState(() => new ScratchStore());
  const designs = useDesigns(scratchStore);
  const {
    state,
    activeDesign,
    selected,
    selectedIds,
    selectedGroup,
    layerState,
    groupSelection,
    ungroupSelection,
    addAutoLayoutTo,
    removeAutoLayoutFrom,
    patchLayout,
    patchLayoutItem,
    pinLayoutItem,
    addFrameBackground,
    patchGroup,
    moveLayers,
    updateEffects,
    convertSelectionToSmartObject,
    smartObjectViaCopy,
    smartObjectToLayers,
    replaceSmartSource,
    updateElement,
    replaceElement,
    openSmartContents,
    closeSmartContents,
    setSelectedId,
    selectElement,
    setSelection,
    selectAll,
    patchDesign,
    editDesigns,
    updateDesign,
    setGuides,
    setAnnotations,
    patchElement,
    patchElements,
    patchElementAndDesign,
    addElement,
    deleteElement,
    deleteElements,
    duplicateElement,
    duplicateElements,
    reorderElement,
    arrangeElements,
    toggleVisible,
    setVisibility,
    soloVisible,
    selectDesign,
    reshapeDesigns,
    addDesign,
    duplicateDesign,
    deleteDesign,
    setPrint,
    addFont,
    editDocument,
    removeFont,
    importDesigns,
    exportJson,
    undo,
    redo,
    canUndo,
    canRedo,
    saveFailed,
    historyMemory,
    clearHistory,
    batch,
  } = designs;

  const fontsReady = useFontsReady(activeDesign);

  // Re-measured once fonts are ready, so a just-uploaded family is not
  // reported missing while its file is still decoding.
  // Keyed on what the check reads (families and layer names), so moving or
  // restyling a layer does not measure text again.
  const fontKey = fontSignature(activeDesign);
  const missingFonts = useMemo(
    () => (fontsReady ? findMissingFonts(activeDesign) : []),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [fontKey, fontsReady]
  );

  const theme = useTheme();
  const { prefs: ws, update: updateWs, patchPanel, revealPanel, togglePanel, movePanel, dropPanel, dropGroup, resetWorkspace, modeless } =
    useWorkspace();
  /** Window ▸ Workspace: the presets and saved panel arrangements. */
  const workspaces = useSavedWorkspaces(ws, updateWs);
  /** The mode the editor is arranged for: its tools, menus and panels (see lib/modes). */
  const mode = ws.mode;
  // A workspace from before modes (or none at all): into the first mode, laid out for it. The panels
  // as they were are kept for All tools, which brings them back.
  useEffect(() => {
    if (modeless) updateWs((p) => switchMode(p, DEFAULT_MODE));
    // Once, as the editor opens.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  // Colour management: the print condition proofed against, and whether a colour prints under it.
  const setColorPrefs = useCallback((patch: Partial<ColorPrefs>) => updateWs((p) => ({ color: { ...p.color, ...patch } })), [updateWs]);
  const color = useColorManagement(ws.color, setColorPrefs);
  const colorManaged = ws.color.proof || ws.color.gamutWarning || ws.color.vision !== "normal";
  /** View ▸ Color Vision: the simulation the canvas shows, null for normal vision. */
  const visionSim = useMemo(() => simFor(ws.color.vision, ws.color.visionSeverity / 100), [ws.color.vision, ws.color.visionSeverity]);
  /**
   * While proofing, the colour vision check compares colours as they print:
   * a press that brings two colours together is part of the problem. Media
   * relative — the paper's tint shifts every colour alike.
   */
  const printedColor = useMemo(() => {
    if (!ws.color.proof) return null;
    const { condition, settings } = color;
    const seen = new Map<string, string>();
    const fn = (hex: string) => {
      let out = seen.get(hex);
      if (out === undefined) {
        const rgb = parseHex(hex);
        out = rgb ? toHex(proofColor(condition, { ...settings, paper: false }, rgb).rgb) : hex;
        seen.set(hex, out);
      }
      return out;
    };
    return { fn, key: `${condition.id}|${settings.intent}|${settings.blackPoint}`, name: condition.name };
  }, [ws.color.proof, color]);

  /* ---------- Home screen ---------- */
  const home = useHomePrefs();
  const savedPresets = useSavedPresets();
  /** The landing page, or the editor. Home opens first unless switched off in Home settings. */
  const [view, setView] = useState<"home" | "editor">(() => (home.prefs.showOnStartup ? "home" : "editor"));
  const viewRef = useRef(view);
  viewRef.current = view;
  /** The New project dialog, and the preset it opened on. */
  const [newProject, setNewProject] = useState<{ initial?: PresetChoice } | null>(null);
  const [homeSettings, setHomeSettings] = useState(false);
  // Menus show the user's shortcuts, so they rebuild when the keymap changes (here or in another tab).
  const keymap = useKeymap();
  const helpPrefs = useHelpPrefs();
  /** The tour running now: the whole of it, or the one area the help index's "Show me" asked for. */
  const [tour, setTour] = useState<TourStep[] | null>(null);
  /** The first-run offer of the tour. Shown once, the first time a new user reaches the editor. */
  const [tourInvite, setTourInvite] = useState(false);

  const [tool, setToolState] = useState<ToolId>("move");
  const [spaceHeld, setSpaceHeld] = useState(false);
  // 0 means "fit the label to the work area".
  const [zoom, setZoom] = useState(0);
  const [fitScale, setFitScale] = useState(1);
  const [zoomOutMode, setZoomOutMode] = useState(false);
  const [showGrid, setShowGrid] = useState(false);
  const [snap, setSnap] = useState(false);
  const toasts = useToasts();
  const [printing, setPrinting] = useState(false);
  /** This print carries the annotations (File ▸ Print with annotations…). Off for every other print. */
  const [printMarks, setPrintMarks] = useState(false);
  /** The measurement, count marker or note picked with its tool. */
  const [annotationPick, setAnnotationPick] = useState<AnnotationRef | null>(null);
  /** The slice picked with the Slice tool. */
  const [slicePick, setSlicePick] = useState<string | null>(null);
  const [contextMenu, setContextMenu] = useState<ContextMenuState | null>(null);
  const [dialog, setDialog] = useState<
    | "appearance"
    | "shortcuts"
    | "help"
    | "presets"
    | { kind: "presets"; show: PresetKind }
    | "describe"
    | { kind: "modify"; modify: ModifyKind }
    | { kind: "expand"; id: string }
    | { kind: "layerStyle"; id: string; page?: LayerStylePage }
    | { kind: "newGuide"; editId?: string }
    | "guideLayout"
    | "guideOptions"
    | "batch"
    | "gifExport"
    | "imageSize"
    | "canvasSize"
    | "dataMerge"
    | "extensions"
    | { kind: "extensionCommand"; command: OfferedCommand }
    | { kind: "account"; mode: AccountMode }
    | "sharedProjects"
    | "share"
    | { kind: "artboard"; mode: "new" | "options" }
    | { kind: "panorama"; initial: PhotoSource[] }
    | { kind: "focusStack"; initial: PhotoSource[] }
    | { kind: "skyReplacement"; photoId: string }
    | "autosave"
    | "proofSetup"
    | "separations"
    | "duotone"
    | { kind: "textStyle"; styleKind: StyleKind; id: string }
    | { kind: "export"; job: ExportJob; source?: ExportSource }
    | { kind: "makeSelection"; target: PathTarget }
    | { kind: "fillPath"; target: PathTarget }
    | { kind: "fill"; contents?: FillContents }
    | { kind: "filterGraph"; id: string }
    | { kind: "imageTrace"; id: string }
    | "definePattern"
    | "patternMaker"
    | { kind: "palette"; tab: PaletteTab }
    | "motionExport"
    | { kind: "strokePath"; target: PathTarget }
    | "makeWorkPath"
    | { kind: "pathName"; id: string; title: string; initial: string }
    /** Dieline options, for the path of this id. */
    | { kind: "dieline"; id: string }
    | { kind: "channelName"; title: string; initial: string; rename?: string }
    | "newWorkspace"
    | "manageWorkspaces"
    | null
  >(null);
  /** Guides an open guide dialog is previewing on the canvas. */
  const [guidePreview, setGuidePreview] = useState<Guide[] | null>(null);
  /** What the open Layer Style dialog is showing on the canvas, before OK. */
  const [stylePreview, setStylePreview] = useState<{ id: string; draft: LayerStyleDraft } | null>(null);
  /**
   * The Gradient window, when open. `fresh`: the gradient fill layer it was
   * opened to make (Cancel takes it away again). `tool`: the tool to go back
   * to when it closes.
   */
  const [gradientWindow, setGradientWindow] = useState<{ fresh: string | null; tool: ToolId | null } | null>(null);
  /** The fill or adjustment layer just made whose settings window is open (Cancel takes the layer away again). */
  const [adjustmentDialog, setAdjustmentDialog] = useState<string | null>(null);
  /** The tool each family slot (marquees, lassos, selection tools) shows. */
  const [familyTools, setFamilyTools] = useState<Record<string, ToolId>>(() =>
    Object.fromEntries(TOOL_FAMILIES.map((f) => [f.id, f.tools[0]]))
  );
  /** The layer whose mask (rather than pixels) the brush paints on. */
  const [maskTarget, setMaskTarget] = useState<string | null>(null);
  const [crop, setCrop] = useState<CropSession | null>(null);
  const [cropRatioKey, setCropRatioKey] = useState("free");
  const [focusContentNonce, setFocusContentNonce] = useState(0);
  /** The running Free Transform (Ctrl+T), if any. */
  const [transform, setTransform] = useState<TransformSession | null>(null);
  /** Content-Aware Scale being applied: its last preview stays on the canvas until the carved pixels are in. */
  const [casApplying, setCasApplying] = useState<{ session: TransformSession; preview: ContentAwarePreview | null } | null>(null);

  const importRef = useRef<HTMLInputElement>(null);
  const placeRef = useRef<HTMLInputElement>(null);
  const projectRef = useRef<HTMLInputElement>(null);
  /** When set, the next placed file replaces this image layer's source. */
  const replaceTarget = useRef<string | null>(null);
  const viewportRef = useRef<HTMLDivElement>(null);

  const effectiveTool: ToolId = spaceHeld ? "hand" : tool;
  const scale = zoom === 0 ? fitScale : zoom;
  const selectedCount = selectedIds.length;

  /** While an action plays, messages are collected for its report instead of flashing past. */
  const playbackRef = useRef<{ notes: { tone: "info" | "error"; message: string }[] } | null>(null);
  const showToast = toasts.show;
  /** Say how something went, as a toast (components/Toasts.tsx): they stack, and leave on their own. */
  const notify = useCallback(
    (tone: ToastTone, message: string) => {
      if (playbackRef.current) {
        playbackRef.current.notes.push({ tone: tone === "error" ? "error" : "info", message });
        return;
      }
      showToast(tone, message);
    },
    [showToast]
  );

  /* ---------------------------------------------------------------------
   * Find and Replace, and linked layers
   * ------------------------------------------------------------------ */

  /** Find and Replace is a floating window, not a modal: the canvas stays live beside it. */
  const [findOpen, setFindOpen] = useState(false);
  /** The layer marked on the canvas: Find and Replace's current match… */
  const [findMark, setFindMark] = useState<{ designId: string; elementId: string } | null>(null);
  /** …or, for a moment, a linked layer just gone to. */
  const [linkMark, setLinkMark] = useState<{ designId: string; elementId: string } | null>(null);
  const linkMarkTimer = useRef<number | undefined>(undefined);
  useEffect(() => () => window.clearTimeout(linkMarkTimer.current), []);
  const linkPrefs = useLinkPrefs();
  const linkCounts = useMemo(() => countLinks(state.designs), [state.designs]);

  /* ---------------------------------------------------------------------
   * AI, pixel selection and generative editing
   * ------------------------------------------------------------------ */

  const ai = useAi(ws.ai);
  const aiModels = useModelManager(ai);
  const [modelsOpen, setModelsOpen] = useState(false);
  const setAiPrefs = (patch: Partial<typeof ws.ai>) => updateWs((p) => ({ ai: { ...p.ai, ...patch } }));
  const sel = useSelection({
    design: activeDesign,
    layer: selectedCount === 1 ? selected : null,
    prefs: ws.toolDefaults.select,
    ai,
    previewNumber: state.print.startNumber,
    notify,
    store: designs.selections,
    commit: designs.setSelectionOf,
    asCommand: designs.asCommand,
  });
  const infoOpen = ws.panels.info.visible;
  /** The pixel selection's bounds on the label, mm, for the Info panel. */
  const selectionBox = useMemo(() => {
    // Finding them reads every pixel of the selection: only while the panel is open.
    const bounds = infoOpen && sel.hasSelection && sel.selection ? selectionBounds(sel.selection, 8) : null;
    return bounds ? boundsToMm(sel.size, bounds) : null;
  }, [infoOpen, sel.hasSelection, sel.selection, sel.size]);
  /* ---------- channels: what is shown, what edits land on, saved selections ---------- */
  const channels = useChannels({
    design: activeDesign,
    size: sel.size,
    selection: sel.hasSelection ? sel.selection : null,
    applySelection: sel.apply,
    updateDesign,
    previewNumber: state.print.startNumber,
    notify,
  });
  /* ---------- timeline: the frames of a frame animation, and playing them on the canvas ---------- */
  const animation = useAnimation({ design: activeDesign, updateDesign });
  /* ---------- Motion mode: the keyframe timeline, its playhead and its commands ---------- */
  const motion = useMotion({ design: activeDesign, updateDesign });
  const motionMode = mode === "motion";
  const motionClock = motion.clock;
  // Leaving the mode stops the preview.
  useEffect(() => {
    if (!motionMode) motionClock.pause();
  }, [motionMode, motionClock]);
  /** The pictures the project uses, for Motion's project area. */
  const motionMedia = useMemo(() => (motionMode ? projectMedia(state.designs) : []), [motionMode, state.designs]);
  /** Put a picture already in the project on the composition, as a new layer in the middle of it. */
  const addMotionMedia = (item: MediaItem) => {
    const from = state.designs.flatMap((d) => d.elements).find((e) => (e.type === "image" || e.type === "raster") && e.src === item.src);
    if (!from || (from.type !== "image" && from.type !== "raster")) return;
    const k = Math.min(1, (activeDesign.width * 0.8) / Math.max(from.width, 1e-6), (activeDesign.height * 0.8) / Math.max(from.height, 1e-6));
    const box = { width: from.width * k, height: from.height * k, x: (activeDesign.width - from.width * k) / 2, y: (activeDesign.height - from.height * k) / 2, rotation: 0, visible: true };
    const own = from.type === "image" ? { src: from.src, fit: from.fit, ...(from.crop ? { crop: from.crop } : {}) } : { src: from.src, pxWidth: from.pxWidth, pxHeight: from.pxHeight };
    if (!addElement(from.type, { name: from.name, ...own, ...box } as Partial<LabelElement>)) notify("error", tr("app.thisDesignHasReachedItsLayer"));
  };

  /* ---------- spell check: the words of the type layers ---------- */
  /** Select a layer the walk through the misspelled words has moved to, and scroll its words into view. */
  const showSpellLayer = useCallback(
    (id: string) => {
      setSelection([id]);
      requestAnimationFrame(() => {
        const node = viewportRef.current?.querySelector(`[data-label-surface] [data-text-layer="${CSS.escape ? CSS.escape(id) : id}"]`);
        node?.scrollIntoView?.({ block: "nearest", inline: "nearest" });
      });
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps -- setSelection and the ref are stable
    []
  );
  const spelling = useSpelling({ design: activeDesign, selectedId: selectedIds.length === 1 ? selectedIds[0] : null, updateDesign, showLayer: showSpellLayer, notify });
  const spellingIssueAt = useSpellingHighlights(viewportRef, activeDesign, spelling.issues, spelling.current, spelling.settings.enabled);
  /** Edit ▸ Check spelling…: the Spelling panel, from the first word it doesn't know. */
  const checkSpelling = () => {
    revealPanel("spelling");
    if (spelling.settings.enabled) spelling.start();
  };
  /** Right-click on an underlined word: its suggestions, Ignore and Add to dictionary. */
  const spellingMenu = async (event: { clientX: number; clientY: number }, issue: SpellIssue) => {
    const suggestions = await spelling.suggest(issue).catch(() => [] as string[]);
    const items: ContextMenuState["items"] = [
      { kind: "heading", label: tr("app.spellingLanguage", { language: languageLabel(spelling.settings.language) }) },
      ...(suggestions.length
        ? suggestions.map((s) => ({
            label: s,
            onSelect: () => {
              spelling.goTo(issue);
              updateDesign((d) => replaceIssue(d, issue, s) ?? d, `spell-change:${Date.now()}`, tr("app.changeSpelling"));
            },
          }))
        : [{ label: tr("app.noSuggestions"), disabled: true, onSelect: () => {} }]),
      { kind: "separator" },
      { label: tr("app.ignoreInThisDesign"), onSelect: () => spelling.ignore(issue) },
      { label: tr("app.addToDictionary"), onSelect: () => spelling.addToDictionary(issue) },
      { kind: "separator" },
      {
        label: tr("app.spellingPanel"),
        onSelect: () => {
          revealPanel("spelling");
          spelling.goTo(issue);
        },
      },
    ];
    setContextMenu({ x: event.clientX, y: event.clientY, items, label: tr("app.spelling") });
  };
  const poseFrame = animation.pose;
  /** The colour channels edits are held to (painting in Red alone, say), or null for all of them. */
  const heldChannels = colorRestriction(channels.view);
  const heldNames = heldChannels?.map((c) => COLOR_CHANNEL_NAMES[c]).join(" and ") ?? "";

  /* ---------- the Crop tool on the canvas ---------- */
  const cropTool = useCanvasCropSession({
    // An image layer being cropped (Layer ▸ Crop image layer) takes the tool for itself.
    active: tool === "crop" && !crop && !transform && view === "editor",
    design: activeDesign,
    settings: ws.toolDefaults.crop,
    setSettings: (patch) => updateWs((p) => ({ toolDefaults: { ...p.toolDefaults, crop: { ...p.toolDefaults.crop, ...patch } } })),
    selection: sel.hasSelection ? sel.selection : null,
    setSelection: sel.setSelection,
    // A crop moves every layer; linked layers on other designs stay where they are.
    replaceDesign: (next, label) => void editDesigns((d) => (d.id === next.id ? next : d), `crop:${Date.now()}`, label, { sync: false }),
    batch,
    previewNumber: state.print.startNumber,
    notify,
  });
  /** What the canvas shows: the label, or — being cropped — everything there is to crop. */
  const fitWidth = cropTool.canvas ? cropTool.stage.width : activeDesign.width;
  const fitHeight = cropTool.canvas ? cropTool.stage.height : activeDesign.height;

  const gen = useGenerative({
    design: activeDesign,
    layer: selectedCount === 1 ? selected : null,
    selection: sel.hasSelection ? sel.selection : null,
    ai,
    prefs: ws.ai,
    previewNumber: state.print.startNumber,
    addElement: (type, overrides) => addElement(type, overrides),
    patchElement,
    batch,
    notify,
  });

  /* ---------- memory and scratch disks ---------- */

  const scratch = useScratch(scratchStore, ws.scratch, ai.status === "online", ws.ai.endpoint);
  useEffect(() => scratchStore.onError((message) => notify("error", message)), [scratchStore, notify]);
  // The extensions that were on last time start in their sandboxes; what the manager has to say (one it switched off) is shown.
  useEffect(() => {
    void initExtensions();
    return onExtensionNotice((notice) => notify(notice.tone, notice.message));
  }, [notify]);

  /* ---------- compare: the label as it was beside (or instead of) the label as it is ---------- */
  const compare = useCompare({ design: activeDesign, designs: state.designs, selectedIds, layerState, history: designs.history, designAt: designs.designAt });
  /** Open another project: what "as opened" means starts over with it. */
  const { forgetOriginals } = compare;
  const loadDesigns = designs.loadProject;
  const loadProject = useCallback<typeof loadDesigns>(
    (...args) => {
      forgetOriginals();
      return loadDesigns(...args);
    },
    [forgetOriginals, loadDesigns]
  );

  // Collaboration: the account, and the shared project open (if any) in place of this person's own work.
  const collabEditor = useMemo(
    () => ({ liveApp: designs.liveApp, loadProject: designs.loadProject, applyRemote: designs.applyRemote, setEditGuard: designs.setEditGuard, setPersisting: designs.setPersisting }),
    [designs.liveApp, designs.loadProject, designs.applyRemote, designs.setEditGuard, designs.setPersisting]
  );
  const collab = useCollab({
    editor: collabEditor,
    state,
    activeDesign,
    selectedIds,
    tool,
    notify,
    onOpened: () => {
      setView("editor");
      revealPanel("collab");
    },
    onNeedSignIn: () => setDialog({ kind: "account", mode: "signIn" }),
  });
  const collabLive = collab.live;
  /** The comment open on the canvas, and one being written. */
  const [openThread, setOpenThread] = useState<string | null>(null);
  const [commentDraft, setCommentDraft] = useState<CommentDraft | null>(null);
  useEffect(() => {
    if (!collabLive) {
      setOpenThread(null);
      setCommentDraft(null);
    }
  }, [collabLive]);

  // Autosave and recovery: the project, written by itself to browser storage (or to files, on desktop).
  const [disk] = useState(() => (autosaveDisk !== undefined ? autosaveDisk : defaultAutosaveDisk()));
  const autosave = useAutosave({
    disk,
    // A shared project lives on the collaboration server: nothing of it is autosaved here.
    prefs: collabLive ? { ...ws.autosave, enabled: false } : ws.autosave,
    state,
    selections: designs.selections,
    revision: designs.revision,
    loadProject,
    isUntouched: designs.isUntouched,
    // A copy in this browser that could not be read is no copy: the newest autosave opens in its place.
    hadLocal: designs.hadLocal && !designs.loadProblem,
    notify,
  });

  /* ---------- Home: where reading the saved projects stands ---------- */

  /** Start-up is given this long to read the autosave before Home stops waiting for it and shows what there is. */
  const [bootWait, setBootWait] = useState({ attempt: 0, over: false });
  useEffect(() => {
    const timer = window.setTimeout(() => setBootWait((w) => ({ ...w, over: true })), 8000);
    return () => window.clearTimeout(timer);
  }, [bootWait.attempt]);
  const noProjectsYet = ownProjects(documentHeads(state.designs.filter((d) => !isContentsDesign(d)))).length === 0;
  const projectsLoad: ProjectsLoad =
    // Nothing of the user's to show yet, and the autosave — which may hold it all — is still being read.
    noProjectsYet && !autosave.ready && !bootWait.over
      ? { state: "loading" }
      : designs.loadProblem
        ? { state: "error", reason: designs.loadProblem.reason }
        : autosave.readError
          ? { state: "error", reason: "autosave", detail: autosave.readError }
          : { state: "ready" };
  /** Home ▸ Try again: read this browser's copy again if it was blocked, and the autosave if that failed. */
  const retryProjects = () => {
    setBootWait((w) => ({ attempt: w.attempt + 1, over: false }));
    const blocked = designs.loadProblem?.reason === "blocked";
    const opened = blocked && designs.retryLoad();
    if (autosave.readError) autosave.retry();
    else if (blocked && !opened) notify("error", tr("app.storageIsStillBlocked"));
  };
  const damagedCopy = designs.loadProblem?.raw;
  const [memoryTab, setMemoryTab] = useState<MemoryTab | null>(null);
  const memory = useMemoryChecks({
    designs: state.designs,
    activeId: state.activeId,
    history: historyMemory,
    variations: gen.variations,
    saveFailed,
    scratchUsage: () => scratchStore.usage(),
    server: ai.status === "online" ? scratch.api.system : null,
  });
  /** Open the Memory dialog: every opening is a fresh check. */
  const openMemory = (tab: MemoryTab) => {
    setMemoryTab(tab);
    void memory.check();
  };
  /** Re-measure once React has applied whatever an action just changed. */
  const recheckMemory = () => window.setTimeout(() => void memory.check(), 0);
  const purgeHistory = () => {
    clearHistory();
    notify("info", tr("app.undoHistoryCleared"));
  };
  const undoLabel = designs.history.items[designs.history.cursor]?.label;
  const redoLabel = designs.history.items[designs.history.cursor + 1]?.label;
  // An artboard is told from its siblings by its own name: "Jar – Back".
  const designNames = useMemo(() => Object.fromEntries(state.designs.map((d) => [d.id, artboardTitle(d)])), [state.designs]);
  const runMemoryAction = async (kind: TipAction) => {
    if (kind === "scratchSettings") return setMemoryTab("scratch");
    if (kind === "clearHistory") purgeHistory();
    if (kind === "clearAlternatives") {
      gen.clearAlternatives();
      notify("info", tr("app.clearedTheUnusedAiResultsThe"));
    }
    if (kind === "unloadModels") {
      const loaded = memory.current?.server?.loadedModels ?? [];
      const results = await Promise.allSettled(loaded.map((m) => scratch.api.unloadModel(m.id)));
      const failed = results.filter((r) => r.status === "rejected").length;
      if (failed) notify("error", tr("app.couldntUnloadFailedOfCountModels", { failed, count: loaded.length }));
      else notify("info", tr("app.unloadedCountModelModels", { count: loaded.length }));
      ai.refresh();
    }
    recheckMemory();
  };
  const onScratchDisks = scratch.views.filter((v) => v.enabled);
  const memoryTips = memory.current
    ? buildTips(memory.current, {
        scratchOn: onScratchDisks.length > 0,
        scratchAllFull: onScratchDisks.length > 0 && onScratchDisks.every((v) => v.full),
        keepRecent: ws.scratch.keepRecent,
      })
    : [];

  // Painting on a mask only lasts while that layer is the one selected.
  const maskLayer =
    maskTarget && selected?.id === maskTarget && selectedCount === 1 && selected.mask ? selected : null;
  useEffect(() => {
    if (maskTarget && !maskLayer) setMaskTarget(null);
  }, [maskTarget, maskLayer]);

  /* ---------- paths: the Pen tools, the Paths panel, vector masks ---------- */

  const paths = usePaths({
    design: activeDesign,
    selected: selectedCount === 1 ? selected : null,
    updateDesign,
    addElement: (type, overrides) => addElement(type, overrides),
    selectLayer: setSelectedId,
    shapeDefaults: ws.toolDefaults.shape,
    pen: ws.toolDefaults.pen,
    notify,
  });

  /* ---------------------------------------------------------------------
   * Zoom & viewport
   * ------------------------------------------------------------------ */

  // Recompute "fit" whenever the work area or the label size changes, so the
  // whole label stays visible at any window size.
  useEffect(() => {
    const node = viewportRef.current;
    if (!node) return;
    const recompute = () => {
      const pad = 96;
      const w = (node.clientWidth - pad) / (fitWidth * PX_PER_MM);
      const h = (node.clientHeight - pad) / (fitHeight * PX_PER_MM);
      setFitScale(Math.max(0.1, Math.min(w, h, 2)));
    };
    recompute();
    const observer = new ResizeObserver(recompute);
    observer.observe(node);
    return () => observer.disconnect();
    // Motion mode mounts the work area somewhere else, so it is a new node to watch.
  }, [fitWidth, fitHeight, view, motionMode]);

  /** The label point under the cursor, kept there across a zoom change. */
  const zoomAnchor = useRef<{ mmX: number; mmY: number; clientX: number; clientY: number } | null>(null);
  const scaleRef = useRef(scale);
  scaleRef.current = scale;

  /**
   * Zoom to `next`, keeping the label point at (atX, atY) where it is.
   * Without a point — a menu, a key, a typed percentage, the Navigator's
   * slider — the middle of the work area stays put, so zooming never loses
   * the spot being looked at.
   */
  const zoomTo = useCallback((next: number, atX?: number, atY?: number) => {
    const target = clampZoom(next);
    const viewport = viewportRef.current;
    const surface = viewport?.querySelector("[data-label-surface]");
    let clientX = atX;
    let clientY = atY;
    if (viewport && (clientX === undefined || clientY === undefined)) {
      const box = viewport.getBoundingClientRect();
      clientX = box.left + viewport.clientLeft + (viewport.clientWidth || box.width) / 2;
      clientY = box.top + viewport.clientTop + (viewport.clientHeight || box.height) / 2;
    }
    if (surface && clientX !== undefined && clientY !== undefined && !zoomAnchor.current) {
      const rect = surface.getBoundingClientRect();
      const s = scaleRef.current;
      zoomAnchor.current = {
        mmX: (clientX - rect.left) / (PX_PER_MM * s),
        mmY: (clientY - rect.top) / (PX_PER_MM * s),
        clientX,
        clientY,
      };
    }
    scaleRef.current = target;
    setZoom(target);
  }, []);

  useLayoutEffect(() => {
    const anchor = zoomAnchor.current;
    zoomAnchor.current = null;
    const viewport = viewportRef.current;
    const surface = viewport?.querySelector("[data-label-surface]");
    if (!anchor || !viewport || !surface) return;
    const rect = surface.getBoundingClientRect();
    viewport.scrollLeft += rect.left - (anchor.clientX - anchor.mmX * PX_PER_MM * scale);
    viewport.scrollTop += rect.top - (anchor.clientY - anchor.mmY * PX_PER_MM * scale);
  }, [scale]);

  const stepZoom = useCallback(
    (direction: 1 | -1, clientX?: number, clientY?: number) => {
      const next = nextZoomStep(scaleRef.current, direction);
      if (next) zoomTo(next, clientX, clientY);
    },
    [zoomTo]
  );

  const zoomBy = useCallback(
    (factor: number, clientX: number, clientY: number) => zoomTo(scaleRef.current * factor, clientX, clientY),
    [zoomTo]
  );

  /* ---------------------------------------------------------------------
   * Tabs: which designs are open
   * ------------------------------------------------------------------ */

  const openIds = useMemo(() => {
    const existing = new Set(state.designs.map((d) => d.id));
    let ids = ws.openDesignIds.filter((id) => existing.has(id));
    if (ids.length === 0) ids = state.designs.map((d) => d.id);
    if (!ids.includes(activeDesign.id)) ids = [...ids, activeDesign.id];
    return ids;
  }, [ws.openDesignIds, state.designs, activeDesign.id]);

  useEffect(() => {
    if (openIds.join() !== ws.openDesignIds.join()) updateWs({ openDesignIds: openIds });
  }, [openIds, ws.openDesignIds, updateWs]);

  /** The artboards of the document on screen: the design itself, when it stands alone. */
  const artboards = useMemo(() => artboardsOf(state.designs, activeDesign), [state.designs, activeDesign]);
  /** The artboard last shown of each document: the one its tab comes back to. */
  const lastArtboard = useRef(new Map<string, string>());
  lastArtboard.current.set(documentKey(activeDesign), activeDesign.id);
  /** The artboard a document shows: the one on screen, the one last shown, else the one given. */
  const shownArtboard = (d: LabelDesign): LabelDesign => {
    const key = documentKey(d);
    if (key === documentKey(activeDesign) && !isContentsDesign(activeDesign)) return activeDesign;
    const last = lastArtboard.current.get(key);
    return state.designs.find((x) => x.id === last && documentKey(x) === key) ?? d;
  };

  /** One tab per document, however many of its artboards have been opened. */
  const openTabs = (() => {
    const seen = new Set<string>();
    const tabs: LabelDesign[] = [];
    for (const id of openIds) {
      const d = state.designs.find((x) => x.id === id);
      if (!d || seen.has(documentKey(d))) continue;
      seen.add(documentKey(d));
      tabs.push(shownArtboard(d));
    }
    return tabs;
  })();

  /** A tab waiting on "Close anyway?": closing it would throw away work in progress (lib/unsavedWork.ts). */
  const [closingTab, setClosingTab] = useState<{ id: string; work: UnsavedWork[] } | null>(null);
  const closeTab = (id: string, discard = false) => {
    const closing = state.designs.find((d) => d.id === id);
    // Asked only when the tab really closes, and only when closing it loses something: the design itself always stays saved.
    if (!discard && closing && (closing.smartContentOf || openTabs.length > 1)) {
      const work = unsavedWorkIn(documentKey(closing));
      if (work.length) {
        setClosingTab({ id, work });
        return;
      }
    }
    // A smart object's contents tab: its edits are already on the document.
    if (closing?.smartContentOf) {
      updateWs({ openDesignIds: openIds.filter((x) => x !== id) });
      closeSmartContents(id);
      return;
    }
    if (!closing || openTabs.length <= 1) return;
    // The tab is the document: every artboard of it closes.
    const key = documentKey(closing);
    const at = openTabs.findIndex((t) => documentKey(t) === key);
    const left = openTabs.filter((t) => documentKey(t) !== key);
    updateWs({
      openDesignIds: openIds.filter((x) => {
        const d = state.designs.find((y) => y.id === x);
        return !!d && documentKey(d) !== key;
      }),
    });
    if (key === documentKey(activeDesign)) selectDesign(left[Math.min(Math.max(at, 0), left.length - 1)].id);
  };

  /* ---------------------------------------------------------------------
   * Properties category, per kind of selection
   * ------------------------------------------------------------------ */

  const kind = kindOf(selectedCount, selected, !!selectedGroup);
  const category = resolveCategory(kind, ws.propertiesTab[kind]);
  const setCategory = (next: CategoryId, forKind = kind) =>
    updateWs((p) => ({ propertiesTab: { ...p.propertiesTab, [forKind]: next } }));

  /** Show the Properties panel on a given category. */
  const openProperties = (next?: CategoryId, forKind = kind) => {
    if (next) setCategory(next, forKind);
    revealPanel("properties");
  };

  /* ---------------------------------------------------------------------
   * Crop
   * ------------------------------------------------------------------ */

  const cropElement = crop
    ? (activeDesign.elements.find((e) => e.id === crop.id && e.type === "image") as ImageElement | undefined)
    : undefined;

  // A crop whose image vanished (deleted, undone, other design) just ends.
  useEffect(() => {
    if (crop && !cropElement) setCrop(null);
  }, [crop, cropElement]);

  const commitCrop = useCallback(() => {
    if (!crop || !cropElement) return;
    patchElement(cropElement.id, applyCrop(cropElement, crop.crop) as Partial<LabelElement>, tr("common.crop"));
    setCrop(null);
  }, [crop, cropElement, patchElement]);

  // A crop drawn but not applied: switching away from its design, or leaving the page, drops it.
  useUnsavedWork(() =>
    crop && cropElement && !sameSettings(crop.crop, cropElement.crop ?? NO_CROP)
      ? { what: tr("unsavedWork.cropOfName", { name: cropElement.name }), document: documentKey(activeDesign) }
      : null
  );

  const startCrop = (id: string) => {
    const el = activeDesign.elements.find((e) => e.id === id);
    if (!el || el.type !== "image" || !el.src) {
      notify("info", tr("app.selectAnImageLayerWithA"));
      return;
    }
    if (crop && crop.id !== id) commitCrop();
    setSelectedId(id);
    setToolState("crop");
    setCropRatioKey("free");
    setCrop({ id, crop: el.crop ?? { ...NO_CROP }, ratio: null });
  };

  const setCropRatio = (key: string) => {
    setCropRatioKey(key);
    if (!crop || !cropElement) return;
    const frame = fullFrame(cropElement);
    const ratio = key === "free" ? null : key === "original" ? frame.width / frame.height : Number(key);
    setCrop({
      ...crop,
      ratio,
      crop: ratio ? centredCropForRatio(frame, ratio) : crop.crop,
    });
  };

  /** The Paths panel opens the first time a path tool is picked in a session. */
  const pathsPanelShown = useRef(false);
  /**
   * Arrange the editor for a mode: its panels as it left them, its tools and
   * its menus. A tool the mode doesn't have gives way to the Move tool.
   */
  const changeMode = (next: EditMode) => {
    if (next === mode) return;
    if (!toolInMode(tool, next)) setTool("move");
    updateWs((p) => switchMode(p, next));
  };

  const setTool = (next: ToolId) => {
    if (isPathTool(next) && !pathsPanelShown.current) {
      pathsPanelShown.current = true;
      if (!ws.panels.paths.visible) revealPanel("paths");
    }
    const family = familyOf(next);
    if (family) setFamilyTools((f) => (f[family.id] === next ? f : { ...f, [family.id]: next }));
    if (next === tool) return;
    // Leaving the crop tool keeps the crop, as switching tools does in
    // desktop editors; Esc is the way to throw it away. Free Transform too.
    if (tool === "crop" && crop) commitCrop();
    // A canvas crop is never applied by accident: leaving the tool drops it.
    else if (tool === "crop" && cropTool.changed) {
      cropTool.reset();
      notify("info", tr("app.theCropWasNotAppliedPress"));
    }
    if (transform) commitTransform();
    setToolState(next);
    setContextMenu(null);
    // Picking a tool of the overlay shows the overlay.
    if (isAnnotationTool(next) && !ws.annotations.show) updateWs(() => ({ annotations: { show: true } }));
    if (!isAnnotationTool(next)) setAnnotationPick(null);
    // With a selection, the crop starts round it.
    if (next === "crop" && sel.hasSelection) cropTool.startFromSelection();
  };

  /* ---------------------------------------------------------------------
   * Free Transform (Ctrl+T)
   * ------------------------------------------------------------------ */

  const moveTool = ws.moveTool;
  const setMoveTool = (patch: Partial<MoveToolPrefs>) => updateWs((p) => ({ moveTool: { ...p.moveTool, ...patch } }));
  const selectionKey = `${activeDesign.id}:${selectedIds.join("|")}`;

  /** Write a session's result to the design as one undo step, and end it. */
  const commitTransform = useCallback(
    (session: TransformSession | null = transform) => {
      if (!session) return;
      if (session.contentAware) {
        casCommit.current(session);
        return;
      }
      setTransform(null);
      if (session.designId !== activeDesign.id) return;
      // Layers that vanished meanwhile (deleted, undone) are left alone.
      const live = new Set(activeDesign.elements.map((e) => e.id));
      const patches = Object.fromEntries(Object.entries(transformPatches(session)).filter(([id]) => live.has(id)));
      if (isChanged(session) && Object.keys(patches).length) {
        const label = TRANSFORM_MODES.find((m) => m.value === session.mode)?.label ?? tr("common.freeTransform");
        patchElements(patches, `transform:${Date.now()}`, label);
      }
    },
    [transform, activeDesign, patchElements]
  );

  const cancelTransform = () => setTransform(null);

  // A Free Transform (or Content-Aware Scale) that has moved something but isn't applied: closing its design's tab, or leaving the page, drops it.
  useUnsavedWork(() => {
    if (!transform || !isChanged(transform)) return null;
    const design = state.designs.find((d) => d.id === transform.designId);
    if (!design) return null;
    return { what: transform.contentAware ? tr("unsavedWork.contentAwareScale") : tr("unsavedWork.freeTransform"), document: documentKey(design) };
  });

  /** History panel: go to a step. A running Free Transform is thrown away first, as Undo does. */
  const jumpToStep = (id: number) => {
    if (transform) cancelTransform();
    designs.jumpTo(id);
  };

  /** A session on the current selection, or null (with a message) if there is nothing to transform. */
  const newSession = (mode: TransformMode): TransformSession | null => {
    const ids = expandSelection(selectedIds, layerState);
    if (ids.length === 0) {
      notify("info", tr("app.selectALayerToTransform"));
      return null;
    }
    const session = beginTransform(activeDesign.elements, ids, { designId: activeDesign.id, selectionKey, mode });
    if (!session) notify("info", tr("app.adjustmentLayersHaveNoBoxTo"));
    return session;
  };

  /** Start Free Transform, or switch the running one to another mode. */
  const startTransform = (mode: TransformMode = "free") => {
    if (transform?.contentAware) {
      notify("info", tr("contentAwareScale.finishFirst"));
      return;
    }
    if (transform) {
      if (mode === "warp" && !canWarp(transform)) {
        notify("info", tr("app.warpWorksOnOneLayerAt"));
        return;
      }
      setTransform(mode === "warp" && !transform.warp ? setWarpStyle({ ...transform, mode }, "custom") : { ...transform, mode });
      return;
    }
    if (crop) commitCrop();
    const session = newSession(mode);
    if (!session) return;
    if (mode === "warp" && session.originals.length > 1) notify("info", tr("app.warpWorksOnOneLayerAt"));
    setToolState("move");
    setContextMenu(null);
    setTransform(session.mode === "warp" && !session.warp ? setWarpStyle(session, "custom") : session);
  };

  /**
   * Rotate or flip: inside a transform it joins the session; otherwise it
   * applies straight away, as Edit ▸ Transform ▸ Rotate 90° does.
   */
  const transformNow = (op: (s: TransformSession) => TransformSession) => {
    if (transform?.contentAware) {
      notify("info", tr("contentAwareScale.finishFirst"));
      return;
    }
    if (transform) {
      setTransform(op(transform));
      return;
    }
    const session = newSession("free");
    if (session) commitTransform(op(session));
  };

  // Free Transform belongs to one selection in one design: picking other
  // layers applies it (as in Photoshop); switching designs drops it.
  useEffect(() => {
    if (!transform) return;
    if (transform.designId !== activeDesign.id) setTransform(null);
    else if (transform.selectionKey !== selectionKey) commitTransform();
  }, [transform, activeDesign.id, selectionKey, commitTransform]);

  /* ---------------------------------------------------------------------
   * Content-Aware Scale (Edit ▸ Content-Aware Scale)
   * ------------------------------------------------------------------ */

  const cas = useContentAwareScale({
    session: transform,
    design: activeDesign,
    number: state.print.startNumber,
    selection: sel.hasSelection ? sel.selection : null,
  });

  /** Start Content-Aware Scale on the one selected pixel layer or picture. */
  const startContentAwareScale = () => {
    if (transform?.contentAware || casApplying) return;
    if (transform) commitTransform();
    if (crop) commitCrop();
    const ids = expandSelection(selectedIds, layerState);
    if (ids.length !== 1) {
      notify("info", ids.length ? tr("contentAwareScale.oneLayerAtATime") : tr("contentAwareScale.selectALayer"));
      return;
    }
    const el = activeDesign.elements.find((e) => e.id === ids[0]);
    if (!el) return;
    const problem = contentAwareProblem(el);
    if (problem) {
      notify("info", problem);
      return;
    }
    const session = beginTransform(activeDesign.elements, ids, { designId: activeDesign.id, selectionKey, mode: "scale" });
    if (!session) return;
    setToolState("move");
    setContextMenu(null);
    setTransform({ ...session, contentAware: { amount: ws.contentAwareScale.amount, skin: ws.contentAwareScale.skin, protect: null } });
  };

  /** Change Content-Aware Scale's options; Amount and skin tones are remembered for next time. */
  const setContentAware = (patch: Partial<ContentAwareSettings>) => {
    setTransform((t) => (t?.contentAware ? { ...t, contentAware: { ...t.contentAware, ...patch } } : t));
    if (patch.amount !== undefined || patch.skin !== undefined) {
      updateWs((p) => ({
        contentAwareScale: { amount: patch.amount ?? p.contentAwareScale.amount, skin: patch.skin ?? p.contentAwareScale.skin },
      }));
    }
  };

  /** Apply it: the layer carved at full size in the background, one undo step. */
  const casCommit = useRef<(session: TransformSession) => void>(() => {});
  casCommit.current = (session) => {
    setTransform(null);
    const settings = session.contentAware;
    if (!settings || session.designId !== activeDesign.id) return;
    const el = activeDesign.elements.find((e) => e.id === session.originals[0].id);
    const geometry = el ? transformPatches(session)[el.id] : null;
    if (!el || !geometry || !isChanged(session)) return;
    setCasApplying({ session, preview: cas.preview });
    const label = tr("contentAwareScale.title");
    void withActivity(label, el.name, ({ signal, onProgress }) =>
      applyContentAwareScale({
        design: activeDesign,
        element: el,
        geometry,
        settings,
        selection: sel.hasSelection ? sel.selection : null,
        number: state.print.startNumber,
        signal,
        onProgress,
      })
    )
      .then((patch) => patchElements({ [el.id]: patch }, `content-aware-scale:${Date.now()}`, label))
      .catch((error: unknown) => {
        if (!isCancelled(error)) notify("error", error instanceof Error && error.message ? error.message : tr("contentAwareScale.failed"));
      })
      .finally(() => setCasApplying(null));
  };

  // A layer whose pixels can't be read (a picture from another site, say) can't be carved either.
  const casFailed = cas.failed;
  useEffect(() => {
    if (!casFailed || !transform?.contentAware) return;
    notify("error", casFailed === "unreadable" ? tr("contentAwareScale.couldntReadPixels", { name: transform.originals[0].name }) : casFailed);
    setTransform(null);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- once per failure
  }, [casFailed]);

  /**
   * A frame from the canvas or the options bar. Content-Aware Scale only
   * scales: it never mirrors, and never squeezes to nothing.
   */
  const changeTransform = (next: TransformSession) => {
    if (next.contentAware) {
      const v = transformValues(next);
      if (!v || v.width < 1 || v.height < 1 || v.width > 1000 || v.height > 1000) return;
    }
    setTransform(next);
  };

  /** The design as the canvas should show it: with the transform, or the Layer Style dialog, previewed. */
  const canvasDesign = useMemo(() => {
    // Content-Aware Scale shows the carved preview in the layer's place, while it runs and while it is applied.
    const carving = transform?.contentAware ? { session: transform, preview: cas.preview } : casApplying;
    const shown = transform ?? carving?.session ?? null;
    let elements = shown ? previewElements(activeDesign.elements, shown) : activeDesign.elements;
    if (carving?.preview) {
      const id = carving.session.originals[0].id;
      const preview = carving.preview;
      elements = elements.map((e) => (e.id === id ? withPreviewPixels(e, preview) : e));
    }
    // A playing animation shows each frame's pose in turn; the design itself stays on its current frame.
    const design = poseFrame(shown ? { ...activeDesign, elements } : activeDesign);
    if (!stylePreview) return design;
    const { id, draft } = stylePreview;
    return {
      ...design,
      globalLight: draft.globalLight,
      elements: design.elements.map((e) =>
        e.id === id ? { ...e, opacity: draft.opacity === 100 ? undefined : draft.opacity, layerStyle: draft.layerStyle } : e
      ),
    };
  }, [activeDesign, transform, stylePreview, poseFrame, cas.preview, casApplying]);

  /** Open the Layer Style dialog for a layer, on Blending Options or a style's page. */
  /* ---------------------------------------------------------------------
   * Copy, Paste and Clear Layer Style (lib/styleClipboard.ts)
   * ------------------------------------------------------------------ */

  /** The style last copied, kept for the session: it can be pasted on any design. */
  const [copiedStyle, setCopiedStyle] = useState<CopiedStyle | null>(null);
  /** Layer ▸ Layer Style ▸ Copy Layer Style: the one selected layer's style. */
  const copyLayerStyle = () => {
    const el = selectedCount === 1 ? selected : null;
    if (!el) return notify("info", tr("app.selectOneLayerToCopyItsStyle"));
    if (!hasLayerStyle(el)) return notify("info", tr("app.nameHasNoLayerStyleToCopy", { name: el.name }));
    setCopiedStyle(copyStyle(el));
    notify("success", tr("app.copiedTheLayerStyleOfName", { name: el.name }));
  };
  /** Give `targets` a style (or none: `style` null) as one undo step, and say what happened. */
  const restyle = (style: CopiedStyle | null, targets: LabelElement[]) => {
    if (!targets.length) return notify("info", style ? tr("app.selectTheLayersToPasteTheStyleOnto") : tr("app.selectTheLayersToClearTheStyleOf"));
    const patches = styleChanges(style, targets);
    const count = Object.keys(patches).length;
    if (!count) {
      return notify("info", style ? tr("app.alreadyHasThatStyle", { count: targets.length, name: targets[0].name }) : tr("app.hasNoLayerStyleToClear", { count: targets.length, name: targets[0].name }));
    }
    patchElements(patches, `${style ? "paste" : "clear"}-style:${Date.now()}`, style ? tr("menus.pasteLayerStyle") : tr("menus.clearLayerStyle"));
    const name = targets.find((t) => patches[t.id])?.name ?? "";
    notify("success", style ? tr("app.pastedTheLayerStyleOnto", { count, name }) : tr("app.clearedTheLayerStyleOf", { count, name }));
  };
  const pasteLayerStyle = () => (copiedStyle ? restyle(copiedStyle, designs.selectedElements) : notify("info", tr("app.copyALayerStyleFirst")));
  const clearLayerStyle = () => restyle(null, designs.selectedElements);
  /**
   * A style dragged from one layer onto another in the Layers panel: with Alt
   * held it is copied, otherwise moved (the first layer loses it) — one undo
   * step either way.
   */
  const dropLayerStyle = (fromId: string, toId: string, copy: boolean) => {
    const from = activeDesign.elements.find((e) => e.id === fromId);
    const to = activeDesign.elements.find((e) => e.id === toId);
    if (!from || !to || from.id === to.id || !hasLayerStyle(from)) return;
    const patches = styleChanges(copyStyle(from), [to]);
    if (!copy) Object.assign(patches, styleChanges(null, [from]));
    if (!patches[to.id] && copy) return notify("info", tr("app.alreadyHasThatStyle", { count: 1, name: to.name }));
    patchElements(patches, `${copy ? "copy" : "move"}-style:${Date.now()}`, copy ? tr("app.copyLayerStyleStep") : tr("app.moveLayerStyleStep"));
    notify("success", copy ? tr("app.copiedTheStyleOfFromOntoTo", { from: from.name, to: to.name }) : tr("app.movedTheStyleOfFromOntoTo", { from: from.name, to: to.name }));
  };

  const openLayerStyle = (id: string | undefined = selected?.id, page?: LayerStylePage) => {
    if (!id || !activeDesign.elements.some((e) => e.id === id)) return;
    if (transform) commitTransform();
    if (crop) commitCrop();
    setDialog({ kind: "layerStyle", id, page });
  };

  /* ---------------------------------------------------------------------
   * Creating layers
   * ------------------------------------------------------------------ */

  /** A new layer styled from the tool defaults, at `rect` or centred on `at`. */
  /** A fresh layer of `type` and the tool defaults that style it. */
  const styledLayer = (type: CreatableType) => {
    const d = ws.toolDefaults;
    const base = createElement(type, activeDesign);
    let overrides: Partial<LabelElement> = {};
    if (type === "text") {
      overrides = {
        typography: { ...DEFAULT_TYPOGRAPHY, ...d.text, verticalAlign: "middle" },
      } as Partial<LabelElement>;
    } else if (type === "number") {
      const typography = (base as NumberElement).typography;
      overrides = {
        prefix: d.number.prefix,
        padTo: d.number.padTo,
        typography: { ...typography, fontSize: d.number.fontSize, color: d.number.color },
      } as Partial<LabelElement>;
    } else if (type === "barcode") {
      // The kind picked in the options bar, at the size that kind is usually printed.
      const def = symbologyDef(d.barcode.symbology);
      const width = Math.min(def.size.width, activeDesign.width);
      const height = Math.min(def.size.height, activeDesign.height);
      const side = Math.min(width, height);
      const square = def.kind === "matrix";
      overrides = {
        ...newBarcodeFields(def.id),
        name: def.label,
        width: square ? side : width,
        height: square ? side : height,
        x: Math.max(0, (activeDesign.width - (square ? side : width)) / 2),
        y: Math.max(0, (activeDesign.height - (square ? side : height)) / 2),
        lockAspect: square ? true : undefined,
      } as Partial<LabelElement>;
    } else {
      overrides = {
        fill: d.shape.fill,
        border: { ...d.shape.border },
        ...(d.shape.kind !== "rectangle" ? { shape: d.shape.kind, name: shapeLabel(d.shape.kind) } : d.shape.border.radius > 0 ? { name: tr("app.roundedRectangle") } : {}),
        ...(d.shape.kind === "polygon" || d.shape.kind === "star" ? { sides: d.shape.sides } : {}),
        ...(d.shape.kind === "star" || d.shape.kind === "burst" ? { innerRadius: d.shape.innerRadius } : {}),
      } as Partial<LabelElement>;
    }
    return { base, overrides };
  };

  /** What a draw tool is dragging out, for the canvas to show while it is drawn. */
  const makeDraft = (type: CreatableType, rect: Rect): LabelElement => {
    const { base, overrides } = styledLayer(type);
    return { ...base, ...overrides, ...rect, id: "draft" } as LabelElement;
  };

  /** How close, in screen px, a Type tool click must be to a path to set type on it. */
  const TYPE_PATH_HIT_PX = 12;

  /**
   * A new type layer running along `path` (label mm), anchored `offset`
   * percent of the way along it. The layer takes a copy of the path as its
   * own, so the path it came from is left as it was.
   */
  const setTypeOnPath = (path: VectorPath, offset?: number) => {
    const { base, overrides } = styledLayer("text");
    const typography = { ...(overrides as Partial<TextElement>).typography!, verticalAlign: "top" as const };
    // Left-aligned type starts where the path was clicked. Centred or
    // right-aligned type anchored there would run off the path's end, so it
    // keeps to the path's middle or end until Position on path says otherwise.
    // Round a closed path there is no end to run off: the type is anchored where it was clicked, however it is aligned.
    const closed = !!typeSubpath(path)?.subpath.closed;
    const anchored = closed || typography.align === "left" || typography.align === "justify" ? offset : undefined;
    const patch = typeOnPathPatch({ ...(base as TextElement), typography }, path, anchored);
    const id = addElement("text", { typography, ...patch } as Partial<LabelElement>);
    if (!id) {
      notify("error", tr("app.thisDesignHasReachedItsLayer"));
      return;
    }
    // The layer's own path is the one on show from here on: reshape it and the type reflows.
    paths.setActive({ kind: "type", id });
    setCategory(resolveCategory("text"), "text");
    revealPanel("properties");
    setFocusContentNonce((n) => n + 1);
  };

  /**
   * The path under a Type tool click. Only the path on show counts — the
   * active one — so a click never lands on a path that cannot be seen. A
   * type layer's own path is skipped: clicking that layer edits it instead.
   */
  const typePathUnder = (at: { x: number; y: number }) => {
    const active = paths.active;
    if (!active || active.target.kind === "type") return null;
    return typePathAt(active.path, at, TYPE_PATH_HIT_PX / (PX_PER_MM * scale));
  };

  /** A new layer styled from the tool defaults, at `rect` or centred on `at`. */
  const createLayer = (type: CreatableType, rect: Rect | null, at?: { x: number; y: number }) => {
    if (type === "text" && !rect && at) {
      // A click on a path with the Type tool sets type along it, as in Photoshop.
      const hit = typePathUnder(at);
      if (hit) {
        setTypeOnPath(hit.path, hit.offset);
        return;
      }
    }
    const styled = styledLayer(type);
    let { overrides } = styled;
    // The size the tool defaults give the layer, where they give one (a barcode's kind decides its size).
    const base = { ...styled.base, ...(overrides.width !== undefined ? { width: overrides.width, height: overrides.height ?? styled.base.height, x: overrides.x ?? styled.base.x, y: overrides.y ?? styled.base.y } : {}) };
    let box = rect ?? {
      width: base.width,
      height: base.height,
      x: at ? at.x - base.width / 2 : base.x,
      y: at ? at.y - base.height / 2 : base.y,
    };
    if (type === "barcode" && rect && overrides.lockAspect) {
      // A QR Code dragged out is the largest square in the box drawn.
      const side = Math.min(rect.width, rect.height);
      box = { ...rect, width: side, height: side };
    }
    if (type === "text" && !rect && at) {
      // A click with the Text tool starts point text, as in Photoshop: no
      // box to fill, it just runs on from where you clicked.
      const typography = { ...(overrides as Partial<TextElement>).typography!, verticalAlign: "top" as const };
      overrides = { typography, textMode: "point" } as Partial<LabelElement>;
      const size = measurePointText((base as TextElement).text, typography);
      if (size) {
        const x = typography.align === "center" ? at.x - size.width / 2 : typography.align === "right" ? at.x - size.width : at.x;
        box = { x, y: at.y - size.height / 2, ...size };
      }
    }
    const id = addElement(type, { ...overrides, ...box });
    if (!id) {
      notify("error", tr("app.thisDesignHasReachedItsLayer"));
      return;
    }
    const defaultTab = resolveCategory(type);
    setCategory(defaultTab, type);
    revealPanel("properties");
    if (type === "text") setFocusContentNonce((n) => n + 1);
  };

  const setToolDefaults = <K extends keyof ToolDefaults>(key: K, patch: Partial<ToolDefaults[K]>) =>
    updateWs((p) => ({
      toolDefaults: { ...p.toolDefaults, [key]: { ...p.toolDefaults[key], ...patch } },
    }));

  /* ---------------------------------------------------------------------
   * Images: place, drop, paste, replace, import
   * ------------------------------------------------------------------ */

  /**
   * Bring files in as layers: dropped on the canvas from the desktop, pasted,
   * or picked with File ▸ Place Embedded…. Every image becomes a layer (an SVG,
   * its editable shapes); several land as one undo step, stepped apart and all
   * selected. What isn't an image — or only claims to be — is left out and
   * named in one message, and the rest still go in.
   */
  const placeFiles = async (files: File[], at?: { x: number; y: number }, targetId?: string | null, opts: { source?: "paste" } = {}) => {
    const pasting = opts.source === "paste";
    /** Files left out: not an image at all; an image by name that could not be decoded (damaged, cut short). */
    const notImages: string[] = [];
    const unreadable: string[] = [];
    /** Why each was left out, in so many words: said as is when it's the only file. */
    const refusals: string[] = [];
    /** Pictures read and checked, waiting to become layers. */
    const ready: { name: string; src: string; natural: { width: number; height: number } | null }[] = [];
    /** Layers brought in from SVG files so far, and the ones from the last file. */
    let svgLayers = 0;
    let svgIds: string[] = [];
    const target = targetId ? activeDesign.elements.find((e) => e.id === targetId) : undefined;
    // Dropping onto an empty image slot fills it (with the first picture) rather than stacking.
    const emptySlot = target?.type === "image" && !target.src ? target : null;
    for (const file of files) {
      try {
        if (isJsonFile(file)) {
          // Designs (or a project) dropped in: checked through to the end, as File ▸ Import… does.
          const added = importDesigns(await readDesignsToImport(file));
          notify("success", tr("app.importedAddedDesignDesigns", { added }));
          continue;
        }
        if (!isImageFile(file)) {
          notImages.push(file.name);
          // Named for what its bytes say it is — when they say: a folder dropped in comes as an empty, nameless file.
          const kind = await sniffFile(file);
          refusals.push(kind === "empty" || kind === "binary" ? tr("app.notImagesLeftOut", { count: 1, names: `“${file.name}”`, more: 0 }) : notAPictureMessage(file.name, kind));
          continue;
        }
        const slot = !!emptySlot && ready.length === 0;
        // An SVG comes in as layers to edit — shapes, paths and type — not as a picture of them. (Dropped on an
        // empty image slot it fills the slot, and one with nothing editable in it is placed as the picture it is.)
        if (isSvgFile(file) && !slot) {
          const imported = await readSvgFile(file, MAX_ELEMENTS - activeDesign.elements.length - svgLayers);
          if (imported) {
            const layers = layersFrom(imported, imageNameOf(file), activeDesign, at);
            updateDesign(
              (d) => ({ ...d, elements: [...d.elements, ...layers.elements], ...(layers.groups.length ? { groups: [...(d.groups ?? []), ...layers.groups] } : {}) }),
              `import-svg:${Date.now()}`,
              tr("app.importSvg")
            );
            svgLayers += layers.elements.length;
            svgIds = layers.elements.map((e) => e.id);
            notify("info", importSummary(file.name, imported.report));
            continue;
          }
        }
        // An image by its name only (a renamed document, an empty, damaged or cut-short file) is turned away here,
        // not placed as a blank or half-drawn layer.
        let picture;
        try {
          picture = await readPicture(file);
        } catch (error) {
          if (!(error instanceof FileRefused)) throw error;
          if (error.kind === "too-large") notify("error", error.message);
          else (error.kind === "damaged" || error.kind === "empty" ? unreadable : notImages).push(file.name);
          refusals.push(error.message);
          continue;
        }
        // A screenshot or a copied picture comes as "image.png": its layer is called "Pasted image" instead.
        ready.push({ name: pasting ? pastedName(file.name) : imageNameOf(file), src: picture.src, natural: picture.natural });
      } catch (error) {
        notify("error", error instanceof Error ? error.message : tr("app.couldNotPlaceThatFile"));
      }
    }
    // One file, refused: its own reason, rather than a list of one.
    if (files.length === 1 && refusals.length === 1 && (notImages.length || unreadable.length)) {
      notify("error", refusals[0]);
      notImages.length = 0;
      unreadable.length = 0;
    }

    const ids: string[] = [];
    let last = "";
    /** Pictures there was no room for: the design is at its layer limit. */
    let full = 0;
    const place = () => {
      let rest = ready;
      if (emptySlot && ready.length) {
        patchElement(emptySlot.id, { src: ready[0].src } as Partial<LabelElement>);
        ids.push(emptySlot.id);
        last = ready[0].name;
        rest = ready.slice(1);
      }
      const boxes = placementsFor(rest.map((r) => r.natural), activeDesign, at);
      // Pasted again onto the same spot: a step aside, so the second copy shows.
      if (pasting && boxes.length === 1) boxes[0] = clearOfTaken(boxes[0], activeDesign.elements, activeDesign);
      let above: string | undefined;
      rest.forEach((r, i) => {
        const id = addElement("image", { name: r.name, src: r.src, fit: "contain", ...boxes[i] } as Partial<LabelElement>, above ? { above } : {});
        if (!id) {
          full += 1;
          return;
        }
        ids.push(id);
        last = r.name;
        above = id;
      });
    };
    // Several pictures are one thing done: one Undo takes them all back. (A paste is called a paste in the history.)
    if (pasting && ready.length) batch(tr("app.pasteImage"), place);
    else if (ready.length > 1) batch(tr("app.placeImages"), place);
    else place();

    if (svgIds.length > 0 && ids.length === 0) {
      setToolState("move");
      setSelection(svgIds);
    }
    if (ids.length > 0 || svgIds.length > 0) broughtIn(files.length === 1 ? files[0].name : tr("app.placeImages"));
    if (ids.length > 0) {
      setToolState("move");
      setCategory("image", "image");
      if (ids.length > 1) setSelection(ids);
      else setSelectedId(ids[0]);
      notify(
        "success",
        pasting ? tr("app.pastedImages", { count: ids.length }) : ids.length === 1 ? tr("app.placedLast", { last }) : tr("app.placedPlacedImages", { placed: ids.length })
      );
    }
    if (full > 0) notify("error", tr("app.layerLimitLeftOut", { count: full }));
    if (notImages.length > 0) {
      const { names, more } = someNames(notImages);
      notify("error", tr("app.notImagesLeftOut", { count: notImages.length, names, more }));
    }
    if (unreadable.length > 0) {
      const { names, more } = someNames(unreadable);
      notify("error", tr("app.unreadableImagesLeftOut", { count: unreadable.length, names, more }));
    }
  };

  const replaceImageSource = async (id: string, file: File) => {
    try {
      // Checked whole and readable first: a damaged file never takes the place of a good picture.
      const { src } = await readPicture(file);
      const el = activeDesign.elements.find((e) => e.id === id);
      if (!el || el.type !== "image") return;
      // A different picture has different content, so an old crop is
      // meaningless against it — grow back to the full frame first.
      const reset = el.crop ? clearCrop(el) : {};
      patchElement(id, { ...reset, src } as Partial<LabelElement>);
      broughtIn(file.name);
      notify("info", tr("app.replacedTheImageInName", { name: el.name }));
    } catch (error) {
      notify("error", error instanceof Error ? error.message : tr("app.couldNotReadThatImage"));
    }
  };

  const openPlaceDialog = (replaceId: string | null = null) => {
    replaceTarget.current = replaceId;
    placeRef.current?.click();
  };

  /** File ▸ Save project…: everything open — designs, print run, selections — as one file. */
  const saveProject = () => {
    const doc = { state, selections: designs.selections };
    const name = projectFileName(projectName(state));
    download(serializeProject(doc, { revision: designs.revision }), name);
    notify("info", tr("app.savedTheProjectAsName", { name }));
  };

  /**
   * The last change a file brought in (opened, imported, placed, pasted, replaced), and when. Should drawing it fail
   * just after, it is taken back out at once — the editor as it was, and a message — rather than a broken page.
   */
  const lastIncoming = useRef<{ name: string; at: number } | null>(null);
  const broughtIn = (name: string) => {
    lastIncoming.current = { name, at: Date.now() };
  };
  /** Bumped to draw the editor again after something in it failed to draw. */
  const [editorResetKey, setEditorResetKey] = useState(0);
  const editorCrashed = (error: Error) => {
    console.error(error);
    const recent = lastIncoming.current && Date.now() - lastIncoming.current.at < 10_000 ? lastIncoming.current : null;
    lastIncoming.current = null;
    if (!recent || !canUndo) return;
    undo();
    setEditorResetKey((k) => k + 1);
    notify("error", tr("app.couldntShowNameItWasClosedAgain", { name: recent.name }));
  };

  /** File ▸ Open project…: a project file in place of what is open (kept as an autosave version, and one Undo away). */
  const openProjectFile = async (file: File) => {
    try {
      // Checked through to the end — what it is, that it's whole, that it's a project — before anything changes.
      const project = await readProjectToOpen(file);
      const count = state.designs.filter((d) => !d.smartContentOf).length;
      const proceed = window.confirm(
        tr("app.openNameItReplacesTheCount", { name: project.meta.name, count, protecting: autosave.protecting })
      );
      if (!proceed) return;
      await autosave.checkpoint(tr("app.beforeOpeningName", { name: file.name }));
      loadProject({ state: project.state, selections: project.selections }, { label: tr("app.openProject"), history: "step" });
      broughtIn(file.name);
      notify(
        "info",
        project.intact
          ? tr("app.openedName", { name: project.meta.name })
          : tr("app.openedNameTheFileWasChanged", { name: project.meta.name })
      );
    } catch (error) {
      notify("error", error instanceof FileRefused || error instanceof ProjectError ? error.message : tr("app.thatProjectCouldNotBeOpened"));
    }
  };

  /**
   * File ▸ Import…: designs or a project (added beside what is open), an SVG (a design of its own, its drawing as
   * layers), or a picture (a new design with it). Every sort is checked through to the end first, so a damaged,
   * cut-short or unsupported file changes nothing — it is refused with a message naming what's wrong.
   */
  const handleImport = async (file: File) => {
    try {
      const kind = await sniffFile(file);
      if (kind === "json" || kind === "gzip" || (kind === "empty" && isJsonFile(file))) {
        const added = importDesigns(await readDesignsToImport(file));
        broughtIn(file.name);
        notify("success", tr("app.importedAddedDesignDesigns", { added }));
        return;
      }
      if (kind === "svg" || (isSvgFile(file) && (kind === "text" || kind === "empty"))) {
        // An SVG opens as a design of its own size, its drawing as layers. One that isn't SVG enough to read is refused.
        const imported = await readSvgFile(file);
        if (imported) {
          addDesign(designFrom(imported, imageNameOf(file) || tr("app.importedImage")));
          broughtIn(file.name);
          notify("success", importSummary(file.name, imported.report));
          return;
        }
      }
      // A picture: checked whole and readable before it becomes a design.
      let picture;
      try {
        picture = await readPicture(file);
      } catch (error) {
        // Not a picture at all, nor a document: say what Import takes. (A picture that's damaged or too big says so itself.)
        if (error instanceof FileRefused && !["damaged", "too-large", "heic", "tiff", "psd"].includes(error.kind)) {
          throw new FileRefused(couldnt("import", file.name, kind === "empty" ? tr("documentFiles.itIsEmpty") : tr("documentFiles.itIsKindNotLabelDesigns", { kind: kindName(kind) })), error.kind);
        }
        throw error;
      }
      const imageName = imageNameOf(file) || tr("app.importedImage");
      addDesign(createImageOverlayPreset(picture.src, tr("app.imagenameNumber", { imageName }), "contain"));
      broughtIn(file.name);
      notify("success", tr("app.importedImagenameAsANewDesign", { imageName }));
    } catch (error) {
      notify("error", error instanceof FileRefused ? error.message : error instanceof Error ? error.message : tr("app.importFailed"));
    }
  };

  const download = (json: string, filename: string) => saveTextFile(json, filename, "application/json");
  const saveTextFile = (text: string, filename: string, type: string) => {
    const blob = new Blob([text], { type });
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement("a");
    anchor.href = url;
    anchor.download = filename;
    anchor.click();
    URL.revokeObjectURL(url);
  };

  /* ---------------------------------------------------------------------
   * The asset library: kept across projects, placed linked, kept up to date
   * ------------------------------------------------------------------ */

  const library = useAssetLibrary();
  /** The collection the Assets panel is asked to show (after a palette is added to it). */
  const [assetsFocus, setAssetsFocus] = useState<{ collectionId: string; nonce: number } | null>(null);
  const assetsById = useMemo(() => new Map(library.assets.map((a) => [a.id, a])), [library.assets]);

  /** Put an asset on the open design: at `at` (mm), or in the middle. */
  const placeLibraryAsset = (asset: Asset, opts: { at?: { x: number; y: number }; linked?: boolean } = {}) => {
    if (!asset.content) return;
    // The same ids however often the change is worked out.
    const ids: string[] = [];
    let next = 0;
    const makeId = () => (ids[next] ??= newId(), ids[next++]);
    let placed: Placement | null = null;
    updateDesign(
      (d) => {
        next = 0;
        placed = placeAsset(d, asset, makeId, opts);
        return placed?.design ?? d;
      },
      `asset-place:${Date.now()}`,
      tr("app.placeAsset")
    );
    const done = placed as Placement | null;
    if (!done) return notify("error", tr("app.thisDesignHasNoRoomFor", { name: asset.name }));
    setToolState("move");
    setSelection(done.ids);
  };

  /** Colour layers with a swatch. */
  const applySwatch = (asset: Asset, ids: readonly string[]) => {
    const color = asset.color;
    if (!color) return;
    const targets = new Set(ids);
    let coloured = 0;
    updateDesign(
      (d) => {
        coloured = 0;
        const elements = d.elements.map((e) => {
          if (!targets.has(e.id)) return e;
          const painted = withColor(e, color);
          if (painted !== e) coloured += 1;
          return painted;
        });
        return coloured ? { ...d, elements } : d;
      },
      `asset-swatch:${Date.now()}`,
      tr("app.applySwatch")
    );
    if (!coloured) notify("info", tr("app.aSwatchColoursShapesTypeAnd"));
  };

  /** Something that adds to the library; a full library is said, not thrown. */
  const intoLibrary = <T,>(fn: () => T): T | null => {
    try {
      return fn();
    } catch (error) {
      if (!(error instanceof LibraryFullError)) throw error;
      notify("error", error.message);
      return null;
    }
  };

  /** The selected layers, added to the library as one asset. */
  const addSelectionToLibrary = (collectionId: string | null) => {
    const content = contentFromLayers(activeDesign, selectedIds);
    if (!content) return notify("info", tr("app.selectTheLayersToAddTo"));
    const asset = intoLibrary(() => addAsset({ content, ...(collectionId ? { collectionId } : {}) }));
    if (!asset) return;
    // A smart object added to the library is from then on a placement of that asset.
    const only = selectedIds.length === 1 ? activeDesign.elements.find((e) => e.id === selectedIds[0]) : null;
    if (isPlainInstance(only)) updateDesign((d) => relinkSource(d, only.sourceId, { id: asset.id, revision: asset.revision }), `asset-link:${Date.now()}`, tr("app.linkToLibraryAsset"));
    notify("info", tr("app.addedNameToTheLibrary", { name: asset.name }));
  };

  /** What an asset holds, replaced by the selected layers: every placement of it follows (see the effect below). */
  const updateAssetFromSelection = (asset: Asset) => {
    const content = contentFromLayers(activeDesign, selectedIds);
    if (!content) return notify("info", tr("app.selectTheLayersToAddTo"));
    const updated = updateAssetContent(asset.id, content);
    if (!updated) return;
    // A placement of this very asset that was pushed is the new revision already.
    const only = selectedIds.length === 1 ? activeDesign.elements.find((e) => e.id === selectedIds[0]) : null;
    if (isPlainInstance(only) && sourceOfElement(activeDesign, only)?.asset?.id === asset.id) {
      updateDesign((d) => relinkSource(d, only.sourceId, { id: asset.id, revision: updated.revision }), `asset-link:${Date.now()}`, tr("app.linkToLibraryAsset"));
    }
    notify("info", tr("app.updatedNameInTheLibrary", { name: asset.name }));
  };

  /** The selected smart object's tie to the library, for Properties ▸ Smart Object. */
  const assetLink = ((): AssetLinkInfo | undefined => {
    const source = selected ? sourceOfElement(activeDesign, selected) : null;
    const link = source?.asset;
    if (!source || !link || !library.ready) return undefined;
    const asset = assetsById.get(link.id);
    return {
      name: asset?.name ?? null,
      status: linkStatus(link, asset),
      onUpdate: () => updateDesign((d) => syncDesign(d, assetsById, newId, { force: true, sourceId: source.id }).design, `asset-update:${Date.now()}`, tr("app.updateFromLibrary")),
      onPush: () => {
        const content = contentOfSource(activeDesign, source.id);
        if (!content) return;
        const pushed = asset ? updateAssetContent(asset.id, content) : intoLibrary(() => addAsset({ name: source.name, content }));
        if (!pushed) return;
        updateDesign((d) => relinkSource(d, source.id, { id: pushed.id, revision: pushed.revision }), `asset-link:${Date.now()}`, tr("app.linkToLibraryAsset"));
        notify("info", asset ? tr("app.updatedNameInTheLibrary", { name: pushed.name }) : tr("app.addedNameToTheLibrary", { name: pushed.name }));
      },
      onUnlink: () => updateDesign((d) => unlinkSource(d, source.id), `asset-unlink:${Date.now()}`, tr("app.unlinkFromLibrary")),
    };
  })();

  /**
   * Whenever the library's contents change (it has loaded, an asset was
   * updated here or in another window, a collection was imported) or designs
   * arrive (a project is opened, designs are imported), every design is
   * brought up to the library: placed assets take their newer revision, as
   * one undo step. Contents edited in a design, and ones open in a tab, are
   * left alone. Undoing the step leaves that design as it was until the
   * asset changes again or is updated by hand.
   */
  const designIds = state.designs.map((d) => d.id).join("|");
  useEffect(() => {
    if (!library.ready || assetsById.size === 0) return;
    const open = new Set(state.designs.flatMap((d) => (d.smartContentOf ? [d.smartContentOf.sourceId] : [])));
    const updated = new Set<string>();
    let touched = 0;
    const changed = editDesigns(
      (d) => {
        if (d.smartContentOf) return d;
        const result = syncDesign(d, assetsById, newId, { skip: open });
        if (result.design !== d) touched += 1;
        for (const id of result.updated) updated.add(id);
        return result.design;
      },
      `asset-sync:${Date.now()}`,
      tr("app.updateLibraryAssets"),
      { sync: false }
    );
    if (changed) {
      const names = [...updated].map((id) => assetsById.get(id)?.name ?? "").filter(Boolean);
      const listed = names.length > 3 ? tr("app.namesAndMoreMore", { names: names.slice(0, 3).join(", "), more: names.length - 3 }) : names.join(", ");
      notify("info", tr("app.libraryUpdatedNamesInCountDesigns", { names: listed, count: touched }));
    }
    // Only when the library's contents or the set of designs change: never in answer to an edit (or an undo).
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [library.ready, library.contentStamp, designIds]);

  /* ---------------------------------------------------------------------
   * Print
   * ------------------------------------------------------------------ */

  /**
   * Print only once every font the design uses is loaded. Printing early
   * renders text in a fallback at the wrong advance width, which changes where
   * lines wrap — on paper, at a size that cannot be undone.
   */
  /** A CSV attached to this design drives its run; otherwise it is the plain numbered series. */
  const runData = activeData(state.print, activeDesign);
  /**
   * The colour vision check: pairs of colours that carry meaning and would
   * look alike to a colour-blind viewer. Worked out while a colour vision is
   * shown (the status bar) or Proof Setup is open — kept per design, so a
   * render that changes nothing costs nothing.
   */
  const visionIssues = useMemo(
    () =>
      ws.color.vision !== "normal" || dialog === "proofSetup"
        ? checkVision(activeDesign, {
            severity: ws.color.visionSeverity / 100,
            printed: printedColor?.fn,
            printKey: printedColor?.key,
            data: runData,
            ignored: activeDesign.colorVision?.ignored,
          })
        : [],
    [ws.color.vision, ws.color.visionSeverity, dialog, activeDesign, printedColor, runData]
  );
  /** What Print prints: this design's run — or, for a document with artboards, each included artboard as many times as it asks. */
  const printRuns = useMemo(() => documentRuns(state.designs, activeDesign, state.print), [state.designs, activeDesign, state.print]);
  const runCount = activeDesign.artboard ? documentRunLength(printRuns) : runLength(state.print, activeDesign);
  /** The run's barcodes, checked label by label: tied codes say something different on each. */
  const codeReport = useMemo(() => checkRun(activeDesign, state.print), [activeDesign, state.print]);
  /** A barcode the browser will print as a picture rather than vectors, and why. */
  const codePicture = useMemo(() => {
    for (const e of activeDesign.elements) {
      const reason = e.type === "barcode" && e.visible ? pictureReason(activeDesign, e) : null;
      if (reason) return { layer: e.name, reason };
    }
    return null;
  }, [activeDesign]);

  const handlePrint = useCallback(async (withAnnotations = false) => {
    if (printing) return;

    // A missing family cannot be fixed by waiting, and the substitution is
    // invisible on screen. Confirm before committing a run to paper.
    if (missingFonts.length > 0) {
      const names = missingFonts.map((w) => w.requested).join(", ");
      const proceed = window.confirm(
        tr("app.namesIsNotInstalledOnThis", { names, count: missingFonts.length, runCount })
      );
      if (!proceed) return;
    }

    setPrinting(true);
    // Measurements, count markers and notes reach paper only for the print that asks for them.
    setPrintMarks(withAnnotations);
    let handedOver = false;
    try {
      const { timedOut } = await waitForDesignFonts(activeDesign);
      if (timedOut) {
        notify("error", tr("app.someFontsDidNotLoadIn"));
      }
      // Smart filters render asynchronously: finish them before paper. Labels
      // whose smart objects don't show the serial number share one render.
      for (const part of printRuns) {
        const run = Array.from({ length: Math.min(runLength(part.print, part.design), 60) }, (_, i) => state.print.startNumber + i);
        for (const n of run) await ensureSmartRenders(part.design, n);
      }
      await new Promise((resolve) => window.setTimeout(resolve, 50));
      // Once this print is over the sheet is the plain labels again, whatever prints next (the browser's own menu too).
      if (withAnnotations) window.addEventListener("afterprint", () => setPrintMarks(false), { once: true });
      handedOver = true;
      window.print();
    } finally {
      setPrinting(false);
      // Never got as far as printing: nothing is left waiting to carry them.
      if (!handedOver) setPrintMarks(false);
    }
  }, [activeDesign, notify, printing, missingFonts, runCount, printRuns, state.print.startNumber]);

  /**
   * File ▸ Export image or PDF…: the dialog works on the design as it stands
   * now — the label with the number the canvas shows, the pixel selection,
   * the selected layers (groups as their members) and the print run.
   */
  const openExport = (source?: ExportSource) =>
    setDialog({
      kind: "export",
      ...(source ? { source } : {}),
      job: {
        design: activeDesign,
        number: state.print.startNumber,
        print: state.print,
        selection: sel.hasSelection ? sel.selection : null,
        layerIds: expandSelection(selectedIds, layerState),
        color: { condition: color.condition, settings: color.settings },
        // A document with several artboards: the export can take any of them, each as many times as asked.
        ...(artboards.length > 1 && !isContentsDesign(activeDesign) ? { artboards } : {}),
      },
    });

  /** The export of these layers and groups on their own, as the editor stands; null when they cover no layer. */
  const layerExportJob = (ids: string[]): ExportJob | null => {
    const target = layerExportTarget(ids, layerState);
    return target
      ? {
          design: activeDesign,
          number: state.print.startNumber,
          print: state.print,
          selection: null,
          ...target,
          color: { condition: color.condition, settings: color.settings },
        }
      : null;
  };
  /** Quick export…: the Export dialog, for the selected layer or group alone. */
  const quickExport = () => {
    const job = layerExportJob(selectedIds);
    if (!job) return notify("info", tr("app.selectALayerOrGroupTo"));
    setDialog({ kind: "export", job });
  };
  /** Dragging a layer out of the window exports it, as the file type chosen in the settings. */
  const dragOut = useDragOut({ job: layerExportJob, format: ws.dragExportFormat, notify });

  /* ---------- timeline ---------- */

  /** File ▸ Export animated GIF… and the Timeline panel's Export GIF…. With no frames yet, the panel is where to start. */
  const openGifExport = () => {
    if (animation.frames.length) {
      animation.stop();
      setDialog("gifExport");
      return;
    }
    revealPanel("timeline");
    notify("info", tr("app.thereAreNoFramesToExport"));
  };

  /**
   * Export the animation as it stands now. The dialog is already closed: the
   * frames are drawn and encoded behind the editor, which stays usable (later
   * edits don't reach the export), with progress and Cancel in the indicator
   * over the canvas.
   */
  const runGifExport = async (settings: GifSettings) => {
    const design = activeDesign;
    const number = state.print.startNumber;
    const [{ exportGif, GifExportError }, { saveBlob }, { formatBytes }] = await Promise.all([
      import("./lib/animation/export"),
      import("./lib/export/render"),
      import("./lib/export/plan"),
    ]);
    try {
      const result = await withActivity(tr("app.exportGif"), design.name, ({ signal, onProgress }) => exportGif(design, number, settings, { signal, onProgress }));
      saveBlob(result.blob, result.filename);
      notify("success", tr("app.exportedFilenameFramesFrameWidthHeight", { filename: result.filename, frames: result.frames, width: result.width, height: result.height, size: formatBytes(result.blob.size) }));
    } catch (error) {
      if (isCancelled(error)) return;
      notify("error", error instanceof GifExportError ? error.message : tr("app.theGifExportFailedTryA"));
    }
  };

  /** A frame's right-click menu in the Timeline panel. */
  const frameMenuItems = (id: string): MenuEntry[] => {
    const at = animation.frames.findIndex((f) => f.id === id);
    const frame = animation.frames[at];
    if (!frame) return [];
    return [
      { label: tr("app.duplicateFrame"), disabled: !animation.canAdd, onSelect: () => animation.duplicate(id) },
      { label: tr("app.moveEarlier"), disabled: at === 0, onSelect: () => animation.move(id, at - 1) },
      { label: tr("app.moveLater"), disabled: at === animation.frames.length - 1, onSelect: () => animation.move(id, at + 1) },
      { kind: "separator" },
      { label: tr("app.useDelaySForEveryFrame", { delay: frame.delay / 1000 }), disabled: animation.frames.every((f) => f.delay === frame.delay), onSelect: () => animation.setDelay(null, frame.delay) },
      { kind: "separator" },
      { label: tr("app.deleteFrame"), danger: true, onSelect: () => animation.remove(id) },
    ];
  };

  // A preview ends at Esc or a press on the canvas, and that press does nothing else:
  // what it would have landed on is not where the preview was showing it.
  const stopAnimation = animation.stop;
  useEffect(() => {
    if (!animation.playing) return;
    const viewport = viewportRef.current;
    const onPointer = (e: Event) => {
      e.preventDefault();
      e.stopPropagation();
      stopAnimation();
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      e.stopPropagation();
      stopAnimation();
    };
    viewport?.addEventListener("pointerdown", onPointer, true);
    window.addEventListener("keydown", onKey, true);
    return () => {
      viewport?.removeEventListener("pointerdown", onPointer, true);
      window.removeEventListener("keydown", onKey, true);
    };
  }, [animation.playing, stopAnimation, viewportRef]);

  /* ---------------------------------------------------------------------
   * Selection-wide commands
   * ------------------------------------------------------------------ */

  /** Selected items as alignable boxes — a group is one box, moved as a unit. */
  const topItems = topLevelItems(selectedIds, layerState);
  const alignBoxes = topItems
    .map((id) => itemBounds(id, layerState))
    .filter((b): b is NonNullable<typeof b> => !!b);

  /** Move each item (and, for groups, every member) to its new box position. */
  const applyItemMoves = (moves: Record<string, { x: number; y: number }>, key: string) => {
    const patches: Record<string, Partial<LabelElement>> = {};
    for (const box of alignBoxes) {
      const to = moves[box.id];
      if (!to) continue;
      const dx = to.x - box.x;
      const dy = to.y - box.y;
      for (const id of expandSelection([box.id], layerState)) {
        const el = activeDesign.elements.find((e) => e.id === id);
        if (el) patches[id] = { x: Math.round((el.x + dx) * 1000) / 1000, y: Math.round((el.y + dy) * 1000) / 1000 };
      }
    }
    patchElements(patches, key);
  };

  /** An edit that is a recordable command: while recording an action, its step replays as `cmd`. */
  const rec = designs.asCommand;

  const alignSelection = (alignment: Alignment, target = ws.alignTarget) => {
    const ref = alignReference(alignBoxes, target, activeDesign);
    if (!ref) return;
    rec({ type: "align", alignment, target }, () => applyItemMoves(align(alignBoxes, alignment, ref), `align:${Date.now()}`));
  };

  const distributeSelection = (direction: Distribution) => {
    const target = alignBoxes.length < 2 ? "canvas" : ws.alignTarget;
    const ref = alignReference(alignBoxes, target, activeDesign);
    if (!ref) return;
    rec({ type: "distribute", direction }, () => applyItemMoves(distribute(alignBoxes, direction, ref), `distribute:${Date.now()}`));
  };

  /* ---------- layer order and copies, recordable ---------- */

  const duplicateSelected = () => rec({ type: "duplicateLayers" }, () => duplicateElements(selectedIds));
  const arrangeSelected = (to: "front" | "back") => rec({ type: "arrange", to }, () => arrangeElements(selectedIds, to));
  const reorderSelected = (direction: 1 | -1) => {
    const target = selected ?? selectedGroup;
    if (target) rec({ type: "reorder", direction }, () => reorderElement(target.id, direction));
  };

  /* ---------------------------------------------------------------------
   * Effects, groups, pixel layers, brush
   * ------------------------------------------------------------------ */

  const effectTarget = selected && supportsEffects(selected) && selectedCount === 1 ? selected : null;

  const addEffect = (kind: EffectKind, id = effectTarget?.id) => {
    if (!id) return;
    updateEffects(id, (list) => [...list, createEffect(kind)], tr("app.addEffect"));
    openProperties("effects", activeDesign.elements.find((e) => e.id === id)?.type);
  };
  const applyEffectPreset = (key: string, id = effectTarget?.id) => {
    if (!id) return;
    updateEffects(id, (list) => [...list, ...presetEffects(key)], tr("app.effectPreset"));
  };
  const patchEffect = (id: string, effectId: string, patch: Partial<LayerEffect>) =>
    updateEffects(id, (list) => list.map((e) => (e.id === effectId ? { ...e, ...patch } : e)), tr("app.effectSettings"));
  /** Toggle one effect, or (effectId null) the whole stack. */
  const toggleEffect = (id: string, effectId: string | null) =>
    updateEffects(id, (list) => {
      if (effectId) return list.map((e) => (e.id === effectId ? { ...e, enabled: !e.enabled } : e));
      const anyOn = list.some((e) => e.enabled);
      return list.map((e) => ({ ...e, enabled: !anyOn }));
    }, tr("app.showHideEffect"));
  const removeEffect = (id: string, effectId: string) =>
    updateEffects(id, (list) => list.filter((e) => e.id !== effectId), tr("app.deleteEffect"));
  const copyEffect = (id: string, effectId: string) => updateEffects(id, (list) => duplicateEffect(list, effectId), tr("app.duplicateEffect"));
  const openEffects = (id: string) => {
    setSelectedId(id);
    const el = activeDesign.elements.find((e) => e.id === id);
    if (el) openProperties("effects", el.type);
  };

  const groupSelected = () => {
    if (selectedIds.length === 0) return;
    rec({ type: "groupLayers" }, () => groupSelection(selectedIds));
    openProperties("group", "group");
  };
  const ungroupSelected = () => rec({ type: "ungroupLayers" }, () => ungroupSelection(selectedIds));

  /** Layer ▸ Add Auto Layout: the selection becomes a frame, shown in Properties. */
  const addAutoLayoutToSelection = () => {
    if (addAutoLayoutTo(selectedIds)) openProperties("group", "group");
  };
  /** The same command on a frame takes its layout off again. */
  const toggleAutoLayout = () => (isFrame(selectedGroup) ? removeAutoLayoutFrom(selectedGroup.id) : addAutoLayoutToSelection());
  const autoLayoutActions: AutoLayoutActions = {
    frameOf: (id) => frameOfItem(layerState, id),
    onAdd: addAutoLayoutToSelection,
    onRemove: removeAutoLayoutFrom,
    onLayout: patchLayout,
    onItem: patchLayoutItem,
    onPin: pinLayoutItem,
    onAddBackground: addFrameBackground,
  };

  /**
   * The layer a stroke or fill made for itself, and its undo step: the
   * pixels, when they arrive, join that step, so one undo takes both.
   */
  const autoLayer = useRef<{ id: string; entry: number | null } | null>(null);

  /** A new, empty pixel layer. `auto`: made by a stroke or fill to land on (see autoLayer). */
  const newPixelLayer = (auto = false): RasterElement | null => {
    const n = activeDesign.elements.filter((e) => e.type === "raster").length + 1;
    const id = addElement("raster", { name: tr("app.layerN", { n }) } as Partial<LabelElement>);
    if (!id) {
      notify("error", tr("app.thisDesignHasReachedItsLayer"));
      return null;
    }
    autoLayer.current = auto ? { id, entry: designs.mark() } : null;
    const base = createElement("raster", activeDesign) as RasterElement;
    return { ...base, id, name: tr("app.layerN", { n }) };
  };

  /**
   * The histogram of what an adjustment layer sees: the visible layers
   * beneath it (just the one directly beneath, when clipped), or the whole
   * label for a layer not yet added.
   */
  const sampleBelow = async (id?: string): Promise<Histogram | null> => {
    const design = activeDesign;
    const index = id ? design.elements.findIndex((e) => e.id === id) : design.elements.length;
    if (index < 0) return null;
    const self = design.elements[index];
    const clipped = self?.type === "adjustment" && self.clip;
    const pxPerMm = Math.min(4, 600 / Math.max(design.width, design.height, 1));
    const rgba = await composeRgba(design, {
      pxPerMm,
      number: state.print.startNumber,
      background: !clipped,
      include: (_el, i) => (clipped ? i === index - 1 : i < index),
    });
    return rgba ? computeHistogram(rgba.data) : null;
  };

  /** A fill or adjustment layer above the selection, opened for setting. */
  const newAdjustmentLayer = async (adjustmentKind: AdjustmentKind) => {
    const def = adjustmentDef(adjustmentKind);
    let adjustment = createAdjustment(adjustmentKind);
    if (adjustment.kind === "equalize") {
      // Equalize is computed from what it sits on.
      const h = await sampleBelow();
      if (h && h.total) adjustment = { ...adjustment, lut: equalizeLut(h) };
    }
    const n = activeDesign.elements.filter((e) => e.type === "adjustment" && e.adjustment.kind === adjustmentKind).length + 1;
    const name = n > 1 ? `${def.label} ${n}` : def.label;
    const id = addElement("adjustment", { name, adjustment } as Partial<LabelElement>);
    if (!id) {
      notify("error", tr("app.thisDesignHasReachedItsLayer"));
      return;
    }
    if (adjustmentKind === "gradientFill") {
      // Choosing the gradient is what comes next: its window opens beside the canvas, and a drag there lays it out.
      setCategory("adjustment", "adjustment");
      setGradientWindow({ fresh: id, tool });
      setTool("gradient");
      return;
    }
    if (NO_SETTINGS.has(adjustmentKind)) {
      // Nothing to set: the layer does its work as it is.
      openProperties("adjustment", "adjustment");
      return;
    }
    // Setting it is what comes next: its settings open beside the canvas, which shows each change.
    setCategory("adjustment", "adjustment");
    setAdjustmentDialog(id);
  };

  const brush = ws.toolDefaults.brush;
  const setBrush = (patch: Partial<typeof brush>) => setToolDefaults("brush", patch);
  // One colour channel alone is a grey picture, and paints as one: a colour goes in as its grey.
  const greyPaint = heldChannels?.length === 1;
  const paintBrush = useMemo<BrushSettings>(
    () => (greyPaint ? { ...brush, color: toGrey(brush.color), secondaryColor: toGrey(brush.secondaryColor) } : brush),
    [brush, greyPaint]
  );
  const paintColors = { foreground: paintBrush.color, background: paintBrush.secondaryColor };

  /**
   * What a stroke paints on: the targeted layer mask (in greys — white
   * reveals, black hides, the eraser paints the background colour), the
   * selected pixel layer, or a new one.
   */
  const beginPaint = (erase: boolean, retouch?: RetouchBegin): PaintTarget | null => {
    const alpha = channels.targetAlpha;
    if (alpha) {
      // An alpha channel paints like a mask over the whole label: white selects, black doesn't.
      const grey = toGrey(erase ? brush.secondaryColor : brush.color);
      const settings: BrushSettings = { ...brush, color: grey, secondaryColor: grey, blendMode: "normal", protectTransparency: false, fgBgJitter: 0, hueJitter: 0, saturationJitter: 0, brightnessJitter: 0 };
      return {
        kind: "mask",
        element: channelStandIn(activeDesign, alpha),
        frame: { x: 0, y: 0, width: activeDesign.width, height: activeDesign.height },
        pxWidth: sel.size.width,
        pxHeight: sel.size.height,
        src: alpha.src,
        settings,
        channel: alpha.id,
      };
    }
    if (maskLayer?.mask) {
      const frame = maskFrame(maskLayer);
      const grey = toGrey(erase ? brush.secondaryColor : brush.color);
      const settings: BrushSettings = { ...brush, color: grey, secondaryColor: grey, blendMode: "normal", protectTransparency: false, fgBgJitter: 0, hueJitter: 0, saturationJitter: 0, brightnessJitter: 0 };
      // Paint at full mask resolution, even on a small uniform "Reveal all" mask.
      const { pxWidth, pxHeight } = maskPixelSize(frame);
      return { kind: "mask", element: maskLayer, frame, pxWidth, pxHeight, src: maskLayer.mask.src, settings };
    }
    if (selected?.type === "raster" && selectedCount === 1) {
      if (!isLayerShown(selected)) {
        notify("error", tr("app.nameIsHiddenShowItTo", { name: selected.name }));
        return null;
      }
      return { kind: "layer", element: selected };
    }
    if (erase) {
      notify("info", tr("app.selectAPixelLayerToErase"));
      return null;
    }
    if (retouch && isToningTool(retouch.tool)) {
      // Toning changes what is there: an empty new layer would have nothing to tone.
      const name = toolById(retouch.tool).label;
      notify(
        "info",
        selectedCount === 1 && selected && selected.type !== "raster"
          ? tr("app.toningWorksOnPixelsRasterize", { name, name2: selected.name })
          : tr("app.selectAPixelLayerToTone", { name })
      );
      return null;
    }
    if (retouch) {
      const name = retouch.tool === "clone-stamp" ? tr("app.cloneStamp") : tr("app.spotHealingBrush");
      if (selectedCount === 1 && selected && selected.type !== "raster") {
        notify(
          "info",
          tr("app.theNameWorksOnPixelsRasterize", { name, name2: selected.name })
        );
        return null;
      }
      if (!retouch.sampleAll) {
        notify(
          "info",
          tr("app.selectAPixelLayerToRetouch", { isCloneStamp: retouch.tool === "clone-stamp" })
        );
        return null;
      }
    }
    const created = newPixelLayer(true);
    if (created) notify("info", tr("app.paintingOnANewPixelLayer", { name: created.name }));
    return created ? { kind: "layer", element: created } : null;
  };

  /** Write a stroke's or fill's pixels, as one undo step called `label`. */
  const commitPaint = (target: PaintTarget, src: string, label = tr("common.brushTool")): PaintCommit => {
    if (target.kind === "mask" && target.channel) {
      channels.write(target.channel, src, target.pxWidth, target.pxHeight, label);
      return;
    }
    const auto = autoLayer.current;
    autoLayer.current = null;
    const commit = (pixels: string) => {
      const write = () => {
        if (target.kind === "layer") {
          patchElement(target.element.id, { src: pixels } as Partial<LabelElement>);
          return;
        }
        const current = designs.liveElement(target.element.id);
        if (current?.mask) {
          patchElement(current.id, { mask: { ...current.mask, src: pixels, pxWidth: target.pxWidth, pxHeight: target.pxHeight } });
        }
      };
      // Painting on the layer it just made: the layer and the pixels are one step.
      if (auto && target.kind === "layer" && auto.id === target.element.id) designs.extend(auto.entry, label, write);
      else batch(label, write);
    };
    if (target.kind === "layer" && heldChannels) {
      // Only some colour channels are targeted: the others keep what the layer held.
      const el = target.element;
      const live = designs.liveElement(el.id);
      const before = live?.type === "raster" ? live.src : el.src;
      return holdToChannels(before, src, el.pxWidth, el.pxHeight, heldChannels).then((held) => {
        if (!held) {
          notify("error", tr("app.couldntWriteToTheHeldnamesChannel", { heldNames, count: heldChannels.length }));
          return before;
        }
        commit(held);
        return held;
      });
    }
    commit(src);
  };

  /* ---------- Quick Mask ---------- */

  /**
   * Quick Mask mode: the selection is taken into a temporary channel and
   * shown as a red film over the label, to be painted — white adds to it,
   * black takes away — and becomes the selection again when the mode is
   * left. The design is in the mode for as long as it holds that channel,
   * so undo and redo walk in and out of it like any other step.
   */
  const quickMask = channels.quick;
  const quickTint = ws.toolDefaults.select.quickMaskTint;
  const enterQuickMask = () => {
    if (quickMask || sel.refine || sel.colorRange) return;
    const label = tr("app.enterQuickMask");
    batch(label, () => {
      const id = channels.enterQuick(label);
      // The marching ants go: the film is the selection now.
      if (id && sel.hasSelection) sel.setSelection(null, label);
    });
  };
  const leaveQuickMask = async () => {
    const q = quickMask;
    if (!q) return;
    const data = await channels.read({ kind: "alpha", id: q.id });
    if (!data) return notify("error", tr("app.couldntReadTheQuickMaskIn"));
    const label = tr("app.leaveQuickMask");
    batch(label, () => {
      channels.remove(q.id, label);
      sel.setSelection(withData(sel.size, data), label);
    });
  };
  const toggleQuickMask = () => (quickMask ? void leaveQuickMask() : enterQuickMask());
  const invertQuickMask = async () => {
    if (quickMask && !(await channels.invertAlpha(quickMask.id, tr("app.invertQuickMask")))) notify("error", tr("app.couldntReadTheQuickMaskIn"));
  };
  /** The tool and colours in use before the mode took the brush and black and white: put back when it ends. */
  const beforeQuickMask = useRef<{ tool: ToolId | null; color: string; secondaryColor: string } | null>(null);
  const quickMaskKey = quickMask ? `${activeDesign.id}:${quickMask.id}` : null;
  useEffect(() => {
    if (quickMask) {
      // The label in colour under the film, and the brush on the mask.
      channels.pickQuick(quickMask.id);
      const paints = PAINT_TOOLS.includes(tool);
      if (!beforeQuickMask.current) beforeQuickMask.current = { tool: paints ? null : tool, color: brush.color, secondaryColor: brush.secondaryColor };
      // White adds to the selection, black takes away; X swaps them.
      setBrush({ color: "#ffffff", secondaryColor: "#000000" });
      if (!paints) setTool("brush");
      return;
    }
    const before = beforeQuickMask.current;
    if (!before) return;
    beforeQuickMask.current = null;
    setBrush({ color: before.color, secondaryColor: before.secondaryColor });
    if (before.tool) setTool(before.tool);
    // Entering and leaving are the events; what the tool and colours are meanwhile is the user's business.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [quickMaskKey]);

  /* ---------- Image Size and Canvas Size ---------- */

  /** The design on screen, as it is now: what a long-running resize checks it is still working on. */
  const activeRef = useRef(activeDesign);
  activeRef.current = activeDesign;

  /** Open Image Size or Canvas Size, finishing a transform or crop in progress first. */
  const openSizeDialog = (which: "imageSize" | "canvasSize") => {
    if (transform) commitTransform();
    if (crop) commitCrop();
    setContextMenu(null);
    setDialog(which);
  };

  /* ---------- Extensions ---------- */

  /** The filters and tools the running extensions provide (see lib/extensions). The editor knows them only as data. */
  const extensionStates = useExtensions();
  const extensionFilters = useMemo(() => offeredFilters(extensionStates), [extensionStates]);
  const extensionTools = useMemo(() => offeredTools(extensionStates), [extensionStates]);

  /* ---------- Scripts: the console, saved scripts, and extensions' commands — one API (see lib/scripting) ---------- */

  const extensionCommands = useMemo(() => offeredCommands(extensionStates), [extensionStates]);
  const savedScripts = useScripts().scripts;
  const scriptRunning = useRuns().running;
  /** The script console is a window of its own: it stays up while the editor is used. */
  const [scriptConsole, setScriptConsole] = useState(false);
  const liveSelection = useRef<string[]>(selectedIds);
  liveSelection.current = selectedIds;
  const liveOpen = useRef<string[]>(openIds);
  liveOpen.current = openIds;

  /**
   * What a script runs against: the documents as they stand, and the one way
   * its outcome reaches them — every document it made, changed or closed, as
   * a single undo step.
   */
  const { liveApp, reshapeDesigns: reshape, setPrint: printRun, setSelection: select } = designs;
  const scriptHost = useMemo<ScriptHost>(
    () => ({
      read: () => {
        const app = liveApp();
        // The tabs a script sees are documents': a smart object's open contents are not one.
        const open = liveOpen.current.filter((id) => app.designs.some((d) => d.id === id && !d.smartContentOf));
        return { designs: app.designs, activeId: app.activeId, print: app.print, selection: liveSelection.current, open };
      },
      actions: () => allActions(getActions()),
      apply: (outcome, label) => {
        const before = liveApp();
        // The contents of smart objects open in tabs were never the script's: each stays, after its document.
        const next = outcome.designs.flatMap((d) => [d, ...before.designs.filter((c) => c.smartContentOf?.designId === d.id)]);
        const moved = next.length !== before.designs.length || next.some((d, i) => d !== before.designs[i]) || outcome.activeId !== before.activeId;
        if (moved) {
          reshape(() => ({ designs: next, activeId: outcome.activeId }), `script:${Date.now()}`, label);
          // Refused (a shared project open to view only): nothing of the outcome is applied.
          const after = liveApp();
          if (after.designs === before.designs && after.activeId === before.activeId) return false;
        }
        // Its tabs: the documents it made have one; the contents tabs that were open stay open.
        const tabs = [...outcome.open, ...liveOpen.current.filter((id) => next.some((d) => d.id === id && d.smartContentOf))];
        if (tabs.join() !== liveOpen.current.join()) updateWs({ openDesignIds: tabs });
        const { startNumber, count, gap } = outcome.print;
        if (startNumber !== before.print.startNumber || count !== before.print.count || gap !== before.print.gap) printRun({ startNumber, count, gap });
        select(outcome.selection);
        return true;
      },
    }),
    [liveApp, reshape, printRun, select, updateWs]
  );

  /** Run a script. What it prints and how it ends go to the console; with the console shut, how it ended is a notice. */
  const runScriptText = async (source: string, name: string) => {
    const result = await startRun(name, (options) => runScript(source, scriptHost, { ...options, name }));
    if (result.ok) {
      if (!scriptConsole) notify("info", tr("app.scriptNameRan", { name }));
    } else if (!scriptConsole && !result.stopped) notify("error", tr("app.scriptNameMessage", { name, message: result.message }));
  };
  const runSavedScript = (id: string) => {
    const script = savedScripts.find((s) => s.id === id);
    if (script) void runScriptText(script.source, script.name);
  };
  /** An extension's command: through the same API, in the extension's own sandbox. */
  const runExtensionCommand = async (command: OfferedCommand, values: OptionValues = {}) => {
    const result = await startRun(command.name, (options) => runApiCommand(command, values, scriptHost, options));
    if (result.ok) {
      if (!scriptConsole) notify("info", tr("app.scriptNameRan", { name: command.name }));
    } else if (!scriptConsole && !result.stopped) notify("error", result.message);
  };
  const startExtensionCommand = (command: OfferedCommand) => (commandHasOptions(command) ? setDialog({ kind: "extensionCommand", command }) : void runExtensionCommand(command));
  /** The extension tool the Extension tool slot holds, and each tool's option values as they were last set. */
  const [extensionPick, setExtensionPick] = useState<{ extension: string; tool: string } | null>(null);
  const [extensionValues, setExtensionValues] = useState<Record<string, OptionValues>>({});
  const extensionTool: OfferedTool | null = extensionPick ? (extensionTools.find((t) => t.extension === extensionPick.extension && t.id === extensionPick.tool) ?? null) : null;
  const extensionToolKey = extensionTool ? `${extensionTool.extension}/${extensionTool.id}` : "";
  const pickExtensionTool = (t: OfferedTool) => {
    setExtensionPick({ extension: t.extension, tool: t.id });
    setTool("extension");
  };
  // The picked tool's extension was switched off, removed or failed: back to the Move tool.
  useEffect(() => {
    if (tool === "extension" && !extensionTool) setToolState("move");
  }, [tool, extensionTool]);
  /** The tool strip's Extension slot: the tools on offer, and the way to manage extensions. */
  const openExtensionTools = (event: React.MouseEvent) =>
    openContextMenu(
      event,
      [
        ...extensionTools.map((t) => ({
          label: tr("app.toolNameFromExtension", { name: t.name, extension: t.extensionName }),
          checked: tool === "extension" && extensionTool === t,
          onSelect: () => pickExtensionTool(t),
        })),
        { kind: "separator" as const },
        { label: tr("menus.manageExtensions"), onSelect: () => setDialog("extensions") },
      ],
      tr("toolbar.extensionTools")
    );

  /* ---------- Collaboration ---------- */

  /** A design's name, for "Ama is on Back". */
  const designLabel = (id: string | null): string => {
    const d = id ? state.designs.find((x) => x.id === id) : undefined;
    return d ? artboardTitle(d) : tr("collab.anotherDesign");
  };
  /** Show a design (opening its tab), and select layers on it. */
  const showDesign = (designId: string | null, elementIds: string[] = []) => {
    const d = designId ? state.designs.find((x) => x.id === designId) : undefined;
    if (!d) return;
    if (!openIds.includes(d.id)) updateWs({ openDesignIds: [...openIds, d.id] });
    if (d.id !== activeDesign.id) selectDesign(d.id);
    const here = elementIds.filter((id) => d.elements.some((e) => e.id === id));
    if (here.length) setSelection(here);
  };
  /** Go to where someone is working. */
  const goToPeer = (peer: Peer) => {
    if (!peer.presence.designId || !state.designs.some((d) => d.id === peer.presence.designId)) return notify("info", tr("collab.nameIsntOnADesignYet", { name: peer.user.name }));
    showDesign(peer.presence.designId);
  };
  /** Open a comment where it is pinned. */
  const showThread = (thread: CommentThread) => {
    showDesign(thread.anchor.designId);
    setCommentDraft(null);
    setOpenThread(thread.id);
  };
  /** The Comment tool was clicked: a new comment there — in a shared project; outside one, the way to one. */
  const startComment = (point: { x: number; y: number }, elementId: string | null) => {
    if (!collab.live) {
      notify("info", collab.account.user ? tr("collab.commentsAreForSharedProjects") : tr("collab.signInToComment"));
      return;
    }
    setOpenThread(null);
    setCommentDraft({ anchor: anchorAt(activeDesign, point, elementId) });
  };
  const runCollab = (action: "projects" | "share" | "leave" | "account") => {
    setContextMenu(null);
    if (action === "account") return setDialog({ kind: "account", mode: collab.account.user ? "profile" : "signIn" });
    if (!collab.account.user) return setDialog({ kind: "account", mode: "signIn" });
    if (action === "projects") return setDialog("sharedProjects");
    if (action === "share") return collab.live ? setDialog("share") : setDialog("sharedProjects");
    collab.leave();
  };

  /* ---------- Artboards ---------- */

  /** Smart object contents open in a tab are not a document: they have no artboards. */
  const canHaveArtboards = !isContentsDesign(activeDesign);
  const openArtboardDialog = (mode: "new" | "options") => {
    if (!canHaveArtboards) return notify("info", tr("artboards.contentsHaveNoArtboards"));
    if (transform) commitTransform();
    if (crop) commitCrop();
    setContextMenu(null);
    setDialog({ kind: "artboard", mode });
  };
  /** Add an artboard to the document of `sourceId`, and show it. */
  const addArtboardFrom = (sourceId: string, spec: NewArtboard): boolean => {
    const source = state.designs.find((d) => d.id === sourceId);
    if (!source) return false;
    if (state.designs.length >= MAX_DESIGNS) {
      notify("error", tr("app.youHaveMaxdesignsProjectsTheMost", { maxDesigns: MAX_DESIGNS }));
      return false;
    }
    // Made once, so its ids are the same however often the change is worked out.
    const board = makeArtboard(source, spec, newId);
    const added = reshapeDesigns(
      (all) => {
        const next = addArtboard(all, sourceId, board);
        return next ? { designs: next, activeId: board.id } : null;
      },
      `artboard-add:${board.id}`,
      tr("artboards.newArtboard")
    );
    if (!added) notify("error", tr("artboards.thisDocumentIsFull"));
    else notify("info", tr("artboards.addedNameWidthHeightMm", { name: spec.name, width: spec.width, height: spec.height }));
    return added;
  };
  const createArtboard = (spec: NewArtboard) => {
    if (addArtboardFrom(activeDesign.id, spec)) setDialog(null);
  };
  const duplicateArtboard = (id: string) => {
    const source = state.designs.find((d) => d.id === id);
    if (!source) return;
    addArtboardFrom(id, { name: tr("useDesigns.nameCopy", { name: artboardName(source) }), width: source.width, height: source.height, from: "copy" });
  };
  const renameArtboardTo = (id: string, name: string) => {
    reshapeDesigns((all) => ({ designs: renameArtboard(all, id, name) }), `artboard-rename:${id}`, tr("artboards.renameArtboard"));
  };
  const deleteArtboard = (id: string) => {
    const d = state.designs.find((x) => x.id === id);
    if (!d?.artboard || artboardsOf(state.designs, d).length <= 1) return;
    if (!window.confirm(tr("artboards.deleteNameYouCanUndoThis", { name: artboardName(d) }))) return;
    reshapeDesigns(
      (all) => {
        const out = removeArtboard(all, id);
        return out ? { designs: out.designs, activeId: activeDesign.id === id ? out.nextId : activeDesign.id } : null;
      },
      `artboard-delete:${id}`,
      tr("artboards.deleteArtboard")
    );
  };
  const moveArtboardBy = (id: string, by: -1 | 1) => {
    reshapeDesigns((all) => ({ designs: moveArtboard(all, id, by) }), `artboard-move:${id}:${Date.now()}`, tr("artboards.reorderArtboards"));
  };
  /** Whether an artboard is exported and printed with the document, and how many of it. */
  const setArtboardRun = (id: string, output: { include?: boolean; copies?: number }) => {
    reshapeDesigns((all) => ({ designs: setArtboardOutput(all, id, output) }), `artboard-output:${id}`, tr("artboards.artboardOutput"));
  };
  /** The artboard before or after the one on screen, round the ends. */
  const stepArtboard = (by: -1 | 1) => {
    if (artboards.length < 2) return;
    const at = artboards.findIndex((a) => a.id === activeDesign.id);
    selectDesign(artboards[(at + by + artboards.length) % artboards.length].id);
  };
  /** OK in Artboard options: the names, and the size — the layers staying where they are. */
  const saveArtboardOptions = async (options: ArtboardOptions) => {
    const id = activeDesign.id;
    setDialog(null);
    // The size first: it is worked out from the artboard as it is on screen. The names are then set on what that left.
    await cropTool.resizeCanvas({ x: 0, y: 0, width: options.width, height: options.height }, false);
    reshapeDesigns(
      (all) => ({ designs: renameDocument(renameArtboard(all, id, options.name), id, options.documentName) }),
      `artboard-options:${id}`,
      tr("artboards.artboardOptions")
    );
  };
  /** An artboard's ⋯ menu in the bar. */
  const openArtboardMenu = (id: string, x: number, y: number) => {
    const d = artboards.find((a) => a.id === id);
    if (!d) return;
    const at = artboards.indexOf(d);
    const items: MenuEntry[] = [
      {
        label: tr("artboards.artboardOptionsMenu"),
        onSelect: () => {
          if (id !== activeDesign.id) selectDesign(id);
          setDialog({ kind: "artboard", mode: "options" });
        },
      },
      { label: tr("artboards.duplicateArtboard"), onSelect: () => duplicateArtboard(id), disabled: artboards.length >= MAX_ARTBOARDS },
      { kind: "separator" },
      { label: tr("artboards.moveLeft"), onSelect: () => moveArtboardBy(id, -1), disabled: at <= 0 },
      { label: tr("artboards.moveRight"), onSelect: () => moveArtboardBy(id, 1), disabled: at >= artboards.length - 1 },
      { kind: "separator" },
      { label: tr("artboards.includeInExportsAndPrints"), checked: artboardIncluded(d), onSelect: () => setArtboardRun(id, { include: !artboardIncluded(d) }) },
      { kind: "separator" },
      { label: tr("artboards.deleteArtboard"), onSelect: () => deleteArtboard(id), disabled: artboards.length <= 1, danger: true },
    ];
    setContextMenu({ x, y, items, label: artboardName(d) });
  };

  /* ---------- Merge to Panorama ---------- */

  /** The picture and pixel layers selected: a panorama can start from them. */
  const photoLayers = designs.selectedElements.filter(isPhotoLayer);
  /** File ▸ Merge to Panorama… (Edit ▸ Auto-Align Layers…): opens on the selected pictures, if any. */
  const openPanorama = () => {
    if (transform) commitTransform();
    if (crop) commitCrop();
    setContextMenu(null);
    setDialog({ kind: "panorama", initial: photoLayers.flatMap((el) => sourceFromLayer(el) ?? []) });
  };
  /** The merged panorama goes on the label as a group of masked layers, in one undo step. */
  const applyPanorama = (merged: Merged, hide: string[]) => {
    const ids = Array.from({ length: merged.layers.length + 1 }, () => newId());
    const run = (d: LabelDesign) => {
      let i = 0;
      return placePanorama(d, merged, { hide, name: tr("panorama.groupName") }, () => ids[i++] ?? newId());
    };
    const placed = run(activeDesign);
    if (!placed) return notify("error", tr("app.thisDesignHasReachedItsLayer"));
    updateDesign((d) => run(d)?.design ?? d, `panorama:${Date.now()}`, tr("panorama.mergeToPanorama"));
    setDialog(null);
    setMaskTarget(null);
    setSelection([placed.groupId]);
    revealPanel("layers");
    const layout = merged.layout === "perspective" ? tr("panorama.perspective") : merged.layout === "cylindrical" ? tr("panorama.cylindrical") : tr("panorama.reposition");
    notify("info", tr("panorama.mergedCountPhotos", { count: merged.layers.length, layout }));
    if (merged.notes.length) notify("info", tr("panorama.perspectiveTooWideNote"));
    if (merged.dropped.length) notify("info", tr("panorama.droppedPhotos", { count: merged.dropped.length, names: merged.dropped.join(", ") }));
  };

  /* ---------- Focus Stack ---------- */

  /** File ▸ Focus Stack… (Edit ▸ Auto-Blend Layers…): opens on the selected pictures, if any, bottom layer first. */
  const openFocusStack = () => {
    if (transform) commitTransform();
    if (crop) commitCrop();
    setContextMenu(null);
    const chosen = new Set(photoLayers.map((el) => el.id));
    setDialog({ kind: "focusStack", initial: activeDesign.elements.filter((el) => chosen.has(el.id)).flatMap((el) => sourceFromLayer(el) ?? []) });
  };
  /** The stack goes on the label as a group of masked layers, a frame each, in one undo step. */
  const applyFocusStack = (stacked: Stacked, hide: string[]) => {
    const ids = Array.from({ length: stacked.layers.length + 1 }, () => newId());
    const run = (d: LabelDesign) => {
      let i = 0;
      return placePanorama(d, stacked, { hide, name: tr("focusStack.groupName") }, () => ids[i++] ?? newId());
    };
    const placed = run(activeDesign);
    if (!placed) return notify("error", tr("app.thisDesignHasReachedItsLayer"));
    updateDesign((d) => run(d)?.design ?? d, `focus-stack:${Date.now()}`, tr("focusStack.focusStack"));
    setDialog(null);
    setMaskTarget(null);
    setSelection([placed.groupId]);
    revealPanel("layers");
    notify("info", tr("focusStack.stackedCountFrames", { count: stacked.layers.length, cropped: stacked.cropped }));
    // A frame that supplies nothing was no use to the stack: said, so it can be deleted (or the threshold lowered).
    const idle = stacked.usage.filter((u) => u.share < 0.002).map((u) => u.name);
    if (idle.length) notify("info", tr("focusStack.framesThatSupplyNothing", { count: idle.length, names: idle.join(", ") }));
    if (stacked.unaligned.length) notify("info", tr("focusStack.framesNotAligned", { count: stacked.unaligned.length, names: stacked.unaligned.join(", ") }));
  };

  /* ---------- Sky Replacement ---------- */

  /** Edit ▸ Sky Replacement…: on the one selected picture or pixel layer. */
  const openSkyReplacement = () => {
    if (transform) commitTransform();
    if (crop) commitCrop();
    setContextMenu(null);
    const photo = selectedCount === 1 && isPhotoLayer(selected) ? selected : null;
    if (!photo) return notify("info", tr("sky.selectAPhotoLayer"));
    setDialog({ kind: "skyReplacement", photoId: photo.id });
  };
  /**
   * The new sky goes on as layers, in one undo step: a mask on the photo, the
   * sky behind it, and the foreground adjustments clipped to it. The photo is
   * left selected with its mask targeted, ready to paint the blend.
   */
  const applySkyReplacement = (r: SkyReplacement) => {
    const ids = [newId(), newId(), newId()];
    const run = (d: LabelDesign) => {
      let i = 0;
      return placeSkyReplacement(d, r, () => ids[i++] ?? newId());
    };
    const placed = run(activeDesign);
    if (!placed) return notify("error", tr("app.thisDesignHasReachedItsLayer"));
    updateDesign((d) => run(d)?.design ?? d, `sky-replacement:${Date.now()}`, tr("sky.skyReplacement"));
    setDialog(null);
    setSelection([r.photoId]);
    setMaskTarget(r.photoId);
    revealPanel("layers");
    notify("info", tr("sky.replacedTip"));
  };

  /* ---------- Image Trace ---------- */

  /** The pixels of the layer the Image Trace dialog is open on: undefined while they are read, null if they can't be. */
  const [traceSrc, setTraceSrc] = useState<{ id: string; px: Pixels | null } | null>(null);
  /** Image ▸ Image Trace…: the selected picture, pixel layer or smart object as vector shapes. */
  const openImageTrace = () => {
    const el = selectedCount === 1 ? selected : null;
    if (!canTrace(el)) return notify("info", tr("app.selectAPictureOrPixelLayer"));
    if (transform) commitTransform();
    if (crop) commitCrop();
    setContextMenu(null);
    setTraceSrc(null);
    setDialog({ kind: "imageTrace", id: el.id });
    void traceSource(activeDesign, el, state.print.startNumber).then(
      (px) => setTraceSrc({ id: el.id, px }),
      () => setTraceSrc({ id: el.id, px: null })
    );
  };
  /** OK in the dialog: the trace goes on the label as shape layers or paths, in one undo step. */
  const applyImageTrace = (id: string, layers: TraceLayer[], options: ApplyOptions) => {
    // The same ids both times: once to see whether it can be done, once on the design as it is when it is done.
    const ids = Array.from({ length: layers.length + 1 }, () => newId());
    const run = (d: LabelDesign) => {
      let i = 0;
      return applyTrace(d, id, layers, options, () => ids[i++] ?? newId());
    };
    const result = run(activeDesign);
    if (!result.ok) return notify("error", result.reason);
    updateDesign(
      (d) => {
        const r = run(d);
        return r.ok ? r.design : d;
      },
      `image-trace:${Date.now()}`,
      tr("app.imageTrace")
    );
    setDialog(null);
    if (options.output === "paths") {
      revealPanel("paths");
      paths.setActive({ kind: "design", id: result.pathIds[0] });
      notify("info", tr("app.tracedIntoCountPath", { count: result.layers }));
    } else {
      setMaskTarget(null);
      setSelection(result.select);
      notify("info", tr("app.tracedIntoCountShapeLayer", { count: result.layers, kept: options.keepOriginal }));
    }
  };

  /** Apply Image Size: one undo step, the selection following the label. */
  const runImageSize = async (plan: ImageSizePlan): Promise<void> => {
    const d = activeDesign;
    const selection = sel.hasSelection ? sel.selection : null;
    const label = tr("imageSize.imageSize");
    let result: ImageSizeResult;
    try {
      result = await applyImageSize(d, plan, selection);
    } catch {
      notify("error", tr("imageSize.couldntResize"));
      return;
    }
    // The design moved on while its pixels were being resampled: this was a resize of something else.
    if (activeRef.current !== d) {
      notify("error", tr("imageSize.designChangedMeanwhile"));
      return;
    }
    batch(label, () => {
      // Every layer moves and scales; linked layers on other designs stay as they are.
      void editDesigns((x) => (x.id === d.id ? result.design : x), `imageSize:${Date.now()}`, label, { sync: false });
      if (selection) sel.setSelection(result.selection, label);
    });
    const names = (list: string[]) => list.slice(0, 3).map((n) => `"${n}"`).join(", ") + (list.length > 3 ? ` +${list.length - 3}` : "");
    if (result.capped.length) notify("info", tr("imageSize.layersCapped", { names: names(result.capped), count: result.capped.length }));
    if (result.failed.length) notify("error", tr("imageSize.layersNotResampled", { names: names(result.failed), count: result.failed.length }));
  };

  /* ---------- fills ---------- */

  const fillSettings = ws.toolDefaults.fill;
  const fills = useFill({
    design: activeDesign,
    previewNumber: state.print.startNumber,
    sel,
    settings: fillSettings,
    setSettings: (patch: Partial<FillSettings>) => setToolDefaults("fill", patch),
    colors: paintColors,
    beginPaint: () => beginPaint(false),
    commitPaint,
    newPixelLayer: () => newPixelLayer(true),
    notify,
    aiRemove: ai.can("remove") || ai.can("inpaint") ? () => void gen.remove() : null,
    asCommand: designs.asCommand,
  });

  /* ---------- the Gradient tool ---------- */

  const gradientSettings = ws.toolDefaults.gradient;
  /** The brush is on a layer mask or an alpha channel: a gradient goes there too. */
  const gradientOnMask = !!(maskLayer?.mask || channels.targetAlpha);
  const gradientTool = useGradientTool({
    design: activeDesign,
    selected: selectedCount === 1 ? selected : null,
    sel,
    settings: gradientSettings,
    onMask: gradientOnMask,
    beginPaint: () => beginPaint(false),
    commitPaint,
    addElement,
    patchElements,
    batch,
    notify,
  });
  const freeformTool = useFreeformTool({
    design: activeDesign,
    selected: selectedCount === 1 ? selected : null,
    sel,
    settings: ws.toolDefaults.freeformGradient,
    color: brush.color,
    addElement,
    selectLayer: setSelectedId,
    patchElements,
    batch,
    notify,
  });
  /** The gradient fill layer the tool's options and the Gradient window edit, when one is selected. */
  const gradientLayer = gradientOnMask ? null : gradientFillLayer(selectedCount === 1 ? selected : null);
  const gradientBinding: GradientBinding = gradientLayer
    ? {
        layerName: gradientLayer.name,
        gradient: gradientLayer.adjustment.gradient,
        style: gradientLayer.adjustment.style,
        reverse: gradientLayer.adjustment.reverse,
        fit: gradientLayer.adjustment.line ? null : { angle: gradientLayer.adjustment.angle, scale: gradientLayer.adjustment.scale },
        onFit: gradientLayer.adjustment.line
          ? () => {
              const { line: _line, ...fitted } = gradientLayer.adjustment;
              void _line;
              patchElement(gradientLayer.id, { adjustment: fitted } as Partial<LabelElement>, tr("gradient.fitToLayer"));
            }
          : null,
        set: (patch) => patchElement(gradientLayer.id, { adjustment: { ...gradientLayer.adjustment, ...patch } } as Partial<LabelElement>, tr("common.gradient")),
      }
    : {
        layerName: null,
        gradient: gradientSettings.gradient,
        style: gradientSettings.style,
        reverse: gradientSettings.reverse,
        fit: null,
        onFit: null,
        set: ({ gradient, style, reverse }) =>
          setToolDefaults("gradient", { ...(gradient ? { gradient } : {}), ...(style ? { style } : {}), ...(reverse !== undefined ? { reverse } : {}) }),
      };
  /** The layer the new-adjustment window is setting, while it still exists in this document. */
  const adjustmentDialogLayer = adjustmentDialog
    ? activeDesign.elements.find((e): e is AdjustmentElement => e.id === adjustmentDialog && e.type === "adjustment") ?? null
    : null;
  // The layer went away (undone, deleted, another document shown): its window goes with it.
  useEffect(() => {
    if (adjustmentDialog && !adjustmentDialogLayer) setAdjustmentDialog(null);
  }, [adjustmentDialog, adjustmentDialogLayer]);
  /** Close the new-adjustment window. `keep` false takes away the layer it was opened for. */
  const closeAdjustmentDialog = (keep: boolean) => {
    const id = adjustmentDialog;
    setAdjustmentDialog(null);
    if (!keep && id && adjustmentDialogLayer) deleteElement(id);
  };

  /** The fill layer the Gradient window was opened for is still the one it shows. */
  const gradientFresh = !!gradientWindow?.fresh && gradientLayer?.id === gradientWindow.fresh;
  /** Close the Gradient window. `keep` false takes away the fill layer it was opened to make. */
  const closeGradientWindow = (keep: boolean) => {
    const w = gradientWindow;
    setGradientWindow(null);
    if (!w) return;
    if (!keep && w.fresh && gradientLayer?.id === w.fresh) deleteElement(w.fresh);
    // Back to the tool in use before the window took over the canvas.
    if (w.tool && tool === "gradient") setTool(w.tool);
  };
  // Another layer was picked while the window was open on a new fill layer: that layer is kept, as it is.
  useEffect(() => {
    if (gradientWindow?.fresh && gradientLayer?.id !== gradientWindow.fresh) setGradientWindow({ fresh: null, tool: null });
  }, [gradientWindow, gradientLayer?.id]);

  /** What a fill would land on, in words, for the Fill dialog. */
  const fillTargetLabel = (area: "selection" | "path") => {
    const where = area === "path" ? "path" : sel.hasSelection ? "selection" : "all";
    if (channels.targetAlpha) return tr("app.whereTheNameChannel", { area: where, name: channels.targetAlpha.name });
    if (maskLayer) return tr("app.whereTheMaskOfName", { area: where, name: maskLayer.name });
    if (selected?.type === "raster" && selectedCount === 1) return tr("app.whereName", { area: where, name: selected.name });
    return tr("app.whereANewPixelLayer", { area: where });
  };

  const openFill = (contents?: FillContents) => setDialog({ kind: "fill", contents });

  /* ---------- layer masks ---------- */

  const maskTargetLayer = () => (selectedCount === 1 ? selected : null);

  const addMask = async (kind: AddMaskKind) => {
    const el = maskTargetLayer();
    if (!el) return notify("info", tr("app.selectOneLayerToMask"));
    const mask = await buildMask(el, kind, sel.hasSelection ? sel.selection : null);
    if (!mask) return notify("info", tr("app.makeASelectionFirst"));
    rec({ type: "addMask", mask: kind }, () =>
      batch(tr("app.addLayerMask"), () => {
        patchElement(el.id, { mask });
        if (kind === "reveal-selection" || kind === "hide-selection") sel.deselect();
      })
    );
  };

  /** The Layers panel's mask button: from the selection if there is one, else reveal all. */
  const addMaskQuick = () => void addMask(sel.hasSelection ? "reveal-selection" : "reveal-all");

  const toggleMask = (id = maskTargetLayer()?.id) => {
    const el = activeDesign.elements.find((e) => e.id === id);
    if (el?.mask) patchElement(el.id, { mask: { ...el.mask, enabled: !el.mask.enabled } }, el.mask.enabled ? tr("app.disableLayerMask") : tr("app.enableLayerMask"));
  };

  const invertMask = async () => {
    const el = maskTargetLayer();
    if (!el?.mask) return;
    const mask = await invertMaskOf(el);
    if (mask) rec({ type: "invertMask" }, () => patchElement(el.id, { mask }, tr("app.invertMask")));
  };

  const applyMask = async () => {
    const el = maskTargetLayer();
    if (el?.type !== "raster" || !el.mask) return;
    const src = await applyMaskToRaster(el);
    if (!src) return notify("error", tr("app.couldntApplyTheMaskInThis"));
    rec({ type: "applyMask" }, () => patchElement(el.id, { src, mask: undefined } as Partial<LabelElement>, tr("app.applyLayerMask")));
    setMaskTarget(null);
  };

  const deleteMask = () => {
    const el = maskTargetLayer();
    if (!el?.mask) return;
    rec({ type: "deleteMask" }, () => patchElement(el.id, { mask: undefined }, tr("app.deleteLayerMask")));
    setMaskTarget(null);
  };

  const editMask = (id = maskTargetLayer()?.id) => {
    const el = activeDesign.elements.find((e) => e.id === id);
    if (!el?.mask) return;
    setSelectedId(el.id);
    setMaskTarget(el.id);
    // The mask is what gets painted now, not an alpha channel.
    if (channels.targetAlpha) channels.showComposite();
    // The retouching tools work on a mask too; anything else switches to the Brush.
    if (!MASK_BRUSH_TOOLS.includes(tool)) setTool("brush");
    notify("info", tr("app.paintingOnTheMaskOfName", { name: el.name }));
  };

  /** Delete with a pixel selection: clear pixels on a pixel layer, hide them (via the mask) on anything else. */
  const clearSelectedPixels = async () => {
    const el = maskTargetLayer();
    const s = sel.selection;
    if (!el || !s) return notify("info", tr("app.selectOneLayerToDeletePixels"));
    if (el.type === "raster" && !maskLayer) {
      const src = await clearRasterPixels(el, s);
      if (src) rec({ type: "clearPixels" }, () => patchElement(el.id, { src } as Partial<LabelElement>, tr("common.clear")));
      return;
    }
    const mask = await hideSelectionInMask(el, s);
    rec({ type: "clearPixels" }, () => patchElement(el.id, { mask }, tr("common.clear")));
  };

  const layerViaCopy = async () => {
    if (!sel.selection || !sel.hasSelection) return;
    const overrides = await copySelectedPixels(activeDesign, sel.selection, selectedCount === 1 ? selected : null, state.print.startNumber);
    if (!overrides) return notify("error", tr("app.couldntCopyThosePixelsInThis"));
    if (!rec({ type: "layerViaCopy" }, () => batch(tr("app.layerViaCopy"), () => addElement("image", overrides as Partial<LabelElement>)))) notify("error", tr("app.thisDesignHasReachedItsLayer"));
  };

  /* ---------- path commands ---------- */

  const pathOf = (target: PathTarget | null | undefined): VectorPath | null => (target ? readTarget(activeDesign, target) : null);
  const hasSegments = (path: VectorPath | null): path is VectorPath => !!path && path.subpaths.some((sp) => sp.points.length >= 2);

  /** Load a path as a selection: Make Selection, Ctrl+Enter, Ctrl-click in the Paths panel. */
  const loadPathSelection = (target: PathTarget, mode: SelectionMode = "new", feather = 0, antiAlias = true) => {
    const path = pathOf(target);
    if (!hasSegments(path)) return notify("info", tr("app.thatPathHasNoAreaTo"));
    let shape = pathToSelection(path, sel.size, { antiAlias });
    if (feather > 0) shape = featherSelection(shape, feather * shape.pxPerMm);
    sel.apply(shape, mode, tr("app.makeSelection"));
  };

  const fillPath = async (target: PathTarget, settings: FillSettings, featherMm: number, antiAlias: boolean) => {
    const path = pathOf(target);
    if (!hasSegments(path)) return notify("info", tr("app.thatPathHasNoAreaTo2"));
    setToolDefaults("fill", settings);
    await fills.run(settings, { kind: "path", path, featherMm, antiAlias }, tr("app.fillPath"));
  };

  const strokePath = async (target: PathTarget, o: StrokePathOptions) => {
    const path = pathOf(target);
    if (!hasSegments(path)) return notify("info", tr("app.thatPathHasNoSegmentsTo"));
    const paintTarget = beginPaint(o.tool === "eraser");
    if (!paintTarget) return;
    const settings = paintTarget.kind === "mask" ? paintTarget.settings : brush;
    const src = await strokePathPixels(paintTarget, path, settings, { erase: o.tool === "eraser", simulatePressure: o.simulatePressure });
    if (!src) return notify("error", tr("app.couldntStrokeThePathInThis"));
    void commitPaint(paintTarget, src, tr("app.strokePath"));
  };

  /** Make Work Path from the pixel selection; the selection gives way to the path, as in Photoshop. */
  const makeWorkPath = (tolerance: number) => {
    if (!sel.selection || !sel.hasSelection) return notify("info", tr("app.makeASelectionFirst"));
    const path = selectionToPath(sel.selection, tolerance);
    if (path.subpaths.length === 0) return notify("info", tr("app.theSelectionIsTooSmallTo"));
    batch(tr("common.makeWorkPath"), () => {
      paths.create(path, `work-from-selection:${Date.now()}`, "path");
      sel.deselect();
    });
    revealPanel("paths");
  };

  /* ---------- vector shapes: the shape tools, combining layers, and to and from selections ---------- */

  /** The custom shape and the corner radius last used, so their tools come back as they were left. */
  const [customShape, setCustomShape] = useState<ShapeKind>(DEFAULT_CUSTOM_SHAPE);
  const [roundedRadius, setRoundedRadius] = useState(DEFAULT_ROUNDED_RADIUS);
  const shapeDefaults = ws.toolDefaults.shape;
  useEffect(() => {
    if (CUSTOM_SHAPE_KINDS.includes(shapeDefaults.kind)) setCustomShape(shapeDefaults.kind);
    if (shapeDefaults.kind === "rectangle" && shapeDefaults.border.radius > 0) setRoundedRadius(shapeDefaults.border.radius);
  }, [shapeDefaults.kind, shapeDefaults.border.radius]);

  /** A shape tool in the Vector section: the Shape tool set to draw that shape. */
  const pickShapeTool = (pick: ShapeToolId | { custom: ShapeKind }) => {
    const border = shapeDefaults.border;
    if (typeof pick !== "string") setToolDefaults("shape", { kind: pick.custom });
    else if (pick === "rectangle") setToolDefaults("shape", { kind: "rectangle", border: { ...border, radius: 0 } });
    else if (pick === "rounded") setToolDefaults("shape", { kind: "rectangle", border: { ...border, radius: border.radius > 0 ? border.radius : roundedRadius } });
    else setToolDefaults("shape", { kind: SHAPE_TOOLS.find((t) => t.id === pick)?.kind ?? "rectangle" });
    setTool("shape");
  };

  /** The selected shape layers that can be combined, and whether the one selected is several components. */
  const combinable = combinableShapes(activeDesign, selectedIds);
  const mergeTarget = selectedCount === 1 && selected?.type === "shape" && hasComponentsToMerge(selected) ? selected : null;
  // Only offered where it would do something: not on a shape that is already one outline.
  const mergeable = useMemo(() => mergeWouldChange(mergeTarget), [mergeTarget]);

  const finishCombine = (outcome: CombineOutcome, label: string) => {
    if (!outcome.ok) return notify("info", outcome.reason);
    if (transform) commitTransform();
    updateDesign(() => outcome.design, `combine-shapes:${Date.now()}`, label);
    // The one layer left is selected, its outline on show for the path tools.
    setSelection([outcome.id]);
    paths.setActive({ kind: "shape", id: outcome.id });
    if (!outcome.exact) {
      notify("info", tr("app.labelTheseOutlinesMeetTooClosely", { label }));
    }
  };

  /** Layer ▸ Combine shapes: two or more shape layers into one outline. */
  const combineShapes = (op: PathOp) => finishCombine(combineShapeLayers(activeDesign, selectedIds, op), combineLabel(op));

  /** Layer ▸ Combine shapes ▸ Merge components: one layer's components, with their operations, into one outline. */
  const mergeComponentsOfShape = () => {
    if (!selected) return notify("info", tr("app.selectAShapeLayerMadeOf"));
    finishCombine(mergeShapeComponents(activeDesign, selected.id), tr("app.mergeShapeComponents"));
  };

  /** Select ▸ From shape layers: the area the selected shape layers cover, as a selection. */
  const selectionFromShapes = (mode: SelectionMode = "new") => {
    const picked = new Set(expandSelection(selectedIds, layerState));
    const shapes = activeDesign.elements.filter((e) => e.type === "shape" && picked.has(e.id));
    let area: ReturnType<typeof pathToSelection> | null = null;
    for (const s of shapes) {
      const path = readTarget(activeDesign, { kind: "shape", id: s.id });
      if (hasSegments(path)) area = applyOp(area, pathToSelection(path, sel.size), "combine");
    }
    if (!area) return notify("info", tr("app.selectOneOrMoreShapeLayers"));
    sel.apply(area, mode, tr("app.selectionFromShape"));
  };

  /** Select ▸ Make shape layer: the selection traced as a new shape layer; the selection gives way to it. */
  const shapeFromSelection = () => {
    if (!sel.selection || !sel.hasSelection) return notify("info", tr("app.makeASelectionFirst"));
    const path = selectionToPath(sel.selection, 2);
    if (path.subpaths.length === 0) return notify("info", tr("app.theSelectionIsTooSmallTo"));
    batch(tr("app.shapeFromSelection"), () => {
      const target = paths.create(path, `shape-from-selection:${Date.now()}`, "shape");
      if (!target) return;
      sel.deselect();
      setSelection([target.id]);
    });
  };

  const rasterizeVectorMask = async () => {
    const el = maskTargetLayer();
    if (!el?.vectorMask) return;
    const mask = await rasterizeVectorMaskOf(el);
    if (!mask) return notify("error", tr("app.couldntRasterizeTheVectorMaskIn"));
    const { vectorMask: _vm, ...rest } = { ...el, mask };
    void _vm;
    replaceElement(el.id, rest as LabelElement, "rasterize-vector-mask");
    if (paths.active?.target.kind === "vmask" && paths.active.target.id === el.id) paths.setActive(null);
  };

  /** Edit the selected anchors or components of the active path. */
  const editActive = (f: (path: VectorPath, keys: string[]) => VectorPath, key: string, clear = false) => {
    const a = paths.active;
    if (!a) return;
    paths.write(a.target, f(a.path, paths.anchors), key);
    if (clear) paths.setAnchors([]);
  };
  const convertAnchors = (to: "corner" | "smooth") =>
    editActive(
      (path, keys) =>
        keys.map(parseKey).reduce((p, { sub, index }) => updatePoint(p, sub, index, (pt) => (to === "corner" ? toCorner(pt) : toSmooth(p.subpaths[sub], index))), path),
      `convert-anchors:${Date.now()}`
    );
  const setComponentOps = (op: PathOp) => editActive((path, keys) => setOps(path, componentsOf(keys), op), `ops:${Date.now()}`);
  const arrangeSelectedComponents = (to: "front" | "back") => {
    const a = paths.active;
    if (!a || paths.anchors.length === 0) return;
    const { path, moved } = arrangeComponents(a.path, componentsOf(paths.anchors), to);
    paths.write(a.target, path, `arrange:${Date.now()}`);
    paths.setAnchors([...componentKeys(path, moved)]);
  };
  const deleteSelectedPathParts = () =>
    editActive(
      (path, keys) => (tool === "path-select" ? deleteComponents(path, componentsOf(keys)) : deleteAnchors(path, keys)),
      `delete-parts:${Date.now()}`,
      true
    );

  /** The operation all selected components share, or null when they differ. */
  const selectedOp = (() => {
    const a = paths.active;
    if (!a || paths.anchors.length === 0) return null;
    const ops = new Set(componentsOf(paths.anchors).map((i) => a.path.subpaths[i]?.op));
    return ops.size === 1 ? [...ops][0] ?? null : null;
  })();

  /** The label's edges for Magnetic and Content-Aware Tracing, cached per composed picture. */
  const edgeCache = useRef<{ rgba: Rgba; map: EdgeMap } | null>(null);
  const labelEdges = async () => {
    const rgba = await sel.fullRgba();
    if (!rgba) return null;
    if (edgeCache.current?.rgba !== rgba) edgeCache.current = { rgba, map: edgeMap(rgba) };
    return { map: edgeCache.current.map, pxPerMm: sel.size.pxPerMm };
  };

  /* ---------- channels ---------- */

  /** Target an alpha channel: the brush paints on it, not on a layer's mask. */
  const pickAlphaChannel = (id: string) => {
    channels.pickAlpha(id);
    setMaskTarget(null);
  };

  /** Select ▸ Save Selection…: name the selection and keep it as an alpha channel. */
  const saveSelectionAs = () => {
    if (!sel.hasSelection) return notify("info", tr("app.makeASelectionFirstThenSave"));
    setDialog({ kind: "channelName", title: tr("app.saveSelection"), initial: nextChannelName(channels.alpha) });
  };

  /** A row's right-click menu in the Channels panel. */
  const channelMenuItems = (source: ChannelSource): MenuEntry[] => {
    const alpha = source.kind === "alpha" ? channels.alpha.find((c) => c.id === source.id) : undefined;
    const items: MenuEntry[] = [
      { label: tr("app.loadAsSelection"), shortcut: "Ctrl+click", onSelect: () => void channels.load(source, "new") },
      { label: tr("app.addToSelection"), disabled: !sel.hasSelection, onSelect: () => void channels.load(source, "add") },
      { label: tr("app.subtractFromSelection"), disabled: !sel.hasSelection, onSelect: () => void channels.load(source, "subtract") },
      { label: tr("app.intersectWithSelection"), disabled: !sel.hasSelection, onSelect: () => void channels.load(source, "intersect") },
      { kind: "separator" },
      { label: tr("app.duplicateChannel"), onSelect: () => void channels.duplicate(source) },
    ];
    if (alpha) {
      items.push(
        { label: tr("app.renameChannel"), onSelect: () => setDialog({ kind: "channelName", title: tr("app.renameChannel2"), initial: alpha.name, rename: alpha.id }) },
        { label: tr("app.deleteChannel"), danger: true, onSelect: () => channels.remove(alpha.id) }
      );
    }
    return items;
  };

  /** The alpha channels switched on: seen without the colour channels the first is a grey picture; the rest are red films. */
  const channelOverlays = useMemo<ChannelOverlay[]>(() => {
    const shown = channels.alpha.filter((c) => channels.view.alphaShown.includes(c.id));
    return shown.map((c, i) => ({
      id: c.id,
      src: c.src,
      // A Quick Mask's film lies over what it selects, or what it leaves out: the user's choice.
      mode: channels.view.shown.length === 0 && i === 0 ? "gray" : c.quick && quickTint === "selected" ? "selected" : "overlay",
    }));
  }, [channels.alpha, channels.view, quickTint]);

  /* ---------- dielines: paths marked as where the label is cut (lib/dieline) ---------- */

  const showDielines = () => {
    if (!ws.dielines.show) updateWs(() => ({ dielines: { show: true } }));
  };
  const toggleDielines = () => {
    const show = !ws.dielines.show;
    updateWs(() => ({ dielines: { show } }));
    notify("info", tr("app.dielinesShownHidden", { show }));
  };

  /** A new dieline along `path` (label mm), shown and made the active path. */
  const makeDieline = (path: VectorPath, after?: () => void): string | null => {
    if (!path.subpaths.some((sp) => sp.points.length > 1) && path.subpaths.length > 0) {
      notify("info", tr("app.thereIsNoOutlineToCutAlong"));
      return null;
    }
    const id = newId();
    batch(tr("app.makeDieline"), () => {
      updateDesign((d) => addDieline(d, path, nextDieline(d), id).design, `dieline:new:${id}`);
      after?.();
    });
    paths.setActive({ kind: "design", id });
    showDielines();
    revealPanel("paths");
    return id;
  };

  /** A path of the Paths panel marked as a dieline; a layer's own path (a shape's outline, a mask) is copied into one. */
  const dielineFromPath = (target: PathTarget | null = paths.active?.target ?? null) => {
    const path = target ? readTarget(activeDesign, target) : null;
    if (!target || !path || !path.subpaths.some((sp) => sp.points.length > 1)) return notify("info", tr("app.drawOrChooseAPathToCutAlong"));
    if (target.kind !== "design") return void makeDieline(path);
    // Already one: its settings are what there is to change.
    if ((activeDesign.paths ?? []).some((p) => p.id === target.id && isDieline(p))) return dielineOptions(target.id);
    batch(tr("app.makeDieline"), () => updateDesign((d) => setDieline(d, target.id, nextDieline(d), nextDielinePathName(d)), `dieline:mark:${target.id}`));
    showDielines();
  };

  /** The outlines of the selected shape layers, as one dieline. */
  const dielineFromShapes = () => {
    const outlines = designs.selectedElements.filter((e) => e.type === "shape").flatMap((e) => readTarget(activeDesign, { kind: "shape", id: e.id })?.subpaths ?? []);
    if (outlines.length === 0) return notify("info", tr("app.selectAShapeLayerToCutAlong"));
    makeDieline({ subpaths: outlines.map((sp) => ({ ...sp, op: "combine" as const })) });
  };

  /** The pixel selection traced as a dieline; the selection gives way to it. */
  const dielineFromSelection = () => {
    if (!sel.selection || !sel.hasSelection) return notify("info", tr("app.makeASelectionFirst"));
    const path = selectionToPath(sel.selection, 2);
    if (path.subpaths.length === 0) return notify("info", tr("app.theSelectionIsTooSmallTo"));
    makeDieline(path, () => sel.deselect());
  };

  /** The label's own edge, rounded corners and all. */
  const dielineFromLabel = () => void makeDieline(rectPath(0, 0, activeDesign.width, activeDesign.height, activeDesign.border.radius));

  /** An empty dieline for the pen to draw into. */
  const drawDieline = () => {
    if (!makeDieline({ subpaths: [] })) return;
    setTool("pen");
    notify("info", tr("app.drawTheCutWithThePen"));
  };

  const dielineOptions = (id?: string) => {
    const active = paths.active?.target.kind === "design" ? paths.active.target.id : null;
    const all = (activeDesign.paths ?? []).filter(isDieline);
    const entry = all.find((p) => p.id === (id ?? active)) ?? all[0];
    if (!entry) return notify("info", tr("app.thisDesignHasNoDielineYet"));
    setDialog({ kind: "dieline", id: entry.id });
  };

  const releaseDieline = (id: string) => batch(tr("app.releaseDieline"), () => updateDesign((d) => setDieline(d, id, null), `dieline:release:${id}`));

  /** Image ▸ Dieline ▸ Add Bleed to Canvas: the label grown just enough that the artwork can run past the cut. */
  const addBleedToCanvas = () => {
    const over = bleedOverrun(activeDesign);
    if (!over) return notify("info", tr("app.theLabelAlreadyHoldsTheBleed"));
    void cropTool.resizeCanvas({ x: -over.left, y: -over.top, width: activeDesign.width + over.left + over.right, height: activeDesign.height + over.top + over.bottom }, false);
  };

  /** The Paths context menu: on the canvas with a path tool, or on a row of the Paths panel. */
  const pathMenuItems = (target: PathTarget | null = paths.active?.target ?? null): MenuEntry[] => {
    const entry = target ? paths.entries.find((e) => sameTarget(e.target, target)) : undefined;
    const items: MenuEntry[] = [];
    if (entry) {
      const t = entry.target;
      if (entry.kind === "work") {
        items.push({ label: tr("app.savePath"), onSelect: () => setDialog({ kind: "pathName", id: t.id, title: tr("app.savePath2"), initial: nextPathName(activeDesign) }) });
      }
      if (entry.kind === "saved") {
        items.push({ label: tr("app.renamePath"), onSelect: () => setDialog({ kind: "pathName", id: t.id, title: tr("app.renamePath2"), initial: entry.name }) });
      }
      items.push({ label: tr("app.duplicatePath"), onSelect: () => paths.duplicate(t) });
      if (entry.kind === "type") items.push({ label: tr("app.releaseTypeFromPath"), onSelect: () => paths.remove(t) });
      else if (entry.kind !== "shape") items.push({ label: tr("app.deletePath"), danger: true, onSelect: () => paths.remove(t) });
      if (entry.kind !== "type") {
        // Along the path's first component that has a segment, from its start.
        const start = entry.path.subpaths.find((sp) => sp.points.length > 1)?.points[0];
        const along = start ? typePathAt(entry.path, start, 1e-6) : null;
        items.push({ label: tr("app.setTypeOnPath"), disabled: !along, onSelect: () => along && setTypeOnPath(along.path) });
      }
      items.push(
        { kind: "separator" },
        { label: tr("app.makeSelection2"), shortcut: "Ctrl+Enter", onSelect: () => setDialog({ kind: "makeSelection", target: t }) },
        { label: tr("app.fillPath2"), onSelect: () => setDialog({ kind: "fillPath", target: t }) },
        { label: tr("app.strokePath2"), onSelect: () => setDialog({ kind: "strokePath", target: t }) }
      );
      if (entry.kind !== "vmask") {
        items.push({ label: tr("app.createVectorMask"), disabled: selectedCount !== 1, onSelect: () => paths.addVectorMask("path") });
      }
      if (entry.kind !== "shape") items.push({ label: tr("app.makeShapeLayer"), onSelect: paths.toShapeLayer });
      items.push({ kind: "separator" });
      if (entry.dieline) {
        items.push(
          { label: tr("app.dielineOptions"), onSelect: () => dielineOptions(t.id) },
          { label: tr("app.releaseDieline"), onSelect: () => releaseDieline(t.id) }
        );
      } else if (entry.kind !== "type") {
        items.push({ label: tr("app.makeDieline"), disabled: !entry.path.subpaths.some((sp) => sp.points.length > 1), onSelect: () => dielineFromPath(t) });
      }
      items.push({ kind: "separator" });
    }
    items.push(
      { label: tr("app.makeWorkPath"), disabled: !sel.hasSelection, onSelect: () => setDialog("makeWorkPath") },
      { label: tr("app.newPath"), onSelect: paths.newPath }
    );
    if (paths.active && paths.anchors.length > 0) {
      items.push(
        { kind: "separator" },
        { kind: "heading", label: tr("app.countAnchorSelectedAnchors", { count: paths.anchors.length }) },
        { label: tr("app.cornerPoints"), onSelect: () => convertAnchors("corner") },
        { label: tr("app.smoothPoints"), onSelect: () => convertAnchors("smooth") },
        {
          kind: "submenu",
          label: tr("app.pathOperation"),
          items: (["combine", "subtract", "intersect", "exclude"] as PathOp[]).map((op) => ({
            label: { combine: tr("common.combineShapes"), subtract: tr("app.subtractFrontShape"), intersect: tr("app.intersectShapeAreas"), exclude: tr("app.excludeOverlapping") }[op],
            checked: selectedOp === op,
            onSelect: () => setComponentOps(op),
          })),
        },
        { label: tr("app.bringComponentsToFront"), onSelect: () => arrangeSelectedComponents("front") },
        { label: tr("app.sendComponentsToBack"), onSelect: () => arrangeSelectedComponents("back") },
        { label: tool === "path-select" ? tr("app.deleteComponents") : tr("app.deleteAnchors"), danger: true, onSelect: deleteSelectedPathParts }
      );
    }
    return items;
  };

  /** Path selection tools can pick any visible shape layer's outline or type layer's path, topmost first. */
  const pickablePaths = (): { target: PathTarget; path: VectorPath }[] =>
    [...activeDesign.elements]
      .reverse()
      .filter((e) => (e.type === "shape" || isPathText(e)) && isLayerShown(e))
      .flatMap((e) => {
        const target: PathTarget = { kind: e.type === "shape" ? "shape" : "type", id: e.id };
        const path = readTarget(activeDesign, target);
        return path ? [{ target, path }] : [];
      });

  const canvasPaths: CanvasPaths = {
    active: paths.active,
    anchors: paths.anchors,
    pen: ws.toolDefaults.pen,
    pickable: pickablePaths,
    onAnchors: paths.setAnchors,
    onActivate: paths.setActive,
    onWrite: paths.write,
    onCreate: (path, key) => paths.create(path, key),
    onSelectLayer: (id) => {
      setMaskTarget(null);
      setSelectedId(id);
    },
    edges: labelEdges,
    edgesKey: activeDesign.elements,
    onContextMenu: (event) => openContextMenu(event, pathMenuItems(), tr("app.pathActions")),
  };

  /** Select and Mask ▸ OK. */
  const finishRefine = async (output: RefineOutput) => {
    const result = sel.closeRefine(true);
    if (!result) return;
    const el = maskTargetLayer();
    if (output === "selection" || !el) {
      sel.setSelection(result, tr("common.selectAndMask2"));
      return;
    }
    if (output === "mask") {
      const mask = await buildMask(el, "reveal-selection", result);
      batch(tr("common.selectAndMask2"), () => {
        if (mask) patchElement(el.id, { mask });
        sel.deselect();
      });
      return;
    }
    const overrides = await copySelectedPixels(activeDesign, result, el, state.print.startNumber);
    batch(tr("common.selectAndMask2"), () => {
      if (overrides) addElement("image", overrides as Partial<LabelElement>);
      sel.deselect();
    });
  };

  const selectedPixelLayer = selectedCount === 1 && selected && (selected.type === "image" || selected.type === "raster") ? selected : null;

  const isLayerShown = (el: LabelElement) => {
    if (!el.visible) return false;
    const chain: string[] = [];
    let g = el.groupId;
    while (g && !chain.includes(g)) {
      chain.push(g);
      const grp = (activeDesign.groups ?? []).find((x) => x.id === g);
      if (grp && !grp.visible) return false;
      g = grp?.parentId;
    }
    return true;
  };

  const patchSelectedImage = (fn: (el: ImageElement) => Partial<ImageElement>) => {
    if (selected?.type !== "image") return;
    patchElement(selected.id, fn(selected) as Partial<LabelElement>);
  };

  const deleteSelection = () => {
    if (crop) setCrop(null);
    // Deleting a group takes its contents too; say how much is going.
    const count = expandSelection(selectedIds, layerState).length;
    if (selectedGroup && count > 1 && !window.confirm(tr("app.deleteNameAndTheCountLayers", { name: selectedGroup.name, count }))) {
      return;
    }
    deleteElements(selectedIds);
  };

  const editElement = (id: string) => {
    const el = activeDesign.elements.find((e) => e.id === id);
    if (!el) return;
    setSelectedId(id);
    const tab: CategoryId =
      el.type === "text"
        ? "text"
        : el.type === "number"
          ? "numbering"
          : el.type === "image" || el.type === "raster"
            ? "effects"
            : el.type === "smart"
              ? "smart"
              : "shape";
    openProperties(tab, el.type);
    if (el.type === "text") setFocusContentNonce((n) => n + 1);
  };

  /* ---------------------------------------------------------------------
   * Menus
   * ------------------------------------------------------------------ */

  /* ---------- Home: open, create, leave ---------- */

  const openProject = (id: string) => {
    // A document opens on the artboard it last showed.
    const d = state.designs.find((x) => x.id === id);
    const show = d ? shownArtboard(d).id : id;
    if (!openIds.includes(show)) updateWs({ openDesignIds: [...openIds, show] });
    selectDesign(show);
    setView("editor");
  };

  /** Go to a layer on any design: open the design if need be, and select the layer. */
  const goToLayer = (designId: string, elementId: string) => {
    if (designId !== activeDesign.id) openProject(designId);
    setSelection([elementId]);
  };

  /** One undo step that swaps in designs worked out beforehand (a replace, a link). */
  const commitDesigns = (next: LabelDesign[], label: string, opts?: { localIds?: ReadonlySet<string>; sync?: boolean }) => {
    const byId = new Map(next.map((d) => [d.id, d]));
    return editDesigns((d) => byId.get(d.id) ?? d, `${label}:${Date.now()}`, label, opts);
  };

  const applyFindReplace = (outcome: ReplaceOutcome, label: string) => commitDesigns(outcome.designs, label, { localIds: outcome.localIds });

  const isLinked = (el: LabelElement | null | undefined) => !!el?.linkId && (linkCounts.get(el.linkId) ?? 0) > 1;

  /** The same layer on the next (or previous) design. */
  const stepLinkedLayer = (direction: 1 | -1, fromId = selected?.id) => {
    const next = fromId ? stepLinked(state.designs, activeDesign.id, fromId, direction) : null;
    if (!next) {
      notify("info", tr("app.thisLayerIsntLinkedToA"));
      return;
    }
    goToLayer(next.member.designId, next.member.elementId);
    setLinkMark({ designId: next.member.designId, elementId: next.member.elementId });
    window.clearTimeout(linkMarkTimer.current);
    linkMarkTimer.current = window.setTimeout(() => setLinkMark(null), 3000);
    notify("info", tr("app.elementnameOnDesignnameIndexOfTotal", { elementName: next.member.elementName, designName: next.member.designName, index: next.index + 1, total: next.total }));
  };

  /** Link the selected layers — or every layer — with the same layer on the other designs. */
  const linkLayers = (all: boolean) => {
    if (isContentsDesign(activeDesign)) return notify("info", tr("app.layersInsideASmartObjectCant"));
    const ids = all ? null : designs.selectedElements.map((e) => e.id);
    if (ids && ids.length === 0) return;
    const out = linkMatching(state.designs, activeDesign.id, ids);
    if (out.searched === 0) return notify("info", tr("app.thereIsNoOtherDesignTo"));
    const missed = out.unmatched.length
      ? tr("app.noMatchForUnmatchedAndCount", { unmatched: out.unmatched.slice(0, 3).map((n) => `“${n}”`).join(", "), count: out.unmatched.length > 3 ? out.unmatched.length - 3 : "", hasCount: out.unmatched.length > 3 })
      : "";
    if (out.linked === 0) {
      return notify(
        "info",
        out.matched > 0
          ? tr("app.alreadyLinkedMissed", { missed })
          : tr("app.noLayerOfTheSameKind", { missed: all ? "" : missed, all })
      );
    }
    commitDesigns(out.designs, tr("app.linkLayers"), { sync: false });
    notify(
      "info",
      tr("app.linkedMatchedLayerWithLinkedOn", { matched: out.matched, linked: out.linked, missed, sync: linkPrefs.sync })
    );
  };

  const unlinkSelected = () => {
    const ids = designs.selectedElements.filter((e) => e.linkId).map((e) => e.id);
    if (ids.length === 0) return;
    commitDesigns(unlinkLayers(state.designs, activeDesign.id, ids), tr("app.unlinkLayers"), { sync: false });
    notify("info", ids.length === 1 ? tr("app.unlinkedThisLayerNowChangesOn") : tr("app.unlinkedCountLayers", { count: ids.length }));
  };

  const createProject = (design: LabelDesign) => {
    if (state.designs.length >= MAX_DESIGNS) {
      notify("error", tr("app.youHaveMaxdesignsProjectsTheMost", { maxDesigns: MAX_DESIGNS }));
      return;
    }
    addDesign(design);
    setNewProject(null);
    setView("editor");
    notify("info", tr("app.createdNameWidthHeightMm", { name: design.name, width: design.width, height: design.height }));
  };

  /**
   * The tour, or one of its areas on its own. The editor's layout is put
   * back as it was afterwards: a panel the tour opened to point at closes
   * again, and focus mode comes back.
   */
  const tourRestore = useRef<Pick<typeof ws, "panels" | "activeTabs" | "flyout" | "focusMode"> | null>(null);
  const startTour = (only?: TourStepId) => {
    const all = tourSteps(getKeymap());
    const steps = only ? all.filter((s) => s.id === only) : all;
    if (steps.length === 0) return;
    tourRestore.current = { panels: ws.panels, activeTabs: ws.activeTabs, flyout: ws.flyout, focusMode: ws.focusMode };
    if (ws.focusMode) updateWs({ focusMode: false });
    setContextMenu(null);
    setDialog(null);
    setTourInvite(false);
    if (!only) setHelpPrefs({ invited: true });
    setTour(steps);
  };
  const endTour = (finished: boolean) => {
    const before = tourRestore.current;
    tourRestore.current = null;
    if (before) updateWs(before);
    if (finished && tour && tour.length > 1) setHelpPrefs({ toured: true });
    setTour(null);
  };

  // A new user's first time in the editor: offer the tour, once. The offer
  // counts as made as soon as it shows, so it never comes back.
  useEffect(() => {
    if (view !== "editor" || audienceOf(helpPrefs) !== "new") return;
    setTourInvite(true);
    setHelpPrefs({ invited: true });
  }, [view, helpPrefs]);

  const goHome = () => {
    // Pending crops and transforms are kept, as switching tools keeps them.
    if (transform) commitTransform();
    if (crop) commitCrop();
    setContextMenu(null);
    setSpaceHeld(false);
    setView("home");
  };

  const deleteProject = (id: string) => {
    const d = state.designs.find((x) => x.id === id);
    if (!d || documentHeads(state.designs.filter((x) => !isContentsDesign(x))).length <= 1) return;
    if (!window.confirm(tr("app.deleteNameThisRemovesTheProject", { name: d.name }))) return;
    // A project is its whole document: every artboard goes with it.
    if (d.artboard) reshapeDesigns((all) => ({ designs: removeDocument(all, id) }), `delete-document:${id}`, tr("useDesigns.closeDocument"));
    else deleteDesign(id);
  };

  const openAiPanel = () => {
    revealPanel("ai");
    if (ai.status === "offline") notify("info", tr("app.startTheLocalAiServerTo"));
  };

  /** Real documents — not smart object contents open in a tab. */
  const documents = state.designs.filter((d) => !isContentsDesign(d));
  /** One entry per document, as the tabs show it: the artboard on screen or last shown. */
  const documentList = documentHeads(documents).map(shownArtboard);
  /** What the compare view can compare against, and what the choice made is called: worked out only while it is on. */
  const compareInput = useMemo(
    () =>
      compare.state.on
        ? {
            design: activeDesign,
            others: state.designs.filter((d) => !isContentsDesign(d) && d.id !== activeDesign.id).map((d) => ({ id: d.id, name: artboardTitle(d) })),
            selected: expandSelection(selectedIds, layerState),
            pins: compare.pins,
            history: designs.history,
          }
        : null,
    [compare.state.on, compare.pins, activeDesign, state.designs, selectedIds, layerState, designs.history]
  );
  // Words, so not kept from one render to the next: they follow a change of language at once.
  const compareGroups = compareInput ? compareOptions(compareInput) : [];
  const canvasCompare: CanvasCompare | null = compareInput
    ? {
        before: compare.before,
        view: compare.state.view,
        split: compare.state.split,
        orientation: compare.state.orientation,
        swapped: compare.state.swapped,
        sourceLabel: sourceLabel(compare.state.source, compareInput),
        onSplit: compare.setSplit,
        onView: compare.setView,
      }
    : null;

  /**
   * Filter ▸ Filter graph…: the node editor for a smart object's filtering.
   * A layer that isn't a smart object is made one first, as for any smart filter.
   */
  const [graphPending, setGraphPending] = useState(false);
  const openFilterGraph = (id?: string) => {
    const el = id ? activeDesign.elements.find((e) => e.id === id) ?? null : selectedCount === 1 ? selected : null;
    if (!el || filterTarget(el) === "none") return notify("info", el ? tr("app.nameHasNothingToFilter", { name: el.name }) : tr("app.selectOneLayerToOpenIts"));
    setContextMenu(null);
    if (el.type === "smart") {
      if (transform) commitTransform();
      if (crop) commitCrop();
      return setDialog({ kind: "filterGraph", id: el.id });
    }
    if (convertSelectionToSmartObject([el.id])) {
      notify("info", tr("app.nameIsNowASmartObject", { name: el.name }));
      setGraphPending(true);
    }
  };
  // Converted for its graph: open it once the smart object is there (and selected).
  useEffect(() => {
    if (!graphPending) return;
    setGraphPending(false);
    if (selectedCount === 1 && selected?.type === "smart") setDialog({ kind: "filterGraph", id: selected.id });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [graphPending]);
  const graphLayer = typeof dialog === "object" && dialog?.kind === "filterGraph" ? activeDesign.elements.find((e) => e.id === dialog.id) : undefined;
  const graphOpen = typeof dialog === "object" && dialog?.kind === "filterGraph";
  // Its layer went away (undone, deleted, another document shown): the editor goes with it.
  useEffect(() => {
    if (graphOpen && graphLayer?.type !== "smart") setDialog(null);
  }, [graphOpen, graphLayer]);

  const smart = useSmartFilters({
    openGraph: openFilterGraph,
    design: activeDesign,
    selected,
    selectedCount,
    selectedIds,
    number: state.print.startNumber,
    selection: sel.hasSelection ? sel.selection : null,
    loadMaskAsSelection: (el, mode) => void sel.loadLayerMask(el, mode),
    designs: {
      patchElement,
      updateElement,
      convertSelectionToSmartObject,
      smartObjectViaCopy,
      smartObjectToLayers,
      replaceSmartSource,
      replaceElement,
      openSmartContents,
    },
    notify,
    exportDesign: (d) => {
      const safe = d.name.replace(/[^\w\- ]+/g, "").trim() || "smart-object";
      download(exportState([d], state.print), `${safe}.json`);
      notify("info", tr("app.exportedTheContentsOfNameImport", { name: d.name }));
    },
    openMenu: (e, items, label) => openContextMenu(e, items, label),
    cameraRawAi: cameraRawAi(ai),
    detectFaces: liquifyFaceFinder(ai),
    styleAi: styleAi(ai, () => setModelsOpen(true)),
    colors: { foreground: brush.color, background: brush.secondaryColor },
    setColorMode: (mode) => setColorMode(mode),
    asCommand: designs.asCommand,
    settle: () => {
      if (transform) commitTransform();
      if (crop) commitCrop();
    },
  });

  /**
   * Image ▸ Mode. Nothing is thrown away: Grayscale shows the design in grey
   * and RGB brings its colour back. A mode the Filter Gallery can't run in
   * switches its smart filters off (they stay in the Layers panel).
   */
  function setColorMode(mode: ColorMode, confirmed = false) {
    const cur = colorModeOf(activeDesign);
    // Duotone is set up in its dialog: the inks and their curves. (An action played back takes the design's last duotone.)
    if (mode.model === "duotone" && !confirmed && (cur.model !== "duotone" || cur.depth === mode.depth)) {
      setDialog("duotone");
      return;
    }
    if (cur.model === mode.model && cur.depth === mode.depth) return;
    const off = !galleryAllowed(mode) ? enabledGalleryFilters(activeDesign) : 0;
    if (off && !confirmed && !window.confirm(tr("app.modeCantRunTheFilterGallery", { mode: colorModeLabel(mode), off }))) return;
    rec({ type: "colorMode", mode }, () => batch(colorModeLabel(mode), () => patchDesign(convertColorMode(activeDesign, mode))));
    // A design meant for process colour is looked at as process colour.
    const proofOn = mode.model === "cmyk" && cur.model !== "cmyk" && !ws.color.proof;
    if (proofOn) setColorPrefs({ proof: true });
    notify(
      "info",
      tr("app.modeModeTheDesignShowsAnd", { mode: colorModeLabel(mode), isGrayscale: mode.model === "grayscale", name: proofOn ? color.condition.name : "", proofOn })
    );
  }

  /**
   * Image ▸ Mode ▸ Duotone…, confirmed: the design in Duotone mode with the
   * inks and curves the dialog set up (and any spot ink made for them).
   */
  function applyDuotone(next: LabelDesign) {
    const mode = colorModeOf(next);
    const inks = duotoneInks(next);
    rec({ type: "colorMode", mode }, () =>
      batch(tr("app.duotone"), () =>
        patchDesign({
          colorMode: next.colorMode,
          duotone: next.duotone,
          spotInks: next.spotInks,
          // A spot ink recoloured in the dialog repaints the layers in it.
          ...(next.elements !== activeDesign.elements ? { elements: next.elements } : {}),
        })
      )
    );
    setDialog(null);
    notify("info", tr("app.duotoneTheDesignPrintsIn", { type: duotoneTypeLabel(inks.length), inks: inks.map((i) => i.label).join(" + "), count: inks.length }));
  }

  /* ---------------------------------------------------------------------
   * Rulers and guides
   * ------------------------------------------------------------------ */

  const designGuides = activeDesign.guides ?? [];
  const setGuidePrefs = (patch: Partial<GuidePrefs>) => updateWs((p) => ({ guides: { ...p.guides, ...patch } }));
  const toggleGuidePref = (key: "showRulers" | "showGuides" | "locked" | "snap" | "smart", label: string) => {
    const on = !ws.guides[key];
    setGuidePrefs({ [key]: on });
    notify("info", tr("app.labelOnOff", { label, on }));
  };
  /* ---------------------------------------------------------------------
   * Batch processing
   * ------------------------------------------------------------------ */

  // The batch runs in the background (lib/batch): say so when one ends while its window is closed.
  const batchRun = useBatchRun();
  const batchSeen = useRef<{ id: number; status: string } | null>(null);
  useEffect(() => {
    const seen = batchSeen.current;
    batchSeen.current = batchRun ? { id: batchRun.id, status: batchRun.status } : null;
    if (!batchRun || batchRun.status === "running" || seen?.id !== batchRun.id || seen.status !== "running" || dialog === "batch") return;
    const c = countsOf(batchRun);
    const trouble = c.failed + c.skipped;
    notify(
      trouble || batchRun.status === "cancelled" ? "error" : "success",
      tr("app.batchStoppedDoneOfTotalSaved", { isCancelled: batchRun.status === "cancelled", done: c.done, total: c.total, destination: batchRun.destination, failed: c.failed ? c.failed : "", failed2: !!(c.failed), skipped: c.skipped ? c.skipped : "", skipped2: !!(c.skipped) })
    );
    // eslint-disable-next-line react-hooks/exhaustive-deps -- only the batch changing matters
  }, [batchRun]);

  /* ---------------------------------------------------------------------
   * Annotations: measurements, count markers and notes
   * ------------------------------------------------------------------ */

  const annotations = annotationsOf(activeDesign);
  const annotationSelected = hasAnnotation(annotations, annotationPick) ? annotationPick : null;
  const removeOneAnnotation = (ref: AnnotationRef) => {
    if (!hasAnnotation(annotations, ref)) return;
    setAnnotations(
      removeAnnotation(annotations, ref),
      `annotation-remove:${Date.now()}`,
      ref.kind === "measure" ? tr("app.deleteMeasurement") : ref.kind === "count" ? tr("app.removeCountMarker") : tr("app.deleteNote")
    );
  };
  const clearAnnotationKind = (kind: AnnotationKind | "all") =>
    setAnnotations(
      clearAnnotations(annotations, kind),
      `annotation-clear:${Date.now()}`,
      kind === "measure" ? tr("app.clearMeasurements") : kind === "count" ? tr("app.clearCount") : kind === "note" ? tr("app.clearNotes") : tr("app.clearAnnotations")
    );
  const toggleAnnotations = () => {
    const show = !ws.annotations.show;
    updateWs(() => ({ annotations: { show } }));
    notify("info", tr("app.annotationsShownHidden", { show }));
  };
  const printAnnotated = () => {
    if (!hasAnnotations(activeDesign)) return notify("info", tr("app.thisDesignHasNoMeasurementsCount"));
    void handlePrint(true);
  };

  /* ---------------------------------------------------------------------
   * Slices: pieces of the label exported as pictures of their own
   * ------------------------------------------------------------------ */

  const designSlices = slicesOf(activeDesign);
  const sliceSelected = slicePick && designSlices.some((s) => s.id === slicePick) ? slicePick : null;
  /** Replace the slices, as one undo step called `label` (calls sharing `key` in quick succession are one step). */
  const setSlices = (next: Slice[], key: string, label: string) => updateDesign((d) => withSlices(d, next), key, label);
  const patchSlice = (id: string, patch: Partial<Omit<Slice, "id">>) =>
    updateDesign(
      (d) =>
        withSlices(
          d,
          slicesOf(d).map((s) => {
            if (s.id !== id) return s;
            const name = patch.name === undefined ? s.name : cleanSliceName(patch.name);
            const { name: _old, ...rest } = s;
            void _old;
            return { ...rest, ...(name ? { name } : {}), ...clampToLabel({ x: patch.x ?? s.x, y: patch.y ?? s.y, width: patch.width ?? s.width, height: patch.height ?? s.height }, d) };
          })
        ),
      `slice-edit-${id}`,
      patch.name !== undefined ? tr("app.renameSlice") : tr("app.editSlice")
    );
  const divideSlice = (across: number, down: number) => {
    const next = divideSlices(activeDesign, sliceSelected, across, down);
    setSlices(next, `slice-divide:${Date.now()}`, sliceSelected ? tr("app.divideSlice") : tr("app.divideIntoSlices"));
    setSlicePick(null);
  };
  const slicesFromGuideLines = () => {
    const next = slicesFromGuides(activeDesign);
    if (!next) return notify("info", tr("app.noGuidesCrossTheLabelAdd"));
    setSlices(next, `slice-guides:${Date.now()}`, tr("app.slicesFromGuides"));
    setSlicePick(null);
  };
  const removeSlice = (id: string) => {
    setSlices(designSlices.filter((s) => s.id !== id), `slice-remove:${Date.now()}`, tr("app.deleteSlice"));
    if (slicePick === id) setSlicePick(null);
  };
  const clearSlices = () => {
    if (!designSlices.length) return;
    setSlices([], `slice-clear:${Date.now()}`, tr("app.clearSlices"));
    setSlicePick(null);
  };
  /* ---------------------------------------------------------------------
   * Colour management: soft-proofing and the gamut warning
   * ------------------------------------------------------------------ */
  const toggleProof = () => {
    const proof = !ws.color.proof;
    setColorPrefs({ proof });
    notify("info", proof ? tr("app.proofColorsTheCanvasShowsDesign", { name: color.condition.name }) : tr("app.proofColorsOffTheCanvasShows"));
  };
  const toggleGamutWarning = () => {
    const gamutWarning = !ws.color.gamutWarning;
    setColorPrefs({ gamutWarning });
    notify("info", gamutWarning ? tr("app.gamutWarningWhatNameCantPrint", { name: color.condition.name }) : tr("app.gamutWarningOff"));
  };
  /** View ▸ Color Vision ▸ …: picking the one on turns it off again, as a checked menu item does. */
  const setColorVision = (vision: Vision) => {
    const next: Vision = ws.color.vision === vision ? "normal" : vision;
    setColorPrefs({ vision: next });
    notify(
      "info",
      next === "normal"
        ? tr("app.colorVisionOff")
        : tr("app.colorVisionOn", { vision: VISION_LABELS[next], severity: ws.color.visionSeverity, partial: ws.color.visionSeverity < 100 })
    );
  };
  const nextColorVision = () => setColorVision(nextVision(ws.color.vision));
  /** A colour vision finding put right: one colour of the pair swapped for the suggested one, as one undo step. */
  const fixVisionIssue = (issue: VisionIssue) => {
    const fix = issue.fix;
    if (!fix) return;
    if (fix.where === "data") {
      const data = state.print.data;
      if (!data) return;
      const next = replaceDataColor(data, issue.layers.map((l) => l.id), fix.from, fix.to);
      if (next !== data) setPrint({ data: next });
    } else {
      const next = replaceColors(activeDesign, new Map([[fix.from, fix.to]]));
      if (next === activeDesign) return;
      batch(tr("app.colorVisionFix"), () =>
        patchDesign({ background: next.background, border: next.border, elements: next.elements, ...(next.smartObjects ? { smartObjects: next.smartObjects } : {}) })
      );
    }
    notify("info", tr("app.colorVisionFixed", { from: fix.from.toUpperCase(), to: fix.to.toUpperCase() }));
  };
  const ignoreVisionIssue = (id: string) => {
    const ignored = activeDesign.colorVision?.ignored ?? [];
    if (!ignored.includes(id)) batch(tr("app.colorVisionIgnore"), () => patchDesign({ colorVision: { ignored: [...ignored, id] } }));
  };
  const restoreVisionIssues = () => batch(tr("app.colorVisionRestore"), () => patchDesign({ colorVision: undefined }));
  /** Swap colours of the design for the nearest that print, as one undo step. */
  const pullColorsBack = (to: Map<string, string>) => {
    const next = replaceColors(activeDesign, to);
    if (next === activeDesign) return;
    batch(to.size === 1 ? tr("app.pullColorIntoGamut") : tr("app.pullColorsIntoGamut"), () =>
      patchDesign({ background: next.background, border: next.border, elements: next.elements, ...(next.smartObjects ? { smartObjects: next.smartObjects } : {}) })
    );
    notify("info", tr("app.colourPulledBackToWhatName", { size: to.size, name: color.condition.name }));
  };

  const toggleSlices = () => {
    const show = !ws.slices.show;
    updateWs(() => ({ slices: { show } }));
    notify("info", tr("app.slicesShownHidden", { show }));
  };
  const exportSlices = () => {
    if (!designSlices.length) {
      setTool("slice");
      return notify("info", tr("app.thereAreNoSlicesYetDrag"));
    }
    openExport("slices");
  };

  /** View ▸ Guides ▸ New Guides from Shape: edges and centres of each selected layer (or group). */
  const guidesFromShape = () => {
    if (selectedIds.length === 0) return notify("info", tr("app.selectALayerToMakeGuides"));
    const made: Guide[] = [];
    for (const id of selectedIds) {
      const ids = expandSelection([id], layerState);
      const pts = activeDesign.elements.filter((e) => ids.includes(e.id)).flatMap((e) => outlineOf(e));
      if (pts.length === 0) continue;
      const xs = pts.map((p) => p.x);
      const ys = pts.map((p) => p.y);
      const x = Math.min(...xs);
      const y = Math.min(...ys);
      made.push(...guidesFromBox({ x, y, width: Math.max(...xs) - x, height: Math.max(...ys) - y }, id));
    }
    const next = mergeGuides(designGuides, made);
    if (next.length === designGuides.length) return notify("info", tr("app.thoseGuidesAreAlreadyThere"));
    setGuides(next, "guide-shape");
    if (!ws.guides.showGuides) setGuidePrefs({ showGuides: true });
  };

  /* ---------------------------------------------------------------------
   * Actions: recording and playing
   * ------------------------------------------------------------------ */

  /** Where the steps being recorded go: a new action, or the end of one already there. */
  const recordTarget = useRef<{ kind: "new"; name: string } | { kind: "append"; id: string; name: string } | null>(null);
  const [playing, setPlaying] = useState<{ name: string; step: number; total: number; label: string } | null>(null);
  const stopRequested = useRef(false);

  // Playing waits for the editor to show each step before the next: the
  // commands read what is selected, and what is selected is the render's.
  const [, setRenderTick] = useState(0);
  const renderWaiters = useRef<(() => void)[]>([]);
  useEffect(() => {
    if (renderWaiters.current.length === 0) return;
    const waiting = renderWaiters.current;
    renderWaiters.current = [];
    waiting.forEach((resolve) => resolve());
  });
  const nextRender = () =>
    new Promise<void>((resolve) => {
      renderWaiters.current.push(resolve);
      setRenderTick((t) => t + 1);
    });

  const startRecording = (target: { kind: "new"; name: string } | { kind: "append"; id: string; name: string }) => {
    if (playing) return;
    recordTarget.current = target;
    designs.startRecording();
    notify("info", tr("app.recordingNameWorkAsUsualEach", { name: target.name }));
  };

  /** Stop recording; `keep: false` throws the steps away. */
  const stopRecording = (keep = true) => {
    const items = designs.stopRecording();
    const target = recordTarget.current;
    recordTarget.current = null;
    if (!keep || !target) {
      notify("info", tr("app.recordingCancelledNothingWasSaved"));
      return;
    }
    const steps = toSteps(items);
    if (steps.length === 0) {
      notify("info", tr("app.nothingWasRecordedSoNameWasnt", { name: target.name, isNew: target.kind === "new" }));
      return;
    }
    const result = target.kind === "new" ? createAction(target.name, steps) : appendSteps(target.id, steps);
    const skipped = steps.filter(isUnsupported).length;
    if (!result.ok) {
      notify("error", result.message);
      return;
    }
    notify(
      skipped ? "error" : "info",
      tr("app.savedNameCountStepSkippedCant", { name: target.name, count: steps.length, skipped: skipped ? skipped : "", skipped2: !!(skipped) })
    );
  };

  /** One command of a step, run through the same code as the menus. The reason it couldn't run, or null. */
  const runCommand = async (c: ActionCommand): Promise<string | null> => {
    const one = selectedCount === 1 ? selected : null;
    const needsLayer = "it needs one selected layer";
    const needsPixels = "it needs a pixel selection, and there is none";
    switch (c.type) {
      case "filter":
        return smart.applyRecorded(one, c.settings);
      case "fill":
        return (await fills.run(c.settings)) ? null : "the fill didn’t apply";
      case "selectAll":
        sel.selectAll();
        return null;
      case "deselect":
        sel.deselect();
        return null;
      case "invertSelection":
        sel.invert();
        return null;
      case "reselect":
        if (!sel.canReselect) return "there is no earlier selection to bring back";
        sel.reselect();
        return null;
      case "modifySelection":
        if (!sel.hasSelection) return needsPixels;
        sel.modify(c.modify, c.amount);
        return null;
      case "selectShape":
        await sel.handleGesture({ kind: c.shape, rect: c.rect, mode: c.mode });
        return null;
      case "selectLasso":
        await sel.handleGesture({ kind: "lasso", points: c.points, mode: c.mode });
        return null;
      case "addMask":
        if (!one) return needsLayer;
        if ((c.mask === "reveal-selection" || c.mask === "hide-selection") && !sel.hasSelection) return needsPixels;
        await addMask(c.mask);
        return null;
      case "invertMask":
      case "applyMask":
      case "deleteMask":
        if (!one) return needsLayer;
        if (!one.mask) return tr("app.nameHasNoLayerMask", { name: one.name });
        if (c.type === "applyMask" && one.type !== "raster") return `only pixel layers can have their mask applied, and “${one.name}” is a ${layerTypeName(one.type)} layer`;
        if (c.type === "invertMask") await invertMask();
        else if (c.type === "applyMask") await applyMask();
        else deleteMask();
        return null;
      case "clearPixels":
        if (!one) return needsLayer;
        if (!sel.hasSelection) return needsPixels;
        await clearSelectedPixels();
        return null;
      case "layerViaCopy":
        if (!sel.hasSelection) return needsPixels;
        await layerViaCopy();
        return null;
      case "rasterize":
        if (!one) return needsLayer;
        if (one.type === "image" || one.type === "raster") return null;
        return (await smart.rasterize(one)) ? null : tr("app.nameCouldntBeRasterized", { name: one.name });
      case "convertToSmartObject":
        if (selectedIds.length === 0) return "it needs selected layers";
        smart.commands.convertToSmartObject();
        return null;
      case "duplicateLayers":
        if (selectedIds.length === 0) return "it needs selected layers";
        duplicateSelected();
        return null;
      case "groupLayers":
        if (selectedIds.length === 0) return "it needs selected layers";
        groupSelected();
        return null;
      case "ungroupLayers":
        if (!selectedGroup) return "it needs a selected group";
        ungroupSelected();
        return null;
      case "arrange":
        if (selectedIds.length === 0) return "it needs selected layers";
        arrangeSelected(c.to);
        return null;
      case "reorder":
        if (!selected && !selectedGroup) return "it needs a selected layer";
        reorderSelected(c.direction);
        return null;
      case "align":
        if (selectedIds.length === 0) return "it needs selected layers";
        alignSelection(c.alignment, c.target);
        return null;
      case "distribute":
        if (selectedIds.length < 2) return "it needs at least two selected layers";
        distributeSelection(c.direction);
        return null;
      case "colorMode":
        setColorMode(c.mode, true);
        return null;
      case "colorRange":
        return sel.applyColorRange(c.settings, c.mode);
    }
  };

  /** One op of a step on the document showing now. The reason it couldn't, or null. */
  const runOp = async (op: StepOp): Promise<string | null> => {
    const design = activeDesign;
    switch (op.op) {
      case "command":
        return runCommand(op.command);
      case "editLayers": {
        const ids = resolveTarget(design, selectedIds, op.target);
        if (!ids.ok) return ids.error;
        const patches = editPatches(design, ids.value, op);
        if (!patches.ok) return patches.error;
        patchElements(patches.value, `action:${Date.now()}`);
        return null;
      }
      case "addLayer":
        return addElement(op.element.type, structuredClone(op.element) as Partial<LabelElement>) ? null : "this design has reached its layer limit";
      case "deleteLayers": {
        const ids = resolveTarget(design, selectedIds, op.target);
        if (!ids.ok) return ids.error;
        deleteElements(ids.value);
        return null;
      }
      case "selectLayers": {
        const ids = selectionFor(design, op);
        if (!ids.ok) return ids.error;
        setSelection(ids.value);
        return null;
      }
      case "setDocument":
        patchDesign(op.patch);
        return null;
      case "addGuides":
        setGuides([...designGuides, ...op.guides.map((g) => ({ ...g, id: newId() }))], `action-guides:${Date.now()}`);
        return null;
      case "clearGuides":
        if (designGuides.length) setGuides([], `action-guides:${Date.now()}`);
        return null;
      case "unsupported":
        return op.reason;
    }
  };
  /** The steps recorded so far, for the Actions panel to show as they come. */
  const liveSteps = useMemo(() => (designs.recording ? toSteps(designs.recorded) : []), [designs.recording, designs.recorded]);

  /** The newest render's runOp: what is selected changes as the steps play. */
  const runOpRef = useRef(runOp);
  runOpRef.current = runOp;

  /**
   * Play an action on the document showing now: every step that is switched
   * on, in order, through the same code as doing it by hand — as one undo
   * step. If a step can't apply, playing stops and what it had done is
   * undone, so a document is never left half done.
   */
  const playAction = async (action: ActionDef) => {
    if (playing || designs.recording) return;
    const steps = action.steps.filter(playable);
    if (steps.length === 0) {
      notify("info", tr("app.nameHasNoStepsSwitchedOn", { name: action.name }));
      return;
    }
    if (transform) commitTransform();
    if (crop) commitCrop();
    const before = designs.mark();
    stopRequested.current = false;
    playbackRef.current = { notes: [] };
    const end = designs.beginGroup(tr("app.actionName", { name: action.name }));
    let failure: { index: number; label: string; error: string } | null = null;
    let done = 0;
    try {
      for (const [index, step] of steps.entries()) {
        if (stopRequested.current) break;
        setPlaying({ name: action.name, step: index + 1, total: steps.length, label: step.label });
        await nextRender();
        for (const op of step.ops) {
          const notes = playbackRef.current;
          if (notes) notes.notes = [];
          let error: string | null;
          try {
            error = await runOpRef.current(op);
          } catch (e) {
            error = e instanceof Error ? e.message : tr("app.somethingWentWrong");
          }
          error ??= playbackRef.current?.notes.find((n) => n.tone === "error")?.message ?? null;
          if (error) {
            failure = { index, label: step.label, error };
            break;
          }
          await nextRender();
        }
        if (failure) break;
        done++;
      }
    } finally {
      end();
      playbackRef.current = null;
      setPlaying(null);
    }
    const changed = designs.mark() !== before;
    if (failure) {
      if (changed) designs.undo();
      notify(
        "error",
        tr("app.nameStoppedAtStepIndexLabel", { name: action.name, index: failure.index + 1, label: failure.label, error: failure.error.replace(/\.$/, ""), changed })
      );
    } else if (done < steps.length) {
      notify("info", tr("app.stoppedNameAfterDoneOfCount", { name: action.name, done, count: steps.length }));
    } else {
      notify("info", changed ? tr("app.playedNameDoneStepUndoTakes", { name: action.name, done }) : tr("app.playedNameItChangedNothingHere", { name: action.name }));
    }
  };

  const cmd: MenuCommands = {
    ...smart.commands,
    filterGraph: () => openFilterGraph(),
    setColorMode,
    home: goHome,
    newProject: () => setNewProject({}),
    newDesign: (preset: Preset) => {
      addDesign(preset.create());
      notify("info", tr("app.addedLabel", { label: preset.label }));
    },
    openDesign: (id) => {
      if (!openIds.includes(id)) updateWs({ openDesignIds: [...openIds, id] });
      selectDesign(id);
    },
    closeTab,
    placeEmbedded: () => openPlaceDialog(null),
    importFile: () => importRef.current?.click(),
    exportAll: () => {
      download(exportJson("all"), "label-designs.json");
      notify("success", tr("app.exportedAllDesigns"));
    },
    exportActive: () => {
      const safe = activeDesign.name.replace(/[^\w\- ]+/g, "").trim() || "label-design";
      download(exportJson("active"), `${safe}.json`);
      notify("success", tr("app.exportedName", { name: activeDesign.name }));
    },
    // The design is the document: with artboards, all of them are copied (or deleted) together.
    duplicateDesign: () => {
      if (!activeDesign.artboard) return duplicateDesign();
      const copyName = tr("useDesigns.nameCopy", { name: activeDesign.name });
      const ids = Array.from({ length: 4 + artboards.reduce((n, a) => n + a.elements.length + 1, 0) }, () => newId());
      reshapeDesigns(
        (all) => {
          let i = 0;
          return duplicateDocument(all, activeDesign.id, copyName, () => ids[i++] ?? newId());
        },
        `duplicate-document:${ids[0]}`,
        tr("useDesigns.newDocument")
      );
    },
    deleteDesign: () => {
      if (documentList.length <= 1) return;
      if (!window.confirm(tr("app.deleteNameYouCanUndoThis", { name: activeDesign.name }))) return;
      if (activeDesign.artboard) {
        const id = activeDesign.id;
        reshapeDesigns((all) => ({ designs: removeDocument(all, id) }), `delete-document:${id}`, tr("useDesigns.closeDocument"));
      } else deleteDesign(activeDesign.id);
    },
    artboard: (action) => {
      if (action === "new" || action === "options") openArtboardDialog(action);
      else if (action === "duplicate") duplicateArtboard(activeDesign.id);
      else if (action === "delete") deleteArtboard(activeDesign.id);
      else stepArtboard(action === "next" ? 1 : -1);
    },
    print: () => void handlePrint(),
    batch: () => setDialog("batch"),
    dataMerge: () => setDialog("dataMerge"),
    panorama: openPanorama,
    focusStack: openFocusStack,
    skyReplacement: openSkyReplacement,
    extensions: () => setDialog("extensions"),
    scriptConsole: () => setScriptConsole(true),
    runSavedScript,
    extensionCommand: startExtensionCommand,
    stopScript: stopRun,
    collab: runCollab,
    exportImage: () => openExport(),
    quickExport,
    exportGif: openGifExport,
    saveProject,
    openProject: () => projectRef.current?.click(),
    autosave: () => setDialog("autosave"),

    // Undo during Free Transform throws the transform away first.
    undo: () => (transform ? cancelTransform() : undo()),
    redo: () => (transform ? cancelTransform() : redo()),
    duplicate: duplicateSelected,
    deleteSelection,
    selectAll,
    deselect: () => setSelection([]),
    appearance: () => setDialog("appearance"),

    crop: () => selected && startCrop(selected.id),
    cropCanvas: () => {
      if (crop) commitCrop();
      setTool("crop");
    },
    revealAll: () => void cropTool.revealAll(),
    imageSize: () => openSizeDialog("imageSize"),
    imageTrace: openImageTrace,
    canvasSize: () => openSizeDialog("canvasSize"),
    clearCrop: () => patchSelectedImage((el) => clearCrop(el)),
    effects: () => effectTarget && openEffects(effectTarget.id),
    addEffect: (kind) => addEffect(kind),
    applyEffectPreset: (key) => applyEffectPreset(key),
    clearEffects: () => effectTarget && updateEffects(effectTarget.id, () => [], tr("app.clearEffects")),
    flip: (axis) => patchSelectedImage((el) => (axis === "x" ? { flipX: !el.flipX } : { flipY: !el.flipY })),
    replaceImage: () => selected?.type === "image" && openPlaceDialog(selected.id),
    setFit: (fit) => patchSelectedImage(() => ({ fit })),

    addLayer: (type) => createLayer(type, null),
    newPixelLayer: () => void newPixelLayer(),
    newAdjustmentLayer: (k) => void newAdjustmentLayer(k),
    toggleClip: () => {
      if (selected?.type === "adjustment")
        patchElement(selected.id, { clip: selected.clip ? undefined : true } as Partial<LabelElement>, selected.clip ? tr("app.releaseClippingMask") : tr("app.createClippingMask"));
    },
    group: groupSelected,
    ungroup: ungroupSelected,
    addAutoLayout: addAutoLayoutToSelection,
    removeAutoLayout: () => selectedGroup && removeAutoLayoutFrom(selectedGroup.id),
    setShapeKind: (shapeKind) => {
      setToolDefaults("shape", { kind: shapeKind });
      setTool("shape");
    },
    arrange: arrangeSelected,
    reorder: reorderSelected,
    align: (a) => alignSelection(a),
    alignToLabel: (a) => alignSelection(a, "canvas"),
    distribute: distributeSelection,
    toggleVisible: () => (selected || selectedGroup) && toggleVisible((selected ?? selectedGroup)!.id),
    setColorTag: (tag) =>
      updateDesign((d) => {
        const paint = <T extends { id: string; colorTag?: LayerColorTag }>(item: T): T => {
          if (!selectedIds.includes(item.id)) return item;
          const { colorTag: _old, ...rest } = item;
          void _old;
          return (tag ? { ...rest, colorTag: tag } : rest) as T;
        };
        return { ...d, elements: d.elements.map(paint), ...(d.groups ? { groups: d.groups.map(paint) } : {}) };
      }, `color-tag:${Date.now()}`),
    properties: (next) => openProperties(next),
    blendingOptions: () => openLayerStyle(),
    copyLayerStyle,
    pasteLayerStyle,
    clearLayerStyle,
    pasteFromClipboard: () => void pasteFromClipboard({ quiet: false }),

    zoomIn: () => stepZoom(1),
    zoomOut: () => stepZoom(-1),
    fit: () => setZoom(0),
    actualSize: () => zoomTo(1),
    zoomTo: (percent) => zoomTo(percent / 100),
    toggleGrid: () => setShowGrid((g) => !g),
    toggleSnap: () => setSnap((s) => !s),
    printAnnotated,
    toggleAnnotations,
    toggleSlices,
    toggleProof,
    toggleCompare: compare.toggle,
    flipCompare: compare.flip,
    compareWithoutSelected: () => compare.open({ kind: "withoutSelected" }),
    toggleGamutWarning,
    colorVision: setColorVision,
    nextColorVision,
    proofSetup: () => setDialog("proofSetup"),
    separationsPreview: () => setDialog("separations"),
    exportSlices,
    clearSlices,
    removeSlice,
    clearAnnotations: clearAnnotationKind,
    removeAnnotation: removeOneAnnotation,
    toggleRulers: () => toggleGuidePref("showRulers", tr("common.rulers")),
    toggleGuides: () => toggleGuidePref("showGuides", tr("common.guides")),
    toggleLockGuides: () => toggleGuidePref("locked", tr("app.guidesLocked")),
    toggleSnapGuides: () => toggleGuidePref("snap", tr("common.snapToGuides")),
    toggleSmartGuides: () => toggleGuidePref("smart", tr("common.smartGuides")),
    newGuide: () => setDialog({ kind: "newGuide" }),
    newGuideLayout: () => setDialog("guideLayout"),
    guidesFromShape,
    clearGuides: () => {
      if (designGuides.length) setGuides([], "guide-clear");
    },
    clearCanvasGuides: () => setGuides(designGuides.filter((g) => g.layerId), "guide-clear-canvas"),
    clearLayerGuides: () =>
      setGuides(designGuides.filter((g) => !g.layerId || !selectedIds.includes(g.layerId)), "guide-clear-layer"),
    guideOptions: () => setDialog("guideOptions"),
    editGuide: (id) => !ws.guides.locked && setDialog({ kind: "newGuide", editId: id }),
    deleteGuide: (id) => !ws.guides.locked && setGuides(designGuides.filter((g) => g.id !== id), "guide-delete"),
    setRulerUnit: (unit) => activeDesign.unit !== unit && patchDesign({ unit }),
    toggleFocus: () => updateWs((p) => ({ focusMode: !p.focusMode })),
    togglePanel,
    toggleBar: (key) => updateWs((p) => ({ [key]: !p[key] })),
    setToolbarSide: (toolbarSide) => updateWs({ toolbarSide }),
    setOptionsOverflow: (optionsBarOverflow) => updateWs({ optionsBarOverflow }),
    toggleAutoCompact: () => updateWs((p) => ({ autoCompact: !p.autoCompact })),
    resetWorkspace,
    switchWorkspace: workspaces.switchTo,
    switchTheme: theme.switchTo,
    setLanguage: (choice) =>
      void setLocale(choice).catch(() => notify("error", tr("appearanceDialog.thatLanguageCouldntBeLoaded"))),
    resetLayout: workspaces.reset,
    saveWorkspaceChanges: workspaces.saveChanges,
    newWorkspace: () => setDialog("newWorkspace"),
    manageWorkspaces: () => setDialog("manageWorkspaces"),
    shortcuts: () => setDialog("shortcuts"),
    helpIndex: () => setDialog("help"),
    tour: () => startTour(),
    toggleLearningAids: () => setHelpPrefs({ aids: !helpPrefs.aids }),
    presetLibrary: () => setDialog("presets"),
    findReplace: () => setFindOpen(true),
    checkSpelling,
    linkMatching: linkLayers,
    unlinkLayers: unlinkSelected,
    stepLinked: (direction) => stepLinkedLayer(direction),
    setLinkSync: setLinkPrefs,
    memory: openMemory,
    clearHistory: purgeHistory,
    setTool,
    setMode: (next: EditMode) => changeMode(next),
    motion: (command) => {
      const ids = expandSelection(selectedIds, layerState);
      if (command === "toggle") motion.toggle();
      else if (command === "start") (motion.pause(), motion.seek(0));
      else if (command === "end") (motion.pause(), motion.seek(motion.motion.duration));
      else if (command === "back") motion.step(-1);
      else if (command === "forward") motion.step(1);
      else if (command === "loop") motion.setLoop(!motion.loop);
      else if (command === "trimIn") motion.trim(ids, "in");
      else if (command === "trimOut") motion.trim(ids, "out");
      else setDialog("motionExport");
    },

    selectAllPixels: sel.selectAll,
    deselectPixels: sel.deselect,
    reselect: sel.reselect,
    // In Quick Mask mode the mask is the selection: Inverse turns it over.
    inverse: quickMask ? () => void invertQuickMask() : sel.invert,
    toggleQuickMask,
    selectSubject: () => sel.selectSubject("new"),
    selectBackground: () => sel.selectSubject("new", true),
    selectSky: () => sel.selectByText(SKY_PROMPT, "new"),
    selectByDescription: () => setDialog("describe"),
    selectAndMask: () => void sel.openRefine(),
    colorRange: () => {
      if (sel.refine) return notify("info", tr("app.finishSelectAndMaskFirst"));
      void sel.openColorRange();
    },
    modifySelection: (modify) => sel.hasSelection && setDialog({ kind: "modify", modify }),
    loadLayerPixels: () => selected && void sel.loadLayerPixels(selected),
    loadLayerMask: () => selected && void sel.loadLayerMask(selected),
    layerViaCopy: () => void layerViaCopy(),

    addMask: (kind) => void addMask(kind),
    toggleMask: () => toggleMask(),
    invertMask: () => void invertMask(),
    applyMask: () => void applyMask(),
    deleteMask,
    editMask: () => (maskLayer ? setMaskTarget(null) : editMask()),

    transform: (mode) => startTransform(mode),
    contentAwareScale: startContentAwareScale,
    transformRotate: (deg) => transformNow((s) => rotateSession(s, deg)),
    transformFlip: (axis) => transformNow((s) => flipSession(s, axis)),
    applyTransform: () => commitTransform(),
    cancelTransform,
    resetTransform: () => transform && setTransform(resetSession(transform)),
    warpStyle: (style) => transform && !transform.contentAware && setTransform(setWarpStyle({ ...transform, mode: "warp" }, style)),

    fill: (contents) => openFill(contents),
    quickFill: (contents) => void fills.quickFill(contents, false),
    definePattern: () => setDialog("definePattern"),
    patternMaker: () => setDialog("patternMaker"),
    colorPalette: (tab = "harmony") => setDialog({ kind: "palette", tab }),
    generativeFill: () => openAiPanel(),
    generativeRemove: () => void gen.remove(),
    generativeExpand: () => selected?.type === "image" && setDialog({ kind: "expand", id: selected.id }),
    removeBackground: () => selectedPixelLayer && void gen.removeBackground(selectedPixelLayer),
    generateSimilar: () => selectedPixelLayer && void gen.similar(selectedPixelLayer),
    generateImage: () => openAiPanel(),
    aiModels: () => setModelsOpen(true),

    pathMakeSelection: () => paths.active && setDialog({ kind: "makeSelection", target: paths.active.target }),
    pathFill: () => paths.active && setDialog({ kind: "fillPath", target: paths.active.target }),
    pathStroke: () => paths.active && setDialog({ kind: "strokePath", target: paths.active.target }),
    makeWorkPath: () => (sel.hasSelection ? setDialog("makeWorkPath") : notify("info", tr("app.makeASelectionFirst"))),
    combineShapes,
    mergeShapeComponents: mergeComponentsOfShape,
    selectionFromShapes: () => selectionFromShapes(),
    shapeFromSelection,
    dielineFromPath: () => dielineFromPath(),
    dielineFromShapes,
    dielineFromSelection,
    dielineFromLabel,
    drawDieline,
    dielineOptions: () => dielineOptions(),
    addBleedToCanvas,
    toggleDielines,
    newPath: paths.newPath,
    saveSelection: saveSelectionAs,
    loadChannel: (id) => void channels.load({ kind: "alpha", id }),
    vectorMask: (kind) => paths.addVectorMask(kind),
    toggleVectorMask: () => paths.toggleVectorMask(),
    deleteVectorMask: () => selected?.vectorMask && paths.remove({ kind: "vmask", id: selected.id }),
    rasterizeVectorMask: () => void rasterizeVectorMask(),
  };

  const menuCtx: MenuContext = {
    mode,
    motion: { playing: motion.playing, loop: motion.loop },
    learningAids: helpPrefs.aids,
    batchRunning: batchRun?.status === "running",
    selectedIds,
    groupSelected: !!selectedGroup,
    frameSelected: isFrame(selectedGroup),
    designs: documentList,
    artboards: canHaveArtboards ? artboards.length : 0,
    smartSource: smart.smartSource,
    lastFilter: smart.lastFilter,
    activeDesign,
    openIds: openTabs.map((t) => t.id),
    presets: PRESETS,
    selected,
    selectedCount,
    canUndo,
    canRedo,
    undoLabel,
    redoLabel,
    showGrid,
    zoomPercent: Math.round(scale * 100),
    zoomIsFit: zoom === 0,
    snap,
    workspace: ws,
    themes: theme.themes,
    activeTheme: theme.active.id,
    themeModified: theme.modified,
    tool,
    cmd,
    hasPixelSelection: sel.hasSelection,
    quickMask: !!quickMask,
    compareOn: compare.state.on,
    canReselect: sel.canReselect,
    aiCan: ai.can,
    maskTarget: maskLayer?.id ?? null,
    hasActivePath: !!paths.active,
    dielines: { count: dielinesOf(activeDesign).length, bleedShort: !!bleedOverrun(activeDesign) },
    shapeOps: {
      combinable: combinable.length,
      mergeable,
      shapes: designs.selectedElements.filter((e) => e.type === "shape").length,
    },
    photoLayers: photoLayers.length,
    extensionFilters,
    extensionCommands,
    scripts: savedScripts,
    scriptRunning,
    collab: { signedIn: !!collab.account.user, live: collab.live },
    alphaChannels: channels.alpha,
    hasHiddenContent: cropTool.hidden,
    layerStyles: {
      canCopy: selectedCount === 1 && !!selected && hasLayerStyle(selected),
      canClear: designs.selectedElements.some(hasLayerStyle),
      copiedFrom: copiedStyle?.from ?? null,
    },
    link: {
      sync: linkPrefs.sync,
      geometry: linkPrefs.geometry,
      selectedLinked: designs.selectedElements.some(isLinked),
      otherDesigns: documents.length > 1 && !isContentsDesign(activeDesign),
    },
    transform: transform
      ? { mode: transform.mode, canWarp: canWarp(transform), warpStyle: transform.warp?.style ?? null, contentAware: !!transform.contentAware }
      : null,
  };

  const openContextMenu = (event: React.MouseEvent, items: ContextMenuState["items"], label: string) => {
    if (items.length === 0) return;
    setContextMenu({ x: event.clientX, y: event.clientY, items, label });
  };

  // The context menu reads the selection after onSelect has run, so build it
  // on the next render rather than from this render's (stale) closure.
  const [pendingMenu, setPendingMenu] = useState<{
    x: number;
    y: number;
    target: "layer" | "canvas" | "mask" | "transform";
    /** Move tool: the layers under the pointer, offered as a picker. */
    hits?: string[];
  } | null>(null);
  useEffect(() => {
    if (!pendingMenu) return;
    const allActions =
      pendingMenu.target === "transform"
        ? buildTransformMenu(menuCtx)
        : pendingMenu.target === "layer"
          ? buildLayerMenu(menuCtx)
          : pendingMenu.target === "mask"
            ? buildMaskMenu(menuCtx)
            : buildCanvasMenu(menuCtx);
    const actions = forMode(allActions, mode);
    const picker = layerPickerItems(
      (pendingMenu.hits ?? [])
        .map((id) => activeDesign.elements.find((e) => e.id === id))
        .filter((e): e is LabelElement => !!e),
      selectedIds,
      (id) => {
        setMaskTarget(null);
        setSelection([id]);
      }
    );
    const items = picker.length && actions.length ? [...picker, { kind: "separator" as const }, ...actions] : [...picker, ...actions];
    setPendingMenu(null);
    if (items.length) {
      setContextMenu({
        x: pendingMenu.x,
        y: pendingMenu.y,
        items,
        label:
          pendingMenu.target === "transform"
            ? tr("app.transformOptions")
            : pendingMenu.target === "layer"
              ? tr("app.layerActions")
              : pendingMenu.target === "mask"
                ? tr("app.maskActions")
                : tr("app.canvasActions"),
      });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pendingMenu]);

  /* ---------------------------------------------------------------------
   * Keyboard
   * ------------------------------------------------------------------ */

  const keyRef = useRef<(e: KeyboardEvent) => void>(() => {});
  keyRef.current = (event: KeyboardEvent) => {
    if (dialog || newProject || homeSettings || smart.dialogOpen || playing) return; // the dialog (or a playing action) owns the keyboard
    const binding = eventToBinding(event);
    // On Home, only the actions marked for Home (opening a file) mean anything;
    // editor shortcuts would act on a hidden design.
    if (viewRef.current === "home") {
      if (!binding || isTypingTarget(event.target)) return;
      for (const action of actionsFor(getKeymap(), binding, { selectionTool: false, home: true })) {
        if (runShortcut(action.id)) {
          event.preventDefault();
          return;
        }
      }
      return;
    }
    if (isTypingTarget(event.target)) {
      // Esc leaves a field, so tool shortcuts work again straight away.
      if (event.key === "Escape") (event.target as HTMLElement).blur();
      return;
    }
    if ((event.target as HTMLElement | null)?.closest?.('[role="menu"]')) return;
    const mod = event.ctrlKey || event.metaKey;
    const key = event.key;

    // Free Transform owns Enter (apply), Esc (cancel) and Delete while it runs.
    if (transform && !mod) {
      if (key === "Enter") {
        event.preventDefault();
        commitTransform();
        return;
      }
      if (key === "Escape") {
        if (contextMenu) setContextMenu(null);
        else cancelTransform();
        return;
      }
      if (key === "Delete" || key === "Backspace") return;
    }
    // Esc and Enter are fixed keys (see FIXED_SHORTCUTS): they can't be rebound.
    if (key === "Escape" && !mod) {
      if (contextMenu) setContextMenu(null);
      else if (sel.refine) sel.closeRefine(false);
      else if (sel.colorRange) sel.closeColorRange(false);
      else if (ai.job) ai.cancel();
      else if (crop) setCrop(null);
      else if (tool === "crop" && (cropTool.changed || cropTool.straighten)) cropTool.reset();
      else if (sel.hasSelection) sel.deselect();
      else setSelection([]);
      return;
    }
    if (key === "Enter" && !mod && sel.colorRange) {
      event.preventDefault();
      sel.closeColorRange(true);
      return;
    }
    if (key === "Enter" && !mod && crop) {
      event.preventDefault();
      commitCrop();
      return;
    }
    if (key === "Enter" && !mod && cropTool.canvas && cropTool.changed) {
      event.preventDefault();
      void cropTool.apply();
      return;
    }

    // The number keys set opacity, as in Photoshop: 5 is 50%, 0 is 100%, and two digits typed quickly are
    // the exact figure (lib/opacityKeys.ts). The selected layers' — or, with a brush in hand, the brush's.
    const digitKey = plainDigit(event);
    if (digitKey !== null && !motionMode && !transform && !crop) {
      const forBrush = BRUSH_OPACITY_TOOLS.includes(tool);
      const layers = designs.selectedElements;
      if (forBrush || layers.length > 0) {
        event.preventDefault();
        if (event.repeat) return;
        const first = digitPair();
        const value = opacityFromDigits(Number(digitKey), first === null ? null : Number(first));
        if (forBrush) setBrush({ opacity: Math.max(1, value) });
        else patchElements(Object.fromEntries(layers.map((l) => [l.id, { opacity: value === 100 ? undefined : value }])), "opacity-keys", tr("common.opacity"));
        return;
      }
    }

    if (!binding) return;
    // Everything else goes through the keymap, which the user can change in
    // Keyboard shortcuts. Several actions may share keys in different
    // contexts (Ctrl+A with or without a selection tool); the first that
    // applies takes the key.
    for (const action of actionsFor(getKeymap(), binding, { selectionTool: isSelectionTool(tool) })) {
      if (event.repeat && !action.repeat) {
        event.preventDefault();
        return;
      }
      if (runShortcut(action.id)) {
        event.preventDefault();
        return;
      }
    }
  };

  /** Run a keyboard action. False when it doesn't apply right now, so the next action on the same keys can. */
  const runShortcut = (id: string): boolean => {
    // Motion mode keeps to its own keys: nothing of pixels, paths or the other modes' tools.
    if (motionMode && !motionShortcut(id)) return false;
    const bracket = (dir: 1 | -1, hardness: boolean): boolean => {
      if (tool === "quick-select" || tool === "remove") {
        if (hardness) return false;
        const field = tool === "remove" ? "removeSize" : "size";
        const current = ws.toolDefaults.select[field];
        const next = Math.min(100, Math.max(0.2, Math.round(current * (dir > 0 ? 1.25 : 0.8) * 10) / 10));
        setToolDefaults("select", { [field]: next });
        return true;
      }
      if (MASK_BRUSH_TOOLS.includes(tool)) {
        if (hardness) setBrush({ hardness: Math.min(Math.max(brush.hardness + dir * 25, 0), 100) });
        else setBrush({ size: stepBrushSize(brush.size, dir) });
        return true;
      }
      return false;
    };
    const reorder = (dir: 1 | -1) => {
      if (selectedCount === 0) return false;
      if (selected) reorderSelected(dir);
      return true;
    };
    const arrange = (to: "front" | "back") => {
      if (selectedCount === 0) return false;
      arrangeSelected(to);
      return true;
    };
    const pathSelection = (mode: "new" | "add" | "subtract") => {
      if (!paths.active) return false;
      loadPathSelection(paths.active.target, mode);
      return true;
    };
    const run = (fn: () => unknown) => (fn(), true);

    if (id.startsWith("toolCycle.") || id.startsWith("tool.")) {
      const cycle = id.startsWith("toolCycle.");
      const name = id.slice(id.indexOf(".") + 1);
      const family = TOOL_FAMILIES.find((f) => f.id === name);
      if (family) {
        const current = familyOf(tool)?.id === family.id ? tool : familyTools[family.id] ?? family.tools[0];
        setTool(cycle ? nextInFamily(current) : current);
        return true;
      }
      if (name === "nextShape") {
        const next = nextShape(ws.toolDefaults.shape.kind);
        setToolDefaults("shape", { kind: next });
        setTool("shape");
        notify("info", tr("app.shapeToolNext", { next: shapeLabel(next) }));
        return true;
      }
      const def = TOOLS.find((t) => t.id === name);
      if (!def) return false;
      setTool(def.id);
      return true;
    }

    switch (id) {
      case "file.import":
        return run(() => importRef.current?.click());
      case "file.save":
        return run(saveProject);
      case "file.export":
        return run(() => openExport());
      case "file.print":
        return run(() => void handlePrint());
      case "file.batch":
        return run(cmd.batch);
      case "file.scripts":
        return run(cmd.scriptConsole);
      // While transforming, undo and redo leave the transform instead.
      case "edit.undo":
        return run(transform ? cancelTransform : undo);
      case "edit.redo":
        return run(transform ? cancelTransform : redo);
      case "edit.duplicate":
        return run(() => selectedCount > 0 && duplicateSelected());
      case "edit.selectAllLayers":
        return run(selectAll);
      case "edit.delete":
        // The Freeform Gradient tool with a point or node picked: Delete takes that away, not the layer.
        if (tool === "freeform-gradient" && freeformTool.selectedHandle) return run(freeformTool.deleteSelected);
        // With pixels selected, Delete works on pixels, never on whole layers.
        if (sel.hasSelection) return run(() => void clearSelectedPixels());
        if (selectedCount > 0) return run(deleteSelection);
        return false;
      case "edit.transform":
        return run(() => startTransform("free"));
      case "edit.contentAwareScale":
        return run(startContentAwareScale);
      case "edit.fill":
        return run(() => openFill());
      case "edit.fillForeground":
        return run(() => void fills.quickFill("foreground", false));
      case "edit.fillForegroundPreserve":
        return run(() => void fills.quickFill("foreground", true));
      case "edit.fillBackground":
        return run(() => void fills.quickFill("background", false));
      case "edit.fillBackgroundPreserve":
        return run(() => void fills.quickFill("background", true));
      case "edit.findReplace":
        return run(() => setFindOpen(true));
      case "edit.spelling":
        return run(checkSpelling);
      case "layer.nextLinked":
        return selected && isLinked(selected) ? run(() => stepLinkedLayer(1)) : false;
      case "layer.prevLinked":
        return selected && isLinked(selected) ? run(() => stepLinkedLayer(-1)) : false;
      case "edit.swapColors":
        return run(() => setBrush({ color: brush.secondaryColor, secondaryColor: brush.color }));
      case "edit.defaultColors":
        return run(() => setBrush({ color: "#000000", secondaryColor: "#ffffff" }));
      case "select.all":
        return run(sel.selectAll);
      case "select.deselect":
        return run(sel.deselect);
      case "select.reselect":
        return run(sel.reselect);
      case "select.inverse":
        return run(cmd.inverse);
      case "select.quickMask":
        return run(toggleQuickMask);
      case "select.refine":
        return run(() => void sel.openRefine());
      case "select.colorRange":
        return run(cmd.colorRange);
      case "select.feather":
        return run(() => sel.hasSelection && setDialog({ kind: "modify", modify: "feather" }));
      case "select.fromPath":
        return pathSelection("new");
      case "select.addPath":
        return pathSelection("add");
      case "select.subtractPath":
        return pathSelection("subtract");
      case "layer.viaCopy":
        return run(() => void layerViaCopy());
      case "layer.group":
        return run(groupSelected);
      case "layer.ungroup":
        return run(ungroupSelected);
      case "layer.autoLayout":
        return run(toggleAutoLayout);
      case "layer.forward":
        return reorder(1);
      case "layer.backward":
        return reorder(-1);
      case "layer.front":
        return arrange("front");
      case "layer.back":
        return arrange("back");
      case "filter.last":
        return run(cmd.lastFilter);
      case "filter.cameraRaw":
        return run(() => cmd.filter("cameraRaw"));
      case "filter.liquify":
        return run(() => cmd.filter("liquify"));
      case "filter.vanishingPoint":
        return run(() => cmd.filter("vanishingPoint"));
      case "view.zoomIn":
        return run(() => stepZoom(1));
      case "view.zoomOut":
        return run(() => stepZoom(-1));
      case "view.fit":
        return run(() => setZoom(0));
      case "view.actualSize":
        return run(() => zoomTo(1));
      case "view.grid":
        return run(() => setShowGrid((g) => !g));
      case "view.rulers":
        return run(cmd.toggleRulers);
      case "view.annotations":
        return run(cmd.toggleAnnotations);
      case "view.info":
        return run(() => togglePanel("info"));
      case "view.proofColors":
        return run(cmd.toggleProof);
      case "mode.motion":
      case "mode.pixel":
      case "mode.vector":
      case "mode.retouch":
      case "mode.all":
        return run(() => cmd.setMode(id.slice(5) as EditMode));
      case "view.compare":
        return run(cmd.toggleCompare);
      case "view.compareFlip":
        return run(cmd.flipCompare);
      case "view.gamutWarning":
        return run(cmd.toggleGamutWarning);
      case "view.colorVision":
        return run(cmd.nextColorVision);
      case "file.printAnnotations":
        return run(cmd.printAnnotated);
      case "view.guides":
        return run(cmd.toggleGuides);
      case "view.lockGuides":
        return run(cmd.toggleLockGuides);
      case "image.imageSize":
        return run(cmd.imageSize);
      case "image.canvasSize":
        return run(cmd.canvasSize);
      case "view.snapGuides":
        return run(cmd.toggleSnapGuides);
      case "view.smartGuides":
        return run(cmd.toggleSmartGuides);
      case "view.focus":
        return run(() => updateWs((p) => ({ focusMode: !p.focusMode })));
      case "brush.smaller":
        return bracket(-1, false);
      case "brush.larger":
        return bracket(1, false);
      case "brush.softer":
        return bracket(-1, true);
      case "brush.harder":
        return bracket(1, true);
      case "help.shortcuts":
        return run(() => setDialog("shortcuts"));
      case "help.index":
        return run(() => setDialog("help"));
      case "help.tour":
        return run(() => startTour());
      default:
        return false;
    }
  };

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => keyRef.current(e);
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  // Hold Space for a temporary Hand tool, as in most design apps — and let go to be back where you were.
  // The tool itself never changes: the canvas is told the hand is held (see Canvas `handHeld`), so the tool's
  // half-done work — a path being drawn, a polygon lasso, a crop or a transform — is all still there after.
  useEffect(() => watchFocusOrigin(), []);
  useEffect(() => {
    /** This press of Space is the hand's: its key-up is too (so the button it may be on isn't pressed by it). */
    let taken = false;
    const down = (e: KeyboardEvent) => {
      if (e.code !== "Space" || e.ctrlKey || e.metaKey || e.altKey || viewRef.current === "home") return;
      // A repeat of a press already taken: keep it from scrolling the page, or pressing a button.
      if (e.repeat && taken) {
        e.preventDefault();
        return;
      }
      if (!spaceIsTheHand(e.target)) return;
      e.preventDefault();
      taken = true;
      setSpaceHeld(true);
    };
    const up = (e: KeyboardEvent) => {
      if (e.code !== "Space") return;
      if (taken) e.preventDefault();
      taken = false;
      setSpaceHeld(false);
    };
    const blur = () => {
      taken = false;
      setSpaceHeld(false);
    };
    window.addEventListener("keydown", down);
    window.addEventListener("keyup", up);
    window.addEventListener("blur", blur);
    return () => {
      window.removeEventListener("keydown", down);
      window.removeEventListener("keyup", up);
      window.removeEventListener("blur", blur);
    };
  }, []);

  /**
   * Where pasted pictures go: the middle of the part of the label in view — so a paste lands where you're
   * looking, however far in you've zoomed — or the label's middle when none of it is in view.
   */
  const pastePoint = (): { x: number; y: number } | undefined => {
    const view = viewportRef.current?.getBoundingClientRect();
    const surface = viewportRef.current?.querySelector("[data-label-surface]")?.getBoundingClientRect();
    if (!view || !surface || surface.width <= 0) return undefined;
    const k = surface.width / activeDesign.width;
    const x0 = Math.max(view.left, surface.left), x1 = Math.min(view.right, surface.right);
    const y0 = Math.max(view.top, surface.top), y1 = Math.min(view.bottom, surface.bottom);
    if (x1 <= x0 || y1 <= y0) return undefined;
    return { x: ((x0 + x1) / 2 - surface.left) / k, y: ((y0 + y1) / 2 - surface.top) / k };
  };
  /** Place what a paste held: image files at once; pictures known only by their address, fetched first. */
  const pasteImages = async ({ files, urls }: ClipboardPictures) => {
    const fetched: File[] = [];
    let failed = 0;
    for (const url of urls) {
      try {
        fetched.push(await fetchPicture(url));
      } catch {
        failed += 1;
      }
    }
    const all = [...files, ...fetched];
    if (all.length) await placeFiles(all, pastePoint(), null, { source: "paste" });
    if (failed) notify("error", tr("app.couldntGetThePastedPicture", { count: failed }));
  };
  /** Something holds the editor still (a dialog, a playing action): a paste isn't the canvas's. */
  const pasteBlocked = (target: EventTarget | null) =>
    viewRef.current === "home" ||
    !!(dialog || newProject || homeSettings || smart.dialogOpen || playing) ||
    isTypingTarget(target) ||
    !!document.querySelector('[role="dialog"][aria-modal="true"]') ||
    !!(target instanceof Element && target.closest('[role="dialog"], [role="alertdialog"]'));

  // Paste a picture straight onto the label: a screenshot, a picture copied in a browser, an image file.
  /** A paste event arrived for the last Ctrl/⌘+V (see the fallback below). */
  const pasteSeen = useRef(false);
  const pasteRef = useRef<(e: ClipboardEvent) => void>(() => {});
  pasteRef.current = (event: ClipboardEvent) => {
    pasteSeen.current = true;
    if (pasteBlocked(event.target)) return;
    const found = picturesFromPaste(event.clipboardData);
    // Text and the rest are left to whatever else takes a paste.
    if (!found.files.length && !found.urls.length) return;
    event.preventDefault();
    void pasteImages(found);
  };
  /** Edit ▸ Paste, and Ctrl/⌘+V where the browser sends no paste event: ask the clipboard for its picture. */
  const pasteFromClipboard = async ({ quiet }: { quiet: boolean }) => {
    try {
      const found = await readClipboardPictures();
      if (found.files.length || found.urls.length) await pasteImages(found);
      else if (!quiet) notify("info", tr("app.noPictureOnTheClipboard"));
    } catch (error) {
      if (quiet) return;
      const key = formatBinding("Mod+V");
      notify("error", error instanceof ClipboardUnavailable ? tr("app.clipboardCantBeReadPressKey", { key }) : tr("app.clipboardNotSharedPressKey", { key }));
    }
  };
  // Some browsers (Safari) send no paste event for ⌘V when nothing editable has focus: then the clipboard is asked.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key.toLowerCase() !== "v" || !(e.ctrlKey || e.metaKey) || e.shiftKey || e.altKey || e.repeat) return;
      if (pasteBlockedRef.current(e.target)) return;
      pasteSeen.current = false;
      window.setTimeout(() => {
        if (!pasteSeen.current) void pasteFromClipboardRef.current({ quiet: true });
      }, 150);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);
  const pasteFromClipboardRef = useRef(pasteFromClipboard);
  pasteFromClipboardRef.current = pasteFromClipboard;
  const pasteBlockedRef = useRef(pasteBlocked);
  pasteBlockedRef.current = pasteBlocked;
  useEffect(() => {
    const onPaste = (e: ClipboardEvent) => pasteRef.current(e);
    window.addEventListener("paste", onPaste);
    return () => window.removeEventListener("paste", onPaste);
  }, []);

  // Embedded pictures and AI results can outgrow the browser's storage. Say
  // so at once: otherwise the work is silently gone after a reload.
  // With autosave working the project is safe anyway: that copy has no such limit.
  const unsaved = saveFailed && !autosave.protecting;
  useEffect(() => {
    if (unsaved) {
      notify(
        "error",
        tr("app.thisBrowsersStorageIsFullSo")
      );
    }
  }, [unsaved, notify]);
  // The browser refused the latest changes and no autosave holds them yet: they are only in memory.
  // (A closed tab keeps its design in memory too, so only leaving the page loses them.)
  useUnsavedWork(() =>
    saveFailed && !(autosave.protecting && autosave.status.state === "saved") ? { what: tr("unsavedWork.changesThisBrowserCouldntStore"), document: null } : null
  );
  // A file dropped beside the canvas (on a panel, the toolbar, Home) must not be opened by the browser in place of the editor.
  useEffect(() => guardStrayFileDrops(), []);
  // Reloading or closing the window asks first — but only while something would be lost (lib/unsavedWork.ts).
  useEffect(() => {
    window.addEventListener("beforeunload", guardUnload);
    return () => window.removeEventListener("beforeunload", guardUnload);
  }, []);

  // Missing fonts are easy to overlook, so surface the Fonts panel when one
  // appears. It stays collapsible afterwards.
  const hasMissingFonts = missingFonts.length > 0;
  useEffect(() => {
    if (hasMissingFonts) patchPanel("fonts", { collapsed: false });
  }, [hasMissingFonts, patchPanel]);

  /* ---------------------------------------------------------------------
   * Panels
   * ------------------------------------------------------------------ */

  /** The selected text and serial-number layers: what the Character panel edits. */
  const typeLayers = expandSelection(selectedIds, layerState)
    .map((eid) => activeDesign.elements.find((e) => e.id === eid))
    .filter((e): e is TextElement | NumberElement => e?.type === "text" || e?.type === "number");

  /** Character panel: restyle every selected type layer in one undo step, or the Type tool's defaults. */
  const changeType = (patch: Partial<Typography>) => {
    if (typeLayers.length === 0) {
      const { verticalAlign: _v, ...defaults } = patch;
      void _v;
      setToolDefaults("text", defaults);
      return;
    }
    patchElements(
      Object.fromEntries(typeLayers.map((el) => [el.id, { typography: patchTypography(el.typography, patch) } as Partial<LabelElement>])),
      `type:${Object.keys(patch).sort(byCodeUnit).join()}`,
      tr("app.typeSettings")
    );
  };

  /* ---------------------------------------------------------------------
   * Character and paragraph styles (Window ▸ Styles)
   * ------------------------------------------------------------------ */

  const typeIds = typeLayers.map((l) => l.id);
  const docStyles = stylesOf(activeDesign);

  /** A change to the document's styles, on every artboard, every layer in a changed style changed with it. */
  const changeStyles = (next: TextStyles, key: string, label: string, alsoActive?: (d: LabelDesign) => LabelDesign) =>
    editDocument((d, active) => {
      const restyled = withTextStyles(d, next);
      return active && alsoActive ? alsoActive(restyled) : restyled;
    }, key, label);

  const applyTextStyle = (kind: StyleKind, id: string | null) => {
    if (!typeIds.length) return;
    updateDesign((d) => applyStyle(d, typeIds, kind, id), `style-apply:${kind}:${Date.now()}`, id ? tr("app.applyStyle") : tr("app.removeStyle"));
  };

  /** A new style: from the first selected type layer (applied to the selection), or from the Type tool's settings. Its options open to name it. */
  const newTextStyle = (kind: StyleKind) => {
    const layer = typeLayers[0];
    const source: Typography = layer ? layer.typography : { ...DEFAULT_TYPOGRAPHY, ...ws.toolDefaults.text };
    // A character style takes what the layer has beyond its paragraph style.
    const against = { ...DEFAULT_TYPOGRAPHY, ...(layer ? resolvedParagraph(docStyles, layer.paragraphStyle) : {}) };
    const style = newStyle(docStyles, kind, propsFrom(kind, source, against), undefined, kind === "paragraph" ? layer?.paragraphStyle : undefined);
    const ids = typeIds;
    changeStyles(addStyle(docStyles, kind, style), `style-new:${style.id}`, tr("app.newStyle"), ids.length ? (d) => applyStyle(d, ids, kind, style.id) : undefined);
    setDialog({ kind: "textStyle", styleKind: kind, id: style.id });
  };

  const styleActions = {
    edit: (kind: StyleKind, id: string) => setDialog({ kind: "textStyle", styleKind: kind, id }),
    duplicate: (kind: StyleKind, id: string) => {
      const { styles, copy } = duplicateStyle(docStyles, kind, id);
      if (copy) changeStyles(styles, `style-dup:${copy.id}`, tr("app.duplicateStyle"));
    },
    remove: (kind: StyleKind, id: string) => changeStyles(removeStyle(docStyles, kind, id), `style-delete:${id}`, tr("app.deleteStyle")),
    move: (kind: StyleKind, id: string, by: -1 | 1) => changeStyles(moveStyle(docStyles, kind, id, by), `style-move:${id}`, tr("app.moveStyle")),
    redefine: (kind: StyleKind, id: string) => {
      if (typeLayers[0]) changeStyles(redefineFrom(docStyles, kind, id, typeLayers[0]), `style-redefine:${id}`, tr("app.redefineStyle"));
    },
    clearOverrides: () => {
      if (typeIds.length) updateDesign((d) => clearOverrides(d, typeIds), `style-clear:${Date.now()}`, tr("app.clearOverrides"));
    },
  };

  const typeStylesApi: TypeStylesApi = {
    styles: docStyles,
    layers: typeLayers,
    overrides: (() => {
      const out: Record<StyleKind, StyleKey[]> = { paragraph: [], character: [] };
      for (const l of typeLayers) {
        const o = overridesByKind(docStyles, l);
        out.paragraph.push(...o.paragraph);
        out.character.push(...o.character);
      }
      return out;
    })(),
    apply: applyTextStyle,
    clearOverrides: styleActions.clearOverrides,
    newFromSelection: newTextStyle,
    edit: styleActions.edit,
    redefine: styleActions.redefine,
    showPanel: () => revealPanel("styles"),
  };

  /* ---------------------------------------------------------------------
   * Glyphs (Window ▸ Glyphs)
   * ------------------------------------------------------------------ */

  /** The text layer a glyph goes into: the one selected, if exactly one text layer is. */
  const glyphTarget = typeLayers.length === 1 && typeLayers[0].type === "text" ? (typeLayers[0] as TextElement) : null;

  /** A glyph into the selected text layer, where its cursor was (or at the end); with no text layer selected, copied. */
  const insertGlyph = (glyph: string) => {
    rememberGlyph(glyph.codePointAt(0) as number);
    const el = glyphTarget;
    if (!el) {
      void navigator.clipboard?.writeText(glyph).catch(() => undefined);
      notify("info", tr("app.glyphCopied", { glyph: glyph === "\t" ? "Tab" : glyph }));
      return;
    }
    const { text, cursor } = insertAtCaret(el.text, glyph, caretFor(el.id));
    patchElement(el.id, { text } as Partial<LabelElement>);
    restoreCaret(el.id, cursor);
  };

  /** Take a type layer off its path: it becomes point text where the path began. */
  const releaseTextPath = (eid: string) =>
    updateDesign(
      (d) => ({ ...d, elements: d.elements.map((e) => (e.id === eid ? releaseFromPath(e) : e)) }),
      `path:type-release:${eid}`
    );

  const fontOptions = useMemo(
    () => [
      ...(activeDesign.fonts ?? []).map((font) => ({
        label: tr("app.familyUploaded", { family: font.family }),
        value: `"${font.family}", sans-serif`,
      })),
      ...FONT_OPTIONS,
    ],
    [activeDesign.fonts]
  );

  const alignProps = {
    target: ws.alignTarget,
    onTargetChange: (alignTarget: "selection" | "canvas") => updateWs({ alignTarget }),
    onAlign: (a: Alignment) => alignSelection(a),
    onDistribute: distributeSelection,
  };

  const runEnd = lastNumber({ ...state.print, count: runCount });
  /** Layers the run's columns point at that are no longer in the design. */
  const lostDataLayers = runData
    ? Object.keys(runData.mapping).filter((id) => !activeDesign.elements.some((e) => e.id === id && (e.type === "text" || e.type === "number"))).length
    : 0;
  const dataElsewhere = state.print.data && !runData ? state.designs.find((d) => d.id === state.print.data?.designId) : undefined;

  /** What the tool in hand does, for the status bar and the Info panel. */
  const hint = motionMode
    ? tr("app.motionHint")
    : transform
    ? transform.contentAware
      ? tr("contentAwareScale.hint")
      : transform.mode === "warp"
      ? tr("app.warpDragThePointsToBend")
      : tr("app.dragAHandleToScaleShift")
    : crop
    ? tr("app.dragTheHandlesToCropDrag")
    : cropTool.canvas && cropTool.straighten
    ? tr("app.straightenDragALineAlongSomething")
    : cropTool.canvas && cropTool.changed
    ? tr("app.cropDragTheHandlesOrInside", { deletePixels: ws.toolDefaults.crop.deletePixels })
    : compare.state.on && compare.before && compare.state.view !== "after"
      ? compare.state.view === "before"
        ? tr("app.compareShowingTheLabelAsItWas", { flip: shortcutLabel("view.compareFlip", keymap) ?? "" })
        : tr("app.compareDragTheDivider", { flip: shortcutLabel("view.compareFlip", keymap) ?? "", toggle: shortcutLabel("view.compare", keymap) ?? "" })
    : quickMask && channels.targetAlpha?.id === quickMask.id
      ? tr("app.quickMaskPaintWhiteToAdd", { shortcut: shortcutLabel("select.quickMask", keymap) ?? "" })
    : channels.targetAlpha && PAINT_TOOLS.includes(effectiveTool)
      ? tr("app.paintingOnTheNameChannelWhite", { name: channels.targetAlpha.name })
    : heldChannels && PAINT_TOOLS.includes(effectiveTool) && !maskLayer
      ? tr("app.paintingInTheHeldnamesChannelOnly", { heldNames, count: heldChannels.length })
    : maskLayer && (effectiveTool === "brush" || effectiveTool === "eraser")
      ? tr("app.paintingOnTheMaskOfName2", { name: maskLayer.name })
      : maskLayer && (effectiveTool === "clone-stamp" || effectiveTool === "spot-heal")
        ? tr("app.retouchingTheMaskOfNameAlt", { name: maskLayer.name, isCloneStamp: effectiveTool === "clone-stamp" })
      : maskLayer && isToningTool(effectiveTool)
        ? tr("app.toningTheMaskOfName", { name: maskLayer.name, tool: toolById(effectiveTool).label })
      : effectiveTool === "move" && !moveTool.autoSelect
        ? tr("app.autoSelectIsOffDragAnywhere")
        : effectiveTool === "extension"
          ? extensionTool?.description || tr("app.dragOnAPixelLayerToUse", { name: extensionTool?.name ?? "" })
          : toolById(effectiveTool).hint;

  const panelBody = (id: PanelId): PanelChrome => {
    const p = ws.panels[id];
    switch (id) {
      case "actions":
        return {
          id,
          collapsed: p.collapsed,
          subtitle: designs.recording ? tr("app.recording") : playing ? tr("app.playing") : undefined,
          content: (
            <ActionsPanel
              recording={
                designs.recording && recordTarget.current
                  ? { name: recordTarget.current.name, appendTo: recordTarget.current.kind === "append" ? recordTarget.current.id : null, steps: liveSteps }
                  : null
              }
              playing={!!playing}
              onRecordNew={(name) => startRecording({ kind: "new", name })}
              onRecordMore={(aid, name) => startRecording({ kind: "append", id: aid, name })}
              onStopRecording={stopRecording}
              onPlay={(action) => void playAction(action)}
              onSaveFile={download}
            />
          ),
        };
      case "layers":
        return {
          id,
          collapsed: p.collapsed,
          content: (
            <LayerList
              elements={activeDesign.elements}
              groups={activeDesign.groups ?? []}
              design={activeDesign}
              previewNumber={state.print.startNumber}
              linkSizes={linkCounts}
              onStepLinked={(eid) => stepLinkedLayer(1, eid)}
              options={ws.layersPanel}
              onOptions={(patch) => updateWs((w) => ({ layersPanel: { ...w.layersPanel, ...patch } }))}
              onOpacity={(eid, opacity) => patchElement(eid, { opacity: opacity === 100 ? undefined : opacity })}
              onBlendMode={(eid, blendMode) => {
                const el = activeDesign.elements.find((x) => x.id === eid);
                if (el) patchElement(eid, { layerStyle: tidyStyle({ ...el.layerStyle, blendMode }) }, tr("app.blendingChange"));
              }}
              selectedIds={selectedIds}
              onSelectIds={(ids) => {
                setMaskTarget(null);
                setSelection(ids);
              }}
              onToggleVisible={toggleVisible}
              onSetVisible={setVisibility}
              onSoloVisible={soloVisible}
              onToggleCollapse={(gid) => {
                const g = (activeDesign.groups ?? []).find((x) => x.id === gid);
                if (g) patchGroup(gid, { collapsed: !g.collapsed });
              }}
              onRename={(eid, name) =>
                (activeDesign.groups ?? []).some((g) => g.id === eid)
                  ? patchGroup(eid, { name })
                  : patchElement(eid, { name })
              }
              onMove={moveLayers}
              onStyleDrop={dropLayerStyle}
              dragOut={dragOut}
              onContextMenu={(e, eid) => {
                e.preventDefault();
                if (!selectedIds.includes(eid)) setSelection([eid]);
                setPendingMenu({ x: e.clientX, y: e.clientY, target: "layer" });
              }}
              onGroup={groupSelected}
              // A pixel layer is for painting: Vector leaves the button out (Layer ▸ New layer still has it in All tools).
              onNewPixelLayer={toolInMode("brush", mode) ? () => void newPixelLayer() : undefined}
              onNewAdjustment={(e) => openContextMenu(e, fillOrAdjustmentItems(cmd), tr("common.newFillOrAdjustmentLayer"))}
              onDelete={deleteSelection}
              onEffectToggle={toggleEffect}
              onEffectDuplicate={copyEffect}
              onEffectDelete={removeEffect}
              onEffectOpen={openEffects}
              maskTarget={maskLayer?.id ?? null}
              onMaskClick={(eid, e) => {
                const el = activeDesign.elements.find((x) => x.id === eid);
                if (!el?.mask) return;
                if (e.shiftKey) return toggleMask(eid);
                if (e.ctrlKey || e.metaKey) return void sel.loadLayerMask(el, e.altKey ? "subtract" : "new");
                editMask(eid);
              }}
              onMaskContextMenu={(e, eid) => {
                if (!selectedIds.includes(eid) || selectedIds.length !== 1) setSelection([eid]);
                setPendingMenu({ x: e.clientX, y: e.clientY, target: "mask" });
              }}
              onAddMask={addMaskQuick}
              onBlendingOptions={() => openLayerStyle()}
              {...smart.layerListProps}
              onOpenGraph={openFilterGraph}
              onEffectContextMenu={(e, eid, fxId) => {
                const el = activeDesign.elements.find((x) => x.id === eid);
                const fx = el && supportsEffects(el) ? el.effects?.find((f) => f.id === fxId) : undefined;
                openContextMenu(
                  e,
                  buildEffectMenu(
                    {
                      toggle: () => toggleEffect(eid, fxId),
                      duplicate: () => copyEffect(eid, fxId),
                      remove: () => removeEffect(eid, fxId),
                      open: () => openEffects(eid),
                    },
                    fx?.enabled ?? true
                  ),
                  tr("app.effectActions")
                );
              }}
            />
          ),
        };
      case "properties":
        return {
          id,
          collapsed: p.collapsed,
          subtitle:
            selectedCount > 1 ? tr("app.selectedcountItems", { selectedCount }) : selectedGroup ? tr("common.group") : selected ? undefined : tr("app.label"),
          content: (
            <Properties
              previewNumber={state.print.startNumber}
              smart={assetLink && smart.smartPanel ? { ...smart.smartPanel, asset: assetLink } : smart.smartPanel}
              onSampleBelow={sampleBelow}
              onBlendingOptions={openLayerStyle}
              design={activeDesign}
              selected={selected}
              selectedCount={selectedCount}
              category={category}
              onCategoryChange={(c) => setCategory(c)}
              onDesignChange={patchDesign}
              onElementChange={patchElement}
              onSpotUpdate={updateDesign}
              onShowSpotInks={() => revealPanel("spots")}
              onDeleteElement={deleteElement}
              onDuplicateElement={duplicateElement}
              onReorderElement={reorderElement}
              onArrange={arrangeSelected}
              align={alignProps}
              onReplaceImage={(eid) => openPlaceDialog(eid)}
              onStartCrop={startCrop}
              onClearCrop={(eid) => {
                const el = activeDesign.elements.find((e) => e.id === eid);
                if (el?.type === "image") patchElement(eid, clearCrop(el) as Partial<LabelElement>);
              }}
              focusContentNonce={focusContentNonce}
              onReleaseTextPath={releaseTextPath}
              spelling={
                spelling.settings.enabled
                  ? {
                      language: spelling.settings.language,
                      count: (id) => spelling.issues.filter((i) => i.elementId === id).length,
                      onReview: (id) => {
                        revealPanel("spelling");
                        const first = spelling.issues.find((i) => i.elementId === id);
                        if (first) spelling.goTo(first);
                      },
                    }
                  : undefined
              }
              selectedGroup={selectedGroup}
              groupMemberCount={selectedGroup ? membersOf(selectedGroup.id, layerState).length : 0}
              onGroupChange={patchGroup}
              onUngroup={(gid) => ungroupSelection([gid])}
              autoLayout={autoLayoutActions}
              onDeleteGroup={() => deleteSelection()}
              onDuplicateGroup={(gid) => duplicateElements([gid])}
              effects={{
                onAdd: (k) => selected && addEffect(k, selected.id),
                onPreset: (key) => selected && applyEffectPreset(key, selected.id),
                onPatch: (fxId, patch) => selected && patchEffect(selected.id, fxId, patch),
                onToggle: (fxId) => selected && toggleEffect(selected.id, fxId),
                onDuplicate: (fxId) => selected && copyEffect(selected.id, fxId),
                onRemove: (fxId) => selected && removeEffect(selected.id, fxId),
                onClear: () => selected && updateEffects(selected.id, () => []),
              }}
            />
          ),
        };
      case "brush":
        return {
          id,
          collapsed: p.collapsed,
          content: <BrushPanel brush={brush} onChange={setBrush} onManagePresets={() => setDialog("presets")} />,
        };
      case "paths":
        return {
          id,
          collapsed: p.collapsed,
          content: (
            <PathsPanel
              entries={paths.entries}
              active={paths.active?.target ?? null}
              labelSize={{ width: activeDesign.width, height: activeDesign.height }}
              hasPixelSelection={sel.hasSelection}
              canMask={selectedCount === 1}
              onActivate={paths.setActive}
              onRename={paths.rename}
              onFill={(target) => setDialog({ kind: "fillPath", target })}
              onStroke={(target) => setDialog({ kind: "strokePath", target })}
              onLoadSelection={(target, mode) => loadPathSelection(target, mode)}
              onMakeWorkPath={() => setDialog("makeWorkPath")}
              onAddMask={() => paths.addVectorMask("path")}
              onNew={paths.newPath}
              onDelete={paths.remove}
              onContextMenu={(event, target) => openContextMenu(event, pathMenuItems(target), tr("app.pathActions"))}
            />
          ),
        };
      case "channels":
        return {
          id,
          collapsed: p.collapsed,
          content: (
            <ChannelsPanel
              design={canvasDesign}
              number={state.print.startNumber}
              alpha={channels.alpha}
              gray={channels.gray}
              view={channels.view}
              hasPixelSelection={sel.hasSelection}
              onComposite={channels.showComposite}
              onColor={channels.pickColor}
              onAlpha={pickAlphaChannel}
              onEye={channels.eye}
              onLoad={(source, mode) => void channels.load(source, mode)}
              onSaveSelection={saveSelectionAs}
              onNew={() => {
                if (channels.create()) setMaskTarget(null);
              }}
              onRename={channels.rename}
              onDelete={channels.remove}
              onContextMenu={(event, source) => openContextMenu(event, channelMenuItems(source), tr("app.channelActions"))}
            />
          ),
        };
      case "spelling":
        return {
          id,
          collapsed: p.collapsed,
          subtitle: !spelling.settings.enabled ? tr("app.off") : spelling.issues.length ? tr("app.countToCheck", { count: spelling.issues.length }) : undefined,
          content: (
            <SpellingPanel
              design={activeDesign}
              spelling={spelling}
              underlines={canUnderline()}
              notify={notify}
              onSaveFile={(text, filename) => {
                const url = URL.createObjectURL(new Blob([text], { type: "text/plain" }));
                const a = document.createElement("a");
                a.href = url;
                a.download = filename;
                a.click();
                window.setTimeout(() => URL.revokeObjectURL(url), 60_000);
              }}
            />
          ),
        };
      case "timeline":
        return {
          id,
          collapsed: p.collapsed,
          subtitle: animation.playing ? tr("app.playing") : animation.frames.length ? tr("app.countFrameFrames", { count: animation.frames.length }) : undefined,
          content: (
            <TimelinePanel
              design={activeDesign}
              number={state.print.startNumber}
              frames={animation.frames}
              currentId={animation.currentId}
              playingId={animation.playingId}
              loop={animation.loop}
              canAdd={animation.canAdd}
              onSelect={animation.select}
              onAdd={animation.add}
              onDuplicate={animation.duplicate}
              onDelete={animation.remove}
              onMove={animation.move}
              onDelay={animation.setDelay}
              onLoop={animation.setLoop}
              onPlay={animation.play}
              onStop={animation.stop}
              onExport={openGifExport}
              onContextMenu={(event, frameId) => openContextMenu(event, frameMenuItems(frameId), tr("app.frameActions"))}
            />
          ),
        };
      case "character":
        return {
          id,
          collapsed: p.collapsed,
          subtitle: typeLayers.length > 1 ? tr("app.countLayers", { count: typeLayers.length }) : typeLayers[0]?.name,
          content: (
            <CharacterPanel
              typography={typeLayers[0]?.typography ?? { ...DEFAULT_TYPOGRAPHY, ...ws.toolDefaults.text }}
              target={
                typeLayers.length
                  ? { kind: "layers", count: typeLayers.length, name: typeLayers[0].name }
                  : { kind: "defaults" }
              }
              mode={!typeLayers[0] ? "paragraph" : isPathText(typeLayers[0]) ? "path" : isPointText(typeLayers[0]) ? "point" : "paragraph"}
              fontOptions={fontOptions}
              onChange={changeType}
              boxWidth={typeLayers[0] ? typeLayers[0].width / MM_PER_PT : undefined}
              textPath={typeLayers.length === 1 && isPathText(typeLayers[0]) ? typeLayers[0].textPath : undefined}
              onPathChange={(patch) => {
                const el = typeLayers[0];
                if (el && isPathText(el)) patchElement(el.id, { textPath: { ...el.textPath, ...patch } } as Partial<LabelElement>);
              }}
              onReleasePath={() => typeLayers[0] && releaseTextPath(typeLayers[0].id)}
            />
          ),
        };
      case "navigator":
        return {
          id,
          collapsed: p.collapsed,
          subtitle: `${Math.round(scale * 100)}%`,
          content: (
            <Navigator
              design={canvasDesign}
              number={state.print.startNumber}
              scale={scale}
              isFit={zoom === 0}
              viewportRef={viewportRef}
              onZoom={(z) => zoomTo(z)}
              onStep={(d) => stepZoom(d)}
              onFit={() => setZoom(0)}
            />
          ),
        };
      case "collab":
        return {
          id,
          collapsed: p.collapsed,
          content: (
            <CollabPanel
              collab={collab}
              designName={designLabel}
              onGoTo={(designId, elementIds) => showDesign(designId, elementIds)}
              onGoToPeer={goToPeer}
              onOpenThread={showThread}
              onProjects={() => runCollab("projects")}
              onSignIn={() => runCollab("account")}
            />
          ),
        };
      case "assets":
        return {
          id,
          collapsed: p.collapsed,
          subtitle: library.assets.length ? String(library.assets.length) : undefined,
          content: (
            <AssetsPanel
              library={library}
              design={activeDesign}
              designs={state.designs}
              selectedIds={selectedIds}
              onPlace={(asset, linked) => placeLibraryAsset(asset, linked === undefined ? {} : { linked })}
              onApplySwatch={(asset) => applySwatch(asset, expandSelection(selectedIds, layerState))}
              onAddSelection={addSelectionToLibrary}
              onUpdateFromSelection={updateAssetFromSelection}
              onSelectLayers={setSelection}
              onContextMenu={openContextMenu}
              onSaveFile={download}
              notify={notify}
              focus={assetsFocus}
              onMakePalette={() => setDialog({ kind: "palette", tab: "harmony" })}
            />
          ),
        };
      case "styles":
        return {
          id,
          collapsed: p.collapsed,
          subtitle: docStyles.paragraph.length + docStyles.character.length ? String(docStyles.paragraph.length + docStyles.character.length) : undefined,
          content: (
            <StylesPanel
              design={activeDesign}
              layers={typeLayers}
              onApply={applyTextStyle}
              onNew={newTextStyle}
              onEdit={styleActions.edit}
              onDuplicate={styleActions.duplicate}
              onDelete={styleActions.remove}
              onMove={styleActions.move}
              onRedefine={styleActions.redefine}
              onClearOverrides={styleActions.clearOverrides}
              onSelectLayers={setSelection}
            />
          ),
        };
      case "glyphs": {
        const t = typeLayers[0]?.typography ?? { ...DEFAULT_TYPOGRAPHY, ...ws.toolDefaults.text };
        return {
          id,
          collapsed: p.collapsed,
          subtitle: glyphTarget?.name,
          content: (
            <GlyphsPanel
              fontFamily={t.fontFamily}
              fontWeight={t.fontWeight}
              italic={t.italic}
              fonts={activeDesign.fonts ?? []}
              target={glyphTarget ? { name: glyphTarget.name } : null}
              onInsert={insertGlyph}
            />
          ),
        };
      }
      case "spots":
        return {
          id,
          collapsed: p.collapsed,
          subtitle: activeDesign.spotInks?.length ? String(activeDesign.spotInks.length) : undefined,
          content: (
            <SpotInksPanel
              design={activeDesign}
              selectedIds={expandSelection(selectedIds, layerState)}
              onUpdate={updateDesign}
              onSelectLayers={setSelection}
              onPreview={() => setDialog("separations")}
            />
          ),
        };
      case "info":
        return {
          id,
          collapsed: p.collapsed,
          content: (
            <InfoPanel
              design={canvasDesign}
              number={state.print.startNumber}
              selected={designs.selectedElements}
              selectionBox={selectionBox}
              transform={transform ? transformValues(transform) : null}
              // The picked measurement, else the one made last (as the Measure tool's options bar reads).
              measure={(annotationSelected?.kind === "measure" ? annotations.measures.find((m) => m.id === annotationSelected.id) : undefined) ?? annotations.measures[annotations.measures.length - 1] ?? null}
              counts={annotations.counts.length}
              toolLabel={effectiveTool === "extension" && extensionTool ? extensionTool.name : toolById(effectiveTool).label}
              hint={hint}
              scale={scale}
              condition={color.condition}
              proofSettings={color.settings}
              proofing={ws.color.proof}
              prefs={ws.infoPanel}
              onPrefs={(patch) => updateWs((w) => ({ infoPanel: { ...w.infoPanel, ...patch } }))}
            />
          ),
        };
      case "history":
        return {
          id,
          collapsed: p.collapsed,
          content: (
            <HistoryPanel
              items={designs.history.items}
              cursor={designs.history.cursor}
              activeId={activeDesign.id}
              designNames={designNames}
              canUndo={canUndo}
              canRedo={canRedo}
              onJump={jumpToStep}
              onCompare={(id) => compare.open({ kind: "history", id })}
              onUndo={cmd.undo}
              onRedo={cmd.redo}
              onClear={() => {
                if (window.confirm(tr("app.clearTheUndoHistoryEveryStep"))) purgeHistory();
              }}
            />
          ),
        };
      case "ai":
        return {
          id,
          collapsed: p.collapsed,
          subtitle: ai.job ? ai.job.label : ai.status === "online" ? undefined : ai.status === "checking" ? tr("app.connecting") : tr("app.offline"),
          content: (
            <AiPanel
              ai={ai}
              gen={gen}
              prefs={ws.ai}
              onPrefs={setAiPrefs}
              hasSelection={sel.hasSelection}
              selected={selectedCount === 1 ? selected : null}
              labelAspect={activeDesign.width / activeDesign.height}
              onExpand={(eid) => setDialog({ kind: "expand", id: eid })}
              onSelectSubject={() => sel.selectSubject("new")}
              manager={aiModels}
              onManageModels={() => setModelsOpen(true)}
            />
          ),
        };
      case "fonts":
        return {
          id,
          collapsed: p.collapsed,
          subtitle: hasMissingFonts ? tr("app.countMissing", { count: missingFonts.length }) : undefined,
          content: (
            <div className="flex flex-col gap-3 p-3.5">
              <FontWarnings warnings={missingFonts} />
              <FontManager
                fonts={activeDesign.fonts ?? []}
                onAdd={addFont}
                onRemove={removeFont}
                onError={(message) => notify("error", message)}
              />
            </div>
          ),
        };
      case "print":
        return {
          id,
          collapsed: p.collapsed,
          content: (
            <div className="flex flex-col gap-3 p-3.5">
              <div className="grid grid-cols-2 gap-2">
                <NumberInput
                  label={tr("app.startAt")}
                  value={state.print.startNumber}
                  min={0}
                  max={10 ** 9}
                  step={1}
                  integer
                  allowMin
                  onChange={(startNumber) => setPrint({ startNumber })}
                />
                {runData ? (
                  <div className="flex flex-col gap-1.5">
                    <span className="text-[11px] font-medium text-[var(--text-dim)]">{tr("app.howMany")}</span>
                    <span className="px-0.5 py-1.5 text-xs text-[var(--text)]" title={tr("app.oneLabelPerRowOfThe")}>
                      {tr("app.runcountOnePerRow", { runCount })}
                    </span>
                  </div>
                ) : activeDesign.artboard ? (
                  // An artboard keeps its own count: each artboard of the document prints as many as it asks for.
                  <NumberInput
                    label={tr("app.howMany")}
                    value={artboardCopies(activeDesign)}
                    min={1}
                    max={MAX_COUNT}
                    step={1}
                    integer
                    allowMin
                    onChange={(copies) => setArtboardRun(activeDesign.id, { copies })}
                  />
                ) : (
                  <NumberInput
                    label={tr("app.howMany")}
                    value={state.print.count}
                    min={1}
                    max={MAX_COUNT}
                    step={1}
                    integer
                    allowMin
                    onChange={(count) => setPrint({ count })}
                  />
                )}
              </div>
              {activeDesign.artboard && artboards.length > 1 && (
                <div className="flex flex-col gap-1.5">
                  <span className="text-[11px] font-medium text-[var(--text-dim)]">{tr("artboards.artboardsToPrint")}</span>
                  <ArtboardRunList artboards={artboards} perRow={(a) => !!activeData(state.print, a)} onChange={setArtboardRun} />
                  <p className="text-[11px] leading-snug text-[var(--text-faint)]">{tr("artboards.printPrintsEveryTickedArtboard", { count: runCount })}</p>
                </div>
              )}
              <NumberInput
                label={tr("app.gapBetweenLabels")}
                suffix="mm"
                value={state.print.gap}
                min={0}
                max={200}
                step={0.5}
                allowMin
                onChange={(gap) => setPrint({ gap })}
              />
              <div className="flex flex-col gap-2 rounded-[var(--radius)] border border-[var(--border)] bg-[var(--surface-2)] px-2.5 py-2">
                {runData ? (
                  <>
                    <p className="text-[11px] leading-snug text-[var(--text-dim)]">
                      {trRich("app.filenameRuncountRowFillsColumnsRows", { fileName: runData.fileName, runCount, columns: runData.columns.join(", ") }, { strong: (c) => <strong className="font-semibold text-[var(--text)]">{c}</strong> })}
                    </p>
                    {lostDataLayers > 0 && (
                      <p className="text-[11px] leading-snug text-[var(--danger)]">
                        {tr("app.layersTheFileFilledAreNoLonger", { count: lostDataLayers })}
                      </p>
                    )}
                    <div className="flex gap-2">
                      <Button onClick={() => setDialog("dataMerge")}>{tr("app.change")}</Button>
                      <Button variant="danger" onClick={() => setPrint({ data: undefined })} title={tr("app.goBackToPlainSequentialNumbering")}>
                        {tr("app.removeData")}
                      </Button>
                    </div>
                  </>
                ) : (
                  <>
                    <p className="text-[11px] leading-snug text-[var(--text-faint)]">
                      {dataElsewhere
                        ? tr("app.fileFillsNameThisDesignPrints", { file: state.print.data?.fileName ?? "", name: dataElsewhere.name })
                        : tr("app.orPrintOneLabelPerRow")}
                    </p>
                    <div className="flex gap-2">
                      <Button onClick={() => setDialog("dataMerge")}>{tr("app.labelsFromCsv")}</Button>
                    </div>
                  </>
                )}
              </div>
              {(codeReport.invalid > 0 || codeReport.fine > 0) && (
                <div role="alert" data-testid="barcode-run-warning" className="flex flex-col gap-1 rounded-[var(--radius)] border border-[var(--danger)] bg-[var(--danger-soft)] px-2.5 py-2 text-[11px] leading-snug text-[var(--text)]">
                  {codeReport.invalid > 0 && (
                    <p>
                      <strong className="font-semibold">
                        {codeReport.checked === 1 ? tr("app.aBarcodeCantBeMade") : tr("app.invalidOfCheckedLabelsHaveA", { invalid: codeReport.invalid, checked: codeReport.checked })}
                      </strong>
                      {tr("app.itPrintsWithoutTheCodeThey", { invalid: codeReport.invalid === 1 || codeReport.checked === 1 })}
                    </p>
                  )}
                  {codeReport.fine > 0 && (
                    <p>
                      <strong className="font-semibold">
                        {codeReport.checked === 1 ? tr("app.aBarcodeMayBeTooFine") : tr("app.fineOfCheckedLabelsHaveA", { fine: codeReport.fine, checked: codeReport.checked })}
                      </strong>
                      {tr("app.makeItsLayerLarger")}
                    </p>
                  )}
                  {codeReport.first && (
                    <p className="text-[var(--text-dim)]">
                      {tr("app.layerMessageFirstOnLabelNumber", { number: codeReport.checked > 1 ? codeReport.first.number : "", checked: codeReport.checked, layer: codeReport.first.layer, message: codeReport.first.message })}
                    </p>
                  )}
                </div>
              )}
              {codePicture && (
                <p data-testid="barcode-picture-note" className="rounded-[var(--radius)] border border-[var(--border)] bg-[var(--surface-2)] px-2.5 py-2 text-[11px] leading-snug text-[var(--text-dim)]">
                  “{codePicture.layer}”: {pictureWarning(codePicture.reason)}
                </p>
              )}
              <div className="rounded-[var(--radius)] border border-[var(--border)] bg-[var(--surface-2)] px-2.5 py-2">
                <p className="text-[11px] text-[var(--text-dim)]">
                  {trRich("app.numbersStartnumberRunend", { startNumber: state.print.startNumber, runEnd }, { strong: (c) => <strong className="font-semibold text-[var(--text)]">{c}</strong>, strong2: (c) => <strong className="font-semibold text-[var(--text)]">{c}</strong> })}
                </p>
                <p className="mt-1 text-[11px] leading-snug text-[var(--text-faint)]">
                  {tr("app.matchYourBrowsersPaperSizeAnd")}
                </p>
              </div>
            </div>
          ),
        };
    }
  };

  const panelLayout = usePanelLayout(ws, panelBody, { update: updateWs, patchPanel, movePanel, dropPanel, dropGroup });


  /** Colour management in the status bar, while the canvas is proofing or warning: against what, and how many of the design's colours won't print. */
  const proofStatus = ((): { label: string; title: string; alert: boolean } | null => {
    if (!colorManaged) return null;
    const printing = ws.color.proof || ws.color.gamutWarning;
    const unprintable = printing ? designColors(activeDesign).filter((use) => color.check(use.hex)?.inGamut === false).length : 0;
    const more = tr("app.proofSetupThePrintConditionAnd");
    const seeing = ws.color.vision !== "normal" ? tr("app.colorVisionStatus", { vision: VISION_LABELS[ws.color.vision], severity: ws.color.visionSeverity, partial: ws.color.visionSeverity < 100 }) : "";
    // The colour vision check speaks up while a colour vision is being looked at.
    if (seeing && visionIssues.length > 0 && unprintable === 0) {
      return { label: tr("app.colorVisionIssuesLabel", { count: visionIssues.length }), title: tr("app.colorVisionIssuesTitle", { count: visionIssues.length, more }), alert: true };
    }
    if (!printing) return { label: seeing, title: tr("app.colorVisionStatusTitle", { vision: VISION_LABELS[ws.color.vision], more }), alert: false };
    if (unprintable > 0) {
      return {
        label: tr("app.unprintableColourWontPrintColours", { unprintable }),
        title: tr("app.aColourInThisDesignCant", { unprintable, name: color.condition.name, more }),
        alert: true,
      };
    }
    return {
      label: [tr("app.proofPreparingNameGamut", { proof: ws.color.proof, name: color.preparing ? "" : color.condition.name, preparing: color.preparing }), seeing].filter(Boolean).join(" · "),
      title: tr("app.proofingAgainstNameMoreChecking", { proof: ws.color.proof, name: color.condition.name, more }),
      alert: false,
    };
  })();

  /** Autosave in the status bar: where things stand, in a word or two. */
  const autosaveLabel = ((): { label: string; title: string; alert: boolean } | null => {
    const { state: at, savedAt, error } = autosave.status;
    const more = tr("app.autosaveRecoverySettingsAndEarlierVersions");
    if (at === "unavailable") return null;
    if (at === "off") return { label: tr("app.autosaveOff"), title: tr("app.nothingIsBeingSavedForYou", { more }), alert: false };
    if (at === "error") return { label: tr("app.autosaveFailed"), title: `${error ?? tr("app.theLastAutosaveFailed")} ${more}`, alert: true };
    if (at === "saving" || at === "pending") return { label: tr("app.saving"), title: more, alert: false };
    return savedAt ? { label: tr("app.savedSavedat", { savedAt: formatWhen(savedAt) }), title: tr("app.autosavedAtSavedatMore", { savedAt: formatWhen(savedAt), more }), alert: false } : { label: tr("app.autosaveOn"), title: more, alert: false };
  })();

  /** Distraction-free: only the canvas. Everything else is hidden, never moved, so it all comes back as it was. */
  const bare = ws.focusMode;
  const toolbar = ws.showToolbar && !bare ? (

            <Toolbar
              tool={tool}
              familyTools={familyTools}
              shapeKind={ws.toolDefaults.shape.kind}
              shapeRadius={ws.toolDefaults.shape.border.radius}
              customShape={customShape}
              onShapeTool={pickShapeTool}
              colors={{
                foreground: brush.color,
                background: brush.secondaryColor,
                onForeground: (color) => setBrush({ color }),
                onBackground: (secondaryColor) => setBrush({ secondaryColor }),
                onSwap: () => setBrush({ color: brush.secondaryColor, secondaryColor: brush.color }),
                onReset: () => setBrush({ color: "#000000", secondaryColor: "#ffffff" }),
              }}
              // Quick Mask is selection work: offered where the selection tools are (and while it is on, anywhere).
              quickMask={quickMask || toolInMode("marquee-rect", mode) ? { on: !!quickMask, onToggle: toggleQuickMask } : undefined}
              onSelect={setTool}
              side={ws.toolbarSide}
              mode={mode}
              onMode={changeMode}
              onStripMenu={(e) => openContextMenu(e, toolbarStripMenu(menuCtx), tr("common.tools"))}
              extensionTools={{ count: extensionTools.length, name: extensionTool?.name ?? null, onOpen: openExtensionTools }}
              onContextMenu={(e, t) =>
                openContextMenu(
                  e,
                  // Right-clicking the Shape tool lists every shape it can draw.
                  t === "shape"
                    ? [
                        ...shapeItems(menuCtx, ws.toolDefaults.shape.kind),
                        { kind: "separator" as const },
                        { label: tr("app.resetToolDefaults"), onSelect: () => setToolDefaults("shape", DEFAULT_TOOL_DEFAULTS.shape) },
                      ]
                    : buildToolMenu(menuCtx, t, () =>
                        t === "text" || t === "number" || t === "brush"
                          ? setToolDefaults(t, DEFAULT_TOOL_DEFAULTS[t])
                          : undefined
                      ),
                  t === "shape" ? tr("common.shapes") : familyOf(t)?.label ?? tr("app.toolActions")
                )
              }
            />
  ) : null;

  /** The canvas and what floats over it: the editor's middle, and Motion mode's preview. */
  const canvasArea = (
            <div data-tour="canvas" className="relative min-h-0 flex-1">
              <Canvas
                // Motion mode shows the design as it is at the playhead.
                design={
                  motionMode
                    ? motion.pose(freeformTool.applyPreview(gradientTool.applyPreview(smart.applyPreview(canvasDesign))))
                    : freeformTool.applyPreview(gradientTool.applyPreview(smart.applyPreview(canvasDesign)))
                }
                playback={motionMode && motion.live ? { clock: motion.clock, design: activeDesign, onPress: motion.pause } : null}
                gradient={{ line: gradientTool.line, onDrag: gradientTool.onDrag, onCancel: gradientTool.onCancel }}
                freeform={{ handles: freeformTool.handles, press: freeformTool.press }}
                previewNumber={state.print.startNumber}
                highlightId={
                  (findOpen && findMark?.designId === activeDesign.id ? findMark.elementId : null) ??
                  (linkMark?.designId === activeDesign.id ? linkMark.elementId : null)
                }
                selectedIds={selectedIds}
                scale={scale}
                showGrid={showGrid}
                snap={snap}
                fontsReady={fontsReady}
                tool={tool}
                handHeld={spaceHeld}
                viewportRef={viewportRef}
                crop={crop}
                onCropChange={(next) => crop && setCrop({ ...crop, crop: next })}
                onSelect={selectElement}
                onSetSelection={setSelection}
                // …and what is moved there goes to the keyframe at the playhead, where the property is animated.
                onPatch={motionMode ? motion.patchLayers : patchElements}
                typePathHit={(at) => !!typePathUnder(at)}
                onFrameResize={(id, box, axes, key) =>
                  patchLayout(id, { x: box.x, y: box.y, width: box.width, height: box.height, ...(axes.width ? { widthMode: "fixed" as const } : {}), ...(axes.height ? { heightMode: "fixed" as const } : {}) }, key)
                }
                onCreate={(type, rect, at) => createLayer(type, rect, at)}
                makeDraft={makeDraft}
                drawLine={ws.toolDefaults.shape.kind === "line"}
                onEditElement={editElement}
                onStartCrop={startCrop}
                onZoomStep={(direction, x, y) => stepZoom(zoomOutMode ? (-direction as 1 | -1) : direction, x, y)}
                onZoomBy={zoomBy}
                onContextMenu={(e, id, hits) => {
                  // On an underlined word: what to do about its spelling.
                  const misspelt = spellingIssueAt(e.clientX, e.clientY);
                  if (misspelt) return void spellingMenu(e, misspelt);
                  setPendingMenu({ x: e.clientX, y: e.clientY, target: id ? "layer" : "canvas", hits });
                }}
                onDropFiles={(files, at, targetId) => void placeFiles(files, at, targetId)}
                onDropAsset={(assetId, at, targetId) => {
                  const asset = assetsById.get(assetId);
                  if (!asset) return;
                  // A swatch colours the layer it lands on; anything else is placed where it is dropped.
                  if (asset.kind === "swatch") applySwatch(asset, targetId ? [targetId] : []);
                  else placeLibraryAsset(asset, { at });
                }}
                dragOut={dragOut}
                compare={canvasCompare}
                moveOptions={moveTool}
                transform={transform}
                onTransformChange={changeTransform}
                onTransformMenu={(e) => setPendingMenu({ x: e.clientX, y: e.clientY, target: "transform" })}
                brush={paintBrush}
                onBeginPaint={beginPaint}
                onCommitPaint={commitPaint}
                canvasCrop={cropTool.canvas}
                viewFilter={viewFilterCss(channels.view.shown)}
                channelOverlays={channelOverlays}
                proof={colorManaged ? { table: color.table, proof: ws.color.proof, gamut: ws.color.gamutWarning, warning: ws.color.warningColor, vision: visionSim } : null}
                selection={{
                  outline: sel.outline,
                  grid: { width: sel.size.width, height: sel.size.height },
                  busy: !!sel.busy,
                  refine: sel.refine
                    ? { selection: sel.refine.preview, view: sel.refine.view, opacity: sel.refine.opacity }
                    : sel.colorRange
                      ? { selection: sel.colorRange.preview, view: sel.colorRange.view, opacity: sel.colorRange.opacity }
                      : null,
                }}
                selectOptions={{
                  mode: ws.toolDefaults.select.mode,
                  size: ws.toolDefaults.select.size,
                  removeSize: ws.toolDefaults.select.removeSize,
                }}
                onSelectionGesture={(g) => void sel.handleGesture(g)}
                onRemoveStroke={(points, diameterMm) => void gen.remove({ points, diameterMm })}
                onBucket={(at) => void fills.bucket(at)}
                retouch={{
                  clone: ws.toolDefaults.clone,
                  heal: ws.toolDefaults.heal,
                  toning: ws.toolDefaults.toning,
                  clip: (target) => (sel.hasSelection && sel.selection ? selectionCoverage(target, sel.selection) : null),
                  notify,
                }}
                onComment={startComment}
                collabLayer={
                  collab.session && collab.live
                    ? (px) => (
                        <>
                          <RemoteLayer session={collab.session!} design={activeDesign} px={px} me={collab.account.user?.id ?? null} />
                          <CommentLayer
                            session={collab.session!}
                            design={activeDesign}
                            px={px}
                            me={collab.account.user?.id ?? null}
                            role={collab.role}
                            openId={openThread}
                            draft={commentDraft}
                            onOpen={(id) => {
                              setCommentDraft(null);
                              setOpenThread(id);
                            }}
                            onDraftDone={(thread) => {
                              setCommentDraft(null);
                              if (thread) setOpenThread(thread.id);
                            }}
                          />
                        </>
                      )
                    : undefined
                }
                extensionTool={
                  extensionTool
                    ? {
                        extension: extensionTool.extension,
                        tool: extensionTool.id,
                        name: extensionTool.name,
                        cursor: extensionTool.cursor,
                        values: extensionValues[extensionToolKey] ?? {},
                        color: brush.color,
                        clip: (target) => (sel.hasSelection && sel.selection ? selectionCoverage(target, sel.selection) : null),
                        notify,
                      }
                    : null
                }
                paths={canvasPaths}
                showDielines={ws.dielines.show}
                guides={{
                  prefs: ws.guides,
                  preview: guidePreview,
                  onChange: setGuides,
                  onShow: () => setGuidePrefs({ showGuides: true }),
                  onEdit: (id) => setDialog({ kind: "newGuide", editId: id }),
                  onGuideMenu: (e, id) => openContextMenu(e, guideMenuItems(menuCtx, id), tr("app.guide")),
                  onRulerMenu: (e) => openContextMenu(e, rulerMenuItems(menuCtx), tr("common.rulers")),
                }}
                colorRange={sel.colorRange ? { eyedropper: sel.colorRange.eyedropper, onSample: sel.sampleColorRange } : null}
                slices={{
                  data: designSlices,
                  show: ws.slices.show,
                  selected: sliceSelected,
                  onSelect: setSlicePick,
                  onChange: setSlices,
                  onMenu: (e, id) => openContextMenu(e, sliceMenuItems(menuCtx, id), tr("app.slice")),
                }}
                annotations={{
                  data: annotations,
                  show: ws.annotations.show,
                  selected: annotationSelected,
                  onSelect: setAnnotationPick,
                  onChange: setAnnotations,
                  onMenu: (e, ref) => openContextMenu(e, annotationMenuItems(menuCtx, ref), tr("app.annotation")),
                }}
              />
              {/* What is rendering in the background, over a corner of the canvas — never over a panel. */}
              <ActivityIndicator />
              {sel.refine && (
                <SelectAndMaskPanel
                  session={sel.refine}
                  canMatte={ai.can("matte")}
                  busy={!!sel.busy || !!ai.job}
                  hasLayer={selectedCount === 1 && !!selected}
                  onChange={sel.patchRefine}
                  onRefineHair={() => void sel.refineHair()}
                  onCancel={() => sel.closeRefine(false)}
                  onApply={(output) => void finishRefine(output)}
                />
              )}
              {sel.colorRange && (
                <ColorRangePanel
                  session={sel.colorRange}
                  labelMm={{ width: activeDesign.width, height: activeDesign.height }}
                  sampleAll={ws.toolDefaults.select.sampleAll || !(selectedCount === 1 && (selected?.type === "image" || selected?.type === "raster"))}
                  onChange={sel.patchColorRange}
                  onSample={sel.sampleColorRange}
                  onRemoveSample={sel.removeColorSample}
                  onCancel={() => sel.closeColorRange(false)}
                  onOk={() => sel.closeColorRange(true)}
                />
              )}
              {designs.recording && recordTarget.current && (
                <div
                  role="status"
                  aria-label={tr("app.recordingAnAction")}
                  className="pointer-events-auto absolute left-3 top-3 z-30 flex items-center gap-1.5 rounded-[10px] border border-[var(--danger)] bg-[var(--surface)] py-1 pl-2.5 pr-1 shadow-2xl"
                >
                  <span aria-hidden="true" className="h-2 w-2 animate-pulse rounded-full bg-[var(--danger)]" />
                  <span className="text-[11px] font-medium text-[var(--text)]">
                    {tr("app.recordingNameCountStepSteps", { name: recordTarget.current.name, count: liveSteps.length })}
                  </span>
                  <button
                    type="button"
                    onClick={() => stopRecording(true)}
                    className="inline-flex h-6 items-center gap-1 rounded-[6px] bg-[var(--accent)] px-2 text-[11px] font-medium text-[var(--accent-text)] hover:brightness-110"
                  >
                    <Icon name="stop" size={9} /> {tr("app.stop")}
                  </button>
                </div>
              )}
              {selectedCount === 1 && selected && isLinked(selected) && !transform && !crop && (() => {
                const family = linkFamily(state.designs, selected.linkId);
                const at = family.findIndex((m) => m.designId === activeDesign.id && m.elementId === selected.id);
                return (
                  <LinkedLayerBar
                    index={Math.max(at, 0)}
                    total={family.length}
                    designName={activeDesign.name}
                    sync={linkPrefs.sync}
                    geometry={linkPrefs.geometry}
                    onStep={stepLinkedLayer}
                    onSync={(sync) => setLinkPrefs({ sync })}
                    onGeometry={(geometry) => setLinkPrefs({ geometry })}
                    onUnlink={unlinkSelected}
                  />
                );
              })()}
              {compare.state.on && (
                <CompareBar compare={compare} groups={compareGroups} shortcuts={{ flip: shortcutLabel("view.compareFlip", keymap), toggle: shortcutLabel("view.compare", keymap) }} />
              )}
              {!sel.refine && !sel.colorRange && !motionMode && (
                <TaskBar
                  ai={ai}
                  hasSelection={sel.hasSelection}
                  busy={sel.busy ?? fills.busy}
                  selected={selectedCount === 1 ? selected : null}
                  onFillDialog={() => openFill()}
                  onContentAwareFill={() => openFill("content-aware")}
                  onFill={(prompt) => void gen.fill(prompt, "fill")}
                  onRemove={() => void gen.remove()}
                  onRefine={() => void sel.openRefine()}
                  onInvert={sel.invert}
                  onMask={() => void addMask("reveal-selection")}
                  onDeselect={sel.deselect}
                  onQuickMask={enterQuickMask}
                  quickMask={
                    quickMask
                      ? {
                          tint: quickTint,
                          onTint: (quickMaskTint) => setToolDefaults("select", { quickMaskTint }),
                          onInvert: () => void invertQuickMask(),
                          onDone: () => void leaveQuickMask(),
                          shortcut: shortcutLabel("select.quickMask", keymap),
                        }
                      : undefined
                  }
                  onSelectSubject={() => sel.selectSubject("new")}
                  onRemoveBackground={() => selectedPixelLayer && void gen.removeBackground(selectedPixelLayer)}
                  onImageTrace={mode === "vector" || mode === "pixel" ? openImageTrace : undefined}
                  onSimilar={() => selectedPixelLayer && void gen.similar(selectedPixelLayer)}
                  onExpand={() => selected?.type === "image" && setDialog({ kind: "expand", id: selected.id })}
                />
              )}
            </div>
  );

  return (
    <GamutContext.Provider value={colorManaged ? color.check : null}>
    <TypeStylesContext.Provider value={typeStylesApi}>
      {/* ---------- Screen UI (hidden when printing) ---------- */}
      <div className="screen-only flex h-screen flex-col bg-[var(--bg)] text-[var(--text)]">
        {/* Hidden inputs. Import comes first: it is the long-standing entry point. */}
        <input
          ref={importRef}
          type="file"
          aria-label={tr("app.importDesignsOrAnImageAs")}
          accept="application/json,.json,.labelproj,image/*"
          className="sr-only"
          tabIndex={-1}
          onChange={(event) => {
            const file = event.target.files?.[0];
            if (file) void handleImport(file);
            event.target.value = "";
          }}
        />
        <input
          ref={projectRef}
          type="file"
          aria-label={tr("app.openAProjectFile")}
          accept=".labelproj,application/json,.json"
          className="sr-only"
          tabIndex={-1}
          onChange={(event) => {
            const file = event.target.files?.[0];
            event.target.value = "";
            if (file) void openProjectFile(file);
          }}
        />
        <input
          ref={placeRef}
          type="file"
          aria-label={tr("app.chooseImagesToPlace")}
          accept="image/*"
          multiple
          className="sr-only"
          tabIndex={-1}
          onChange={(event) => {
            const files = Array.from(event.target.files ?? []);
            event.target.value = "";
            const replaceId = replaceTarget.current;
            replaceTarget.current = null;
            if (files.length === 0) return;
            if (replaceId) void replaceImageSource(replaceId, files[0]);
            else void placeFiles(files);
          }}
        />

        {view === "home" ? (
          <HomeScreen
            designs={documentHeads(documents)}
            activeDesign={activeDesign.artboard ? artboards[0] : activeDesign}
            previewNumber={state.print.startNumber}
            prefs={home.prefs}
            onPrefs={(next) => home.update(next)}
            saved={savedPresets.presets}
            onOpen={openProject}
            onNewProject={(initial) => setNewProject({ initial })}
            onImport={() => importRef.current?.click()}
            onDelete={deleteProject}
            onSettings={() => setHomeSettings(true)}
            onContinue={() => openProject(activeDesign.id)}
            onMenu={(x, y, items, label) => setContextMenu({ x, y, items, label })}
            load={projectsLoad}
            problem={{
              onRetry: retryProjects,
              onRecover: autosave.versions.length > 0 ? () => setDialog("autosave") : undefined,
              // i18n-ignore: a file name.
              onSaveDamaged: damagedCopy !== undefined ? () => saveTextFile(damagedCopy, "label-studio-unreadable-projects.json", "application/json") : undefined,
              onDismiss: () => (designs.loadProblem ? designs.dismissLoadProblem() : autosave.dismissReadError()),
            }}
          />
        ) : (
        <ErrorBoundary
          resetKey={editorResetKey}
          onError={editorCrashed}
          fallback={(_error, reset) => (
            <EditorCrashed
              canUndo={canUndo}
              onUndo={() => {
                undo();
                reset();
              }}
              onRetry={reset}
            />
          )}
        >
        <>
        {/* ---------- Menu bar ---------- */}
        {bare && <DistractionFreeExit onExit={cmd.toggleFocus} />}
        {!bare && (
        <header className="relative z-30 flex h-9 shrink-0 items-center gap-2 border-b border-[var(--border)] bg-[var(--surface)] px-2">
          <span
            aria-hidden="true"
            className="flex h-5 w-5 items-center justify-center rounded-[5px] bg-[var(--accent)] text-[10px] font-bold text-[var(--accent-text)]"
          >
            #
          </span>
          <h1 className="sr-only">{tr("app.labelStudio")}</h1>
          <button
            type="button"
            data-help="control:home"
            aria-label={tr("common.home")}
            onClick={goHome}
            className="flex h-7 w-7 items-center justify-center rounded-[5px] text-[var(--text-dim)] hover:bg-[var(--surface-3)] hover:text-[var(--text)]"
          >
            <Icon name="home" />
          </button>
          <MenuBar menus={buildMenuBar(menuCtx)} />
          <ModeSwitcher mode={mode} onMode={changeMode} />

          <div className="ml-auto flex items-center gap-1">
            <button
              type="button"
              data-help="action:edit.undo"
              data-help-title={canUndo && undoLabel ? tr("menus.undoUndolabel", { undoLabel }) : undefined}
              aria-label={tr("common.undo")}
              disabled={!canUndo && !transform}
              onClick={cmd.undo}
              className="flex h-7 w-7 items-center justify-center rounded-[5px] text-[var(--text-dim)] hover:bg-[var(--surface-3)] hover:text-[var(--text)] disabled:opacity-30"
            >
              <Icon name="undo" />
            </button>
            <button
              type="button"
              data-help="action:edit.redo"
              data-help-title={canRedo && redoLabel ? tr("menus.redoRedolabel", { redoLabel }) : undefined}
              aria-label={tr("common.redo")}
              disabled={!canRedo && !transform}
              onClick={cmd.redo}
              className="flex h-7 w-7 items-center justify-center rounded-[5px] text-[var(--text-dim)] hover:bg-[var(--surface-3)] hover:text-[var(--text)] disabled:opacity-30"
            >
              <Icon name="redo" />
            </button>
            <span aria-hidden="true" className="mx-1 h-5 w-px bg-[var(--border)]" />
            <button
              type="button"
              title={theme.appearance.mode === "light" ? tr("app.switchToDark") : tr("app.switchToLight")}
              aria-label={theme.appearance.mode === "light" ? tr("app.switchToDark") : tr("app.switchToLight")}
              onClick={theme.toggleMode}
              className="flex h-7 w-7 items-center justify-center rounded-[5px] text-[var(--text-dim)] hover:bg-[var(--surface-3)] hover:text-[var(--text)]"
            >
              {theme.appearance.mode === "light" ? "☾" : "☀"}
            </button>
            <WorkspaceSwitcher prefs={ws} items={workspaceItems(menuCtx)} />
            <CollabHeader
              collab={collab}
              designName={designLabel}
              onSignIn={() => setDialog({ kind: "account", mode: "signIn" })}
              onProfile={() => setDialog({ kind: "account", mode: "profile" })}
              onProjects={() => runCollab("projects")}
              onShare={() => runCollab("share")}
              onGoToPeer={goToPeer}
            />
            <Button variant="ghost" onClick={() => setDialog("appearance")} title={tr("app.appearanceWorkspace")}>
              {tr("app.appearance")}
            </Button>
            <Button variant="primary" disabled={printing || runCount === 0} onClick={() => void handlePrint()}>
              {printing ? tr("app.preparing") : tr("app.printRuncount", { runCount })}
            </Button>
          </div>
        </header>
        )}

        {ws.showOptionsBar && !bare && !motionMode && (
          <OptionsBar
            extensionTool={
              extensionTool
                ? {
                    name: extensionTool.name,
                    options: (
                      <ExtensionOptions
                        kind="tool"
                        layout="inline"
                        extension={extensionTool.extension}
                        id={extensionTool.id}
                        values={extensionValues[extensionToolKey] ?? {}}
                        onChange={(values) => setExtensionValues((all) => ({ ...all, [extensionToolKey]: values }))}
                      />
                    ),
                  }
                : null
            }
            overflow={ws.optionsBarOverflow}
            onBarMenu={(e) => openContextMenu(e, optionsBarMenu(menuCtx), tr("app.toolOptionsBar"))}
            tool={tool}
            selected={selected}
            selectedCount={alignBoxes.length}
            fontOptions={fontOptions}
            moveTool={moveTool}
            onMoveTool={setMoveTool}
            onFreeTransform={() => startTransform("free")}
            transform={
              transform
                ? {
                    session: transform,
                    onChange: changeTransform,
                    contentAware: transform.contentAware
                      ? {
                          channels: (activeDesign.channels ?? []).map((c) => ({ id: c.id, name: c.name })),
                          hasSelection: sel.hasSelection,
                          preparing: cas.preparing,
                          onSettings: setContentAware,
                        }
                      : undefined,
                    onMode: (m) => startTransform(m),
                    onWarpStyle: (style, bend) => setTransform(setWarpStyle({ ...transform, mode: "warp" }, style, bend)),
                    onRotate: (deg) => setTransform(rotateSession(transform, deg)),
                    onFlip: (axis) => setTransform(flipSession(transform, axis)),
                    onReset: () => setTransform(resetSession(transform)),
                    onApply: () => commitTransform(),
                    onCancel: cancelTransform,
                  }
                : null
            }
            onShowBrushPanel={() => revealPanel("brush")}
            onShowCharacterPanel={() => revealPanel("character")}
            onWarpText={() => openProperties("text", "text")}
            annotations={{
              data: annotations,
              selected: annotationSelected,
              unit: activeDesign.unit,
              onRemove: removeOneAnnotation,
              onClear: clearAnnotationKind,
            }}
            toolDefaults={ws.toolDefaults}
            onToolDefaults={setToolDefaults}
            onElementChange={patchElement}
            onOpenProperties={(c) => openProperties(c)}
            align={alignProps}
            zoom={{
              scale,
              isFit: zoom === 0,
              zoomOut: zoomOutMode,
              onZoomOutChange: setZoomOutMode,
              onFit: () => setZoom(0),
              onActual: () => zoomTo(1),
              onStep: (d) => stepZoom(d),
              onZoom: (z) => zoomTo(z),
            }}
            crop={{
              session: crop,
              ratioKey: cropRatioKey,
              onRatio: setCropRatio,
              onApply: commitCrop,
              onCancel: () => setCrop(null),
              onReset: () => {
                setCropRatioKey("free");
                if (crop) setCrop({ ...crop, ratio: null, crop: { ...NO_CROP } });
              },
              onClear: () => patchSelectedImage((el) => clearCrop(el)),
              onLayer: () => selected && startCrop(selected.id),
              canvas: {
                settings: ws.toolDefaults.crop,
                onSettings: cropTool.changeSettings,
                box: cropTool.draft.box,
                angle: cropTool.draft.angle,
                unit: activeDesign.unit,
                changed: cropTool.changed,
                busy: cropTool.busy,
                straighten: cropTool.straighten,
                onStraighten: cropTool.setStraighten,
                onAngle: cropTool.setAngle,
                onReset: cropTool.reset,
                onApply: () => void cropTool.apply(),
                hidden: cropTool.hidden,
                onRevealAll: () => void cropTool.revealAll(),
              },
            }}
            view={{ grid: showGrid, snap, onGrid: setShowGrid, onSnap: setSnap }}
            select={{
              hasSelection: sel.hasSelection,
              busy: sel.busy,
              canSubject: ai.can("subject"),
              canSegment: ai.can("segment"),
              onSelectSubject: () => sel.selectSubject("new"),
              onSelectAndMask: () => void sel.openRefine(),
              onDeselect: sel.deselect,
            }}
            fill={{ patterns: fills.patterns, busy: fills.busy, onOpenDialog: () => openFill() }}
            gradient={{ binding: gradientBinding, onOpen: () => setGradientWindow((w) => w ?? { fresh: null, tool: null }) }}
            freeform={{
              layerName: freeformTool.layer?.name ?? null,
              mode: freeformTool.layer?.adjustment.mode ?? ws.toolDefaults.freeformGradient.mode,
              onMode: (mode) => (freeformTool.layer ? freeformTool.setMode(mode) : setToolDefaults("freeformGradient", { mode })),
              color: freeformTool.pickedColor,
              onColor: freeformTool.setColor,
              spread: freeformTool.pickedSpread,
              onSpread: freeformTool.setSpread,
              mesh: freeformTool.layer
                ? { columns: freeformTool.layer.adjustment.mesh.columns, rows: freeformTool.layer.adjustment.mesh.rows }
                : { columns: ws.toolDefaults.freeformGradient.columns, rows: ws.toolDefaults.freeformGradient.rows },
              onMesh: (columns, rows) => (freeformTool.layer ? freeformTool.setMeshSize(columns, rows) : setToolDefaults("freeformGradient", { columns, rows })),
            }}
            slices={{
              slices: designSlices,
              selectedId: sliceSelected,
              unit: activeDesign.unit,
              label: { width: activeDesign.width, height: activeDesign.height },
              canFromGuides: !!slicesFromGuides(activeDesign),
              onPatch: patchSlice,
              onDivide: divideSlice,
              onFromGuides: slicesFromGuideLines,
              onRemove: removeSlice,
              onClear: clearSlices,
              onExport: exportSlices,
            }}
            shapeOps={{
              combinable: combinable.length,
              mergeable,
              shapes: designs.selectedElements.filter((e) => e.type === "shape").length,
              hasSelection: sel.hasSelection,
              onCombine: combineShapes,
              onMerge: mergeComponentsOfShape,
              onToSelection: () => selectionFromShapes(),
              onFromSelection: shapeFromSelection,
            }}
            paths={{
              pen: ws.toolDefaults.pen,
              onPen: (patch) => setToolDefaults("pen", patch),
              shapeDefaults: ws.toolDefaults.shape,
              onShapeDefaults: (patch) => setToolDefaults("shape", patch),
              shape: (() => {
                const t = paths.active?.target;
                const el = t?.kind === "shape" ? activeDesign.elements.find((e) => e.id === t.id) : undefined;
                return el?.type === "shape" ? el : null;
              })(),
              onShapeChange: (patch) => {
                const t = paths.active?.target;
                if (t?.kind === "shape") patchElement(t.id, patch as Partial<LabelElement>);
              },
              hasActivePath: !!paths.active && paths.active.path.subpaths.length > 0,
              selectedAnchors: paths.anchors.length,
              selectedOp,
              onSetOp: setComponentOps,
              onArrange: arrangeSelectedComponents,
              onConvert: convertAnchors,
              onDeleteSelected: deleteSelectedPathParts,
              onMakeSelection: () => paths.active && setDialog({ kind: "makeSelection", target: paths.active.target }),
              onMakeMask: () => paths.addVectorMask("path"),
              onMakeShape: paths.toShapeLayer,
              canMask: selectedCount === 1,
            }}
          />
        )}

        <div className="flex min-h-0 flex-1">
          {motionMode && !bare ? (
            <MotionWorkspace
              design={activeDesign}
              shown={motion.pose(activeDesign)}
              api={motion}
              selectedIds={selectedIds}
              onSelect={(id, additive) => selectElement(id, additive ? "toggle" : "replace")}
              preview={canvasArea}
              layers={panelBody("layers").content}
              compositions={documents}
              media={motionMedia}
              onOpenComposition={selectDesign}
              onNewComposition={(e) => openContextMenu(e, newDesignItems(menuCtx), tr("app.newComposition"))}
              onImport={cmd.placeEmbedded}
              onAddMedia={addMotionMedia}
              onAddLayer={(type) => cmd.addLayer(type)}
              tool={tool}
              onTool={setTool}
              onFit={() => setZoom(0)}
              onExport={() => cmd.motion("export")}
              onMenu={openContextMenu}
              keysLive={!dialog && !newProject && !homeSettings && !smart.dialogOpen && !playing}
            />
          ) : (
            <>
          {ws.toolbarSide === "left" && toolbar}
          {panelLayout.left}

          {/* ---------- Canvas ---------- */}
          <main data-panel-area className="flex min-w-0 flex-1 flex-col">
            {ws.showTabs && !bare && (
              <DocumentTabs
                tabs={openTabs}
                activeId={activeDesign.id}
                onSelect={selectDesign}
                onClose={closeTab}
                newMenu={newDesignItems(menuCtx)}
              />
            )}
            {activeDesign.artboard && canHaveArtboards && !bare && (
              <ArtboardBar
                artboards={artboards}
                activeId={activeDesign.id}
                number={state.print.startNumber}
                onSelect={selectDesign}
                onAdd={() => openArtboardDialog("new")}
                onRename={renameArtboardTo}
                onMenu={openArtboardMenu}
              />
            )}
            {canvasArea}
          </main>

          {panelLayout.right}
          {ws.toolbarSide === "right" && toolbar}
            </>
          )}
        </div>
        {!(motionMode && !bare) && panelLayout.floating}

        {ws.showStatusBar && !bare && (
          <StatusBar
            hint={hint}
            unit={activeDesign.unit}
            selected={selected}
            selectedCount={selectedCount}
            zoom={{
              scale,
              isFit: zoom === 0,
              onZoom: (z) => zoomTo(z),
              onStep: (d) => stepZoom(d),
              onFit: () => setZoom(0),
            }}
            previewNumber={state.print.startNumber}
            missingFonts={missingFonts.length}
            onShowFonts={() => revealPanel("fonts")}
            memory={memory.current ? formatBytes(editorBytes(memory.current).bytes) : null}
            onMemory={() => openMemory("usage")}
            autosave={autosaveLabel}
            onAutosave={() => setDialog("autosave")}
            proof={proofStatus}
            onProof={() => setDialog("proofSetup")}
          />
        )}
        </>
        </ErrorBoundary>
        )}

        {newProject && (
          <NewProjectDialog
            initial={newProject.initial}
            saved={savedPresets.presets}
            templates={PRESETS}
            onSavePreset={(label, settings) => {
              const preset = savedPresets.save(label, settings);
              notify("info", tr("app.savedThePresetLabel", { label: preset.label }));
              return preset;
            }}
            onDeletePreset={savedPresets.remove}
            onCreate={createProject}
            onClose={() => setNewProject(null)}
          />
        )}
        {homeSettings && (
          <HomeSettingsDialog
            designs={documents}
            prefs={home.prefs}
            onPrefs={(next) => home.update(next)}
            onShortcuts={() => {
              setHomeSettings(false);
              setDialog("shortcuts");
            }}
            onClose={() => setHomeSettings(false)}
          />
        )}

        <ToastStack toasts={toasts.list} onDismiss={toasts.dismiss} />

        {closingTab && (
          <CloseTabDialog
            name={state.designs.find((d) => d.id === closingTab.id)?.name ?? ""}
            work={closingTab.work}
            onKeep={() => setClosingTab(null)}
            onDiscard={() => {
              setClosingTab(null);
              closeTab(closingTab.id, true);
            }}
          />
        )}

        {contextMenu && <ContextMenu menu={contextMenu} onClose={() => setContextMenu(null)} />}

        {dialog === "newWorkspace" && (
          <SaveWorkspaceDialog
            prefs={ws}
            onSave={(name) => {
              workspaces.saveAs(name);
              notify("info", tr("app.savedThePanelsAsWorkspaceName", { name }));
            }}
            onClose={() => setDialog(null)}
          />
        )}
        {dialog === "manageWorkspaces" && (
          <ManageWorkspacesDialog prefs={ws} onRename={workspaces.rename} onDelete={workspaces.remove} onClose={() => setDialog(null)} />
        )}

        {dialog === "appearance" && (
          <AppearanceDialog
            theme={theme}
            workspace={ws}
            onWorkspace={updateWs}
            onTogglePanel={togglePanel}
            onReset={resetWorkspace}
            onShortcuts={() => setDialog("shortcuts")}
            onClose={() => setDialog(null)}
          />
        )}
        {dialog === "shortcuts" && <ShortcutsDialog onClose={() => setDialog(null)} />}
        {dialog === "help" && (
          <HelpIndexDialog
            entries={buildHelpIndex({ menus: buildMenuBar({ ...menuCtx, mode: "all" }), keymap, setTool })}
            onClose={() => setDialog(null)}
            onShow={(id) => startTour(id)}
            onTour={() => startTour()}
            onShortcuts={() => setDialog("shortcuts")}
          />
        )}
        {tour && <Tour steps={tour} onPrepare={(step) => step.panel && revealPanel(step.panel)} onEnd={endTour} />}
        {tourInvite && !tour && view === "editor" && (
          <TourInvite
            onStart={() => {
              setTourInvite(false);
              startTour();
            }}
            onDismiss={() => setTourInvite(false)}
          />
        )}
        {adjustmentDialogLayer && view === "editor" && (
          <NewAdjustmentDialog
            key={adjustmentDialogLayer.id}
            layer={adjustmentDialogLayer}
            onChange={(adjustment) => patchElement(adjustmentDialogLayer.id, { adjustment } as Partial<LabelElement>)}
            onClipChange={(clip) => patchElement(adjustmentDialogLayer.id, { clip: clip || undefined } as Partial<LabelElement>)}
            onSampleBelow={() => sampleBelow(adjustmentDialogLayer.id)}
            onOk={() => closeAdjustmentDialog(true)}
            onCancel={() => closeAdjustmentDialog(false)}
          />
        )}
        {gradientWindow && view === "editor" && (
          <GradientWindow
            binding={gradientBinding}
            colors={paintColors}
            fresh={gradientFresh}
            onOk={() => closeGradientWindow(true)}
            onCancel={() => closeGradientWindow(!gradientFresh)}
          />
        )}
        <HelpTooltips />
        {playing && (
          // Playing: the editor waits, so nothing done meanwhile lands in the middle of the action.
          <div className="fixed inset-0 z-[90] flex items-start justify-center bg-black/10 pt-24" onPointerDown={(e) => e.preventDefault()}>
            <div role="dialog" aria-label={tr("app.playingAnAction")} className="flex min-w-[18rem] flex-col gap-2 rounded-[var(--radius)] border border-[var(--border-strong)] bg-[var(--surface)] p-3 shadow-2xl">
              <span className="flex items-center gap-2 text-[12px] font-semibold text-[var(--text)]">
                <span aria-hidden="true" className="ai-spinner" />
                {tr("app.playingName", { name: playing.name })}
              </span>
              <span role="status" className="text-[11px] text-[var(--text-dim)]">
                {tr("app.stepStepOfTotalLabel", { step: playing.step, total: playing.total, label: playing.label })}
              </span>
              <div className="h-1 overflow-hidden rounded-full bg-[var(--surface-3)]">
                <div className="h-full bg-[var(--accent)] transition-[width]" style={{ width: `${(playing.step / playing.total) * 100}%` }} />
              </div>
              <span className="flex justify-end">
                <Button onClick={() => (stopRequested.current = true)}>{tr("app.stopAfterThisStep")}</Button>
              </span>
            </div>
          </div>
        )}
        {findOpen && view === "editor" && (
          <FindReplaceDialog
            designs={state.designs}
            activeId={activeDesign.id}
            print={state.print}
            onJump={goToLayer}
            onHighlight={setFindMark}
            onApply={applyFindReplace}
            onClose={() => setFindOpen(false)}
          />
        )}
        {(dialog === "presets" || (typeof dialog === "object" && dialog?.kind === "presets")) && (
          <PresetLibraryDialog initialKind={typeof dialog === "object" ? dialog.show : undefined} onClose={() => setDialog(null)} onSaveFile={download} />
        )}
        {typeof dialog === "object" &&
          dialog?.kind === "newGuide" &&
          (() => {
            const editing = dialog.editId ? designGuides.find((g) => g.id === dialog.editId) : undefined;
            if (dialog.editId && !editing) return null;
            return (
              <NewGuideDialog
                key={dialog.editId ?? "new"}
                unit={activeDesign.unit}
                guide={editing}
                onPreview={setGuidePreview}
                onApply={({ orientation, position, color }) => {
                  if (editing) {
                    const { color: _old, ...rest } = editing;
                    void _old;
                    setGuides(
                      designGuides.map((g) =>
                        g.id === editing.id ? { ...rest, orientation, position, ...(color ? { color } : {}) } : g
                      ),
                      "guide-edit"
                    );
                  } else {
                    setGuides(mergeGuides(designGuides, [makeGuide(orientation, position, { color })]), "guide-new");
                    if (!ws.guides.showGuides) setGuidePrefs({ showGuides: true });
                  }
                }}
                onClose={() => setDialog(null)}
              />
            );
          })()}
        {typeof dialog === "object" && dialog?.kind === "textStyle" && (
          <TextStyleDialog
            design={activeDesign}
            kind={dialog.styleKind}
            styleId={dialog.id}
            fontOptions={fontOptions}
            onSave={(next) => {
              changeStyles(next, `style-edit:${dialog.id}:${Date.now()}`, tr("app.editStyle"));
              setDialog(null);
            }}
            onClose={() => setDialog(null)}
          />
        )}
        {dialog === "duotone" && <DuotoneDialog design={activeDesign} number={state.print.startNumber} onApply={applyDuotone} onClose={() => setDialog(null)} />}
        {dialog === "separations" && (
          <SeparationsDialog
            design={activeDesign}
            number={state.print.startNumber}
            color={color}
            onSelectLayers={(ids) => {
              setSelection(ids);
              setDialog(null);
            }}
            onClose={() => setDialog(null)}
          />
        )}
        {dialog === "proofSetup" && (
          <ProofSetupDialog
            prefs={ws.color}
            onChange={setColorPrefs}
            color={color}
            design={activeDesign}
            onPullBack={pullColorsBack}
            vision={{ issues: visionIssues, ignored: activeDesign.colorVision?.ignored?.length ?? 0, printedOn: printedColor?.name ?? null }}
            onVisionFix={fixVisionIssue}
            onVisionIgnore={ignoreVisionIssue}
            onVisionRestore={restoreVisionIssues}
            onSelectLayers={(ids) => {
              setSelection(ids);
              setDialog(null);
              revealPanel("layers");
            }}
            onClose={() => setDialog(null)}
          />
        )}
        {dialog === "autosave" && (
          <AutosaveDialog
            autosave={autosave}
            prefs={ws.autosave}
            onPrefs={(patch) => updateWs((p) => ({ autosave: { ...p.autosave, ...patch } }))}
            onSaveFile={download}
            onClose={() => setDialog(null)}
          />
        )}
        {dialog === "dataMerge" && (
          <DataMergeDialog
            design={activeDesign}
            print={state.print}
            onApply={(data) => {
              setPrint({ data });
              notify("info", tr("app.countLabelFromFilenameNothingPrints", { count: data.rows.length, fileName: data.fileName }));
            }}
            onClose={() => setDialog(null)}
          />
        )}
        {dialog === "extensions" && <ExtensionsDialog notify={notify} onClose={() => setDialog(null)} />}
        {typeof dialog === "object" && dialog?.kind === "extensionCommand" && (
          <CommandDialog
            command={dialog.command}
            onClose={() => setDialog(null)}
            onRun={(values) => {
              const { command } = dialog;
              setDialog(null);
              void runExtensionCommand(command, values);
            }}
          />
        )}
        {scriptConsole && (
          <ScriptConsole
            onRun={(source, name) => void runScriptText(source, name)}
            onStop={stopRun}
            onClose={() => setScriptConsole(false)}
            commands={extensionCommands}
            onCommand={startExtensionCommand}
            onDownload={(source, filename) => saveTextFile(source, filename, "text/javascript")}
          />
        )}
        {typeof dialog === "object" && dialog?.kind === "account" && <AccountDialog mode={dialog.mode} notify={notify} onClose={() => setDialog(null)} />}
        {dialog === "sharedProjects" && <ProjectsDialog collab={collab} currentName={activeDesign.name} notify={notify} onClose={() => setDialog(null)} />}
        {dialog === "share" && collab.live && <ShareDialog collab={collab} notify={notify} onClose={() => setDialog(null)} />}
        {typeof dialog === "object" && dialog?.kind === "artboard" && (
          <ArtboardDialog
            key={`${dialog.mode}:${activeDesign.id}`}
            mode={dialog.mode}
            source={activeDesign}
            artboards={artboards}
            onCreate={createArtboard}
            onSave={(options) => void saveArtboardOptions(options)}
            onClose={() => setDialog(null)}
          />
        )}
        {typeof dialog === "object" && dialog?.kind === "focusStack" && (
          <FocusStackDialog design={activeDesign} initial={dialog.initial} onApply={(stacked, options) => applyFocusStack(stacked, options.hide)} onClose={() => setDialog(null)} />
        )}
        {typeof dialog === "object" && dialog?.kind === "skyReplacement" && (() => {
          const photo = activeDesign.elements.find((e) => e.id === dialog.photoId);
          return isPhotoLayer(photo) ? (
            <SkyReplacementDialog design={activeDesign} photo={photo} ai={ai} onApply={applySkyReplacement} onClose={() => setDialog(null)} />
          ) : null;
        })()}
        {typeof dialog === "object" && dialog?.kind === "panorama" && (
          <PanoramaDialog design={activeDesign} initial={dialog.initial} onApply={(merged, options) => applyPanorama(merged, options.hide)} onClose={() => setDialog(null)} />
        )}
        {typeof dialog === "object" && dialog?.kind === "export" && (
          <ExportDialog
            job={dialog.job}
            initialSource={dialog.source}
            notify={notify}
            onArtboardOutput={setArtboardRun}
            colour={{ conditions: color.conditions, condition: color.condition, settings: color.settings, onChoose: (conditionId) => setColorPrefs({ conditionId }), onLoad: color.addProfile }}
            onClose={() => setDialog(null)}
          />
        )}
        {dialog === "batch" && <BatchDialog notify={notify} onClose={() => setDialog(null)} />}
        {dialog === "imageSize" && (
          <ImageSizeDialog design={activeDesign} onApply={runImageSize} onClose={() => setDialog(null)} />
        )}
        {dialog === "canvasSize" && (
          <CanvasSizeDialog design={activeDesign} onApply={(box, deletePixels) => cropTool.resizeCanvas(box, deletePixels)} onClose={() => setDialog(null)} />
        )}
        {dialog === "gifExport" && <GifExportDialog design={activeDesign} onExport={(settings) => void runGifExport(settings)} onClose={() => setDialog(null)} />}
        {dialog === "guideLayout" && (
          <GuideLayoutDialog
            unit={activeDesign.unit}
            width={activeDesign.width}
            height={activeDesign.height}
            onPreview={setGuidePreview}
            onApply={(layout) => {
              setGuides(applyLayout(designGuides, layout, activeDesign.width, activeDesign.height), "guide-layout");
              if (!ws.guides.showGuides) setGuidePrefs({ showGuides: true });
            }}
            onClose={() => setDialog(null)}
          />
        )}
        {dialog === "guideOptions" && (
          <GuideOptionsDialog
            prefs={ws.guides}
            unit={activeDesign.unit}
            onChange={setGuidePrefs}
            onUnit={(unit) => cmd.setRulerUnit(unit)}
            onClose={() => setDialog(null)}
          />
        )}
        {smart.dialogs}
        {modelsOpen && (
          <ModelManagerDialog
            ai={ai}
            mgr={aiModels}
            prefs={ws.ai}
            onPrefs={setAiPrefs}
            onClose={() => setModelsOpen(false)}
          />
        )}
        {memoryTab && (
          <MemoryDialog
            tab={memoryTab}
            onTab={(tab) => {
              setMemoryTab(tab);
              if (tab === "scratch") scratch.refresh();
            }}
            report={memory.current}
            previous={memory.previous}
            measuring={memory.measuring}
            onRefresh={() => void memory.check()}
            scratch={scratch}
            prefs={ws.scratch}
            onPrefs={(next) => updateWs({ scratch: next })}
            aiOnline={ai.status === "online"}
            tips={memoryTips}
            onAction={(kind) => void runMemoryAction(kind)}
            onClose={() => setMemoryTab(null)}
          />
        )}
        {typeof dialog === "object" && dialog?.kind === "makeSelection" && (
          <MakeSelectionDialog
            hasSelection={sel.hasSelection}
            onApply={(o) => loadPathSelection(dialog.target, o.mode, o.feather, o.antiAlias)}
            onClose={() => setDialog(null)}
          />
        )}
        {typeof dialog === "object" && dialog?.kind === "fillPath" && (
          <FillDialog
            title={tr("app.fillPath3")}
            path
            initial={fillSettings}
            colors={{ foreground: brush.color, background: brush.secondaryColor }}
            patterns={fills.patterns}
            targetLabel={fillTargetLabel("path")}
            maskTarget={!!maskLayer}
            hasSelection={sel.hasSelection}
            canAi={ai.can("remove") || ai.can("inpaint")}
            onDefinePattern={fills.definePattern}
            onDeletePattern={fills.deletePattern}
            onRenamePattern={fills.renamePattern}
            onSaveTiling={fills.savePatternTiling}
            onApply={(o, extras) => void fillPath(dialog.target, o, extras.featherMm, extras.antiAlias)}
            onClose={() => setDialog(null)}
          />
        )}
        {typeof dialog === "object" &&
          dialog?.kind === "imageTrace" &&
          (() => {
            const el = activeDesign.elements.find((e) => e.id === dialog.id);
            if (!el) return null;
            return (
              <ImageTraceDialog
                key={el.id}
                name={el.name}
                source={traceSrc?.id === el.id ? traceSrc.px : undefined}
                onApply={(layers, options) => applyImageTrace(el.id, layers, options)}
                onClose={() => setDialog(null)}
              />
            );
          })()}
        {graphOpen && graphLayer?.type === "smart" && (
          <FilterGraphEditor
            key={graphLayer.id}
            element={graphLayer}
            design={activeDesign}
            number={state.print.startNumber}
            selection={sel.hasSelection ? sel.selection : null}
            hidden={smart.dialogOpen}
            onChange={(patch, key, label) => updateElement(graphLayer.id, () => patch as Partial<LabelElement>, key, label)}
            onEditFilter={(nodeId, settings, input, done) => smart.editNodeFilter(graphLayer.id, nodeId, settings, input, done)}
            onUndo={undo}
            onRedo={redo}
            canUndo={canUndo}
            canRedo={canRedo}
            onClose={() => setDialog(null)}
          />
        )}
        {typeof dialog === "object" && dialog?.kind === "fill" && (
          <FillDialog
            initial={dialog.contents ? { ...fillSettings, contents: dialog.contents } : fillSettings}
            colors={{ foreground: brush.color, background: brush.secondaryColor }}
            patterns={fills.patterns}
            targetLabel={fillTargetLabel("selection")}
            maskTarget={!!maskLayer}
            hasSelection={sel.hasSelection}
            canAi={ai.can("remove") || ai.can("inpaint")}
            onDefinePattern={fills.definePattern}
            onDeletePattern={fills.deletePattern}
            onRenamePattern={fills.renamePattern}
            onSaveTiling={fills.savePatternTiling}
            onOpenLibrary={() => setDialog({ kind: "presets", show: "pattern" })}
            onApply={(o) => void fills.fill(o)}
            onClose={() => setDialog(null)}
          />
        )}
        {dialog === "motionExport" && <MotionExportDialog design={activeDesign} number={state.print.startNumber} onClose={() => setDialog(null)} notify={notify} />}
        {dialog === "patternMaker" && (
          <PatternMakerDialog
            sources={{
              selection: sel.hasSelection,
              // The one selected layer that draws something of its own.
              layer: selectedCount === 1 && selected && !isAdjustmentLayer(selected) ? { id: selected.id, name: selected.name } : null,
            }}
            capture={fills.patternSource}
            count={fills.patterns.length}
            onSave={(name, made, fillNow) => {
              // Saved: closed — or, for Save and Fill, on to Edit ▸ Fill with the new pattern picked. Not saved: left open, the reason shown.
              if (fills.savePattern(name, made)) setDialog(fillNow ? { kind: "fill", contents: "pattern" } : null);
            }}
            onClose={() => setDialog(null)}
          />
        )}
        {typeof dialog === "object" && dialog?.kind === "palette" && (
          <PaletteDialog
            initialTab={dialog.tab}
            initialColor={paletteStart(colorOfLayer(selected), brush.color)}
            sources={{
              selection: sel.hasSelection,
              layer: selectedCount === 1 && selected && !isAdjustmentLayer(selected) ? { id: selected.id, name: selected.name } : null,
            }}
            capture={(from) => fills.patternSource(from).then((s) => s?.img ?? null)}
            collections={library.collections.map((c) => ({ id: c.id, name: c.name, swatches: library.assets.filter((a) => a.collectionId === c.id && a.kind === "swatch").length }))}
            onSave={(into, name, colors) => {
              try {
                const { collection, added, skipped } = addSwatches(into, name, colors);
                notify(
                  "info",
                  [
                    added.length ? tr("app.paletteAdded", { count: added.length, name: collection.name }) : tr("app.paletteNothingNew", { name: collection.name }),
                    added.length && skipped ? tr("app.paletteSkipped", { count: skipped }) : "",
                  ]
                    .filter(Boolean)
                    .join(" ")
                );
                setDialog(null);
                setAssetsFocus((f) => ({ collectionId: collection.id, nonce: (f?.nonce ?? 0) + 1 }));
                revealPanel("assets");
              } catch (error) {
                if (error instanceof LibraryFullError) notify("error", error.message);
                else throw error;
              }
            }}
            onClose={() => setDialog(null)}
          />
        )}
        {dialog === "definePattern" && (
          <DefinePatternDialog
            hasSelection={sel.hasSelection}
            count={fills.patterns.length}
            onDefine={(name) => void fills.definePattern(name)}
            onClose={() => setDialog(null)}
          />
        )}
        {typeof dialog === "object" && dialog?.kind === "strokePath" && (
          <StrokePathDialog onApply={(o) => void strokePath(dialog.target, o)} onClose={() => setDialog(null)} />
        )}
        {dialog === "makeWorkPath" && <MakeWorkPathDialog onApply={makeWorkPath} onClose={() => setDialog(null)} />}
        <ChannelFilters />
        {typeof dialog === "object" && dialog?.kind === "channelName" && (
          <PathNameDialog
            title={dialog.title}
            initial={dialog.initial}
            onApply={(name) => (dialog.rename ? channels.rename(dialog.rename, name) : void channels.saveSelection(name))}
            onClose={() => setDialog(null)}
          />
        )}
        {typeof dialog === "object" && dialog?.kind === "pathName" && (
          <PathNameDialog
            title={dialog.title}
            initial={dialog.initial}
            onApply={(name) => paths.rename(dialog.id, name)}
            onClose={() => setDialog(null)}
          />
        )}
        {typeof dialog === "object" &&
          dialog?.kind === "dieline" &&
          (() => {
            const entry = (activeDesign.paths ?? []).filter(isDieline).find((p) => p.id === dialog.id);
            if (!entry) return null;
            return (
              <DielineDialog
                title={tr("app.dielineOptionsName", { name: entry.name })}
                initial={entry.dieline}
                problems={dielineProblems(activeDesign, entry)}
                onApply={(next) => batch(tr("app.dielineOptions2"), () => updateDesign((d) => setDieline(d, entry.id, next), `dieline:edit:${entry.id}:${Date.now()}`))}
                onRelease={() => releaseDieline(entry.id)}
                onClose={() => setDialog(null)}
              />
            );
          })()}
        {dialog === "describe" && (
          <DescribeDialog onSelect={(prompt) => sel.selectByText(prompt, "new")} onClose={() => setDialog(null)} />
        )}
        {typeof dialog === "object" && dialog?.kind === "modify" && (
          <ModifyDialog kind={dialog.modify} onApply={sel.modify} onClose={() => setDialog(null)} />
        )}
        {typeof dialog === "object" &&
          dialog?.kind === "layerStyle" &&
          (() => {
            const el = activeDesign.elements.find((e) => e.id === dialog.id);
            if (!el) return null;
            return (
              <LayerStyleDialog
                key={el.id}
                layerName={el.name}
                initial={{ opacity: el.opacity ?? 100, layerStyle: el.layerStyle, globalLight: activeDesign.globalLight ?? DEFAULT_GLOBAL_LIGHT }}
                initialPage={dialog.page}
                advanced={!isAdjustmentLayer(el)}
                inGroup={!!el.groupId}
                onPreview={(draft) => setStylePreview(draft ? { id: el.id, draft } : null)}
                onApply={(draft) =>
                  patchElementAndDesign(
                    el.id,
                    { opacity: draft.opacity === 100 ? undefined : draft.opacity, layerStyle: draft.layerStyle },
                    // Left unset while it is the default, so saves stay as they were.
                    {
                      globalLight:
                        draft.globalLight.angle === DEFAULT_GLOBAL_LIGHT.angle && draft.globalLight.altitude === DEFAULT_GLOBAL_LIGHT.altitude
                          ? undefined
                          : draft.globalLight,
                    }
                  )
                }
                onClose={() => setDialog(null)}
              />
            );
          })()}
        {typeof dialog === "object" &&
          dialog?.kind === "expand" &&
          (() => {
            const el = activeDesign.elements.find((e) => e.id === dialog.id);
            if (el?.type !== "image") return null;
            return (
              <ExpandDialog
                name={el.name}
                size={{ width: el.width, height: el.height }}
                onExpand={(by, prompt) => void gen.expand(el, by, prompt)}
                onClose={() => setDialog(null)}
              />
            );
          })()}
      </div>

      {/* ---------- Print output ---------- */}
      <PrintSheet design={activeDesign} print={state.print} runs={activeDesign.artboard ? printRuns : undefined} fontsReady={fontsReady} annotations={printMarks} />
    </TypeStylesContext.Provider>
    </GamutContext.Provider>
  );
}

export default App;
