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
      Name
      <input
        aria-label="Slice name"
        title="Names this slice's file on export. Left empty, it goes by its number."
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
  const each = `${show(target.width / across)} × ${show(target.height / down)} ${unit}`;

  return (
    <>
      <span role="status" aria-label="Slices" className="whitespace-nowrap text-[11px] tabular-nums text-[var(--text-dim)]">
        {slices.length === 0 ? "No slices" : `${slices.length} slice${slices.length === 1 ? "" : "s"}`}
      </span>
      {picked && (
        <>
          <BarDivider />
          <span className="whitespace-nowrap text-[11px] font-medium text-[var(--text)]">Slice {sliceNumber(index, ordered.length)}</span>
          <Name value={picked.name ?? ""} placeholder={sliceNumber(index, ordered.length)} onChange={(name) => onPatch(picked.id, { name })} />
          <InlineNumber label="X" suffix={unit} value={show(picked.x)} min={0} max={fromMm(label.width, unit)} step={step} onChange={set("x")} />
          <InlineNumber label="Y" suffix={unit} value={show(picked.y)} min={0} max={fromMm(label.height, unit)} step={step} onChange={set("y")} />
          <InlineNumber label="W" suffix={unit} value={show(picked.width)} min={0.1} max={fromMm(label.width, unit)} step={step} onChange={set("width")} />
          <InlineNumber label="H" suffix={unit} value={show(picked.height)} min={0.1} max={fromMm(label.height, unit)} step={step} onChange={set("height")} />
          <Button onClick={() => onRemove(picked.id)} title="Delete this slice (Delete)">
            <Icon name="trash" size={12} /> Delete
          </Button>
        </>
      )}
      <BarDivider />
      <span role="group" aria-label="Divide" className="flex shrink-0 items-center gap-1.5">
        <span className="whitespace-nowrap text-[11px] text-[var(--text-faint)]">{picked ? "Divide slice:" : "Divide label:"}</span>
        <InlineNumber label="Across" value={across} min={1} max={50} integer onChange={setAcross} />
        <InlineNumber label="Down" value={down} min={1} max={50} integer onChange={setDown} />
        <Button
          onClick={() => onDivide(across, down)}
          disabled={across * down < 2}
          title={
            picked
              ? `Replace this slice with ${across * down} equal pieces, ${each} each`
              : `Cut the whole label into ${across * down} equal slices, ${each} each${slices.length ? " — in place of the slices there are now" : ""}`
          }
        >
          Divide
        </Button>
        <span className="whitespace-nowrap text-[10.5px] tabular-nums text-[var(--text-faint)]">each {each}</span>
      </span>
      <BarDivider />
      <Button onClick={onFromGuides} disabled={!canFromGuides} title="Cut the label along every guide: one slice to each cell, in place of the slices there are now">
        From guides
      </Button>
      <Button onClick={onClear} disabled={slices.length === 0} title="Delete every slice">
        Clear
      </Button>
      <BarDivider />
      <Button variant="primary" onClick={onExport} disabled={slices.length === 0} title="Export every slice as a picture of its own, or a PDF with a page each">
        Export slices…
      </Button>
    </>
  );
};

export default SliceOptions;
