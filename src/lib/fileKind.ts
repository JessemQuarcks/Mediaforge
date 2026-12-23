/**
 * What a file really is, from its first bytes — not from its name, which
 * can say anything. Used wherever a file comes in, so that a file the
 * editor can't use is turned away with a message that names the actual
 * problem ("That's a PDF, not a label project") rather than a generic
 * "damaged", and so that nothing is read further than it needs to be.
 *
 * Also the limits on how big a file may be, checked before reading it: a
 * file far larger than any the editor could make is refused at once,
 * rather than freezing the page while it is read.
 */
import { tr } from "../i18n";

export type FileKind =
  | "empty"
  | "png"
  | "jpeg"
  | "gif"
  | "webp"
  | "avif"
  | "bmp"
  | "svg"
  | "heic"
  | "tiff"
  | "psd"
  | "pdf"
  | "zip"
  | "gzip"
  | "rar"
  | "7z"
  | "font"
  | "icc"
  | "json"
  | "text"
  | "binary";

/** Kinds that are pictures the editor can read (as an <img> does). */
export const READABLE_PICTURES: ReadonlySet<FileKind> = new Set(["png", "jpeg", "gif", "webp", "avif", "bmp", "svg"]);

const startsWith = (b: Uint8Array, sig: readonly number[], at = 0) => sig.every((v, i) => b[at + i] === v);
const ascii = (b: Uint8Array, from: number, to: number) => String.fromCharCode(...b.subarray(from, to));

/** The bytes a file starts with: enough to tell any of the kinds above apart. */
export const SNIFF_BYTES = 512;

/** Whether some bytes look like text: no NUL bytes, and few control characters other than whitespace. */
const looksLikeText = (b: Uint8Array): boolean => {
  if (!b.length) return true;
  let odd = 0;
  for (const c of b) {
    if (c === 0) return false;
    if (c < 9 || (c > 13 && c < 32) || c === 127) odd += 1;
  }
  return odd / b.length < 0.02;
};

