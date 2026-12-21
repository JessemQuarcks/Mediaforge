import { useId, useState } from "react";
import type { ReactNode } from "react";
import type { BorderStyle, FreeformMode, LabelElement, NumberElement, ShapeElement, ShapeKind, TextAlign, TextElement, Typography, Unit, PathOp } from "../types";
import { MAX_MESH_LINES, MAX_SPREAD, MIN_SPREAD } from "../lib/freeform/model";
import type { ToolId } from "../lib/tools";
import { toolById } from "../lib/tools";
import { toolShortcut, useKeymap } from "../lib/shortcuts";
import { presetsOf, useLibrary } from "../lib/presets/library";
import type { MoveToolPrefs, OptionsBarOverflow, SelectToolDefaults, ToolDefaults } from "../lib/workspace";
import { OverflowStrip } from "./OverflowStrip";
import ZoomField from "./ZoomField";
import { ZOOM_PRESETS } from "../lib/zoom";
import TransformOptions from "./TransformOptions";
import type { TransformOptionsProps } from "./TransformOptions";
import type { SelectionMode } from "../lib/selection/mask";
import type { CategoryId } from "../lib/properties";
import { FONT_WEIGHTS } from "../lib/fonts";
import { CROP_RATIOS, isCropped } from "../lib/imageEdit";
import { SYMBOLOGIES, symbologyDef } from "../lib/barcode";
import type { CropToolSettings } from "../lib/crop/canvasCrop";
import { CANVAS_CROP_RATIOS, MAX_STRAIGHTEN } from "../lib/crop/canvasCrop";
import { fromMm, round } from "../lib/units";
import type { Annotations } from "../types";
import type { AnnotationKind, AnnotationRef } from "../lib/annotations/model";
import { formatAngle, formatLength, measureReadout } from "../lib/annotations/model";
import {
  BarDivider,
  Button,
  InlineColor,
  InlineNumber,
  InlineSelect,
  Toggle,
  ToolButton,
} from "./controls";
import AlignControls from "./AlignControls";
import type { AlignControlsProps } from "./AlignControls";
import { Icon } from "./icons";
import { linkedSize } from "../lib/geometry";
import { MAX_SIZE_MM } from "../lib/storage";
import type { CropSession } from "./Canvas";
import { SHAPE_ICONS, SHAPE_TOOLS, SHAPES, shapeDef, shapeToolFor } from "../lib/shapes";
import { COMBINE_OPS } from "../lib/paths/combineShapes";
import type { IconName } from "./icons";
import type { BrushSettings } from "../lib/brush";
import { BLEND_MODES, BRUSH_MAX, BRUSH_MIN, BRUSH_PRESETS } from "../lib/brush";
import { MenuList } from "./Menu";
import PathOptions from "./PathOptions";
import SliceOptions from "./SliceOptions";
import type { SliceOptionsProps } from "./SliceOptions";
import { CloneOptions, DodgeBurnOptions, HealOptions, ProtectTonesToggle, SpongeOptions, VibranceToggle } from "./RetouchOptions";
import type { PathOptionsProps } from "./PathOptions";
import type { FillSettings } from "../lib/fill/settings";
import { FILL_BLEND_MODES, PATTERN_SCRIPTS } from "../lib/fill/settings";
import type { CustomPattern } from "../lib/fill/patterns";
import { pickCustomPattern } from "../lib/fill/patterns";
import { gradientStripStyle, PATTERNS } from "../lib/gradients";
import type { GradientToolSettings } from "../lib/gradient/settings";
import { GRADIENT_STYLES } from "../lib/gradient/settings";
import type { GradientBinding } from "./GradientWindow";
import { tr } from "../i18n";
import { numberText } from "../i18n/format";


/** A named figure in a tool's readout. */
const Readout = ({ label, value }: { label: string; value: string }) => (
  <span>
    <span className="text-[var(--text-faint)]">{label}</span> <span className="font-medium text-[var(--text)]">{value}</span>
  </span>
);

export interface OptionsBarProps {
  tool: ToolId;
  selected: LabelElement | null;
  selectedCount: number;
  fontOptions: { label: string; value: string }[];
  toolDefaults: ToolDefaults;
  onToolDefaults: <K extends keyof ToolDefaults>(tool: K, patch: Partial<ToolDefaults[K]>) => void;
  onElementChange: (id: string, patch: Partial<LabelElement>) => void;
  onOpenProperties: (category: CategoryId) => void;
  align: Omit<AlignControlsProps, "count" | "layout">;
  zoom: {
    scale: number;
    isFit: boolean;
    zoomOut: boolean;
    onZoomOutChange: (out: boolean) => void;
    onFit: () => void;
    onActual: () => void;
    onStep: (direction: 1 | -1) => void;
    /** Zoom to an exact scale (1 = 100%). */
    onZoom: (scale: number) => void;
  };
  crop: {
    session: CropSession | null;
    ratioKey: string;
    onRatio: (key: string) => void;
    onApply: () => void;
    onCancel: () => void;
    onReset: () => void;
    onClear: () => void;
    /** Crop the selected image layer instead of the canvas. */
    onLayer: () => void;
    /** The crop of the canvas itself: what the tool does unless an image layer is being cropped. */
    canvas: {
      settings: CropToolSettings;
      onSettings: (patch: Partial<CropToolSettings>) => void;
      /** The crop box, label mm, and how far the picture is straightened. */
      box: { width: number; height: number };
      angle: number;
      unit: Unit;
      changed: boolean;
      busy: boolean;
      straighten: boolean;
      onStraighten: (on: boolean) => void;
      onAngle: (angle: number) => void;
      onReset: () => void;
      onApply: () => void;
      /** Layers reach past the label's edges. */
      hidden: boolean;
      onRevealAll: () => void;
    };
  };
  /** The Measure, Count and Note tools. Optional: without it they show nothing. */
  annotations?: {
    data: Annotations;
    selected: AnnotationRef | null;
    unit: Unit;
    onRemove: (ref: AnnotationRef) => void;
    onClear: (kind: AnnotationKind) => void;
  };
  /** Move tool options. */
  moveTool: MoveToolPrefs;
  onMoveTool: (patch: Partial<MoveToolPrefs>) => void;
  /** Start Free Transform on the selection (Ctrl+T). */
  onFreeTransform: () => void;
  /** While Free Transform runs, the bar shows its options instead. */
  transform: TransformOptionsProps | null;
  onShowBrushPanel: () => void;
  /** Open the Character panel (character and paragraph settings). */
  onShowCharacterPanel: () => void;
  /** Show the selected type layer's Warp controls. */
  onWarpText?: () => void;
  select: {
    hasSelection: boolean;
    busy: string | null;
    /** AI selection is available (server up with a model). */
    canSubject: boolean;
    canSegment: boolean;
    onSelectSubject: () => void;
    onSelectAndMask: () => void;
    onDeselect: () => void;
  };
  view: {
    grid: boolean;
    snap: boolean;
    onGrid: (on: boolean) => void;
    onSnap: (on: boolean) => void;
  };
  /** The Pen tools' and path selection tools' options (everything but the tool itself). */
  paths?: Omit<PathOptionsProps, "tool">;
  /** The Slice tool's options. */
  slices?: SliceOptionsProps;
  /** Shape layers in the selection: combining them into one outline, and to and from selections. */
  shapeOps?: ShapeOpsProps;
  /** The Paint Bucket: patterns defined so far, Edit ▸ Fill…, and whether a fill is running. */
  fill?: { patterns: CustomPattern[]; busy: string | null; onOpenDialog: () => void };
  /** The Gradient tool: what its options edit (the tool's gradient, or the selected gradient fill layer's), and the way into the Gradient window. */
  gradient?: { binding: GradientBinding; onOpen: () => void };
  /** The Freeform Gradient tool: the selected freeform gradient (if any), its picked point or node, and the edits the bar makes to them. */
  freeform?: OptionsBarFreeform;
  /** When the options don't fit one row: wrap (the default) or scroll sideways. */
  overflow?: OptionsBarOverflow;
  /** Right-click on the bar's background. */
  onBarMenu?: (event: React.MouseEvent) => void;
  /** The extension tool that is picked: its name, and its options as the extension describes them. */
  extensionTool?: { name: string; options: React.ReactNode } | null;
}

