/**
 * The bytes of an export that the browser's own encoders don't write: the
 * resolution inside a PNG or JPEG (so it opens at its physical size in print
 * software, not at 72 or 96 DPI), the colour profile inside a PNG, JPEG or
 * WebP (so its numbers mean one colour everywhere), a PDF holding one
 * picture per page, and a zip of several files.
 */
import { crc32 } from "../selection/pixels";
import type { Box, DielineStroke } from "../dieline/model";
import { dielineOps, dielineResources, pdfBox } from "../dieline/pdf";
import { pdfName } from "./pdfName";
import { tr } from "../../i18n";

type Part = Uint8Array | Blob;
// By shape, not `instanceof`: bytes made in another realm (a worker, a frame) are still bytes.
const sizeOf = (part: Part) => ("byteLength" in part ? part.byteLength : part.size);

const ascii = (text: string): Uint8Array => {
  const out = new Uint8Array(text.length);
  for (let i = 0; i < text.length; i += 1) out[i] = text.charCodeAt(i) & 0xff;
  return out;
};

const matches = (bytes: Uint8Array, at: number, text: string) => {
  if (at + text.length > bytes.length) return false;
  for (let i = 0; i < text.length; i += 1) if (bytes[at + i] !== text.charCodeAt(i)) return false;
  return true;
};

const concat = (parts: Uint8Array[]): Uint8Array => {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const p of parts) {
    out.set(p, at);
    at += p.length;
  }
  return out;
};

/* -------------------------------------------------------------------------
 * Resolution
 * ---------------------------------------------------------------------- */

const PNG_SIGNATURE = [137, 80, 78, 71, 13, 10, 26, 10];
/** Signature, then IHDR: length, type, 13 bytes, CRC. */
const AFTER_IHDR = 8 + 4 + 4 + 13 + 4;

/** A PNG with its resolution set (a pHYs chunk, in pixels per metre). Anything else comes back as it was. */
export const withPngDpi = (png: Uint8Array, dpi: number): Uint8Array => {
  if (png.length < AFTER_IHDR || PNG_SIGNATURE.some((b, i) => png[i] !== b) || !matches(png, 12, "IHDR")) return png;
  const perMetre = Math.max(1, Math.round(dpi / 0.0254));
  const chunk = new Uint8Array(4 + 4 + 9 + 4);
  const view = new DataView(chunk.buffer);
  view.setUint32(0, 9);
  chunk.set(ascii("pHYs"), 4);
  view.setUint32(8, perMetre);
  view.setUint32(12, perMetre);
  chunk[16] = 1; // unit: metre
  view.setUint32(17, crc32(chunk, 4, 17));
  // One already there (always straight after IHDR when a browser writes it) is replaced.
  const existing = matches(png, AFTER_IHDR + 4, "pHYs") ? chunk.length : 0;
  return concat([png.subarray(0, AFTER_IHDR), chunk, png.subarray(AFTER_IHDR + existing)]);
};

/** A JPEG with its resolution set (the JFIF header's density, in dots per inch). */
export const withJpegDpi = (jpeg: Uint8Array, dpi: number): Uint8Array => {
  if (jpeg.length < 4 || jpeg[0] !== 0xff || jpeg[1] !== 0xd8) return jpeg;
  const density = Math.min(0xffff, Math.max(1, Math.round(dpi)));
  if (jpeg[2] === 0xff && jpeg[3] === 0xe0 && matches(jpeg, 6, "JFIF\0") && jpeg.length >= 18) {
    const out = new Uint8Array(jpeg);
    const view = new DataView(out.buffer);
    out[13] = 1; // unit: inch
    view.setUint16(14, density);
    view.setUint16(16, density);
    return out;
  }
  // No JFIF header: give it one.
  const app0 = new Uint8Array(18);
  const view = new DataView(app0.buffer);
  view.setUint16(0, 0xffe0);
  view.setUint16(2, 16);
  app0.set(ascii(tr("export.files.jfif")), 4);
  app0[9] = 1;
  app0[10] = 1; // version 1.1
  app0[11] = 1;
  view.setUint16(12, density);
  view.setUint16(14, density);
  return concat([jpeg.subarray(0, 2), app0, jpeg.subarray(2)]);
};

