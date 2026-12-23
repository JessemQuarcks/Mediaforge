/**
 * Reading a picture file, checked all the way: it is not too big, it really
 * is a picture of a kind the editor can show (whatever its name says), and
 * it decodes. Anything else is refused with a message that says which —
 * so a damaged or unsupported file never ends up as a layer or a design
 * that shows nothing.
 */
import { inspectImage, isImageFile, readImageFile } from "./imageFiles";
import { blobBytes, blobText, checkSize, FileRefused, kindName, MAX_BYTES, READABLE_PICTURES, sniffFile, type FileKind } from "./fileKind";
import { tr } from "../i18n";

/**
 * Kinds that are certainly not a picture the editor can show: refused by
 * name at once. (Anything else — a text file named .png, random bytes —
 * is refused when it fails to decode, with the "damaged" message.)
 */
const CERTAINLY_NOT: ReadonlySet<FileKind> = new Set(["empty", "heic", "tiff", "psd", "pdf", "zip", "gzip", "rar", "7z", "font", "icc"]);

/** Pictures larger than this many pixels would take more memory than a page has to spare. */
export const MAX_PICTURE_PIXELS = 100_000_000;
/** An SVG with more parts than this takes the browser longer to draw than anyone would wait (it draws on the page's own thread). */
export const MAX_SVG_PARTS = 50_000;

/* ---------------------------------------------------------------------------
 * Whether a picture file is whole
 *
 * A browser shows as much of a picture as it can: a PNG or JPEG cut off part
 * way through still "loads", its bottom half missing or grey. So a picture
 * is checked for being complete — reaching the end its format says it has —
 * before it is used.
 * ------------------------------------------------------------------------ */

