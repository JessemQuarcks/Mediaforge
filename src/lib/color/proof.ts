/**
 * Soft-proofing: what a working-space colour looks like printed under a
 * print condition, whether it can be printed at all, and the device values
 * that print it.
 *
 * One colour is worked out exactly (`proofColor`). Pictures go through a
 * lookup table built from the same function (`buildProof`): the working
 * space sampled on a 33³ grid, interpolated between — the way an ICC device
 * link is made.
 */
import type { Intent, PrintCondition } from "./condition";
import type { Vec3 } from "./spaces";
import type { VisionSim } from "./cvd";
import { simulate, simulatePixels } from "./cvd";
import { WHITE, deltaE, labToXyz, parseHex, srgbToXyz, toHex, xyzToLab, xyzToSrgb } from "./spaces";

export interface ProofSettings {
  intent: Intent;
  /**
   * Black point compensation, for relative colorimetric: the working space's
   * black is mapped to the darkest black the print has, so shadow detail is
   * kept instead of everything darker than that black printing the same.
   * (Perceptual and saturation tables do their own mapping of black.)
   */
  blackPoint: boolean;
  /** Show the paper's own white and the ink's own black, not the screen's. */
  paper: boolean;
}

export interface Proofed {
  /** The colour as the print shows it, in the working space (0–1 each). */
  rgb: Vec3;
  /** How far the print lands from the colour asked for, ΔE; over the condition's tolerance it is out of gamut. */
  miss: number;
  /** The device values (C M Y K, or R G B; 0–1 each). */
  device: number[];
}

/** The settings a condition can honour: an intent it has, black point compensation only where it applies. */
export const settingsFor = (condition: PrintCondition, settings: ProofSettings): ProofSettings => {
  const intent = condition.intents.includes(settings.intent) ? settings.intent : condition.intents[0];
  return { intent, blackPoint: intent === "relative" && settings.blackPoint, paper: settings.paper };
};

/** A function from a working-space colour to its proof, for one condition and settings. */
export const prover = (condition: PrintCondition, wanted: ProofSettings): ((r: number, g: number, b: number) => Proofed) => {
  const settings = settingsFor(condition, wanted);
  // The darkest neutral the print has, as a share of the paper's light.
  const darkest = condition.toLab(condition.toDevice([0, 0, 0], "relative"))[0];
  const black = Math.min(0.5, Math.max(0, labToXyz(darkest, 0, 0)[1]));
  const lift = (xyz: Vec3, k: number): Vec3 => [xyz[0] * (1 - k) + k * WHITE[0], xyz[1] * (1 - k) + k * WHITE[1], xyz[2] * (1 - k) + k * WHITE[2]];
  const paper: Vec3 = [condition.mediaWhite[0] / WHITE[0], condition.mediaWhite[1] / WHITE[1], condition.mediaWhite[2] / WHITE[2]];

  return (r, g, b) => {
    const source = srgbToXyz(r, g, b);
    const scaled = lift(source, black);
    const asked = settings.blackPoint ? scaled : source;
    const target = xyzToLab(asked[0], asked[1], asked[2]);
    const device = condition.toDevice(target, settings.intent);
    const printed = condition.toLab(device);

    // Printable or not is a matter of colorimetry, whatever intent renders it.
    let miss: number;
    if (settings.intent === "relative") miss = deltaE(target, printed);
    else {
      const exact = xyzToLab(scaled[0], scaled[1], scaled[2]);
      miss = deltaE(exact, condition.toLab(condition.toDevice(exact, "relative")));
    }

    const xyz = labToXyz(printed[0], printed[1], printed[2]);
    const shown: Vec3 = settings.paper
      ? [xyz[0] * paper[0], xyz[1] * paper[1], xyz[2] * paper[2]]
      : // On screen, the paper is the screen's white and the print's black its black.
        [(xyz[0] - black * WHITE[0]) / (1 - black), (xyz[1] - black * WHITE[1]) / (1 - black), (xyz[2] - black * WHITE[2]) / (1 - black)];
    return { rgb: xyzToSrgb(shown[0], shown[1], shown[2]), miss, device };
  };
};

