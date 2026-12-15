/**
 * Reading an ICC profile — the file a press, a paper or a desktop printer's
 * media setting is characterised by — as a print condition.
 *
 * What is read is what output profiles are made of: the lookup tables each
 * way between device values and L*a*b* (the `A2Bn` and `B2An` tags, as 8- or
 * 16-bit tables: `mft1`, `mft2`), for the three rendering intents, and the
 * paper white. That covers the standard press profiles (FOGRA, GRACoL, SWOP,
 * Japan Color, ECI's) and the profiles printer makers and profiling tools
 * write. Display and working-space profiles (matrix profiles) describe no
 * printer, and are refused with a reason.
 */
import type { Intent, PrintCondition } from "./condition";
import type { Vec3 } from "./spaces";
import { WHITE } from "./spaces";
import { tr } from "../../i18n";

/** Why a file can't be used: said to the user as it is. */
export class IccError extends Error {}

/** The largest profile read (press profiles are 0.5–3 MB). */
export const ICC_MAX_BYTES = 32 * 1024 * 1024;

interface Tag {
  offset: number;
  size: number;
}

export interface IccHeader {
  /** Major.minor, e.g. "2.1" or "4.3". */
  version: string;
  /** 'prtr', 'mntr', 'scnr', 'link', 'spac', 'abst', 'nmcl'. */
  deviceClass: string;
  /** 'CMYK', 'RGB ', 'GRAY', … */
  space: string;
  /** 'Lab ' or 'XYZ '. */
  pcs: string;
  name: string;
}

const text = (bytes: Uint8Array, at: number, length: number) => {
  let out = "";
  for (let i = at; i < at + length && i < bytes.length; i += 1) out += String.fromCharCode(bytes[i]);
  return out;
};

const tagsOf = (bytes: Uint8Array, view: DataView): Map<string, Tag> => {
  const tags = new Map<string, Tag>();
  const count = view.getUint32(128);
  if (count > 1024 || 132 + count * 12 > bytes.length) throw new IccError(tr("color.icc.thisFileIsDamagedItsTable"));
  for (let i = 0; i < count; i += 1) {
    const at = 132 + i * 12;
    const offset = view.getUint32(at + 4);
    const size = view.getUint32(at + 8);
    if (offset + size > bytes.length) throw new IccError(tr("color.icc.thisFileIsDamagedPartOf"));
    tags.set(text(bytes, at, 4), { offset, size });
  }
  return tags;
};

/** The profile's own name: an ASCII description (version 2) or a localised one (version 4). */
const description = (bytes: Uint8Array, view: DataView, tag: Tag | undefined): string => {
  if (!tag || tag.size < 12) return "";
  const type = text(bytes, tag.offset, 4);
  if (type === "desc") {
    const length = Math.min(view.getUint32(tag.offset + 8), tag.size - 12);
    return text(bytes, tag.offset + 12, length).replace(/\0+$/, "").trim();
  }
  if (type === "mluc" && tag.size >= 28 && view.getUint32(tag.offset + 8) > 0) {
    const length = view.getUint32(tag.offset + 20);
    const at = tag.offset + view.getUint32(tag.offset + 24);
    let out = "";
    for (let i = 0; i + 1 < length && at + i + 1 < bytes.length; i += 2) out += String.fromCharCode(view.getUint16(at + i));
    return out.replace(/\0+$/, "").trim();
  }
  return "";
};

const viewOf = (bytes: Uint8Array) => new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);

const open = (bytes: Uint8Array) => {
  if (bytes.length < 132 || text(bytes, 36, 4) !== "acsp") throw new IccError(tr("color.icc.thisIsNotAnIccProfile"));
  if (bytes.length > ICC_MAX_BYTES) throw new IccError(tr("color.icc.thisProfileIsTooLargeTo"));
  const view = viewOf(bytes);
  const tags = tagsOf(bytes, view);
  const header: IccHeader = {
    version: `${bytes[8]}.${bytes[9] >> 4}`,
    deviceClass: text(bytes, 12, 4),
    space: text(bytes, 16, 4),
    pcs: text(bytes, 20, 4),
    name: description(bytes, view, tags.get("desc")),
  };
  return { view, tags, header };
};

/** What the file says it is, without building anything from it. */
export const readIccHeader = (bytes: Uint8Array): IccHeader => open(bytes).header;