export interface OptionsBarFreeform {
  /** The selected freeform gradient's name; null when the bar sets up the next one. */
  layerName: string | null;
  mode: FreeformMode;
  onMode: (mode: FreeformMode) => void;
  /** The picked point's or node's colour; null with nothing picked. */
  color: string | null;
  onColor: (color: string) => void;
  /** The picked point's spread (fraction of the diagonal); null unless a point is picked. */
  spread: number | null;
  onSpread: (spread: number) => void;
  /** The mesh's cells: the selected layer's, or a new one's. */
  mesh: { columns: number; rows: number };
  onMesh: (columns: number, rows: number) => void;
}

export interface ShapeOpsProps {
  /** Selected shape layers that enclose an area. */
  combinable: number;
  /** The one selected shape is several components that can be merged into one outline. */
  mergeable: boolean;
  /** Selected shape layers of any kind. */
  shapes: number;
  hasSelection: boolean;
  onCombine: (op: PathOp) => void;
  onMerge: () => void;
  onToSelection: () => void;
  onFromSelection: () => void;
}

/** What the Shape tool is called while it draws this: its own tool's name, or the custom shape's. */
const shapeToolLabel = (kind: ShapeKind, radius: number) => SHAPE_TOOLS.find((t) => t.id === shapeToolFor(kind, radius))?.label ?? shapeDef(kind).label;

const COMBINE_ICONS: Record<PathOp, IconName> = { combine: "shapeUnite", subtract: "shapeSubtract", intersect: "shapeIntersect", exclude: "shapeExclude" };

/**
 * What the vector tools offer for the shape layers selected: combine two or
 * more into one outline, merge one layer's components, and turn shapes into
 * a selection or the selection into a shape.
 */
const ShapeOps = ({ ops }: { ops: ShapeOpsProps }) => {
  const many = ops.combinable >= 2;
  if (!many && !ops.mergeable && !ops.shapes && !ops.hasSelection) return null;
  return (
    <>
      {(many || ops.mergeable) && (
        <>
          <BarDivider />
          <span role="group" aria-label={tr("common.combineShapes")} className="flex shrink-0 items-center gap-0.5">
            <span className="pr-0.5 text-[11px] text-[var(--text-faint)]">{many ? tr("optionsBar.combineCombinable", { combinable: ops.combinable }) : tr("optionsBar.components")}</span>
            {many &&
              COMBINE_OPS.map((o) => (
                <ToolButton key={o.op} size="sm" title={`${o.label}: ${o.hint}`} onClick={() => ops.onCombine(o.op)}>
                  <Icon name={COMBINE_ICONS[o.op]} size={14} />
                </ToolButton>
              ))}
            {!many && ops.mergeable && (
              <Button onClick={ops.onMerge} title={tr("optionsBar.mergeThisLayersComponentsWithTheir")}>
                {tr("optionsBar.mergeComponents")}
              </Button>
            )}
          </span>
        </>
      )}
      {(ops.shapes > 0 || ops.hasSelection) && (
        <>
          <BarDivider />
          <Button onClick={ops.onToSelection} disabled={!ops.shapes} title={tr("optionsBar.loadTheSelectedShapeLayersArea")}>
            {tr("optionsBar.toSelection")}
          </Button>
          <Button onClick={ops.onFromSelection} disabled={!ops.hasSelection} title={tr("optionsBar.traceTheSelectionAsANew")}>
            {tr("optionsBar.fromSelection")}
          </Button>
        </>
      )}
    </>
  );
};

const InlineText = ({
  label,
  value,
  onChange,
  width = "4rem",
}: {
  label: string;
  value: string;
  onChange: (v: string) => void;
  width?: string;
}) => {
  const id = useId();
  return (
    <span className="flex items-center gap-1.5">
      <label htmlFor={id} className="text-[11px] text-[var(--text-faint)]">
        {label}
      </label>
      <input
        id={id}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        className="h-6 rounded-[5px] border border-[var(--border)] bg-[var(--surface-2)] px-1.5 text-[11px] text-[var(--text)] hover:border-[var(--border-strong)] focus:border-[var(--accent)] focus:outline-none"
        style={{ width }}
      />
    </span>
  );
};

const ALIGN_BUTTONS: { value: TextAlign; icon: "alignLeft" | "alignHCenter" | "alignRight"; label: string }[] = [
  { value: "left", icon: "alignLeft", get label() { return tr("optionsBar.alignTextLeft"); } },
  { value: "center", icon: "alignHCenter", get label() { return tr("optionsBar.centreText"); } },
  { value: "right", icon: "alignRight", get label() { return tr("optionsBar.alignTextRight"); } },
];

/** Who the options bar is editing: the selected layer, or the tool's defaults. */
const Target = ({ name }: { name: string | null }) => (
  <span
    className="max-w-[10rem] truncate rounded-[4px] bg-[var(--surface-2)] px-1.5 py-0.5 text-[10.5px] text-[var(--text-faint)]"
    title={name ? tr("optionsBar.editingName", { name }) : tr("optionsBar.settingsForNewLayers")}
  >
    {name ? tr("optionsBar.editingName2", { name }) : tr("optionsBar.newLayers")}
  </span>
);

const MoreButton = ({
  onClick,
  label = tr("optionsBar.more"),
  title = tr("optionsBar.openEverySettingInTheProperties"),
}: {
  onClick: () => void;
  label?: string;
  title?: string;
}) => (
  <Button variant="ghost" onClick={onClick} title={title}>
    <Icon name="sliders" size={12} /> {label}
  </Button>
);

/**
 * The tool options bar. It only ever shows what the active tool needs; the
 * rest lives in Properties (via "More…") or the right-click menu.
 */