/** One colour, exactly. */
export const proofColor = (condition: PrintCondition, settings: ProofSettings, rgb: Vec3): Proofed => prover(condition, settings)(rgb[0], rgb[1], rgb[2]);

export interface GamutCheck {
  inGamut: boolean;
  /** ΔE between the colour and what prints. */
  miss: number;
  /** The nearest colour that does print, "#rrggbb": what to pull the colour back to. */
  nearest: string;
  /** Ink percentages (C M Y K) or printer RGB, 0–100. */
  device: number[];
}

/**
 * Whether a "#rrggbb" colour prints, and the nearest colour that does. Null
 * for what isn't a plain colour. The nearest is the colour's relative
 * colorimetric rendering with black point compensation — itself printable —
 * whatever the proof is set to.
 */
export const checkColor = (condition: PrintCondition, hex: string): GamutCheck | null => {
  const rgb = parseHex(hex);
  if (!rgb) return null;
  const proofed = proofColor(condition, { intent: "relative", blackPoint: true, paper: false }, rgb);
  const inGamut = proofed.miss <= condition.tolerance;
  return {
    inGamut,
    miss: proofed.miss,
    nearest: inGamut ? toHex(rgb) : toHex(proofed.rgb),
    device: proofed.device.map((v) => Math.round(v * 100)),
  };
};

/* -------------------------------------------------------------------------
 * Pictures
 * ---------------------------------------------------------------------- */

/** Grid points along each axis of the working space. */
export const GRID = 33;

export interface ProofTable {
  condition: PrintCondition;
  settings: ProofSettings;
  /** Per grid point (red slowest): the proof's r, g, b (0–255) and the miss in ΔE. */
  shown: Float32Array;
  /** Per grid point: the device values, 0–255. */
  device: Float32Array;
  channels: number;
}

/** A turn for the page between slices of a long job. */
const breathe = () => new Promise<void>((resolve) => setTimeout(resolve, 0));

/**
 * The table for a condition and settings. Built a slice at a time with the
 * page given a turn between slices (the built-in conditions solve for every
 * grid point: about a second in all). `signal` abandons it.
 */
export const buildProof = async (condition: PrintCondition, wanted: ProofSettings, signal?: AbortSignal): Promise<ProofTable | null> => {
  const settings = settingsFor(condition, wanted);
  const prove = prover(condition, settings);
  const channels = condition.space === "cmyk" ? 4 : 3;
  const shown = new Float32Array(GRID ** 3 * 4);
  const device = new Float32Array(GRID ** 3 * channels);
  let at = 0;
  for (let r = 0; r < GRID; r += 1) {
    for (let g = 0; g < GRID; g += 1) {
      for (let b = 0; b < GRID; b += 1) {
        const p = prove(r / (GRID - 1), g / (GRID - 1), b / (GRID - 1));
        shown[at * 4] = p.rgb[0] * 255;
        shown[at * 4 + 1] = p.rgb[1] * 255;
        shown[at * 4 + 2] = p.rgb[2] * 255;
        shown[at * 4 + 3] = p.miss;
        for (let c = 0; c < channels; c += 1) device[at * channels + c] = p.device[c] * 255;
        at += 1;
      }
    }
    await breathe();
    if (signal?.aborted) return null;
  }
  return { condition, settings, shown, device, channels };
};

const tables = new Map<string, Promise<ProofTable | null>>();
const ids = new WeakMap<PrintCondition, number>();
let lastId = 0;

