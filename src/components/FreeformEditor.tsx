/**
 * A freeform gradient fill layer in the Properties panel: its mode, every
 * point's colour and spread, and the mesh's size. The canvas (the Freeform
 * Gradient tool) is where points and nodes are placed and pulled; this is
 * where they are fine-tuned, or found again.
 */
import type { FreeformMode } from "../types";
import type { FreeformFill } from "../lib/freeform/model";
import { DEFAULT_SPREAD, MAX_MESH_LINES, MAX_SPREAD, MIN_SPREAD, addPoint, meshFromPoints, removePoint, resizeMesh, updatePoint, withMode } from "../lib/freeform/model";
import { Button, ColorInput, NumberInput, SegmentedControl, Slider } from "./controls";
import { tr } from "../i18n";

export const FreeformEditor = ({
  fill,
  size,
  onChange,
}: {
  fill: FreeformFill;
  /** The layer's box, mm: distances (and so a mesh made from the points) are measured in it. */
  size: { width: number; height: number };
  onChange: (fill: FreeformFill) => void;
}) => (
  <>
    <SegmentedControl<FreeformMode>
      label={tr("common.mode")}
      value={fill.mode}
      options={[
        { label: tr("freeform.points"), value: "points" },
        { label: tr("freeform.mesh"), value: "mesh" },
      ]}
      onChange={(mode) => onChange(withMode(fill, mode))}
    />
    {fill.mode === "points" ? (
      <>
        {fill.points.length === 0 && <p className="text-[11px] text-[var(--text-faint)]">{tr("freeform.noPointsYet")}</p>}
        <ol className="flex flex-col gap-2" aria-label={tr("freeform.points")}>
          {fill.points.map((p, i) => (
            <li key={p.id} className="flex flex-col gap-1 rounded-[6px] border border-[var(--border)] p-1.5" data-freeform-row={p.id}>
              <div className="flex items-end gap-1.5">
                <div className="min-w-0 flex-1">
                  <ColorInput label={tr("freeform.pointN", { n: i + 1 })} value={p.color} onChange={(color) => onChange(updatePoint(fill, p.id, { color }))} />
                </div>
                <Button onClick={() => onChange(removePoint(fill, p.id))} title={tr("freeform.deletePoint")}>
                  {tr("common.delete")}
                </Button>
              </div>
              <Slider
                label={tr("freeform.spread")}
                value={Math.round(p.spread * 100)}
                min={Math.round(MIN_SPREAD * 100)}
                max={Math.round(MAX_SPREAD * 100)}
                suffix="%"
                resetTo={Math.round(DEFAULT_SPREAD * 100)}
                onChange={(v) => onChange(updatePoint(fill, p.id, { spread: v / 100 }))}
              />
            </li>
          ))}
        </ol>
        <Button onClick={() => onChange(addPoint(fill, { x: 0.5, y: 0.5, color: "#ffffff", spread: DEFAULT_SPREAD }))}>{tr("freeform.addPointInTheMiddle")}</Button>
      </>
    ) : (
      <>
        <NumberInput label={tr("freeform.columns")} value={fill.mesh.columns} min={1} max={MAX_MESH_LINES} integer allowMin onChange={(c) => onChange({ ...fill, mesh: resizeMesh(fill.mesh, c, fill.mesh.rows) })} />
        <NumberInput label={tr("freeform.rows")} value={fill.mesh.rows} min={1} max={MAX_MESH_LINES} integer allowMin onChange={(r) => onChange({ ...fill, mesh: resizeMesh(fill.mesh, fill.mesh.columns, r) })} />
        <Button onClick={() => onChange({ ...fill, mesh: meshFromPoints(fill.points, fill.mesh.columns, fill.mesh.rows, size) })} title={tr("freeform.resetMeshHint")}>
          {tr("freeform.resetMeshFromPoints")}
        </Button>
      </>
    )}
    <p className="text-[11px] leading-snug text-[var(--text-faint)]">{tr("freeform.editOnTheCanvas")}</p>
  </>
);

export default FreeformEditor;
