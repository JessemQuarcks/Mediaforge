/**
 * Colours for the press: a working-space colour as the output condition's
 * process inks, worked out exactly (through the condition itself, not a
 * lookup table) because a vector file holds only a handful of colours and
 * each should be the number the condition gives.
 */
import type { PrintCondition } from "../color/condition";
import type { ProofSettings } from "../color/proof";
import { prover } from "../color/proof";

export type Cmyk = [number, number, number, number];

const r4 = (v: number) => Math.round(Math.min(1, Math.max(0, v)) * 10000) / 10000;

/**
 * A converter to the condition's C M Y K (0–1 each). Paper white is no ink
 * at all. With `pureBlack`, the working space's black is black ink alone:
 * type and hairlines in one ink stay sharp when the plates are a hair out
 * of register, where a black built from four inks would fringe.
 */
export const pressConverter = (condition: PrintCondition, settings: ProofSettings, pureBlack: boolean): ((r: number, g: number, b: number) => Cmyk) => {
  const prove = prover(condition, { ...settings, paper: false });
  const seen = new Map<string, Cmyk>();
  return (r, g, b) => {
    if (r >= 0.9995 && g >= 0.9995 && b >= 0.9995) return [0, 0, 0, 0];
    if (pureBlack && r <= 0.0005 && g <= 0.0005 && b <= 0.0005) return [0, 0, 0, 1];
    const key = `${r},${g},${b}`;
    let hit = seen.get(key);
    if (!hit) {
      const d = prove(r, g, b).device;
      hit = [r4(d[0]), r4(d[1]), r4(d[2]), r4(d[3])];
      if (seen.size > 4096) seen.clear();
      seen.set(key, hit);
    }
    return hit;
  };
};

/** zlib, with the browser's own compressor. Rejects where there is none. */
export const zlib = async (bytes: Uint8Array): Promise<Uint8Array> => {
  // i18n-ignore: an API's name, for whoever catches this.
  if (typeof CompressionStream === "undefined") throw new Error("CompressionStream");
  const stream = new CompressionStream("deflate");
  const writer = stream.writable.getWriter();
  const reader = stream.readable.getReader();
  const chunks: Uint8Array[] = [];
  const reading = (async () => {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      chunks.push(value as Uint8Array);
    }
  })();
  await writer.write(bytes as BufferSource);
  await writer.close();
  await reading;
  const out = new Uint8Array(chunks.reduce((n, c) => n + c.length, 0));
  let at = 0;
  for (const c of chunks) {
    out.set(c, at);
    at += c.length;
  }
  return out;
};
