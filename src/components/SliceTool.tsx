import { useEffect, useRef, useState } from "react";
import type { ReactNode } from "react";
import type { Slice, Unit } from "../types";
import type { ToolId } from "../lib/tools";
import type { PointSnap, Pt } from "../lib/annotations/model";
import { clampToLabel, MAX_SLICES, MIN_SLICE_MM, readingOrder, sliceLabel } from "../lib/slices";
import { fromMm, newId, round } from "../lib/units";
import { track } from "../lib/track";
import { tr } from "../i18n";
import { numberText } from "../i18n/format";

/** The slices on the canvas: what there is, and what changing them does. */
export interface CanvasSlices {
  data: Slice[];
  /** View ▸ Slices: shown while other tools are in use. */
  show: boolean;
  /** The slice picked with the Slice tool, if any. */
  selected: string | null;
  onSelect: (id: string | null) => void;
  /** Replace the design's slices, as one undo step called `label`. */
  onChange: (next: Slice[], key: string, label: string) => void;
  /** Right-click on a slice. */
  onMenu?: (event: React.MouseEvent, id: string) => void;
}

/** Pointer travel, screen px, before a press becomes a drag. */
const DRAG_THRESHOLD_PX = 3;
/** Half a resize handle's side, screen px. */
const HANDLE = 4;
/** Arrow keys move a slice this far, mm (Shift: ten times as far). */
const NUDGE_MM = 0.5;

type Handle = "n" | "s" | "e" | "w" | "ne" | "nw" | "se" | "sw";
const HANDLES: Handle[] = ["nw", "n", "ne", "e", "se", "s", "sw", "w"];
const CURSORS: Record<Handle, string> = { n: "ns-resize", s: "ns-resize", e: "ew-resize", w: "ew-resize", ne: "nesw-resize", sw: "nesw-resize", nw: "nwse-resize", se: "nwse-resize" };

interface Rect {
  x: number;
  y: number;
  width: number;
  height: number;
}

const isTyping = (target: EventTarget | null) => {
  const el = target as HTMLElement | null;
  return !!el && (/^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName) || el.isContentEditable);
};

/** The nearest line within `tol` of `v`, else `v` on the grid (or as it is). */
const snapValue = (v: number, lines: number[], tol: number, grid: number): number => {
  let best: number | null = null;
  for (const l of lines) if (Math.abs(l - v) <= tol && (best === null || Math.abs(l - v) < Math.abs(best - v))) best = l;
  if (best !== null) return best;
  return grid > 0 ? Math.round(v / grid) * grid : v;
};

/** How far to shift a span [a, b] so whichever of its ends is nearest a line lands on it; 0 when neither is near one. */
const snapShift = (a: number, b: number, lines: number[], tol: number): number => {
  let best: number | null = null;
  for (const l of lines) {
    for (const v of [a, b]) if (Math.abs(l - v) <= tol && (best === null || Math.abs(l - v) < Math.abs(best))) best = l - v;
  }
  return best ?? 0;
};

/**
 * The Slice tool, and the slices drawn over the label. Like the working
 * overlay, slices sit above the label in screen pixels; the label never
 * draws them and they print nowhere.
 *
 * Drag on the label to draw a slice; drag a slice to move it, a handle to
 * resize it. Alt-drag draws a new slice even on top of another. Every edge
 * snaps to the guides, the label's edges and centre, the other slices'
 * edges and — with Snap on — the grid; Ctrl/Cmd held, it goes exactly
 * where the pointer is.
 */
