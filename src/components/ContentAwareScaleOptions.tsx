/**
 * The options bar while Content-Aware Scale runs, as Photoshop's: where the
 * layer is and how big, linked or not; Amount (how much of the change is
 * content-aware); what to protect; skin tones; and Reset / Cancel / Apply.
 */
import { useState } from "react";
import type { TransformSession, TransformValues } from "../lib/freeTransform";
import { frameFromValues, transformValues } from "../lib/freeTransform";
import type { ContentAwareSettings } from "../lib/contentAwareScale/settings";
import { PROTECT_SELECTION } from "../lib/contentAwareScale/settings";
import { BarDivider, Button, InlineNumber, InlineSelect, ToolButton } from "./controls";
import { Icon } from "./icons";
import { tr } from "../i18n";

export interface ContentAwareOptionsProps {
  /** The design's alpha channels, to protect. */
  channels: { id: string; name: string }[];
  /** A pixel selection exists, to protect. */
  hasSelection: boolean;
  /** The layer is being read for the first preview. */
  preparing: boolean;
  onSettings: (patch: Partial<ContentAwareSettings>) => void;
}

const r2 = (v: number) => Math.round(v * 100) / 100;
const NONE = "";

const ContentAwareScaleOptions = ({
  session,
  options,
  onChange,
  onReset,
  onApply,
  onCancel,
}: {
  session: TransformSession;
  options: ContentAwareOptionsProps;
  onChange: (session: TransformSession) => void;
  onReset: () => void;
  onApply: () => void;
  onCancel: () => void;
}) => {
  const settings = session.contentAware!;
  const values = transformValues(session);
  const [linked, setLinked] = useState(false);
  const set = (patch: Partial<TransformValues>) => {
    if (!values) return;
    onChange({ ...session, frame: frameFromValues(session, { ...values, ...patch }) });
  };
  const setSize = (key: "width" | "height", v: number) => {
    if (!values || v <= 0) return;
    if (!linked) return set({ [key]: v });
    // Linked: the other side keeps its proportion to this one.
    const ratio = v / values[key];
    set({ width: values.width * ratio, height: values.height * ratio });
  };

  const protectOptions = [
    { value: NONE, label: tr("common.none") },
    ...(options.hasSelection || settings.protect === PROTECT_SELECTION ? [{ value: PROTECT_SELECTION, label: tr("common.selection") }] : []),
    ...options.channels.map((c) => ({ value: c.id, label: c.name })),
  ];

  return (
    <>
      <span className="text-[11px] font-medium text-[var(--text)]">{tr("contentAwareScale.title")}</span>
      <BarDivider />
      {values && (
        <>
          <InlineNumber label="X" suffix="mm" value={r2(values.x)} min={-10000} max={10000} step={0.5} width="4.5rem" onChange={(x) => set({ x })} />
          <InlineNumber label="Y" suffix="mm" value={r2(values.y)} min={-10000} max={10000} step={0.5} width="4.5rem" onChange={(y) => set({ y })} />
          <InlineNumber label="W" suffix="%" value={r2(values.width)} min={1} max={1000} step={1} width="4.25rem" onChange={(v) => setSize("width", v)} />
          <ToolButton size="sm" pressed={linked} title={tr("contentAwareScale.keepProportions")} onClick={() => setLinked((l) => !l)}>
            <Icon name="link" size={12} />
          </ToolButton>
          <InlineNumber label="H" suffix="%" value={r2(values.height)} min={1} max={1000} step={1} width="4.25rem" onChange={(v) => setSize("height", v)} />
        </>
      )}
      <BarDivider />
      <InlineNumber label={tr("contentAwareScale.amount")} suffix="%" value={settings.amount} min={0} max={100} integer width="3.75rem" onChange={(amount) => options.onSettings({ amount })} />
      <InlineSelect<string>
        label={tr("contentAwareScale.protect")}
        value={settings.protect ?? NONE}
        options={protectOptions}
        onChange={(v) => options.onSettings({ protect: v || null })}
        width="7.5rem"
      />
      <ToolButton size="sm" pressed={settings.skin} title={tr("contentAwareScale.protectSkinTones")} onClick={() => options.onSettings({ skin: !settings.skin })}>
        <Icon name="subject" size={13} />
      </ToolButton>
      {options.preparing && (
        <span role="status" className="text-[11px] text-[var(--text-faint)]">
          {tr("contentAwareScale.preparing")}
        </span>
      )}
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

export default ContentAwareScaleOptions;
