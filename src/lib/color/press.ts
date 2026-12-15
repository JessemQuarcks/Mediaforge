/**
 * The print conditions built into the editor: offset printing on coated and
 * on uncoated paper, as ISO 12647-2 specifies them.
 *
 * Each is a model, not a measured profile: the standard's colours for the
 * paper, the four solid inks and their overprints, mixed by the Neugebauer
 * equations (a halftone is a mosaic of the sixteen ways four inks can overlap,
 * each covering the share of the paper the dot areas give it) with the
 * standard's tone value increase. It reproduces the gamut and the general
 * look of the condition closely enough to see what won't print; the ICC
 * profile of the actual press or printer, loaded in View ▸ Proof Setup, is
 * the measured truth and replaces it.
 *
 * Separations use grey component replacement: black comes in through the
 * shadows, and total ink stays under the condition's limit.
 */
import type { PrintCondition } from "./condition";
import type { Vec3 } from "./spaces";
import { WHITE, labToXyz, xyzToLab, xyzToOklab } from "./spaces";
import { tr } from "../../i18n";

interface PressSpec {
  id: string;
  name: string;
  note: string;
  registered: string;
  /** L*a*b* (D50, white backing) of the paper, the solids and the two- and three-colour overprints. */
  paper: Vec3;
  c: Vec3;
  m: Vec3;
  y: Vec3;
  k: Vec3;
  r: Vec3;
  g: Vec3;
  b: Vec3;
  cmy: Vec3;
  /** How much the dots spread on the plate and paper at 50 %, for the colours and for black. */
  tvi: number;
  tviK: number;
  /** Yule–Nielsen factor: how far light scatters in the paper under the dots (1, not at all; uncoated paper, most). */
  scatter: number;
  /** How much of an ink under black still shows: 0, black hides it; 1, it darkens black as much as it darkens paper. */
  underBlack: number;
  /** Most ink in one place, all four added up (3.3 is 330 %). */
  inkLimit: number;
}

const SPECS: PressSpec[] = [
  {
    id: "coated",
    get name() { return tr("color.press.coatedPaperOffsetIso126472"); },
    get note() { return tr("color.press.glossOrMattCoatedPaperOn"); },
    registered: "FOGRA39",
    paper: [95, 0, -2],
    c: [55, -37, -50],
    m: [48, 74, -3],
    y: [89, -5, 93],
    k: [16, 0, 0],
    r: [47, 68, 48],
    g: [50, -65, 27],
    b: [24, 22, -46],
    cmy: [23, 0, 0],
    tvi: 0.09,
    tviK: 0.08,
    scatter: 1.3,
    underBlack: 0.35,
    inkLimit: 3.3,
  },
  {
    id: "uncoated",
    get name() { return tr("color.press.uncoatedPaperOffsetIso126472"); },
    get note() { return tr("color.press.uncoatedWhitePaperPlainLabelsLetterheads"); },
    registered: "FOGRA47",
    paper: [95, 0, -2],
    c: [60, -26, -44],
    m: [56, 61, -1],
    y: [89, -4, 78],
    k: [31, 1, 1],
    r: [54, 55, 26],
    g: [54, -44, 14],
    b: [38, 8, -31],
    cmy: [35, -2, 0],
    tvi: 0.09,
    tviK: 0.08,
    scatter: 2.5,
    underBlack: 0.75,
    inkLimit: 3.0,
  },
];

const clamp01 = (v: number) => (v < 0 ? 0 : v > 1 ? 1 : v);

/**
 * Bringing an unprintable colour in: how much a miss in chroma and in hue
 * weighs against one in lightness (Oklab units). Turning the hue costs most,
 * as in a press profile's colorimetric table; set against a measured FOGRA39
 * profile, these bring saturated colours within about ΔE 5 of where it puts them.
 */
const CHROMA_WEIGHT = 1.5;
const HUE_WEIGHT = 3;

/**
 * The sixteen overlaps as media-relative XYZ (each to the power 1/scatter,
 * which is where the Yule–Nielsen mix happens), indexed by bits: 1 cyan,
 * 2 magenta, 4 yellow, 8 black.
 */
