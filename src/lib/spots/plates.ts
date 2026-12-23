/**
 * Colour separations: one plate per process ink and one per spot ink, as a
 * press makes them.
 *
 * Each plate is drawn by the ordinary rasteriser from a variant of the
 * design (see `processDesign` and `spotDesign`):
 *
 * - **Process plates** (cyan, magenta, yellow, black) come from the design
 *   with every spot part either knocked out — painted paper white, so the
 *   process inks leave a hole for the spot ink — or, for an ink that
 *   overprints (varnish and white, by default), left out altogether. That
 *   picture is separated through the print condition, as a CMYK export is.
 * - **A spot plate** comes from the design drawn on white with the parts in
 *   that ink painted grey for their tint (black is solid ink) and everything
 *   else painted white: what lies above the ink knocks it out, what lies
 *   beneath doesn't matter. Pictures put in an ink whole print as a monotone:
 *   their darkness is the ink.
 *
 * A plate is one byte per pixel, 255 being solid ink — what a PDF's
 * Separation and DeviceN images hold.
 *
 * A design in Duotone mode (see `duotone/model.ts`) has no process picture
 * to separate: what would be process colour is read as grey and put through
 * each of the duotone's curves instead (`separateDuotone`), onto the plates
 * of its inks — and only those plates are made.
 */
import type { Dieline, LabelDesign, LabelElement, LayerStyle, ProcessInkName, ShapeElement, SpotInk, SpotInkKind } from "../../types";
import type { PrintCondition } from "../color/condition";
import type { ProofSettings } from "../color/proof";
import { proofColor } from "../color/proof";
import { labToXyz, parseHex, xyzToSrgb } from "../color/spaces";
import { isAdjustmentLayer } from "../adjustments";
import { inkKey, inksOf, overprints, spotsOf, tintOf } from "./inks";
import { COVER } from "./screen";
import { activeDuotone, darknessOf, withoutDuotoneLook } from "../duotone/model";
import { dielineAlternate, dielineKey, dielinesOf } from "../dieline/model";
import { shapePatch } from "../paths/targets";
import { NO_BORDER } from "../defaults";
import { tr } from "../../i18n";

/* -------------------------------------------------------------------------
 * Plates
 * ---------------------------------------------------------------------- */

export type ProcessInk = ProcessInkName;
export const PROCESS_INKS: ProcessInk[] = ["cyan", "magenta", "yellow", "black"];

/** The separations' own names, as PDF and every RIP knows them. */
// i18n-ignore
const PROCESS_NAMES: Record<ProcessInk, string> = { cyan: "Cyan", magenta: "Magenta", yellow: "Yellow", black: "Black" };

/** A process plate's name in a PDF and on the file of a separated export ("Black"). */
export const processPlateName = (ink: ProcessInk): string => PROCESS_NAMES[ink];

export const processLabel = (ink: ProcessInk): string =>
  ink === "cyan" ? tr("common.cyan") : ink === "magenta" ? tr("common.magenta") : ink === "yellow" ? tr("common.yellow") : tr("common.black");

export interface Plate {
  /** "cyan" … "black", or "spot:" and the ink's key. */
  id: string;
  /** The separation's name: in a PDF, at the press, and on the file of a separated export. */
  name: string;
  /** As the panel shows it (translated, for the process plates). */
  label: string;
  /** Which process ink, for a process plate. */
  process?: ProcessInk;
  /** The ink, for a spot plate. */
  ink?: SpotInk;
  /** The dieline, for a dieline's plate: the cut, not an ink (see `dieline/model.ts`). */
  dieline?: Dieline;
  kind: SpotInkKind | "process" | "dieline";
  /** The solid ink on paper, as the screen shows it (sRGB, 0–255). */
  screen: [number, number, number];
  /** The process colour the ink stands in for where it isn't printed (C M Y K, 0–1): a PDF's alternate. */
  alternate: [number, number, number, number];
}

const toByte = (v: number) => Math.round(Math.min(Math.max(v, 0), 1) * 255);

