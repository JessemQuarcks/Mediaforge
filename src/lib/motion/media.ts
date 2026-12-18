import type { LabelDesign } from "../../types";

/** A picture used somewhere in the project. */
export interface MediaItem {
  src: string;
  name: string;
  /** Layers showing it, over every composition. */
  uses: number;
}

/** Every distinct picture the designs use, in the order first met. */
export const projectMedia = (designs: LabelDesign[]): MediaItem[] => {
  const items = new Map<string, MediaItem>();
  for (const d of designs) {
    for (const el of d.elements) {
      if ((el.type !== "image" && el.type !== "raster") || !el.src) continue;
      const hit = items.get(el.src);
      if (hit) hit.uses += 1;
      else items.set(el.src, { src: el.src, name: el.name, uses: 1 });
    }
  }
  return [...items.values()];
};
