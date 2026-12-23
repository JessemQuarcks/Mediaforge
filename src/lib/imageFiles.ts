import { PX_PER_MM, round } from "./units";
import { tr } from "../i18n";

const IMAGE_MIME_TYPES = new Set([
  "image/png",
  "image/jpeg",
  "image/jpg",
  "image/gif",
  "image/webp",
  "image/avif",
  "image/svg+xml",
  "image/bmp",
]);

const MIME_BY_EXTENSION: Record<string, string> = {
  avif: "image/avif",
  bmp: "image/bmp",
  gif: "image/gif",
  jpeg: "image/jpeg",
  jpg: "image/jpeg",
  png: "image/png",
  svg: "image/svg+xml",
  webp: "image/webp",
};

export const unsupportedImage = () => tr("imageFiles.unsupportedImageFormatUseJpgPng");

const mimeOf = (file: File): string => {
  const extension = file.name.split(".").pop()?.toLowerCase() ?? "";
  return (file.type || MIME_BY_EXTENSION[extension] || "").toLowerCase();
};

export const isImageFile = (file: File): boolean => IMAGE_MIME_TYPES.has(mimeOf(file));

/** Exported designs, or a saved project (`.labelproj`, which is JSON too). */
export const isJsonFile = (file: File): boolean =>
  file.type === "application/json" || /\.(json|labelproj)$/i.test(file.name);

/** Read an image into a data URL, so it is embedded in the design. */
export const readImageFile = (file: File): Promise<string> => {
  const mimeType = mimeOf(file);
  if (!IMAGE_MIME_TYPES.has(mimeType)) {
    return Promise.reject(new Error(unsupportedImage()));
  }

  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result !== "string") {
        reject(new Error(tr("imageFiles.couldNotReadThatImageFile")));
        return;
      }
      resolve(reader.result);
    };
    reader.onerror = () => reject(reader.error ?? new Error(tr("imageFiles.couldNotReadThatImageFile")));
    reader.readAsDataURL(new Blob([file], { type: mimeType }));
  });
};

/** "citrus-label.png" → "citrus-label". */
export const imageNameOf = (file: File): string =>
  file.name.replace(/\.[^.]+$/, "") || tr("common.image");

/** What decoding a picture found: its size; that it is no picture at all; or nothing either way. */
export type ImageCheck =
  | { state: "ok"; size: { width: number; height: number } }
  /** The browser tried and could not decode it: a file with an image's name that isn't one (or is empty, or cut short). */
  | { state: "broken" }
  /** Not known in time (jsdom, a picture with no size of its own): callers fall back to a sensible box rather than waiting. */
  | { state: "unknown" };

/** Decode an image far enough to know its pixel size — or that it cannot be decoded. */
export const inspectImage = (src: string, timeoutMs = 3000): Promise<ImageCheck> =>
  new Promise((resolve) => {
    if (typeof Image === "undefined") return resolve({ state: "unknown" });
    const img = new Image();
    const timer = window.setTimeout(() => resolve({ state: "unknown" }), timeoutMs);
    img.onload = () => {
      window.clearTimeout(timer);
      resolve(img.naturalWidth > 0 && img.naturalHeight > 0 ? { state: "ok", size: { width: img.naturalWidth, height: img.naturalHeight } } : { state: "unknown" });
    };
    img.onerror = () => {
      window.clearTimeout(timer);
      resolve({ state: "broken" });
    };
    img.src = src;
  });

/**
 * The image's pixel size, or null when it cannot be decoded in time (jsdom,
 * a broken file). Callers fall back to a sensible box rather than waiting.
 */
export const measureImage = async (src: string, timeoutMs = 3000): Promise<{ width: number; height: number } | null> => {
  const check = await inspectImage(src, timeoutMs);
  return check.state === "ok" ? check.size : null;
};

type Size = { width: number; height: number };
type Box = { x: number; y: number; width: number; height: number };

/** A placed image's size: its natural size at 96 dpi, scaled down to fit 80% of the label if larger. */
const placedSize = (natural: Size | null, label: Size): Size => {
  const maxW = label.width * 0.8;
  const maxH = label.height * 0.8;
  let width: number;
  let height: number;
  if (natural) {
    width = natural.width / PX_PER_MM;
    height = natural.height / PX_PER_MM;
    const shrink = Math.min(1, maxW / width, maxH / height);
    width *= shrink;
    height *= shrink;
  } else {
    width = maxW * 0.6;
    height = maxH * 0.6;
  }
  return { width: Math.max(1, width), height: Math.max(1, height) };
};

/** `value` kept between `low` and `high` (and at `low` when there is no room between them). */
const within = (value: number, low: number, high: number) => Math.max(low, Math.min(Math.max(low, high), value));

