import { createAdjustment } from "./adjustments";
import type {
  Border,
  ElementType,
  ImageFit,
  LabelDesign,
  LabelElement,
  PrintSettings,
  Typography,
} from "../types";
import { newId } from "./units";
import { designResolution, rasterPixelSize } from "./raster";
import { newBarcodeFields, symbologyDef } from "./barcode";
import { tr } from "../i18n";

export const DEFAULT_TYPOGRAPHY: Typography = {
  fontFamily: "Arial, Helvetica, sans-serif",
  fontSize: 10,
  fontWeight: 400,
  italic: false,
  underline: false,
  color: "#000000",
  align: "left",
  verticalAlign: "top",
  letterSpacing: 0,
  lineHeight: 1.25,
  textTransform: "none",
};

export const DEFAULT_BORDER: Border = {
  style: "solid",
  width: 0.3,
  color: "#000000",
  radius: 0,
};

export const NO_BORDER: Border = {
  style: "none",
  width: 0,
  color: "#000000",
  radius: 0,
};

export const DEFAULT_PRINT: PrintSettings = {
  startNumber: 1,
  count: 50,
  gap: 4,
};

const typography = (overrides: Partial<Typography> = {}): Typography => ({
  ...DEFAULT_TYPOGRAPHY,
  ...overrides,
});

/** A new element, centred-ish on a label of the given size. */
export const createElement = (
  type: ElementType,
  design: Pick<LabelDesign, "width" | "height" | "resolution">
): LabelElement => {
  const width = Math.min(40, design.width * 0.6);
  const height = Math.min(10, design.height * 0.25);
  const base = {
    id: newId(),
    x: Math.max(0, (design.width - width) / 2),
    y: Math.max(0, (design.height - height) / 2),
    width,
    height,
    rotation: 0,
    visible: true,
  };

  switch (type) {
    case "text":
      return {
        ...base,
        type: "text",
        name: tr("common.text"),
        text: tr("defaults.newText"),
        typography: typography({ align: "center", verticalAlign: "middle" }),
      };
    case "number":
      return {
        ...base,
        type: "number",
        name: tr("common.serialNumber"),
        width: Math.min(20, design.width * 0.3),
        height: Math.min(6, design.height * 0.2),
        prefix: "",
        suffix: "",
        padTo: 3,
        typography: typography({
          fontWeight: 700,
          fontSize: 9,
          align: "right",
          verticalAlign: "bottom",
        }),
      };
    case "barcode": {
      const fields = newBarcodeFields("qr");
      const def = symbologyDef(fields.symbology);
      const side = Math.min(def.size.width, design.width * 0.8, design.height * 0.8);
      return {
        ...base,
        type: "barcode",
        name: def.label,
        x: Math.max(0, (design.width - side) / 2),
        y: Math.max(0, (design.height - side) / 2),
        width: side,
        height: side,
        // A QR Code is square: its handles keep it so.
        lockAspect: true,
        ...fields,
      };
    }
    case "image":
      return {
        ...base,
        type: "image",
        name: tr("common.image"),
        height: Math.min(30, design.height * 0.5),
        src: "",
        fit: "contain",
      };
    case "shape":
      return {
        ...base,
        type: "shape",
        name: tr("common.shape"),
        fill: "#e5e7eb",
        border: { ...NO_BORDER },
      };
    case "raster":
      // A pixel layer covers the whole label, like a new Photoshop layer.
      return {
        ...base,
        type: "raster",
        name: tr("common.layer"),
        x: 0,
        y: 0,
        width: design.width,
        height: design.height,
        src: "",
        ...rasterPixelSize(design.width, design.height, designResolution(design)),
      };
    case "adjustment":
      // Fill and adjustment layers cover the whole label, as in Photoshop.
      return {
        ...base,
        type: "adjustment",
        name: tr("defaults.adjustment"),
        x: 0,
        y: 0,
        width: design.width,
        height: design.height,
        adjustment: createAdjustment("hueSaturation"),
      };
    case "smart":
      // Smart objects are made from layers (Convert to Smart Object), never
      // drawn from nothing; this is an empty placeholder for completeness.
      return { ...base, type: "smart", name: tr("common.smartObject"), sourceId: "" };
  }
};

