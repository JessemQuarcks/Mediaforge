import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { arrowsNudge, nudgeFor, nudged } from "../lib/nudge";
import { spaceIsTheHand } from "../lib/spaceHand";
import type { ReactNode } from "react";
import type { DragOutApi } from "../lib/export/dragOut";
import type { ImageCrop, ImageElement, LabelDesign, LabelElement, RasterElement } from "../types";
import Label from "./Label";
import { PX_PER_MM, round } from "../lib/units";
import { isPathText, isPointText, MM_PER_PT } from "../lib/textLayout";
import type { ToolId } from "../lib/tools";
import { lineBox } from "../lib/shapes";
import { ASSET_DRAG_TYPE } from "../lib/assets/model";
import { dragContents, dropVerdict, type DropVerdict } from "../lib/imageDrop";
import type { SelectMode } from "../lib/useDesigns";
import type { Rect } from "../lib/imageEdit";
import { cropFromRect, cropRect, fullFrame, imageContentStyle } from "../lib/imageEdit";
import { setPointerMm } from "../lib/pointerStore";
import { setInfoGesture } from "../lib/info/store";
import {
  intersects,
  MIN_ELEMENT_MM,
  normalizeRect,
  resizeBox,
  resizeCropRect,
} from "../lib/geometry";
import type { LayerState } from "../lib/layers";
import { expandSelection, isEffectivelyVisible, outermostGroupOf } from "../lib/layers";
import { boundsOf } from "../lib/align";
import { isFrame } from "../lib/autoLayout/model";
import type { BrushSettings } from "../lib/brush";
import { BrushStroke } from "../lib/brush";
import { decodeRaster, designResolution, pxPerMm, rasterHit } from "../lib/raster";
import { effectsToCss } from "../lib/effects";
import type { ChannelFilm } from "../lib/channels/channels";
import { filmFilterId } from "../lib/channels/channels";
import ProofOverlay from "./ProofOverlay";
import { CompareBefore, CompareDivider } from "./CompareOverlay";
import MotionPlayback from "./motion/MotionPlayback";
import type { CanvasPlayback } from "./motion/MotionPlayback";
import type { CanvasCompare } from "./CompareOverlay";
import type { CanvasProof } from "./ProofOverlay";
import type { CanvasCrop, CropSnap } from "./CropTool";
import { useCanvasCrop } from "./CropTool";
import SelectionOverlay from "./SelectionOverlay";
import type { SelectionDraft } from "./SelectionOverlay";
import type { Selection, SelectionMode } from "../lib/selection/mask";
import { modeFromModifiers } from "../lib/selection/mask";
import { beginMarqueeDrag, onLabel, READOUT_ROOM, type MarqueeKeys } from "../lib/selection/marqueeKeys";
import MarqueeSize, { type MarqueeReadout } from "./MarqueeSize";
import { ppiOf } from "../lib/info/readouts";
import type { Pt } from "../lib/selection/shapes";
import { marqueeRect } from "../lib/selection/shapes";
import type { Eyedropper, RefineView, SelectionGesture } from "../lib/selection/useSelection";
import { isSelectionTool } from "../lib/tools";
import { track } from "../lib/track";
import type { MoveToolPrefs } from "../lib/workspace";
import type { TransformSession } from "../lib/freeTransform";
import { containsPoint, frameTransformCss, hasDistort, hasWarp, outlineOf } from "../lib/transform";
import { layerHit, layersAt } from "../lib/hitTest";
import TransformOverlay, { ROTATE_CURSOR } from "./TransformOverlay";
import { insideFrame, rotatesOutside, startBodyGesture } from "../lib/transformGestures";
import type { Guide } from "../types";
import type { GuidePrefs } from "../lib/guides";
import { linesOf, SNAP_PX, snapValue } from "../lib/guides";
import type { SmartHints, SnapBox, SnapScene } from "../lib/smartGuides";
import { boundsOfPoints, smartHints, snapMove } from "../lib/smartGuides";
import SmartGuidesOverlay from "./SmartGuidesOverlay";
import DielineOverlay from "./DielineOverlay";
import { dielinesOf } from "../lib/dieline/model";
import RulersAndGuides, { RULER_PX } from "./RulersAndGuides";
import type { CanvasPaths } from "./PathTools";
import { usePathTools } from "./PathTools";
import { ANNOTATION_TOOLS, isPathTool, PATH_TOOLS, TONING_TOOLS } from "../lib/tools";
import type { CanvasRetouch, RetouchBegin } from "./Retouch";
import { useRetouch } from "./Retouch";
import type { CanvasExtensionTool } from "./ExtensionTool";
import { useExtensionTool } from "./ExtensionTool";
import { maskStyle } from "../lib/masks";
import type { CanvasAnnotations } from "./AnnotationTools";
import { useAnnotationTools } from "./AnnotationTools";
import type { CanvasSlices } from "./SliceTool";
import { useSliceTool } from "./SliceTool";
import type { CanvasGradient } from "./GradientTool";
import { useGradientDragTool } from "./GradientTool";
import type { CanvasFreeform } from "./FreeformGradientTool";
import { useFreeformDragTool } from "./FreeformGradientTool";
import type { PointSnap } from "../lib/annotations/model";
import { tr } from "../i18n";

export interface CropSession {
  id: string;
  /** The draft crop, relative to the image's full frame. */
  crop: ImageCrop;
  /** Locked width:height, or null for a free crop. */
  ratio: number | null;
}

export type CreatableType = "text" | "number" | "shape" | "barcode";

/** What a brush stroke paints on: a pixel layer, or a layer's mask. */
export type PaintTarget =
  | { kind: "layer"; element: RasterElement }
  | {
      kind: "mask";
      element: LabelElement;
      /** The mask frame, label mm. */
      frame: Rect;
      pxWidth: number;
      pxHeight: number;
      src: string;
      /** Brush settings with the colour already turned to a grey. */
      settings: BrushSettings;
      /**
       * Set when this is an alpha channel (Channels panel), not a layer's
       * mask: the channel's id. `element` is then a stand-in the size of the
       * label, so everything that paints on masks paints on channels too.
       */
      channel?: string;
    };

/** What a commit hands back: nothing, or — when the pixels are still being worked out — the PNG finally written. */
export type PaintCommit = void | Promise<string>;

/** An alpha channel shown over the label: as a grey picture, or as a red film over what it leaves unselected — or, for a Quick Mask set that way, over what it selects. */
export interface ChannelOverlay {
  id: string;
  src: string;
  mode: ChannelFilm;
}

export interface CanvasSelection {
  outline: string;
  grid: { width: number; height: number };
  busy: boolean;
  refine: { selection: Selection; view: RefineView; opacity: number } | null;
}

/** Rulers and guides: how they show, and what moving them does. */
export interface CanvasGuides {
  prefs: GuidePrefs;
  /** Guides an open dialog is previewing. */
  preview: Guide[] | null;
  /** Replace the design's guides; calls sharing `key` form one undo step. */
  onChange: (guides: Guide[], key: string) => void;
  onShow: () => void;
  onEdit: (id: string) => void;
  onGuideMenu: (event: React.MouseEvent, id: string) => void;
  onRulerMenu: (event: React.MouseEvent) => void;
}

interface CanvasProps {
  design: LabelDesign;
  previewNumber: number;
  selectedIds: string[];
  scale: number;
  showGrid: boolean;
  snap: boolean;
  /** False while uploaded fonts are still decoding. */
  fontsReady: boolean;
  /** The tool in use. (Holding Space doesn't change it: see `handHeld`.) */
  tool: ToolId;
  /**
   * Space is held: the Hand for now. A press anywhere on the canvas pans,
   * whatever is under it, and the tool's own work — a path half drawn, a
   * polygon lasso, a crop, a transform — waits, untouched, for Space to be
   * let go.
   */
  handHeld?: boolean;
  viewportRef: React.RefObject<HTMLDivElement>;
  crop: CropSession | null;
  onCropChange: (crop: ImageCrop) => void;
  onSelect: (id: string, mode: SelectMode) => void;
  onSetSelection: (ids: string[]) => void;
  /** Patch layers; calls sharing `key` within a gesture form one undo step. */
  onPatch: (patches: Record<string, Partial<LabelElement>>, key: string) => void;
  /** Whether a Type tool click at this point (label mm) would set type along the path on show. */
  typePathHit?: (at: { x: number; y: number }) => boolean;
  /** Resize an auto layout frame from its selection box: the box, and which of its sides were dragged. */
  onFrameResize?: (id: string, box: { x: number; y: number; width: number; height: number }, axes: { width: boolean; height: boolean }, key: string) => void;
  /** A draw tool finished: `rect` is the drawn box, or null for a plain click. */
  onCreate: (type: CreatableType, rect: Rect | null, at: { x: number; y: number }) => void;
  /** The layer a draw tool would make in `rect`, shown live while it is dragged out. */
  makeDraft?: (type: CreatableType, rect: Rect) => LabelElement | null;
  /** The Shape tool is drawing a line: the drag is the line itself, end to end, not a box around it. */
  drawLine?: boolean;
  /** Double-click, or a text-tool click on existing text. */
  onEditElement: (id: string) => void;
  onStartCrop: (id: string) => void;
  onZoomStep: (direction: 1 | -1, clientX: number, clientY: number) => void;
  onZoomBy: (factor: number, clientX: number, clientY: number) => void;
  /**
   * Right-click. `id` is the layer whose actions to offer (null for the
   * canvas menu); with the Move tool, `hits` lists every layer under the
   * pointer, topmost first, so one can be picked.
   */
  onContextMenu: (event: React.MouseEvent, id: string | null, hits?: string[]) => void;
  onDropFiles: (files: File[], at: { x: number; y: number }, targetId: string | null) => void;
  /** An asset dragged out of the Assets panel was dropped: where (mm), and on which layer if any. */
  onDropAsset?: (assetId: string, at: { x: number; y: number }, targetId: string | null) => void;
  /** Move tool, Alt held: a layer drags out of the window as a file (see lib/export/dragOut). */
  dragOut?: DragOutApi;
  /** Move tool options: auto-select (and of what), and whether to show transform controls. */
  moveOptions: MoveToolPrefs;
  /** The Free Transform session, if one is running. `design` is already its preview. */
  transform: TransformSession | null;
  onTransformChange: (session: TransformSession) => void;
  /** Right-click during Free Transform: the transform menu. */
  onTransformMenu: (event: React.MouseEvent) => void;
  brush: BrushSettings;
  /** Find (or create) what a stroke paints on; null cancels. `retouch` says which retouching tool is asking. */
  onBeginPaint: (erase: boolean, retouch?: RetouchBegin) => PaintTarget | null;
  /** Write a finished stroke (the new PNG for the layer or mask), as one undo step called `label`. */
  onCommitPaint: (target: PaintTarget, src: string, label?: string) => PaintCommit;
  /** Channels panel: a CSS filter that shows only some colour channels. Unset: full colour. */
  viewFilter?: string;
  /** Channels panel: the alpha channels shown over the label. */
  channelOverlays?: ChannelOverlay[];
  /** View ▸ Proof Colors / Gamut Warning / Color Vision: the label shown as it prints, or as a viewer sees it. Unset: working colours. */
  proof?: CanvasProof | null;
  /** View ▸ Compare: the label as it was, over (part of) the label as it is. */
  compare?: CanvasCompare | null;
  /** Motion mode, while it plays or the playhead is dragged: the motion is shown over the label, and the label's handles wait. */
  playback?: CanvasPlayback | null;
  /** The Crop tool cropping the canvas (not an image layer). Unset: it isn't. */
  canvasCrop?: CanvasCrop | null;
  selection: CanvasSelection;
  selectOptions: { mode: SelectionMode; size: number; removeSize: number };
  onSelectionGesture: (gesture: SelectionGesture) => void;
  /** A Remove-tool stroke, label mm, with the brush diameter in mm. */
  onRemoveStroke: (points: Pt[], diameterMm: number) => void;
  /** A Paint Bucket click, label mm. Optional: without it the bucket does nothing. */
  onBucket?: (at: Pt) => void;
  /** The Gradient tool. Optional: without it the tool does nothing. */
  gradient?: CanvasGradient;
  /** Rulers and guides. Optional: without it there are neither. */
  guides?: CanvasGuides;
  /** The Freeform Gradient tool. Optional: without it the tool does nothing. */
  freeform?: CanvasFreeform;
  /** View ▸ Dielines: show where the label is cut, over the artwork. Optional: unset hides them. */
  showDielines?: boolean;
  /** The Pen tools and path selection tools. Optional: without it they do nothing. */
  paths?: CanvasPaths;
  /** The Clone Stamp and Spot Healing Brush. Optional: without it they do nothing. */
  retouch?: CanvasRetouch;
  /** The extension tool that is picked (see lib/extensions). Optional: without it the Extension tool does nothing. */
  extensionTool?: CanvasExtensionTool | null;
  /**
   * A shared project's layers over the label: other people's pointers and
   * selections, and comment pins. Given the mm → screen px conversion.
   * Optional: none outside a shared project.
   */
  collabLayer?: (px: (mm: number) => number) => ReactNode;
  /** The Comment tool was clicked at `point` (mm), over the layer `elementId` (the topmost there), if any. */
  onComment?: (point: { x: number; y: number }, elementId: string | null) => void;
  /** A layer to mark out — Find and Replace's current match, a linked layer just jumped to. Optional. */
  highlightId?: string | null;
  /** Measurements, count markers and notes, and their tools. Optional: without it there are none. */
  annotations?: CanvasAnnotations;
  /** The Slice tool's slices. Optional: without it the tool does nothing. */
  slices?: CanvasSlices;
  /**
   * Select ▸ Color Range is open: a press samples the colour under it (a
   * drag keeps sampling) instead of doing what the tool does. Optional.
   */
  colorRange?: {
    eyedropper: Eyedropper;
    onSample: (point: Pt, mods: { shiftKey: boolean; altKey: boolean }, phase: "start" | "move") => void;
  } | null;
}