/* -------------------------------------------------------------------------
 * Colour profile
 * ---------------------------------------------------------------------- */

const adler32 = (bytes: Uint8Array) => {
  let a = 1;
  let b = 0;
  for (let i = 0; i < bytes.length; i += 1) {
    a = (a + bytes[i]) % 65521;
    b = (b + a) % 65521;
  }
  return ((b << 16) | a) >>> 0;
};

/** Bytes as a zlib stream of stored (uncompressed) blocks: what a PNG's profile chunk must be wrapped in. */
const zlibStored = (bytes: Uint8Array): Uint8Array => {
  const parts: Uint8Array[] = [new Uint8Array([0x78, 0x01])];
  for (let at = 0; at < bytes.length || at === 0; at += 0xffff) {
    const block = bytes.subarray(at, at + 0xffff);
    const head = new Uint8Array(5);
    head[0] = at + 0xffff >= bytes.length ? 1 : 0;
    head[1] = block.length & 0xff;
    head[2] = block.length >> 8;
    head[3] = ~block.length & 0xff;
    head[4] = (~block.length >> 8) & 0xff;
    parts.push(head, block);
  }
  const sum = new Uint8Array(4);
  new DataView(sum.buffer).setUint32(0, adler32(bytes));
  parts.push(sum);
  return concat(parts);
};

/** Chunks that say what a PNG's colours are: the profile replaces them all. */
const PNG_COLOUR_CHUNKS = ["iCCP", "sRGB", "gAMA", "cHRM"];

/**
 * A PNG carrying an ICC profile (an iCCP chunk, straight after the header:
 * it has to come before the pixels). Anything it already said about its
 * colours is replaced. Anything that is not a PNG comes back as it was.
 */
export const withPngProfile = (png: Uint8Array, profile: Uint8Array, name: string): Uint8Array => {
  if (png.length < AFTER_IHDR || PNG_SIGNATURE.some((b, i) => png[i] !== b) || !matches(png, 12, "IHDR")) return png;
  // 1–79 Latin-1 characters, a zero, the compression method (0), the stream.
  const label = ascii(name.replace(/[^\x20-\x7e]/g, "").trim().slice(0, 79) || tr("export.files.iccProfile"));
  const stream = zlibStored(profile);
  const length = label.length + 2 + stream.length;
  const chunk = new Uint8Array(12 + length);
  const view = new DataView(chunk.buffer);
  view.setUint32(0, length);
  chunk.set(ascii("iCCP"), 4);
  chunk.set(label, 8);
  chunk.set(stream, 8 + label.length + 2);
  view.setUint32(8 + length, crc32(chunk, 4, 8 + length));

  const source = new DataView(png.buffer, png.byteOffset, png.byteLength);
  const parts: Uint8Array[] = [png.subarray(0, AFTER_IHDR), chunk];
  for (let at = AFTER_IHDR; at + 12 <= png.length; ) {
    const end = at + 12 + source.getUint32(at);
    if (end > png.length) return png;
    if (!PNG_COLOUR_CHUNKS.some((type) => matches(png, at + 4, type))) parts.push(png.subarray(at, end));
    at = end;
  }
  return concat(parts);
};

const JPEG_PROFILE_TAG = "ICC_PROFILE\0";
/** A JPEG segment holds 65 533 bytes; the tag and two counters take 14 of them. */
const JPEG_PROFILE_PIECE = 0xffff - 2 - 14;

/**
 * A JPEG carrying an ICC profile (APP2 segments, as many as it takes, after
 * the JFIF header). A profile already there is replaced.
 */
