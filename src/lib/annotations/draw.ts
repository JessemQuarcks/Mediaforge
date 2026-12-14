/**
 * Annotations drawn on a 2D canvas, for exports that ask for them. The same
 * marks the editor shows (see `AnnotationMarks`), at the size they have on
 * screen at 100 % zoom.
 */
import type { Annotations, Unit } from "../../types";
import { PX_PER_MM } from "../units";
import type { Mark } from "./model";
import { annotationMarks, MARK, MARK_COLORS, sweepOf } from "./model";

const FONT_FAMILY = "system-ui, -apple-system, 'Segoe UI', Roboto, sans-serif";

/**
 * Draw `marks` on `ctx`. `k` is output px per label mm; `s` is output px
 * per mark px.
 */
export const drawMarks = (ctx: CanvasRenderingContext2D, marks: Mark[], k: number, s: number): void => {
  const haloed = (stroke: () => void, color: string, width: number) => {
    ctx.lineCap = "round";
    ctx.lineJoin = "round";
    ctx.strokeStyle = MARK_COLORS.halo;
    ctx.lineWidth = (width + 2) * s;
    stroke();
    ctx.strokeStyle = color;
    ctx.lineWidth = width * s;
    stroke();
  };
  const text = (value: string, x: number, y: number, color: string, align: CanvasTextAlign, bold = true) => {
    ctx.font = `${bold ? "600 " : ""}${MARK.font * s}px ${FONT_FAMILY}`;
    ctx.textAlign = align;
    ctx.textBaseline = "middle";
    ctx.lineJoin = "round";
    ctx.strokeStyle = MARK_COLORS.halo;
    ctx.lineWidth = 3 * s;
    ctx.strokeText(value, x, y);
    ctx.fillStyle = color;
    ctx.fillText(value, x, y);
  };

  ctx.save();
  for (const m of marks) {
    switch (m.kind) {
      case "line":
        haloed(
          () => {
            ctx.beginPath();
            ctx.moveTo(m.a.x * k, m.a.y * k);
            ctx.lineTo(m.b.x * k, m.b.y * k);
            ctx.stroke();
          },
          MARK_COLORS.measure,
          1.25
        );
        break;
      case "arc": {
        const sweep = sweepOf(m.from, m.to);
        haloed(
          () => {
            ctx.beginPath();
            ctx.arc(m.at.x * k, m.at.y * k, MARK.arc * s, m.from, m.from + sweep, sweep < 0);
            ctx.stroke();
          },
          MARK_COLORS.measure,
          1
        );
        break;
      }
      case "end":
        ctx.beginPath();
        ctx.arc(m.at.x * k, m.at.y * k, MARK.end * s, 0, Math.PI * 2);
        ctx.fillStyle = MARK_COLORS.measure;
        ctx.fill();
        ctx.strokeStyle = MARK_COLORS.halo;
        ctx.lineWidth = s;
        ctx.stroke();
        break;
      case "label":
        text(m.text, m.at.x * k + m.dx * s, m.at.y * k + m.dy * s, MARK_COLORS.ink, "center");
        break;
      case "count":
        ctx.beginPath();
        ctx.arc(m.at.x * k, m.at.y * k, MARK.count * s, 0, Math.PI * 2);
        ctx.fillStyle = MARK_COLORS.count;
        ctx.fill();
        ctx.strokeStyle = MARK_COLORS.halo;
        ctx.lineWidth = 1.5 * s;
        ctx.stroke();
        ctx.font = `600 ${(m.text.length > 2 ? MARK.font - 2.5 : MARK.font - 1) * s}px ${FONT_FAMILY}`;
        ctx.textAlign = "center";
        ctx.textBaseline = "middle";
        ctx.fillStyle = "#ffffff";
        ctx.fillText(m.text, m.at.x * k, m.at.y * k);
        break;
      case "note": {
        const x = m.at.x * k;
        const y = m.at.y * k;
        const h = MARK.note * s;
        ctx.fillStyle = MARK_COLORS.note;
        ctx.strokeStyle = MARK_COLORS.ink;
        ctx.lineWidth = s;
        ctx.beginPath();
        ctx.rect(x - h, y - h, h * 2, h * 2);
        ctx.fill();
        ctx.stroke();
        // Three ruled lines: a written note.
        ctx.beginPath();
        for (const [dy, to] of [[-0.45, 0.55], [0, 0.55], [0.45, 0.1]] as const) {
          ctx.moveTo(x - h * 0.55, y + h * dy);
          ctx.lineTo(x + h * to, y + h * dy);
        }
        ctx.stroke();
        m.lines.forEach((line, i) =>
          text(line, x + h + 5 * s, y - h + (MARK.lineHeight / 2 + i * MARK.lineHeight) * s, MARK_COLORS.ink, "left", false)
        );
        break;
      }
    }
  }
  ctx.restore();
};

/** A design's annotations drawn over a picture of it that is `pxPerMm` output px to the mm. */
export const drawAnnotations = (ctx: CanvasRenderingContext2D, annotations: Annotations, unit: Unit, pxPerMm: number): void =>
  drawMarks(ctx, annotationMarks(annotations, unit, { noteText: true }), pxPerMm, pxPerMm / PX_PER_MM);
