/**
 * Where a text layer's lines fall. The editor lays type out with the
 * browser (wrapping, alignment, paragraph spacing); a vector file has no
 * such thing, so each line is written where the browser put it: the layer is
 * laid out off-screen exactly as the label draws it, and its lines read back.
 *
 * Where there is no layout to ask (tests), lines break only where the text
 * does and are placed from the type's size alone.
 */
import type { LabelElement, TextElement, Typography } from "../../types";
import { PX_PER_MM } from "../units";
import { MM_PER_PT, isPointText, textBlocks, typographyToCss } from "../textLayout";

export interface TextLine {
  text: string;
  /** The line's left edge and width, mm in the layer's box. */
  x: number;
  width: number;
  /** Its baseline, mm from the top of the box. */
  baseline: number;
  /** The last line of its paragraph (never justified). */
  last: boolean;
}

type TypeLayer = TextElement | Extract<LabelElement, { type: "number" }>;

/** The share of a line's height above the baseline, by the font's own metrics. */
const ascentShare = (t: Typography): number => {
  try {
    const ctx = document.createElement("canvas").getContext("2d");
    if (!ctx) return 0.8;
    ctx.font = `${t.italic ? "italic " : ""}${t.fontWeight} 100px ${t.fontFamily}`;
    const m = ctx.measureText("Hg");
    const up = m.fontBoundingBoxAscent;
    const down = m.fontBoundingBoxDescent;
    return up > 0 && down >= 0 ? up / (up + down) : 0.8;
  } catch {
    return 0.8;
  }
};

/** Lines from the type's size alone: one per line break, placed by the layer's alignment. */
export const estimateLines = (el: TypeLayer, text: string): TextLine[] => {
  const t = el.typography;
  const size = t.fontSize * MM_PER_PT;
  const leading = size * t.lineHeight;
  const rows = text.split("\n");
  const total = rows.length * leading;
  const top = t.verticalAlign === "top" ? 0 : t.verticalAlign === "bottom" ? el.height - total : (el.height - total) / 2;
  const x = t.align === "center" ? el.width / 2 : t.align === "right" ? el.width : (t.indentLeft ?? 0) * MM_PER_PT;
  return rows.map((row, i) => ({
    text: row,
    x,
    // Unknown: the line is anchored at `x` by its alignment.
    width: 0,
    baseline: top + i * leading + leading / 2 + size * 0.35 - (t.baselineShift ?? 0) * MM_PER_PT,
    last: true,
  }));
};

const canMeasure = () => typeof document !== "undefined" && !!document.body && !/jsdom/i.test(navigator.userAgent);

/** The layer's lines as the browser lays them out. Null where that can't be asked. */
export const measureLines = (el: TypeLayer, text: string): TextLine[] | null => {
  if (!canMeasure()) return null;
  const t = el.typography;
  const node = document.createElement("div");
  Object.assign(node.style, typographyToCss(t), {
    position: "absolute",
    left: "-99999px",
    top: "0",
    visibility: "hidden",
    pointerEvents: "none",
    boxSizing: "border-box",
    width: `${el.width}mm`,
    height: `${el.height}mm`,
    display: "flex",
    flexDirection: "column",
    ...(isPointText(el) ? { whiteSpace: "pre" } : { whiteSpace: "pre-wrap", wordBreak: "break-word" }),
  });
  // The letters as typed: capitalisation is applied to the words written out, not by the measuring.
  node.style.textTransform = t.textTransform;
  const spans: HTMLSpanElement[] = [];
  for (const block of textBlocks(text, t)) {
    const span = document.createElement("span");
    span.textContent = block.text;
    if (block.style) Object.assign(span.style, block.style);
    node.appendChild(span);
    spans.push(span);
  }
  document.body.appendChild(node);
  try {
    const box = node.getBoundingClientRect();
    if (!(box.width > 0)) return null;
    const share = ascentShare(t);
    const lines: (TextLine & { top: number; right: number; bottom: number })[] = [];
    const range = document.createRange();
    for (const span of spans) {
      const textNode = span.firstChild;
      if (!textNode || textNode.nodeType !== Node.TEXT_NODE) continue;
      const content = textNode.textContent ?? "";
      let line: (typeof lines)[number] | null = null;
      for (let i = 0; i < content.length; i += 1) {
        const ch = content[i];
        if (ch === "\n") {
          if (line) line.last = true;
          line = null;
          continue;
        }
        range.setStart(textNode, i);
        range.setEnd(textNode, i + 1);
        const rect = range.getClientRects()[0];
        if (!rect || rect.height === 0) continue;
        if (!line || rect.top > line.top + (line.bottom - line.top) * 0.5) {
          line = { text: "", x: rect.left, right: rect.left, width: 0, top: rect.top, bottom: rect.bottom, baseline: rect.top + rect.height * share, last: false };
          lines.push(line);
        }
        line.text += ch;
        // Spaces at the end of a line take no room in its alignment; those inside it are spanned by what follows.
        if (ch.trim() !== "") line.right = Math.max(line.right, rect.right);
        line.x = Math.min(line.x, rect.left);
      }
      if (line) line.last = true;
    }
    return lines.map((l) => {
      const trimmed = l.text.replace(/\s+$/, "");
      return {
        text: trimmed,
        x: (l.x - box.left) / PX_PER_MM,
        width: Math.max(0, l.right - l.x) / PX_PER_MM,
        baseline: (l.baseline - box.top) / PX_PER_MM,
        last: l.last,
      };
    });
  } finally {
    node.remove();
  }
};

/** A text layer's lines: measured where the page can, estimated otherwise. */
export const layoutLines = (el: TypeLayer, text: string): TextLine[] => measureLines(el, text) ?? estimateLines(el, text);
