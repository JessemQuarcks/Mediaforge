/**
 * The Properties panel's auto layout controls: a frame's direction, spacing,
 * padding, alignment and size; and, for a layer or group inside a frame, how
 * it takes part — its own size, stretched, as tall as its text, or pinned.
 */
import type { AutoLayout, LabelElement, LayerGroup, LayoutItem, LayoutPin, Unit } from "../types";
import { Button, NumberInput, SegmentedControl, Select } from "./controls";
import { canHug, canStretch, MAX_SPACING } from "../lib/autoLayout/model";
import { fromMm, round, stepFor, toMm } from "../lib/units";
import { tr } from "../i18n";

export interface AutoLayoutActions {
  /** The frame a layer or group sits directly in, if any. */
  frameOf: (id: string) => (LayerGroup & { layout: AutoLayout }) | null;
  /** Turn the selection into a frame. */
  onAdd: () => void;
  onRemove: (frameId: string) => void;
  onLayout: (frameId: string, patch: Partial<AutoLayout>) => void;
  onItem: (id: string, patch: { width?: "fill" | null; height?: "fill" | "hug" | null; pin?: null }) => void;
  onPin: (id: string, h: LayoutPin["h"], v: LayoutPin["v"]) => void;
  onAddBackground: (frameId: string) => void;
}

const Mm = ({ label, value, unit, max, onChange }: { label: string; value: number; unit: Unit; max: number; onChange: (mm: number) => void }) => (
  <NumberInput
    label={label}
    suffix={unit}
    value={round(fromMm(value, unit), 3)}
    min={0}
    max={fromMm(max, unit)}
    step={stepFor(unit)}
    allowMin
    onChange={(v) => onChange(round(toMm(v, unit), 4))}
  />
);

const Heading = ({ children }: { children: string }) => (
  <h4 className="text-[10px] font-semibold uppercase tracking-[0.07em] text-[var(--text-faint)]">{children}</h4>
);

const Hint = ({ children }: { children: string }) => <p className="text-[11px] leading-snug text-[var(--text-dim)]">{children}</p>;

/** A frame's own controls. */
export const FrameFields = ({ frame, unit, actions }: { frame: LayerGroup & { layout: AutoLayout }; unit: Unit; actions: AutoLayoutActions }) => {
  const { layout } = frame;
  const row = layout.direction === "row";
  const set = (patch: Partial<AutoLayout>) => actions.onLayout(frame.id, patch);
  const pad = (side: keyof AutoLayout["padding"]) => (mm: number) => set({ padding: { ...layout.padding, [side]: mm } });
  const across = [
    { label: tr("common.left"), value: "start" as const },
    { label: tr("common.center"), value: "center" as const },
    { label: tr("common.right"), value: "end" as const },
  ];
  const down = [
    { label: tr("common.top"), value: "start" as const },
    { label: tr("autoLayout.middle"), value: "center" as const },
    { label: tr("common.bottom"), value: "end" as const },
  ];
  const sizes = [
    { label: tr("autoLayout.hug"), value: "hug" as const, title: tr("autoLayout.hugTitle") },
    { label: tr("autoLayout.fixed"), value: "fixed" as const, title: tr("autoLayout.fixedFrameTitle") },
  ];
  const mainFixed = row ? layout.widthMode === "fixed" : layout.heightMode === "fixed";
  return (
    <div className="flex flex-col gap-3" data-testid="auto-layout-frame">
      <Heading>{tr("autoLayout.title")}</Heading>
      <SegmentedControl
        label={tr("autoLayout.direction")}
        value={layout.direction}
        options={[
          { label: tr("autoLayout.row"), value: "row" as const, title: tr("autoLayout.rowTitle") },
          { label: tr("autoLayout.column"), value: "column" as const, title: tr("autoLayout.columnTitle") },
        ]}
        onChange={(direction) => set({ direction })}
      />
      <Mm label={tr("autoLayout.gap")} value={layout.gap} unit={unit} max={MAX_SPACING} onChange={(gap) => set({ gap })} />
      <div className="flex flex-col gap-1.5">
        <span className="text-[11px] font-medium text-[var(--text-dim)]">{tr("autoLayout.padding")}</span>
        <div className="grid grid-cols-2 gap-2">
          <Mm label={tr("autoLayout.paddingTop")} value={layout.padding.top} unit={unit} max={MAX_SPACING} onChange={pad("top")} />
          <Mm label={tr("autoLayout.paddingRight")} value={layout.padding.right} unit={unit} max={MAX_SPACING} onChange={pad("right")} />
          <Mm label={tr("autoLayout.paddingBottom")} value={layout.padding.bottom} unit={unit} max={MAX_SPACING} onChange={pad("bottom")} />
          <Mm label={tr("autoLayout.paddingLeft")} value={layout.padding.left} unit={unit} max={MAX_SPACING} onChange={pad("left")} />
        </div>
      </div>
      <SegmentedControl label={tr("autoLayout.align")} value={layout.align} options={row ? down : across} onChange={(align) => set({ align })} />
      <div className="grid grid-cols-2 gap-2">
        <SegmentedControl label={tr("common.width")} value={layout.widthMode} options={sizes} onChange={(widthMode) => set({ widthMode })} />
        <SegmentedControl label={tr("common.height")} value={layout.heightMode} options={sizes} onChange={(heightMode) => set({ heightMode })} />
        {layout.widthMode === "fixed" ? (
          <Mm label={tr("autoLayout.frameWidth")} value={layout.width} unit={unit} max={10000} onChange={(width) => set({ width })} />
        ) : (
          <Select
            label={tr("autoLayout.growsFromAcross")}
            value={layout.anchorX ?? "start"}
            options={across}
            onChange={(anchorX) => set({ anchorX: anchorX === "start" ? undefined : anchorX })}
          />
        )}
        {layout.heightMode === "fixed" ? (
          <Mm label={tr("autoLayout.frameHeight")} value={layout.height} unit={unit} max={10000} onChange={(height) => set({ height })} />
        ) : (
          <Select
            label={tr("autoLayout.growsFromDown")}
            value={layout.anchorY ?? "start"}
            options={down}
            onChange={(anchorY) => set({ anchorY: anchorY === "start" ? undefined : anchorY })}
          />
        )}
      </div>
      {mainFixed && (
        <Select
          label={tr("autoLayout.distribute")}
          value={layout.justify}
          options={[...(row ? across : down), { label: tr("autoLayout.spaceBetween"), value: "between" as const }]}
          onChange={(justify) => set({ justify })}
        />
      )}
      <div className="grid grid-cols-2 gap-1.5">
        <Button onClick={() => actions.onAddBackground(frame.id)}>{tr("autoLayout.addBackground")}</Button>
        <Button onClick={() => actions.onRemove(frame.id)}>{tr("autoLayout.remove")}</Button>
      </div>
      <Hint>{tr("autoLayout.frameHint")}</Hint>
    </div>
  );
};