export const withJpegProfile = (jpeg: Uint8Array, profile: Uint8Array): Uint8Array => {
  if (jpeg.length < 4 || jpeg[0] !== 0xff || jpeg[1] !== 0xd8) return jpeg;
  const view = new DataView(jpeg.buffer, jpeg.byteOffset, jpeg.byteLength);
  // The segments before the picture itself, without any profile among them.
  const kept: Uint8Array[] = [];
  let at = 2;
  let after = 0;
  while (at + 4 <= jpeg.length && jpeg[at] === 0xff && jpeg[at + 1] >= 0xe0 && jpeg[at + 1] <= 0xef) {
    const end = at + 2 + view.getUint16(at + 2);
    if (end > jpeg.length) return jpeg;
    const isProfile = jpeg[at + 1] === 0xe2 && matches(jpeg, at + 4, JPEG_PROFILE_TAG);
    if (!isProfile) kept.push(jpeg.subarray(at, end));
    // The profile goes after JFIF, which must stay first.
    if (jpeg[at + 1] === 0xe0 && at === 2) after = 1;
    at = end;
  }
  const count = Math.ceil(profile.length / JPEG_PROFILE_PIECE);
  if (count < 1 || count > 255) return jpeg;
  const pieces: Uint8Array[] = [];
  for (let i = 0; i < count; i += 1) {
    const data = profile.subarray(i * JPEG_PROFILE_PIECE, (i + 1) * JPEG_PROFILE_PIECE);
    const segment = new Uint8Array(4 + 14 + data.length);
    const sv = new DataView(segment.buffer);
    sv.setUint16(0, 0xffe2);
    sv.setUint16(2, 2 + 14 + data.length);
    segment.set(ascii(JPEG_PROFILE_TAG), 4);
    segment[16] = i + 1;
    segment[17] = count;
    segment.set(data, 18);
    pieces.push(segment);
  }
  return concat([jpeg.subarray(0, 2), ...kept.slice(0, after), ...pieces, ...kept.slice(after), jpeg.subarray(at)]);
};

const riffChunk = (type: string, data: Uint8Array): Uint8Array => {
  const out = new Uint8Array(8 + data.length + (data.length & 1));
  out.set(ascii(type), 0);
  new DataView(out.buffer).setUint32(4, data.length, true);
  out.set(data, 8);
  return out;
};

/**
 * A WebP carrying an ICC profile: the file in its extended layout (a VP8X
 * header saying what it holds), with the profile ahead of the picture.
 */
export const withWebpProfile = (webp: Uint8Array, profile: Uint8Array): Uint8Array => {
  if (webp.length < 30 || !matches(webp, 0, "RIFF") || !matches(webp, 8, "WEBP")) return webp;
  const view = new DataView(webp.buffer, webp.byteOffset, webp.byteLength);
  const chunks: { type: string; bytes: Uint8Array }[] = [];
  for (let at = 12; at + 8 <= webp.length; ) {
    const size = view.getUint32(at + 4, true);
    const end = Math.min(webp.length, at + 8 + size + (size & 1));
    chunks.push({ type: String.fromCharCode(webp[at], webp[at + 1], webp[at + 2], webp[at + 3]), bytes: webp.subarray(at, end) });
    at = end;
  }
  const first = chunks[0];
  if (!first) return webp;
  let vp8x: Uint8Array;
  let rest = chunks;
  if (first.type === "VP8X" && first.bytes.length >= 18) {
    vp8x = new Uint8Array(first.bytes);
    rest = chunks.slice(1).filter((c) => c.type !== "ICCP");
  } else {
    // A plain file: its size and whether it has transparency are in the picture's own header.
    let width: number;
    let height: number;
    let alpha = false;
    const d = first.bytes;
    if (first.type === "VP8 " && d.length >= 18 && d[11] === 0x9d && d[12] === 0x01 && d[13] === 0x2a) {
      width = (d[14] | (d[15] << 8)) & 0x3fff;
      height = (d[16] | (d[17] << 8)) & 0x3fff;
    } else if (first.type === "VP8L" && d.length >= 13 && d[8] === 0x2f) {
      const bits = d[9] | (d[10] << 8) | (d[11] << 16) | (d[12] << 24);
      width = (bits & 0x3fff) + 1;
      height = ((bits >> 14) & 0x3fff) + 1;
      alpha = ((bits >> 28) & 1) === 1;
    } else return webp;
    const body = new Uint8Array(10);
    body[0] = alpha ? 0x10 : 0;
    body[4] = (width - 1) & 0xff;
    body[5] = ((width - 1) >> 8) & 0xff;
    body[6] = ((width - 1) >> 16) & 0xff;
    body[7] = (height - 1) & 0xff;
    body[8] = ((height - 1) >> 8) & 0xff;
    body[9] = ((height - 1) >> 16) & 0xff;
    vp8x = riffChunk("VP8X", body);
  }
  vp8x[8] |= 0x20; // has a colour profile
  const body = concat([ascii("WEBP"), vp8x, riffChunk("ICCP", profile), ...rest.map((c) => c.bytes)]);
  const head = new Uint8Array(8);
  head.set(ascii("RIFF"), 0);
  new DataView(head.buffer).setUint32(4, body.length, true);
  return concat([head, body]);
};

