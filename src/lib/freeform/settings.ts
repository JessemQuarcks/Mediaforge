/**
 * The Freeform Gradient tool's settings. They live in the workspace's tool
 * defaults, so the tool comes back as it was left. The colour a new point
 * or node takes is the foreground colour.
 */
import type { FreeformMode } from "../../types";
import { DEFAULT_SPREAD, MAX_MESH_LINES, MAX_SPREAD, MIN_SPREAD } from "./model";

export interface FreeformToolSettings {
  /** What a new freeform gradient starts in. A selected one's own mode is its own. */
  mode: FreeformMode;
  /** The spread a new point is given, as a fraction of the layer's diagonal. */
  spread: number;
  /** The cells of a new freeform gradient's mesh. */
  columns: number;
  rows: number;
}

export const defaultFreeformTool = (): FreeformToolSettings => ({ mode: "points", spread: DEFAULT_SPREAD, columns: 3, rows: 3 });

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const num = (v: unknown, fallback: number, lo: number, hi: number) => (typeof v === "number" && Number.isFinite(v) ? Math.min(hi, Math.max(lo, v)) : fallback);

export const normalizeFreeformTool = (value: unknown): FreeformToolSettings => {
  const d = defaultFreeformTool();
  if (!isRecord(value)) return d;
  return {
    mode: value.mode === "mesh" ? "mesh" : "points",
    spread: num(value.spread, d.spread, MIN_SPREAD, MAX_SPREAD),
    columns: Math.round(num(value.columns, d.columns, 1, MAX_MESH_LINES)),
    rows: Math.round(num(value.rows, d.rows, 1, MAX_MESH_LINES)),
  };
};
