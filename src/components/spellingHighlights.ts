/**
 * Spell check on the canvas: the subtle underline under each misspelled
 * word, and a mark on the one the Spelling panel is on.
 *
 * The underlines are CSS custom highlights (`::highlight()`) over the
 * canvas's own text: ranges laid over the words the label already draws,
 * so the label's markup is never touched — nothing can reach a print or an
 * export — and they follow the text through zoom, rotation and warps.
 *
 * Type on a path is SVG text, and browsers paint highlights on SVG text
 * badly (Chromium clips the highlighted glyphs away). Its words get an
 * underline of their own instead, drawn along the path from the text's own
 * glyph positions into a screen-only layer over the label.
 *
 * A word on the canvas is matched to the stored word by its place among
 * the layer's words (`tokenize` reads both the same way), so the mapping
 * holds through anything that changes how text is drawn but not its words:
 * paragraphs split into blocks, type on a path with its line breaks
 * folded, capitals set by the type style, a serial number's digits.
 */
import { useCallback, useEffect, useRef } from "react";
import type { LabelDesign, LabelElement } from "../types";
import { PX_PER_MM } from "../lib/units";
import { apply, boxToLabel } from "../lib/transform";
import type { SpellIssue } from "../lib/spelling/text";
import { isSpellLayer, issueId, layerTokens, tokenize } from "../lib/spelling/text";
import { SHY } from "../lib/type/hyphenate";

export const SPELLING_HIGHLIGHT = "label-spelling";
export const SPELLING_CURRENT_HIGHLIGHT = "label-spelling-current";

/** The browser's custom highlight registry, where it has one. */
interface HighlightRegistry {
  set: (name: string, highlight: unknown) => void;
  delete: (name: string) => void;
}
const registry = (): { highlights: HighlightRegistry; Highlight: new (...ranges: Range[]) => unknown } | null => {
  const css = (globalThis as unknown as { CSS?: { highlights?: HighlightRegistry } }).CSS;
  const Highlight = (globalThis as unknown as { Highlight?: new (...ranges: Range[]) => unknown }).Highlight;
  return css?.highlights && typeof Highlight === "function" ? { highlights: css.highlights, Highlight } : null;
};

/** Whether this browser can underline words on the canvas. */
export const canUnderline = () => !!registry();

/** The element the canvas draws a layer's words in, skipping hidden copies (a knockout's, say). */
const layerNode = (surface: Element, id: string): Element | null => {
  const all = surface.querySelectorAll(`[data-text-layer="${CSS.escape ? CSS.escape(id) : id}"]`);
  for (const el of all) if (!el.closest('[aria-hidden="true"]')) return el;
  return all[0] ?? null;
};

/** The words drawn on the canvas for one layer, in order, each as a range over its text. */
const drawnWords = (node: Element): Range[] => {
  const out: Range[] = [];
  const walker = node.ownerDocument.createTreeWalker(node, NodeFilter.SHOW_TEXT);
  for (let t = walker.nextNode() as Text | null; t; t = walker.nextNode() as Text | null) {
    // Hyphenation's soft hyphens are inside words: read the words without them, and map back to where they are drawn.
    const at: number[] = [];
    let plain = "";
    for (let i = 0; i < t.data.length; i += 1) {
      if (t.data[i] === SHY) continue;
      at.push(i);
      plain += t.data[i];
    }
    at.push(t.data.length);
    for (const tok of tokenize(plain)) {
      const r = node.ownerDocument.createRange();
      r.setStart(t, at[tok.start]);
      // The end is just past the word's last letter, wherever soft hyphens stood inside it.
      r.setEnd(t, at[tok.end - 1] + 1);
      out.push(r);
    }
  }
  return out;
};

/**
 * Ranges over the canvas words of these issues, by `issueId`. Layers whose
 * drawn words don't line up with their stored ones (a serial number whose
 * prefix runs into its digits) are left out rather than marked wrongly.
 */