export const createBlankDesign = (name = tr("defaults.untitledLabel")): LabelDesign => ({
  id: newId(),
  name,
  width: 120,
  height: 90,
  unit: "mm",
  background: "#ffffff",
  border: { ...DEFAULT_BORDER, width: 0.5 },
  elements: [
    {
      id: newId(),
      type: "number",
      name: tr("common.serialNumber"),
      x: 96,
      y: 80,
      width: 18,
      height: 6,
      rotation: 0,
      visible: true,
      prefix: "",
      suffix: "",
      padTo: 3,
      typography: typography({
        fontWeight: 700,
        fontSize: 9,
        align: "right",
        verticalAlign: "bottom",
      }),
    },
  ],
});

/**
 * Recreates "Lime Juice Label - Redo 2026.jpg" with editable elements.
 * Geometry is derived from the 1417×1063px source mapped onto a 120×90mm
 * label (≈11.81px per mm).
 */
export const createLimeJuicePreset = (): LabelDesign => {
  const GREEN = "#1b4d2e";
  const RED = "#e02b1d";
  const BROWN = "#8c6f52";
  const SCRIPT = tr("defaults.brushScriptMtSegoeCursive");
  const SANS = "'Segoe UI', Tahoma, sans-serif";

  // Distributes over the union so each variant keeps its own fields; a plain
  // Omit<LabelElement, "id"> would collapse them to the shared keys.
  type WithoutId<T> = T extends LabelElement ? Omit<T, "id"> : never;
  const el = (e: WithoutId<LabelElement>): LabelElement =>
    ({ ...e, id: newId() }) as LabelElement;

  return {
    id: newId(),
    name: tr("defaults.organicLimeJuiceRecreated"),
    width: 120,
    height: 90,
    unit: "mm",
    background: "#e9eae9",
    border: { style: "solid", width: 0.5, color: "#000000", radius: 0 },
    elements: [
      el({
        type: "shape",
        name: tr("defaults.lowerInfoBand"),
        x: 0,
        y: 60.5,
        width: 120,
        height: 29.5,
        rotation: 0,
        visible: true,
        fill: "#d9d5cd",
        border: { ...NO_BORDER },
      }),
      el({
        type: "text",
        name: tr("defaults.taglineArched"),
        x: 3,
        y: 6,
        width: 62,
        height: 11,
        rotation: -12,
        visible: true,
        text: tr("defaults.freshPressedOrganicJuice"),
        typography: typography({
          fontFamily: SCRIPT,
          fontSize: 17,
          color: GREEN,
          align: "center",
          verticalAlign: "middle",
        }),
      }),
      el({
        type: "image",
        name: tr("defaults.productPhoto"),
        x: 32,
        y: 11,
        width: 56,
        height: 37,
        rotation: 0,
        visible: true,
        src: "",
        fit: "contain",
      }),
      el({
        type: "image",
        name: tr("defaults.brandLogo"),
        x: 96,
        y: 1.5,
        width: 22,
        height: 11,
        rotation: 0,
        visible: true,
        src: "",
        fit: "contain",
      }),
      el({
        type: "text",
        name: tr("defaults.keepFrozen"),
        x: 86,
        y: 31,
        width: 32,
        height: 8,
        rotation: 0,
        visible: true,
        text: tr("defaults.keepFrozen"),
        typography: typography({
          fontFamily: SANS,
          fontSize: 14,
          color: "#9b1c13",
          underline: true,
          align: "center",
          verticalAlign: "middle",
        }),
      }),
      el({
        type: "text",
        name: tr("defaults.productName"),
        x: 10,
        y: 45,
        width: 100,
        height: 11,
        rotation: 0,
        visible: true,
        text: tr("defaults.organicLimeJuice"),
        typography: typography({
          fontFamily: SANS,
          fontSize: 26,
          fontWeight: 800,
          color: RED,
          align: "center",
          verticalAlign: "middle",
        }),
      }),
      el({
        type: "text",
        name: tr("defaults.subTagline"),
        x: 10,
        y: 55,
        width: 100,
        height: 6.5,
        rotation: 0,
        visible: true,
        text: tr("defaults.organicProduceForHealthyLife"),
        typography: typography({
          fontFamily: SCRIPT,
          fontSize: 15,
          color: GREEN,
          align: "center",
          verticalAlign: "middle",
        }),
      }),
      el({
        type: "text",
        name: tr("defaults.producer"),
        x: 3,
        y: 62,
        width: 56,
        height: 6,
        rotation: 0,
        visible: true,
        text: tr("defaults.productOfQuinOrganics"),
        typography: typography({
          fontFamily: SCRIPT,
          fontSize: 16,
          color: "#b4766b",
          verticalAlign: "middle",
        }),
      }),
      el({
        type: "text",
        name: tr("defaults.contactBlock"),
        x: 3,
        y: 68,
        width: 60,
        height: 21,
        rotation: 0,
        visible: true,
        text: [
          // i18n-ignore: a template's own contact lines
          "P. O. Box TF 313, Trade Fair, Accra.",
          "✉ quarcoo.initiatives@gmail.com",
          "🌐 www.quinorganics.com",
          "✆ +233287010438   +233240865212",
          "Certified organic by CU 819577",
        ].join("\n"),
        typography: typography({
          fontFamily: SANS,
          fontSize: 8,
          color: "#1f2937",
          lineHeight: 1.45,
        }),
      }),
      el({
        type: "text",
        name: tr("defaults.certificationCodes"),
        x: 68,
        y: 61,
        width: 32,
        height: 10,
        rotation: 0,
        visible: true,
        text: tr("defaults.fdbDk13164Cu819577"),
        typography: typography({
          fontFamily: "Georgia, 'Times New Roman', serif",
          fontSize: 10,
          color: BROWN,
          lineHeight: 1.4,
        }),
      }),
      el({
        type: "image",
        name: tr("defaults.certificationLogos"),
        x: 86,
        y: 66,
        width: 31,
        height: 12,
        rotation: 0,
        visible: true,
        src: "",
        fit: "contain",
      }),
      el({
        type: "text",
        name: tr("defaults.originLot"),
        x: 68,
        y: 78,
        width: 50,
        height: 11,
        rotation: 0,
        visible: true,
        text: tr("defaults.ghBio149NonEuAgriculture"),
        typography: typography({
          fontFamily: SANS,
          fontSize: 7.5,
          color: RED,
          lineHeight: 1.35,
        }),
      }),
      el({
        type: "number",
        name: tr("common.serialNumber"),
        x: 98,
        y: 83,
        width: 18,
        height: 5,
        rotation: 0,
        visible: true,
        prefix: "",
        suffix: "",
        padTo: 3,
        typography: typography({
          fontFamily: SANS,
          fontSize: 9,
          fontWeight: 700,
          color: "#000000",
          align: "right",
          verticalAlign: "bottom",
        }),
      }),
    ],
  };
};

