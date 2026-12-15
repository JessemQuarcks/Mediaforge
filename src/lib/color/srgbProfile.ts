/**
 * The working space as an ICC profile, to travel inside the files the editor
 * writes: without one, a PNG, JPEG or PDF is "untagged" and whatever opens
 * it guesses what its numbers mean.
 *
 * A version 2 matrix profile — the red, green and blue colorants (D50), the
 * white point and the sRGB tone curve as a 1024-point table — which every
 * colour-managed program reads. About 2.5 kB.
 */
import { SRGB_TO_XYZ, toLinear } from "./spaces";
import { tr } from "../../i18n";

export const WORKING_SPACE_NAME = "sRGB IEC61966-2.1";

const ascii = (out: Uint8Array, at: number, value: string) => {
  for (let i = 0; i < value.length; i += 1) out[at + i] = value.charCodeAt(i) & 0x7f;
};

const pad4 = (n: number) => (n + 3) & ~3;

const build = (): Uint8Array => {
  const copyright = tr("color.srgbProfile.noCopyrightUseFreely");
  const descSize = pad4(12 + WORKING_SPACE_NAME.length + 1 + 4 + 4 + 2 + 1 + 67);
  const textSize = pad4(8 + copyright.length + 1);
  const xyzSize = 20;
  const CURVE = 1024;
  const curveSize = pad4(12 + CURVE * 2);
  // desc, cprt, wtpt, the three colorants, and one curve the three channels share.
  const tags: { sig: string; offset: number; size: number }[] = [];
  let at = 128 + 4 + 9 * 12;
  const place = (sig: string, size: number, shareWithLast = false) => {
    if (shareWithLast) tags.push({ sig, offset: tags[tags.length - 1].offset, size });
    else {
      tags.push({ sig, offset: at, size });
      at += size;
    }
  };
  place("desc", descSize);
  place("cprt", textSize);
  place("wtpt", xyzSize);
  place("rXYZ", xyzSize);
  place("gXYZ", xyzSize);
  place("bXYZ", xyzSize);
  place("rTRC", curveSize);
  place("gTRC", curveSize, true);
  place("bTRC", curveSize, true);

  const out = new Uint8Array(at);
  const view = new DataView(out.buffer);
  const fixed = (offset: number, value: number) => view.setInt32(offset, Math.round(value * 65536));

  view.setUint32(0, out.length);
  view.setUint32(8, 0x02100000); // version 2.1
  ascii(out, 12, "mntr");
  ascii(out, 16, "RGB ");
  ascii(out, 20, "XYZ ");
  // Created: a fixed date, so the same bytes are written every time.
  view.setUint16(24, 2024);
  view.setUint16(26, 1);
  view.setUint16(28, 1);
  ascii(out, 36, "acsp");
  // Rendering intent 0 (perceptual); the illuminant is D50, as the format requires.
  fixed(68, 0.9642);
  fixed(72, 1);
  fixed(76, 0.8249);

  view.setUint32(128, tags.length);
  tags.forEach((tag, i) => {
    ascii(out, 132 + i * 12, tag.sig);
    view.setUint32(136 + i * 12, tag.offset);
    view.setUint32(140 + i * 12, tag.size);
  });

  const find = (sig: string) => tags.find((t) => t.sig === sig)!.offset;
  let p = find("desc");
  ascii(out, p, "desc");
  view.setUint32(p + 8, WORKING_SPACE_NAME.length + 1);
  ascii(out, p + 12, WORKING_SPACE_NAME);
  // (The Unicode and Macintosh versions of the name are left empty.)

  p = find("cprt");
  ascii(out, p, "text");
  ascii(out, p + 8, copyright);

  const xyz = (sig: string, x: number, y: number, z: number) => {
    const o = find(sig);
    ascii(out, o, "XYZ ");
    fixed(o + 8, x);
    fixed(o + 12, y);
    fixed(o + 16, z);
  };
  // The screen's own white, D65 — as the sRGB profiles that ship with operating systems give it.
  xyz("wtpt", 0.9505, 1, 1.089);
  xyz("rXYZ", SRGB_TO_XYZ[0], SRGB_TO_XYZ[3], SRGB_TO_XYZ[6]);
  xyz("gXYZ", SRGB_TO_XYZ[1], SRGB_TO_XYZ[4], SRGB_TO_XYZ[7]);
  xyz("bXYZ", SRGB_TO_XYZ[2], SRGB_TO_XYZ[5], SRGB_TO_XYZ[8]);

  p = find("rTRC");
  ascii(out, p, "curv");
  view.setUint32(p + 8, CURVE);
  for (let i = 0; i < CURVE; i += 1) view.setUint16(p + 12 + i * 2, Math.round(toLinear(i / (CURVE - 1)) * 65535));
  return out;
};

let profile: Uint8Array | null = null;

/** The sRGB ICC profile. The same bytes every time. */
export const srgbProfile = (): Uint8Array => (profile ??= build());
