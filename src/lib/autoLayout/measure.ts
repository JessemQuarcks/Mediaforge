/**
 * Measuring type for auto layout, in the browser: point text by what it
 * says, paragraph text by how tall it is wrapped at a width — with the same
 * styles the label draws it with, so the box is the size of what is seen.
 *
 * Results are kept (the same words are measured on every edit of a frame,
 * and once per record of a print run) and thrown away when a font finishes
 * loading, since everything measured before it was measured in a stand-in.
 */
import type { Typography } from "../../types";
import { PX_PER_MM } from "../units";
import { measurePointText, textBlocks, typographyToCss } from "../textLayout";
import type { Measurer } from "./engine";

const CACHE_MAX = 2000;
const cache = new Map<string, { width: number; height: number } | number | null>();
let watching = false;

const watchFonts = () => {
  if (watching || typeof document === "undefined") return;
  watching = true;
  try {
    document.fonts?.addEventListener?.("loadingdone", () => cache.clear());
  } catch {
    // No font loading API here: nothing to wait for.
  }
};

const kept = <T extends { width: number; height: number } | number | null>(key: string, make: () => T): T => {
  watchFonts();
  if (cache.has(key)) return cache.get(key) as T;
  const value = make();
  // What couldn't be measured (no layout yet) is asked again next time.
  if (value !== null) {
    if (cache.size >= CACHE_MAX) cache.delete(cache.keys().next().value as string);
    cache.set(key, value);
  }
  return value;
};

/** The height, mm, of paragraph text wrapped at `width` mm. Null where text can't be measured (no DOM, or one without layout). */
export const measureTextHeight = (text: string, typography: Typography, width: number): number | null => {
  if (typeof document === "undefined" || !document.body || !(width > 0)) return null;
  const node = document.createElement("div");
  Object.assign(node.style, typographyToCss(typography), {
    position: "absolute",
    left: "-99999px",
    top: "0",
    visibility: "hidden",
    pointerEvents: "none",
    display: "flex",
    flexDirection: "column",
    // As the label draws paragraph text.
    whiteSpace: "pre-wrap",
    wordBreak: "break-word",
    boxSizing: "border-box",
    width: `${width * PX_PER_MM}px`,
    justifyContent: "flex-start",
  });
  // An empty layer still stands one line tall.
  for (const block of textBlocks(text || " ", typography)) {
    const span = document.createElement("span");
    span.textContent = block.text;
    if (block.style) Object.assign(span.style, block.style);
    node.appendChild(span);
  }
  document.body.appendChild(node);
  const rect = node.getBoundingClientRect();
  node.remove();
  if (!(rect.height > 0)) return null;
  // Rounded up, so the box is never a hair shorter than the text.
  return Math.ceil((rect.height / PX_PER_MM) * 100) / 100;
};

const sig = (t: Typography) => JSON.stringify(t);

/** The measurer the editor lays frames out with. */
export const domMeasurer: Measurer = {
  point: (text, typography) => kept(`p|${sig(typography)}|${text}`, () => measurePointText(text, typography)),
  // Widths a hair apart wrap alike: measured to a hundredth of a millimetre.
  height: (text, typography, width) => kept(`h|${Math.round(width * 100)}|${sig(typography)}|${text}`, () => measureTextHeight(text, typography, width)),
};