const primaries = (spec: PressSpec): Float64Array => {
  const paper = labToXyz(...spec.paper);
  const rel = (lab: Vec3): Vec3 => {
    const xyz = labToXyz(...lab);
    return [(xyz[0] / paper[0]) * WHITE[0], (xyz[1] / paper[1]) * WHITE[1], (xyz[2] / paper[2]) * WHITE[2]];
  };
  const eight = [spec.paper, spec.c, spec.m, spec.b, spec.y, spec.g, spec.r, spec.cmy].map(rel);
  const black = rel(spec.k);
  const out = new Float64Array(16 * 3);
  for (let i = 0; i < 8; i += 1) {
    for (let ch = 0; ch < 3; ch += 1) {
      out[i * 3 + ch] = eight[i][ch] ** (1 / spec.scatter);
      // Under black, an ink filters what little light black lets through — less than it filters on bare paper.
      out[(i + 8) * 3 + ch] = (black[ch] * (spec.underBlack + (1 - spec.underBlack) * (eight[i][ch] / WHITE[ch]))) ** (1 / spec.scatter);
    }
  }
  return out;
};

const model = (spec: PressSpec) => {
  const prim = primaries(spec);
  const area = (v: number, gain: number) => {
    const t = clamp01(v);
    return t + 4 * gain * t * (1 - t);
  };

  /** What these ink amounts print as (media-relative XYZ). */
  const print = (c: number, m: number, y: number, k: number): Vec3 => {
    const ac = area(c, spec.tvi);
    const am = area(m, spec.tvi);
    const ay = area(y, spec.tvi);
    const ak = area(k, spec.tviK);
    let X = 0;
    let Y = 0;
    let Z = 0;
    for (let i = 0; i < 16; i += 1) {
      const w = (i & 1 ? ac : 1 - ac) * (i & 2 ? am : 1 - am) * (i & 4 ? ay : 1 - ay) * (i & 8 ? ak : 1 - ak);
      if (w === 0) continue;
      X += w * prim[i * 3];
      Y += w * prim[i * 3 + 1];
      Z += w * prim[i * 3 + 2];
    }
    const n = spec.scatter;
    return [X ** n, Y ** n, Z ** n];
  };
  const forward = (c: number, m: number, y: number, k: number): Vec3 => xyzToLab(...print(c, m, y, k));

  /**
   * The cyan, magenta and yellow that, over this much black, come nearest a
   * colour: damped least squares on the colour difference, with inks that
   * want to leave 0–100 % held at the edge. Changes `x` in place; returns
   * the squared ΔE left.
   */
  const solve = (target: Vec3, k: number, x: number[]): number => {
    const H = 1e-4;
    // The miss, as lightness, chroma and hue (in Oklab, where hue is even): a colour out of reach is brought in keeping its hue first.
    const goal = xyzToOklab(...labToXyz(...target));
    const chroma = Math.hypot(goal[1], goal[2]);
    const ua = chroma > 1e-6 ? goal[1] / chroma : 1;
    const ub = chroma > 1e-6 ? goal[2] / chroma : 0;
    const hueWeight = chroma > 1e-6 ? HUE_WEIGHT : CHROMA_WEIGHT;
    const miss = (xyz: Vec3): number[] => {
      const got = xyzToOklab(xyz[0], xyz[1], xyz[2]);
      const da = got[1] - goal[1];
      const db = got[2] - goal[2];
      return [got[0] - goal[0], CHROMA_WEIGHT * (da * ua + db * ub), hueWeight * (db * ua - da * ub)];
    };
    let lab = miss(print(x[0], x[1], x[2], k));
    let r = lab;
    let cost = r[0] * r[0] + r[1] * r[1] + r[2] * r[2];
    let damping = 1e-3;
    const J = new Float64Array(9);
    for (let iteration = 0; iteration < 40 && cost > 1e-5; iteration += 1) {
      for (let j = 0; j < 3; j += 1) {
        const h = x[j] > 0.5 ? -H : H;
        const p = [x[0], x[1], x[2]];
        p[j] += h;
        const moved = miss(print(p[0], p[1], p[2], k));
        for (let i = 0; i < 3; i += 1) J[i * 3 + j] = (moved[i] - lab[i]) / h;
      }
      const grad = [0, 0, 0];
      for (let j = 0; j < 3; j += 1) grad[j] = J[j] * r[0] + J[3 + j] * r[1] + J[6 + j] * r[2];
      // An ink at its limit that the colour would push further out stays where it is.
      const free = [0, 1, 2].map((j) => !((x[j] <= 0 && grad[j] > 0) || (x[j] >= 1 && grad[j] < 0)));
      let stepped = false;
      for (let attempt = 0; attempt < 8 && !stepped; attempt += 1) {
        const A = new Float64Array(9);
        for (let i = 0; i < 3; i += 1) {
          for (let j = 0; j < 3; j += 1) {
            if (!free[i] || !free[j]) A[i * 3 + j] = i === j ? 1 : 0;
            else {
              const v = J[i] * J[j] + J[3 + i] * J[3 + j] + J[6 + i] * J[6 + j];
              A[i * 3 + j] = i === j ? v * (1 + damping) + 1e-9 : v;
            }
          }
        }
        const rhs = [0, 1, 2].map((j) => (free[j] ? -grad[j] : 0));
        const det =
          A[0] * (A[4] * A[8] - A[5] * A[7]) - A[1] * (A[3] * A[8] - A[5] * A[6]) + A[2] * (A[3] * A[7] - A[4] * A[6]);
        if (Math.abs(det) < 1e-18) {
          damping *= 10;
          continue;
        }
        const d0 = (rhs[0] * (A[4] * A[8] - A[5] * A[7]) - A[1] * (rhs[1] * A[8] - A[5] * rhs[2]) + A[2] * (rhs[1] * A[7] - A[4] * rhs[2])) / det;
        const d1 = (A[0] * (rhs[1] * A[8] - A[5] * rhs[2]) - rhs[0] * (A[3] * A[8] - A[5] * A[6]) + A[2] * (A[3] * rhs[2] - rhs[1] * A[6])) / det;
        const d2 = (A[0] * (A[4] * rhs[2] - rhs[1] * A[7]) - A[1] * (A[3] * rhs[2] - rhs[1] * A[6]) + rhs[0] * (A[3] * A[7] - A[4] * A[6])) / det;
        const next = [clamp01(x[0] + d0), clamp01(x[1] + d1), clamp01(x[2] + d2)];
        const nextLab = miss(print(next[0], next[1], next[2], k));
        const nr = nextLab;
        const nextCost = nr[0] * nr[0] + nr[1] * nr[1] + nr[2] * nr[2];
        if (nextCost < cost) {
          const gained = cost - nextCost;
          x[0] = next[0];
          x[1] = next[1];
          x[2] = next[2];
          lab = nextLab;
          r = nr;
          cost = nextCost;
          damping = Math.max(1e-7, damping * 0.3);
          stepped = true;
          if (gained < 1e-7) return cost;
        } else damping *= 8;
      }
      if (!stepped) break;
    }
    return cost;
  };

  /** Black for a colour whose three-colour separation has this much grey in it: none in the light tones, most of it in the shadows. */
  const blackFor = (grey: number) => {
    const t = clamp01((grey - 0.3) / 0.7);
    return 0.92 * t ** 1.5;
  };

  const separate = (target: Vec3): number[] => {
    // Three colours first: how much grey they hold says how much black to use.
    const x = [0.5, 0.5, 0.5];
    solve(target, 0, x);
    let k = blackFor(Math.min(x[0], x[1], x[2]));
    if (k > 0) solve(target, k, x);
    // Too much ink: more of the darkness has to come from black.
    while (x[0] + x[1] + x[2] + k > spec.inkLimit + 1e-6 && k < 1) {
      k = Math.min(1, k + 0.06);
      solve(target, k, x);
    }
    const colour = x[0] + x[1] + x[2];
    if (colour + k > spec.inkLimit) {
      // Darker than the ink limit allows at all: as dark as it goes.
      const s = (spec.inkLimit - k) / colour;
      x[0] *= s;
      x[1] *= s;
      x[2] *= s;
    }
    return [x[0], x[1], x[2], k];
  };

  return { forward, separate };
};

const condition = (spec: PressSpec): PrintCondition => {
  const { forward, separate } = model(spec);
  return {
    id: spec.id,
    get name() {
      return spec.name;
    },
    kind: "builtin",
    space: "cmyk",
    intents: ["relative"],
    mediaWhite: labToXyz(...spec.paper),
    toDevice: (lab) => separate(lab),
    toLab: (d) => forward(d[0], d[1], d[2], d[3]),
    tolerance: 1,
    get note() {
      return spec.note;
    },
    registered: spec.registered,
  };
};

export const BUILTIN_CONDITIONS: PrintCondition[] = SPECS.map(condition);
export const DEFAULT_CONDITION_ID = SPECS[0].id;