export const useSliceTool = ({
  tool,
  slices,
  label,
  unit,
  hidden,
  pointToMm,
  snap,
}: {
  tool: ToolId;
  slices: CanvasSlices | undefined;
  label: { width: number; height: number };
  unit: Unit;
  /** Something else owns the canvas (cropping it): draw nothing. */
  hidden: boolean;
  pointToMm: (clientX: number, clientY: number) => Pt;
  /** Guides, the label's edges and centre, the grid: what edges snap to besides other slices. */
  snap: () => PointSnap | null;
}) => {
  /** A slice being drawn, moved or resized: shown in place of the stored one with its id (or as a new one). */
  const [draft, setDraft] = useState<Slice | null>(null);
  const latest = useRef({ slices, label });
  latest.current = { slices, label };
  const active = tool === "slice" && !!slices && !hidden;

  /** What edges snap to, with the slices other than `except` among the lines. */
  const lines = (except: string | null, e: { ctrlKey: boolean; metaKey: boolean }): PointSnap | null => {
    if (e.ctrlKey || e.metaKey) return null;
    const base = snap();
    if (!base) return null;
    const others = (latest.current.slices?.data ?? []).filter((s) => s.id !== except);
    return {
      ...base,
      xs: [...base.xs, ...others.flatMap((s) => [s.x, s.x + s.width])],
      ys: [...base.ys, ...others.flatMap((s) => [s.y, s.y + s.height])],
    };
  };
  const at = (e: { clientX: number; clientY: number }, s: PointSnap | null): Pt => {
    const p = pointToMm(e.clientX, e.clientY);
    return s ? { x: snapValue(p.x, s.xs, s.tol, s.grid), y: snapValue(p.y, s.ys, s.tol, s.grid) } : p;
  };
  const travelled = (e: { clientX: number; clientY: number }, from: { clientX: number; clientY: number }) =>
    Math.hypot(e.clientX - from.clientX, e.clientY - from.clientY) >= DRAG_THRESHOLD_PX;
  const keep = (r: Rect) => clampToLabel(r, latest.current.label);

  /** Put a finished draft on the design. */
  const commit = (next: Slice, key: string, labelText: string) => {
    const c = latest.current.slices;
    if (!c) return;
    const exists = c.data.some((s) => s.id === next.id);
    if (!exists && c.data.length >= MAX_SLICES) return;
    const list = exists ? c.data.map((s) => (s.id === next.id ? next : s)) : [...c.data, next];
    const before = c.data.find((s) => s.id === next.id);
    if (before && before.x === next.x && before.y === next.y && before.width === next.width && before.height === next.height) return;
    c.onChange(list, `${key}:${Date.now()}`, labelText);
  };

  /* ---------- drawing a new slice ---------- */

  const onPointerDown = (event: React.PointerEvent): boolean => {
    if (!active || event.button !== 0) return false;
    event.preventDefault();
    const c = latest.current.slices;
    if (c && c.data.length >= MAX_SLICES) return true;
    const from = { clientX: event.clientX, clientY: event.clientY };
    const s0 = lines(null, event);
    const start = at(event, s0);
    const id = newId();
    let drawn: Slice | null = null;
    track(
      (e) => {
        if (!travelled(e, from)) return;
        let end = at(e, lines(null, e));
        if (e.shiftKey) {
          // Shift: a square.
          const side = Math.max(Math.abs(end.x - start.x), Math.abs(end.y - start.y));
          end = { x: start.x + Math.sign(end.x - start.x || 1) * side, y: start.y + Math.sign(end.y - start.y || 1) * side };
        }
        const r = { x: Math.min(start.x, end.x), y: Math.min(start.y, end.y), width: Math.abs(end.x - start.x), height: Math.abs(end.y - start.y) };
        drawn = { id, ...keep(r) };
        setDraft(drawn);
      },
      () => {
        setDraft(null);
        const cur = latest.current.slices;
        // A click on empty space lets go of the picked slice.
        if (!drawn || drawn.width < MIN_SLICE_MM || drawn.height < MIN_SLICE_MM) {
          cur?.onSelect(null);
          return;
        }
        commit(drawn, "slice-add", tr("sliceTool.newSlice"));
        cur?.onSelect(drawn.id);
      }
    );
    return true;
  };

  /* ---------- moving and resizing ---------- */

  const pressSlice = (event: React.PointerEvent, slice: Slice) => {
    // Alt: draw a new slice over this one instead.
    if (event.button !== 0 || event.altKey) return;
    event.stopPropagation();
    event.preventDefault();
    latest.current.slices?.onSelect(slice.id);
    const from = { clientX: event.clientX, clientY: event.clientY };
    const p0 = pointToMm(event.clientX, event.clientY);
    let moved: Slice | null = null;
    track(
      (e) => {
        if (!moved && !travelled(e, from)) return;
        const p = pointToMm(e.clientX, e.clientY);
        const { label: l } = latest.current;
        let x = Math.min(Math.max(slice.x + p.x - p0.x, 0), l.width - slice.width);
        let y = Math.min(Math.max(slice.y + p.y - p0.y, 0), l.height - slice.height);
        const s = lines(slice.id, e);
        if (s) {
          // Either edge onto a line; else the leading edge onto the grid.
          const dx = snapShift(x, x + slice.width, s.xs, s.tol);
          const dy = snapShift(y, y + slice.height, s.ys, s.tol);
          x = dx ? x + dx : s.grid > 0 ? Math.round(x / s.grid) * s.grid : x;
          y = dy ? y + dy : s.grid > 0 ? Math.round(y / s.grid) * s.grid : y;
        }
        moved = { ...slice, ...keep({ x, y, width: slice.width, height: slice.height }) };
        setDraft(moved);
      },
      () => {
        setDraft(null);
        if (moved) commit(moved, `slice-move-${slice.id}`, tr("sliceTool.moveSlice"));
      }
    );
  };

  const pressHandle = (event: React.PointerEvent, slice: Slice, handle: Handle) => {
    if (event.button !== 0) return;
    event.stopPropagation();
    event.preventDefault();
    const from = { clientX: event.clientX, clientY: event.clientY };
    let resized: Slice | null = null;
    track(
      (e) => {
        if (!resized && !travelled(e, from)) return;
        const p = at(e, lines(slice.id, e));
        let x0 = slice.x;
        let y0 = slice.y;
        let x1 = slice.x + slice.width;
        let y1 = slice.y + slice.height;
        if (handle.includes("w")) x0 = Math.min(p.x, x1 - MIN_SLICE_MM);
        if (handle.includes("e")) x1 = Math.max(p.x, x0 + MIN_SLICE_MM);
        if (handle.includes("n")) y0 = Math.min(p.y, y1 - MIN_SLICE_MM);
        if (handle.includes("s")) y1 = Math.max(p.y, y0 + MIN_SLICE_MM);
        resized = { ...slice, ...keep({ x: x0, y: y0, width: x1 - x0, height: y1 - y0 }) };
        setDraft(resized);
      },
      () => {
        setDraft(null);
        if (resized) commit(resized, `slice-resize-${slice.id}`, tr("sliceTool.resizeSlice"));
      }
    );
  };

  /* ---------- keys ---------- */

  // Delete removes the picked slice, arrows nudge it and Esc lets go of it.
  // In the capture phase, so they never also act on the selected layers.
  const selected = slices?.selected ?? null;
  useEffect(() => {
    if (!active || !selected) return;
    const onKey = (event: KeyboardEvent) => {
      const c = latest.current.slices;
      const slice = c?.data.find((s) => s.id === c.selected);
      if (!c || !slice || isTyping(event.target) || event.ctrlKey || event.metaKey || event.altKey) return;
      if ((event.target as HTMLElement | null)?.closest?.('[role="dialog"], [role="menu"]')) return;
      const step = event.shiftKey ? NUDGE_MM * 10 : NUDGE_MM;
      const nudge: Record<string, [number, number]> = { ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, -step], ArrowDown: [0, step] };
      if (event.key === "Delete" || event.key === "Backspace") {
        c.onSelect(null);
        c.onChange(
          c.data.filter((s) => s.id !== slice.id),
          `slice-remove:${Date.now()}`,
          tr("sliceTool.deleteSlice")
        );
      } else if (event.key === "Escape") c.onSelect(null);
      else if (nudge[event.key]) {
        const [dx, dy] = nudge[event.key];
        const { label: l } = latest.current;
        const x = Math.min(Math.max(slice.x + dx, 0), l.width - slice.width);
        const y = Math.min(Math.max(slice.y + dy, 0), l.height - slice.height);
        // Nudges in a row are one undo step.
        c.onChange(
          c.data.map((s) => (s.id === slice.id ? { ...s, x: round(x, 3), y: round(y, 3) } : s)),
          `slice-nudge-${slice.id}`,
          tr("sliceTool.nudgeSlice")
        );
      } else return;
      event.preventDefault();
      event.stopImmediatePropagation();
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [active, selected]);

  /* ---------- drawing them ---------- */

  const overlay = (px: (mm: number) => number): ReactNode => {
    if (!slices || hidden || (!active && !slices.show)) return null;
    let list = slices.data;
    if (draft) list = list.some((s) => s.id === draft.id) ? list.map((s) => (s.id === draft.id ? draft : s)) : [...list, draft];
    const ordered = readingOrder(list);
    const count = ordered.length;
    const fmt = (mm: number) => numberText(round(fromMm(mm, unit), unit === "cm" ? 2 : 1));
    const menu = (id: string) => (e: React.MouseEvent) => {
      if (!active || !slices.onMenu) return;
      e.preventDefault();
      e.stopPropagation();
      slices.onSelect(id);
      slices.onMenu(e, id);
    };
    return (
      <svg data-slices="" className="pointer-events-none absolute left-0 top-0 overflow-visible" width="1" height="1">
        {ordered.map((s, i) => {
          const picked = active && s.id === slices.selected;
          const live = draft?.id === s.id;
          const x = px(s.x);
          const y = px(s.y);
          const w = px(s.x + s.width) - x;
          const h = px(s.y + s.height) - y;
          const name = sliceLabel(s, i, count);
          const badge = s.name ? `${i + 1} · ${s.name}` : name;
          const badgeW = Math.max(18, badge.length * 6.2 + 8);
          const colour = picked || live ? "var(--accent)" : "#0ea5e9";
          return (
            <g key={s.id} data-slice={s.id} data-slice-number={i + 1}>
              <rect x={x + 0.5} y={y + 0.5} width={Math.max(0, w - 1)} height={Math.max(0, h - 1)} fill="none" stroke="#ffffff" strokeWidth={3} opacity={0.6} />
              <rect
                x={x + 0.5}
                y={y + 0.5}
                width={Math.max(0, w - 1)}
                height={Math.max(0, h - 1)}
                fill={picked ? "rgba(14,165,233,0.08)" : "transparent"}
                stroke={colour}
                strokeWidth={picked ? 2 : 1}
                strokeDasharray={picked || live ? undefined : "5 3"}
                pointerEvents={active ? "all" : "none"}
                role={active ? "button" : undefined}
                aria-label={active ? tr("sliceTool.sliceName", { name }) : undefined}
                aria-pressed={active ? picked : undefined}
                style={{ cursor: active ? "move" : undefined }}
                onPointerDown={active ? (e) => pressSlice(e, s) : undefined}
                onContextMenu={menu(s.id)}
              >
                {active && <title>{tr("sliceTool.dragToMoveAltDragDraw")}</title>}
              </rect>
              <rect x={x + 1} y={y + 1} width={badgeW} height={14} rx={2} fill={colour} pointerEvents="none" />
              <text x={x + 5} y={y + 11.5} fontSize={10} fontWeight={600} fill="#ffffff" pointerEvents="none" style={{ fontFamily: "system-ui, sans-serif" }}>
                {badge}
              </text>
              {(picked || live) && (
                <text
                  x={x + w / 2}
                  y={y + h + 14}
                  fontSize={10}
                  textAnchor="middle"
                  fill="var(--accent)"
                  pointerEvents="none"
                  style={{ fontFamily: "system-ui, sans-serif", paintOrder: "stroke" }}
                  stroke="#ffffff"
                  strokeWidth={3}
                >
                  {fmt(s.width)} × {fmt(s.height)} {unit}
                </text>
              )}
              {picked &&
                !live &&
                HANDLES.map((hd) => {
                  const hx = hd.includes("w") ? x : hd.includes("e") ? x + w : x + w / 2;
                  const hy = hd.includes("n") ? y : hd.includes("s") ? y + h : y + h / 2;
                  return (
                    <rect
                      key={hd}
                      role="button"
                      aria-label={tr("sliceTool.resizeSliceNameHd", { name, hd })}
                      x={hx - HANDLE}
                      y={hy - HANDLE}
                      width={HANDLE * 2}
                      height={HANDLE * 2}
                      fill="#ffffff"
                      stroke="var(--accent)"
                      strokeWidth={1.5}
                      pointerEvents="all"
                      style={{ cursor: CURSORS[hd] }}
                      onPointerDown={(e) => pressHandle(e, s, hd)}
                    />
                  );
                })}
            </g>
          );
        })}
      </svg>
    );
  };

  return { active, onPointerDown, overlay };
};