export interface PaintSession {
  id: string;
  rect: Rect;
  pxWidth: number;
  pxHeight: number;
  mask: boolean;
  /** Painting on an alpha channel that shows as a grey picture: the stroke shows as it is. */
  plain?: boolean;
  /**
   * Painting on an alpha channel that shows as a red film (a Quick Mask):
   * the channel's id and its film. The live canvas is drawn as that film,
   * in place of the channel's own picture, so the film follows the brush.
   */
  film?: { channel: string; mode: ChannelFilm };
  /** The live canvas has its first picture: until then the committed one stays up. */
  drawn?: boolean;
}

/** hx/hy: which edges a handle moves. -1 = left/top, 1 = right/bottom, 0 = neither. */
type Handle = { key: string; hx: -1 | 0 | 1; hy: -1 | 0 | 1; cursor: string };

/** Four corners plus four edge midpoints, so a box can stretch along either axis. */
const HANDLES: Handle[] = [
  { key: "nw", hx: -1, hy: -1, cursor: "nwse-resize" },
  { key: "n", hx: 0, hy: -1, cursor: "ns-resize" },
  { key: "ne", hx: 1, hy: -1, cursor: "nesw-resize" },
  { key: "e", hx: 1, hy: 0, cursor: "ew-resize" },
  { key: "se", hx: 1, hy: 1, cursor: "nwse-resize" },
  { key: "s", hx: 0, hy: 1, cursor: "ns-resize" },
  { key: "sw", hx: -1, hy: 1, cursor: "nesw-resize" },
  { key: "w", hx: -1, hy: 0, cursor: "ew-resize" },
];

const handlePosition = (h: Handle): React.CSSProperties => ({
  left: h.hx === -1 ? 0 : h.hx === 1 ? "100%" : "50%",
  top: h.hy === -1 ? 0 : h.hy === 1 ? "100%" : "50%",
});

/** Pointer travel, in screen px, before a press becomes a drag. */
const DRAG_THRESHOLD_PX = 3;

const SNAP_MM = 1;
const snapTo = (value: number, on: boolean) =>
  on ? Math.round(value / SNAP_MM) * SNAP_MM : round(value, 2);

const PAINT_TOOLS: ToolId[] = ["brush", "eraser"];
/** Tools that work anywhere on the label, never on a layer's box (pixels, and the path tools). */
const PIXEL_TOOLS: ToolId[] = ["brush", "eraser", "clone-stamp", "spot-heal", ...TONING_TOOLS, "gradient", "freeform-gradient", "paint-bucket", "remove", "marquee-rect", "marquee-ellipse", "lasso", "lasso-poly", "object-select", "quick-select", "magic-wand", "slice", "extension", "comment", ...PATH_TOOLS, ...ANNOTATION_TOOLS];
/** Tools with a round brush cursor. */
const ROUND_CURSOR: ToolId[] = ["brush", "eraser", "clone-stamp", "spot-heal", ...TONING_TOOLS, "remove", "quick-select"];

/** Screen px within which a polygonal lasso click closes on its start. */
const CLOSE_PX = 8;
const DOUBLE_CLICK_MS = 350;

/** The Type tool's pointer over a path: an I-beam standing on a curve. */
const TYPE_ON_PATH_CURSOR = `url("data:image/svg+xml,${encodeURIComponent(
  '<svg xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24" fill="none" stroke-linecap="round">' +
    '<path d="M9 3h6M12 3v13M9 16h6M3 21c4-5 14-5 18 0" stroke="#fff" stroke-width="3.2"/>' +
    '<path d="M9 3h6M12 3v13M9 16h6M3 21c4-5 14-5 18 0" stroke="#111" stroke-width="1.4"/></svg>'
)}") 12 16, text`;

const TOOL_CURSOR: Partial<Record<ToolId, string>> = {
  comment: "crosshair",
  brush: "none",
  eraser: "none",
  "clone-stamp": "none",
  "spot-heal": "none",
  dodge: "none",
  burn: "none",
  sponge: "none",
  remove: "none",
  "quick-select": "none",
  "marquee-rect": "crosshair",
  slice: "crosshair",
  "marquee-ellipse": "crosshair",
  lasso: "crosshair",
  "lasso-poly": "crosshair",
  "object-select": "crosshair",
  "magic-wand": "crosshair",
  gradient: "crosshair",
  "freeform-gradient": "crosshair",
  // A bucket whose drip marks the hot spot, as in Photoshop.
  "paint-bucket": `url("data:image/svg+xml,${encodeURIComponent(
    '<svg xmlns="http://www.w3.org/2000/svg" width="22" height="22" viewBox="0 0 16 16" fill="none" stroke-linecap="round" stroke-linejoin="round"><g stroke="#fff" stroke-width="2.6"><path d="M6.8 2.2l5.6 5.6-4.9 4.9a1.4 1.4 0 01-2 0L2.3 9.5a1.4 1.4 0 010-2z"/><path d="M13.6 10.2c.7 1 1 1.7 1 2.2a1 1 0 01-2 0c0-.5.3-1.2 1-2.2z"/></g><g stroke="#111" stroke-width="1.2"><path d="M6.8 2.2l5.6 5.6-4.9 4.9a1.4 1.4 0 01-2 0L2.3 9.5a1.4 1.4 0 010-2z M3 8.2h8.6"/><path d="M13.6 10.2c.7 1 1 1.7 1 2.2a1 1 0 01-2 0c0-.5.3-1.2 1-2.2z"/></g></svg>'
  )}") 18 19, crosshair`,
  hand: "grab",
  zoom: "zoom-in",
  text: "text",
  number: "crosshair",
  barcode: "crosshair",
  shape: "crosshair",
  measure: "crosshair",
  count: "crosshair",
  note: "crosshair",
};

/** An eyedropper whose tip is the hot spot, with + (add) or − (subtract) beside it. */
const eyedropperCursor = (sign: "" | "+" | "-") =>
  `url("data:image/svg+xml,${encodeURIComponent(
    '<svg xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24" fill="none" stroke-linecap="round" stroke-linejoin="round">' +
      '<g stroke="#fff" stroke-width="3"><path d="M2 22l1.5-4.5 9-9 3 3-9 9z"/><path d="M11 7l2-2 6 6-2 2z M15 5l2-2a2 2 0 013 3l-2 2"/></g>' +
      '<g stroke="#111" stroke-width="1.3"><path d="M2 22l1.5-4.5 9-9 3 3-9 9z"/><path d="M11 7l2-2 6 6-2 2z M15 5l2-2a2 2 0 013 3l-2 2"/></g>' +
      (sign ? `<g stroke="#fff" stroke-width="3.2"><path d="M15 19h7${sign === "+" ? "M18.5 15.5v7" : ""}"/></g><g stroke="#111" stroke-width="1.5"><path d="M15 19h7${sign === "+" ? "M18.5 15.5v7" : ""}"/></g>` : "") +
      "</svg>"
  )}") 2 22, crosshair`;

const EYEDROPPER_CURSORS: Record<Eyedropper, string> = {
  sample: eyedropperCursor(""),
  add: eyedropperCursor("+"),
  subtract: eyedropperCursor("-"),
};

const CREATE_TOOLS: Partial<Record<ToolId, CreatableType>> = {
  text: "text",
  number: "number",
  barcode: "barcode",
  shape: "shape",
};

/**
 * The design surface: the real label render plus a layer of hit-boxes, one
 * per element, and whatever the active tool draws on top.
 */
