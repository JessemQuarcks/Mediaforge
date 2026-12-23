/**
 * A label's scene put on its press page: the bleed all round it, a band for
 * the printer's marks around that, and the marks themselves — crop and
 * bleed marks at the corners, registration targets at the middle of each
 * side, and a row of colour patches along the top.
 *
 * Marks are drawn in the registration colour (a separation named "All": it
 * prints on every plate, so the plates can be lined up by it) and stay
 * outside the bleed, where the knife takes them off.
 */
import type { VectorPath } from "../../types";
import type { Box } from "../dieline/model";
import { parsePathD, translatePath } from "../paths/bezier";
import type { Mat, Paint, Scene, SceneInk, SceneNode, ScenePath } from "../vector/scene";
import type { ToneInk } from "../duotone/model";
import type { PdfxMarks, PressGeometry } from "./settings";
import { MARK_LENGTH, MARK_WEIGHT, anyMarks } from "./settings";

/** Every plate at once. */
// i18n-ignore: the registration colour's name in a PDF.
export const REGISTRATION: SceneInk = { name: "All", color: "#000000", tint: 1, overprint: false };

const line = (x1: number, y1: number, x2: number, y2: number): VectorPath => ({
  subpaths: [{ closed: false, op: "combine", points: [{ x: x1, y: y1 }, { x: x2, y: y2 }] }],
});

const mark = (path: VectorPath): ScenePath => ({ type: "path", path, stroke: { color: REGISTRATION.color, ink: REGISTRATION, width: MARK_WEIGHT, cap: "butt", join: "miter" } });

const circle = (cx: number, cy: number, r: number): VectorPath => parsePathD(`M${cx - r} ${cy} A${r} ${r} 0 1 0 ${cx + r} ${cy} A${r} ${r} 0 1 0 ${cx - r} ${cy} Z`);

/** The colour bar: each process ink solid, the three two-ink overprints, all three, and each ink at half. */
const PATCHES: [number, number, number, number][] = [
  [1, 0, 0, 0],
  [0, 1, 0, 0],
  [0, 0, 1, 0],
  [0, 0, 0, 1],
  [1, 1, 0, 0],
  [1, 0, 1, 0],
  [0, 1, 1, 0],
  [1, 1, 1, 0],
  [0.5, 0, 0, 0],
  [0, 0.5, 0, 0],
  [0, 0, 0.5, 0],
  [0, 0, 0, 0.5],
];
const PATCH = 4;

/** Roughly how process values look, for a preview: each ink a filter over white. */
const screenOf = ([c, m, y, k]: readonly number[]) => {
  const v = (ink: number) => Math.round(255 * (1 - ink) * (1 - k)).toString(16).padStart(2, "0");
  return `#${v(c)}${v(m)}${v(y)}`;
};

/** The usual colour bar: patches of the process inks. */
const PROCESS_BAR: Paint[] = PATCHES.map((cmyk) => ({ kind: "solid", color: screenOf(cmyk), cmyk }));

/**
 * The colour bar of a duotone: each of its inks solid, then each at half —
 * and no other ink, so the bar adds no plate to a job that has two.
 */
export const duotoneBar = (inks: readonly ToneInk[]): Paint[] =>
  [1, 0.5].flatMap((tint) =>
    inks.map((ink): Paint => {
      const color = `#${ink.screen.map((v) => Math.round(255 - (255 - v) * tint).toString(16).padStart(2, "0")).join("")}`;
      if (!ink.process) return { kind: "solid", color, ink: { name: ink.name, color: `#${ink.screen.map((v) => v.toString(16).padStart(2, "0")).join("")}`, tint, overprint: false } };
      const cmyk: [number, number, number, number] = [ink.process === "cyan" ? tint : 0, ink.process === "magenta" ? tint : 0, ink.process === "yellow" ? tint : 0, ink.process === "black" ? tint : 0];
      return { kind: "solid", color, cmyk };
    })
  );

/**
 * The printer's marks for a page, in the page's millimetres: `trim` and
 * `bleed` are where the label is cut and where its bleed ends on it, and
 * `offset` the gap kept between the bleed and any mark. `bar` is the colour
 * bar's patches, when they are not the process inks' (see `duotoneBar`).
 */