/** What a full process ink prints as, under the condition. */
const processScreen = (condition: PrintCondition, ink: ProcessInk): [number, number, number] => {
  const device = [0, 0, 0, 0];
  device[PROCESS_INKS.indexOf(ink)] = 1;
  const lab = condition.space === "cmyk" ? condition.toLab(device) : null;
  if (!lab) return ink === "cyan" ? [0, 160, 227] : ink === "magenta" ? [229, 0, 126] : ink === "yellow" ? [255, 237, 0] : [35, 31, 32];
  const rgb = xyzToSrgb(...labToXyz(...lab));
  return [toByte(rgb[0]), toByte(rgb[1]), toByte(rgb[2])];
};

/**
 * The process inks these designs print in, in press order: all four, unless
 * every one of them is a duotone — then only the process inks the duotones
 * use (none, for a duotone of spot inks alone).
 */
export const processInksOf = (designs: readonly Pick<LabelDesign, "colorMode" | "duotone" | "spotInks">[]): ProcessInk[] => {
  const used = new Set<ProcessInk>();
  for (const design of designs) {
    const duo = activeDuotone(design);
    if (!duo) return PROCESS_INKS;
    for (const ink of duo) if (ink.process) used.add(ink.process);
  }
  return designs.length ? PROCESS_INKS.filter((ink) => used.has(ink)) : PROCESS_INKS;
};

/** The process plates (all four, unless `process` says which), then one for each ink, in print order. */
export const platesFor = (inks: readonly SpotInk[], condition: PrintCondition, settings: ProofSettings, only: readonly ProcessInk[] = PROCESS_INKS): Plate[] => {
  const process: Plate[] = PROCESS_INKS.filter((ink) => only.includes(ink)).map((ink) => {
    const alternate: [number, number, number, number] = [0, 0, 0, 0];
    alternate[PROCESS_INKS.indexOf(ink)] = 1;
    return { id: ink, name: PROCESS_NAMES[ink], label: processLabel(ink), process: ink, kind: "process", screen: processScreen(condition, ink), alternate };
  });
  const spots: Plate[] = inks.map((ink) => {
    const rgb = parseHex(ink.color) ?? [0.5, 0.5, 0.5];
    const device = condition.space === "cmyk" ? proofColor(condition, { ...settings, paper: false }, rgb).device : [0, 0, 0, 1];
    return {
      id: `spot:${inkKey(ink)}`,
      name: ink.name.trim(),
      label: ink.name.trim(),
      ink,
      kind: ink.kind,
      screen: [toByte(rgb[0]), toByte(rgb[1]), toByte(rgb[2])],
      alternate: [device[0], device[1], device[2], device[3]].map((v) => Math.round(Math.min(Math.max(v, 0), 1) * 1000) / 1000) as [number, number, number, number],
    };
  });
  return [...process, ...spots];
};

/** A plate for each dieline separation, after the inks': where the label is cut, as a separated export shows it. */
export const dielinePlates = (dielines: readonly Dieline[]): Plate[] =>
  dielines.map((dieline) => {
    const rgb = parseHex(dieline.color) ?? [1, 0, 1];
    return {
      id: `dieline:${dielineKey(dieline)}`,
      name: dieline.name.trim(),
      label: dieline.name.trim(),
      dieline,
      kind: "dieline",
      screen: [toByte(rgb[0]), toByte(rgb[1]), toByte(rgb[2])],
      alternate: dielineAlternate(dieline.color),
    };
  });

/* -------------------------------------------------------------------------
 * The design, drawn for a plate
 * ---------------------------------------------------------------------- */

const overlay = (color: string): LayerStyle => ({ colorOverlay: { enabled: true, color, opacity: 100, blendMode: "normal" } });

/** Grey for a tint: black is solid ink. */
const inkGrey = (tint: number) => {
  const v = Math.round(255 * (1 - Math.min(Math.max(tint, 0), 100) / 100)).toString(16).padStart(2, "0");
  return `#${v}${v}${v}`;
};

const WHITE = "#ffffff";

const hide = (el: LabelElement): LabelElement => (el.visible ? { ...el, visible: false } : el);

/**
 * The layer painted paper white, keeping its shape (mask, opacity and all):
 * a knockout. `keepStyle` keeps its shadows and other effects, which print in
 * process colour; the rest of a style's overlays would hide the white.
 */