/** A picture file of this type carrying the profile; a type with no place for one comes back as it was. */
export const withProfile = (bytes: Uint8Array, mime: string, profile: Uint8Array, name: string): Uint8Array =>
  mime === "image/png"
    ? withPngProfile(bytes, profile, name)
    : mime === "image/jpeg"
      ? withJpegProfile(bytes, profile)
      : mime === "image/webp"
        ? withWebpProfile(bytes, profile)
        : bytes;

/* -------------------------------------------------------------------------
 * PDF
 * ---------------------------------------------------------------------- */

interface PdfPageSize {
  /** The picture's pixels. */
  width: number;
  height: number;
  /** The page it fills, edge to edge. */
  widthMm: number;
  heightMm: number;
  /** What the page is called in a reader's page list ("Cyan"), for the pages of a separated export. */
  label?: string;
  /**
   * Dielines over the picture, in millimetres from the page's top-left
   * corner: each stays a path, stroked in a Separation colour of its name
   * (see `dieline/pdf.ts`).
   */
  dielines?: DielineStroke[];
  /** Where the page is cut (its TrimBox) and how far the artwork runs past that (its BleedBox), mm from the top-left corner. */
  trim?: Box;
  bleed?: Box;
}

/** A spot ink as a PDF names it: its separation, and the process colour that stands in for it where it isn't printed. */
export interface PdfInk {
  name: string;
  /** C M Y K, 0–1 each. */
  alternate: [number, number, number, number];
}

export type PdfPage = PdfPageSize &
  (
    | {
        /** A baseline RGB JPEG, as a canvas writes it. */
        jpeg: Part;
      }
    | {
        /** Process colour: rows of C M Y K bytes (255 is full ink), as a zlib stream. */
        cmyk: Part;
      }
    | {
        /**
         * Process colour and spot inks: rows of C M Y K and then a byte for
         * each of `inks` (255 is full ink), as a zlib stream. Written as a
         * DeviceN image, so a RIP makes a plate of each ink by its name.
         */
        devicen: Part;
        inks: PdfInk[];
        /**
         * Which of C M Y K the rows hold (0 is cyan … 3 black), in order, when
         * not all four: a duotone in black and one spot ink is rows of two
         * bytes, and the file names those two inks and no others.
         */
        process?: number[];
      }
    | {
        /** One plate of a separated export: a byte a pixel (255 is full ink), as a zlib stream, in the ink `plate` names. */
        separation: Part;
        plate: PdfInk;
      }
  );

/** What a PDF says about the colours of its pictures. */
export interface PdfColor {
  /** The ICC profile the pictures' numbers are in: sRGB for JPEG pages, the press's for CMYK pages. Without it they are "device" colour: whatever the reader assumes. */
  profile?: Uint8Array;
  /** The printing the file is made for (a PDF/X output intent): a registered name such as "FOGRA39", or the profile's own. */
  condition?: { identifier: string; info: string; registered: boolean };
}

