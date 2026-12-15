/**
 * The Slice tool's options bar: the slice picked (its name and where it
 * is), dividing the label or a slice into equal pieces, slices from the
 * guides, and exporting them.
 */
import { useEffect, useState } from "react";
import type { Slice, Unit } from "../types";
import { cleanSliceName, readingOrder, sliceNumber } from "../lib/slices";
import { fromMm, round, toMm } from "../lib/units";
import { BarDivider, Button, InlineNumber } from "./controls";
import { Icon } from "./icons";
import { tr } from "../i18n";
import { numberText } from "../i18n/format";

export interface SliceOptionsProps {
  slices: Slice[];
  selectedId: string | null;
  unit: Unit;
  label: { width: number; height: number };
  /** Guides cross the label, so slices can be made from them. */
  canFromGuides: boolean;
  /** Move, resize or rename a slice (one undo step per change). */
  onPatch: (id: string, patch: Partial<Omit<Slice, "id">>) => void;
  /** Divide the picked slice — or, with none picked, the whole label — into equal pieces. */
  onDivide: (across: number, down: number) => void;
  onFromGuides: () => void;
  onRemove: (id: string) => void;
  onClear: () => void;
  onExport: () => void;
}

const Name = ({ value, placeholder, onChange }: { value: string; placeholder: string; onChange: (name: string) => void }) => {
  const [draft, setDraft] = useState(value);
  useEffect(() => setDraft(value), [value]);
  const commit = () => {
    const clean = cleanSliceName(draft);
    setDraft(clean);
    if (clean !== value) onChange(clean);
  };
  return (
    <label className="flex shrink-0 items-center gap-1.5 text-[11px] text-[var(--text-dim)]">
      {tr("common.name")}
      <input
        aria-label={tr("sliceOptions.sliceName")}
        title={tr("sliceOptions.namesThisSlicesFileOnExport")}
        placeholder={placeholder}
        value={draft}
        onChange={(e) => setDraft(e.target.value)}
        onBlur={commit}
        onKeyDown={(e) => {
          if (e.key === "Enter") e.currentTarget.blur();
          if (e.key === "Escape") {
            setDraft(value);
            e.currentTarget.blur();
          }
        }}
        className="h-6 w-28 rounded-[5px] border border-[var(--border)] bg-[var(--surface-2)] px-1.5 text-[11px] text-[var(--text)] outline-none focus:border-[var(--accent)]"
      />
    </label>
  );
};

const SliceOptions = ({ slices, selectedId, unit, label, canFromGuides, onPatch, onDivide, onFromGuides, onRemove, onClear, onExport }: SliceOptionsProps) => {
  // A carousel is most often a row of three.
  const [across, setAcross] = useState(3);
  const [down, setDown] = useState(1);
  const ordered = readingOrder(slices);
  const index = ordered.findIndex((s) => s.id === selectedId);
  const picked = index >= 0 ? ordered[index] : null;
  const target = picked ?? { x: 0, y: 0, ...label };
  const show = (mm: number) => round(fromMm(mm, unit), unit === "cm" ? 3 : 2);
  const step = unit === "cm" ? 0.1 : 1;
  const set = (key: "x" | "y" | "width" | "height") => (v: number) => picked && onPatch(picked.id, { [key]: toMm(v, unit) });
  const each = `${numberText(show(target.width / across))} × ${numberText(show(target.height / down))} ${unit}`;

  return (
    <>
      <span role="status" aria-label={tr("common.slices")} className="whitespace-nowrap text-[11px] tabular-nums text-[var(--text-dim)]">
        {slices.length === 0 ? tr("sliceOptions.noSlices") : tr("sliceOptions.countSliceSlices", { count: slices.length })}
      </span>
      {picked && (
        <>
          <BarDivider />
          <span className="whitespace-nowrap text-[11px] font-medium text-[var(--text)]">{tr("sliceOptions.sliceIndex", { index: sliceNumber(index, ordered.length) })}</span>
          <Name value={picked.name ?? ""} placeholder={sliceNumber(index, ordered.length)} onChange={(name) => onPatch(picked.id, { name })} />
          <InlineNumber label="X" suffix={unit} value={show(picked.x)} min={0} max={fromMm(label.width, unit)} step={step} onChange={set("x")} />
          <InlineNumber label="Y" suffix={unit} value={show(picked.y)} min={0} max={fromMm(label.height, unit)} step={step} onChange={set("y")} />
          <InlineNumber label="W" suffix={unit} value={show(picked.width)} min={0.1} max={fromMm(label.width, unit)} step={step} onChange={set("width")} />
          <InlineNumber label="H" suffix={unit} value={show(picked.height)} min={0.1} max={fromMm(label.height, unit)} step={step} onChange={set("height")} />
          <Button onClick={() => onRemove(picked.id)} title={tr("sliceOptions.deleteThisSlice")}>
            <Icon name="trash" size={12} /> {tr("common.delete")}
          </Button>
        </>
      )}
      <BarDivider />
      <span role="group" aria-label={tr("sliceOptions.divide")} className="flex shrink-0 items-center gap-1.5">
        <span className="whitespace-nowrap text-[11px] text-[var(--text-faint)]">{picked ? tr("sliceOptions.divideSlice") : tr("sliceOptions.divideLabel")}</span>
        <InlineNumber label={tr("sliceOptions.across")} value={across} min={1} max={50} integer onChange={setAcross} />
        <InlineNumber label={tr("common.down")} value={down} min={1} max={50} integer onChange={setDown} />
        <Button
          onClick={() => onDivide(across, down)}
          disabled={across * down < 2}
          title={
            picked
              ? tr("sliceOptions.replaceThisSliceWithAcrossEqual", { across: across * down, each })
              : tr("sliceOptions.cutTheWholeLabelIntoAcross", { across: across * down, each, count: !!(slices.length) })
          }
        >
          {tr("sliceOptions.divide")}
        </Button>
        <span className="whitespace-nowrap text-[10.5px] tabular-nums text-[var(--text-faint)]">{tr("sliceOptions.eachEach", { each })}</span>
      </span>
      <BarDivider />
      <Button onClick={onFromGuides} disabled={!canFromGuides} title={tr("sliceOptions.cutTheLabelAlongEveryGuide")}>
        {tr("sliceOptions.fromGuides")}
      </Button>
      <Button onClick={onClear} disabled={slices.length === 0} title={tr("sliceOptions.deleteEverySlice")}>
        {tr("common.clear")}
      </Button>
      <BarDivider />
      <Button variant="primary" onClick={onExport} disabled={slices.length === 0} title={tr("sliceOptions.exportEverySliceAsAPicture")}>
        {tr("sliceOptions.exportSlices")}
      </Button>
    </>
  );
};

export default SliceOptions;
