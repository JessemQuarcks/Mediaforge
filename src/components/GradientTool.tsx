import { useEffect, useRef, useState } from "react";
import type { ReactNode } from "react";
import type { ToolId } from "../lib/tools";
import type { Pt } from "../lib/annotations/model";
import { PX_PER_MM } from "../lib/units";
import { track } from "../lib/track";
import { setInfoGesture } from "../lib/info/store";

/** A gradient's line on the label, mm: from `a` to `b`. */
export interface GradientDragLine {
  a: Pt;
  b: Pt;
}

/** The Gradient tool on the canvas: what it can re-drag, and what a drag does. */
export interface CanvasGradient {
  /** The line of the gradient fill layer in reach (the selected one), shown with handles; null when there is none. */
  line: GradientDragLine | null;
  /**
   * A drag from `a` to `b` (label mm). "move" while the button is down —
   * the fill is shown, nothing is written — and "end" when it is let go.
   */
  onDrag: (line: GradientDragLine, phase: "move" | "end") => void;
  /** The drag was abandoned (Esc): put back what was there. */
  onCancel: () => void;
}

/** Pointer travel, screen px, before a press becomes a drag. */
const DRAG_THRESHOLD_PX = 3;
/** How near a handle a press has to be to take hold of it, screen px. */
const HANDLE_REACH_PX = 9;

/** `p` moved onto the nearest multiple of 45° from `from`, keeping its distance. */
const constrain = (from: Pt, p: Pt): Pt => {
  const d = Math.hypot(p.x - from.x, p.y - from.y);
  const step = Math.PI / 4;
  const angle = Math.round(Math.atan2(p.y - from.y, p.x - from.x) / step) * step;
  return { x: from.x + Math.cos(angle) * d, y: from.y + Math.sin(angle) * d };
};

/**
 * The Gradient tool. Drag across the label: the gradient runs from where
 * the press began to where it is let go, and is shown as it is dragged.
 * Shift keeps the line to 45° steps; Esc abandons the drag.
 *
 * With a gradient fill layer selected, its line is drawn with a handle at
 * each end: drag a handle to move that end, or drag anywhere else to lay the
 * line out afresh.
 */
export const useGradientDragTool = ({
  tool,
  gradient,
  hidden,
  scale,
  pointToMm,
}: {
  tool: ToolId;
  gradient: CanvasGradient | undefined;
  /** Something else owns the canvas (cropping it): the tool does nothing. */
  hidden: boolean;
  /** The canvas zoom: screen px per label px. */
  scale: number;
  pointToMm: (clientX: number, clientY: number) => Pt;
}) => {
  const [draft, setDraft] = useState<GradientDragLine | null>(null);
  const latest = useRef(gradient);
  latest.current = gradient;

  // The Info panel shows the line's length and angle as it is dragged.
  useEffect(() => {
    setInfoGesture("gradient", draft ? { kind: "line", tool: "gradient", a: draft.a, b: draft.b } : null);
    return () => setInfoGesture("gradient", null);
  }, [draft]);
  const active = tool === "gradient" && !!gradient && !hidden;

  const onPointerDown = (event: React.PointerEvent): boolean => {
    if (!active || event.button !== 0) return false;
    event.preventDefault();
    const from = { clientX: event.clientX, clientY: event.clientY };
    const press = pointToMm(event.clientX, event.clientY);
    const existing = latest.current?.line ?? null;
    const reach = HANDLE_REACH_PX / (PX_PER_MM * scale);
    const near = (p: Pt) => Math.hypot(p.x - press.x, p.y - press.y) <= reach;
    // The far end is tried first: on a short line the two handles overlap, and it is the one on top.
    const held: "a" | "b" | null = existing ? (near(existing.b) ? "b" : near(existing.a) ? "a" : null) : null;
    let moved = false;
    let cancelled = false;
    let line: GradientDragLine | null = null;

    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape" || cancelled) return;
      e.preventDefault();
      e.stopPropagation();
      cancelled = true;
      setDraft(null);
      if (moved) latest.current?.onCancel();
    };
    window.addEventListener("keydown", onKey, true);

    track(
      (e) => {
        if (cancelled) return;
        if (!moved && Math.hypot(e.clientX - from.clientX, e.clientY - from.clientY) < DRAG_THRESHOLD_PX) return;
        moved = true;
        const p = pointToMm(e.clientX, e.clientY);
        if (held && existing) {
          const fixed = held === "a" ? existing.b : existing.a;
          const end = e.shiftKey ? constrain(fixed, p) : p;
          line = held === "a" ? { a: end, b: fixed } : { a: fixed, b: end };
        } else {
          line = { a: press, b: e.shiftKey ? constrain(press, p) : p };
        }
        setDraft(line);
        latest.current?.onDrag(line, "move");
      },
      () => {
        window.removeEventListener("keydown", onKey, true);
        setDraft(null);
        // A click without a drag lays nothing down.
        if (cancelled || !moved || !line) return;
        latest.current?.onDrag(line, "end");
      }
    );
    return true;
  };

  const overlay = (px: (mm: number) => number): ReactNode => {
    if (!active) return null;
    const line = draft ?? gradient?.line ?? null;
    if (!line) return null;
    const [ax, ay, bx, by] = [px(line.a.x), px(line.a.y), px(line.b.x), px(line.b.y)];
    return (
      <svg data-gradient-line="" className="pointer-events-none absolute left-0 top-0 overflow-visible" width="1" height="1">
        <line x1={ax} y1={ay} x2={bx} y2={by} stroke="#ffffff" strokeWidth={3} opacity={0.75} />
        <line x1={ax} y1={ay} x2={bx} y2={by} stroke="#111827" strokeWidth={1} />
        {/* The start is a ring, the end a solid dot: which way the gradient runs. */}
        <circle data-gradient-handle="a" cx={ax} cy={ay} r={4.5} fill="#ffffff" stroke="#111827" strokeWidth={1.25} />
        <circle data-gradient-handle="b" cx={bx} cy={by} r={4.5} fill="#111827" stroke="#ffffff" strokeWidth={1.5} />
      </svg>
    );
  };

  return { onPointerDown, overlay, dragging: draft !== null };
};
