/**
 * Files brought straight into the library: a picture becomes an image
 * asset at its size at 96 pixels to the inch; an SVG comes in as the layers
 * it is drawn with (see `vector/importSvg`), filed as a logo.
 */
import { imageNameOf, isImageFile, measureImage, readImageFile, unsupportedImage } from "../imageFiles";
import { PX_PER_MM, newId } from "../units";
import { designFrom, isSvgFile, readSvgFile } from "../vector/svgFiles";
import type { NewAsset } from "./library";
import { contentFromImage, contentFromLayers } from "./model";

/** What to add to the library for a file. Throws (in words for the user) for a file that is no picture. */
export const assetFromFile = async (file: File): Promise<NewAsset> => {
  if (!isImageFile(file)) throw new Error(unsupportedImage());
  const name = imageNameOf(file);
  if (isSvgFile(file)) {
    const imported = await readSvgFile(file);
    if (imported) {
      const design = designFrom(imported, name);
      const content = contentFromLayers(design, [...design.elements.map((e) => e.id), ...(design.groups ?? []).map((g) => g.id)]);
      if (content) return { name, kind: "logo", content };
    }
  }
  const src = await readImageFile(file);
  const natural = await measureImage(src);
  const width = natural ? natural.width / PX_PER_MM : 40;
  const height = natural ? natural.height / PX_PER_MM : 40;
  return { name, kind: "image", content: contentFromImage(src, name, width, height, newId()) };
};
