/**
 * An ICC profile written from a print condition that has none of its own —
 * the editor's built-in press models (`press.ts`). A PDF/X file has to carry
 * the profile its numbers were made for; for a model, that profile is the
 * model itself, sampled into the lookup tables an output profile is made of
 * (version 2, `mft2`, 16 bits), so whoever opens the file sees the colours
 * exactly as they were separated here.
 *
 * It says what it is: its description ends in "(model)". The measured
 * characterisation of a real press is its own ICC profile, loaded in
 * View ▸ Proof Setup — which is embedded as it is, never rewritten.
 */
import type { PrintCondition } from "./condition";

const ascii = (out: Uint8Array, at: number, value: string) => {
  for (let i = 0; i < value.length; i += 1) out[at + i] = value.charCodeAt(i) & 0x7f;
};

const pad4 = (n: number) => (n + 3) & ~3;

const plain = (text: string) => text.replace(/[^\x20-\x7e]/g, "?");

/** A 16-bit lookup table: `grid` points along each of `inputs` axes (the first input slowest), straight curves either side. */
const mft2 = (inputs: number, outputs: number, grid: number, sample: (input: number[]) => number[]): Uint8Array => {
  const points = grid ** inputs;
  const out = new Uint8Array(pad4(52 + (inputs * 2 + points * outputs + outputs * 2) * 2));
  const view = new DataView(out.buffer);
  ascii(out, 0, "mft2");
  out[8] = inputs;
  out[9] = outputs;
  out[10] = grid;
  // The matrix: identity (it only ever applies to XYZ, which this is not).
  for (const i of [0, 4, 8]) view.setInt32(12 + i * 4, 65536);
  view.setUint16(48, 2);
  view.setUint16(50, 2);
  let p = 52;
  const put = (v: number) => {
    view.setUint16(p, Math.round(Math.min(1, Math.max(0, v)) * 65535));
    p += 2;
  };
  for (let i = 0; i < inputs; i += 1) [0, 1].forEach(put);
  const at = new Array<number>(inputs).fill(0);
  for (let n = 0; n < points; n += 1) {
    let rest = n;
    for (let d = inputs - 1; d >= 0; d -= 1) {
      at[d] = (rest % grid) / (grid - 1);
      rest = Math.floor(rest / grid);
    }
    sample(at).forEach(put);
  }
  for (let i = 0; i < outputs; i += 1) [0, 1].forEach(put);
  return out;
};

/** L*a*b* as a version 2 16-bit table holds it (L* 100 is 0xFF00), and back. */
const encodeLab = (lab: number[]) => [(lab[0] / 100) * (65280 / 65535), ((lab[1] + 128) * 256) / 65535, ((lab[2] + 128) * 256) / 65535];
const decodeLab = (v: number[]): [number, number, number] => [v[0] * (65535 / 65280) * 100, (v[1] * 65535) / 256 - 128, (v[2] * 65535) / 256 - 128];

const textTag = (type: "desc" | "text", value: string): Uint8Array => {
  const s = plain(value);
  if (type === "text") {
    const out = new Uint8Array(pad4(8 + s.length + 1));
    ascii(out, 0, "text");
    ascii(out, 8, s);
    return out;
  }
  // An ASCII description, with its (empty) Unicode and script-code parts.
  const out = new Uint8Array(pad4(12 + s.length + 1 + 78));
  ascii(out, 0, "desc");
  new DataView(out.buffer).setUint32(8, s.length + 1);
  ascii(out, 12, s);
  return out;
};

const xyzTag = (xyz: readonly number[]): Uint8Array => {
  const out = new Uint8Array(20);
  ascii(out, 0, "XYZ ");
  xyz.forEach((v, i) => new DataView(out.buffer).setInt32(8 + i * 4, Math.round(v * 65536)));
  return out;
};

/** The name a profile written from this condition carries. */
// i18n-ignore: written into the profile, where descriptions are ASCII.
export const modelProfileName = (condition: Pick<PrintCondition, "name">) => `${plain(condition.name)} (model)`;

const written = new WeakMap<PrintCondition, Uint8Array>();

/**
 * A CMYK output profile (ICC version 2.4) of the condition. Worked out once
 * for each condition: sampling its separations takes a moment.
 */
export const writeProfile = (condition: PrintCondition, { toDeviceGrid = 17, toLabGrid = 11, at = new Date() } = {}): Uint8Array => {
  const hit = written.get(condition);
  if (hit) return hit;
  const toLab = mft2(4, 3, toLabGrid, (cmyk) => encodeLab(condition.toLab(cmyk)));
  const toDevice = mft2(3, 4, toDeviceGrid, (lab) => condition.toDevice(decodeLab(lab), "relative"));
  const tags: [string, Uint8Array][] = [
    ["desc", textTag("desc", modelProfileName(condition))],
    ["cprt", textTag("text", "No copyright: written from a model of the printing condition.")],
    ["wtpt", xyzTag(condition.mediaWhite)],
    // One table each way serves every intent: a model has only its colorimetry.
    ["A2B0", toLab],
    ["A2B1", toLab],
    ["A2B2", toLab],
    ["B2A0", toDevice],
    ["B2A1", toDevice],
    ["B2A2", toDevice],
  ];
  const where = new Map<Uint8Array, number>();
  let size = 128 + 4 + tags.length * 12;
  for (const [, bytes] of tags) {
    if (!where.has(bytes)) {
      where.set(bytes, size);
      size += bytes.length;
    }
  }
  const out = new Uint8Array(size);
  const view = new DataView(out.buffer);
  view.setUint32(0, size);
  view.setUint32(8, 0x02400000);
  ascii(out, 12, "prtr");
  ascii(out, 16, "CMYK");
  ascii(out, 20, "Lab ");
  [at.getUTCFullYear(), at.getUTCMonth() + 1, at.getUTCDate(), at.getUTCHours(), at.getUTCMinutes(), at.getUTCSeconds()].forEach((v, i) => view.setUint16(24 + i * 2, v));
  ascii(out, 36, "acsp");
  // Rendering intent: media-relative colorimetric. The illuminant is D50, as every profile's is.
  view.setUint32(64, 1);
  [0.9642, 1, 0.8249].forEach((v, i) => view.setInt32(68 + i * 4, Math.round(v * 65536)));
  view.setUint32(128, tags.length);
  tags.forEach(([signature, bytes], i) => {
    ascii(out, 132 + i * 12, signature);
    view.setUint32(136 + i * 12, where.get(bytes) as number);
    view.setUint32(140 + i * 12, bytes.length);
    out.set(bytes, where.get(bytes) as number);
  });
  written.set(condition, out);
  return out;
};