const whiteOut = (el: LabelElement, keepStyle: boolean): LabelElement => {
  const style: LayerStyle = keepStyle ? { ...el.layerStyle } : {};
  delete style.gradientOverlay;
  delete style.patternOverlay;
  delete style.blendMode;
  delete style.fillOpacity;
  return { ...el, layerStyle: { ...style, ...overlay(WHITE) } };
};

/** Pictures are printed as a monotone: their own darkness is the ink. */
const isPicture = (el: LabelElement) => el.type === "image" || el.type === "raster" || el.type === "smart";

type InkOf = (inkId: string) => SpotInk | undefined;

const inkLookup = (design: Pick<LabelDesign, "spotInks">): InkOf => {
  const byId = new Map(inksOf(design).map((i) => [i.id, i]));
  return (id) => byId.get(id);
};

const memo = <T>(fn: (design: LabelDesign) => T) => {
  const cache = new WeakMap<LabelDesign, T>();
  return (design: LabelDesign): T => {
    let hit = cache.get(design);
    if (hit === undefined) cache.set(design, (hit = fn(design)));
    return hit;
  };
};

/**
 * The design as the process plates print it: what is in a spot ink knocked
 * out of them, or — for an ink that overprints — not there at all.
 */
export const processDesign = memo((design: LabelDesign): LabelDesign => {
  const inkOf = inkLookup(design);
  let changed = false;
  const elements = design.elements.map((el) => {
    const spots = spotsOf(el).filter((a) => inkOf(a.inkId));
    if (!spots.length) return el;
    changed = true;
    const whole = spots.find((a) => a.part === "layer");
    if (whole) return overprints(inkOf(whole.inkId)!) ? hide(el) : whiteOut(el, true);
    if (el.type !== "shape") return el;
    let out = el;
    for (const a of spots) {
      const over = overprints(inkOf(a.inkId)!);
      if (a.part === "fill" && out.fill !== "none") out = { ...out, fill: over ? "none" : WHITE };
      if (a.part === "stroke") out = { ...out, border: over ? { ...out.border, style: "none" } : { ...out.border, color: WHITE } };
    }
    return out;
  });
  // Drawn in its own colours: a duotone's inks are worked out from this picture's greys.
  return withoutDuotoneLook(changed ? { ...design, elements } : design);
});

/**
 * The design as one spot ink's plate prints it: the parts in the ink (any
 * of the design's inks of that name) grey for their tint, on white, under
 * everything above them painted white.
 */
export const spotDesign = (design: LabelDesign, key: string): LabelDesign => {
  const inkOf = inkLookup(design);
  const mine = (inkId: string) => {
    const ink = inkOf(inkId);
    return !!ink && inkKey(ink) === key;
  };
  const elements = design.elements.map((el): LabelElement => {
    // Adjustments change colours, not where ink goes.
    if (isAdjustmentLayer(el)) return hide(el);
    const spots = spotsOf(el).filter((a) => inkOf(a.inkId));
    const whole = spots.find((a) => a.part === "layer");
    if (whole) {
      if (mine(whole.inkId)) {
        const tint = tintOf(whole);
        if (isPicture(el)) {
          const { layerStyle: _style, ...plain } = el;
          void _style;
          return { ...plain, opacity: ((el.opacity ?? 100) * tint) / 100 } as LabelElement;
        }
        return { ...el, layerStyle: overlay(inkGrey(tint)) };
      }
      // Another ink: over this one unless it overprints.
      return overprints(inkOf(whole.inkId)!) ? hide(el) : whiteOut(el, false);
    }
    if (el.type === "shape") {
      let out: LabelElement = { ...el };
      let inInk = false;
      const fill = spots.find((a) => a.part === "fill");
      const stroke = spots.find((a) => a.part === "stroke");
      if (out.type !== "shape") return out;
      // Each part: the ink's grey, gone (another ink overprinting), or white (knocking out).
      const shade = (a: typeof fill): string | null => {
        if (!a) return WHITE;
        if (mine(a.inkId)) {
          inInk = true;
          return inkGrey(tintOf(a));
        }
        return overprints(inkOf(a.inkId)!) ? null : WHITE;
      };
      const fillShade = shade(fill);
      const strokeShade = shade(stroke);
      out = {
        ...out,
        fill: out.fill === "none" ? "none" : (fillShade ?? "none"),
        border: strokeShade === null ? { ...out.border, style: "none" } : { ...out.border, color: strokeShade },
      };
      // A shape with no part in this ink is a knockout like any other layer.
      if (!inInk) return whiteOut(out, false);
      const { layerStyle: _style, ...plain } = out;
      void _style;
      return plain as LabelElement;
    }
    return whiteOut(el, false);
  });
  return withoutDuotoneLook({
    ...design,
    background: WHITE,
    // The label's own border is process colour: it knocks the ink out where it runs.
    border: { ...design.border, color: WHITE },
    elements,
  });
};