/** `buildProof`, kept: the same condition and settings give the same table back at once. */
export const proofTable = (condition: PrintCondition, wanted: ProofSettings): Promise<ProofTable | null> => {
  let id = ids.get(condition);
  if (!id) ids.set(condition, (id = lastId += 1));
  const s = settingsFor(condition, wanted);
  const key = `${id}|${s.intent}|${s.blackPoint}|${s.paper}`;
  let table = tables.get(key);
  if (!table) {
    // A handful are kept: one condition under the few settings being compared.
    if (tables.size >= 6) tables.delete(tables.keys().next().value as string);
    table = buildProof(condition, s).catch(() => null);
    tables.set(key, table);
  }
  return table;
};

/**
 * Where a pixel sits in the grid, for interpolating between the four grid
 * points of the tetrahedron it is in (six tetrahedra to a cell, all sharing
 * the grey diagonal, so neutrals stay neutral).
 */
const STEP = (GRID - 1) / 255;
const NR = GRID * GRID;
const NG = GRID;

interface Corners {
  i0: number;
  i1: number;
  i2: number;
  i3: number;
  w0: number;
  w1: number;
  w2: number;
  w3: number;
}

const corners = (r: number, g: number, b: number, c: Corners) => {
  const fr = r * STEP;
  const fg = g * STEP;
  const fb = b * STEP;
  const ir = fr >= GRID - 1 ? GRID - 2 : fr | 0;
  const ig = fg >= GRID - 1 ? GRID - 2 : fg | 0;
  const ib = fb >= GRID - 1 ? GRID - 2 : fb | 0;
  const dr = fr - ir;
  const dg = fg - ig;
  const db = fb - ib;
  const base = ir * NR + ig * NG + ib;
  c.i0 = base;
  c.i3 = base + NR + NG + 1;
  if (dr >= dg) {
    if (dg >= db) {
      c.i1 = base + NR;
      c.i2 = base + NR + NG;
      c.w0 = 1 - dr;
      c.w1 = dr - dg;
      c.w2 = dg - db;
      c.w3 = db;
    } else if (dr >= db) {
      c.i1 = base + NR;
      c.i2 = base + NR + 1;
      c.w0 = 1 - dr;
      c.w1 = dr - db;
      c.w2 = db - dg;
      c.w3 = dg;
    } else {
      c.i1 = base + 1;
      c.i2 = base + NR + 1;
      c.w0 = 1 - db;
      c.w1 = db - dr;
      c.w2 = dr - dg;
      c.w3 = dg;
    }
  } else if (db >= dg) {
    c.i1 = base + 1;
    c.i2 = base + NG + 1;
    c.w0 = 1 - db;
    c.w1 = db - dg;
    c.w2 = dg - dr;
    c.w3 = dr;
  } else if (db >= dr) {
    c.i1 = base + NG;
    c.i2 = base + NG + 1;
    c.w0 = 1 - dg;
    c.w1 = dg - db;
    c.w2 = db - dr;
    c.w3 = dr;
  } else {
    c.i1 = base + NG;
    c.i2 = base + NR + NG;
    c.w0 = 1 - dg;
    c.w1 = dg - dr;
    c.w2 = dr - db;
    c.w3 = db;
  }
};

const newCorners = (): Corners => ({ i0: 0, i1: 0, i2: 0, i3: 0, w0: 0, w1: 0, w2: 0, w3: 0 });

export interface ProofView {
  /** Show the colours as they print. */
  proof: boolean;
  /** Paint over what won't print with `warning`. */
  gamut: boolean;
  /** The gamut warning's colour, 0–255 each. */
  warning: [number, number, number];
  /**
   * View ▸ Color Vision: then show it as this viewer sees it — the print as
   * they see it, when proofing. The gamut warning is painted after, so it
   * stays the colour chosen for it.
   */
  vision?: VisionSim | null;
}

/**
 * RGBA pixels (straight alpha, as a canvas hands them over) proofed in
 * place. Transparency is left as it is. Returns how many visible pixels are
 * out of gamut. Without a table (no print condition needed: only a colour
 * vision is being simulated) only the vision is applied.
 */
