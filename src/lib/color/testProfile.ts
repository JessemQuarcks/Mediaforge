/**
 * For tests: an ICC profile written from a print condition — its colours
 * sampled into the 16-bit lookup tables (`mft2`) a press profile is made of
 * — so the profile reader is tested on a file whose right answers are known.
 */
import type { PrintCondition } from "./condition";

const ascii = (out: Uint8Array, at: number, value: string) => {
  for (let i = 0; i < value.length; i += 1) out[at + i] = value.charCodeAt(i);
};

const pad4 = (n: number) => (n + 3) & ~3;

/** A lookup table: `grid` points along each of `inputs` axes (first input slowest), identity curves either side. */
const mft2 = (inputs: number, outputs: number, grid: number, sample: (input: number[]) => number[]): Uint8Array => {
  const points = grid ** inputs;
  const out = new Uint8Array(pad4(52 + (inputs * 2 + points * outputs + outputs * 2) * 2));
  const view = new DataView(out.buffer);
  ascii(out, 0, "mft2");
  out[8] = inputs;
  out[9] = outputs;
  out[10] = grid;
  for (const i of [0, 4, 8]) view.setInt32(12 + i * 4, 65536); // identity matrix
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

/** L*a*b* in a 16-bit table's encoding, and back. */
const encodeLab = (lab: number[]) => [(lab[0] / 100) * (65280 / 65535), ((lab[1] + 128) * 256) / 65535, ((lab[2] + 128) * 256) / 65535];
const decodeLab = (v: number[]): [number, number, number] => [v[0] * (65535 / 65280) * 100, (v[1] * 65535) / 256 - 128, (v[2] * 65535) / 256 - 128];

/** A version 2 CMYK output profile for `condition`, named `name`. */
export const profileOf = (condition: PrintCondition, name: string, { toDeviceGrid = 17, toLabGrid = 7 } = {}): Uint8Array => {
  const toLab = mft2(4, 3, toLabGrid, (cmyk) => encodeLab(condition.toLab(cmyk)));
  const toDevice = mft2(3, 4, toDeviceGrid, (lab) => condition.toDevice(decodeLab(lab), "relative"));
  const desc = new Uint8Array(pad4(12 + name.length + 1 + 78));
  ascii(desc, 0, "desc");
  new DataView(desc.buffer).setUint32(8, name.length + 1);
  ascii(desc, 12, name);
  const white = new Uint8Array(20);
  ascii(white, 0, "XYZ ");
  condition.mediaWhite.forEach((v, i) => new DataView(white.buffer).setInt32(8 + i * 4, Math.round(v * 65536)));

  const tags: [string, Uint8Array][] = [
    ["desc", desc],
    ["wtpt", white],
    ["A2B0", toLab],
    ["A2B1", toLab],
    ["B2A0", toDevice],
    ["B2A1", toDevice],
  ];
  const data = new Map<Uint8Array, number>();
  let size = 128 + 4 + tags.length * 12;
  for (const [, bytes] of tags) {
    if (!data.has(bytes)) {
      data.set(bytes, size);
      size += bytes.length;
    }
  }
  const out = new Uint8Array(size);
  const view = new DataView(out.buffer);
  view.setUint32(0, size);
  view.setUint32(8, 0x02100000);
  ascii(out, 12, "prtr");
  ascii(out, 16, "CMYK");
  ascii(out, 20, "Lab ");
  ascii(out, 36, "acsp");
  view.setUint32(128, tags.length);
  tags.forEach(([sig, bytes], i) => {
    ascii(out, 132 + i * 12, sig);
    view.setUint32(136 + i * 12, data.get(bytes) as number);
    view.setUint32(140 + i * 12, bytes.length);
    out.set(bytes, data.get(bytes) as number);
  });
  return out;
};
