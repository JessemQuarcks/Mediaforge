/**
 * Tab stops: the text after each tab in a paragraph lined up on the next
 * stop to its right — its start on a left stop, its end on a right one, its
 * middle on a centre stop, its decimal point on a decimal stop — with a
 * leader (dots, say) filling the gap if the stop has one. Past the last stop,
 * tabs fall on the default stops, every half inch, as in InDesign.
 *
 * Positions are points from the left edge of the text box. The arrangement
 * is worked out before drawing, from the type's measured widths, and drawn
 * as spaces of exactly the width needed (see `textLayout.ts`), so the label,
 * every picture of it and a vector PDF all put the columns in one place.
 *
 * A paragraph with tabs is set on one line: it doesn't wrap.
 */
import type { TabStop, Typography } from "../../types";
import { measureType } from "./measure";

/** InDesign's default tab stops: every half inch, in points. */
export const DEFAULT_TAB = 36;

export type TabPart =
  | { kind: "text"; text: string }
  /**
   * The space a tab takes: `width` points. A leader fills it with `leader`,
   * `count` times, starting `pad` points in, so the leaders of every line
   * stand on one grid and line up down the column.
   */
  | { kind: "tab"; width: number; leader?: string; count?: number; pad?: number };

const r2 = (n: number) => Math.round(n * 100) / 100;

/** The stop a tab at `x` goes to: the first set stop past it, or the next default one. */
export const nextStop = (x: number, stops: readonly TabStop[]): TabStop => {
  const set = stops.find((s) => s.position > x + 0.01);
  if (set) return set;
  return { position: (Math.floor(x / DEFAULT_TAB + 1e-6) + 1) * DEFAULT_TAB, align: "left" };
};

/**
 * One paragraph's text, around its tabs, as runs of type and the spaces
 * between them. `start` is where the paragraph's first line begins (its
 * left and first-line indents), in points from the box's left edge.
 */
export const layoutTabs = (paragraph: string, t: Typography, start = 0, measure: (text: string) => number = (s) => measureType(s, t)): TabPart[] => {
  const segments = paragraph.split("\t");
  const stops = t.tabs ?? [];
  const parts: TabPart[] = [];
  let x = start;
  segments.forEach((segment, i) => {
    if (i > 0) {
      const stop = nextStop(x, stops);
      const width = measure(segment);
      let lead = 0;
      if (stop.align === "right") lead = width;
      else if (stop.align === "center") lead = width / 2;
      else if (stop.align === "decimal") {
        const at = segment.indexOf(stop.decimal ?? ".");
        // No decimal point: the number ends on the stop, as InDesign sets it.
        lead = at < 0 ? width : measure(segment.slice(0, at));
      }
      // Text too long for its stop starts where the last ended: a tab never goes backwards.
      const to = Math.max(x, stop.position - lead);
      const gap = to - x;
      const part: TabPart = { kind: "tab", width: r2(gap) };
      if (stop.leader && gap > 0) {
        const unit = measure(stop.leader);
        if (unit > 0) {
          // On a grid from the box's edge, a little clear of the text either side.
          const clear = Math.min(unit / 2, gap / 4);
          const first = Math.ceil((x + clear) / unit) * unit;
          const count = Math.floor((to - clear - first) / unit + 1e-6);
          if (count > 0) Object.assign(part, { leader: stop.leader, count, pad: r2(first - x) });
        }
      }
      parts.push(part);
      x = to;
    }
    if (segment) parts.push({ kind: "text", text: segment });
    x += i === 0 ? measure(segment) : measure(segment);
  });
  return parts;
};