/** What the first bytes of a file say it is. (UTF-8 or UTF-16 text, with or without a byte-order mark, is text.) */
export const kindOfBytes = (bytes: Uint8Array, size = bytes.length): FileKind => {
  if (size === 0) return "empty";
  const b = bytes;
  if (startsWith(b, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) return "png";
  if (startsWith(b, [0xff, 0xd8, 0xff])) return "jpeg";
  if (ascii(b, 0, 6) === "GIF87a" || ascii(b, 0, 6) === "GIF89a") return "gif";
  if (ascii(b, 0, 4) === "RIFF" && ascii(b, 8, 12) === "WEBP") return "webp";
  if (ascii(b, 4, 8) === "ftyp") {
    const brand = ascii(b, 8, 12);
    if (brand === "avif" || brand === "avis") return "avif";
    if (/^(heic|heix|hevc|heim|heis|mif1|msf1)$/.test(brand)) return "heic";
  }
  if (ascii(b, 0, 2) === "BM" && b.length >= 14) return "bmp";
  if (startsWith(b, [0x49, 0x49, 0x2a, 0x00]) || startsWith(b, [0x4d, 0x4d, 0x00, 0x2a])) return "tiff";
  if (ascii(b, 0, 4) === "8BPS") return "psd";
  if (ascii(b, 0, 5) === "%PDF-") return "pdf";
  if (startsWith(b, [0x50, 0x4b, 0x03, 0x04]) || startsWith(b, [0x50, 0x4b, 0x05, 0x06])) return "zip";
  if (startsWith(b, [0x1f, 0x8b])) return "gzip";
  if (ascii(b, 0, 4) === "Rar!") return "rar";
  if (startsWith(b, [0x37, 0x7a, 0xbc, 0xaf, 0x27, 0x1c])) return "7z";
  if (startsWith(b, [0x00, 0x01, 0x00, 0x00]) || ["OTTO", "true", "wOFF", "wOF2", "ttcf"].includes(ascii(b, 0, 4))) return "font";
  if (ascii(b, 36, 40) === "acsp") return "icc";

  // Text: decode what there is (a UTF-16 file has a byte-order mark and NULs between letters).
  let text: string | null = null;
  if (startsWith(b, [0xff, 0xfe]) || startsWith(b, [0xfe, 0xff])) {
    try {
      text = new TextDecoder(b[0] === 0xff ? "utf-16le" : "utf-16be").decode(b.subarray(2));
    } catch {
      text = null;
    }
  } else if (looksLikeText(b)) {
    text = new TextDecoder("utf-8").decode(b);
  }
  if (text === null) return "binary";
  const t = text.replace(/^\uFEFF/, "").trimStart();
  // Nothing but spaces and line breaks: as good as empty.
  if (!t) return size <= b.length ? "empty" : "text";
  if (/^<\?xml[^>]*>\s*(<!--[\s\S]*?-->\s*)*(<!DOCTYPE[^>]*>\s*)?<svg[\s>]/i.test(t) || /^(<!--[\s\S]*?-->\s*)*<svg[\s>]/i.test(t)) return "svg";
  if (t[0] === "{" || t[0] === "[") return "json";
  return "text";
};

/** Read the first bytes of a file, and say what it is. */
export const sniffFile = async (file: Blob): Promise<FileKind> => {
  if (file.size === 0) return "empty";
  return kindOfBytes(await blobBytes(file.slice(0, SNIFF_BYTES)), file.size);
};

/** What a kind of file is called, for messages: "a PDF", "a Photoshop file", "a ZIP archive"… */
export const kindName = (kind: FileKind): string => {
  switch (kind) {
    case "png":
      return tr("fileKind.aPngPicture");
    case "jpeg":
      return tr("fileKind.aJpegPicture");
    case "gif":
      return tr("fileKind.aGifPicture");
    case "webp":
      return tr("fileKind.aWebpPicture");
    case "avif":
      return tr("fileKind.anAvifPicture");
    case "bmp":
      return tr("fileKind.aBmpPicture");
    case "svg":
      return tr("fileKind.anSvgDrawing");
    case "heic":
      return tr("fileKind.aHeicPhoto");
    case "tiff":
      return tr("fileKind.aTiffPicture");
    case "psd":
      return tr("fileKind.aPhotoshopFile");
    case "pdf":
      return tr("fileKind.aPdf");
    case "zip":
      return tr("fileKind.aZipArchive");
    case "gzip":
    case "rar":
    case "7z":
      return tr("fileKind.aCompressedFile");
    case "font":
      return tr("fileKind.aFont");
    case "icc":
      return tr("fileKind.aColourProfile");
    case "json":
      return tr("fileKind.aJsonFile");
    case "text":
      return tr("fileKind.aTextFile");
    case "empty":
      return tr("fileKind.anEmptyFile");
    case "binary":
      return tr("fileKind.aFileThatIsntText");
  }
};

/* ---------------------------------------------------------------------------
 * Limits
 * ------------------------------------------------------------------------ */

const MB = 1024 * 1024;

/**
 * The most a file of each sort may be, in bytes. Well above anything the
 * editor writes (a project with many pictures is tens of megabytes), and
 * well below what would freeze the page while it is read.
 */
export const MAX_BYTES = {
  project: 300 * MB,
  picture: 100 * MB,
  /** An SVG: a drawing bigger than this is beyond what the browser draws without freezing. */
  drawing: 8 * MB,
} as const;

/** A size in words: "312 MB". */
export const sizeText = (bytes: number): string =>
  bytes >= 10 * MB
    ? `${Math.round(bytes / MB)} MB`
    : bytes >= MB
      ? `${(Math.floor((bytes / MB) * 10) / 10).toLocaleString()} MB`
      : bytes >= 1024
        ? `${Math.round(bytes / 1024)} KB`
        : `${bytes} B`;

/** A file that can't be used, with the message for the person who chose it. */
export class FileRefused extends Error {
  constructor(
    message: string,
    readonly kind: FileKind | "too-large" | "damaged" | "unsupported"
  ) {
    super(message);
    this.name = "FileRefused"; // i18n-ignore (a class name, never shown)
  }
}

/** Refuse a file larger than `max`, before reading any of it. */
export const checkSize = (file: { name: string; size: number }, max: number) => {
  if (file.size <= max) return;
  let size = sizeText(file.size);
  let most = sizeText(max);
  // Just over the limit, the two read the same ("8 MB" and "8 MB"): in kilobytes they don't.
  if (size === most) {
    size = `${Math.ceil(file.size / 1024).toLocaleString()} KB`;
    most = `${Math.floor(max / 1024).toLocaleString()} KB`;
  }
  throw new FileRefused(tr("fileKind.nameIsTooLargeToOpen", { name: file.name, size, max: most }), "too-large");
};

/**
 * Refuse a file that should be text (a spreadsheet's CSV, a dictionary, a
 * script) but isn't: a picture, a PDF, a ZIP… — read as text, it would
 * become columns, words or code of garbage.
 */
export const checkTextFile = async (file: File): Promise<void> => {
  const kind = await sniffFile(file);
  if (kind !== "text" && kind !== "json" && kind !== "svg" && kind !== "empty") {
    throw new FileRefused(tr("fileKind.nameIsKindNotText", { name: file.name, kind: kindName(kind) }), kind);
  }
};

/* ---------------------------------------------------------------------------
 * Reading a file's contents (with a fallback where a blob can't read itself)
 * ------------------------------------------------------------------------ */

const viaReader = <T,>(read: (r: FileReader) => void): Promise<T> =>
  new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result as T);
    reader.onerror = () => reject(reader.error ?? new Error("unreadable")); // i18n-ignore (never shown)
    read(reader);
  });

/** A blob's bytes. */
export const blobBytes = async (blob: Blob): Promise<Uint8Array> =>
  new Uint8Array(typeof blob.arrayBuffer === "function" ? await blob.arrayBuffer() : await viaReader<ArrayBuffer>((r) => r.readAsArrayBuffer(blob)));

/** A blob's text, as UTF-8. */
export const blobText = (blob: Blob): Promise<string> => (typeof blob.text === "function" ? blob.text() : viaReader<string>((r) => r.readAsText(blob)));
