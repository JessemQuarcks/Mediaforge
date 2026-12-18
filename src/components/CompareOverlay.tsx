import { memo, useRef } from "react";
import type { LabelDesign } from "../types";
import type { CompareState } from "../lib/compare/compare";
import { beforeClip, clampSplit, fitOver } from "../lib/compare/compare";
import { track } from "../lib/track";
import { PX_PER_MM } from "../lib/units";
import Label from "./Label";
import ProofOverlay from "./ProofOverlay";
import type { CanvasProof } from "./ProofOverlay";
import { tr } from "../i18n";

/** What the canvas needs of the compare view (see lib/compare). */
export interface CanvasCompare extends Pick<CompareState, "view" | "split" | "orientation" | "swapped"> {
  /** The design drawn as "before"; null when there is none to draw. */
  before: LabelDesign | null;
  /** What the before is, in words: "As opened", "Step 12: Curves"… */
  sourceLabel: string;
  onSplit: (split: number) => void;
  onView: (view: CompareState["view"]) => void;
}

const noop = () => {};

/**
 * The "before" picture: another design drawn over the label by the same
 * code that draws the label, and cut off at the divider. It lies under the
 * handles, guides and cursors, and lets every press through: the canvas
 * beneath stays as usable as ever.
 */
export const CompareBefore = memo(function CompareBefore({
  before,
  label,
  number,
  scale,
  compare,
  filter,
  proof,
}: {
  before: LabelDesign;
  /** The size of the label on the canvas, mm. */
  label: { width: number; height: number };
  number: number;
  /** The canvas zoom. */
  scale: number;
  compare: Pick<CompareState, "view" | "split" | "orientation" | "swapped">;
  /** The Channels panel's view filter, which the before is seen through as the label is. */
  filter?: string;
  /** View ▸ Proof Colors: the before is proofed as the label is (when it is the label's size). */
  proof?: CanvasProof | null;
}) {
  const fit = fitOver(before, label);
  return (
    <div
      aria-hidden="true"
      data-testid="compare-before"
      // The canvas's own backdrop, so a see-through before hides the label under it too.
      className="compare-backdrop pointer-events-none absolute inset-0 overflow-hidden"
      style={{ clipPath: beforeClip(compare) }}
    >
      <div
        style={{
          position: "absolute",
          left: fit.x * PX_PER_MM * scale,
          top: fit.y * PX_PER_MM * scale,
          width: before.width * PX_PER_MM,
          height: before.height * PX_PER_MM,
          transform: `scale(${scale * fit.scale})`,
          transformOrigin: "top left",
          filter,
        }}
      >
        <Label design={before} number={number} />
      </div>
      {proof && fit.scale === 1 && <ProofOverlay design={before} number={number} scale={scale} view={proof} paused={false} filter={filter} onCurrent={noop} />}
    </div>
  );
});

const chip = "pointer-events-none absolute whitespace-nowrap rounded-[5px] bg-black/65 px-1.5 py-0.5 text-[10.5px] font-medium leading-tight text-white shadow";

/**
 * The divider between before and after, and the words that say which side
 * is which. It lies over everything on the label, so it can always be caught.
 */
export const CompareDivider = ({ compare }: { compare: CanvasCompare }) => {
  const box = useRef<HTMLDivElement>(null);
  const { view, orientation, swapped, sourceLabel, onSplit } = compare;
  const vertical = orientation === "vertical";
  const p = clampSplit(compare.split);
  const beforeText = tr("compare.beforeSource", { source: sourceLabel });
  const afterText = tr("compare.after");

  const at = (e: { clientX: number; clientY: number }) => {
    const r = box.current?.getBoundingClientRect();
    if (!r || !r.width || !r.height) return p;
    return vertical ? (e.clientX - r.left) / r.width : (e.clientY - r.top) / r.height;
  };

  // Which corner each word sits in: the before's on its side of the divider.
  const first = vertical ? "left-1.5 top-1.5" : "left-1.5 top-1.5";
  const second = vertical ? "right-1.5 top-1.5" : "bottom-1.5 left-1.5";

  return (
    <div ref={box} data-compare-ui="" className="pointer-events-none absolute inset-0 z-[5]">
      {view !== "split" ? (
        <span data-testid="compare-chip" className={`${chip} left-1.5 top-1.5`}>
          {view === "before" ? beforeText : afterText}
        </span>
      ) : (
        <>
          <span data-testid="compare-chip-before" className={`${chip} ${swapped ? second : first}`}>
            {beforeText}
          </span>
          <span data-testid="compare-chip-after" className={`${chip} ${swapped ? first : second}`}>
            {afterText}
          </span>
          <div
            role="slider"
            tabIndex={0}
            aria-label={tr("compare.divider")}
            aria-orientation={vertical ? "horizontal" : "vertical"}
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={Math.round(p * 100)}
            title={tr("compare.dragTheDivider")}
            className="pointer-events-auto absolute touch-none"
            style={
              vertical
                ? { left: `${p * 100}%`, top: 0, bottom: 0, width: 16, marginLeft: -8, cursor: "ew-resize" }
                : { top: `${p * 100}%`, left: 0, right: 0, height: 16, marginTop: -8, cursor: "ns-resize" }
            }
            onPointerDown={(e) => {
              if (e.button !== 0) return;
              // The divider's own drag: nothing on the canvas beneath hears of it.
              e.stopPropagation();
              // (And it takes no focus from a drag: its focus ring is for the keyboard.)
              e.preventDefault();
              track(
                (ev) => onSplit(at(ev)),
                () => {}
              );
            }}
            onDoubleClick={(e) => {
              e.stopPropagation();
              onSplit(0.5);
            }}
            onKeyDown={(e) => {
              const step = e.shiftKey ? 0.1 : 0.01;
              const back = vertical ? "ArrowLeft" : "ArrowUp";
              const on = vertical ? "ArrowRight" : "ArrowDown";
              let next: number | null = null;
              if (e.key === back) next = p - step;
              else if (e.key === on) next = p + step;
              else if (e.key === "Home") next = 0;
              else if (e.key === "End") next = 1;
              if (next === null) return;
              e.preventDefault();
              e.stopPropagation();
              onSplit(next);
            }}
          >
            {/* The line: white with a dark edge, to show on any picture. */}
            <span
              aria-hidden="true"
              className="absolute bg-white"
              style={
                vertical
                  ? { left: 7, top: 0, bottom: 0, width: 2, boxShadow: "0 0 0 1px rgba(0,0,0,0.45)" }
                  : { top: 7, left: 0, right: 0, height: 2, boxShadow: "0 0 0 1px rgba(0,0,0,0.45)" }
              }
            />
            {/* The grip. */}
            <span
              aria-hidden="true"
              className="absolute flex h-7 w-7 items-center justify-center rounded-full border border-black/40 bg-white text-[11px] leading-none text-neutral-700 shadow-md"
              style={vertical ? { left: -6, top: "50%", marginTop: -14 } : { top: -6, left: "50%", marginLeft: -14 }}
            >
              {vertical ? "◂▸" : "▴▾"}
            </span>
          </div>
        </>
      )}
    </div>
  );
};
