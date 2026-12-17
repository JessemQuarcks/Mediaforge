import type { WarpStyle } from "../types";
import type { TransformMode, TransformSession, TransformValues } from "../lib/freeTransform";
import { canWarp, frameFromValues, transformValues } from "../lib/freeTransform";
import { WARP_STYLES } from "../lib/transform";
import { BarDivider, Button, InlineNumber, InlineSelect, ToolButton } from "./controls";
import { Icon } from "./icons";
import ContentAwareScaleOptions from "./ContentAwareScaleOptions";
import type { ContentAwareOptionsProps } from "./ContentAwareScaleOptions";
import { tr } from "../i18n";

export interface TransformOptionsProps {
  session: TransformSession;
  onChange: (session: TransformSession) => void;
  onMode: (mode: TransformMode) => void;
  onWarpStyle: (style: WarpStyle, bend?: number) => void;
  onRotate: (deg: number) => void;
  onFlip: (axis: "x" | "y") => void;
  onReset: () => void;
  onApply: () => void;
  onCancel: () => void;
  /** Set while the session is Content-Aware Scale: its own options take the bar. */
  contentAware?: ContentAwareOptionsProps;
}

const MODES: { value: TransformMode; label: string; title: string }[] = [
  { value: "free", get label() { return tr("common.free"); }, get title() { return tr("transformOptions.freeTransformDragHandlesToScale"); } },
  { value: "skew", get label() { return tr("transformOptions.skew"); }, get title() { return tr("transformOptions.skewSlideASideAlongItself"); } },
  { value: "distort", get label() { return tr("common.distort"); }, get title() { return tr("transformOptions.distortDragEachCornerAnywhere"); } },
  { value: "perspective", get label() { return tr("transformOptions.perspective"); }, get title() { return tr("transformOptions.perspectiveCornersMoveInMirroredPairs"); } },
  { value: "warp", get label() { return tr("common.warp"); }, get title() { return tr("transformOptions.warpBendTheLayerWithA"); } },
];

const r2 = (v: number) => Math.round(v * 100) / 100;

/** The options bar while Free Transform is running (Photoshop's transform options). */
const TransformOptions = ({
  session,
  onChange,
  onMode,
  onWarpStyle,
  onRotate,
  onFlip,
  onReset,
  onApply,
  onCancel,
  contentAware,
}: TransformOptionsProps) => {
  if (session.contentAware && contentAware) {
    return <ContentAwareScaleOptions session={session} options={contentAware} onChange={onChange} onReset={onReset} onApply={onApply} onCancel={onCancel} />;
  }
  const values = transformValues(session);
  const setValue = (key: keyof TransformValues, v: number) => {
    if (!values) return;
    onChange({ ...session, frame: frameFromValues(session, { ...values, [key]: v }) });
  };
  const warping = session.mode === "warp";
  const warp = session.warp;
  const count = session.originals.length;

  return (
    <>
      <span className="text-[11px] font-medium text-[var(--text)]">
        {tr("transformOptions.transformTransformCountLayers", { count })}
      </span>
      <span
        role="group"
        aria-label={tr("transformOptions.transformMode")}
        className="flex h-6 gap-0.5 rounded-[5px] border border-[var(--border)] bg-[var(--surface-2)] p-0.5"
      >
        {MODES.map((m) => {
          const disabled = m.value === "warp" && !canWarp(session);
          const pressed = session.mode === m.value || (m.value === "free" && (session.mode === "scale" || session.mode === "rotate"));
          return (
            <button
              key={m.value}
              type="button"
              aria-pressed={pressed}
              disabled={disabled}
              title={disabled ? tr("transformOptions.warpWorksOnOneLayerAt") : m.title}
              onClick={() => onMode(m.value)}
              className={`rounded-[4px] px-1.5 text-[10.5px] font-medium disabled:cursor-not-allowed disabled:opacity-40 ${
                pressed ? "bg-[var(--accent)] text-[var(--accent-text)]" : "text-[var(--text-dim)] hover:text-[var(--text)]"
              }`}
            >
              {m.label}
            </button>
          );
        })}
      </span>
      <BarDivider />

      {warping ? (
        <>
          <InlineSelect<WarpStyle>
            label={tr("common.warp")}
            value={warp?.style ?? "custom"}
            options={WARP_STYLES}
            onChange={(style) => onWarpStyle(style)}
            width="6.5rem"
          />
          {warp && warp.style !== "custom" && (
            <InlineNumber
              label={tr("transformOptions.bend")}
              suffix="%"
              value={warp.bend}
              min={-100}
              max={100}
              integer
              onChange={(bend) => onWarpStyle(warp.style, bend)}
            />
          )}
        </>
      ) : values ? (
        <>
          <InlineNumber label="X" suffix="mm" value={r2(values.x)} min={-10000} max={10000} step={0.5} width="4.5rem" onChange={(v) => setValue("x", v)} />
          <InlineNumber label="Y" suffix="mm" value={r2(values.y)} min={-10000} max={10000} step={0.5} width="4.5rem" onChange={(v) => setValue("y", v)} />
          <InlineNumber label="W" suffix="%" value={r2(values.width)} min={-10000} max={10000} step={1} width="4.25rem" onChange={(v) => v !== 0 && setValue("width", v)} />
          <InlineNumber label="H" suffix="%" value={r2(values.height)} min={-10000} max={10000} step={1} width="4.25rem" onChange={(v) => v !== 0 && setValue("height", v)} />
          <InlineNumber label={tr("common.angle")} suffix="°" value={r2(values.angle)} min={-360} max={360} step={1} width="4rem" onChange={(v) => setValue("angle", v)} />
          <InlineNumber label={tr("transformOptions.skew")} suffix="°" value={r2(values.skew)} min={-89} max={89} step={1} width="4rem" onChange={(v) => setValue("skew", v)} />
        </>
      ) : (
        <span className="text-[11px] text-[var(--text-faint)]">{tr("transformOptions.distortedDragTheCorners")}</span>
      )}
      <BarDivider />

      <ToolButton size="sm" title={tr("transformOptions.rotate90CounterClockwise")} onClick={() => onRotate(-90)}>
        <span aria-hidden="true" className="text-[12px] leading-none">⟲</span>
      </ToolButton>
      <ToolButton size="sm" title={tr("transformOptions.rotate90Clockwise")} onClick={() => onRotate(90)}>
        <span aria-hidden="true" className="text-[12px] leading-none">⟳</span>
      </ToolButton>
      <ToolButton size="sm" title={tr("common.flipHorizontal")} onClick={() => onFlip("x")}>
        <Icon name="flipH" />
      </ToolButton>
      <ToolButton size="sm" title={tr("common.flipVertical")} onClick={() => onFlip("y")}>
        <Icon name="flipV" />
      </ToolButton>
      <BarDivider />

      <Button variant="ghost" onClick={onReset} title={tr("transformOptions.undoEveryChangeMadeInThis")}>
        {tr("common.reset")}
      </Button>
      <Button variant="ghost" onClick={onCancel} title={tr("transformOptions.cancelTheTransformEsc")}>
        <Icon name="close" size={12} /> {tr("common.cancel")}
      </Button>
      <Button variant="primary" onClick={onApply} title={tr("transformOptions.applyTheTransformEnter")}>
        <Icon name="check" size={12} /> {tr("common.apply")}
      </Button>
    </>
  );
};

export default TransformOptions;