const OptionsBar = ({
  tool,
  selected,
  selectedCount,
  fontOptions,
  toolDefaults,
  onToolDefaults,
  onElementChange,
  onOpenProperties,
  align,
  zoom,
  crop,
  annotations,
  view,
  moveTool,
  onMoveTool,
  onFreeTransform,
  transform,
  onShowBrushPanel,
  onShowCharacterPanel,
  onWarpText,
  select,
  paths,
  slices,
  shapeOps,
  fill,
  gradient,
  freeform,
  overflow = "wrap",
  onBarMenu,
  extensionTool,
}: OptionsBarProps) => {
  const def = toolById(tool);
  const toolKey = toolShortcut(tool, useKeymap());
  const savedBrushes = presetsOf(useLibrary(), "brush");
  const [shapeMenu, setShapeMenu] = useState(false);
  const [presetMenu, setPresetMenu] = useState(false);
  const brush = toolDefaults.brush;
  const setBrush = (patch: Partial<BrushSettings>) => onToolDefaults("brush", patch);
  const fillSettings = toolDefaults.fill;
  const setFill = (patch: Partial<FillSettings>) => onToolDefaults("fill", patch);
  const setBucket = (patch: Partial<FillSettings["bucket"]>) => setFill({ bucket: { ...fillSettings.bucket, ...patch } });
  const sel = toolDefaults.select;
  const setSel = (patch: Partial<SelectToolDefaults>) => onToolDefaults("select", patch);

  /** New / Add / Subtract / Intersect, with Photoshop's modifier keys in the tooltips. */
  const modeButtons = (
    <span role="group" aria-label={tr("optionsBar.selectionMode")} className="flex items-center gap-0.5">
      {(
        [
          ["new", "▢", tr("optionsBar.newSelection")],
          ["add", "+", tr("optionsBar.addToSelectionHoldShift")],
          ["subtract", "−", tr("optionsBar.subtractFromSelectionHoldAlt")],
          ["intersect", "∩", tr("optionsBar.intersectWithSelectionHoldShiftAlt")],
        ] as [SelectionMode, string, string][]
      ).map(([mode, glyph, title]) => (
        <ToolButton key={mode} size="sm" title={title} pressed={sel.mode === mode} onClick={() => setSel({ mode })}>
          <span aria-hidden="true" className="text-[13px] font-semibold leading-none">
            {glyph}
          </span>
        </ToolButton>
      ))}
    </span>
  );

  const sampleAll = (
    <Toggle label={tr("common.sampleAllLayers")} checked={sel.sampleAll} onChange={(sampleAll) => setSel({ sampleAll })} />
  );

  /** Select subject + Select and Mask, at the end of every selection tool's bar. */
  const selectionActions = (
    <>
      <BarDivider />
      <Button
        onClick={select.onSelectSubject}
        disabled={!!select.busy}
        title={select.canSubject ? tr("optionsBar.aiSelectTheMainSubjectSelect") : tr("optionsBar.selectTheMainSubjectBuiltIn")}
      >
        <Icon name="subject" size={12} /> {tr("common.selectSubject")}
      </Button>
      <Button onClick={select.onSelectAndMask} disabled={!select.hasSelection} title={tr("optionsBar.refineEdgesHairAndFeatheringCtrl")}>
        <Icon name="refine" size={12} /> {tr("common.selectAndMask")}
      </Button>
      {select.busy && (
        <span role="status" className="flex items-center gap-1 text-[11px] text-[var(--text-dim)]">
          <span aria-hidden="true" className="ai-spinner" /> {select.busy}…
        </span>
      )}
    </>
  );

  const content = (): ReactNode => {
    switch (tool) {
      case "move":
        return (
          <>
            <span title={tr("optionsBar.onClickingTheCanvasSelectsLayer")}>
              <Toggle label={tr("optionsBar.autoSelect")} checked={moveTool.autoSelect} onChange={(autoSelect) => onMoveTool({ autoSelect })} />
            </span>
            <span
              role="group"
              aria-label={tr("optionsBar.autoSelectTarget")}
              className={`flex h-6 gap-0.5 rounded-[5px] border border-[var(--border)] bg-[var(--surface-2)] p-0.5 ${
                moveTool.autoSelect ? "" : "opacity-40"
              }`}
            >
              {(["layer", "group"] as const).map((m) => (
                <button
                  key={m}
                  type="button"
                  aria-pressed={moveTool.autoSelectTarget === m}
                  disabled={!moveTool.autoSelect}
                  title={m === "layer" ? tr("optionsBar.clicksSelectTheLayerItself") : tr("optionsBar.clicksSelectTheLayersWholeGroup")}
                  onClick={() => onMoveTool({ autoSelectTarget: m })}
                  className={`rounded-[4px] px-1.5 text-[10.5px] font-medium capitalize disabled:cursor-not-allowed ${
                    moveTool.autoSelectTarget === m
                      ? "bg-[var(--accent)] text-[var(--accent-text)]"
                      : "text-[var(--text-dim)] hover:text-[var(--text)]"
                  }`}
                >
                  {m === "layer" ? tr("optionsBar.layer") : tr("optionsBar.group")}
                </button>
              ))}
            </span>
            <BarDivider />
            <span title={tr("optionsBar.outlineAndHandlesAroundTheSelected")}>
              <Toggle
                label={tr("optionsBar.showTransformControls")}
                checked={moveTool.showTransformControls}
                onChange={(showTransformControls) => onMoveTool({ showTransformControls })}
              />
            </span>
            <Button
              variant="ghost"
              onClick={onFreeTransform}
              disabled={selectedCount === 0}
              title={tr("optionsBar.scaleRotateSkewDistortPerspectiveAnd")}
            >
              {tr("optionsBar.freeTransform")}
            </Button>
            <BarDivider />
            <AlignControls {...align} count={selectedCount} />
            {selected && selectedCount === 1 && (
              <>
                <BarDivider />
                <MoreButton
                  label={tr("optionsBar.properties")}
                  onClick={() => onOpenProperties(selected.type === "text" ? "text" : "layer")}
                />
              </>
            )}
          </>
        );

      case "hand":
      case "zoom": {
        return (
          <>
            {tool === "zoom" && (
              <>
                <ToolButton size="sm" title={tr("optionsBar.zoomInClick")} pressed={!zoom.zoomOut} onClick={() => zoom.onZoomOutChange(false)}>
                  <Icon name="zoom" />
                </ToolButton>
                <ToolButton size="sm" title={tr("optionsBar.zoomOutAltClick")} pressed={zoom.zoomOut} onClick={() => zoom.onZoomOutChange(true)}>
                  <Icon name="zoomOut" />
                </ToolButton>
                <BarDivider />
              </>
            )}
            <ToolButton size="sm" title={tr("common.zoomOut")} helpId="action:view.zoomOut" onClick={() => zoom.onStep(-1)}>
              <Icon name="zoomOut" />
            </ToolButton>
            <ZoomField
              scale={zoom.scale}
              onZoom={zoom.onZoom}
              onStep={zoom.onStep}
              label={tr("optionsBar.zoomPercentage")}
              className="!h-6 border-[var(--border)] bg-[var(--surface-2)]"
            />
            <ToolButton size="sm" title={tr("common.zoomIn")} helpId="action:view.zoomIn" onClick={() => zoom.onStep(1)}>
              <Icon name="zoom" />
            </ToolButton>
            <BarDivider />
            <Button variant={zoom.isFit ? "primary" : "default"} onClick={zoom.onFit} helpId="action:view.fit">
              {tr("optionsBar.fitScreen")}
            </Button>
            {ZOOM_PRESETS.map((pct) => {
              const on = !zoom.isFit && Math.round(zoom.scale * 100) === pct;
              return (
                <Button
                  key={pct}
                  variant={on ? "primary" : "default"}
                  onClick={pct === 100 ? zoom.onActual : () => zoom.onZoom(pct / 100)}
                  title={pct === 100 ? tr("optionsBar.actualSizeCtrl1") : tr("optionsBar.zoomToPct", { pct })}
                >
                  {pct}%
                </Button>
              );
            })}
          </>
        );
      }

      case "text": {
        const el = selected?.type === "text" ? (selected as TextElement) : null;
        const t = el ? el.typography : toolDefaults.text;
        const set = (patch: Partial<Typography>) =>
          el
            ? onElementChange(el.id, { typography: { ...el.typography, ...patch } } as Partial<LabelElement>)
            : onToolDefaults("text", patch as Partial<ToolDefaults["text"]>);
        // Tool defaults may leave the less-used settings unset.
        return (
          <>
            <Target name={el?.name ?? null} />
            <InlineSelect
              label={tr("optionsBar.font")}
              hideLabel
              width="9.5rem"
              value={t.fontFamily}
              options={
                fontOptions.some((o) => o.value === t.fontFamily)
                  ? fontOptions
                  : [{ label: tr("optionsBar.customFont"), value: t.fontFamily }, ...fontOptions]
              }
              onChange={(fontFamily) => set({ fontFamily })}
            />
            <InlineSelect
              label={tr("optionsBar.weight")}
              hideLabel
              width="6.5rem"
              value={t.fontWeight}
              options={FONT_WEIGHTS}
              onChange={(fontWeight) => set({ fontWeight })}
            />
            <InlineNumber
              label={tr("common.size")}
              suffix="pt"
              value={t.fontSize}
              min={0.5}
              max={400}
              step={0.5}
              onChange={(fontSize) => set({ fontSize })}
            />
            <InlineColor label={tr("common.colour")} value={t.color} onChange={(color) => set({ color })} />
            <BarDivider />
            {ALIGN_BUTTONS.map((b) => (
              <ToolButton
                key={b.value}
                size="sm"
                title={b.label}
                pressed={t.align === b.value}
                onClick={() => set({ align: b.value })}
              >
                <Icon name={b.icon} />
              </ToolButton>
            ))}
            <BarDivider />
            <MoreButton
              label={tr("optionsBar.character")}
              title={tr("optionsBar.openTheCharacterPanelSpacingStyles")}
              onClick={onShowCharacterPanel}
            />
            {el && !el.textPath && onWarpText && (
              <Button variant="ghost" onClick={onWarpText} title={tr("optionsBar.warpTextTitle")}>
                <Icon name="warpText" size={12} /> {tr("optionsBar.warpText")}
              </Button>
            )}
          </>
        );
      }

      case "barcode": {
        const kind = toolDefaults.barcode.symbology;
        return (
          <>
            <InlineSelect
              label={tr("common.kind")}
              width="7rem"
              value={kind}
              options={SYMBOLOGIES.map((s) => ({ label: s.label, value: s.id }))}
              onChange={(symbology) => onToolDefaults("barcode", { symbology })}
            />
            <span className="text-[11px] text-[var(--text-dim)]">
              {tr("optionsBar.clickTheLabelToDropA", { label: symbologyDef(kind).label })}
            </span>
          </>
        );
      }

      case "number": {
        const el = selected?.type === "number" ? (selected as NumberElement) : null;
        const d = toolDefaults.number;
        const prefix = el ? el.prefix : d.prefix;
        const padTo = el ? el.padTo : d.padTo;
        const fontSize = el ? el.typography.fontSize : d.fontSize;
        const color = el ? el.typography.color : d.color;
        return (
          <>
            <Target name={el?.name ?? null} />
            <InlineText
              label={tr("common.prefix")}
              value={prefix}
              onChange={(v) =>
                el ? onElementChange(el.id, { prefix: v.slice(0, 40) }) : onToolDefaults("number", { prefix: v.slice(0, 40) })
              }
            />
            <InlineNumber
              label={tr("optionsBar.digits")}
              value={padTo}
              min={0}
              max={12}
              integer
              onChange={(v) => (el ? onElementChange(el.id, { padTo: v }) : onToolDefaults("number", { padTo: v }))}
            />
            <InlineNumber
              label={tr("common.size")}
              suffix="pt"
              value={fontSize}
              min={0.5}
              max={400}
              step={0.5}
              onChange={(v) =>
                el
                  ? onElementChange(el.id, { typography: { ...el.typography, fontSize: v } } as Partial<LabelElement>)
                  : onToolDefaults("number", { fontSize: v })
              }
            />
            <InlineColor
              label={tr("common.colour")}
              value={color}
              onChange={(v) =>
                el
                  ? onElementChange(el.id, { typography: { ...el.typography, color: v } } as Partial<LabelElement>)
                  : onToolDefaults("number", { color: v })
              }
            />
            {el && (
              <>
                <BarDivider />
                <MoreButton onClick={() => onOpenProperties("numbering")} />
              </>
            )}
          </>
        );
      }

      case "shape": {
        const el = selected?.type === "shape" ? (selected as ShapeElement) : null;
        const fill = el ? el.fill : toolDefaults.shape.fill;
        const border = el ? el.border : toolDefaults.shape.border;
        const setBorder = (patch: Partial<ShapeElement["border"]>) =>
          el
            ? onElementChange(el.id, { border: { ...el.border, ...patch } } as Partial<LabelElement>)
            : onToolDefaults("shape", { border: { ...toolDefaults.shape.border, ...patch } });
        const kind: ShapeKind = el ? el.shape ?? "rectangle" : toolDefaults.shape.kind;
        const setKind = (k: ShapeKind) =>
          el ? onElementChange(el.id, { shape: k } as Partial<LabelElement>) : onToolDefaults("shape", { kind: k });
        const sides = el ? el.sides ?? (kind === "star" ? 5 : 6) : toolDefaults.shape.sides;
        const setFill = (v: string) => (el ? onElementChange(el.id, { fill: v }) : onToolDefaults("shape", { fill: v }));
        return (
          <>
            <Target name={el?.name ?? null} />
            <span className="relative">
              <Button onClick={() => setShapeMenu((m) => !m)} title={tr("optionsBar.chooseAShapeShiftUCycles")}>
                <Icon name={SHAPE_ICONS[kind]} size={13} /> {shapeDef(kind).label} ▾
              </Button>
              {shapeMenu && (
                <>
                  <div className="fixed inset-0 z-40" aria-hidden="true" onClick={() => setShapeMenu(false)} />
                  <div className="absolute left-0 top-full z-50 mt-1">
                    <MenuList
                      label={tr("common.shapes")}
                      onClose={() => setShapeMenu(false)}
                      items={SHAPES.map((sh) => ({
                        label: sh.label,
                        checked: sh.kind === kind,
                        onSelect: () => setKind(sh.kind),
                      }))}
                    />
                  </div>
                </>
              )}
            </span>
            {(kind === "polygon" || kind === "star") && (
              <InlineNumber
                label={kind === "star" ? tr("optionsBar.points") : tr("optionsBar.sides")}
                value={sides}
                min={3}
                max={64}
                integer
                onChange={(v) =>
                  el ? onElementChange(el.id, { sides: v } as Partial<LabelElement>) : onToolDefaults("shape", { sides: v })
                }
              />
            )}
            <BarDivider />
            <Toggle label={tr("optionsBar.noFill")} checked={fill === "none"} onChange={(on) => setFill(on ? "none" : "#e5e7eb")} />
            {fill !== "none" && <InlineColor label={tr("common.fill")} value={fill} onChange={setFill} />}
            <BarDivider />
            <InlineSelect<BorderStyle>
              label={tr("common.stroke")}
              width="5.5rem"
              value={border.style}
              options={[
                { label: tr("common.none"), value: "none" },
                { label: tr("common.solid"), value: "solid" },
                { label: tr("common.dashed"), value: "dashed" },
                { label: tr("common.dotted"), value: "dotted" },
                { label: tr("common.double"), value: "double" },
              ]}
              onChange={(style) => setBorder({ style, width: style !== "none" && border.width <= 0 ? 0.3 : border.width })}
            />
            {border.style !== "none" && (
              <>
                <InlineNumber
                  label={tr("common.width")}
                  suffix="mm"
                  value={border.width}
                  min={0}
                  max={100}
                  step={0.1}
                  onChange={(width) => setBorder({ width })}
                />
                <InlineColor label={tr("common.strokeColour")} value={border.color} onChange={(color) => setBorder({ color })} />
              </>
            )}
            <InlineNumber
              label={tr("optionsBar.corners")}
              suffix="mm"
              value={border.radius}
              min={0}
              max={500}
              step={0.5}
              onChange={(radius) => setBorder({ radius })}
            />
            {el && (
              <>
                <BarDivider />
                <InlineNumber
                  label="W"
                  suffix="mm"
                  value={Math.round(el.width * 100) / 100}
                  min={0.1}
                  max={MAX_SIZE_MM}
                  step={0.5}
                  onChange={(width) => onElementChange(el.id, linkedSize(el, { width }, MAX_SIZE_MM))}
                />
                <ToolButton
                  size="sm"
                  title={
                    el.lockAspect
                      ? tr("optionsBar.widthAndHeightAreLinkedThey")
                      : tr("optionsBar.linkWidthAndHeightSoThey")
                  }
                  pressed={!!el.lockAspect}
                  onClick={() => onElementChange(el.id, { lockAspect: el.lockAspect ? undefined : true })}
                >
                  <Icon name="link" size={13} />
                </ToolButton>
                <InlineNumber
                  label="H"
                  suffix="mm"
                  value={Math.round(el.height * 100) / 100}
                  min={0.1}
                  max={MAX_SIZE_MM}
                  step={0.5}
                  onChange={(height) => onElementChange(el.id, linkedSize(el, { height }, MAX_SIZE_MM))}
                />
                <BarDivider />
                <MoreButton onClick={() => onOpenProperties("fill")} />
              </>
            )}
          </>
        );
      }

      case "brush":
      case "eraser":
      case "clone-stamp":
      case "spot-heal":
      case "dodge":
      case "burn":
      case "sponge": {
        const toning = tool === "dodge" || tool === "burn" || tool === "sponge";
        const retouching = tool === "clone-stamp" || tool === "spot-heal" || toning;
        const setTone = (patch: object) => {
          if (tool === "dodge" || tool === "burn" || tool === "sponge") onToolDefaults("toning", { [tool]: { ...toolDefaults.toning[tool], ...patch } });
        };
        return (
          <>
            <span className="relative">
              <Button onClick={() => setPresetMenu((m) => !m)} title={tr("optionsBar.brushPresets")}>
                <span
                  aria-hidden="true"
                  className="inline-block rounded-full border border-[var(--border-strong)]"
                  style={{
                    width: 12,
                    height: 12 * (brush.roundness / 100),
                    background: `radial-gradient(circle, ${tool === "brush" ? brush.color : "#888"} ${brush.hardness * 0.7}%, transparent 72%)`,
                  }}
                />
                {tr("optionsBar.presets")}
              </Button>
              {presetMenu && (
                <>
                  <div className="fixed inset-0 z-40" aria-hidden="true" onClick={() => setPresetMenu(false)} />
                  <div className="absolute left-0 top-full z-50 mt-1">
                    <MenuList
                      label={tr("optionsBar.brushPresets")}
                      onClose={() => setPresetMenu(false)}
                      items={[
                        ...BRUSH_PRESETS.map((p) => ({ label: p.label, onSelect: () => setBrush(p.settings) })),
                        // The user's own, from the preset library.
                        ...(savedBrushes.length ? [{ kind: "separator" as const }] : []),
                        ...savedBrushes.map((p) => ({ label: p.name, onSelect: () => setBrush(p.data) })),
                      ]}
                    />
                  </div>
                </>
              )}
            </span>
            <InlineNumber label={tr("common.size")} suffix="px" value={brush.size} min={BRUSH_MIN} max={BRUSH_MAX} integer onChange={(size) => setBrush({ size })} />
            <InlineNumber label={tr("common.hardness")} suffix="%" value={brush.hardness} min={0} max={100} integer onChange={(hardness) => setBrush({ hardness })} />
            <BarDivider />
            {tool === "brush" && (
              <InlineSelect
                label={tr("common.mode")}
                width="7rem"
                value={brush.blendMode}
                options={BLEND_MODES}
                onChange={(blendMode) => setBrush({ blendMode })}
              />
            )}
            {tool === "spot-heal" && <HealOptions heal={toolDefaults.heal} onChange={(patch) => onToolDefaults("heal", patch)} />}
            {tool === "clone-stamp" && (
              <InlineSelect
                label={tr("common.mode")}
                width="7rem"
                value={toolDefaults.clone.mode}
                options={BLEND_MODES}
                onChange={(mode) => onToolDefaults("clone", { mode })}
              />
            )}
            {(tool === "dodge" || tool === "burn") && <DodgeBurnOptions settings={toolDefaults.toning[tool]} onChange={setTone} />}
            {tool === "sponge" && <SpongeOptions settings={toolDefaults.toning.sponge} onChange={setTone} />}
            {tool === "spot-heal" && <BarDivider />}
            {/* The toning tools' Exposure or Strength takes the place of Opacity. */}
            {!toning && <InlineNumber label={tr("common.opacity")} suffix="%" value={brush.opacity} min={1} max={100} integer onChange={(opacity) => setBrush({ opacity })} />}
            <InlineNumber label={tr("common.flow")} suffix="%" value={brush.flow} min={1} max={100} integer onChange={(flow) => setBrush({ flow })} />
            <ToolButton size="sm" title={tr("optionsBar.airbrushBuildUp")} pressed={brush.airbrush} onClick={() => setBrush({ airbrush: !brush.airbrush })}>
              <Icon name="drop" size={13} />
            </ToolButton>
            <InlineNumber label={tr("optionsBar.smoothing")} suffix="%" value={brush.smoothing} min={0} max={100} integer onChange={(smoothing) => setBrush({ smoothing })} />
            <ToolButton
              size="sm"
              title={tr("optionsBar.pressureControlsSizePenTablets")}
              pressed={brush.sizeControl === "pressure"}
              onClick={() => setBrush({ sizeControl: brush.sizeControl === "pressure" ? "off" : "pressure" })}
            >
              <Icon name="brush" size={13} />
            </ToolButton>
            {tool === "brush" && <InlineColor label={tr("common.colour")} value={brush.color} onChange={(color) => setBrush({ color })} />}
            {(tool === "dodge" || tool === "burn") && <ProtectTonesToggle settings={toolDefaults.toning[tool]} onChange={setTone} />}
            {tool === "sponge" && <VibranceToggle settings={toolDefaults.toning.sponge} onChange={setTone} />}
            {tool === "clone-stamp" && (
              <>
                <BarDivider />
                <CloneOptions clone={toolDefaults.clone} onChange={(patch) => onToolDefaults("clone", patch)} />
              </>
            )}
            <BarDivider />
            <MoreButton label={retouching ? tr("optionsBar.brushTip") : tr("optionsBar.brushSettings")} onClick={onShowBrushPanel} />
          </>
        );
      }

      case "gradient": {
        if (!gradient) return null;
        const g = gradient.binding;
        const tool = toolDefaults.gradient;
        const setTool = (patch: Partial<GradientToolSettings>) => onToolDefaults("gradient", patch);
        return (
          <>
            {g.layerName && <Target name={g.layerName} />}
            <button
              type="button"
              aria-label={tr("gradient.chooseGradient")}
              title={tr("gradient.chooseGradient")}
              aria-haspopup="dialog"
              onClick={gradient.onOpen}
              className="h-6 w-24 shrink-0 rounded-[5px] border border-[var(--border)] hover:border-[var(--border-strong)]"
              style={gradientStripStyle(g.gradient)}
            />
            <InlineSelect label={tr("common.style")} hideLabel width="6.5rem" value={g.style} options={GRADIENT_STYLES} onChange={(style) => g.set({ style })} />
            <Toggle label={tr("common.reverse")} checked={g.reverse} onChange={(reverse) => g.set({ reverse })} />
            {/* A fill layer's blending is its own, on its row in the Layers panel. */}
            {!g.layerName && (
              <>
                <BarDivider />
                <InlineSelect label={tr("common.mode")} width="7rem" value={tool.blendMode} options={FILL_BLEND_MODES} onChange={(blendMode) => setTool({ blendMode })} />
                <InlineNumber label={tr("common.opacity")} suffix="%" value={tool.opacity} min={1} max={100} integer onChange={(opacity) => setTool({ opacity })} />
                <BarDivider />
                <Toggle label={tr("gradient.editableFillLayer")} checked={tool.fillLayer} onChange={(fillLayer) => setTool({ fillLayer })} />
              </>
            )}
            <span className="text-[10.5px] text-[var(--text-faint)]">{g.layerName ? tr("gradient.dragToRelay") : tr("gradient.dragToLay")}</span>
          </>
        );
      }

      case "freeform-gradient": {
        if (!freeform) return null;
        const f = freeform;
        const percent = (v: number) => Math.round(v * 100);
        return (
          <>
            <Target name={f.layerName} />
            <InlineSelect<FreeformMode>
              label={tr("common.mode")}
              hideLabel
              width="6.5rem"
              value={f.mode}
              options={[
                { label: tr("freeform.points"), value: "points" },
                { label: tr("freeform.mesh"), value: "mesh" },
              ]}
              onChange={f.onMode}
            />
            <BarDivider />
            {f.color !== null ? (
              <InlineColor label={f.mode === "points" ? tr("freeform.pointColour") : tr("freeform.nodeColour")} value={f.color} onChange={f.onColor} />
            ) : (
              <span className="text-[10.5px] text-[var(--text-faint)]">{tr("freeform.newOnesTakeTheForegroundColour")}</span>
            )}
            {f.mode === "points" && (
              <InlineNumber
                label={f.spread !== null ? tr("freeform.spread") : tr("freeform.newSpread")}
                suffix="%"
                min={Math.round(MIN_SPREAD * 100)}
                max={Math.round(MAX_SPREAD * 100)}
                integer
                value={percent(f.spread ?? toolDefaults.freeformGradient.spread)}
                onChange={(v) => (f.spread !== null ? f.onSpread(v / 100) : onToolDefaults("freeformGradient", { spread: v / 100 }))}
              />
            )}
            {f.mode === "mesh" && (
              <>
                <InlineNumber label={tr("freeform.columns")} min={1} max={MAX_MESH_LINES} integer value={f.mesh.columns} onChange={(columns) => f.onMesh(columns, f.mesh.rows)} />
                <InlineNumber label={tr("freeform.rows")} min={1} max={MAX_MESH_LINES} integer value={f.mesh.rows} onChange={(rows) => f.onMesh(f.mesh.columns, rows)} />
              </>
            )}
            <span className="text-[10.5px] text-[var(--text-faint)]">
              {!f.layerName ? tr("freeform.clickToMakeOne") : f.mode === "points" ? tr("freeform.pointsHelp") : tr("freeform.meshHelp")}
            </span>
          </>
        );
      }

      case "paint-bucket": {
        const b = fillSettings.bucket;
        const ref = fillSettings.pattern.pattern;
        const patternValue = ref.type === "preset" ? `preset:${ref.spec.kind}` : `custom:${ref.id}`;
        const patternOptions = [
          ...PATTERNS.map((p) => ({ label: p.label, value: `preset:${p.kind}` })),
          ...(fill?.patterns ?? []).map((p) => ({ label: `★ ${p.name}`, value: `custom:${p.id}` })),
        ];
        return (
          <>
            <InlineSelect<"foreground" | "pattern">
              label={tr("common.fill")}
              width="7.5rem"
              value={b.source}
              options={[
                { label: tr("common.foreground"), value: "foreground" },
                { label: tr("common.pattern"), value: "pattern" },
              ]}
              onChange={(source) => setBucket({ source })}
            />
            {b.source === "foreground" ? (
              <InlineColor label={tr("common.colour")} value={brush.color} onChange={(color) => setBrush({ color })} />
            ) : (
              <>
                <InlineSelect<string>
                  label={tr("common.pattern")}
                  hideLabel
                  width="8.5rem"
                  value={patternValue}
                  options={patternOptions}
                  onChange={(v) => {
                    const [type, id] = v.split(/:(.*)/s);
                    // A library pattern brings the tiling saved with it.
                    if (type === "custom") setFill({ pattern: pickCustomPattern(fill?.patterns ?? [], id, fillSettings.pattern) });
                    else {
                      const spec = ref.type === "preset" ? ref.spec : { kind: "checker" as const, foreground: brush.color, background: brush.secondaryColor, scale: 4, angle: 0 };
                      setFill({ pattern: { ...fillSettings.pattern, pattern: { type: "preset", spec: { ...spec, kind: id as typeof spec.kind } } } });
                    }
                  }}
                />
                <InlineSelect
                  label={tr("optionsBar.script")}
                  hideLabel
                  width="7rem"
                  value={fillSettings.pattern.script}
                  options={PATTERN_SCRIPTS.map((x) => ({ label: x.label, value: x.value }))}
                  onChange={(script) => setFill({ pattern: { ...fillSettings.pattern, script } })}
                />
              </>
            )}
            <BarDivider />
            <InlineSelect label={tr("common.mode")} width="7rem" value={fillSettings.blendMode} options={FILL_BLEND_MODES} onChange={(blendMode) => setFill({ blendMode })} />
            <InlineNumber label={tr("common.opacity")} suffix="%" value={fillSettings.opacity} min={1} max={100} integer onChange={(opacity) => setFill({ opacity })} />
            <InlineNumber label={tr("common.tolerance")} value={b.tolerance} min={0} max={255} integer onChange={(tolerance) => setBucket({ tolerance })} />
            <Toggle label={tr("optionsBar.antiAlias")} checked={b.antiAlias} onChange={(antiAlias) => setBucket({ antiAlias })} />
            <Toggle label={tr("optionsBar.contiguous")} checked={b.contiguous} onChange={(contiguous) => setBucket({ contiguous })} />
            <Toggle label={tr("common.allLayers")} checked={b.sampleAll} onChange={(sampleAll) => setBucket({ sampleAll })} />
            <ToolButton
              size="sm"
              title={tr("optionsBar.preserveTransparencyOnlyRecolourPixelsThat")}
              pressed={fillSettings.preserveTransparency}
              onClick={() => setFill({ preserveTransparency: !fillSettings.preserveTransparency })}
            >
              <Icon name="pixels" size={13} />
            </ToolButton>
            <BarDivider />
            {fill && (
              <Button variant="ghost" onClick={fill.onOpenDialog} title={tr("optionsBar.editFillShiftF5EveryFill")}>
                <Icon name="sliders" size={12} /> {tr("common.fill2")}
              </Button>
            )}
            {fill?.busy && (
              <span role="status" className="flex items-center gap-1 text-[11px] text-[var(--text-dim)]">
                <span aria-hidden="true" className="ai-spinner" /> {fill.busy}…
              </span>
            )}
          </>
        );
      }

      case "marquee-rect":
      case "marquee-ellipse":
      case "lasso":
      case "lasso-poly":
        return (
          <>
            {modeButtons}
            <BarDivider />
            <InlineNumber label={tr("common.feather")} suffix="mm" value={sel.feather} min={0} max={50} step={0.1} onChange={(feather) => setSel({ feather })} />
            <Toggle label={tr("optionsBar.antiAlias")} checked={sel.antiAlias} onChange={(antiAlias) => setSel({ antiAlias })} />
            {selectionActions}
          </>
        );

      case "magic-wand":
        return (
          <>
            {modeButtons}
            <BarDivider />
            <InlineNumber label={tr("common.tolerance")} value={sel.tolerance} min={0} max={255} integer onChange={(tolerance) => setSel({ tolerance })} />
            <Toggle label={tr("optionsBar.antiAlias")} checked={sel.antiAlias} onChange={(antiAlias) => setSel({ antiAlias })} />
            <Toggle label={tr("optionsBar.contiguous")} checked={sel.contiguous} onChange={(contiguous) => setSel({ contiguous })} />
            {sampleAll}
            {selectionActions}
          </>
        );

      case "quick-select":
        return (
          <>
            {modeButtons}
            <BarDivider />
            <InlineNumber label={tr("common.size")} suffix="mm" value={sel.size} min={0.2} max={100} step={0.5} onChange={(size) => setSel({ size })} />
            <Toggle label={tr("optionsBar.aiAssist")} checked={sel.aiAssist} onChange={(aiAssist) => setSel({ aiAssist })} />
            {(!sel.aiAssist || !select.canSegment) && (
              <InlineNumber label={tr("common.tolerance")} value={sel.tolerance} min={0} max={255} integer onChange={(tolerance) => setSel({ tolerance })} />
            )}
            {sampleAll}
            {selectionActions}
          </>
        );

      case "object-select":
        return (
          <>
            {modeButtons}
            <BarDivider />
            <span className="text-[11px] text-[var(--text-dim)]">
              {select.canSegment ? tr("optionsBar.clickAnObjectOrDragA") : tr("optionsBar.needsTheLocalAiServerGenerative")}
            </span>
            {sampleAll}
            {selectionActions}
          </>
        );

      case "remove":
        return (
          <>
            <InlineNumber
              label={tr("common.size")}
              suffix="mm"
              value={sel.removeSize}
              min={0.2}
              max={100}
              step={0.5}
              onChange={(removeSize) => setSel({ removeSize })}
            />
            <span className="text-[11px] text-[var(--text-dim)]">
              {tr("optionsBar.paintOverWhatToRemoveEach")}
            </span>
          </>
        );

      case "pen":
      case "freeform-pen":
      case "content-aware-trace":
      case "curvature-pen":
      case "add-anchor":
      case "delete-anchor":
      case "convert-point":
      case "path-select":
      case "direct-select":
        return paths ? <PathOptions tool={tool} {...paths} /> : null;

      case "slice":
        return slices ? <SliceOptions {...slices} /> : null;

      case "measure": {
        if (!annotations) return null;
        const { data, selected: picked, unit } = annotations;
        // The picked measurement, else the one made last.
        const line = (picked?.kind === "measure" ? data.measures.find((m) => m.id === picked.id) : undefined) ?? data.measures[data.measures.length - 1];
        const r = line ? measureReadout(line) : null;
        return (
          <>
            <span role="status" aria-label={tr("optionsBar.measurement")} className="flex items-center gap-3 whitespace-nowrap text-[11px] tabular-nums text-[var(--text-dim)]">
              {!r ? (
                tr("optionsBar.dragOnTheCanvasToMeasure")
              ) : r.length2 !== undefined ? (
                <>
                  <Readout label="L1" value={formatLength(r.length, unit)} />
                  <Readout label="L2" value={formatLength(r.length2, unit)} />
                  <Readout label={tr("common.angle")} value={formatAngle(r.between ?? 0)} />
                </>
              ) : (
                <>
                  <Readout label="L" value={formatLength(r.length, unit)} />
                  <Readout label={tr("common.angle")} value={formatAngle(r.angle)} />
                  <Readout label="W" value={formatLength(r.width, unit)} />
                  <Readout label="H" value={formatLength(r.height, unit)} />
                </>
              )}
            </span>
            <BarDivider />
            <Button
              onClick={() => line && annotations.onRemove({ kind: "measure", id: line.id })}
              disabled={!line}
              title={tr("optionsBar.removeThisMeasurementDelete")}
            >
              {tr("common.remove")}
            </Button>
            <Button onClick={() => annotations.onClear("measure")} disabled={data.measures.length === 0} title={tr("optionsBar.removeEveryMeasurement")}>
              {tr("optionsBar.clearAll")}
            </Button>
            {line && !line.c && (
              <span className="whitespace-nowrap text-[11px] text-[var(--text-faint)]">{tr("optionsBar.altDragOffAnEndFor")}</span>
            )}
          </>
        );
      }

      case "count": {
        if (!annotations) return null;
        const { data, selected: picked } = annotations;
        const marker = picked?.kind === "count" ? data.counts.findIndex((c) => c.id === picked.id) : -1;
        return (
          <>
            <span role="status" aria-label={tr("common.count")} className="whitespace-nowrap text-[11px] tabular-nums text-[var(--text-dim)]">
              <Readout label={tr("common.count")} value={String(data.counts.length)} />
            </span>
            <BarDivider />
            <Button
              onClick={() => marker >= 0 && annotations.onRemove({ kind: "count", id: data.counts[marker].id })}
              disabled={marker < 0}
              title={tr("optionsBar.removeThePickedMarkerRestRenumber")}
            >
              {marker >= 0 ? tr("optionsBar.removeMarker", { marker: marker + 1 }) : tr("optionsBar.removeMarker2")}
            </Button>
            <Button onClick={() => annotations.onClear("count")} disabled={data.counts.length === 0} title={tr("optionsBar.removeEveryMarkerAndStartThe")}>
              {tr("common.clear")}
            </Button>
          </>
        );
      }

      case "note": {
        if (!annotations) return null;
        const { data, selected: picked } = annotations;
        const note = picked?.kind === "note" ? data.notes.find((n) => n.id === picked.id) : undefined;
        return (
          <>
            <span role="status" aria-label={tr("optionsBar.notes")} className="whitespace-nowrap text-[11px] tabular-nums text-[var(--text-dim)]">
              <Readout label={tr("optionsBar.notes")} value={String(data.notes.length)} />
            </span>
            <BarDivider />
            <Button onClick={() => note && annotations.onRemove({ kind: "note", id: note.id })} disabled={!note} title={tr("optionsBar.deleteThePickedNote")}>
              {tr("optionsBar.deleteNote")}
            </Button>
            <Button onClick={() => annotations.onClear("note")} disabled={data.notes.length === 0} title={tr("optionsBar.deleteEveryNote")}>
              {tr("optionsBar.clearAll")}
            </Button>
            <span className="whitespace-nowrap text-[11px] text-[var(--text-faint)]">{tr("optionsBar.clickToPinANoteClick")}</span>
          </>
        );
      }

      case "crop": {
        if (!crop.session) {
          const image = selected?.type === "image" && selectedCount === 1 && selected.src ? selected : null;
          const c = crop.canvas;
          const s = c.settings;
          const locked = s.ratio !== "free";
          return (
            <>
              <InlineSelect label={tr("optionsBar.ratio")} width="8.5rem" value={s.ratio} options={CANVAS_CROP_RATIOS} onChange={(ratio) => c.onSettings({ ratio, swapped: false })} />
              {s.ratio === "custom" && (
                <>
                  <InlineNumber label="W" value={s.customWidth} min={0.01} max={10000} step={0.5} onChange={(customWidth) => c.onSettings({ customWidth })} />
                  <InlineNumber label="H" value={s.customHeight} min={0.01} max={10000} step={0.5} onChange={(customHeight) => c.onSettings({ customHeight })} />
                </>
              )}
              <ToolButton
                size="sm"
                title={tr("optionsBar.swapWidthAndHeight")}
                pressed={locked && s.swapped}
                disabled={!locked || s.ratio === "1:1"}
                onClick={() => c.onSettings({ swapped: !s.swapped })}
              >
                <Icon name="swap" size={13} />
              </ToolButton>
              <BarDivider />
              <button
                type="button"
                aria-pressed={c.straighten}
                title={tr("optionsBar.drawALineAlongSomethingThat")}
                onClick={() => c.onStraighten(!c.straighten)}
                className={`flex h-6 shrink-0 items-center gap-1 rounded-[5px] px-1.5 text-[11px] font-medium transition-colors ${
                  c.straighten
                    ? "bg-[var(--accent)] text-[var(--accent-text)]"
                    : "text-[var(--text-dim)] hover:bg-[var(--surface-3)] hover:text-[var(--text)]"
                }`}
              >
                <Icon name="straighten" size={13} />
                {tr("optionsBar.straighten")}
              </button>
              <InlineNumber label={tr("common.angle")} suffix="°" value={c.angle} min={-MAX_STRAIGHTEN} max={MAX_STRAIGHTEN} step={0.1} onChange={c.onAngle} />
              <BarDivider />
              <Toggle label={tr("optionsBar.deleteCroppedPixels")} checked={s.deletePixels} onChange={(deletePixels) => c.onSettings({ deletePixels })} />
              <BarDivider />
              <span className="whitespace-nowrap text-[11px] tabular-nums text-[var(--text-dim)]" title={tr("optionsBar.theSizeTheLabelWillBe")}>
                {numberText(round(fromMm(c.box.width, c.unit), 2))} × {numberText(round(fromMm(c.box.height, c.unit), 2))} {c.unit}
              </span>
              <Button onClick={c.onReset} disabled={!c.changed && !c.straighten} title={tr("optionsBar.putTheBoxBackRoundWhole")}>
                {tr("common.reset")}
              </Button>
              <Button variant="primary" onClick={c.onApply} disabled={!c.changed || c.busy} title={tr("optionsBar.cropTheCanvasEnter")}>
                <Icon name="check" size={12} /> {c.busy ? tr("optionsBar.cropping") : tr("common.apply")}
              </Button>
              {c.hidden && !c.changed && (
                <Button onClick={c.onRevealAll} title={tr("optionsBar.growTheLabelToShowEverything")}>
                  {tr("optionsBar.revealAll")}
                </Button>
              )}
              {image && (
                <>
                  <BarDivider />
                  <Button onClick={crop.onLayer} title={tr("optionsBar.cropTheImageLayerNameInstead", { name: image.name })}>
                    {tr("optionsBar.cropThisImage")}
                  </Button>
                  {isCropped(image.crop) && <Button onClick={crop.onClear}>{tr("common.clearCrop")}</Button>}
                </>
              )}
            </>
          );
        }
        return (
          <>
            <InlineSelect
              label={tr("optionsBar.ratio")}
              width="6rem"
              value={crop.ratioKey}
              options={CROP_RATIOS}
              onChange={crop.onRatio}
            />
            <Button onClick={crop.onReset} title={tr("optionsBar.showTheWholeImageAgain")}>
              {tr("common.reset")}
            </Button>
            <BarDivider />
            <Button onClick={crop.onCancel} title={tr("optionsBar.discardThisCropEsc")}>
              <Icon name="close" size={12} /> {tr("common.cancel")}
            </Button>
            <Button variant="primary" onClick={crop.onApply} title={tr("optionsBar.applyTheCropEnter")}>
              <Icon name="check" size={12} /> {tr("common.apply")}
            </Button>
          </>
        );
      }
    }
  };

  // The Shape tool goes by the name of the shape tool in use: Rectangle, Ellipse, Line…
  const toolName = tool === "extension" ? (extensionTool?.name ?? tr("optionsBar.extensionTool")) : tool === "shape" ? shapeToolLabel(toolDefaults.shape.kind, toolDefaults.shape.border.radius) : def.label;
  return (
    <div
      role="toolbar"
      aria-label={tr("optionsBar.toolnameToolOptions", { toolName })}
      data-overflow={overflow}
      data-tour="options"
      onContextMenu={(e) => {
        // Right-click on the bar itself (not on one of its controls): how it lays out.
        if ((e.target as HTMLElement).closest("button, input, select, label, [role=switch]") || !onBarMenu) return;
        e.preventDefault();
        onBarMenu(e);
      }}
      className={`flex shrink-0 items-center gap-2 border-b border-[var(--border)] bg-[var(--surface)] px-3 ${
        overflow === "wrap" ? "min-h-9 py-1" : "h-9"
      }`}
    >
      {/* Every control stays reachable however narrow the window: the row wraps, or scrolls. */}
      <OverflowStrip mode={overflow} label={tr("optionsBar.toolOptions")}>
        <span className="flex shrink-0 items-center gap-1.5 pr-1 text-[11px] font-semibold text-[var(--text)]">
          {toolName}
          {toolKey && (
            <kbd className="rounded-[3px] border border-[var(--border)] px-1 font-sans text-[9.5px] font-medium text-[var(--text-faint)]">
              {toolKey}
            </kbd>
          )}
        </span>
        <BarDivider />
        {transform ? <TransformOptions {...transform} /> : tool === "extension" ? (extensionTool?.options ?? null) : content()}
        {!transform && shapeOps && (tool === "shape" || tool === "move" || tool === "path-select" || tool === "direct-select") && <ShapeOps ops={shapeOps} />}
      </OverflowStrip>
      {/* Kept beside the first row, never wrapped away from it. */}
      <div className={`flex h-7 shrink-0 items-center gap-3 pl-1 ${overflow === "wrap" ? "self-start" : ""}`}>
        <Toggle label={tr("common.grid")} checked={view.grid} onChange={view.onGrid} />
        <Toggle label={tr("optionsBar.snap")} checked={view.snap} onChange={view.onSnap} />
      </div>
    </div>
  );
};

export default OptionsBar;