export const issueRanges = (surface: Element, design: Pick<LabelDesign, "elements">, issues: SpellIssue[]): Map<string, Range> => {
  const out = new Map<string, Range>();
  const byLayer = new Map<string, SpellIssue[]>();
  for (const i of issues) byLayer.set(i.elementId, [...(byLayer.get(i.elementId) ?? []), i]);
  for (const [id, list] of byLayer) {
    const el = design.elements.find((e) => e.id === id);
    const node = el && isSpellLayer(el) ? layerNode(surface, id) : null;
    if (!el || !node || !isSpellLayer(el)) continue;
    const drawn = drawnWords(node);
    if (drawn.length !== layerTokens(el).length) continue;
    for (const issue of list) {
      const r = drawn[issue.ordinal];
      if (r) out.set(issueId(issue), r);
    }
  }
  return out;
};

/** Whether a range is over SVG text (type on a path), which highlights can't paint. */
const inSvgText = (r: Range) => !!(r.startContainer.parentElement as Element | null)?.closest("text");

const OVERLAY_ATTR = "data-spelling-overlay";
const SVG_NS = "http://www.w3.org/2000/svg";

const overlayOf = (surface: Element, create: boolean): SVGSVGElement | null => {
  let svg = surface.querySelector<SVGSVGElement>(`:scope > svg[${OVERLAY_ATTR}]`);
  if (!svg && create) {
    svg = surface.ownerDocument.createElementNS(SVG_NS, "svg");
    svg.setAttribute(OVERLAY_ATTR, "");
    svg.setAttribute("aria-hidden", "true");
    svg.setAttribute("width", "1");
    svg.setAttribute("height", "1");
    svg.setAttribute("style", "position:absolute;left:0;top:0;overflow:visible;pointer-events:none;z-index:1");
    surface.appendChild(svg);
  }
  return svg;
};

interface Pt {
  x: number;
  y: number;
}

/** A misspelled word on a path, character by character, in the label surface's own px: baseline from `p` to `q`, glyph top `up` above it. */
interface PathWord {
  id: string;
  current: boolean;
  chars: { p: Pt; q: Pt; top: Pt; topEnd: Pt }[];
}

/**
 * Where a word set on a path sits on the label. The glyph positions come
 * from the SVG text in its own units (the layer's box, in mm) and are taken
 * onto the label by the layer's own geometry — not by the browser's screen
 * matrices for SVG, which leave out the canvas's zoom.
 */
const pathWord = (range: Range, el: LabelElement): PathWord["chars"] => {
  const text = (range.startContainer.parentElement as Element | null)?.closest("text") as SVGTextContentElement | null;
  if (!text || typeof text.getStartPositionOfChar !== "function") return [];
  const m = boxToLabel(el);
  const onLabel = (u: Pt): Pt => {
    const at = apply(m, { x: el.x + u.x, y: el.y + u.y });
    return { x: at.x * PX_PER_MM, y: at.y * PX_PER_MM };
  };
  const chars: PathWord["chars"] = [];
  let count = 0;
  try {
    count = text.getNumberOfChars();
  } catch {
    return [];
  }
  for (let i = range.startOffset; i < Math.min(range.endOffset, count); i += 1) {
    try {
      const a = text.getStartPositionOfChar(i);
      const b = text.getEndPositionOfChar(i);
      const height = text.getExtentOfChar(i).height;
      const len = Math.hypot(b.x - a.x, b.y - a.y);
      if (len < 1e-9) continue;
      // Up from the baseline, whichever way along the path the text runs (y points down).
      const ux = ((b.y - a.y) / len) * height * 0.8;
      const uy = (-(b.x - a.x) / len) * height * 0.8;
      chars.push({ p: onLabel(a), q: onLabel(b), top: onLabel({ x: a.x + ux, y: a.y + uy }), topEnd: onLabel({ x: b.x + ux, y: b.y + uy }) });
    } catch {
      // A character the layout has no place for (past the path's end): not drawn, nothing to underline.
    }
  }
  return chars;
};

