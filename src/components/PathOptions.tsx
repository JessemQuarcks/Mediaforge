/**
 * The options bar for the Pen tools and the path selection tools: Shape or
 * Path mode, path operations, fill and stroke for shape layers, the Make
 * Selection / Mask / Shape buttons, and each tool's own settings.
 */
import type { BorderStyle, PathOp, ShapeElement } from "../types";
import type { ToolId } from "../lib/tools";
import { PATH_DRAWING_TOOLS } from "../lib/tools";
import type { PenToolDefaults, ToolDefaults } from "../lib/workspace";
import { BarDivider, Button, InlineColor, InlineNumber, InlineSelect, Toggle } from "./controls";
import { Icon } from "./icons";
import { tr } from "../i18n";

const PATH_OP_OPTIONS: { label: string; value: PathOp }[] = [
  { get label() { return tr("common.combineShapes"); }, value: "combine" },
  { get label() { return tr("pathOptions.subtractFrontShape"); }, value: "subtract" },
  { get label() { return tr("pathOptions.intersectShapeAreas"); }, value: "intersect" },
  { get label() { return tr("pathOptions.excludeOverlapping"); }, value: "exclude" },
];

export interface PathOptionsProps {
  tool: ToolId;
  pen: PenToolDefaults;
  onPen: (patch: Partial<PenToolDefaults>) => void;
  shapeDefaults: ToolDefaults["shape"];
  onShapeDefaults: (patch: Partial<ToolDefaults["shape"]>) => void;
  /** The shape layer whose path is active, if any: fill and stroke edit it directly. */
  shape: ShapeElement | null;
  onShapeChange: (patch: Partial<ShapeElement>) => void;
  hasActivePath: boolean;
  /** Selected anchors, and the operation shared by the components they belong to (null when mixed). */
  selectedAnchors: number;
  selectedOp: PathOp | null;
  onSetOp: (op: PathOp) => void;
  onArrange: (to: "front" | "back") => void;
  onConvert: (to: "corner" | "smooth") => void;
  onDeleteSelected: () => void;
  onMakeSelection: () => void;
  onMakeMask: () => void;
  onMakeShape: () => void;
  canMask: boolean;
}