const Canvas = ({
  design,
  previewNumber,
  selectedIds,
  scale,
  showGrid,
  snap,
  fontsReady,
  tool,
  handHeld = false,
  viewportRef,
  crop,
  onCropChange,
  onSelect,
  onSetSelection,
  onPatch,
  onFrameResize,
  typePathHit,
  onCreate,
  makeDraft,
  drawLine = false,
  onEditElement,
  onStartCrop,
  onZoomStep,
  onZoomBy,
  onContextMenu,
  onDropFiles,
  onDropAsset,
  dragOut,
  moveOptions,
  transform,
  onTransformChange,
  onTransformMenu,
  brush,
  onBeginPaint,
  onCommitPaint,
  viewFilter,
  channelOverlays,
  proof,
  compare,
  playback,
  canvasCrop,
  selection,
  selectOptions,
  onSelectionGesture,
  onRemoveStroke,
  onBucket,
  gradient,
  guides,
  freeform,
  showDielines,
  paths,
  retouch,
  extensionTool,
  collabLayer,
  onComment,
  highlightId,
  annotations,
  slices,
  colorRange,
}: CanvasProps) => {
  // The marked layer is drawn even when it is hidden, so a match on a switched-off layer can still be found.
  const highlighted = highlightId ? design.elements.find((e) => e.id === highlightId) ?? null : null;
  const highlightRef = useRef<SVGPolygonElement>(null);
  useEffect(() => {
    const node = highlightRef.current;
    const viewport = viewportRef.current;
    if (!node || !viewport) return;
    // Bring the marked layer into view when it is scrolled out of it.
    const r = node.getBoundingClientRect();
    const v = viewport.getBoundingClientRect();
    if (r.width === 0 && r.height === 0) return;
    const margin = 24;
    if (r.left < v.left + margin) viewport.scrollLeft -= v.left + margin - r.left;
    else if (r.right > v.right - margin) viewport.scrollLeft += r.right - (v.right - margin);
    if (r.top < v.top + margin) viewport.scrollTop -= v.top + margin - r.top;
    else if (r.bottom > v.bottom - margin) viewport.scrollTop += r.bottom - (v.bottom - margin);
  }, [highlightId, design.id, viewportRef]);
  const surfaceRef = useRef<HTMLDivElement>(null);
  const wrapperRef = useRef<HTMLDivElement>(null);
  const [marquee, setMarquee] = useState<Rect | null>(null);
  const [drawing, setDrawing] = useState<{ type: CreatableType; rect: Rect } | null>(null);
  const [panning, setPanning] = useState(false);
  /** Presses pan: the Hand tool, or Space held for it. */
  const hand = tool === "hand" || handHeld;
  /** A pan by the held hand just ended: the click its release makes is not the tool's. */
  const swallowClick = useRef(false);
  /** What is being dragged over the canvas from outside, as far as can be told before the drop (lib/imageDrop.ts); null with no drag. */
  const [dropZone, setDropZone] = useState<DropVerdict | { kind: "asset" } | null>(null);
  const [paint, setPaint] = useState<PaintSession | null>(null);
  const paintCanvasRef = useRef<HTMLCanvasElement>(null);
  const plainChannelRef = useRef<string | null>(null);
  const channelOverlaysRef = useRef(channelOverlays);
  channelOverlaysRef.current = channelOverlays;
  // The proof on show is of the design as it stands: the live label under it is hidden.
  const [proofCurrent, setProofCurrent] = useState(false);
  const brushCursorRef = useRef<HTMLDivElement>(null);
  /** Where the last stroke ended, per layer, for Shift-click straight lines. */
  const lastPaintPoint = useRef<{ id: string; x: number; y: number } | null>(null);
  const [selDraft, setSelDraft] = useState<SelectionDraft | null>(null);
  /** The size shown beside the pointer while a marquee selection is dragged out. */
  const [marqueeReadout, setMarqueeReadout] = useState<MarqueeReadout | null>(null);

  // The Info panel follows a box as it is dragged out: a new layer, a marquee, a selection.
  // (A marquee selection ends at the label's edge: its size is of the part on the label, as beside the pointer.)
  const selBox = useMemo(
    () => (selDraft && "rect" in selDraft ? (selDraft.kind === "box" ? selDraft.rect : onLabel(selDraft.rect, { width: design.width, height: design.height })) : null),
    [selDraft, design.width, design.height]
  );
  const draggedBox = drawing?.rect ?? selBox ?? marquee;
  useEffect(() => {
    setInfoGesture("canvas-box", draggedBox ? { kind: "box", x: draggedBox.x, y: draggedBox.y, width: draggedBox.width, height: draggedBox.height } : null);
  }, [draggedBox]);
  useEffect(() => () => {
    setInfoGesture("canvas-box", null);
    setInfoGesture("canvas-move", null);
  }, []);

  /** Smart guides showing while layers are dragged. */
  const [smartGuides, setSmartGuides] = useState<SmartHints | null>(null);
  /** Whether the pointer is over the Free Transform frame (for the cursor). */
  const [frameHover, setFrameHover] = useState<"inside" | "outside" | null>(null);
  /**
   * Alt held with the Move tool: layers can be dragged out of the window, to
   * be exported where they are dropped. The selected layers' file is started
   * as Alt goes down, so it is ready by the time the drag begins.
   */
  const [altHeld, setAltHeld] = useState(false);
  const canDragOut = !!dragOut && tool === "move" && !transform && !colorRange;
  const dragOutLive = useRef({ dragOut, selectedIds });
  dragOutLive.current = { dragOut, selectedIds };
  useEffect(() => {
    if (!canDragOut) return;
    const onKey = (e: KeyboardEvent) => {
      setAltHeld(e.altKey);
      const { dragOut: api, selectedIds: ids } = dragOutLive.current;
      if (e.type === "keydown" && e.key === "Alt" && !e.repeat && ids.length) api?.prepare(ids);
    };
    const off = () => setAltHeld(false);
    window.addEventListener("keydown", onKey);
    window.addEventListener("keyup", onKey);
    window.addEventListener("blur", off);
    return () => {
      window.removeEventListener("keydown", onKey);
      window.removeEventListener("keyup", onKey);
      window.removeEventListener("blur", off);
      setAltHeld(false);
    };
  }, [canDragOut]);
  /** The layers an Alt-drag begun on `element` carries: the selection when it covers it, otherwise the layer (or its group). */
  const dragOutIds = (element: LabelElement) => (expandedIds.includes(element.id) ? selectedIds : [pickTarget(element.id)]);

  /** Shift (add) or Alt (subtract) held while Color Range is open: the eyedropper cursor shows it. */
  const [rangeKey, setRangeKey] = useState<Eyedropper | null>(null);
  const rangeOpen = !!colorRange;
  useEffect(() => {
    if (!rangeOpen) return;
    const onKey = (e: KeyboardEvent) => setRangeKey(e.altKey ? "subtract" : e.shiftKey ? "add" : null);
    window.addEventListener("keydown", onKey);
    window.addEventListener("keyup", onKey);
    return () => {
      window.removeEventListener("keydown", onKey);
      window.removeEventListener("keyup", onKey);
      setRangeKey(null);
    };
  }, [rangeOpen]);
  /** Polygonal lasso corners placed so far, and how it will combine. */
  const poly = useRef<{ points: Pt[]; mode: SelectionMode; lastClick: number } | null>(null);

  const layerState: LayerState = useMemo(
    () => ({ elements: design.elements, groups: design.groups ?? [] }),
    [design.elements, design.groups]
  );
  /** Every element the selection covers; a selected group means its members. */
  const expandedIds = useMemo(() => expandSelection(selectedIds, layerState), [selectedIds, layerState]);
  /** The Type tool is over the path on show (see `typePathHit`). */
  const [typePathHover, setTypePathHover] = useState(false);
  /** The auto layout frame that is the whole selection, if it is one. */
  const selectedFrame = useMemo(() => {
    const g = selectedIds.length === 1 ? (design.groups ?? []).find((c) => c.id === selectedIds[0]) : undefined;
    return isFrame(g) ? g : null;
  }, [selectedIds, design.groups]);

  // Latest props for window-level handlers that outlive a render.
  const latest = useRef({ design, selectedIds, snap, crop, expandedIds, transform, onTransformChange, guides, scale, canvasCrop, drawLine });
  latest.current = { design, selectedIds, snap, crop, expandedIds, transform, onTransformChange, guides, scale, canvasCrop, drawLine };

  /** The guides layers snap to right now (visible, with Snap to Guides on), and how close counts. */
  const guideSnap = () => {
    const { guides: g, design: d, scale: z } = latest.current;
    const list = d.guides ?? [];
    if (!g || !g.prefs.snap || !g.prefs.showGuides || list.length === 0) return null;
    return { xs: linesOf(list, "vertical"), ys: linesOf(list, "horizontal"), tol: SNAP_PX / (PX_PER_MM * z) };
  };

  /** Layers' bounds as they appear, rotation and distortion included. */
  const visibleBounds = (elements: LabelElement[]) => boundsOfPoints(elements.flatMap((e) => outlineOf(e)));

  /** What a drag of the layers in `ids` can line up with: the other visible layers, the label and the guides. */
  const snapScene = (ids: string[]): SnapScene => {
    const { design: d, guides: g } = latest.current;
    const smart = !!g?.prefs.smart;
    const boxes: SnapBox[] = [];
    if (smart) {
      for (const el of d.elements) {
        // Fill and adjustment layers cover the whole label: nothing to line up with.
        if (ids.includes(el.id) || el.type === "adjustment" || !isEffectivelyVisible(el, d.groups)) continue;
        const b = visibleBounds([el]);
        if (b) boxes.push(b);
      }
    }
    const lines = guideSnap();
    return {
      canvas: { width: d.width, height: d.height },
      boxes,
      guides: lines ? { xs: lines.xs, ys: lines.ys } : null,
      smart,
    };
  };

  const pointToMm = useCallback(
    (clientX: number, clientY: number) => {
      const rect = surfaceRef.current?.getBoundingClientRect();
      // A coordinate-less event must never write NaN into a design.
      if (!rect || !Number.isFinite(clientX) || !Number.isFinite(clientY)) return { x: 0, y: 0 };
      return {
        x: (clientX - rect.left) / (PX_PER_MM * scale),
        y: (clientY - rect.top) / (PX_PER_MM * scale),
      };
    },
    [scale]
  );

  const pathTools = usePathTools({ tool, paths, scale, pointToMm });
  const gradientTool = useGradientDragTool({ tool, gradient, hidden: !!canvasCrop, scale, pointToMm });
  const freeformTool = useFreeformDragTool({ tool, freeform, hidden: !!canvasCrop, scale, pointToMm });

  /** What the canvas crop's edges snap to: the grid, visible guides, and the edges of the label and of what hangs over it. */
  const cropSnapLines = (): CropSnap => {
    const { design: d, scale: z, snap: grid, canvasCrop: c } = latest.current;
    const lines = guideSnap();
    // A straightened picture's own edges are no longer level: only guides are.
    const level = !c || Math.abs(c.draft.angle) < 1e-4;
    const st = c?.stage;
    return {
      xs: [...(level ? [0, d.width, ...(st ? [st.x, st.x + st.width] : [])] : []), ...(lines?.xs ?? [])],
      ys: [...(level ? [0, d.height, ...(st ? [st.y, st.y + st.height] : [])] : []), ...(lines?.ys ?? [])],
      tol: SNAP_PX / (PX_PER_MM * z),
      grid: (v) => (grid ? Math.round(v / SNAP_MM) * SNAP_MM : v),
    };
  };
  const cropTool = useCanvasCrop({ crop: canvasCrop, unit: design.unit, pointToMm, snapLines: cropSnapLines });

  /** What a measurement's points snap to: guides and the label's edges and centre (Snap to guides), then the grid. */
  const annotationSnap = (): PointSnap => {
    const { design: d, scale: z, snap: grid, guides: g } = latest.current;
    const lines = guideSnap();
    const edges = !g || g.prefs.snap;
    return {
      xs: [...(edges ? [0, d.width / 2, d.width] : []), ...(lines?.xs ?? [])],
      ys: [...(edges ? [0, d.height / 2, d.height] : []), ...(lines?.ys ?? [])],
      tol: SNAP_PX / (PX_PER_MM * z),
      grid: grid ? SNAP_MM : 0,
    };
  };
  const annotationTools = useAnnotationTools({
    tool,
    annotations,
    unit: design.unit,
    hidden: !!canvasCrop,
    pointToMm,
    snap: annotationSnap,
  });

  const sliceTool = useSliceTool({
    tool,
    slices,
    label: { width: design.width, height: design.height },
    unit: design.unit,
    hidden: !!canvasCrop,
    pointToMm,
    // The same lines a measurement snaps to: guides, the label's edges and centre, the grid.
    snap: annotationSnap,
  });

  const selectedRaster =
    expandedIds.length === 1
      ? (design.elements.find((e): e is RasterElement => e.type === "raster" && e.id === expandedIds[0]) ?? null)
      : null;
  const retouchTools = useRetouch({
    tool,
    design,
    previewNumber,
    scale,
    brush,
    retouch,
    selectedRaster,
    pointToMm,
    paintCanvasRef,
    lastPaintPoint,
    onBeginPaint,
    onCommitPaint,
    setPaint,
  });

  const extensionTools = useExtensionTool({ tool, active: extensionTool, pointToMm, paintCanvasRef, onBeginPaint, onCommitPaint, setPaint });

  /* ---------- wheel: Alt (or Ctrl / pinch) zooms about the cursor ---------- */
  useEffect(() => {
    const node = viewportRef.current;
    if (!node) return;
    const onWheel = (event: WheelEvent) => {
      if (!(event.altKey || event.ctrlKey || event.metaKey)) return;
      event.preventDefault();
      const lines = event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? 400 : 1;
      const delta = event.deltaY * lines;
      // Pinch gestures arrive as ctrl+wheel with small deltas; mouse wheels
      // send ~100 per notch. Scale so both feel natural.
      const sensitivity = event.ctrlKey && Math.abs(delta) < 50 ? 0.01 : 0.0018;
      onZoomBy(Math.exp(-delta * sensitivity), event.clientX, event.clientY);
    };
    node.addEventListener("wheel", onWheel, { passive: false });
    return () => node.removeEventListener("wheel", onWheel);
  }, [viewportRef, onZoomBy]);

  /* ---------- arrow keys nudge the selection ---------- */
  // One document pixel a press, ten with Shift, the same at any zoom (see lib/nudge.ts).
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      const { expandedIds: ids, design: d } = latest.current;
      if (ids.length === 0 || latest.current.crop) return;
      const by = nudgeFor(event, d);
      // Not an arrow — or one that is someone else's: typing, a slider or list with focus, a dialog or menu open.
      if (!by || !arrowsNudge(event)) return;
      event.preventDefault();
      // During Free Transform the arrows nudge the frame instead.
      const session = latest.current.transform;
      if (session) {
        latest.current.onTransformChange({
          ...session,
          frame: session.frame.map((p) => ({ x: nudged(p.x, by.dx), y: nudged(p.y, by.dy) })) as typeof session.frame,
        });
        return;
      }
      const patches: Record<string, Partial<LabelElement>> = {};
      for (const el of d.elements) {
        if (!ids.includes(el.id)) continue;
        patches[el.id] = { x: nudged(el.x, by.dx), y: nudged(el.y, by.dy) };
      }
      onPatch(patches, "nudge");
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [onPatch]);

  /* ---------- gestures ---------- */

  /** What a click on a layer picks: the layer, or (auto-select Group) its outermost group. */
  const pickTarget = (id: string) =>
    moveOptions.autoSelectTarget === "group" ? outermostGroupOf(id, layerState) ?? id : id;

  /**
   * Drag the layers in `ids` together. `primary` is the one that snaps; the
   * rest keep their offsets. `onEnd` hears whether the press became a drag.
   */
  const dragLayers = (
    event: React.PointerEvent,
    ids: string[],
    primaryId: string,
    onEnd?: (moved: boolean) => void
  ) => {
    const origins = new Map(
      design.elements.filter((e) => ids.includes(e.id)).map((e) => [e.id, { x: e.x, y: e.y }])
    );
    const primary = origins.get(primaryId);
    if (!primary) return;
    // The moved layers' box as seen (rotation included), for lining its edges and centre up.
    const moving = visibleBounds(design.elements.filter((e) => ids.includes(e.id)));
    const scene = snapScene(ids);
    const start = pointToMm(event.clientX, event.clientY);
    const startClient = { x: event.clientX, y: event.clientY };
    const key = `drag:${Date.now()}`;
    let moved = false;
    /** The last pointer position, so pressing or letting go of a modifier can re-place the layers at once. */
    let last: { clientX: number; clientY: number; shiftKey: boolean } | null = null;

    const place = (e: { clientX: number; clientY: number; shiftKey: boolean; ctrlKey: boolean; metaKey: boolean }) => {
      last = { clientX: e.clientX, clientY: e.clientY, shiftKey: e.shiftKey };
      const point = pointToMm(e.clientX, e.clientY);
      let dx = point.x - start.x;
      let dy = point.y - start.y;
      // Shift mid-drag constrains to the dominant axis.
      if (e.shiftKey) {
        if (Math.abs(dx) > Math.abs(dy)) dy = 0;
        else dx = 0;
      }
      // Ctrl / Cmd held: no snapping of any kind, for when it gets in the way.
      const snapping = !(e.ctrlKey || e.metaKey);
      // Snap the grabbed layer to the grid and carry the rest with it unchanged.
      let sdx = snapTo(primary.x + dx, snapping && latest.current.snap) - primary.x;
      let sdy = snapTo(primary.y + dy, snapping && latest.current.snap) - primary.y;
      let hints: SmartHints | null = null;
      if (snapping && moving) {
        // A nearby guide, layer, label edge or equal gap wins over the grid, on each axis free to move.
        const tol = SNAP_PX / (PX_PER_MM * latest.current.scale);
        const { dx: gx, dy: gy } = snapMove({ ...moving, x: moving.x + dx, y: moving.y + dy }, scene, tol, {
          x: !(dx === 0 && e.shiftKey),
          y: !(dy === 0 && e.shiftKey),
        });
        if (gx !== null) sdx = dx + gx;
        if (gy !== null) sdy = dy + gy;
        // What lines up where the layers land (after rounding), within half a screen pixel.
        const eps = Math.max(0.02, 0.5 / (PX_PER_MM * latest.current.scale));
        hints = smartHints({ ...moving, x: moving.x + round(sdx, 2), y: moving.y + round(sdy, 2) }, scene, eps);
      }
      setSmartGuides(hints && (hints.lines.length || hints.gaps.length) ? hints : null);
      const patches: Record<string, Partial<LabelElement>> = {};
      origins.forEach((o, id) => {
        patches[id] = { x: round(o.x + sdx, 2), y: round(o.y + sdy, 2) };
      });
      setInfoGesture("canvas-move", { kind: "move", dx: round(sdx, 2), dy: round(sdy, 2) });
      onPatch(patches, key);
    };
    const onKey = (k: KeyboardEvent) => {
      if (!moved || !last || !["Control", "Meta", "Shift"].includes(k.key)) return;
      place({ ...last, shiftKey: k.shiftKey, ctrlKey: k.ctrlKey, metaKey: k.metaKey });
    };
    window.addEventListener("keydown", onKey);
    window.addEventListener("keyup", onKey);

    track(
      (e) => {
        if (
          !moved &&
          Math.hypot(e.clientX - startClient.x, e.clientY - startClient.y) < DRAG_THRESHOLD_PX
        ) {
          return;
        }
        moved = true;
        place(e);
      },
      () => {
        window.removeEventListener("keydown", onKey);
        window.removeEventListener("keyup", onKey);
        setSmartGuides(null);
        setInfoGesture("canvas-move", null);
        onEnd?.(moved);
      }
    );
  };

  /** Select `element` from a click (auto-select), then drag the selection. */
  const startMove = (event: React.PointerEvent, element: LabelElement, forceMode?: SelectMode) => {
    const mode: SelectMode =
      forceMode ?? (event.shiftKey ? "add" : event.ctrlKey || event.metaKey ? "toggle" : "replace");
    const target = pickTarget(element.id);
    const covered = expandedIds.includes(element.id);
    const already = selectedIds.includes(target);
    let selection: string[];
    if (mode === "replace") {
      // Clicking anything already covered (say, a member of a selected group)
      // drags the whole selection.
      selection = covered ? selectedIds : [target];
      if (!covered) onSelect(target, "replace");
    } else {
      onSelect(target, mode);
      selection =
        mode === "toggle" && already
          ? selectedIds.filter((id) => id !== target)
          : [...selectedIds.filter((id) => id !== target), target];
    }
    const ids = expandSelection(selection, layerState);
    if (!ids.includes(element.id)) return;
    dragLayers(event, ids, element.id, (moved) => {
      // A plain click on one layer of a multi-selection narrows to it.
      if (!moved && mode === "replace" && already && selectedIds.length > 1) {
        onSelect(target, "replace");
      }
    });
  };

  /**
   * A Move-tool press on `element` (the layer under the pointer) or on empty
   * canvas (null). With auto-select on, a click picks what is under it. With
   * it off, clicks never change the selection: the selected layers stay
   * selected and drag from anywhere, and Ctrl/Cmd-click picks a layer for
   * that one click (Shift adds), as in Photoshop.
   */
  const pressMove = (event: React.PointerEvent, element: LabelElement | null) => {
    const temporary = !moveOptions.autoSelect && (event.ctrlKey || event.metaKey);
    if (moveOptions.autoSelect || temporary) {
      if (element) startMove(event, element, temporary ? (event.shiftKey ? "add" : "replace") : undefined);
      else startMarquee(event);
      return;
    }
    if (expandedIds.length > 0) {
      event.preventDefault();
      const primary = element && expandedIds.includes(element.id) ? element.id : expandedIds[0];
      dragLayers(event, expandedIds, primary);
      return;
    }
    // Nothing selected and nothing picked by clicks: a drag on empty canvas still marquees.
    if (!element) startMarquee(event);
  };

  const startResize = (event: React.PointerEvent, element: LabelElement, handle: Handle) => {
    event.stopPropagation();
    event.preventDefault();
    const start = pointToMm(event.clientX, event.clientY);
    const origin: Rect = { x: element.x, y: element.y, width: element.width, height: element.height };
    const corner = handle.hx !== 0 && handle.hy !== 0;
    const key = `resize:${Date.now()}`;
    track(
      (e) => {
        const point = pointToMm(e.clientX, e.clientY);
        // Images keep their proportions from a corner by default; Shift
        // flips that, for every layer type.
        // Linked width and height do the same from any handle. Point
        // text always scales as a whole: its box follows the type.
        const keepAspect =
          isPointText(element) || (element.lockAspect || (element.type === "image" && corner)) !== e.shiftKey;
        const box = resizeBox(origin, handle.hx, handle.hy, point.x - start.x, point.y - start.y, {
          keepAspect,
          fromCenter: e.altKey,
        });
        // Ctrl / Cmd held: no snapping.
        const free = e.ctrlKey || e.metaKey;
        const s = latest.current.snap && !free;
        const next = {
          x: snapTo(box.x, s),
          y: snapTo(box.y, s),
          width: Math.max(MIN_ELEMENT_MM, snapTo(box.width, s)),
          height: Math.max(MIN_ELEMENT_MM, snapTo(box.height, s)),
        };
        // The dragged edges snap to guides — unless that would break kept proportions.
        const lines = !keepAspect && !e.altKey && !free ? guideSnap() : null;
        if (lines) {
          const right = box.x + box.width;
          const bottom = box.y + box.height;
          if (handle.hx === -1) {
            const left = snapValue(box.x, lines.xs, lines.tol);
            if (left !== box.x && right - left >= MIN_ELEMENT_MM) Object.assign(next, { x: round(left, 3), width: round(right - left, 3) });
          } else if (handle.hx === 1) {
            const r = snapValue(right, lines.xs, lines.tol);
            if (r !== right && r - box.x >= MIN_ELEMENT_MM) Object.assign(next, { x: box.x, width: round(r - box.x, 3) });
          }
          if (handle.hy === -1) {
            const top = snapValue(box.y, lines.ys, lines.tol);
            if (top !== box.y && bottom - top >= MIN_ELEMENT_MM) Object.assign(next, { y: round(top, 3), height: round(bottom - top, 3) });
          } else if (handle.hy === 1) {
            const b = snapValue(bottom, lines.ys, lines.tol);
            if (b !== bottom && b - box.y >= MIN_ELEMENT_MM) Object.assign(next, { y: box.y, height: round(b - box.y, 3) });
          }
        }
        onPatch({ [element.id]: next }, key);
      },
      () => {}
    );
  };

  /** Scale every selected layer together from the selection box's handles. */
  const startSelectionResize = (event: React.PointerEvent, handle: Handle) => {
    event.stopPropagation();
    event.preventDefault();
    const members = design.elements.filter((e) => expandedIds.includes(e.id));
    const start = pointToMm(event.clientX, event.clientY);
    const key = `scale:${Date.now()}`;
    // An auto layout frame is resized, not scaled: its layers keep their sizes and are laid out again in the new box.
    if (selectedFrame && onFrameResize) {
      const frame = selectedFrame;
      const from = { x: frame.layout.x, y: frame.layout.y, width: frame.layout.width, height: frame.layout.height };
      track(
        (e) => {
          const point = pointToMm(e.clientX, e.clientY);
          const next = resizeBox(from, handle.hx, handle.hy, point.x - start.x, point.y - start.y, { keepAspect: false, fromCenter: e.altKey });
          onFrameResize(
            frame.id,
            { x: round(next.x, 3), y: round(next.y, 3), width: round(next.width, 3), height: round(next.height, 3) },
            { width: handle.hx !== 0, height: handle.hy !== 0 },
            key
          );
        },
        () => {}
      );
      return;
    }
    const box = boundsOf(members);
    if (!box || box.width <= 0 || box.height <= 0) return;
    const corner = handle.hx !== 0 && handle.hy !== 0;
    track(
      (e) => {
        const point = pointToMm(e.clientX, e.clientY);
        // Corners keep proportions by default for a group; Shift frees them.
        const next = resizeBox(box, handle.hx, handle.hy, point.x - start.x, point.y - start.y, {
          keepAspect: corner !== e.shiftKey,
          fromCenter: e.altKey,
        });
        const sx = next.width / box.width;
        const sy = next.height / box.height;
        const patches: Record<string, Partial<LabelElement>> = {};
        for (const m of members) {
          patches[m.id] = {
            x: round(next.x + (m.x - box.x) * sx, 3),
            y: round(next.y + (m.y - box.y) * sy, 3),
            width: Math.max(MIN_ELEMENT_MM / 10, round(m.width * sx, 3)),
            height: Math.max(MIN_ELEMENT_MM / 10, round(m.height * sy, 3)),
          };
        }
        onPatch(patches, key);
      },
      () => {}
    );
  };

  /* ---------- painting ---------- */

  /** Topmost visible pixel layer with paint under a point, above `belowIndex`. */
  const rasterAt = (point: { x: number; y: number }, belowIndex = -1): RasterElement | null => {
    for (let i = design.elements.length - 1; i > belowIndex; i -= 1) {
      const el = design.elements[i];
      if (el.type === "raster" && isEffectivelyVisible(el, design.groups) && rasterHit(el, point.x, point.y)) return el;
    }
    return null;
  };

  const startPaint = async (event: React.PointerEvent, erase: boolean) => {
    event.preventDefault();
    const target = onBeginPaint(erase);
    if (!target) return;
    const isMask = target.kind === "mask";
    const el = target.element;
    const rect = isMask ? target.frame : { x: el.x, y: el.y, width: el.width, height: el.height };
    const pxW = isMask ? target.pxWidth : target.element.pxWidth;
    const pxH = isMask ? target.pxHeight : target.element.pxHeight;
    const src = isMask ? target.src : target.element.src;
    const scaleX = pxW / rect.width;
    const scaleY = pxH / rect.height;
    const toPx = (e: { clientX: number; clientY: number; pressure?: number; pointerType?: string }) => {
      const p = pointToMm(e.clientX, e.clientY);
      // Mouse pressure is a constant 0.5; treat it as full pressure.
      const pressure = e.pointerType === "pen" && e.pressure ? e.pressure : 1;
      return { x: (p.x - rect.x) * scaleX, y: (p.y - rect.y) * scaleY, pressure };
    };
    const baseSettings = isMask ? target.settings : brush;
    const settings = event.shiftKey ? { ...baseSettings, smoothing: 0 } : baseSettings;
    // On a mask, the eraser paints the background grey instead of erasing.
    const stroke = new BrushStroke(pxW, pxH, settings, isMask ? false : erase);
    const first = toPx(event);
    const strokeKey = isMask ? `${el.id}:mask` : el.id;
    // Shift-click: a straight line from where the last stroke ended.
    const last = lastPaintPoint.current;
    if (event.shiftKey && last && last.id === strokeKey) {
      stroke.addPoint({ x: last.x, y: last.y, pressure: 1 });
    }
    stroke.addPoint(first);
    let latestPoint = first;

    const paintedChannel = isMask ? target.channel : undefined;
    const shownAs = paintedChannel ? channelOverlaysRef.current?.find((o) => o.id === paintedChannel)?.mode : undefined;
    setPaint({
      id: el.id,
      rect,
      pxWidth: pxW,
      pxHeight: pxH,
      mask: isMask,
      plain: isMask && !!target.channel && plainChannelRef.current === target.channel,
      ...(paintedChannel && shownAs && shownAs !== "gray" ? { film: { channel: paintedChannel, mode: shownAs } } : {}),
    });
    const base = src ? (await decodeRaster(src))?.image ?? null : null;

    let frame = 0;
    const draw = () => {
      frame = 0;
      const canvas = paintCanvasRef.current;
      if (canvas && stroke.dirty) {
        stroke.render(canvas, base);
        // A film takes over from the channel's own picture once it has something to show.
        setPaint((p) => (p?.film && !p.drawn ? { ...p, drawn: true } : p));
      }
    };
    const schedule = () => {
      if (!frame) frame = requestAnimationFrame(draw);
    };
    stroke.dirty = true;
    schedule();
    const airbrush = settings.airbrush ? window.setInterval(() => (stroke.tick(), schedule()), 40) : 0;

    track(
      (e) => {
        latestPoint = toPx(e);
        stroke.addPoint(latestPoint);
        schedule();
      },
      () => {
        window.clearInterval(airbrush);
        if (frame) cancelAnimationFrame(frame);
        const canvas = paintCanvasRef.current;
        let out = "";
        if (canvas) {
          stroke.render(canvas, base);
          try {
            // Not every environment returns a string here (jsdom gives null).
            const url: unknown = canvas.toDataURL("image/png");
            out = typeof url === "string" ? url : "";
          } catch {
            out = "";
          }
        }
        lastPaintPoint.current = { id: strokeKey, x: latestPoint.x, y: latestPoint.y };
        if (out.startsWith("data:image/png")) {
          const written = onCommitPaint(target, out, erase ? tr("common.eraser") : tr("common.brushTool"));
          // Keep the live canvas up until the new pixels have decoded, so
          // the layer never flickers back to its old state.
          void Promise.resolve(written)
            .then((final) => decodeRaster(final || out))
            .catch(() => null)
            .then(() => setPaint(null));
        } else {
          setPaint(null);
        }
      }
    );
  };

  /* ---------- selection tools ---------- */

  const startMarqueeSelect = (event: React.PointerEvent, kind: "rect" | "ellipse") => {
    event.preventDefault();
    // Shift and Alt: with a selection, held at the press they add to it or take from it; otherwise — and whenever
    // they are pressed once the drag has begun — they keep the marquee square and draw it from its centre.
    const hasSelection = !!selection.outline;
    const keys = beginMarqueeDrag({ shift: event.shiftKey, alt: event.altKey }, hasSelection, selectOptions.mode);
    const start = pointToMm(event.clientX, event.clientY);
    const startClient = { x: event.clientX, y: event.clientY };
    let rect: Rect | null = null;
    /** Where the pointer last was, so a key pressed or let go while it rests reshapes the marquee at once. */
    let last: { clientX: number; clientY: number } | null = null;

    const place = (at: { clientX: number; clientY: number }, held: MarqueeKeys) => {
      last = { clientX: at.clientX, clientY: at.clientY };
      const constraint = keys.constraint(held);
      rect = marqueeRect(start, pointToMm(at.clientX, at.clientY), constraint);
      setSelDraft({ kind, rect });
      // The size, beside the pointer: of what will be selected — the part of the marquee on the label.
      const area = wrapperRef.current?.getBoundingClientRect();
      const x = at.clientX - (area?.left ?? 0);
      const y = at.clientY - (area?.top ?? 0);
      const shown = onLabel(rect, { width: latest.current.design.width, height: latest.current.design.height });
      setMarqueeReadout({
        x,
        y,
        flipX: !!area && x > area.width - READOUT_ROOM.width,
        flipY: !!area && y > area.height - READOUT_ROOM.height,
        width: shown.width,
        height: shown.height,
        shape: kind,
        constraint,
        mode: hasSelection ? keys.mode : null,
      });
    };
    const onKey = (k: KeyboardEvent) => {
      if (k.key !== "Shift" && k.key !== "Alt") return;
      // Alt on its own would open the browser's menu (Windows, Linux) and take the keyboard away mid-drag.
      if (k.key === "Alt") k.preventDefault();
      if (k.repeat) return;
      const held = { shift: k.shiftKey, alt: k.altKey };
      // Before the drag has begun there is nothing to reshape, but a key let go is still let go.
      if (last) place(last, held);
      else keys.constraint(held);
    };
    window.addEventListener("keydown", onKey);
    window.addEventListener("keyup", onKey);

    track(
      (e) => {
        if (!rect && Math.hypot(e.clientX - startClient.x, e.clientY - startClient.y) < DRAG_THRESHOLD_PX) return;
        place(e, { shift: e.shiftKey, alt: e.altKey });
      },
      () => {
        window.removeEventListener("keydown", onKey);
        window.removeEventListener("keyup", onKey);
        setSelDraft(null);
        setMarqueeReadout(null);
        onSelectionGesture({ kind, rect, mode: keys.mode });
      }
    );
  };

  const startLasso = (event: React.PointerEvent) => {
    event.preventDefault();
    const mode = modeFromModifiers(event, selectOptions.mode);
    const points: Pt[] = [pointToMm(event.clientX, event.clientY)];
    track(
      (e) => {
        points.push(pointToMm(e.clientX, e.clientY));
        setSelDraft({ kind: "lasso", points: points.slice() });
      },
      () => {
        setSelDraft(null);
        onSelectionGesture({ kind: "lasso", points, mode });
      }
    );
  };

  const finishPoly = useCallback(() => {
    const p = poly.current;
    poly.current = null;
    setSelDraft(null);
    if (p && p.points.length >= 3) onSelectionGesture({ kind: "lasso", points: p.points, mode: p.mode });
  }, [onSelectionGesture]);

  const cancelPoly = useCallback(() => {
    poly.current = null;
    setSelDraft(null);
  }, []);

  const polyClick = (event: React.PointerEvent) => {
    event.preventDefault();
    const point = pointToMm(event.clientX, event.clientY);
    const now = Date.now();
    const p = poly.current;
    if (!p) {
      poly.current = { points: [point], mode: modeFromModifiers(event, selectOptions.mode), lastClick: now };
      setSelDraft({ kind: "poly", points: [point], hover: point });
      return;
    }
    const first = p.points[0];
    const nearStart = Math.hypot(point.x - first.x, point.y - first.y) * PX_PER_MM * scale < CLOSE_PX;
    const doubled = now - p.lastClick < DOUBLE_CLICK_MS;
    if ((nearStart && p.points.length >= 3) || (doubled && p.points.length >= 3)) {
      finishPoly();
      return;
    }
    p.lastClick = now;
    if (!doubled) p.points.push(point);
    setSelDraft({ kind: "poly", points: p.points.slice(), hover: point });
  };

  // Leaving the polygonal lasso drops a half-drawn shape.
  useEffect(() => {
    if (tool !== "lasso-poly") cancelPoly();
  }, [tool, cancelPoly]);

  // Enter closes the polygon, Backspace removes a corner, Esc abandons it.
  // Listening in the capture phase runs this before App's own shortcuts, so
  // Esc here never also drops the existing selection.
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      const p = poly.current;
      if (!p) return;
      if (event.key === "Escape") cancelPoly();
      else if (event.key === "Enter") finishPoly();
      else if (event.key === "Backspace" || event.key === "Delete") {
        p.points.pop();
        if (p.points.length === 0) cancelPoly();
        else setSelDraft({ kind: "poly", points: p.points.slice(), hover: p.points[p.points.length - 1] });
      } else return;
      event.preventDefault();
      event.stopImmediatePropagation();
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [cancelPoly, finishPoly]);

  /** Quick selection and Remove: a round brush whose stroke is the gesture. */
  const startStroke = (event: React.PointerEvent, tone: "select" | "remove") => {
    event.preventDefault();
    const mode = modeFromModifiers(event, selectOptions.mode);
    const diameter = tone === "remove" ? selectOptions.removeSize : selectOptions.size;
    const points: Pt[] = [pointToMm(event.clientX, event.clientY)];
    setSelDraft({ kind: "stroke", points: points.slice(), diameter, tone });
    track(
      (e) => {
        points.push(pointToMm(e.clientX, e.clientY));
        setSelDraft({ kind: "stroke", points: points.slice(), diameter, tone });
      },
      () => {
        setSelDraft(null);
        if (tone === "remove") onRemoveStroke(points, diameter);
        else onSelectionGesture({ kind: "quick", points, mode });
      }
    );
  };

  /** Object selection: click an object, or drag a box around it. */
  const startObjectSelect = (event: React.PointerEvent) => {
    event.preventDefault();
    const mode = modeFromModifiers(event, selectOptions.mode);
    const start = pointToMm(event.clientX, event.clientY);
    const startClient = { x: event.clientX, y: event.clientY };
    let rect: Rect | null = null;
    track(
      (e) => {
        if (!rect && Math.hypot(e.clientX - startClient.x, e.clientY - startClient.y) < DRAG_THRESHOLD_PX) return;
        rect = normalizeRect(start, pointToMm(e.clientX, e.clientY));
        setSelDraft({ kind: "box", rect });
      },
      () => {
        setSelDraft(null);
        const box = rect as Rect | null;
        if (box && box.width > 0.5 && box.height > 0.5) onSelectionGesture({ kind: "object", box, mode });
        else onSelectionGesture({ kind: "object", point: start, mode });
      }
    );
  };

  const startSelectionTool = (event: React.PointerEvent): boolean => {
    switch (tool) {
      case "marquee-rect":
        startMarqueeSelect(event, "rect");
        return true;
      case "marquee-ellipse":
        startMarqueeSelect(event, "ellipse");
        return true;
      case "lasso":
        startLasso(event);
        return true;
      case "lasso-poly":
        polyClick(event);
        return true;
      case "magic-wand":
        event.preventDefault();
        onSelectionGesture({
          kind: "wand",
          point: pointToMm(event.clientX, event.clientY),
          mode: modeFromModifiers(event, selectOptions.mode),
        });
        return true;
      case "quick-select":
        startStroke(event, "select");
        return true;
      case "remove":
        startStroke(event, "remove");
        return true;
      case "object-select":
        startObjectSelect(event);
        return true;
      default:
        return false;
    }
  };

  /** Keep the brush outline under the pointer without re-rendering. */
  const moveBrushCursor = (event: React.PointerEvent) => {
    const node = brushCursorRef.current;
    if (!node) return;
    // Alt with the Clone Stamp shows a target for the source instead.
    if (tool === "clone-stamp" && event.altKey) {
      node.style.display = "none";
      return;
    }
    const surface = surfaceRef.current?.getBoundingClientRect();
    if (!surface) return;
    // Quick selection and Remove size their brush in mm; the paint brush in layer px.
    const mmBrush = tool === "remove" ? selectOptions.removeSize : tool === "quick-select" ? selectOptions.size : null;
    const target = design.elements.find(
      (e): e is RasterElement => e.type === "raster" && expandedIds.length === 1 && e.id === expandedIds[0]
    );
    const perMm = target ? pxPerMm(target).x : designResolution(design) / 25.4;
    const d = Math.max(3, (mmBrush ?? brush.size / perMm) * PX_PER_MM * scale);
    const roundness = mmBrush ? 1 : brush.roundness / 100;
    node.style.width = `${d}px`;
    node.style.height = `${d * roundness}px`;
    node.style.left = `${event.clientX - surface.left - d / 2}px`;
    node.style.top = `${event.clientY - surface.top - (d * roundness) / 2}px`;
    node.style.transform = !mmBrush && brush.angle ? `rotate(${brush.angle}deg)` : "";
    node.style.display = "block";
  };

  const startCropDrag = (event: React.PointerEvent, element: ImageElement, handle: Handle | null) => {
    event.stopPropagation();
    event.preventDefault();
    const session = latest.current.crop;
    if (!session) return;
    const frame = fullFrame(element);
    const origin = cropRect(frame, session.crop);
    const start = pointToMm(event.clientX, event.clientY);
    track(
      (e) => {
        const point = pointToMm(e.clientX, e.clientY);
        const dx = point.x - start.x;
        const dy = point.y - start.y;
        let next: Rect;
        if (!handle) {
          // Drag inside the crop to slide it over the image.
          next = {
            ...origin,
            x: Math.min(Math.max(origin.x + dx, frame.x), frame.x + frame.width - origin.width),
            y: Math.min(Math.max(origin.y + dy, frame.y), frame.y + frame.height - origin.height),
          };
        } else {
          next = resizeCropRect(origin, frame, handle.hx, handle.hy, dx, dy, session.ratio);
        }
        onCropChange(cropFromRect(frame, next));
      },
      () => {}
    );
  };

  const startMarquee = (event: React.PointerEvent) => {
    const additive = event.shiftKey || event.ctrlKey || event.metaKey;
    const base = additive ? selectedIds : [];
    if (!additive) onSetSelection([]);
    const start = pointToMm(event.clientX, event.clientY);
    track(
      (e) => {
        const rect = normalizeRect(start, pointToMm(e.clientX, e.clientY));
        setMarquee(rect);
        const hits = latest.current.design.elements
          .filter((el) => isEffectivelyVisible(el, latest.current.design.groups) && intersects(rect, el))
          .map((el) => el.id);
        onSetSelection([...new Set([...base, ...hits])]);
      },
      () => setMarquee(null)
    );
  };

  const startDraw = (event: React.PointerEvent, type: CreatableType) => {
    const lines = guideSnap();
    const pressed = pointToMm(event.clientX, event.clientY);
    // Drawing starts (and ends) on a nearby guide.
    const start = lines
      ? { x: snapValue(pressed.x, lines.xs, lines.tol), y: snapValue(pressed.y, lines.ys, lines.tol) }
      : pressed;
    const startClient = { x: event.clientX, y: event.clientY };
    let rect: Rect | null = null;
    const s = latest.current.snap;
    // A line is drawn end to end: the drag is the line, at whatever angle, not a box around it.
    const asLine = type === "shape" && latest.current.drawLine;
    let lineLength = 0;
    track(
      (e) => {
        if (Math.hypot(e.clientX - startClient.x, e.clientY - startClient.y) < DRAG_THRESHOLD_PX) return;
        let end = pointToMm(e.clientX, e.clientY);
        if (lines) end = { x: snapValue(end.x, lines.xs, lines.tol), y: snapValue(end.y, lines.ys, lines.tol) };
        if (asLine) {
          let to = { x: snapTo(end.x, s), y: snapTo(end.y, s) };
          const from = { x: snapTo(start.x, s), y: snapTo(start.y, s) };
          if (e.shiftKey) {
            // Shift holds the line to steps of 45°.
            const length = Math.hypot(to.x - from.x, to.y - from.y);
            const angle = Math.round(Math.atan2(to.y - from.y, to.x - from.x) / (Math.PI / 4)) * (Math.PI / 4);
            to = { x: from.x + Math.cos(angle) * length, y: from.y + Math.sin(angle) * length };
          }
          // Alt draws outwards from the starting point.
          const box = lineBox(e.altKey ? { x: 2 * from.x - to.x, y: 2 * from.y - to.y } : from, to);
          lineLength = box.width;
          rect = { ...box, width: Math.max(MIN_ELEMENT_MM, box.width) };
          setDrawing({ type, rect });
          return;
        }
        if (e.shiftKey) {
          // Shift keeps width and height equal: a square, a circle.
          const size = Math.max(Math.abs(end.x - start.x), Math.abs(end.y - start.y));
          end = {
            x: start.x + Math.sign(end.x - start.x || 1) * size,
            y: start.y + Math.sign(end.y - start.y || 1) * size,
          };
        }
        // Alt draws outwards from the starting point instead of from a corner.
        const origin = e.altKey ? { x: 2 * start.x - end.x, y: 2 * start.y - end.y } : start;
        const r = normalizeRect(origin, end);
        rect = {
          x: snapTo(r.x, s),
          y: snapTo(r.y, s),
          width: Math.max(MIN_ELEMENT_MM, snapTo(r.width, s)),
          height: Math.max(MIN_ELEMENT_MM, snapTo(r.height, s)),
        };
        setDrawing({ type, rect });
      },
      () => {
        setDrawing(null);
        const tiny = !rect || (asLine ? lineLength < 1.5 : rect.width < 1.5 && rect.height < 1.5);
        onCreate(type, tiny ? null : rect, { x: snapTo(start.x, s), y: snapTo(start.y, s) });
      }
    );
  };

  const startPan = (event: React.PointerEvent) => {
    const node = viewportRef.current;
    if (!node) return;
    event.preventDefault();
    const start = { x: event.clientX, y: event.clientY, left: node.scrollLeft, top: node.scrollTop };
    setPanning(true);
    track(
      (e) => {
        node.scrollLeft = start.left - (e.clientX - start.x);
        node.scrollTop = start.top - (e.clientY - start.y);
      },
      () => setPanning(false)
    );
  };

  /** Presses that land on empty canvas (or fall through a layer). */
  const handleViewportPointerDown = (event: React.PointerEvent) => {
    if (event.button === 2) return; // right-click opens the context menu instead
    if (event.button === 1 || hand) {
      startPan(event);
      return;
    }
    if (tool === "zoom") {
      onZoomStep(event.altKey ? -1 : 1, event.clientX, event.clientY);
      return;
    }
    // Color Range is open: every press is its eyedropper.
    if (colorRange) {
      event.preventDefault();
      const sample = colorRange.onSample;
      const mods = (e: { shiftKey: boolean; altKey: boolean }) => ({ shiftKey: e.shiftKey, altKey: e.altKey });
      sample(pointToMm(event.clientX, event.clientY), mods(event), "start");
      track(
        (e) => sample(pointToMm(e.clientX, e.clientY), mods(event), "move"),
        () => {}
      );
      return;
    }
    if (canvasCrop) {
      cropTool.onPointerDown(event);
      return;
    }
    if (PAINT_TOOLS.includes(tool)) {
      void startPaint(event, tool === "eraser");
      return;
    }
    if (retouchTools.onPointerDown(event)) return;
    if (extensionTools.onPointerDown(event)) return;
    if (tool === "comment") {
      if (event.button !== 0) return;
      event.preventDefault();
      const at = pointToMm(event.clientX, event.clientY);
      onComment?.(at, layersAt(design, at)[0]?.id ?? null);
      return;
    }
    if (gradientTool.onPointerDown(event)) return;
    if (freeformTool.onPointerDown(event)) return;
    if (tool === "paint-bucket") {
      event.preventDefault();
      onBucket?.(pointToMm(event.clientX, event.clientY));
      return;
    }
    if (isPathTool(tool)) {
      pathTools.onPointerDown(event);
      return;
    }
    if (annotationTools.onPointerDown(event)) return;
    if (sliceTool.onPointerDown(event)) return;
    if (startSelectionTool(event)) return;
    const createType = CREATE_TOOLS[tool];
    if (createType) {
      event.preventDefault();
      startDraw(event, createType);
      return;
    }
    if (tool === "move") {
      // Free Transform: drag inside the frame to move it, outside to rotate.
      if (transform) {
        startBodyGesture(event, transform, pointToMm, onTransformChange);
        return;
      }
      // Painted pixels are clickable even though pixel layers have no hit box.
      const point = pointToMm(event.clientX, event.clientY);
      const raster = rasterAt(point);
      if (raster) {
        pressMove(event, raster);
        return;
      }
      // A selected pixel layer can be dragged from anywhere in its box.
      const selectedRaster = design.elements.find(
        (e) => e.type === "raster" && expandedIds.length === 1 && e.id === expandedIds[0]
      );
      if (selectedRaster && containsPoint(selectedRaster, point)) {
        pressMove(event, selectedRaster);
        return;
      }
      pressMove(event, null);
    }
  };

  const handleElementPointerDown = (event: React.PointerEvent, element: LabelElement) => {
    if (event.button !== 0 || hand || tool === "zoom" || PIXEL_TOOLS.includes(tool) || colorRange) return; // let the viewport handle it
    if (canDragOut && event.altKey) {
      // Alt-drag takes the layer out of the window as a file: the browser's own drag, not a move.
      event.stopPropagation();
      const ids = dragOutIds(element);
      if (!expandedIds.includes(element.id)) onSelect(ids[0], "replace");
      dragOut?.prepare(ids);
      return;
    }
    if (tool === "move" && element.type === "shape" && element.shape === "path") {
      // Inside a vector shape's box but not on the shape: the press belongs to whatever shows there beneath it
      // (the layers of a traced logo lie box over box) — or, with nothing there, to the empty canvas.
      const p = pointToMm(event.clientX, event.clientY);
      if (!layerHit(element, p)) {
        const index = design.elements.findIndex((e) => e.id === element.id);
        const under = layersAt(design, p).find((e) => design.elements.indexOf(e) < index);
        if (!under) return;
        event.stopPropagation();
        pressMove(event, under);
        return;
      }
    }
    // Paint on a pixel layer above this one wins the click.
    if (tool === "move") {
      const index = design.elements.findIndex((e) => e.id === element.id);
      const raster = rasterAt(pointToMm(event.clientX, event.clientY), index);
      if (raster) {
        event.stopPropagation();
        pressMove(event, raster);
        return;
      }
    }
    const createType = CREATE_TOOLS[tool];
    if (createType) {
      // Clicking existing text with the text tool edits it rather than
      // stacking a new layer on top.
      if (createType === element.type && createType !== "shape") {
        event.stopPropagation();
        onSelect(element.id, "replace");
        onEditElement(element.id);
      }
      return;
    }
    event.stopPropagation();
    if (tool === "crop") {
      if (element.type === "image" && element.src) onStartCrop(element.id);
      else onSelect(element.id, "replace");
      return;
    }
    pressMove(event, element);
  };

  /* ---------- drag & drop files ---------- */

  // Files from outside, or an asset out of the Assets panel.
  const hasFiles = (event: React.DragEvent) => {
    const types = Array.from(event.dataTransfer?.types ?? []);
    return types.includes("Files") || (!!onDropAsset && types.includes(ASSET_DRAG_TYPE));
  };
  /** What this drag would do here: an asset, images (how many), files not yet told apart — or nothing, when none is an image. */
  const zoneOf = (event: React.DragEvent): DropVerdict | { kind: "asset" } => {
    const types = Array.from(event.dataTransfer?.types ?? []);
    if (onDropAsset && types.includes(ASSET_DRAG_TYPE)) return { kind: "asset" };
    return dropVerdict(dragContents(event.dataTransfer?.items));
  };
  /** Show the highlight for this drag (set only when it changes: dragover fires many times a second). */
  const showZone = (event: React.DragEvent) => {
    const zone = zoneOf(event);
    setDropZone((was) => (was && JSON.stringify(was) === JSON.stringify(zone) ? was : zone));
    return zone;
  };

  const dropHandlers = {
    onDragEnter: (event: React.DragEvent) => {
      if (!hasFiles(event)) return;
      event.preventDefault();
      showZone(event);
    },
    onDragOver: (event: React.DragEvent) => {
      if (!hasFiles(event)) return;
      event.preventDefault();
      // Nothing in it is an image: the pointer says so too, and the browser won't drop it.
      event.dataTransfer.dropEffect = showZone(event).kind === "reject" ? "none" : "copy";
    },
    onDragLeave: (event: React.DragEvent) => {
      const next = event.relatedTarget as Node | null;
      if (!next || !viewportRef.current?.contains(next)) setDropZone(null);
    },
    onDrop: (event: React.DragEvent) => {
      setDropZone(null);
      // Only a drag that says it carries an asset is asked for one.
      const assetId = onDropAsset && Array.from(event.dataTransfer?.types ?? []).includes(ASSET_DRAG_TYPE) ? event.dataTransfer.getData(ASSET_DRAG_TYPE) : "";
      if (assetId && onDropAsset) {
        event.preventDefault();
        const over = (event.target as HTMLElement | null)?.closest<HTMLElement>("[data-element-id]");
        onDropAsset(assetId, pointToMm(event.clientX, event.clientY), over?.dataset.elementId ?? null);
        return;
      }
      const files = Array.from(event.dataTransfer?.files ?? []);
      if (files.length === 0) return;
      event.preventDefault();
      const target = (event.target as HTMLElement | null)?.closest<HTMLElement>("[data-element-id]");
      // (Files that turn out not to be images are told apart, and named, by whoever places them.)
      onDropFiles(files, pointToMm(event.clientX, event.clientY), target?.dataset.elementId ?? null);
    },
  };

  /* ---------- right-click ---------- */

  /** Layer ids under the pointer, topmost first, for the Move tool's layer picker. */
  const hitsAt = (event: React.MouseEvent, clicked?: string) => {
    const ids = layersAt(design, pointToMm(event.clientX, event.clientY)).map((e) => e.id);
    // The layer the browser says was clicked is under the pointer, whatever the maths says.
    return clicked && !ids.includes(clicked) ? [clicked, ...ids] : ids;
  };

  const handleViewportContextMenu = (event: React.MouseEvent) => {
    event.preventDefault();
    if (isPathTool(tool) && paths) {
      paths.onContextMenu(event);
      return;
    }
    if (transform) {
      onTransformMenu(event);
      return;
    }
    if (tool === "move") {
      const hits = hitsAt(event);
      // With auto-select off the menu acts on the selection, wherever you click.
      const id = !moveOptions.autoSelect ? selectedIds[0] ?? null : null;
      onContextMenu(event, id, hits);
      return;
    }
    onContextMenu(event, null);
  };

  const handleElementContextMenu = (event: React.MouseEvent, element: LabelElement, isSelected: boolean) => {
    event.preventDefault();
    event.stopPropagation();
    if (transform) {
      onTransformMenu(event);
      return;
    }
    if (tool === "move" && !moveOptions.autoSelect) {
      // Clicks don't select: list what is here and keep the selection.
      onContextMenu(event, selectedIds[0] ?? null, hitsAt(event, element.id));
      return;
    }
    const id = pickTarget(element.id);
    if (!isSelected) onSelect(id, "replace");
    onContextMenu(event, id, tool === "move" ? hitsAt(event, element.id) : undefined);
  };

  /* ---------- render ---------- */

  // While cropping, the label shows the image through the crop overlay
  // instead, so the committed version must not draw underneath it.
  // Likewise a pixel layer being painted shows through the live canvas.
  const hiddenId = crop?.id ?? (paint && !paint.mask ? paint.id : null);
  // The alpha channel that shows as a grey picture (the one seen alone), if any.
  const plainChannel = channelOverlays?.find((o) => o.mode === "gray")?.id ?? null;
  plainChannelRef.current = plainChannel;
  // A shape being dragged out is drawn for real, as the layer it will become.
  const draft = useMemo(
    () => (drawing?.type === "shape" ? makeDraft?.("shape", drawing.rect) ?? null : null),
    // eslint-disable-next-line react-hooks/exhaustive-deps -- makeDraft is a fresh closure every render
    [drawing]
  );
  const renderDesign = useMemo(() => {
    if (!hiddenId && !draft) return design;
    const elements = hiddenId
      ? design.elements.map((e) => (e.id === hiddenId ? { ...e, visible: false } : e))
      : design.elements;
    return { ...design, elements: draft ? [...elements, draft] : elements };
  }, [design, hiddenId, draft]);

  const px = (mm: number) => mm * PX_PER_MM * scale;
  // Proofing happens on the finished label: not while the canvas is being cropped or fonts are still loading.
  const proofing = !!proof && (proof.proof || proof.gamut || !!proof.vision) && !canvasCrop && fontsReady;
  // The label alone, except while the canvas is being cropped.
  const stage = canvasCrop?.stage ?? { x: 0, y: 0, width: design.width, height: design.height };
  const gridPx = PX_PER_MM * 5 * scale; // a 5mm grid
  // One plain layer gets its own handles; a group or several layers get one
  // selection box that scales them together.
  const single = expandedIds.length === 1 && selectedIds.length === 1 ? expandedIds[0] : null;
  const selectionBox = selectedFrame
    ? { x: selectedFrame.layout.x, y: selectedFrame.layout.y, width: selectedFrame.layout.width, height: selectedFrame.layout.height }
    : !single && expandedIds.length > 0
      ? boundsOf(design.elements.filter((e) => expandedIds.includes(e.id) && isEffectivelyVisible(e, design.groups)))
      : null;
  // The frames the selected layers and groups sit in, outlined so it shows what is laying them out.
  const parentFrames = (design.groups ?? []).filter(
    (g) =>
      isFrame(g) &&
      g.id !== selectedFrame?.id &&
      (design.elements.some((e) => e.groupId === g.id && selectedIds.includes(e.id)) || (design.groups ?? []).some((c) => c.parentId === g.id && selectedIds.includes(c.id)))
  );
  const paintElement = paint ? design.elements.find((e) => e.id === paint.id) : undefined;
  const cropElement =
    crop && (design.elements.find((e) => e.id === crop.id && e.type === "image") as ImageElement | undefined);

  // The Type tool over the path on show: a click here sets type along it, and the pointer says so.
  const overTypePath = tool === "text" && !transform && !canvasCrop && typePathHover;
  const viewportCursor = panning
    ? "grabbing"
    : hand
      ? "grab"
    : colorRange && tool !== "zoom"
      ? EYEDROPPER_CURSORS[rangeKey ?? colorRange.eyedropper]
    : transform && tool === "move"
      ? frameHover === "outside" && rotatesOutside(transform)
        ? ROTATE_CURSOR
        : "default"
      : canvasCrop
        ? cropTool.cursor ?? "crosshair"
      : retouchTools.cursor
        ? retouchTools.cursor
      : extensionTools.cursor
        ? extensionTools.cursor
      : selection.busy && isSelectionTool(tool)
        ? "progress"
        : isPathTool(tool)
          ? pathTools.cursor
          : overTypePath
            ? TYPE_ON_PATH_CURSOR
            : TOOL_CURSOR[tool] ?? "default";

  // Selection chrome: hidden while painting, cropping or transforming, or when switched off.
  const showChrome = moveOptions.showTransformControls && !transform && !PIXEL_TOOLS.includes(tool) && !canvasCrop;
  const selectedElements = showChrome
    ? design.elements.filter(
        (e) => expandedIds.includes(e.id) && e.id !== crop?.id && isEffectivelyVisible(e, design.groups)
      )
    : [];
  // With auto-select off, hovering a layer means nothing, so it gets no highlight.
  const hoverHighlight = !handHeld && !(tool === "move" && !moveOptions.autoSelect) && !transform;
  const transformPreview =
    transform && transform.originals.length === 1
      ? design.elements.find((e) => e.id === transform.originals[0].id) ?? null
      : null;

  const rulerOffset = guides?.prefs.showRulers ? RULER_PX : 0;

  return (
    <div ref={wrapperRef} className="relative h-full w-full">
    <div
      ref={viewportRef}
      className={`canvas-viewport h-full w-full overflow-auto ${handHeld ? (panning ? "canvas-hand canvas-hand-panning" : "canvas-hand") : ""}`}
      onPointerDownCapture={(e) => {
        swallowClick.current = false;
        // Space held: the press pans, whatever it lands on — a layer, a handle, a crop edge, a guide.
        if (handHeld && e.button === 0) {
          e.stopPropagation();
          swallowClick.current = true;
          startPan(e);
          return;
        }
        // The motion is playing: a press on it stops it there, and does nothing else.
        if (playback && e.button === 0) {
          e.stopPropagation();
          e.preventDefault();
          playback.onPress();
          return;
        }
        // Showing the label as it was: a press on it brings back the label as it is rather than
        // editing what can't be seen. Panning and zooming carry on, to look round the before.
        if (!compare?.before || compare.view !== "before" || e.button !== 0 || hand || tool === "zoom") return;
        if ((e.target as HTMLElement).closest("[data-compare-ui]")) return;
        e.stopPropagation();
        e.preventDefault();
        compare.onView("after");
      }}
      style={{
        cursor: viewportCursor,
        // Rulers take a strip along the top and left.
        ...(rulerOffset
          ? { position: "absolute", top: rulerOffset, left: rulerOffset, right: 0, bottom: 0, width: "auto", height: "auto" }
          : {}),
      }}
      onPointerDown={handleViewportPointerDown}
      onClickCapture={(e) => {
        // The release of a pan isn't a click for whatever is under it.
        if (!swallowClick.current) return;
        swallowClick.current = false;
        e.stopPropagation();
        e.preventDefault();
      }}
      onDoubleClickCapture={(e) => {
        if (handHeld) e.stopPropagation();
      }}
      onPointerMove={(e) => {
        const at = pointToMm(e.clientX, e.clientY);
        setPointerMm(at);
        // The hand is held: the tool's hover (a brush outline, a pen's next segment) waits, where it was.
        if (handHeld) {
          if (brushCursorRef.current) brushCursorRef.current.style.display = "none";
          return;
        }
        if (tool === "text" && typePathHit) {
          const over = typePathHit(at);
          if (over !== typePathHover) setTypePathHover(over);
        }
        if (ROUND_CURSOR.includes(tool)) moveBrushCursor(e);
        retouchTools.onPointerMove(e);
        const p = poly.current;
        if (p) setSelDraft({ kind: "poly", points: p.points.slice(), hover: at });
        pathTools.onPointerMove(e);
        if (transform) {
          const over = insideFrame(transform, at) ? "inside" : "outside";
          if (over !== frameHover) setFrameHover(over);
        }
      }}
      onPointerLeave={() => {
        setPointerMm(null);
        pathTools.onPointerLeave();
        retouchTools.onPointerLeave();
        if (brushCursorRef.current) brushCursorRef.current.style.display = "none";
      }}
      onContextMenu={handleViewportContextMenu}
      {...dropHandlers}
    >
      <div className="flex min-h-full min-w-full w-max p-12">
        {/* Room for the crop stage: the label, plus whatever hangs over its edges while the canvas is being cropped. */}
        <div className="relative m-auto shrink-0" style={{ width: px(stage.width), height: px(stage.height) }}>
        <div
          style={{
            left: px(-stage.x),
            top: px(-stage.y),
            width: px(design.width),
            height: px(design.height),
            boxShadow: canvasCrop ? undefined : "0 10px 40px rgba(0,0,0,0.35), 0 0 0 1px var(--border-strong)",
          }}
          className="absolute"
        >
          <div
            ref={surfaceRef}
            data-label-surface=""
            style={{
              transform: `scale(${scale})`,
              transformOrigin: "top left",
              width: design.width * PX_PER_MM,
              height: design.height * PX_PER_MM,
              position: "relative",
              touchAction: "none",
              // Channels panel: only the colour channels switched on are shown.
              filter: viewFilter,
              // Proofing: the proof drawn over the label is what is seen (a see-through label would show through it).
              opacity: proofing && proofCurrent ? 0 : undefined,
            }}
          >
            {/* Hold the label back until uploaded fonts are usable, so the first
                thing drawn is already at the right advance width rather than a
                fallback that reflows a moment later. */}
            {fontsReady && canvasCrop ? (
              // Cropping the canvas: everything there is to crop, turned as Straighten has it.
              <div
                data-crop-stage=""
                style={{
                  position: "absolute",
                  left: stage.x * PX_PER_MM,
                  top: stage.y * PX_PER_MM,
                  transformOrigin: `${(canvasCrop.draft.pivot.x - stage.x) * PX_PER_MM}px ${(canvasCrop.draft.pivot.y - stage.y) * PX_PER_MM}px`,
                  transform: canvasCrop.draft.angle ? `rotate(${canvasCrop.draft.angle}deg)` : undefined,
                }}
              >
                <Label design={canvasCrop.stageDesign} number={previewNumber} />
                {/* Where the label's edges are now, when the picture reaches past them or has been turned. */}
                {(stage.width !== design.width || stage.height !== design.height || !!canvasCrop.draft.angle) && (
                  <div
                    aria-hidden="true"
                    style={{
                      position: "absolute",
                      left: -stage.x * PX_PER_MM,
                      top: -stage.y * PX_PER_MM,
                      width: design.width * PX_PER_MM,
                      height: design.height * PX_PER_MM,
                      outline: `${1 / scale}px dashed rgba(255,255,255,0.75)`,
                      boxShadow: `0 0 0 ${1 / scale}px rgba(0,0,0,0.35)`,
                      pointerEvents: "none",
                    }}
                  />
                )}
              </div>
            ) : fontsReady ? (
              <Label design={renderDesign} number={previewNumber} />
            ) : (
              <div
                className="flex h-full w-full items-center justify-center"
                style={{ background: design.background }}
              >
                <span className="text-xs text-[var(--text-faint)]">{tr("canvas.loadingFonts")}</span>
              </div>
            )}
          </div>

          {/* The label as it prints, or as a viewer sees it (View ▸ Proof Colors, Gamut Warning, Color Vision), over the live one. */}
          {proofing && proof && (
            <ProofOverlay
              design={renderDesign}
              number={previewNumber}
              scale={scale}
              view={proof}
              paused={!!paint || !!crop}
              filter={viewFilter}
              onCurrent={setProofCurrent}
            />
          )}

          {/* Alpha channels switched on in the Channels panel: one seen alone is a grey picture,
              one seen with the colour channels a red film over what it leaves unselected. */}
          {!canvasCrop && channelOverlays?.map((o) => {
            const filter = filmFilterId(o.mode);
            // While its film is being painted, the live canvas (below) is the film.
            const painting = paint?.film?.channel === o.id && paint.drawn;
            return (
              <img
                key={o.id}
                src={o.src}
                alt=""
                aria-hidden="true"
                draggable={false}
                data-channel-overlay={o.mode}
                className="pointer-events-none absolute inset-0 h-full w-full select-none"
                style={{ ...(filter ? { filter: `url(#${filter})` } : {}), ...(painting ? { visibility: "hidden" as const } : {}) }}
              />
            );
          })}

          {/* The compare view's "before": over the label and what is drawn on it, under the handles and guides. */}
          {compare?.before && compare.view !== "after" && !canvasCrop && fontsReady && (
            <CompareBefore before={compare.before} label={design} number={previewNumber} scale={scale} compare={compare} filter={viewFilter} proof={proofing ? proof : null} />
          )}

          {playback && !canvasCrop && fontsReady && <MotionPlayback clock={playback.clock} design={playback.design} number={previewNumber} scale={scale} filter={viewFilter} />}

          {/* Grid overlay, drawn above the label but below the hit-boxes. */}
          {showGrid && (
            <div
              aria-hidden="true"
              className="pointer-events-none absolute inset-0"
              style={{
                backgroundImage:
                  "linear-gradient(to right, rgba(56,110,220,0.28) 1px, transparent 1px)," +
                  "linear-gradient(to bottom, rgba(56,110,220,0.28) 1px, transparent 1px)",
                backgroundSize: `${gridPx}px ${gridPx}px`,
              }}
            />
          )}

          {/* Interaction layer, in screen pixels so handles stay a usable size. */}
          <div className="absolute inset-0" style={playback ? { visibility: "hidden" } : undefined}>
            {design.elements.map((element) => {
              // A layer that is switched off (or sits in a hidden group) has no
              // presence on the canvas: nothing to click, hover or drag.
              if (!isEffectivelyVisible(element, design.groups)) return null;
              // Cropping the canvas: every press belongs to the crop box.
              if (canvasCrop) return null;
              const isSelected = expandedIds.includes(element.id);
              const isCropping = crop?.id === element.id;
              // The Move tool resizes any layer; the Text tool can come back to a
              // paragraph's box and adjust it.
              const boxHandles =
                tool === "move"
                  ? showChrome
                  : tool === "text" && element.type === "text" && !isPointText(element) && !isPathText(element) && !transform;
              // Type on a path stands off its path, outside the layer's box: the
              // hit area reaches out by the type's height so the letters can be clicked.
              const reach = isPathText(element) ? -px(element.typography.fontSize * MM_PER_PT * 1.2) : 0;
              // Pixel layers are hit-tested by their painted pixels instead,
              // so a full-label layer never blocks the layers beneath it.
              const passThrough =
                !!colorRange ||
                hand ||
                tool === "zoom" ||
                PIXEL_TOOLS.includes(tool) ||
                isCropping ||
                // Free Transform takes every press itself.
                !!transform ||
                element.type === "raster" ||
                // Fill and adjustment layers cover the label; pick them in Layers.
                element.type === "adjustment";
              return (
                <div
                  key={element.id}
                  className="pointer-events-none"
                  style={{
                    position: "absolute",
                    left: px(element.x),
                    top: px(element.y),
                    width: px(element.width),
                    height: px(element.height),
                    // The same rotation, flips and distortion the label renders with,
                    // so clicks land on what you see.
                    ...frameTransformCss(element, PX_PER_MM * scale),
                  }}
                >
                  <div
                    role="button"
                    tabIndex={0}
                    data-element-id={element.id}
                    aria-label={tr("canvas.selectName", { name: element.name })}
                    aria-pressed={isSelected}
                    onPointerDown={(e) => handleElementPointerDown(e, element)}
                    draggable={canDragOut && altHeld}
                    onDragStart={(e) => {
                      if (!canDragOut || !e.altKey) return e.preventDefault();
                      e.dataTransfer.effectAllowed = "copy";
                      e.dataTransfer.setData("text/plain", element.name);
                      dragOut?.start(e, dragOutIds(element), { image: true });
                    }}
                    onDragEnd={(e) => dragOut?.end(e)}
                    onDoubleClick={() => tool === "move" && onEditElement(element.id)}
                    onContextMenu={(e) => handleElementContextMenu(e, element, isSelected)}
                    onKeyDown={(e) => {
                      // (Space is the hand's unless this layer was reached by keyboard: see lib/spaceHand.)
                      if (e.key === "Enter" || (e.key === " " && !spaceIsTheHand(e.target))) {
                        e.preventDefault();
                        onSelect(element.id, e.shiftKey ? "add" : "replace");
                      }
                    }}
                    className={`layer-hit absolute inset-0 transition-[outline-color,background-color] ${
                      hoverHighlight ? "layer-hit-hover" : ""
                    }`}
                    style={{
                      ...(reach ? { inset: reach } : {}),
                      pointerEvents: passThrough ? "none" : "auto",
                      // The Move tool keeps the ordinary arrow, over a layer or not.
                      cursor:
                        canDragOut && altHeld
                          ? "grab"
                          : tool === "move"
                          ? "default"
                          : tool === "crop"
                            ? element.type === "image"
                              ? "crosshair"
                              : "default"
                            : undefined,
                      // The selection is drawn by the outline overlay below, which
                      // follows skew, perspective and warp and never tints the art.
                      outline: isCropping || PIXEL_TOOLS.includes(tool) ? "none" : undefined,
                      background: "transparent",
                    }}
                  />

                  {single === element.id &&
                    boxHandles &&
                    !crop &&
                    // Box handles cannot follow a distorted or warped shape; Free Transform can.
                    !hasDistort(element) &&
                    !hasWarp(element) &&
                    HANDLES.map((handle) => (
                      <div
                        key={handle.key}
                        role="button"
                        tabIndex={-1}
                        aria-label={tr("canvas.resizeNameKey", { name: element.name, key: handle.key })}
                        data-handle={handle.key}
                        onPointerDown={(e) => startResize(e, element, handle)}
                        className="transform-handle pointer-events-auto absolute"
                        style={{ ...handlePosition(handle), cursor: handle.cursor }}
                      />
                    ))}
                </div>
              );
            })}

            {selectedElements.length > 0 && (
              <svg
                aria-hidden="true"
                data-selection-outline=""
                className="pointer-events-none absolute left-0 top-0 overflow-visible"
                width="1"
                height="1"
              >
                {selectedElements.map((el) => {
                  const pts = outlineOf(el)
                    .map((p) => `${px(p.x)},${px(p.y)}`)
                    .join(" ");
                  return (
                    <g key={el.id}>
                      {/* A white halo under the accent line keeps it visible on any artwork. */}
                      <polygon points={pts} fill="none" stroke="#fff" strokeWidth={3} strokeOpacity={0.85} strokeLinejoin="round" />
                      <polygon points={pts} fill="none" style={{ stroke: "var(--accent)" }} strokeWidth={1.25} strokeLinejoin="round" />
                    </g>
                  );
                })}
              </svg>
            )}

            {highlighted && (
              <svg
                aria-hidden="true"
                data-find-highlight={highlighted.id}
                className="find-highlight pointer-events-none absolute left-0 top-0 overflow-visible"
                width="1"
                height="1"
              >
                {(() => {
                  const pts = outlineOf(highlighted)
                    .map((p) => `${px(p.x)},${px(p.y)}`)
                    .join(" ");
                  return (
                    // Keyed by the layer, so the pulse plays again for each one gone to.
                    <g key={highlighted.id}>
                      <polygon points={pts} fill="none" stroke="#fff" strokeWidth={6} strokeOpacity={0.9} strokeLinejoin="round" />
                      <polygon ref={highlightRef} className="find-highlight-ring" points={pts} strokeWidth={3} strokeLinejoin="round" />
                    </g>
                  );
                })()}
              </svg>
            )}

            {tool === "move" && !crop && showChrome &&
              parentFrames.map((g) =>
                g.layout ? (
                  <div
                    key={g.id}
                    data-testid="frame-outline"
                    className="pointer-events-none absolute outline-dashed outline-1 outline-[var(--accent)] opacity-70"
                    style={{ left: px(g.layout.x), top: px(g.layout.y), width: px(g.layout.width), height: px(g.layout.height) }}
                  />
                ) : null
              )}

            {selectionBox && tool === "move" && !crop && showChrome && (
              <div
                role="group"
                aria-label={tr("canvas.selectionBounds")}
                className="pointer-events-none absolute outline outline-1 outline-[var(--accent)]"
                style={{
                  left: px(selectionBox.x),
                  top: px(selectionBox.y),
                  width: px(selectionBox.width),
                  height: px(selectionBox.height),
                }}
              >
                {HANDLES.map((handle) => (
                  <div
                    key={handle.key}
                    role="button"
                    tabIndex={-1}
                    aria-label={tr("canvas.scaleSelectionKey", { key: handle.key })}
                    onPointerDown={(e) => startSelectionResize(e, handle)}
                    className="transform-handle pointer-events-auto absolute"
                    style={{ ...handlePosition(handle), cursor: handle.cursor }}
                  />
                ))}
              </div>
            )}

            {transform && (
              <TransformOverlay
                session={transform}
                preview={transformPreview}
                px={px}
                pointToMm={pointToMm}
                onChange={onTransformChange}
                interactive={tool === "move"}
              />
            )}

            {paint && (
              <canvas
                ref={paintCanvasRef}
                width={paint.pxWidth}
                height={paint.pxHeight}
                aria-hidden="true"
                className="pointer-events-none absolute"
                style={{
                  left: px(paint.rect.x),
                  top: px(paint.rect.y),
                  width: px(paint.rect.width),
                  height: px(paint.rect.height),
                  // A mask being painted previews as a darkening of what it hides.
                  ...(paint.plain
                    ? {}
                    : paint.film
                    ? { filter: `url(#${filmFilterId(paint.film.mode)})`, visibility: paint.drawn ? ("visible" as const) : ("hidden" as const) }
                    : paint.mask
                    ? { mixBlendMode: "multiply" as const, opacity: 0.6 }
                    : {
                        // The layer's mask keeps hiding what it hides while it is painted.
                        ...(paintElement ? maskStyle(paintElement.mask, paintElement.vectorMask) : {}),
                        opacity: paintElement?.opacity !== undefined ? paintElement.opacity / 100 : undefined,
                        filter:
                          [paintElement && "effects" in paintElement ? effectsToCss(paintElement.effects) : undefined, viewFilter]
                            .filter(Boolean)
                            .join(" ") || undefined,
                      }),
                }}
              />
            )}

            {showDielines && <DielineOverlay dielines={dielinesOf(design)} px={px} />}

            {smartGuides && <SmartGuidesOverlay hints={smartGuides} px={px} unit={design.unit} />}

            {pathTools.overlay(px)}

            {retouchTools.overlay(px)}

            {sliceTool.overlay(px)}

            {gradientTool.overlay(px)}

            {freeformTool.overlay(px)}

            {/* A shared project: other people's pointers and selections, and comments — over everything else. */}
            {collabLayer?.(px)}

            {annotationTools.overlay(px)}

            {!canvasCrop && (
              <SelectionOverlay
                width={px(design.width)}
                height={px(design.height)}
                labelMm={{ width: design.width, height: design.height }}
                grid={selection.grid}
                outline={selection.outline}
                draft={selDraft}
                refine={selection.refine}
                busy={selection.busy}
              />
            )}

            {cropTool.overlay(px)}

            {ROUND_CURSOR.includes(tool) && (
              <div ref={brushCursorRef} aria-hidden="true" className="brush-cursor" style={{ display: "none" }} />
            )}

            {cropElement && crop && (
              <CropOverlay
                element={cropElement}
                session={crop}
                px={px}
                onDrag={(e, handle) => startCropDrag(e, cropElement, handle)}
              />
            )}

            {marquee && (
              <div
                aria-hidden="true"
                className="pointer-events-none absolute border border-[var(--accent)] bg-[var(--accent-soft)]"
                style={{
                  left: px(marquee.x),
                  top: px(marquee.y),
                  width: px(marquee.width),
                  height: px(marquee.height),
                }}
              />
            )}

            {drawing && (
              <div
                aria-hidden="true"
                data-drawing={drawing.type}
                // A shape shows itself as it is drawn; a text area has only its frame to show.
                className={`pointer-events-none absolute ${draft ? "" : "border border-[var(--accent)]"}`}
                style={{
                  left: px(drawing.rect.x),
                  top: px(drawing.rect.y),
                  width: px(drawing.rect.width),
                  height: px(drawing.rect.height),
                }}
              >
                <span className="absolute -bottom-5 left-0 whitespace-nowrap rounded bg-[var(--accent)] px-1 text-[10px] text-[var(--accent-text)]">
                  {"rotation" in drawing.rect
                    ? tr("canvas.widthMmRotation", { width: round(drawing.rect.width, 1), rotation: round(Number(drawing.rect.rotation), 1) })
                    : tr("canvas.widthHeightMm", { width: round(drawing.rect.width, 1), height: round(drawing.rect.height, 1) })}
                </span>
              </div>
            )}
          </div>
          {compare?.before && !canvasCrop && <CompareDivider compare={compare} />}
        </div>
        </div>
      </div>

    </div>

      {marqueeReadout && <MarqueeSize readout={marqueeReadout} unit={design.unit} ppi={ppiOf(design)} />}

      {guides && (
        <RulersAndGuides
          wrapperRef={wrapperRef}
          viewportRef={viewportRef}
          surfaceRef={surfaceRef}
          scale={scale}
          width={design.width}
          height={design.height}
          unit={design.unit}
          guides={design.guides ?? []}
          preview={guides.preview}
          prefs={guides.prefs}
          editable={tool === "move" && !transform && !crop}
          onChange={guides.onChange}
          onShow={guides.onShow}
          onEdit={guides.onEdit}
          onGuideMenu={guides.onGuideMenu}
          onRulerMenu={guides.onRulerMenu}
        />
      )}

      {dropZone && <DropZone zone={dropZone} />}
    </div>
  );
};

