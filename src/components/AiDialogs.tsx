import { useState } from "react";
import type { ReactNode } from "react";
import { Modal } from "./Dialogs";
import { Button, NumberInput, Slider, Toggle } from "./controls";
import { Icon } from "./icons";
import type { ModifyKind, RefineSession, RefineUi, RefineView } from "../lib/selection/useSelection";
import type { ExpandBy } from "../lib/ai/useGenerative";
import { tr } from "../i18n";
import { fixed } from "../i18n/format";

const Actions = ({ children }: { children: ReactNode }) => (
  <div className="mt-4 flex justify-end gap-2">{children}</div>
);

const MODIFY_TEXT: Record<ModifyKind, { title: string; label: string; initial: number; max: number }> = {
  expand: { get title() { return tr("aiDialogs.expandSelection"); }, get label() { return tr("aiDialogs.expandBy"); }, initial: 1, max: 100 },
  contract: { get title() { return tr("aiDialogs.contractSelection"); }, get label() { return tr("aiDialogs.contractBy"); }, initial: 1, max: 100 },
  feather: { get title() { return tr("aiDialogs.featherSelection"); }, get label() { return tr("common.featherRadius"); }, initial: 1, max: 50 },
  smooth: { get title() { return tr("aiDialogs.smoothSelection"); }, get label() { return tr("aiDialogs.sampleRadius"); }, initial: 0.5, max: 20 },
  border: { get title() { return tr("aiDialogs.borderSelection"); }, get label() { return tr("common.width"); }, initial: 1, max: 50 },
};

/** Select ▸ Modify ▸ Expand / Contract / Feather / Smooth / Border, in mm. */
export const ModifyDialog = ({
  kind,
  onApply,
  onClose,
}: {
  kind: ModifyKind;
  onApply: (kind: ModifyKind, mm: number) => void;
  onClose: () => void;
}) => {
  const text = MODIFY_TEXT[kind];
  const [value, setValue] = useState(text.initial);
  return (
    <Modal title={text.title} onClose={onClose} width="20rem">
      <form
        onSubmit={(e) => {
          e.preventDefault();
          onApply(kind, value);
          onClose();
        }}
      >
        <NumberInput label={text.label} suffix="mm" value={value} min={0} max={text.max} step={0.1} onChange={setValue} />
        <Actions>
          <Button onClick={onClose}>{tr("common.cancel")}</Button>
          <Button type="submit" variant="primary">
            OK
          </Button>
        </Actions>
      </form>
    </Modal>
  );
};

/** Select ▸ Object by description… (and Sky, pre-filled). */
export const DescribeDialog = ({
  onSelect,
  onClose,
}: {
  onSelect: (prompt: string) => void;
  onClose: () => void;
}) => {
  const [prompt, setPrompt] = useState("");
  return (
    <Modal title={tr("common.selectByDescription")} onClose={onClose} width="24rem">
      <form
        onSubmit={(e) => {
          e.preventDefault();
          if (!prompt.trim()) return;
          onSelect(prompt);
          onClose();
        }}
        className="flex flex-col gap-2"
      >
        <label htmlFor="describe-prompt" className="text-[11px] font-medium text-[var(--text-dim)]">
          {tr("aiDialogs.whatShouldBeSelected")}
        </label>
        <input
          id="describe-prompt"
          autoFocus
          value={prompt}
          onChange={(e) => setPrompt(e.target.value)}
          placeholder={tr("aiDialogs.theLemonsBottlePeopleText")}
          className="rounded-[var(--radius)] border border-[var(--border)] bg-[var(--surface-2)] px-2 py-1.5 text-[12px] text-[var(--text)] focus:border-[var(--accent)] focus:outline-none"
        />
        <p className="text-[10.5px] text-[var(--text-faint)]">{tr("aiDialogs.everyMatchingObjectIsSelectedHold")}</p>
        <Actions>
          <Button onClick={onClose}>{tr("common.cancel")}</Button>
          <Button type="submit" variant="primary" disabled={!prompt.trim()}>
            {tr("common.select")}
          </Button>
        </Actions>
      </form>
    </Modal>
  );
};