const PathOptions = (props: PathOptionsProps) => {
  const { tool, pen, onPen, shape } = props;
  const drawingTool = PATH_DRAWING_TOOLS.includes(tool);
  const fill = shape ? shape.fill : props.shapeDefaults.fill;
  const border = shape ? shape.border : props.shapeDefaults.border;
  const setFill = (v: string) => (shape ? props.onShapeChange({ fill: v }) : props.onShapeDefaults({ fill: v }));
  const setBorder = (patch: Partial<ShapeElement["border"]>) =>
    shape
      ? props.onShapeChange({ border: { ...shape.border, ...patch } })
      : props.onShapeDefaults({ border: { ...props.shapeDefaults.border, ...patch } });
  const showShapeStyle = (drawingTool && pen.mode === "shape") || !!shape;

  return (
    <>
      {drawingTool && (
        <InlineSelect<PenToolDefaults["mode"]>
          label={tr("common.mode")}
          width="5rem"
          value={pen.mode}
          options={[
            { label: tr("common.shape"), value: "shape" },
            { label: tr("common.path"), value: "path" },
          ]}
          onChange={(mode) => onPen({ mode })}
        />
      )}
      {showShapeStyle && (
        <>
          <BarDivider />
          <Toggle label={tr("pathOptions.noFill")} checked={fill === "none"} onChange={(on) => setFill(on ? "none" : "#e5e7eb")} />
          {fill !== "none" && <InlineColor label={tr("common.fill")} value={fill} onChange={setFill} />}
          <InlineSelect<BorderStyle>
            label={tr("common.stroke")}
            width="5.5rem"
            value={border.style}
            options={[
              { label: tr("common.none"), value: "none" },
              { label: tr("common.solid"), value: "solid" },
              { label: tr("common.dashed"), value: "dashed" },
              { label: tr("common.dotted"), value: "dotted" },
            ]}
            onChange={(style) => setBorder({ style, width: style !== "none" && border.width <= 0 ? 0.3 : border.width })}
          />
          {border.style !== "none" && (
            <>
              <InlineNumber label={tr("common.width")} suffix="mm" value={border.width} min={0} max={100} step={0.1} onChange={(width) => setBorder({ width })} />
              <InlineColor label={tr("common.strokeColour")} value={border.color} onChange={(color) => setBorder({ color })} />
            </>
          )}
        </>
      )}
      {(drawingTool || tool === "path-select") && (
        <>
          <BarDivider />
          {tool === "path-select" ? (
            <InlineSelect<PathOp>
              label={tr("pathOptions.pathOperation")}
              width="9.5rem"
              value={props.selectedOp ?? "combine"}
              options={PATH_OP_OPTIONS}
              onChange={(op) => props.onSetOp(op)}
            />
          ) : (
            <InlineSelect<PathOp | "new">
              label={tr("pathOptions.pathOperation")}
              width="9.5rem"
              // In Path mode, New Layer has no meaning: it combines.
              value={pen.mode === "path" && pen.op === "new" ? "combine" : pen.op}
              options={pen.mode === "shape" ? [{ label: tr("pathOptions.newLayer"), value: "new" }, ...PATH_OP_OPTIONS] : PATH_OP_OPTIONS}
              onChange={(op) => onPen({ op })}
            />
          )}
        </>
      )}
      {(pen.mode === "path" || !drawingTool) && (
        <>
          <BarDivider />
          <span className="text-[11px] text-[var(--text-faint)]">{tr("pathOptions.make")}</span>
          <Button onClick={props.onMakeSelection} disabled={!props.hasActivePath} title={tr("pathOptions.loadThePathAsASelection")}>
            {tr("pathOptions.selection")}
          </Button>
          <Button onClick={props.onMakeMask} disabled={!props.hasActivePath || !props.canMask} title={tr("pathOptions.addThePathAsAVector")}>
            {tr("pathOptions.mask")}
          </Button>
          <Button onClick={props.onMakeShape} disabled={!props.hasActivePath} title={tr("pathOptions.makeAShapeLayerFromThe")}>
            {tr("common.shape")}
          </Button>
        </>
      )}
      {tool === "pen" && (
        <>
          <BarDivider />
          <Toggle label={tr("pathOptions.rubberBand")} checked={pen.rubberBand} onChange={(rubberBand) => onPen({ rubberBand })} />
          <Toggle label={tr("pathOptions.autoAddDelete")} checked={pen.autoAddDelete} onChange={(autoAddDelete) => onPen({ autoAddDelete })} />
        </>
      )}
      {tool === "freeform-pen" && (
        <>
          <BarDivider />
          <InlineNumber label={tr("pathOptions.curveFit")} suffix="px" value={pen.curveFit} min={0.5} max={10} step={0.5} onChange={(curveFit) => onPen({ curveFit })} />
          <Toggle label={tr("pathOptions.magnetic")} checked={pen.magnetic} onChange={(magnetic) => onPen({ magnetic })} />
          {pen.magnetic && (
            <>
              <InlineNumber label={tr("common.width")} suffix="px" value={pen.width} min={1} max={256} integer onChange={(width) => onPen({ width })} />
              <InlineNumber label={tr("common.contrast")} suffix="%" value={pen.contrast} min={1} max={100} integer onChange={(contrast) => onPen({ contrast })} />
              <InlineNumber label={tr("pathOptions.frequency")} value={pen.frequency} min={0} max={100} integer onChange={(frequency) => onPen({ frequency })} />
            </>
          )}
        </>
      )}
      {tool === "content-aware-trace" && (
        <>
          <BarDivider />
          <InlineSelect<PenToolDefaults["traceMode"]>
            label={tr("pathOptions.trace")}
            width="6.5rem"
            value={pen.traceMode}
            options={[
              { label: tr("pathOptions.detailed"), value: "detailed" },
              { label: tr("common.normal"), value: "normal" },
              { label: tr("pathOptions.simplified"), value: "simplified" },
            ]}
            onChange={(traceMode) => onPen({ traceMode })}
          />
          <InlineNumber label={tr("common.detail")} suffix="%" value={pen.detail} min={0} max={100} integer onChange={(detail) => onPen({ detail })} />
        </>
      )}
      {tool === "path-select" && props.selectedAnchors > 0 && (
        <>
          <BarDivider />
          <Button onClick={() => props.onArrange("front")} title={tr("pathOptions.bringTheSelectedComponentsToFront")}>
            {tr("common.bringToFront")}
          </Button>
          <Button onClick={() => props.onArrange("back")} title={tr("pathOptions.sendTheSelectedComponentsToBack")}>
            {tr("common.sendToBack")}
          </Button>
          <Button onClick={props.onDeleteSelected} title={tr("pathOptions.deleteTheSelectedComponents")}>
            <Icon name="trash" size={12} /> {tr("common.delete")}
          </Button>
        </>
      )}
      {(tool === "direct-select" || tool === "convert-point" || tool === "add-anchor" || tool === "delete-anchor") && (
        <>
          <BarDivider />
          <span className="text-[11px] text-[var(--text-dim)]">
            {props.selectedAnchors === 0
              ? props.hasActivePath
                ? tr("pathOptions.noAnchorsSelected")
                : tr("pathOptions.clickAPathOrShapeTo")
              : tr("pathOptions.selectedanchorsAnchorSelectedAnchors", { selectedAnchors: props.selectedAnchors })}
          </span>
          {props.selectedAnchors > 0 && (
            <>
              <Button onClick={() => props.onConvert("corner")} title={tr("pathOptions.makeTheSelectedAnchorsCornersWith")}>
                {tr("pathOptions.corner")}
              </Button>
              <Button onClick={() => props.onConvert("smooth")} title={tr("pathOptions.makeTheSelectedAnchorsSmoothWith")}>
                {tr("common.smooth")}
              </Button>
              <Button onClick={props.onDeleteSelected} title={tr("pathOptions.deleteTheSelectedAnchors")}>
                <Icon name="trash" size={12} /> {tr("common.delete")}
              </Button>
            </>
          )}
        </>
      )}
    </>
  );
};

export default PathOptions;