/** How a layer or group inside a frame takes part in it. */
export const ItemFields = ({
  id,
  element,
  group,
  settings,
  actions,
}: {
  id: string;
  /** The layer, when the item is one. */
  element?: LabelElement | null;
  /** The group, when the item is one. */
  group?: LayerGroup | null;
  settings: LayoutItem | undefined;
  actions: AutoLayoutActions;
}) => {
  const pin = settings?.pin;
  // A frame nested in a frame stretches like a layer; an ordinary group keeps its size.
  const stretch = element ? canStretch(element) : !!group?.layout;
  const hug = !!element && canHug(element);
  const width = settings?.width === "fill" ? "fill" : "fixed";
  const height = settings?.height === "fill" ? "fill" : settings?.height === "hug" && hug ? "hug" : "fixed";
  const fixed = { label: tr("autoLayout.fixed"), value: "fixed" as const, title: tr("autoLayout.fixedTitle") };
  const fill = { label: tr("autoLayout.stretch"), value: "fill" as const, title: tr("autoLayout.stretchTitle") };
  return (
    <div className="flex flex-col gap-3" data-testid="auto-layout-item">
      <Heading>{tr("autoLayout.inFrame")}</Heading>
      <SegmentedControl
        label={tr("autoLayout.placement")}
        value={pin ? ("pin" as const) : ("flow" as const)}
        options={[
          { label: tr("autoLayout.inFlow"), value: "flow" as const, title: tr("autoLayout.inFlowTitle") },
          { label: tr("autoLayout.pinned"), value: "pin" as const, title: tr("autoLayout.pinnedTitle") },
        ]}
        onChange={(mode) => (mode === "pin" ? actions.onPin(id, pin?.h ?? "left", pin?.v ?? "top") : actions.onItem(id, { pin: null }))}
      />
      {pin ? (
        <>
          <div className="grid grid-cols-2 gap-2">
            <Select
              label={tr("autoLayout.pinAcross")}
              value={pin.h}
              options={[
                { label: tr("common.left"), value: "left" as const },
                { label: tr("common.right"), value: "right" as const },
                ...(stretch ? [{ label: tr("autoLayout.leftAndRight"), value: "both" as const }] : []),
                { label: tr("common.center"), value: "center" as const },
              ]}
              onChange={(h) => actions.onPin(id, h, pin.v)}
            />
            <Select
              label={tr("autoLayout.pinDown")}
              value={pin.v}
              options={[
                { label: tr("common.top"), value: "top" as const },
                { label: tr("common.bottom"), value: "bottom" as const },
                ...(stretch ? [{ label: tr("autoLayout.topAndBottom"), value: "both" as const }] : []),
                { label: tr("autoLayout.middle"), value: "center" as const },
              ]}
              onChange={(v) => actions.onPin(id, pin.h, v)}
            />
          </div>
          <Hint>{tr("autoLayout.pinnedHint")}</Hint>
        </>
      ) : stretch ? (
        <>
          <SegmentedControl label={tr("common.width")} value={width} options={[fixed, fill]} onChange={(w) => actions.onItem(id, { width: w === "fill" ? "fill" : null })} />
          <SegmentedControl
            label={tr("common.height")}
            value={height}
            options={[fixed, fill, ...(hug ? [{ label: tr("autoLayout.hug"), value: "hug" as const, title: tr("autoLayout.hugTextTitle") }] : [])]}
            onChange={(h) => actions.onItem(id, { height: h === "fixed" ? null : h })}
          />
        </>
      ) : (
        <Hint>{tr("autoLayout.keepsSize")}</Hint>
      )}
    </div>
  );
};