/* -------------------------------------------------------------------------
 * Lookup tables
 * ---------------------------------------------------------------------- */

interface Lut {
  inputs: number;
  outputs: number;
  grid: number;
  /** 16-bit (`mft2`) or 8-bit (`mft1`): they encode L*a*b* differently. */
  wide: boolean;
  /** One curve per input, then the grid, then one curve per output; all values 0–1. */
  inCurves: Float32Array[];
  clut: Float32Array;
  outCurves: Float32Array[];
}

const readLut = (bytes: Uint8Array, view: DataView, tag: Tag): Lut => {
  const at = tag.offset;
  const type = text(bytes, at, 4);
  if (type !== "mft1" && type !== "mft2") {
    throw new IccError(
      type === "mAB " || type === "mBA "
        ? tr("color.icc.thisProfileKeepsItsTablesIn")
        : tr("color.icc.thisProfilesColourTablesAreIn")
    );
  }
  const wide = type === "mft2";
  const inputs = bytes[at + 8];
  const outputs = bytes[at + 9];
  const grid = bytes[at + 10];
  if (inputs < 1 || inputs > 4 || outputs < 1 || outputs > 4 || grid < 2) throw new IccError(tr("color.icc.thisProfilesColourTablesHaveA"));
  let p = at + 48;
  const inEntries = wide ? view.getUint16(p) : 256;
  const outEntries = wide ? view.getUint16(p + 2) : 256;
  if (wide) p += 4;
  const points = grid ** inputs * outputs;
  const width = wide ? 2 : 1;
  if (inEntries < 2 || outEntries < 2 || p + (inputs * inEntries + points + outputs * outEntries) * width > at + tag.size) {
    throw new IccError(tr("color.icc.thisFileIsDamagedAColour"));
  }
  const read = (count: number): Float32Array => {
    const out = new Float32Array(count);
    if (wide) for (let i = 0; i < count; i += 1) out[i] = view.getUint16(p + i * 2) / 65535;
    else for (let i = 0; i < count; i += 1) out[i] = bytes[p + i] / 255;
    p += count * width;
    return out;
  };
  const inCurves = Array.from({ length: inputs }, () => read(inEntries));
  const clut = read(points);
  const outCurves = Array.from({ length: outputs }, () => read(outEntries));
  return { inputs, outputs, grid, wide, inCurves, clut, outCurves };
};

const curve = (table: Float32Array, v: number): number => {
  const t = (v < 0 ? 0 : v > 1 ? 1 : v) * (table.length - 1);
  const i = Math.min(table.length - 2, Math.floor(t));
  return table[i] + (table[i + 1] - table[i]) * (t - i);
};

/** Values through a table: the input curves, the grid (interpolated linearly along every axis), the output curves. */
const evaluate = (lut: Lut, input: number[]): number[] => {
  const { inputs, outputs, grid, clut } = lut;
  const index = new Array<number>(inputs);
  const frac = new Array<number>(inputs);
  for (let d = 0; d < inputs; d += 1) {
    const t = curve(lut.inCurves[d], input[d]) * (grid - 1);
    const i = Math.min(grid - 2, Math.floor(t));
    index[d] = i;
    frac[d] = t - i;
  }
  const out = new Array<number>(outputs).fill(0);
  for (let corner = 0; corner < 1 << inputs; corner += 1) {
    let weight = 1;
    let offset = 0;
    // The first input is the slowest-moving axis of the grid.
    for (let d = 0; d < inputs; d += 1) {
      const high = (corner >> d) & 1;
      weight *= high ? frac[d] : 1 - frac[d];
      offset = offset * grid + index[d] + high;
    }
    if (weight === 0) continue;
    for (let o = 0; o < outputs; o += 1) out[o] += weight * clut[offset * outputs + o];
  }
  for (let o = 0; o < outputs; o += 1) out[o] = curve(lut.outCurves[o], out[o]);
  return out;
};

/** L*a*b* as a table holds it: 16-bit tables use the older encoding, where 0xFF00 is L* 100. */
const encodeLab = (lab: Vec3, wide: boolean): number[] =>
  wide
    ? [(lab[0] / 100) * (65280 / 65535), ((lab[1] + 128) * 256) / 65535, ((lab[2] + 128) * 256) / 65535]
    : [lab[0] / 100, (lab[1] + 128) / 255, (lab[2] + 128) / 255];