let crcTable: Uint32Array | null = null;
const crc32 = (b: Uint8Array, from: number, to: number): number => {
  if (!crcTable) {
    crcTable = new Uint32Array(256);
    for (let n = 0; n < 256; n += 1) {
      let c = n;
      for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
      crcTable[n] = c >>> 0;
    }
  }
  let c = 0xffffffff;
  for (let i = from; i < to; i += 1) c = crcTable[(c ^ b[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
};
const u32be = (b: Uint8Array, at: number) => ((b[at] << 24) | (b[at + 1] << 16) | (b[at + 2] << 8) | b[at + 3]) >>> 0;
const u32le = (b: Uint8Array, at: number) => (b[at] | (b[at + 1] << 8) | (b[at + 2] << 16) | (b[at + 3] << 24)) >>> 0;

/** "ok", or how the picture is broken: cut short ("truncated"), or wrong inside ("damaged"). Kinds it can't check are "ok". */
export const pictureCompleteness = (b: Uint8Array, kind: FileKind): "ok" | "truncated" | "damaged" => {
  switch (kind) {
    case "png": {
      // Chunk after chunk, each with its length and checksum, to the end chunk.
      let at = 8;
      while (at + 8 <= b.length) {
        const len = u32be(b, at);
        const end = at + 12 + len;
        if (len > 0x7fffffff || end > b.length) return "truncated";
        if (crc32(b, at + 4, at + 8 + len) !== u32be(b, at + 8 + len)) return "damaged";
        if (String.fromCharCode(b[at + 4], b[at + 5], b[at + 6], b[at + 7]) === "IEND") return "ok";
        at = end;
      }
      return "truncated";
    }
    case "jpeg": {
      // The picture's data starts at the last start-of-scan marker and must reach an end-of-image marker.
      // (A 0xFF inside the data is always followed by 0x00 or a restart marker, so 0xFF 0xD9 can only be the end.)
      let sos = -1;
      for (let i = b.length - 2; i >= 2; i -= 1) {
        if (b[i] === 0xff && b[i + 1] === 0xda) {
          sos = i;
          break;
        }
      }
      if (sos < 0) return "truncated";
      for (let i = sos + 2; i < b.length - 1; i += 1) if (b[i] === 0xff && b[i + 1] === 0xd9) return "ok";
      return "truncated";
    }
    case "gif": {
      // Ends with the trailer byte (some writers pad after it).
      let end = b.length - 1;
      while (end > 0 && b[end] === 0) end -= 1;
      return b[end] === 0x3b ? "ok" : "truncated";
    }
    case "webp":
      return b.length >= 12 && u32le(b, 4) + 8 <= b.length ? "ok" : "truncated";
    case "bmp":
      return b.length >= 6 && u32le(b, 2) <= b.length ? "ok" : "truncated";
    default:
      return "ok";
  }
};

/** How many parts (elements) an SVG's text has, counting no further than `limit`. */
export const svgPartCount = (text: string, limit = MAX_SVG_PARTS + 1): number => {
  let n = 0;
  const tag = /<[A-Za-z]/g;
  while (n < limit && tag.exec(text)) n += 1;
  return n;
};

export interface CheckedPicture {
  /** A data: URL of the picture. */
  src: string;
  /** Its size in pixels, when the browser says (an SVG with no size of its own doesn't). */
  natural: { width: number; height: number } | null;
  kind: FileKind;
}

/** Why a file that isn't a picture the editor can show was refused. */
export const notAPictureMessage = (name: string, kind: FileKind): string => {
  if (kind === "empty") return tr("pictureFiles.nameIsEmpty", { name });
  if (kind === "heic" || kind === "tiff" || kind === "psd") return tr("pictureFiles.nameIsKindBrowsersCantShow", { name, kind: kindName(kind) });
  return tr("pictureFiles.nameIsKindNotAPicture", { name, kind: kindName(kind) });
};

/** Read and check a picture file. Throws `FileRefused` with a message when it can't be used. */
export const readPicture = async (file: File, timeoutMs?: number): Promise<CheckedPicture> => {
  checkSize(file, MAX_BYTES.picture);
  const kind = await sniffFile(file);
  if (CERTAINLY_NOT.has(kind)) throw new FileRefused(notAPictureMessage(file.name, kind), kind);
  // A picture of a kind that says where it ends must reach it: cut short or damaged inside, it isn't used.
  if (kind === "png" || kind === "jpeg" || kind === "gif" || kind === "webp" || kind === "bmp") {
    const state = pictureCompleteness(await blobBytes(file), kind);
    if (state === "truncated") throw new FileRefused(tr("pictureFiles.nameEndsEarly", { name: file.name }), "damaged");
    if (state === "damaged") throw new FileRefused(tr("pictureFiles.nameCouldntBeReadAsAPicture", { name: file.name }), "damaged");
  }
  // An SVG with so many parts the browser would freeze drawing it.
  if (kind === "svg") {
    checkSize(file, MAX_BYTES.drawing);
    if (svgPartCount(await blobText(file)) > MAX_SVG_PARTS) throw new FileRefused(tr("pictureFiles.nameIsTooComplex", { name: file.name, max: MAX_SVG_PARTS.toLocaleString() }), "too-large");
  }
  let src: string;
  try {
    // Read as the kind it really is: a PNG named .jpg is still a PNG.
    src = await readImageFile(READABLE_PICTURES.has(kind) ? new File([file], file.name, { type: MIME[kind] }) : file);
  } catch {
    // Neither its bytes nor its name say picture: it's something else. Otherwise it's a picture that won't read.
    if (!READABLE_PICTURES.has(kind) && !isImageFile(file)) throw new FileRefused(notAPictureMessage(file.name, kind), kind);
    throw new FileRefused(tr("pictureFiles.nameCouldntBeReadAsAPicture", { name: file.name }), "damaged");
  }
  const check = await inspectImage(src, timeoutMs);
  if (check.state === "broken") throw new FileRefused(tr("pictureFiles.nameCouldntBeReadAsAPicture", { name: file.name }), "damaged");
  const natural = check.state === "ok" ? check.size : null;
  if (natural && natural.width * natural.height > MAX_PICTURE_PIXELS) {
    throw new FileRefused(tr("pictureFiles.nameIsTooManyPixels", { name: file.name, width: natural.width, height: natural.height }), "too-large");
  }
  return { src, natural, kind };
};


const MIME: Partial<Record<FileKind, string>> = {
  png: "image/png",
  jpeg: "image/jpeg",
  gif: "image/gif",
  webp: "image/webp",
  avif: "image/avif",
  bmp: "image/bmp",
  svg: "image/svg+xml",
};
