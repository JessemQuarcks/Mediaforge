/**
 * The Paths panel's dialogs, as in Photoshop: Make Selection, Fill Path,
 * Stroke Path, Make Work Path and Save Path.
 */
import { useState } from "react";
import type { ReactNode } from "react";
import { Modal } from "./Dialogs";
import { Button, ColorInput, NumberInput, Select, TextInput, Toggle } from "./controls";
import type { SelectionMode } from "../lib/selection/mask";
import type { BlendMode } from "../lib/brush";
import { BLEND_MODES } from "../lib/brush";
import { tr } from "../i18n";

const Actions = ({ children }: { children: ReactNode }) => <div className="mt-4 flex justify-end gap-2">{children}</div>;

const OkCancel = ({ onClose, ok = "OK" }: { onClose: () => void; ok?: string }) => (
  <Actions>
    <Button onClick={onClose}>{tr("common.cancel")}</Button>
    <Button type="submit" variant="primary">
      {ok}
    </Button>
  </Actions>
);

export interface MakeSelectionOptions {
  /** mm */
  feather: number;
  antiAlias: boolean;
  mode: SelectionMode;
}

/** Paths ▸ Make Selection… */
export const MakeSelectionDialog = ({
  hasSelection,
  onApply,
  onClose,
}: {
  hasSelection: boolean;
  onApply: (options: MakeSelectionOptions) => void;
  onClose: () => void;
}) => {
  const [feather, setFeather] = useState(0);
  const [antiAlias, setAntiAlias] = useState(true);
  const [mode, setMode] = useState<SelectionMode>("new");
  return (
    <Modal title={tr("pathDialogs.makeSelection")} onClose={onClose} width="22rem">
      <form
        className="flex flex-col gap-3"
        onSubmit={(e) => {
          e.preventDefault();
          onApply({ feather, antiAlias, mode: hasSelection ? mode : "new" });
          onClose();
        }}
      >
        <NumberInput label={tr("common.featherRadius")} suffix="mm" value={feather} min={0} max={50} step={0.1} allowMin onChange={setFeather} />
        <Toggle label={tr("common.antiAliased")} checked={antiAlias} onChange={setAntiAlias} />
        {hasSelection && (
          <Select<SelectionMode>
            label={tr("pathDialogs.operation")}
            value={mode}
            options={[
              { label: tr("pathDialogs.newSelection"), value: "new" },
              { label: tr("pathDialogs.addToSelection"), value: "add" },
              { label: tr("pathDialogs.subtractFromSelection"), value: "subtract" },
              { label: tr("pathDialogs.intersectWithSelection"), value: "intersect" },
            ]}
            onChange={setMode}
          />
        )}
        <OkCancel onClose={onClose} />
      </form>
    </Modal>
  );
};

export type FillContents = "foreground" | "background" | "color" | "white" | "black";

export interface FillPathOptions {
  contents: FillContents;
  color: string;
  /** 0–100 */
  opacity: number;
  blendMode: BlendMode;
  /** mm */
  feather: number;
  antiAlias: boolean;
}

/** Paths ▸ Fill Path… */
export const FillPathDialog = ({
  foreground,
  onApply,
  onClose,
}: {
  foreground: string;
  onApply: (options: FillPathOptions) => void;
  onClose: () => void;
}) => {
  const [o, setO] = useState<FillPathOptions>({
    contents: "foreground",
    color: foreground,
    opacity: 100,
    blendMode: "normal",
    feather: 0,
    antiAlias: true,
  });
  const set = (patch: Partial<FillPathOptions>) => setO((v) => ({ ...v, ...patch }));
  return (
    <Modal title={tr("pathDialogs.fillPath")} onClose={onClose} width="22rem">
      <form
        className="flex flex-col gap-3"
        onSubmit={(e) => {
          e.preventDefault();
          onApply(o);
          onClose();
        }}
      >
        <Select<FillContents>
          label={tr("pathDialogs.contents")}
          value={o.contents}
          options={[
            { label: tr("common.foregroundColour"), value: "foreground" },
            { label: tr("common.backgroundColour"), value: "background" },
            { label: tr("pathDialogs.colour"), value: "color" },
            { label: tr("common.white"), value: "white" },
            { label: tr("common.black"), value: "black" },
          ]}
          onChange={(contents) => set({ contents })}
        />
        {o.contents === "color" && <ColorInput label={tr("common.colour")} value={o.color} onChange={(color) => set({ color })} />}
        <Select<BlendMode> label={tr("common.mode")} value={o.blendMode} options={BLEND_MODES} onChange={(blendMode) => set({ blendMode })} />
        <NumberInput label={tr("common.opacity")} suffix="%" value={o.opacity} min={1} max={100} step={1} integer onChange={(opacity) => set({ opacity })} />
        <NumberInput label={tr("common.featherRadius")} suffix="mm" value={o.feather} min={0} max={50} step={0.1} allowMin onChange={(feather) => set({ feather })} />
        <Toggle label={tr("common.antiAliased")} checked={o.antiAlias} onChange={(antiAlias) => set({ antiAlias })} />
        <OkCancel onClose={onClose} />
      </form>
    </Modal>
  );
};

