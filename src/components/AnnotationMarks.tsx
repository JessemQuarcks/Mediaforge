import type { Annotations, Unit } from "../types";
import type { Mark } from "../lib/annotations/model";
import { annotationMarks, MARK, MARK_COLORS, sweepOf } from "../lib/annotations/model";
import { PX_PER_MM } from "../lib/units";

const FONT_FAMILY = "system-ui, -apple-system, 'Segoe UI', Roboto, sans-serif";

/**
 * Annotation marks as SVG, to go inside an <svg>. `k` is user units per
 * label mm and `s` user units per mark px: the canvas draws in screen px
 * (`k` follows the zoom, `s` is 1); paper draws in mm.
 */
export const AnnotationMarks = ({ marks, k, s }: { marks: Mark[]; k: number; s: number }) => (
  <g fontFamily={FONT_FAMILY} fontSize={MARK.font * s} strokeLinecap="round" strokeLinejoin="round">
    {marks.map((m, i) => {
      switch (m.kind) {
        case "line": {
          const at = { x1: m.a.x * k, y1: m.a.y * k, x2: m.b.x * k, y2: m.b.y * k };
          return (
            <g key={i}>
              <line {...at} stroke={MARK_COLORS.halo} strokeWidth={3.25 * s} />
              <line {...at} stroke={MARK_COLORS.measure} strokeWidth={1.25 * s} />
            </g>
          );
        }
        case "arc": {
          const r = MARK.arc * s;
          const x = m.at.x * k;
          const y = m.at.y * k;
          const sweep = sweepOf(m.from, m.to);
          const d = `M${x + Math.cos(m.from) * r} ${y + Math.sin(m.from) * r}A${r} ${r} 0 0 ${sweep > 0 ? 1 : 0} ${x + Math.cos(m.to) * r} ${y + Math.sin(m.to) * r}`;
          return (
            <g key={i} fill="none">
              <path d={d} stroke={MARK_COLORS.halo} strokeWidth={3 * s} />
              <path d={d} stroke={MARK_COLORS.measure} strokeWidth={s} />
            </g>
          );
        }
        case "end":
          return <circle key={i} cx={m.at.x * k} cy={m.at.y * k} r={MARK.end * s} fill={MARK_COLORS.measure} stroke={MARK_COLORS.halo} strokeWidth={s} />;
        case "label":
          return (
            <text
              key={i}
              x={m.at.x * k + m.dx * s}
              y={m.at.y * k + m.dy * s}
              textAnchor="middle"
              dominantBaseline="central"
              fontWeight={600}
              fill={MARK_COLORS.ink}
              stroke={MARK_COLORS.halo}
              strokeWidth={3 * s}
              paintOrder="stroke"
            >
              {m.text}
            </text>
          );
        case "count":
          return (
            <g key={m.id} data-count-marker={m.text}>
              <circle cx={m.at.x * k} cy={m.at.y * k} r={MARK.count * s} fill={MARK_COLORS.count} stroke={MARK_COLORS.halo} strokeWidth={1.5 * s} />
              <text
                x={m.at.x * k}
                y={m.at.y * k}
                textAnchor="middle"
                dominantBaseline="central"
                fontWeight={600}
                fontSize={(m.text.length > 2 ? MARK.font - 2.5 : MARK.font - 1) * s}
                fill="#ffffff"
              >
                {m.text}
              </text>
            </g>
          );
        case "note": {
          const x = m.at.x * k;
          const y = m.at.y * k;
          const h = MARK.note * s;
          return (
            <g key={m.id} data-note-pin="">
              <rect x={x - h} y={y - h} width={h * 2} height={h * 2} fill={MARK_COLORS.note} stroke={MARK_COLORS.ink} strokeWidth={s} />
              <path
                d={`M${x - h * 0.55} ${y - h * 0.45}H${x + h * 0.55}M${x - h * 0.55} ${y}H${x + h * 0.55}M${x - h * 0.55} ${y + h * 0.45}H${x + h * 0.1}`}
                stroke={MARK_COLORS.ink}
                strokeWidth={s}
                fill="none"
              />
              {m.lines.map((line, n) => (
                <text
                  key={n}
                  x={x + h + 5 * s}
                  y={y - h + (MARK.lineHeight / 2 + n * MARK.lineHeight) * s}
                  dominantBaseline="central"
                  fill={MARK_COLORS.ink}
                  stroke={MARK_COLORS.halo}
                  strokeWidth={3 * s}
                  paintOrder="stroke"
                >
                  {line}
                </text>
              ))}
            </g>
          );
        }
      }
    })}
  </g>
);

/**
 * A design's annotations laid over a label drawn at its real size (the
 * print sheet): fills its positioned parent, with notes written out.
 */
export const AnnotationSheet = ({
  annotations,
  width,
  height,
  unit,
}: {
  annotations: Annotations;
  /** Label size, mm. */
  width: number;
  height: number;
  unit: Unit;
}) => (
  <svg
    aria-hidden="true"
    data-annotation-sheet=""
    viewBox={`0 0 ${width} ${height}`}
    style={{ position: "absolute", left: 0, top: 0, width: `${width}mm`, height: `${height}mm`, overflow: "visible", pointerEvents: "none" }}
  >
    <AnnotationMarks marks={annotationMarks(annotations, unit, { noteText: true })} k={1} s={1 / PX_PER_MM} />
  </svg>
);