/**
 * The highlight over the canvas while something is dragged in from outside:
 * a dashed frame round the whole work area, and what letting go would do —
 * add the image (or how many), or nothing, when the drag holds no image.
 */
const DropZone = ({ zone }: { zone: DropVerdict | { kind: "asset" } }) => {
  const reject = zone.kind === "reject";
  const title =
    zone.kind === "images"
      ? tr("canvas.dropToAddImages", { count: zone.images })
      : zone.kind === "reject"
        ? tr("canvas.onlyImagesCanBeDropped")
        : zone.kind === "asset"
          ? tr("canvas.dropToPlaceImageOnThe")
          : tr("canvas.dropToAddToTheLabel");
  const detail =
    zone.kind === "images" && zone.skipped > 0
      ? tr("canvas.otherFilesWillBeSkipped", { count: zone.skipped })
      : reject
        ? tr("canvas.imageFormatsTaken")
        : null;
  return (
    <div
      aria-hidden="true"
      data-drop-zone={zone.kind}
      className={`drop-zone pointer-events-none absolute inset-3 z-40 flex items-center justify-center rounded-[var(--radius)] border-2 border-dashed ${
        reject ? "border-[var(--danger)] bg-[var(--danger-soft)]" : "border-[var(--accent)] bg-[var(--accent-soft)]"
      }`}
    >
      <div className={`flex max-w-[80%] flex-col items-center gap-1 rounded-[var(--radius)] border bg-[var(--surface)] px-4 py-3 text-center shadow-xl ${reject ? "border-[var(--danger)]" : "border-[var(--accent)]"}`}>
        <span className={`flex items-center gap-2 text-[13px] font-semibold ${reject ? "text-[var(--danger)]" : "text-[var(--text)]"}`}>
          <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" focusable="false">
            {reject ? (
              <>
                <circle cx="8" cy="8" r="6.25" />
                <path d="M3.6 3.6l8.8 8.8" />
              </>
            ) : (
              <>
                <path d="M8 2v8M4.8 6.9L8 10.1l3.2-3.2" />
                <path d="M2.5 11.5v2h11v-2" />
              </>
            )}
          </svg>
          {title}
        </span>
        {detail && <span className="text-[11px] text-[var(--text-dim)]">{detail}</span>}
      </div>
    </div>
  );
};