const decodeLab = (v: number[], wide: boolean): Vec3 =>
  wide
    ? [v[0] * (65535 / 65280) * 100, (v[1] * 65535) / 256 - 128, (v[2] * 65535) / 256 - 128]
    : [v[0] * 100, v[1] * 255 - 128, v[2] * 255 - 128];

/* -------------------------------------------------------------------------
 * The profile as a print condition
 * ---------------------------------------------------------------------- */

const s15 = (view: DataView, at: number) => view.getInt32(at) / 65536;

/**
 * The print condition an ICC profile describes. Throws `IccError`, worded
 * for the user, for a file that is not a profile, is damaged, or describes
 * something other than a CMYK or RGB printer.
 */
export const iccCondition = (bytes: Uint8Array, id: string, fallbackName = tr("color.icc.iccProfile")): PrintCondition => {
  const { view, tags, header } = open(bytes);
  const space = header.space === "CMYK" ? "cmyk" : header.space === "RGB " ? "rgb" : null;
  const toLabTag = tags.get("A2B1") ?? tags.get("A2B0");
  const toDeviceTags: Partial<Record<Intent, Tag>> = {
    relative: tags.get("B2A1") ?? tags.get("B2A0"),
    perceptual: tags.get("B2A0"),
    saturation: tags.get("B2A2"),
  };
  if (!toLabTag || !toDeviceTags.relative) {
    throw new IccError(
      header.deviceClass === "mntr" || header.deviceClass === "spac"
        ? tr("color.icc.nameDescribesAScreenOrWorking", { name: header.name || fallbackName })
        : tr("color.icc.thisProfileHasNoTablesFor")
    );
  }
  if (!space) throw new IccError(header.space.trim()
        ? tr("color.icc.thisProfileIsForSpaceDevices", { space: header.space.trim() })
        : tr("color.icc.thisProfileIsForAnUnknownKind"));
  if (header.pcs !== "Lab ") throw new IccError(tr("color.icc.thisProfileConnectsThroughXyzRather"));

  const channels = space === "cmyk" ? 4 : 3;
  const toLabLut = readLut(bytes, view, toLabTag);
  if (toLabLut.inputs !== channels || toLabLut.outputs !== 3) throw new IccError(tr("color.icc.thisProfilesTablesDontMatchThe"));
  const luts = new Map<Tag, Lut>();
  const toDeviceLuts: Partial<Record<Intent, Lut>> = {};
  for (const intent of ["relative", "perceptual", "saturation"] as Intent[]) {
    const tag = toDeviceTags[intent];
    if (!tag) continue;
    let lut = luts.get(tag);
    if (!lut) {
      lut = readLut(bytes, view, tag);
      if (lut.inputs !== 3 || lut.outputs !== channels) throw new IccError(tr("color.icc.thisProfilesTablesDontMatchThe"));
      luts.set(tag, lut);
    }
    toDeviceLuts[intent] = lut;
  }
  const relative = toDeviceLuts.relative as Lut;

  const white = tags.get("wtpt");
  const mediaWhite: Vec3 =
    white && white.size >= 20 && text(bytes, white.offset, 4) === "XYZ "
      ? [s15(view, white.offset + 8), s15(view, white.offset + 12), s15(view, white.offset + 16)]
      : [...WHITE];
  // A white point that is no white at all (zeros, in a careless profile) would turn the paper black.
  const usable = mediaWhite.every((v) => v > 0.3 && v < 1.3);

  const name = header.name || fallbackName;
  return {
    id,
    name,
    kind: "icc",
    space,
    intents: (["relative", "perceptual", "saturation"] as Intent[]).filter((i) => toDeviceLuts[i]),
    mediaWhite: usable ? mediaWhite : [...WHITE],
    toDevice: (lab, intent) => evaluate(toDeviceLuts[intent] ?? relative, encodeLab(lab, (toDeviceLuts[intent] ?? relative).wide)),
    toLab: (device) => decodeLab(evaluate(toLabLut, device), toLabLut.wide),
    // A table's round trip is only as fine as its grid: a few ΔE of slack keeps printable colours from being flagged.
    tolerance: 3,
    note: tr("color.icc.iccProfileVersionForACmyk", { version: header.version, isCmyk: space === "cmyk" }),
    profile: bytes,
  };
};