const pt = (mm: number) => String(Math.round(((mm * 72) / 25.4) * 1000) / 1000);

/** Text as a PDF string: plain ASCII, with the characters that mean something escaped. */
const pdfString = (value: string) => `(${value.replace(/[^\x20-\x7e]/g, "").replace(/[\\()]/g, "\\$&")})`;

export { pdfName };

/** A number for a PDF: no exponent, no more digits than mean anything. */
const num = (v: number) => String(Math.round(v * 10000) / 10000);

// i18n-ignore: the process separations' names, as every RIP knows them.
const PROCESS = ["Cyan", "Magenta", "Yellow", "Black"];

/** The function that gives one ink's alternate: none of it at 0, its process colour at 1. */
const tintFunction = (ink: PdfInk) => `<< /FunctionType 2 /Domain [0 1] /C0 [0 0 0 0] /C1 [${ink.alternate.map(num).join(" ")}] /N 1 >>`;

/** A one-ink colour space: a process plate is that ink of the process space, a spot plate is its own name. */
const separationSpace = (ink: PdfInk, cmyk: string) => {
  const process = PROCESS.indexOf(ink.name);
  if (process >= 0) {
    const c1 = [0, 0, 0, 0];
    c1[process] = 1;
    return `[/Separation ${pdfName(ink.name)} ${cmyk} << /FunctionType 2 /Domain [0 1] /C0 [0 0 0 0] /C1 [${c1.join(" ")}] /N 1 >>]`;
  }
  return `[/Separation ${pdfName(ink.name)} ${cmyk} ${tintFunction(ink)}]`;
};

/**
 * The PostScript calculator function (FunctionType 4) a DeviceN space of
 * C M Y K and spot inks is shown through where the inks aren't printed:
 * each process ink plus every spot ink's share of it, capped at full.
 * The stack starts as c m y k s1 … sn; the four results are worked out on
 * top of it, rolled beneath, and the inputs popped.
 */
export const devicenTransform = (inks: readonly PdfInk[], process?: readonly number[]): string => {
  if (process && process.length < 4) return mixTransform([...process.map(processAlternate), ...inks.map((ink) => ink.alternate)]);
  const n = 4 + inks.length;
  const ops: string[] = [];
  for (let j = 0; j < 4; j += 1) {
    // x_j: j results sit above the inputs, so it is always n - 1 down.
    // i18n-ignore
    ops.push(`${n - 1} index`);
    inks.forEach((ink, i) => {
      const share = ink.alternate[j];
      if (!share) return;
      // The partial sum sits above the j results: one more place down.
      // i18n-ignore
      ops.push(`${n - 1 - (4 + i) + j + 1} index ${num(share)} mul add`);
    });
    ops.push("dup 1 gt { pop 1 } if");
  }
  // i18n-ignore
  ops.push(`${n + 4} 4 roll`);
  for (let i = 0; i < n; i += 1) ops.push("pop");
  return `{ ${ops.join(" ")} }`;
};

/** A process ink's own share of C M Y K: all of itself. */
const processAlternate = (channel: number): [number, number, number, number] => {
  const out: [number, number, number, number] = [0, 0, 0, 0];
  out[channel] = 1;
  return out;
};

/**
 * The tint transform of any set of inks, each given by the process colour
 * that stands in for it (C M Y K, 0–1): every process ink is the sum of the
 * inks' shares of it, capped at full. The stack starts as t1 … tn; the four
 * results are worked out on top of it, rolled beneath, and the inputs popped.
 */