/** Generative expand: how far to grow an image on each side, and what to fill with. */
export const ExpandDialog = ({
  name,
  size,
  onExpand,
  onClose,
}: {
  name: string;
  size: { width: number; height: number };
  onExpand: (by: ExpandBy, prompt: string) => void;
  onClose: () => void;
}) => {
  const quarter = Math.round(Math.min(size.width, size.height) * 25) / 100;
  const [by, setBy] = useState<ExpandBy>({ left: quarter, top: 0, right: quarter, bottom: 0 });
  const [prompt, setPrompt] = useState("");
  const set = (k: keyof ExpandBy) => (v: number) => setBy((b) => ({ ...b, [k]: v }));
  return (
    <Modal title={tr("aiDialogs.generativeExpandName", { name })} onClose={onClose} width="24rem">
      <form
        onSubmit={(e) => {
          e.preventDefault();
          onExpand(by, prompt);
          onClose();
        }}
        className="flex flex-col gap-3"
      >
        <div className="grid grid-cols-2 gap-2">
          <NumberInput label={tr("common.left")} suffix="mm" value={by.left} min={0} max={500} step={0.5} allowMin onChange={set("left")} />
          <NumberInput label={tr("common.right")} suffix="mm" value={by.right} min={0} max={500} step={0.5} allowMin onChange={set("right")} />
          <NumberInput label={tr("common.top")} suffix="mm" value={by.top} min={0} max={500} step={0.5} allowMin onChange={set("top")} />
          <NumberInput label={tr("common.bottom")} suffix="mm" value={by.bottom} min={0} max={500} step={0.5} allowMin onChange={set("bottom")} />
        </div>
        <p className="text-[11px] text-[var(--text-dim)]">
          {tr("aiDialogs.newSizeWidthHeightMm", { width: fixed((size.width + by.left + by.right), 1), height: fixed((size.height + by.top + by.bottom), 1) })}
        </p>
        <label htmlFor="expand-prompt" className="text-[11px] font-medium text-[var(--text-dim)]">
          {tr("aiDialogs.promptOptional")}
        </label>
        <input
          id="expand-prompt"
          value={prompt}
          onChange={(e) => setPrompt(e.target.value)}
          placeholder={tr("aiDialogs.leaveEmptyToContinueThePicture")}
          className="rounded-[var(--radius)] border border-[var(--border)] bg-[var(--surface-2)] px-2 py-1.5 text-[12px] text-[var(--text)] focus:border-[var(--accent)] focus:outline-none"
        />
        <Actions>
          <Button onClick={onClose}>{tr("common.cancel")}</Button>
          <Button type="submit" variant="primary" disabled={by.left + by.right + by.top + by.bottom <= 0}>
            <Icon name="sparkle" size={12} /> {tr("common.expand")}
          </Button>
        </Actions>
      </form>
    </Modal>
  );
};

const VIEWS: { value: RefineView; label: string }[] = [
  { value: "overlay", get label() { return tr("common.overlay"); } },
  { value: "black", get label() { return tr("aiDialogs.onBlack"); } },
  { value: "white", get label() { return tr("aiDialogs.onWhite"); } },
  { value: "bw", get label() { return tr("common.blackWhite2"); } },
  { value: "ants", get label() { return tr("aiDialogs.marchingAnts"); } },
];

export type RefineOutput = "selection" | "mask" | "layer";

/**
 * Select and Mask. A floating panel rather than a modal, so the label stays
 * visible with the live preview drawn over it.
 */