export const printersMarks = (trim: Box, bleed: Box, marks: PdfxMarks, offset: number, bar: readonly Paint[] = PROCESS_BAR): SceneNode[] => {
  const out: SceneNode[] = [];
  const left = bleed.x - offset;
  const right = bleed.x + bleed.width + offset;
  const top = bleed.y - offset;
  const bottom = bleed.y + bleed.height + offset;
  /** A pair of marks at each corner of `box`: one along each of its edges, starting clear of the bleed. */
  const corners = (box: Box, length: number) => {
    for (const y of [box.y, box.y + box.height]) {
      out.push(mark(line(left - length, y, left, y)), mark(line(right, y, right + length, y)));
    }
    for (const x of [box.x, box.x + box.width]) {
      out.push(mark(line(x, top - length, x, top)), mark(line(x, bottom, x, bottom + length)));
    }
  };
  if (marks.crop) corners(trim, MARK_LENGTH);
  // Shorter than the crop marks, so the two are never taken for each other.
  if (marks.bleed && (bleed.width > trim.width + 0.01 || bleed.height > trim.height + 0.01)) corners(bleed, MARK_LENGTH * 0.6);
  if (marks.registration) {
    const r = 1.5;
    const half = MARK_LENGTH / 2;
    const cx = trim.x + trim.width / 2;
    const cy = trim.y + trim.height / 2;
    for (const [x, y] of [
      [cx, top - half],
      [cx, bottom + half],
      [left - half, cy],
      [right + half, cy],
    ]) {
      out.push(mark(circle(x, y, r)), mark(line(x - half, y, x + half, y)), mark(line(x, y - half, x, y + half)));
    }
  }
  if (marks.colorBars) {
    // Along the top, from clear of the corner marks to clear of the registration target (or the far corner).
    const from = trim.x + 3;
    const to = marks.registration ? trim.x + trim.width / 2 - MARK_LENGTH / 2 - 1 : trim.x + trim.width - 3;
    const y = top - MARK_LENGTH + (MARK_LENGTH - PATCH) / 2;
    const fit = Math.min(bar.length, Math.floor((to - from) / PATCH));
    for (let i = 0; i < fit; i += 1) {
      const x = from + i * PATCH;
      out.push({
        type: "path",
        path: { subpaths: [{ closed: true, op: "combine", points: [{ x, y }, { x: x + PATCH, y }, { x: x + PATCH, y: y + PATCH }, { x, y: y + PATCH }] }] },
        fill: bar[i],
      });
    }
  }
  return out;
};

const shifted = (box: Box, dx: number, dy: number): Box => ({ x: box.x + dx, y: box.y + dy, width: box.width, height: box.height });

/**
 * A scene built over the label's bleed (`SceneOptions.region`) as a press
 * page: the band for the marks around it, the marks, and the boxes that say
 * where the page is trimmed and where its bleed ends.
 */
export const pressPage = (scene: Scene, geometry: PressGeometry, marks: PdfxMarks, offset: number, bar?: readonly Paint[]): Scene => {
  const m = geometry.margin;
  // The scene's origin is the bleed's corner; the page's is the margin's.
  const trim = shifted(geometry.trim, m - geometry.bleed.x, m - geometry.bleed.y);
  const bleed: Box = { x: m, y: m, width: geometry.bleed.width, height: geometry.bleed.height };
  const drawn = anyMarks(marks) ? printersMarks(trim, bleed, marks, offset, bar) : [];
  return {
    ...scene,
    width: scene.width + m * 2,
    height: scene.height + m * 2,
    root: {
      type: "group",
      children: [
        { type: "group", ...(m ? { matrix: [1, 0, 0, 1, m, m] as Mat } : {}), children: [scene.root] },
        // i18n-ignore: a layer name inside the file.
        ...(drawn.length ? [{ type: "group" as const, name: "Printer's marks", children: drawn }] : []),
      ],
    },
    ...(scene.dielines ? { dielines: scene.dielines.map((d) => ({ ...d, path: translatePath(d.path, m, m) })) } : {}),
    trim,
    bleed,
  };
};