/** Reproduces the app's original behaviour: a pre-made image plus a number. */
export const createImageOverlayPreset = (
  src = "Lime Juice Label - Redo 2026.jpg",
  name = tr("defaults.preMadeImageNumber"),
  fit: ImageFit = "fill"
): LabelDesign => ({
  id: newId(),
  name,
  width: 120,
  height: 90,
  unit: "mm",
  background: "#ffffff",
  border: { style: "solid", width: 0.5, color: "#000000", radius: 0 },
  elements: [
    {
      id: newId(),
      type: "image",
      name: tr("defaults.labelArtwork"),
      x: 0,
      y: 0,
      width: 120,
      height: 90,
      rotation: 0,
      visible: true,
      src,
      fit,
    },
    {
      id: newId(),
      type: "number",
      name: tr("common.serialNumber"),
      x: 98,
      y: 83,
      width: 18,
      height: 5,
      rotation: 0,
      visible: true,
      prefix: "",
      suffix: "",
      padTo: 3,
      typography: typography({
        fontSize: 9,
        fontWeight: 700,
        align: "right",
        verticalAlign: "bottom",
      }),
    },
  ],
});

export interface Preset {
  key: string;
  label: string;
  description: string;
  create: () => LabelDesign;
}

export const PRESETS: Preset[] = [
  {
    key: "lime-juice",
    get label() { return tr("defaults.organicLimeJuiceRecreated"); },
    get description() { return tr("defaults.n12090MmRecreationOfThe"); },
    create: createLimeJuicePreset,
  },
  {
    key: "image-overlay",
    get label() { return tr("defaults.preMadeImageNumber"); },
    get description() { return tr("defaults.theClassicBehaviourExistingArtworkWith"); },
    create: () => createImageOverlayPreset(),
  },
  {
    key: "blank",
    get label() { return tr("defaults.blank12090Mm"); },
    get description() { return tr("defaults.anEmptyBorderedLabelWithJust"); },
    create: () => createBlankDesign(),
  },
];