export interface StrokePathOptions {
  tool: "brush" | "eraser";
  simulatePressure: boolean;
}

/** Paths ▸ Stroke Path… — strokes with the Brush (or Eraser) and its current settings. */
export const StrokePathDialog = ({
  onApply,
  onClose,
}: {
  onApply: (options: StrokePathOptions) => void;
  onClose: () => void;
}) => {
  const [o, setO] = useState<StrokePathOptions>({ tool: "brush", simulatePressure: false });
  return (
    <Modal title={tr("pathDialogs.strokePath")} onClose={onClose} width="22rem">
      <form
        className="flex flex-col gap-3"
        onSubmit={(e) => {
          e.preventDefault();
          onApply(o);
          onClose();
        }}
      >
        <Select<StrokePathOptions["tool"]>
          label={tr("pathDialogs.tool")}
          value={o.tool}
          options={[
            { label: tr("common.brush"), value: "brush" },
            { label: tr("common.eraser"), value: "eraser" },
          ]}
          onChange={(tool) => setO((v) => ({ ...v, tool }))}
        />
        <Toggle
          label={tr("pathDialogs.simulatePressureTaperBothEnds")}
          checked={o.simulatePressure}
          onChange={(simulatePressure) => setO((v) => ({ ...v, simulatePressure }))}
        />
        <p className="text-[11px] leading-snug text-[var(--text-faint)]">
          {tr("pathDialogs.usesTheBrushSizeTipColour")}
        </p>
        <OkCancel onClose={onClose} />
      </form>
    </Modal>
  );
};

/** Paths ▸ Make Work Path… from the selection. Tolerance in selection pixels. */
export const MakeWorkPathDialog = ({ onApply, onClose }: { onApply: (tolerance: number) => void; onClose: () => void }) => {
  const [tolerance, setTolerance] = useState(2);
  return (
    <Modal title={tr("common.makeWorkPath")} onClose={onClose} width="20rem">
      <form
        className="flex flex-col gap-3"
        onSubmit={(e) => {
          e.preventDefault();
          onApply(tolerance);
          onClose();
        }}
      >
        <NumberInput
          label={tr("common.tolerance")}
          suffix="px"
          value={tolerance}
          min={0.5}
          max={10}
          step={0.5}
          onChange={setTolerance}
          hint={tr("pathDialogs.lowerFollowsTheSelectionMoreClosely")}
        />
        <OkCancel onClose={onClose} />
      </form>
    </Modal>
  );
};

/** Save Path… (or Rename Path…). */
export const PathNameDialog = ({
  title,
  initial,
  onApply,
  onClose,
}: {
  title: string;
  initial: string;
  onApply: (name: string) => void;
  onClose: () => void;
}) => {
  const [name, setName] = useState(initial);
  return (
    <Modal title={title} onClose={onClose} width="20rem">
      <form
        className="flex flex-col gap-3"
        onSubmit={(e) => {
          e.preventDefault();
          if (!name.trim()) return;
          onApply(name.trim());
          onClose();
        }}
      >
        <TextInput label={tr("common.name")} value={name} onChange={setName} />
        <OkCancel onClose={onClose} />
      </form>
    </Modal>
  );
};