/** Wavy underlines under words on a path, a little below the baseline, into the screen-only layer over the label. */
const drawPathUnderlines = (surface: HTMLElement, words: PathWord[]) => {
  const overlay = overlayOf(surface, words.length > 0);
  if (!overlay) return;
  while (overlay.firstChild) overlay.removeChild(overlay.firstChild);
  const box = surface.getBoundingClientRect();
  // The canvas zoom, so the line is the same few screen pixels at any zoom.
  const zoom = surface.offsetWidth ? box.width / surface.offsetWidth : 1;
  const px = 1 / (zoom || 1);
  for (const word of words) {
    let d = "";
    let flip = 1;
    for (const { p, q, top } of word.chars) {
      const len = Math.hypot(q.x - p.x, q.y - p.y);
      // Down: away from the glyph's top.
      const hx = p.x - top.x;
      const hy = p.y - top.y;
      const hl = Math.hypot(hx, hy) || 1;
      const nx = hx / hl;
      const ny = hy / hl;
      const drop = hl * 0.2;
      const steps = Math.max(1, Math.round(len / (2.5 * px)));
      for (let k = 0; k <= steps; k += 1) {
        const t = k / steps;
        const off = drop + flip * 1.1 * px;
        flip = -flip;
        d += `${d ? "L" : "M"}${(p.x + (q.x - p.x) * t + nx * off).toFixed(3)} ${(p.y + (q.y - p.y) * t + ny * off).toFixed(3)}`;
      }
    }
    if (!d) continue;
    const path = surface.ownerDocument.createElementNS(SVG_NS, "path");
    path.setAttribute("d", d);
    path.setAttribute("fill", "none");
    path.setAttribute("stroke", word.current ? "rgb(225 29 72)" : "rgb(225 29 72 / 0.85)");
    path.setAttribute("stroke-width", String((word.current ? 1.5 : 1) * px));
    path.setAttribute("stroke-linejoin", "round");
    path.setAttribute("data-spelling-word", word.id);
    if (word.current) path.setAttribute("data-spelling-current", "");
    overlay.appendChild(path);
  }
};

/** Whether `pt` is inside the quadrilateral a, b, c, d (in order around it). */
const inQuad = (pt: Pt, quad: Pt[]) => {
  let sign = 0;
  for (let i = 0; i < 4; i += 1) {
    const a = quad[i];
    const b = quad[(i + 1) % 4];
    const cross = (b.x - a.x) * (pt.y - a.y) - (b.y - a.y) * (pt.x - a.x);
    if (Math.abs(cross) < 1e-9) continue;
    const s = Math.sign(cross);
    if (sign && s !== sign) return false;
    sign = s;
  }
  return true;
};

const clear = (surface?: Element | null) => {
  const reg = registry();
  reg?.highlights.delete(SPELLING_HIGHLIGHT);
  reg?.highlights.delete(SPELLING_CURRENT_HIGHLIGHT);
  if (surface) overlayOf(surface, false)?.remove();
};

/**
 * Keep the canvas's underlines in step with the issues: after every render
 * and whenever the canvas's text changes under them (a font arriving, a
 * layer redrawn). Returns a lookup for the issue under a point, for the
 * right-click menu.
 */