/** The thinnest a dieline is drawn on a plate's picture, mm: a true hairline would be lost between the pixels. */
const PLATE_HAIRLINE = 0.15;

/**
 * The design as a dieline's plate shows it: nothing but the dielines of
 * that name, black on white. Only for separations, which are pictures: a
 * composite PDF or an SVG carries the dieline as the path it is.
 */
export const dielineDesign = (design: LabelDesign, key: string): LabelDesign => {
  const elements = dielinesOf(design)
    .filter((p) => dielineKey(p.dieline) === key)
    .map((p, i): LabelElement => {
      const base = {
        id: `dieline-plate-${i}`,
        type: "shape",
        name: p.name,
        x: 0,
        y: 0,
        width: 1,
        height: 1,
        rotation: 0,
        visible: true,
        fill: "none",
        border: { style: "solid", width: Math.max(p.dieline.width, PLATE_HAIRLINE), color: "#000000", radius: 0 },
      } as ShapeElement;
      return { ...base, ...shapePatch(base, p.path) };
    });
  const { groups: _groups, smartObjects: _smart, ...rest } = design;
  void _groups;
  void _smart;
  return withoutDuotoneLook({ ...rest, background: WHITE, border: { ...NO_BORDER }, elements });
};

/* -------------------------------------------------------------------------
 * Pixels
 * ---------------------------------------------------------------------- */

/**
 * A spot plate's picture as ink: 255 − its lightness, on paper white.
 * Grey is what `spotDesign` paints, so any channel would do; a monotone
 * picture's colours count by their luma.
 */
export const inkFromPixels = (data: Uint8ClampedArray): Uint8Array => {
  const out = new Uint8Array(data.length / 4);
  for (let i = 0, o = 0; i < data.length; i += 4, o += 1) {
    const a = data[i + 3] / 255;
    const luma = 0.299 * data[i] + 0.587 * data[i + 1] + 0.114 * data[i + 2];
    out[o] = Math.round(255 - (luma * a + 255 * (1 - a)));
  }
  return out;
};

/**
 * Interleaves C M Y K (4 to a pixel) and spot plates (1 each) into rows of
 * 4 + n bytes, as a DeviceN image holds them. `channels` keeps only those
 * process inks (0 is cyan … 3 black), for a picture with fewer plates.
 */
export const interleave = (cmyk: Uint8Array, spots: readonly Uint8Array[], channels: readonly number[] = ALL_CHANNELS): Uint8Array => {
  const pixels = cmyk.length / 4;
  const kept = channels.length;
  const n = kept + spots.length;
  const out = new Uint8Array(pixels * n);
  for (let p = 0; p < pixels; p += 1) {
    const o = p * n;
    for (let c = 0; c < kept; c += 1) out[o + c] = cmyk[p * 4 + channels[c]];
    for (let s = 0; s < spots.length; s += 1) out[o + kept + s] = spots[s][p];
  }
  return out;
};

const ALL_CHANNELS = [0, 1, 2, 3];

/** Which of C M Y K (0–3) these plates include, in order. */
export const processChannels = (plates: readonly Plate[]): number[] => plates.flatMap((p) => (p.process ? [PROCESS_INKS.indexOf(p.process)] : []));

/* -------------------------------------------------------------------------
 * Duotone
 * ---------------------------------------------------------------------- */

