import { useId } from "react";
import type { DielinePath } from "../lib/dieline/model";
import { bleedOf } from "../lib/dieline/model";
import { pathBounds, pathD } from "../lib/paths/bezier";

/**
 * View ▸ Dielines: where the label is cut, drawn over the canvas and never
 * into the artwork. Each dieline is a line in its own colour with its
 * separation's name beside it; around it, a tinted band as wide as its
 * bleed shows how far the artwork has to reach past the cut.
 * Drawn in screen pixels over the label; `px` turns label mm into them.
 */
const DielineOverlay = ({ dielines, px }: { dielines: readonly DielinePath[]; px: (mm: number) => number }) => {
  const uid = useId().replace(/[^A-Za-z0-9_-]/g, "");
  if (dielines.length === 0) return null;
  const toPx = (p: { x: number; y: number }) => ({ x: px(p.x), y: px(p.y) });
  return (
    <svg aria-hidden="true" data-dielines="" className="pointer-events-none absolute left-0 top-0 overflow-visible" width="1" height="1" style={{ zIndex: 4 }}>
      {dielines.map((entry) => {
        const lines = { subpaths: entry.path.subpaths.filter((sp) => sp.points.length > 1) };
        const d = pathD(lines, toPx);
        const bounds = pathBounds(lines);
        const bleed = bleedOf(entry.dieline);
        const reach = px(bleed);
        const mask = `dieline-${uid}-${entry.id}`;
        return (
          <g key={entry.id} data-dieline={entry.dieline.name}>
            {bleed > 0 && bounds && (
              <>
                {/* The band is a wide stroke along the cut, kept to the outside of it. */}
                <mask id={mask} maskUnits="userSpaceOnUse" x={px(bounds.x) - reach - 2} y={px(bounds.y) - reach - 2} width={px(bounds.width) + reach * 2 + 4} height={px(bounds.height) + reach * 2 + 4}>
                  <rect x={px(bounds.x) - reach - 2} y={px(bounds.y) - reach - 2} width={px(bounds.width) + reach * 2 + 4} height={px(bounds.height) + reach * 2 + 4} fill="#fff" />
                  <path d={pathD({ subpaths: lines.subpaths.filter((sp) => sp.closed) }, toPx)} fill="#000" fillRule="evenodd" />
                </mask>
                <path data-dieline-bleed="" d={d} fill="none" stroke={entry.dieline.color} strokeOpacity={0.16} strokeWidth={reach * 2} strokeLinejoin="round" strokeLinecap="round" mask={`url(#${mask})`} />
              </>
            )}
            <path d={d} fill="none" stroke="#fff" strokeOpacity={0.75} strokeWidth={3} strokeLinejoin="round" />
            <path data-dieline-line="" d={d} fill="none" stroke={entry.dieline.color} strokeWidth={1.25} strokeLinejoin="round" />
            {bounds && (
              <text
                x={px(bounds.x)}
                y={px(bounds.y) - reach - 5}
                fontSize={10}
                fontFamily="system-ui, sans-serif"
                fill={entry.dieline.color}
                stroke="#fff"
                strokeWidth={2.5}
                paintOrder="stroke"
              >
                {entry.dieline.name}
              </text>
            )}
          </g>
        );
      })}
    </svg>
  );
};

export default DielineOverlay;
