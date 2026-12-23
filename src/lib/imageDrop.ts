/**
 * Dragging files in from the desktop: what a drag carries (as far as the
 * browser will say before the drop), whether the canvas takes it, and what to
 * say about the files it could not use.
 *
 * Before the drop a page sees only how many files there are and their types —
 * never their names or contents — and not every browser says even that
 * (Firefox calls every file "application/x-moz-file"; an extension the system
 * doesn't know has no type at all). So a drag is turned away while it hovers
 * only when every file in it is plainly something else; anything unsure is
 * let through and judged by its contents once dropped (App.tsx `placeFiles`).
 */

/** The image types the editor reads (lib/imageFiles.ts). */
const IMAGE_TYPES = new Set(["image/png", "image/jpeg", "image/jpg", "image/gif", "image/webp", "image/avif", "image/svg+xml", "image/bmp"]);
/** Types that say nothing about what the file is. */
const VAGUE_TYPES = new Set(["", "application/x-moz-file", "application/octet-stream", "application/x-unknown"]);

export interface DragContents {
  /** Files of an image type the editor reads. */
  images: number;
  /** Exported designs or a project (JSON): dropped, they are imported. */
  designs: number;
  /** Files plainly of some other kind. */
  others: number;
  /** Files whose type the browser doesn't say. */
  unknown: number;
}

/** Count what a drag carries from its items (`DataTransfer.items`), which is all there is to go on before the drop. */
export const dragContents = (items: ArrayLike<{ kind: string; type: string }> | null | undefined): DragContents => {
  const found: DragContents = { images: 0, designs: 0, others: 0, unknown: 0 };
  for (const item of Array.from(items ?? [])) {
    if (item.kind !== "file") continue;
    const type = item.type.toLowerCase();
    if (IMAGE_TYPES.has(type)) found.images += 1;
    else if (type === "application/json") found.designs += 1;
    else if (VAGUE_TYPES.has(type)) found.unknown += 1;
    else found.others += 1;
  }
  return found;
};

export type DropVerdict =
  /** Images, as far as can be told: `images` of them, with `skipped` other files that will be left out. */
  | { kind: "images"; images: number; skipped: number }
  /** Files, but which kind can't be told yet (or designs to import): taken, and judged on the drop. */
  | { kind: "files" }
  /** Nothing in it is an image: turned away. */
  | { kind: "reject"; files: number };

/** Whether the canvas takes a drag of files, and as what. */
export const dropVerdict = (c: DragContents): DropVerdict => {
  if (c.images > 0 && c.unknown === 0 && c.designs === 0) return { kind: "images", images: c.images, skipped: c.others };
  if (c.images === 0 && c.designs === 0 && c.unknown === 0 && c.others > 0) return { kind: "reject", files: c.others };
  return { kind: "files" };
};

/** `"a.txt", "b.pdf" and 2 more`: the first few names, and how many are left. */
export const someNames = (names: readonly string[], show = 2): { names: string; more: number } => ({
  names: names.slice(0, show).map((n) => `“${n}”`).join(", "),
  more: Math.max(0, names.length - show),
});