/** Where each ink of a duotone goes among a picture's plates, with its curve as a table (ink for each darkness). */
export interface DuotonePlan {
  /** Process inks: which of C M Y K (0–3). */
  process: { channel: number; lut: Uint8Array }[];
  /** Spot inks: which of the spot plates, counted as `PlatePixels.spots` is. */
  spots: { plate: number; lut: Uint8Array }[];
}

/**
 * How the design's duotone lands on these plates; null when the design is
 * not a duotone. An ink the plates have no place for is left out (the
 * plates are made from the designs' inks, so there is none).
 */
export const duotonePlan = (design: Pick<LabelDesign, "colorMode" | "duotone" | "spotInks">, plates: readonly Plate[]): DuotonePlan | null => {
  const duo = activeDuotone(design);
  if (!duo) return null;
  const spotPlates = plates.filter((p) => !p.process);
  const plan: DuotonePlan = { process: [], spots: [] };
  for (const ink of duo) {
    if (ink.process) {
      if (plates.some((p) => p.process === ink.process)) plan.process.push({ channel: PROCESS_INKS.indexOf(ink.process), lut: ink.lut });
    } else if (ink.ink) {
      const plate = spotPlates.findIndex((p) => p.ink && inkKey(p.ink) === inkKey(ink.ink!));
      if (plate >= 0) plan.spots.push({ plate, lut: ink.lut });
    }
  }
  return plan;
};

/**
 * A duotone's process picture as ink: each pixel's darkness through every
 * ink's curve, written into `cmyk` (4 to a pixel; the process inks the
 * duotone doesn't use stay empty) and onto the spot plates. A spot plate
 * that already holds ink there — a layer put in the same ink — keeps
 * whichever is more: one plate prints once.
 */
export const separateDuotone = (rgba: Uint8ClampedArray, plan: DuotonePlan, cmyk: Uint8Array, spots: readonly Uint8Array[]): void => {
  const pixels = rgba.length / 4;
  for (let p = 0, i = 0; p < pixels; p += 1, i += 4) {
    const d = darknessOf(rgba[i], rgba[i + 1], rgba[i + 2], rgba[i + 3]);
    if (!d) continue;
    for (const ink of plan.process) cmyk[p * 4 + ink.channel] = ink.lut[d];
    for (const ink of plan.spots) {
      const plate = spots[ink.plate];
      const v = ink.lut[d];
      if (plate && v > plate[p]) plate[p] = v;
    }
  }
};

/** One process channel out of C M Y K bytes. */
export const channelOf = (cmyk: Uint8Array, index: number): Uint8Array => {
  const out = new Uint8Array(cmyk.length / 4);
  for (let p = 0; p < out.length; p += 1) out[p] = cmyk[p * 4 + index];
  return out;
};

/** A plate as a picture: grey, black being solid ink, as a film or a plate setter sees it. */
export const plateToRgba = (plate: Uint8Array, out = new Uint8ClampedArray(plate.length * 4)): Uint8ClampedArray => {
  for (let p = 0, o = 0; p < plate.length; p += 1, o += 4) {
    const v = 255 - plate[p];
    out[o] = v;
    out[o + 1] = v;
    out[o + 2] = v;
    out[o + 3] = 255;
  }
  return out;
};

export interface PlatePixels {
  /** C M Y K bytes, 4 to a pixel. */
  cmyk: Uint8Array;
  /** One per spot plate, in the order of the plates. */
  spots: Uint8Array[];
}

/**
 * The plates printed one over another, as the screen shows it: the process
 * inks through the print condition, then each spot ink in print order —
 * a colour or a metallic darkening what is beneath, as transparent ink
 * does; white and varnish laid over it. `shown` leaves plates out.
 */