export const mixTransform = (alternates: readonly (readonly number[])[]): string => {
  const n = alternates.length;
  const ops: string[] = [];
  for (let j = 0; j < 4; j += 1) {
    ops.push("0");
    alternates.forEach((alternate, i) => {
      const share = alternate[j];
      if (!share) return;
      // Above input i sit the inputs after it, the j results so far and the partial sum.
      // i18n-ignore
      ops.push(`${n - 1 - i + j + 1} index ${num(share)} mul add`);
    });
    ops.push("dup 1 gt { pop 1 } if");
  }
  // i18n-ignore
  ops.push(`${n + 4} 4 roll`);
  for (let i = 0; i < n; i += 1) ops.push("pop");
  return `{ ${ops.join(" ")} }`;
};

/**
 * A PDF with one page per picture, each page exactly the picture's physical
 * size — so printing at "actual size" puts every label where the sheet says.
 * Returned in pieces (ready for `new Blob(parts)`), so the pictures are never
 * copied.
 *
 * Spot inks travel as named colorants: a page with them is a DeviceN image
 * (PDF 1.6's NChannel, so a reader's output preview lists every plate), a
 * page of a separated export a Separation image of its one ink.
 */
export const pdfParts = (pages: PdfPage[], color: PdfColor = {}): Part[] => {
  const parts: Part[] = [];
  const offsets: number[] = [];
  let length = 0;
  const push = (part: Part | string) => {
    const p = typeof part === "string" ? ascii(part) : part;
    parts.push(p);
    length += sizeOf(p);
  };
  const object = (id: number, body: string, stream?: Part) => {
    offsets[id] = length;
    push(`${id} 0 obj\n${body}\n`);
    if (stream) {
      push("stream\n");
      push(stream);
      push("\nendstream\n");
    }
    push("endobj\n");
  };

  const nchannel = pages.some((page) => "devicen" in page);
  push(nchannel ? "%PDF-1.6\n" : "%PDF-1.4\n");
  // A comment of high bytes marks the file as binary for anything that sniffs it.
  push(new Uint8Array([0x25, 0xe2, 0xe3, 0xcf, 0xd3, 0x0a]));
  // 1: catalog, 2: page tree, then page / contents / picture for each page, then the colour profile if there is one,
  // then the DeviceN pages' tint transforms.
  const pageId = (i: number) => 3 + i * 3;
  const profileId = color.profile ? 3 + pages.length * 3 : 0;
  const process = pages.some((page) => !("jpeg" in page));
  let nextId = 3 + pages.length * 3 + (color.profile ? 1 : 0);
  const cmykSpace = profileId && process ? `[/ICCBased ${profileId} 0 R]` : "/DeviceCMYK";

  // One tint transform for each set of inks the pages use.
  const transforms = new Map<string, { id: number; inks: PdfInk[]; process: number[] }>();
  const channelsOf = (page: { process?: number[] }) => page.process ?? [0, 1, 2, 3];
  const inkSet = (page: { inks: PdfInk[]; process?: number[] }) => `${channelsOf(page).join("")}\u0002${page.inks.map((i) => `${i.name}\u0000${i.alternate.join(",")}`).join("\u0001")}`;
  for (const page of pages) {
    if (!("devicen" in page) || transforms.has(inkSet(page))) continue;
    transforms.set(inkSet(page), { id: nextId, inks: page.inks, process: channelsOf(page) });
    nextId += 1;
  }

  const labels = pages.some((page) => page.label)
    ? ` /PageLabels << /Nums [${pages.map((page, i) => `${i} << /P ${pdfString(page.label ?? String(i + 1))} >>`).join(" ")}] >>`
    : "";
  const intent = color.condition
    ? ` /OutputIntents [<< /Type /OutputIntent /S /GTS_PDFX /OutputConditionIdentifier ${pdfString(color.condition.identifier)} /Info ${pdfString(color.condition.info)}` +
      `${color.condition.registered ? " /RegistryName (http://www.color.org)" : ""}${profileId && process ? ` /DestOutputProfile ${profileId} 0 R` : ""} >>]`
    : "";
  object(1, `<< /Type /Catalog /Pages 2 0 R${intent}${labels} >>`);
  object(2, `<< /Type /Pages /Kids [${pages.map((_, i) => `${pageId(i)} 0 R`).join(" ")}] /Count ${pages.length} >>`);
  pages.forEach((page, i) => {
    const id = pageId(i);
    const w = pt(page.widthMm);
    const h = pt(page.heightMm);
    const dielines = page.dielines?.length ? page.dielines : null;
    const cut = dielines ? dielineResources(dielines) : null;
    const resources =
      `/XObject << /Im0 ${id + 2} 0 R >>` +
      (cut ? ` /ColorSpace << ${cut.colorSpaces.join(" ")} >>${cut.states.length ? ` /ExtGState << ${cut.states.join(" ")} >>` : ""}` : "");
    const boxes = `${page.bleed ? ` /BleedBox ${pdfBox(page.bleed, page.heightMm)}` : ""}${page.trim ? ` /TrimBox ${pdfBox(page.trim, page.heightMm)}` : ""}`;
    object(id, `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${w} ${h}]${boxes} /Resources << ${resources} >> /Contents ${id + 1} 0 R >>`);
    // The picture, then the dielines over it: millimetres from the top-left corner, as they are kept.
    const k = num(72 / 25.4);
    const draw = ascii(`q ${w} 0 0 ${h} 0 0 cm /Im0 Do Q` + (dielines && cut ? `\nq ${k} 0 0 -${k} 0 ${h} cm\n${dielineOps(dielines, cut)}\nQ` : ""));
    object(id + 1, `<< /Length ${draw.length} >>`, draw);
    let data: Part;
    let space: string;
    if ("devicen" in page) {
      data = page.devicen;
      const channels = channelsOf(page);
      const names = [...channels.map((c) => pdfName(PROCESS[c])), ...page.inks.map((ink) => pdfName(ink.name))].join(" ");
      const colorants = page.inks.map((ink) => `${pdfName(ink.name)} ${separationSpace(ink, cmykSpace)}`).join(" ");
      // The process space is named whole, whichever of its inks the picture holds; with none of them there is nothing to name.
      const processSpace = channels.length ? ` /Process << /ColorSpace ${cmykSpace} /Components [${PROCESS.map(pdfName).join(" ")}] >>` : "";
      const attributes = `<< /Subtype /NChannel /Colorants << ${colorants} >>${processSpace} >>`;
      space = `[/DeviceN [${names}] ${cmykSpace} ${transforms.get(inkSet(page))!.id} 0 R ${attributes}]`;
    } else if ("separation" in page) {
      data = page.separation;
      space = separationSpace(page.plate, cmykSpace);
    } else if ("cmyk" in page) {
      data = page.cmyk;
      space = profileId ? `[/ICCBased ${profileId} 0 R]` : "/DeviceCMYK";
    } else {
      data = page.jpeg;
      space = profileId ? `[/ICCBased ${profileId} 0 R]` : "/DeviceRGB";
    }
    object(
      id + 2,
      `<< /Type /XObject /Subtype /Image /Width ${page.width} /Height ${page.height} /ColorSpace ${space} /BitsPerComponent 8 /Filter ${"jpeg" in page ? "/DCTDecode" : "/FlateDecode"} /Length ${sizeOf(data)} >>`,
      data
    );
  });
  if (color.profile) object(profileId, `<< /N ${process ? 4 : 3} /Alternate ${process ? "/DeviceCMYK" : "/DeviceRGB"} /Length ${color.profile.length} >>`, color.profile);
  for (const { id, inks, process: channels } of transforms.values()) {
    const code = ascii(devicenTransform(inks, channels));
    const n = channels.length + inks.length;
    object(id, `<< /FunctionType 4 /Domain [${Array(n).fill("0 1").join(" ")}] /Range [0 1 0 1 0 1 0 1] /Length ${code.length} >>`, code);
  }
  const count = nextId;
  const xref = length;
  push(`xref\n0 ${count}\n0000000000 65535 f \n`);
  for (let id = 1; id < count; id += 1) push(`${String(offsets[id]).padStart(10, "0")} 00000 n \n`);
  push(`trailer\n<< /Size ${count} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`);
  return parts;
};

