import type { ReactNode } from "react";
import { useEffect, useRef, useState } from "react";
import type { ToolId } from "../lib/tools";
import type { Pt } from "../lib/transform";
import type { FreeformDrag, FreeformHandles, FreeformMods } from "../lib/freeform/useFreeformTool";
import { PX_PER_MM } from "../lib/units";
import { track } from "../lib/track";

/** The Freeform Gradient tool on the canvas: the handles to draw, and what a press does. */
export interface CanvasFreeform {
  /** The selected freeform gradient's handles (label mm); null with none selected. */
  handles: FreeformHandles | null;
  /** A press at `at` (label mm); `reach` is how near a handle counts as on it, mm. A drag to follow, or null. */
  press: (at: Pt, mods: FreeformMods, reach: number) => FreeformDrag | null;
}

/** How near a handle a press has to be to take hold of it, screen px. */
const HANDLE_REACH_PX = 9;
/** Pointer travel, screen px, before a press becomes a drag. */
const DRAG_THRESHOLD_PX = 2;

/**
 * The Freeform Gradient tool. Points: each a dot in its colour, the picked
 * one with its spread as a ring and a knob on the ring to drag it. Mesh:
 * the lattice's lines as the surface bends them, and a diamond at each
 * node. Esc abandons a drag.
 */
export const useFreeformDragTool = ({
  tool,
  freeform,
  hidden,
  scale,
  pointToMm,
}: {
  tool: ToolId;
  freeform: CanvasFreeform | undefined;
  /** Something else owns the canvas (cropping it): the tool does nothing. */
  hidden: boolean;
  scale: number;
  pointToMm: (clientX: number, clientY: number) => Pt;
}) => {
  const latest = useRef(freeform);
  latest.current = freeform;
  const [dragging, setDragging] = useState(false);
  const active = tool === "freeform-gradient" && !!freeform && !hidden;

  // Leaving the tool mid-drag lets go of the drag as it was.
  const current = useRef<FreeformDrag | null>(null);
  useEffect(() => {
    if (!active && current.current) {
      current.current.cancel();
      current.current = null;
      setDragging(false);
    }
  }, [active]);

  const onPointerDown = (event: React.PointerEvent): boolean => {
    if (!active || event.button !== 0) return false;
    event.preventDefault();
    const at = pointToMm(event.clientX, event.clientY);
    const drag = latest.current?.press(at, { alt: event.altKey, shift: event.shiftKey }, HANDLE_REACH_PX / (PX_PER_MM * scale)) ?? null;
    if (!drag) return true;
    current.current = drag;
    setDragging(true);
    const from = { x: event.clientX, y: event.clientY };
    let moved = false;
    let cancelled = false;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape" || cancelled) return;
      e.preventDefault();
      e.stopPropagation();
      cancelled = true;
      drag.cancel();
      current.current = null;
      setDragging(false);
    };
    window.addEventListener("keydown", onKey, true);
    track(
      (e) => {
        if (cancelled) return;
        if (!moved && Math.hypot(e.clientX - from.x, e.clientY - from.y) < DRAG_THRESHOLD_PX) return;
        moved = true;
        drag.move(pointToMm(e.clientX, e.clientY));
      },
      () => {
        window.removeEventListener("keydown", onKey, true);
        if (!cancelled) drag.end();
        current.current = null;
        setDragging(false);
      }
    );
    return true;
  };

  const overlay = (px: (mm: number) => number): ReactNode => {
    const h = active ? latest.current?.handles : null;
    if (!h) return null;
    const P = (p: Pt) => `${px(p.x)},${px(p.y)}`;
    return (
      <svg data-freeform="" data-freeform-mode={h.mode} className="pointer-events-none absolute left-0 top-0 overflow-visible" width="1" height="1" style={{ zIndex: 6 }}>
        <polygon points={h.box.map(P).join(" ")} fill="none" stroke="#111827" strokeOpacity={0.5} strokeDasharray="3 3" />
        {h.lines.map((line, i) => (
          <g key={`l${i}`}>
            <polyline points={line.map(P).join(" ")} fill="none" stroke="#ffffff" strokeOpacity={0.8} strokeWidth={2.5} />
            <polyline data-freeform-line="" points={line.map(P).join(" ")} fill="none" stroke="#111827" strokeOpacity={0.85} strokeWidth={1} />
          </g>
        ))}
        {h.nodes.map((n) => {
          const [x, y] = [px(n.at.x), px(n.at.y)];
          const r = n.selected ? 6 : 4.5;
          return (
            <polygon
              key={`n${n.index}`}
              data-freeform-node={n.index}
              data-selected={n.selected || undefined}
              points={`${x},${y - r} ${x + r},${y} ${x},${y + r} ${x - r},${y}`}
              fill={n.color}
              stroke={n.selected ? "#2563eb" : "#111827"}
              strokeWidth={n.selected ? 2 : 1.25}
            />
          );
        })}
        {h.points.map((p) => {
          const [x, y] = [px(p.at.x), px(p.at.y)];
          return (
            <g key={p.id} data-freeform-point={p.id} data-selected={p.selected || undefined}>
              {p.selected && (
                <>
                  <circle cx={x} cy={y} r={px(p.radius)} fill="none" stroke="#ffffff" strokeOpacity={0.8} strokeWidth={2.5} />
                  <circle data-freeform-spread="" cx={x} cy={y} r={px(p.radius)} fill="none" stroke="#111827" strokeDasharray="4 3" strokeWidth={1} />
                  <circle data-freeform-knob="" cx={px(p.knob.x)} cy={px(p.knob.y)} r={4} fill="#ffffff" stroke="#111827" strokeWidth={1.25} />
                </>
              )}
              <circle cx={x} cy={y} r={p.selected ? 8 : 7} fill="#ffffff" stroke={p.selected ? "#2563eb" : "#111827"} strokeWidth={p.selected ? 2 : 1.25} />
              <circle cx={x} cy={y} r={p.selected ? 5 : 4.5} fill={p.color} />
            </g>
          );
        })}
      </svg>
    );
  };

  return { onPointerDown, overlay, dragging };
};
