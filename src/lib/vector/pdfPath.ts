/** A path as a PDF's path operators (`m`, `l`, `c`, `h`), in the path's own units. Painting it is the caller's. */
import type { VectorPath } from "../../types";
import { isStraight, segments } from "../paths/bezier";

/** A number for a PDF: no exponent, no more digits than mean anything, never "-0". */
export const pdfNumber = (v: number) => {
  const r = Math.round(v * 1e4) / 1e4;
  return Object.is(r, -0) || Math.abs(r) < 1e-9 ? "0" : String(r);
};

export const pdfPathOps = (path: VectorPath): string => {
  const f = pdfNumber;
  const ops: string[] = [];
  for (const sp of path.subpaths) {
    if (sp.points.length === 0) continue;
    ops.push(`${f(sp.points[0].x)} ${f(sp.points[0].y)} m`);
    const all = segments(sp);
    all.forEach((c, i) => {
      // Closing the path draws the last straight side.
      if (sp.closed && i === all.length - 1 && isStraight(c)) return;
      if (isStraight(c)) ops.push(`${f(c[3].x)} ${f(c[3].y)} l`);
      else ops.push(`${f(c[1].x)} ${f(c[1].y)} ${f(c[2].x)} ${f(c[2].y)} ${f(c[3].x)} ${f(c[3].y)} c`);
    });
    if (sp.closed) ops.push("h");
  }
  return ops.join(" ");
};
