import type { LabelElement } from "../types";
import type { IconName } from "../components/icons";
import { tr } from "../i18n";

/* -------------------------------------------------------------------------
 * Categories
 * ---------------------------------------------------------------------- */

export type PropertiesKind = "document" | "multi" | "group" | LabelElement["type"];

export type CategoryId =
  | "document"
  | "background"
  | "docBorder"
  | "layer"
  | "arrange"
  | "text"
  | "numbering"
  | "barcode"
  | "character"
  | "paragraph"
  | "image"
  | "effects"
  | "shape"
  | "fill"
  | "border"
  | "group"
  | "adjustment"
  | "smart"
  | "blending"
  | "spot";

export interface Category {
  id: CategoryId;
  label: string;
  icon: IconName;
}

const CATEGORIES: Record<PropertiesKind, Category[]> = {
  document: [
    { id: "document", get label() { return tr("common.size"); }, icon: "fit" },
    { id: "background", get label() { return tr("common.background"); }, icon: "shape" },
    { id: "docBorder", get label() { return tr("properties.border"); }, icon: "shape" },
  ],
  multi: [{ id: "arrange", get label() { return tr("common.arrange"); }, icon: "alignLeft" }],
  group: [
    { id: "group", get label() { return tr("common.group"); }, icon: "folder" },
    { id: "arrange", get label() { return tr("common.arrange"); }, icon: "alignHCenter" },
  ],
  text: [
    { id: "text", get label() { return tr("common.text"); }, icon: "text" },
    { id: "character", get label() { return tr("common.character"); }, icon: "text" },
    { id: "paragraph", get label() { return tr("common.paragraph"); }, icon: "alignLeft" },
    { id: "layer", get label() { return tr("common.layer"); }, icon: "layers" },
    { id: "spot", get label() { return tr("properties.spotInk"); }, icon: "drop" },
    { id: "blending", get label() { return tr("common.blending"); }, icon: "fx" },
    { id: "arrange", get label() { return tr("common.arrange"); }, icon: "alignHCenter" },
  ],
  number: [
    { id: "numbering", get label() { return tr("properties.numbering"); }, icon: "number" },
    { id: "character", get label() { return tr("common.character"); }, icon: "text" },
    { id: "paragraph", get label() { return tr("common.paragraph"); }, icon: "alignLeft" },
    { id: "layer", get label() { return tr("common.layer"); }, icon: "layers" },
    { id: "spot", get label() { return tr("properties.spotInk"); }, icon: "drop" },
    { id: "blending", get label() { return tr("common.blending"); }, icon: "fx" },
    { id: "arrange", get label() { return tr("common.arrange"); }, icon: "alignHCenter" },
  ],
  barcode: [
    { id: "barcode", get label() { return tr("properties.code"); }, icon: "barcode" },
    { id: "layer", get label() { return tr("common.layer"); }, icon: "layers" },
    { id: "spot", get label() { return tr("properties.spotInk"); }, icon: "drop" },
    { id: "blending", get label() { return tr("common.blending"); }, icon: "fx" },
    { id: "arrange", get label() { return tr("common.arrange"); }, icon: "alignHCenter" },
  ],
  image: [
    { id: "image", get label() { return tr("common.image"); }, icon: "image" },
    { id: "effects", get label() { return tr("common.effects"); }, icon: "fx" },
    { id: "layer", get label() { return tr("common.layer"); }, icon: "layers" },
    { id: "spot", get label() { return tr("properties.spotInk"); }, icon: "drop" },
    { id: "blending", get label() { return tr("common.blending"); }, icon: "fx" },
    { id: "arrange", get label() { return tr("common.arrange"); }, icon: "alignHCenter" },
  ],
  shape: [
    { id: "shape", get label() { return tr("common.shape"); }, icon: "shape" },
    { id: "fill", get label() { return tr("common.fill"); }, icon: "shape" },
    { id: "border", get label() { return tr("common.stroke"); }, icon: "shape" },
    { id: "layer", get label() { return tr("common.layer"); }, icon: "layers" },
    { id: "spot", get label() { return tr("properties.spotInk"); }, icon: "drop" },
    { id: "blending", get label() { return tr("common.blending"); }, icon: "fx" },
    { id: "arrange", get label() { return tr("common.arrange"); }, icon: "alignHCenter" },
  ],
  adjustment: [
    { id: "adjustment", get label() { return tr("properties.adjust"); }, icon: "adjust" },
    { id: "layer", get label() { return tr("common.layer"); }, icon: "layers" },
    { id: "spot", get label() { return tr("properties.spotInk"); }, icon: "drop" },
    { id: "blending", get label() { return tr("common.blending"); }, icon: "fx" },
    { id: "arrange", get label() { return tr("common.arrange"); }, icon: "alignHCenter" },
  ],
  raster: [
    { id: "layer", get label() { return tr("common.layer"); }, icon: "layers" },
    { id: "spot", get label() { return tr("properties.spotInk"); }, icon: "drop" },
    { id: "blending", get label() { return tr("common.blending"); }, icon: "fx" },
    { id: "effects", get label() { return tr("common.effects"); }, icon: "fx" },
    { id: "arrange", get label() { return tr("common.arrange"); }, icon: "alignHCenter" },
  ],
  smart: [
    { id: "smart", get label() { return tr("common.smartObject"); }, icon: "smart" },
    { id: "layer", get label() { return tr("common.layer"); }, icon: "layers" },
    { id: "spot", get label() { return tr("properties.spotInk"); }, icon: "drop" },
    { id: "blending", get label() { return tr("common.blending"); }, icon: "fx" },
    { id: "arrange", get label() { return tr("common.arrange"); }, icon: "alignHCenter" },
  ],
};

export const categoriesFor = (kind: PropertiesKind): Category[] => CATEGORIES[kind];

/** The category a selection opens on, unless the user picked another before. */
export const resolveCategory = (kind: PropertiesKind, remembered?: string): CategoryId => {
  const list = CATEGORIES[kind];
  return (list.find((c) => c.id === remembered)?.id ?? list[0].id) as CategoryId;
};

export const kindOf = (
  selectedCount: number,
  selected: LabelElement | null,
  groupSelected = false
): PropertiesKind =>
  selectedCount > 1 ? "multi" : groupSelected ? "group" : selected ? selected.type : "document";