export const SelectAndMaskPanel = ({
  session,
  canMatte,
  busy,
  hasLayer,
  onChange,
  onRefineHair,
  onCancel,
  onApply,
}: {
  session: RefineSession;
  /** The AI matting model is available. */
  canMatte: boolean;
  busy: boolean;
  /** A layer is selected (mask outputs need one). */
  hasLayer: boolean;
  onChange: (patch: { settings?: Partial<RefineUi>; view?: RefineView; opacity?: number }) => void;
  onRefineHair: () => void;
  onCancel: () => void;
  onApply: (output: RefineOutput) => void;
}) => {
  const [output, setOutput] = useState<RefineOutput>(hasLayer ? "mask" : "selection");
  const s = session.settings;
  return (
    <section
      role="dialog"
      aria-label={tr("common.selectAndMask2")}
      className="absolute right-3 top-3 z-40 flex max-h-[calc(100%-1.5rem)] w-72 flex-col overflow-hidden rounded-[calc(var(--radius)+2px)] border border-[var(--border)] bg-[var(--surface)] shadow-2xl"
    >
      <header className="flex items-center gap-2 border-b border-[var(--border)] px-3 py-2">
        <Icon name="refine" size={13} />
        <h2 className="text-[12px] font-semibold">{tr("common.selectAndMask2")}</h2>
      </header>
      <div className="flex flex-col gap-3 overflow-y-auto p-3">
        <label className="flex flex-col gap-1 text-[11px] font-medium text-[var(--text-dim)]">
          {tr("common.view")}
          <select
            value={session.view}
            onChange={(e) => onChange({ view: e.target.value as RefineView })}
            className="rounded-[var(--radius)] border border-[var(--border)] bg-[var(--surface-2)] px-2 py-1 text-[11.5px] text-[var(--text)]"
          >
            {VIEWS.map((v) => (
              <option key={v.value} value={v.value}>
                {v.label}
              </option>
            ))}
          </select>
        </label>
        {session.view !== "ants" && session.view !== "bw" && (
          <Slider label={tr("common.opacity")} value={session.opacity} min={0} max={100} suffix="%" onChange={(opacity) => onChange({ opacity })} />
        )}

        <h3 className="text-[10px] font-semibold uppercase tracking-[0.07em] text-[var(--text-faint)]">{tr("aiDialogs.edgeDetection")}</h3>
        <Slider label={tr("common.radius")} value={s.radiusMm} min={0} max={10} step={0.1} suffix=" mm" resetTo={0} onChange={(radiusMm) => onChange({ settings: { radiusMm } })} />
        <Toggle label={tr("aiDialogs.fineDetailHairFur")} checked={s.hair} onChange={(hair) => onChange({ settings: { hair } })} />
        <Button onClick={onRefineHair} disabled={busy} title={canMatte ? tr("aiDialogs.aiMattingModelOnTheLocal") : tr("aiDialogs.builtInHairFilterNoAi")}>
          <Icon name="sparkle" size={12} /> {tr("common.refineHair")}
        </Button>

        <h3 className="text-[10px] font-semibold uppercase tracking-[0.07em] text-[var(--text-faint)]">{tr("aiDialogs.globalRefinements")}</h3>
        <Slider label={tr("common.smooth")} value={s.smoothMm} min={0} max={5} step={0.05} suffix=" mm" resetTo={0} onChange={(smoothMm) => onChange({ settings: { smoothMm } })} />
        <Slider label={tr("common.feather")} value={s.featherMm} min={0} max={10} step={0.05} suffix=" mm" resetTo={0} onChange={(featherMm) => onChange({ settings: { featherMm } })} />
        <Slider label={tr("common.contrast")} value={s.contrast} min={0} max={100} suffix="%" resetTo={0} onChange={(contrast) => onChange({ settings: { contrast } })} />
        <Slider label={tr("aiDialogs.shiftEdge")} value={s.shiftEdge} min={-100} max={100} suffix="%" resetTo={0} onChange={(shiftEdge) => onChange({ settings: { shiftEdge } })} />

        <label className="flex flex-col gap-1 text-[11px] font-medium text-[var(--text-dim)]">
          {tr("aiDialogs.outputTo")}
          <select
            value={output}
            onChange={(e) => setOutput(e.target.value as RefineOutput)}
            className="rounded-[var(--radius)] border border-[var(--border)] bg-[var(--surface-2)] px-2 py-1 text-[11.5px] text-[var(--text)]"
          >
            <option value="selection">{tr("common.selection")}</option>
            <option value="mask" disabled={!hasLayer}>
              {tr("aiDialogs.layerMask")}
            </option>
            <option value="layer" disabled={!hasLayer}>
              {tr("aiDialogs.newLayerWithMask")}
            </option>
          </select>
        </label>
      </div>
      <footer className="flex justify-end gap-2 border-t border-[var(--border)] px-3 py-2">
        <Button onClick={onCancel}>{tr("common.cancel")}</Button>
        <Button variant="primary" onClick={() => onApply(output)} disabled={busy}>
          OK
        </Button>
      </footer>
    </section>
  );
};