export const useSpellingHighlights = (
  viewportRef: React.RefObject<HTMLElement | null>,
  design: Pick<LabelDesign, "elements">,
  issues: SpellIssue[],
  current: SpellIssue | null,
  enabled: boolean
) => {
  const ranges = useRef(new Map<string, Range>());
  const pathWords = useRef<PathWord[]>([]);
  const latest = useRef({ design, issues, current, enabled });
  latest.current = { design, issues, current, enabled };

  const paint = useCallback(() => {
    const { design: d, issues: list, current: cur, enabled: on } = latest.current;
    const surface = viewportRef.current?.querySelector<HTMLElement>("[data-label-surface]");
    if (!on || !surface) {
      ranges.current = new Map();
      pathWords.current = [];
      clear(surface);
      return;
    }
    ranges.current = issueRanges(surface, d, list);
    const currentRange = cur ? ranges.current.get(issueId(cur)) : undefined;
    const all = [...ranges.current.values()];
    const words: PathWord[] = [];
    for (const issue of list) {
      const range = ranges.current.get(issueId(issue));
      const el = range && inSvgText(range) ? d.elements.find((e) => e.id === issue.elementId) : undefined;
      if (range && el) words.push({ id: issueId(issue), current: range === currentRange, chars: pathWord(range, el) });
    }
    pathWords.current = words;
    drawPathUnderlines(surface, words);
    const reg = registry();
    if (!reg) return;
    const html = all.filter((r) => !inSvgText(r));
    reg.highlights.set(SPELLING_HIGHLIGHT, new reg.Highlight(...html.filter((r) => r !== currentRange)));
    if (currentRange && !inSvgText(currentRange)) reg.highlights.set(SPELLING_CURRENT_HIGHLIGHT, new reg.Highlight(currentRange));
    else reg.highlights.delete(SPELLING_CURRENT_HIGHLIGHT);
  }, [viewportRef]);

  useEffect(() => {
    paint();
  });

  // The label redraws without this component knowing (fonts load, a layer's picture decodes): follow its text.
  useEffect(() => {
    const surface = viewportRef.current;
    if (!surface || !enabled || typeof MutationObserver === "undefined") return;
    let frame = 0;
    const later = () => {
      if (frame) return;
      frame = requestAnimationFrame(() => {
        frame = 0;
        paint();
      });
    };
    /** Whether a change is the underline layer's own redrawing rather than the text's. */
    const ours = (n: Node) => !!(n as Element).closest?.(`[${OVERLAY_ATTR}]`) || !!(n as Element).hasAttribute?.(OVERLAY_ATTR);
    const observer = new MutationObserver((records) => {
      if (records.every((r) => ours(r.target) || (r.type === "childList" && [...r.addedNodes, ...r.removedNodes].every(ours) && r.addedNodes.length + r.removedNodes.length > 0))) return;
      later();
    });
    observer.observe(surface, { childList: true, subtree: true, characterData: true });
    // A font arriving moves glyphs without changing the markup.
    const fonts = (document as Document & { fonts?: FontFaceSet }).fonts;
    fonts?.addEventListener?.("loadingdone", later);
    return () => {
      observer.disconnect();
      fonts?.removeEventListener?.("loadingdone", later);
      if (frame) cancelAnimationFrame(frame);
    };
  }, [viewportRef, enabled, paint]);

  useEffect(() => () => clear(viewportRef.current?.querySelector("[data-label-surface]")), [viewportRef]);

  /** The issue whose word is under the point (client px), if any. */
  return useCallback((x: number, y: number): SpellIssue | null => {
    const surface = viewportRef.current?.querySelector<HTMLElement>("[data-label-surface]");
    const box = surface?.getBoundingClientRect();
    const zoom = surface && box && surface.offsetWidth ? box.width / surface.offsetWidth : 1;
    for (const issue of latest.current.issues) {
      const id = issueId(issue);
      const onPath = pathWords.current.find((w) => w.id === id);
      if (onPath && box) {
        // Words on a path: their glyph cells, in the surface's own px.
        const at = { x: (x - box.left) / zoom, y: (y - box.top) / zoom };
        if (onPath.chars.some((c) => inQuad(at, [c.p, c.q, c.topEnd, c.top]))) return issue;
        continue;
      }
      const r = ranges.current.get(id);
      if (!r) continue;
      for (const rect of r.getClientRects()) {
        if (x >= rect.left && x <= rect.right && y >= rect.top - 1 && y <= rect.bottom + 1) return issue;
      }
    }
    return null;
  }, [viewportRef]);
};
