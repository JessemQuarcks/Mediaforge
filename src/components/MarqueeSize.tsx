import type { Unit } from "../types";
import type { SelectionMode } from "../lib/selection/mask";
import type { MarqueeConstraint } from "../lib/selection/marqueeKeys";
import { mmTo } from "../lib/info/readouts";
import { fixed, formatCount } from "../i18n/format";
import { tr } from "../i18n";

/**
 * The size of a marquee, beside the pointer, as it is dragged out: its
 * width and height in the document's unit and in the document's pixels —
 * and, in a word, what Shift and Alt are doing to it at that moment.
 *
 * The size is of what will be selected (see `onLabel` in
 * lib/selection/marqueeKeys.ts): the part of the marquee on the label.
 */

export interface MarqueeReadout {
  /** The pointer, in px from the canvas area's top-left corner. */
  x: number;
  y: number;
  /** Too near the right or bottom edge for the readout to fit there: it goes to the other side of the pointer. */
  flipX: boolean;
  flipY: boolean;
  /** The size read out, in mm. */
  width: number;
  height: number;
  shape: "rect" | "ellipse";
  constraint: MarqueeConstraint;
  /** What the marquee does to the selection there is; null when there is none (it starts one). */
  mode: SelectionMode | null;
}

const DECIMALS: Record<Unit, number> = { mm: 1, cm: 2 };

const MarqueeSize = ({ readout, unit, ppi }: { readout: MarqueeReadout; unit: Unit; ppi: number }) => {
  const { width, height, constraint, mode, shape } = readout;
  const len = (mm: number) => fixed(mmTo(mm, unit, ppi), DECIMALS[unit]);
  const px = (mm: number) => formatCount(Math.round(mmTo(mm, "px", ppi)));
  const notes = [
    mode === "add" ? tr("marqueeSize.addingToTheSelection") : mode === "subtract" ? tr("marqueeSize.subtractingFromTheSelection") : mode === "intersect" ? tr("marqueeSize.intersectingWithTheSelection") : null,
    constraint.square ? (shape === "ellipse" ? tr("marqueeSize.circle") : tr("marqueeSize.square")) : null,
    constraint.fromCenter ? tr("marqueeSize.fromTheCentre") : null,
  ].filter(Boolean);
  return (
    <div
      // Seen, not announced: it changes with every movement of the pointer. (The Info panel reads the same size.)
      aria-hidden="true"
      data-marquee-size=""
      className="marquee-size pointer-events-none absolute z-40 whitespace-nowrap rounded-[6px] border border-[var(--border-strong)] bg-[var(--surface)] px-2 py-1.5 text-[11px] leading-tight text-[var(--text)] shadow-xl"
      style={{
        left: readout.x,
        top: readout.y,
        // Below and to the right of the pointer, clear of it — or on the other side, near an edge.
        transform: `translate(${readout.flipX ? "calc(-100% - 14px)" : "16px"}, ${readout.flipY ? "calc(-100% - 12px)" : "18px"})`,
      }}
    >
      {/* (Real spaces between the parts, so the line reads right as plain text too.) */}
      <div className="flex items-baseline gap-3 tabular-nums">
        <span>
          <span className="text-[var(--text-faint)]">{tr("marqueeSize.w")}</span> <span className="font-semibold">{len(width)}</span>
          {/* i18n-ignore */} {unit}
        </span>{" "}
        <span>
          <span className="text-[var(--text-faint)]">{tr("marqueeSize.h")}</span> <span className="font-semibold">{len(height)}</span>
          {/* i18n-ignore */} {unit}
        </span>
      </div>
      <div className="mt-0.5 tabular-nums text-[var(--text-dim)]">{tr("marqueeSize.widthByHeightPx", { width: px(width), height: px(height) })}</div>
      {notes.length > 0 && <div className="mt-0.5 text-[var(--accent)]">{notes.join(" · ")}</div>}
    </div>
  );
};

export default MarqueeSize;