/* -------------------------------------------------------------------------
 * Zip
 * ---------------------------------------------------------------------- */

export interface ZipEntry {
  name: string;
  data: Uint8Array;
}

/** A file for a zip whose bytes are held elsewhere (a Blob the browser may keep on disk): its checksum is worked out as it is added. */
export interface ZipBlobEntry {
  name: string;
  data: Blob;
  /** CRC-32 of the data. */
  crc: number;
}

const zipOf = (entries: { name: string; data: Part; crc: number }[], at: Date): Part[] => {
  const time = (at.getHours() << 11) | (at.getMinutes() << 5) | (at.getSeconds() >> 1);
  const date = ((Math.max(1980, at.getFullYear()) - 1980) << 9) | ((at.getMonth() + 1) << 5) | at.getDate();
  const encoder = new TextEncoder();
  const parts: Part[] = [];
  const directory: Uint8Array[] = [];
  let offset = 0;
  for (const entry of entries) {
    const name = encoder.encode(entry.name);
    const size = sizeOf(entry.data);
    /** Version, flags (UTF-8 names), method (stored), time, date, CRC, sizes, name and extra lengths. */
    const common = new Uint8Array(26);
    const cv = new DataView(common.buffer);
    cv.setUint16(0, 20, true);
    cv.setUint16(2, 0x0800, true);
    cv.setUint16(4, 0, true);
    cv.setUint16(6, time, true);
    cv.setUint16(8, date, true);
    cv.setUint32(10, entry.crc, true);
    cv.setUint32(14, size, true);
    cv.setUint32(18, size, true);
    cv.setUint16(22, name.length, true);
    cv.setUint16(24, 0, true);

    const local = new Uint8Array(4 + 26 + name.length);
    new DataView(local.buffer).setUint32(0, 0x04034b50, true);
    local.set(common, 4);
    local.set(name, 30);

    const central = new Uint8Array(46 + name.length);
    const dv = new DataView(central.buffer);
    dv.setUint32(0, 0x02014b50, true);
    dv.setUint16(4, 20, true); // made by
    central.set(common, 6);
    // Comment length, disk, internal and external attributes: all zero.
    dv.setUint32(42, offset, true);
    central.set(name, 46);

    parts.push(local, entry.data);
    directory.push(central);
    offset += local.length + size;
  }
  const directorySize = directory.reduce((n, d) => n + d.length, 0);
  const end = new Uint8Array(22);
  const ev = new DataView(end.buffer);
  ev.setUint32(0, 0x06054b50, true);
  ev.setUint16(8, entries.length, true);
  ev.setUint16(10, entries.length, true);
  ev.setUint32(12, directorySize, true);
  ev.setUint32(16, offset, true);
  return [...parts, ...directory, end];
};

/**
 * A zip of files stored as they are — the pictures inside are compressed
 * already. Returned in pieces, ready for `new Blob(parts)`.
 */
export const zipParts = (entries: ZipEntry[], at = new Date()): Uint8Array[] =>
  zipOf(
    entries.map((e) => ({ ...e, crc: crc32(e.data, 0, e.data.length) })),
    at
  ) as Uint8Array[];

/** The same from Blobs, which are never copied: a zip of hundreds of pictures needn't sit in memory. */
export const zipBlobParts = (entries: ZipBlobEntry[], at = new Date()): (Uint8Array | Blob)[] => zipOf(entries, at);

/** The checksum a zip stores for a file. */
export const zipCrc = (bytes: Uint8Array): number => crc32(bytes, 0, bytes.length);

/** The most a zip without the 64-bit extensions holds: bytes, and files. */
export const ZIP_MAX_BYTES = 0xffffffff;
export const ZIP_MAX_FILES = 0xffff;
