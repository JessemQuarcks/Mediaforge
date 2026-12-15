import type { Unit } from "../types";
import type { GapHint, SmartHints } from "../lib/smartGuides";
import { fromMm, round } from "../lib/units";
import { numberText } from "../i18n/format";

/** Smart guides are magenta, as in Photoshop, so they never pass for the (cyan) manual guides. */
export const SMART_GUIDE_COLOR = "#ff3ad8";

/** Length of the end ticks on a gap marker, screen px. */
const TICK_PX = 4;

const formatGap = (mm: number, unit: Unit) => numberText(round(fromMm(mm, unit), unit === "cm" ? 2 : 1));

/**
 * The smart guides of a drag in progress: alignment lines through shared
 * edges and centres, and a measured marker on each of a run of equal gaps.
 * Drawn in screen pixels over the label; `px` turns label mm into them.
 */
const SmartGuidesOverlay = ({ hints, px, unit }: { hints: SmartHints; px: (mm: number) => number; unit: Unit }) => (
  <svg
    aria-hidden="true"
    data-smart-guides=""
    className="pointer-events-none absolute left-0 top-0 overflow-visible"
    width="1"
    height="1"
    style={{ zIndex: 5 }}
  >
    {hints.lines.map((l) => {
      const at = Math.round(px(l.at)) + 0.5;
      return l.axis === "x" ? (
        <line key={`x${l.at}`} data-smart-line="x" x1={at} x2={at} y1={px(l.from)} y2={px(l.to)} stroke={SMART_GUIDE_COLOR} strokeWidth={1} shapeRendering="crispEdges" />
      ) : (
        <line key={`y${l.at}`} data-smart-line="y" y1={at} y2={at} x1={px(l.from)} x2={px(l.to)} stroke={SMART_GUIDE_COLOR} strokeWidth={1} shapeRendering="crispEdges" />
      );
    })}
    {hints.gaps.map((g) => (
      <Gap key={`${g.axis}${g.from}:${g.to}`} gap={g} px={px} unit={unit} />
    ))}
  </svg>
);

const Gap = ({ gap, px, unit }: { gap: GapHint; px: (mm: number) => number; unit: Unit }) => {
  const a = px(gap.from);
  const b = px(gap.to);
  const at = Math.round(px(gap.at)) + 0.5;
  const label = formatGap(gap.size, unit);
  const w = label.length * 6 + 8;
  const h = 14;
  const horizontal = gap.axis === "x";
  const cx = horizontal ? (a + b) / 2 : at;
  const cy = horizontal ? at : (a + b) / 2;
  // The label sits beside the marker, so the gap itself stays visible.
  const lx = horizontal ? cx - w / 2 : cx + 6;
  const ly = horizontal ? cy + 5 : cy - h / 2;
  return (
    <g data-smart-gap={gap.axis} data-gap-size={round(gap.size, 2)}>
      {horizontal ? (
        <path
          d={`M${a} ${at}H${b}M${a} ${at - TICK_PX}V${at + TICK_PX}M${b} ${at - TICK_PX}V${at + TICK_PX}`}
          stroke={SMART_GUIDE_COLOR}
          strokeWidth={1}
          fill="none"
        />
      ) : (
        <path
          d={`M${at} ${a}V${b}M${at - TICK_PX} ${a}H${at + TICK_PX}M${at - TICK_PX} ${b}H${at + TICK_PX}`}
          stroke={SMART_GUIDE_COLOR}
          strokeWidth={1}
          fill="none"
        />
      )}
      <rect x={lx} y={ly} width={w} height={h} rx={3} fill={SMART_GUIDE_COLOR} />
      <text x={lx + w / 2} y={ly + h / 2 + 3.5} textAnchor="middle" fontSize={10} fill="#fff">
        {label}
      </text>
    </g>
  );
};

export default SmartGuidesOverlay;