/** The crop UI: the whole image ghosted, the kept region bright, 8 handles. */
const CropOverlay = ({
  element,
  session,
  px,
  onDrag,
}: {
  element: ImageElement;
  session: CropSession;
  px: (mm: number) => number;
  onDrag: (event: React.PointerEvent, handle: Handle | null) => void;
}) => {
  const frame = fullFrame(element);
  const rect = cropRect(frame, session.crop);
  const uncropped = { ...element, crop: undefined };
  const handles = session.ratio ? HANDLES.filter((h) => h.hx !== 0 && h.hy !== 0) : HANDLES;

  return (
    <>
      {/* Everything outside the crop, dimmed. */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute overflow-hidden"
        style={{ left: px(frame.x), top: px(frame.y), width: px(frame.width), height: px(frame.height) }}
      >
        <img src={element.src} alt="" style={{ ...imageContentStyle(uncropped), opacity: 0.35 }} />
        <div className="absolute inset-0 border border-dashed border-white/60" />
      </div>

      {/* The kept region, at full brightness. */}
      <div
        role="group"
        aria-label={tr("canvas.cropName", { name: element.name })}
        className="crop-box absolute overflow-visible"
        style={{
          left: px(rect.x),
          top: px(rect.y),
          width: px(rect.width),
          height: px(rect.height),
          cursor: "move",
        }}
        onPointerDown={(e) => onDrag(e, null)}
      >
        <div className="pointer-events-none absolute inset-0 overflow-hidden">
          <div
            className="absolute"
            style={{
              left: px(frame.x - rect.x),
              top: px(frame.y - rect.y),
              width: px(frame.width),
              height: px(frame.height),
            }}
          >
            <img src={element.src} alt="" style={imageContentStyle(uncropped)} />
          </div>
          {/* Rule-of-thirds guides. */}
          <div className="crop-thirds absolute inset-0" />
        </div>
        {handles.map((handle) => (
          <div
            key={handle.key}
            role="button"
            tabIndex={-1}
            aria-label={tr("canvas.cropHandleKey", { key: handle.key })}
            onPointerDown={(e) => onDrag(e, handle)}
            className="crop-handle absolute"
            style={{ ...handlePosition(handle), cursor: handle.cursor }}
          />
        ))}
      </div>
    </>
  );
};

export default Canvas;