export const simulatePlates = (
  px: PlatePixels,
  plates: readonly Plate[],
  shown: ReadonlySet<string>,
  condition: PrintCondition | null,
  out = new Uint8ClampedArray((px.cmyk.length / 4) * 4)
): Uint8ClampedArray => {
  const spots = plates.filter((p) => !p.process);
  // By ink, not by place: a duotone's picture has only the process plates it prints in.
  const on = PROCESS_INKS.map((ink) => plates.some((p) => p.process === ink && shown.has(p.id)));
  const spotOn = spots.map((p) => shown.has(p.id));
  const cache = new Map<number, [number, number, number]>();
  const paper = (c: number, m: number, y: number, k: number): [number, number, number] => {
    const key = ((c * 256 + m) * 256 + y) * 256 + k;
    let hit = cache.get(key);
    if (!hit) {
      if (condition && condition.space === "cmyk") {
        const rgb = xyzToSrgb(...labToXyz(...condition.toLab([c / 255, m / 255, y / 255, k / 255])));
        hit = [rgb[0], rgb[1], rgb[2]].map((v) => Math.min(Math.max(v, 0), 1)) as [number, number, number];
      } else {
        // No press to ask: each ink a filter over the paper.
        const f = [c, m, y, k].map((v) => v / 255);
        hit = [(1 - f[0]) * (1 - f[3]), (1 - f[1]) * (1 - f[3]), (1 - f[2]) * (1 - f[3])];
      }
      if (cache.size > 200_000) cache.clear();
      cache.set(key, hit);
    }
    return hit;
  };
  const pixels = px.cmyk.length / 4;
  for (let p = 0; p < pixels; p += 1) {
    const c = on[0] ? px.cmyk[p * 4] : 0;
    const m = on[1] ? px.cmyk[p * 4 + 1] : 0;
    const y = on[2] ? px.cmyk[p * 4 + 2] : 0;
    const k = on[3] ? px.cmyk[p * 4 + 3] : 0;
    let [r, g, b] = c | m | y | k ? paper(c, m, y, k) : [1, 1, 1];
    for (let s = 0; s < spots.length; s += 1) {
      if (!spotOn[s]) continue;
      const v = px.spots[s][p] / 255;
      if (!v) continue;
      const plate = spots[s];
      const [sr, sg, sb] = plate.screen;
      const cover = COVER[plate.kind as SpotInkKind];
      if (cover !== undefined) {
        const t = v * cover;
        r = r * (1 - t) + (sr / 255) * t;
        g = g * (1 - t) + (sg / 255) * t;
        b = b * (1 - t) + (sb / 255) * t;
      } else {
        r *= 1 - v * (1 - sr / 255);
        g *= 1 - v * (1 - sg / 255);
        b *= 1 - v * (1 - sb / 255);
      }
    }
    const o = p * 4;
    out[o] = Math.round(r * 255);
    out[o + 1] = Math.round(g * 255);
    out[o + 2] = Math.round(b * 255);
    out[o + 3] = 255;
  }
  return out;
};

/** Every plate's ink at one pixel, percent, in the order of the plates. */
export const inksAt = (px: PlatePixels, plates: readonly Plate[], index: number): number[] => {
  let s = 0;
  return plates.map((plate) => {
    const v = plate.process ? px.cmyk[index * 4 + PROCESS_INKS.indexOf(plate.process)] : px.spots[s++][index];
    return Math.round((v / 255) * 100);
  });
};

/** The most ink anywhere, all plates added up, percent — what a print shop checks against its limit. */
export const maxTotalInk = (px: PlatePixels, plates?: readonly Plate[]): number => {
  // A dieline's plate is where a knife goes: no ink.
  if (plates) {
    const spots = plates.filter((p) => !p.process);
    px = { cmyk: px.cmyk, spots: px.spots.filter((_, i) => !spots[i]?.dieline) };
  }
  let most = 0;
  const pixels = px.cmyk.length / 4;
  for (let p = 0; p < pixels; p += 1) {
    let sum = px.cmyk[p * 4] + px.cmyk[p * 4 + 1] + px.cmyk[p * 4 + 2] + px.cmyk[p * 4 + 3];
    for (const plate of px.spots) sum += plate[p];
    if (sum > most) most = sum;
  }
  return Math.round((most / 255) * 100);
};

/** How much of the label a plate puts any ink on, percent. */
export const plateArea = (plate: Uint8Array): number => {
  let n = 0;
  for (let p = 0; p < plate.length; p += 1) if (plate[p] > 2) n += 1;
  return plate.length ? Math.round((n / plate.length) * 1000) / 10 : 0;
};