/** A box of `size` centred on a point, moved no further than it takes to lie wholly on the label. */
const boxOnLabel = (size: Size, label: Size, centre: { x: number; y: number }): Box => ({
  x: round(within(centre.x - size.width / 2, 0, label.width - size.width), 2),
  y: round(within(centre.y - size.height / 2, 0, label.height - size.height), 2),
  width: round(size.width, 2),
  height: round(size.height, 2),
});

/**
 * Where a placed image lands: its natural size at 96 dpi, scaled down to fit
 * 80% of the label if larger, centred on `at` (the drop point) or the label —
 * and wholly on the label, however near its edge (or far off it, on the
 * pasteboard) it was dropped: nudged in just far enough.
 */
export const placementFor = (natural: Size | null, label: Size, at?: { x: number; y: number }): Box =>
  boxOnLabel(placedSize(natural, label), label, at ?? { x: label.width / 2, y: label.height / 2 });

/**
 * Where several images placed at once land: side by side in a tidy grid, so
 * every one of them is in plain sight — none buried under the next, as a
 * stack of near-label-sized pictures would be. The grid takes after the
 * label's shape (a wide label gets a row, a tall one a column), fills at most
 * 90% of it, is centred on `at` (the drop point) or the label, and lies
 * wholly on the label. Each picture keeps its natural size where its cell has
 * room and is scaled down to the cell where not; small pictures sit close
 * together rather than spread across the label. One image alone lands as
 * `placementFor` has it.
 */
export const placementsFor = (naturals: readonly (Size | null)[], label: Size, at?: { x: number; y: number }): Box[] => {
  const n = naturals.length;
  if (n <= 1) return naturals.map((natural) => placementFor(natural, label, at));
  const cols = Math.max(1, Math.min(n, Math.ceil(Math.sqrt((n * label.width) / label.height))));
  const rows = Math.ceil(n / cols);
  const gap = Math.min(label.width, label.height) * 0.04;
  // The most a cell may be, with the whole grid inside 90% of the label.
  const roomW = Math.max(1, (label.width * 0.9 - gap * (cols - 1)) / cols);
  const roomH = Math.max(1, (label.height * 0.9 - gap * (rows - 1)) / rows);
  const sizes = naturals.map((natural) => {
    if (!natural) return { width: roomW * 0.75, height: roomH * 0.75 };
    const width = natural.width / PX_PER_MM;
    const height = natural.height / PX_PER_MM;
    const shrink = Math.min(1, roomW / width, roomH / height);
    return { width: Math.max(1, width * shrink), height: Math.max(1, height * shrink) };
  });
  // Cells no larger than the largest picture: small pictures sit together.
  const cellW = Math.min(roomW, Math.max(...sizes.map((s) => s.width)));
  const cellH = Math.min(roomH, Math.max(...sizes.map((s) => s.height)));
  const grid = { width: cols * cellW + gap * (cols - 1), height: rows * cellH + gap * (rows - 1) };
  const block = boxOnLabel(grid, label, at ?? { x: label.width / 2, y: label.height / 2 });
  return sizes.map((size, i) => {
    const row = Math.floor(i / cols);
    const col = i % cols;
    // A last row that isn't full is centred under the others.
    const inRow = row === rows - 1 ? n - row * cols : cols;
    const indent = ((cols - inRow) * (cellW + gap)) / 2;
    const cx = block.x + indent + col * (cellW + gap) + cellW / 2;
    const cy = block.y + row * (cellH + gap) + cellH / 2;
    return { x: round(cx - size.width / 2, 2), y: round(cy - size.height / 2, 2), width: round(size.width, 2), height: round(size.height, 2) };
  });
};

/**
 * A box moved off any layer that sits exactly where it would: pasting the
 * same picture twice shows two, a step apart down and to the right, rather
 * than one on top of the other. Each step stays on the label; at its far
 * corner the stepping stops (where nothing more can be shown by it).
 */
export const clearOfTaken = (box: Box, taken: readonly Pick<Box, "x" | "y">[], label: Size): Box => {
  const step = Math.max(1, round(Math.min(label.width, label.height) * 0.04, 1));
  const same = (b: Box) => taken.some((t) => Math.abs(t.x - b.x) < 0.01 && Math.abs(t.y - b.y) < 0.01);
  let at = box;
  for (let i = 0; i < 50 && same(at); i += 1) {
    const next = boxOnLabel({ width: at.width, height: at.height }, label, { x: at.x + at.width / 2 + step, y: at.y + at.height / 2 + step });
    if (next.x === at.x && next.y === at.y) break;
    at = next;
  }
  return at;
};
