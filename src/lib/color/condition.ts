/**
 * A print condition: a press and paper (or a printer and its media) as
 * colour management sees it — which device values put a colour on the paper,
 * and what colour device values come out as. A built-in press model
 * (`press.ts`) and an ICC profile (`icc.ts`) are both one of these, so
 * soft-proofing, the gamut warning and the CMYK export never care which.
 *
 * Colours cross in media-relative L*a*b* (D50), as in an ICC profile's
 * colorimetric tables: the unprinted paper is L* 100.
 */
import type { Vec3 } from "./spaces";
import { tr } from "../../i18n";

/** How colours the print can't hold are brought into what it can. */
export type Intent = "relative" | "perceptual" | "saturation";

export const INTENT_LABELS: Record<Intent, string> = {
  get relative() { return tr("color.condition.relativeColorimetric"); },
  get perceptual() { return tr("color.condition.perceptual"); },
  get saturation() { return tr("common.saturation"); },
};

export interface PrintCondition {
  id: string;
  name: string;
  /** Built into the editor (a model of a standard condition), or an ICC profile the user loaded. */
  kind: "builtin" | "icc";
  /** What the device takes: process inks, or the RGB a desktop printer's driver is sent. */
  space: "cmyk" | "rgb";
  /** The intents it can render with; never empty. */
  intents: Intent[];
  /** The unprinted paper, XYZ (D50; the perfect white is Y = 1). */
  mediaWhite: Vec3;
  /** Device values (0–1 each: C M Y K, or R G B) that print this colour, or the nearest it can. */
  toDevice: (lab: Vec3, intent: Intent) => number[];
  /** The colour device values print as. */
  toLab: (device: number[]) => Vec3;
  /** How far (ΔE) a colour may come back from a round trip and still count as printable. */
  tolerance: number;
  /** One line about it, for the dialog. */
  note: string;
  /** The ICC profile itself, to travel inside a file converted to this condition. */
  profile?: Uint8Array;
  /** A registered characterisation this stands for (a PDF/X output condition identifier, e.g. "FOGRA39"). */
  registered?: string;
}