export const proofPixels = (data: Uint8ClampedArray, table: ProofTable | null, view: ProofView): number => {
  const vision = view.vision ?? null;
  if (!table || (!view.proof && !view.gamut)) {
    if (vision) simulatePixels(data, vision);
    return 0;
  }
  const { shown } = table;
  const limit = table.condition.tolerance;
  const c = newCorners();
  let flagged = 0;
  // Labels are mostly flat colour: the last pixel's answer is usually this one's too.
  let last = -1;
  let pr = 0;
  let pg = 0;
  let pb = 0;
  let out = false;
  for (let i = 0; i < data.length; i += 4) {
    if (data[i + 3] === 0) continue;
    const key = (data[i] << 16) | (data[i + 1] << 8) | data[i + 2];
    if (key !== last) {
      last = key;
      corners(data[i], data[i + 1], data[i + 2], c);
      const a = c.i0 * 4;
      const b = c.i1 * 4;
      const d = c.i2 * 4;
      const e = c.i3 * 4;
      out = c.w0 * shown[a + 3] + c.w1 * shown[b + 3] + c.w2 * shown[d + 3] + c.w3 * shown[e + 3] > limit;
      if (view.proof) {
        pr = c.w0 * shown[a] + c.w1 * shown[b] + c.w2 * shown[d] + c.w3 * shown[e];
        pg = c.w0 * shown[a + 1] + c.w1 * shown[b + 1] + c.w2 * shown[d + 1] + c.w3 * shown[e + 1];
        pb = c.w0 * shown[a + 2] + c.w1 * shown[b + 2] + c.w2 * shown[d + 2] + c.w3 * shown[e + 2];
      } else {
        pr = data[i];
        pg = data[i + 1];
        pb = data[i + 2];
      }
      if (vision) {
        const seen = simulate(vision, [pr / 255, pg / 255, pb / 255]);
        pr = Math.round(seen[0] * 255);
        pg = Math.round(seen[1] * 255);
        pb = Math.round(seen[2] * 255);
      }
    }
    if (out) flagged += 1;
    if (out && view.gamut) {
      data[i] = view.warning[0];
      data[i + 1] = view.warning[1];
      data[i + 2] = view.warning[2];
    } else if (view.proof || vision) {
      data[i] = pr;
      data[i + 1] = pg;
      data[i + 2] = pb;
    }
  }
  return flagged;
};

/**
 * RGBA pixels as device values (C M Y K bytes for a press: 255 is full ink),
 * `channels` to a pixel. Transparent pixels are composited on paper white
 * first: a separation has no transparency.
 */
export const separatePixels = (data: Uint8ClampedArray, table: ProofTable): Uint8Array => {
  const { device, channels } = table;
  const out = new Uint8Array((data.length / 4) * channels);
  const c = newCorners();
  let last = -1;
  const value = new Uint8Array(channels);
  for (let i = 0, o = 0; i < data.length; i += 4, o += channels) {
    const alpha = data[i + 3];
    let r = data[i];
    let g = data[i + 1];
    let b = data[i + 2];
    if (alpha < 255) {
      const t = alpha / 255;
      r = Math.round(r * t + 255 * (1 - t));
      g = Math.round(g * t + 255 * (1 - t));
      b = Math.round(b * t + 255 * (1 - t));
    }
    const key = (r << 16) | (g << 8) | b;
    if (key !== last) {
      last = key;
      corners(r, g, b, c);
      for (let ch = 0; ch < channels; ch += 1) {
        value[ch] = Math.round(
          c.w0 * device[c.i0 * channels + ch] + c.w1 * device[c.i1 * channels + ch] + c.w2 * device[c.i2 * channels + ch] + c.w3 * device[c.i3 * channels + ch]
        );
      }
    }
    for (let ch = 0; ch < channels; ch += 1) out[o + ch] = value[ch];
  }
  return out;
};
