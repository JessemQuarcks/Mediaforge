/**
 * SVG files coming into the editor: read as editable layers (`importSvg`),
 * put on the open design or opened as a design of their own, and summed up
 * in a sentence for the person who brought them.
 */
import type { LabelDesign, LabelElement, LayerGroup } from "../../types";
import { createBlankDesign } from "../defaults";
import { MAX_ELEMENTS, MAX_SIZE_MM } from "../storage";
import { measurePointText } from "../textLayout";
import { newId } from "../units";
import { mapPath } from "../paths/bezier";
import { normalizeDieline } from "../dieline/model";
import type { SvgImport, SvgImportOptions, SvgImportReport } from "./importSvg";
import { measureLines } from "./textLines";
import { importSvg, placeImport } from "./importSvg";
import { tr } from "../../i18n";
import { blobText, checkSize, FileRefused, MAX_BYTES } from "../fileKind";
import { MAX_SVG_PARTS, svgPartCount } from "../pictureFiles";

export const isSvgFile = (file: Pick<File, "name" | "type">): boolean => file.type === "image/svg+xml" || /\.svg$/i.test(file.name);

/** How type is placed where the page can lay it out: its box, and where its first line falls in it. */
export const TEXT_MEASURES: Pick<SvgImportOptions, "measureText" | "firstLine"> = {
  measureText: measurePointText,
  firstLine: (text, typography, width, height) =>
    measureLines({ id: "", name: "", type: "text", textMode: "point", x: 0, y: 0, width, height, rotation: 0, visible: true, text, typography }, text)?.[0] ?? null,
};

/**
 * The file's layers, or null when it holds none the editor can edit (it can still be placed as a picture).
 * A drawing too big or with too many parts to read without freezing the page is refused (`FileRefused`).
 */
export const readSvgFile = async (file: File, room = MAX_ELEMENTS): Promise<SvgImport | null> => {
  checkSize(file, MAX_BYTES.drawing);
  const text = await blobText(file);
  if (svgPartCount(text) > MAX_SVG_PARTS) throw new FileRefused(tr("pictureFiles.nameIsTooComplex", { name: file.name, max: MAX_SVG_PARTS.toLocaleString() }), "too-large");
  const imported = importSvg(text, { maxElements: Math.max(0, room), ...TEXT_MEASURES });
  return imported && imported.elements.length > 0 ? imported : null;
};

/** What was read, as layers ready to add: under one group named for the file when there are several loose ones. */
export const layersFrom = (imported: SvgImport, name: string, label: { width: number; height: number }, at?: { x: number; y: number }): { elements: LabelElement[]; groups: LayerGroup[] } => {
  let elements = placeImport(imported, label, at);
  let groups = imported.groups;
  const loose = elements.filter((e) => !e.groupId).length + groups.filter((g) => !g.parentId).length;
  if (loose > 1) {
    const all: LayerGroup = { id: newId(), name, visible: true, collapsed: false };
    elements = elements.map((e) => (e.groupId ? e : { ...e, groupId: all.id }));
    groups = [all, ...groups.map((g) => (g.parentId ? g : { ...g, parentId: all.id }))];
  }
  return { elements, groups };
};

/** The file as a design of its own, the size it says it is (within what a label can be). */
export const designFrom = (imported: SvgImport, name: string): LabelDesign => {
  const k = Math.min(1, MAX_SIZE_MM / imported.width, MAX_SIZE_MM / imported.height);
  const width = Math.max(1, Math.round(imported.width * k * 100) / 100);
  const height = Math.max(1, Math.round(imported.height * k * 100) / 100);
  return {
    ...createBlankDesign(name),
    width,
    height,
    background: imported.background ?? "#ffffff",
    ...(imported.border ? { border: imported.border } : {}),
    elements: placeImport(imported, { width, height }),
    ...(imported.groups.length ? { groups: imported.groups } : {}),
    // The cut it was exported with, scaled as the label is.
    ...(imported.dielines?.length
      ? {
          paths: imported.dielines.map((p) => ({
            ...p,
            path: mapPath(p.path, (pt) => ({ x: pt.x * k, y: pt.y * k })),
            ...(p.dieline ? { dieline: normalizeDieline({ ...p.dieline, width: p.dieline.width * k, bleed: (p.dieline.bleed ?? 0) * k }) ?? p.dieline } : {}),
          })),
        }
      : {}),
  };
};

const SKIPPED: Record<string, () => string> = {
  clipPath: () => tr("vector.svgFiles.clipping"),
  mask: () => tr("vector.svgFiles.masks"),
  filter: () => tr("vector.svgFiles.filters"),
  gradient: () => tr("vector.svgFiles.gradientsNowFlatColours"),
  textPath: () => tr("vector.svgFiles.typeOnAPathNowStraight"),
  image: () => tr("vector.svgFiles.linkedPictures"),
  skew: () => tr("vector.svgFiles.skewedPictures"),
};

/** "12 editable layers from logo.svg. Left out: clipping, filters." */
export const importSummary = (name: string, report: SvgImportReport): string => {
  const count = report.shapes + report.texts + report.images;
  const left = report.skipped.map((s) => SKIPPED[s]?.() ?? `<${s}>`);
  return [
    tr("vector.svgFiles.countEditableLayersFromName", { count, name }),
    left.length ? tr("vector.svgFiles.leftOutList", { list: left.join(", ") }) : "",
    report.overflow ? tr("vector.svgFiles.overflowMoreDidNotFit", { overflow: report.overflow, max: MAX_ELEMENTS }) : "",
  ]
    .filter(Boolean)
    .join(" ");
};
