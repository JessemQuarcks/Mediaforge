/**
 * A vector scene (`scene.ts`) written as an SVG file: one user unit is one
 * millimetre, layers are named groups with their transforms, and everything
 * that is a shape, a path or type stays one.
 *
 * Names travel three ways, so every program finds them: the group's `id`
 * (Illustrator, Figma and Affinity name layers by it), `inkscape:label`
 * with `inkscape:groupmode="layer"` (Inkscape's layers), and `data-name`
 * (the name exactly as typed, for the way back in).
 */
import type { VectorPath } from "../../types";
import { pathD } from "../paths/bezier";
import type { DielineStroke } from "../dieline/model";
import type { Mat, Paint, Scene, SceneFont, SceneGroup, SceneImage, SceneNode, ScenePath, SceneText, SceneTextPath, Stroke } from "./scene";
import { isIdentity } from "./scene";
import { duotoneFilter } from "../duotone/model";

export const SVG_MIME = "image/svg+xml";

const n = (v: number) => {
  const r = Math.round(v * 1e4) / 1e4;
  return Object.is(r, -0) ? "0" : String(r);
};

/** Text for XML: the five characters that mean something, and control characters XML can't hold at all. */
export const xml = (text: string) =>
  text
    // eslint-disable-next-line no-control-regex
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\ufffe\uffff]/g, "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");

/** A name as an XML id: letters, digits, `-`, `_` and `.`, starting with a letter. */
export const idFrom = (name: string) => {
  const s = name
    .normalize("NFKD")
    .replace(/[^A-Za-z0-9_.-]+/g, "_")
    .replace(/^_+|_+$/g, "");
  return /^[A-Za-z]/.test(s) ? s : `layer_${s}`.replace(/_$/, "");
};

interface Writer {
  defs: string[];
  ids: Set<string>;
  next: number;
}

const unique = (w: Writer, wanted: string) => {
  let id = wanted;
  for (let k = 2; w.ids.has(id); k += 1) id = `${wanted}_${k}`;
  w.ids.add(id);
  return id;
};

const def = (w: Writer, prefix: string) => unique(w, `${prefix}${(w.next += 1)}`);

const paintAttrs = (w: Writer, fill: Paint | undefined, stroke: Stroke | undefined, evenOdd?: boolean): string => {
  let out = "";
  if (!fill) out += ' fill="none"';
  else if (fill.kind === "solid") out += ` fill="${xml(fill.color)}"`;
  else {
    const id = def(w, "gradient");
    const stops = fill.stops.map((s) => `<stop offset="${n(s.offset)}" stop-color="${xml(s.color)}"${s.opacity < 1 ? ` stop-opacity="${n(s.opacity)}"` : ""}/>`).join("");
    w.defs.push(
      fill.kind === "linear"
        ? `<linearGradient id="${id}" gradientUnits="userSpaceOnUse" x1="${n(fill.x1)}" y1="${n(fill.y1)}" x2="${n(fill.x2)}" y2="${n(fill.y2)}">${stops}</linearGradient>`
        : `<radialGradient id="${id}" gradientUnits="userSpaceOnUse" cx="${n(fill.x1)}" cy="${n(fill.y1)}" r="${n(Math.hypot(fill.x2 - fill.x1, fill.y2 - fill.y1))}">${stops}</radialGradient>`
    );
    out += ` fill="url(#${id})"`;
  }
  if (fill && evenOdd) out += ' fill-rule="evenodd"';
  if (stroke) {
    out += ` stroke="${xml(stroke.color)}" stroke-width="${n(stroke.width)}"`;
    if (stroke.dash) out += ` stroke-dasharray="${stroke.dash.map(n).join(" ")}"`;
    if (stroke.cap !== "butt") out += ` stroke-linecap="${stroke.cap}"`;
    out += ` stroke-linejoin="${stroke.join}"`;
  }
  return out;
};

const pathNode = (w: Writer, node: ScenePath): string => {
  const paint = paintAttrs(w, node.fill, node.stroke, node.evenOdd) + (node.crisp ? ' shape-rendering="crispEdges"' : "");
  const p = node.primitive;
  if (p?.kind === "rect") return `<rect x="${n(p.x)}" y="${n(p.y)}" width="${n(p.width)}" height="${n(p.height)}"${p.radius > 0 ? ` rx="${n(p.radius)}"` : ""}${paint}/>`;
  if (p?.kind === "ellipse") return `<ellipse cx="${n(p.cx)}" cy="${n(p.cy)}" rx="${n(p.rx)}" ry="${n(p.ry)}"${paint}/>`;
  return `<path d="${pathD(node.path)}"${paint}/>`;
};

const fontAttrs = (font: SceneFont, color: string, anchor: string): string => {
  const decoration = [font.underline ? "underline" : "", font.strike ? "line-through" : ""].filter(Boolean).join(" ");
  return (
    ` font-family="${xml(font.family)}" font-size="${n(font.size)}"` +
    (font.weight !== 400 ? ` font-weight="${font.weight}"` : "") +
    (font.italic ? ' font-style="italic"' : "") +
    (font.smallCaps ? ' font-variant="small-caps"' : "") +
    (font.letterSpacing ? ` letter-spacing="${n(font.letterSpacing)}"` : "") +
    (font.wordSpacing ? ` word-spacing="${n(font.wordSpacing)}"` : "") +
    (decoration ? ` text-decoration="${decoration}"` : "") +
    ` fill="${xml(color)}"` +
    (anchor !== "start" ? ` text-anchor="${anchor}"` : "")
  );
};

const textNode = (node: SceneText): string => {
  const spans = node.lines
    .map((line) => `<tspan x="${n(line.x)}" y="${n(line.y)}"${line.justify && line.width ? ` textLength="${n(line.width)}" lengthAdjust="spacing"` : ""}>${xml(line.text)}</tspan>`)
    .join("");
  return `<text xml:space="preserve"${fontAttrs(node.font, node.color, node.anchor)}>${spans}</text>`;
};

const textPathNode = (w: Writer, node: SceneTextPath): string => {
  const id = def(w, "textpath");
  w.defs.push(`<path id="${id}" d="${pathD(node.path)}"/>`);
  return (
    `<text xml:space="preserve"${fontAttrs(node.font, node.color, node.anchor)}${node.dy ? ` dy="${n(node.dy)}"` : ""}>` +
    `<textPath xlink:href="#${id}" href="#${id}" startOffset="${n(node.startOffset)}%">${xml(node.text)}</textPath></text>`
  );
};

const FIT = { fill: "none", contain: "xMidYMid meet", cover: "xMidYMid slice" } as const;

const imageNode = (node: SceneImage): string =>
  `<image x="${n(node.x)}" y="${n(node.y)}" width="${n(node.width)}" height="${n(node.height)}" preserveAspectRatio="${FIT[node.fit]}" xlink:href="${xml(node.href)}" href="${xml(node.href)}"/>`;

const clipDef = (w: Writer, clip: { path: VectorPath; evenOdd?: boolean }) => {
  const id = def(w, "clip");
  w.defs.push(`<clipPath id="${id}"><path d="${pathD(clip.path)}"${clip.evenOdd ? ' clip-rule="evenodd"' : ""}/></clipPath>`);
  return id;
};

const matrixAttr = (m: Mat | undefined) => {
  if (isIdentity(m) || !m) return "";
  // A plain move reads better as one.
  if (m[0] === 1 && m[1] === 0 && m[2] === 0 && m[3] === 1) return ` transform="translate(${n(m[4])} ${n(m[5])})"`;
  const fine = (v: number) => String(Math.round(v * 1e7) / 1e7);
  return ` transform="matrix(${m.map(fine).join(" ")})"`;
};

const groupNode = (w: Writer, g: SceneGroup, depth: number): string => {
  let attrs = "";
  if (g.name !== undefined && (g.role || g.name)) {
    attrs += ` id="${unique(w, idFrom(g.name || "layer"))}"`;
    if (g.role || depth <= 1) attrs += ` inkscape:label="${xml(g.name)}" inkscape:groupmode="layer"`;
    attrs += ` data-name="${xml(g.name)}"`;
  }
  if (g.layerType) attrs += ` data-layer="${xml(g.layerType)}"`;
  if (g.part) attrs += ` data-label-part="${g.part}"`;
  attrs += matrixAttr(g.matrix);
  if (g.opacity !== undefined && g.opacity < 1) attrs += ` opacity="${n(g.opacity)}"`;
  if (g.blend) attrs += ` style="mix-blend-mode:${xml(g.blend)}"`;
  if (g.clip) attrs += ` clip-path="url(#${clipDef(w, g.clip)})"`;
  if (g.mask) {
    const id = def(w, "mask");
    w.defs.push(
      `<mask id="${id}" maskUnits="userSpaceOnUse" x="${n(g.mask.x)}" y="${n(g.mask.y)}" width="${n(g.mask.width)}" height="${n(g.mask.height)}" style="mask-type:luminance">${imageNode(g.mask)}</mask>`
    );
    attrs += ` mask="url(#${id})"`;
  }
  if (g.gray) {
    const id = def(w, "gray");
    w.defs.push(`<filter id="${id}" color-interpolation-filters="sRGB"><feColorMatrix type="saturate" values="0"/></filter>`);
    attrs += ` filter="url(#${id})"`;
  }
  if (g.duotone) {
    // SVG has no inks: the group is shown as they print, as the canvas shows it.
    const id = def(w, "duotone");
    w.defs.push(duotoneFilter(id, g.duotone));
    attrs += ` filter="url(#${id})"`;
  }
  const inner = g.children.map((c) => nodeMarkup(w, c, depth + 1)).join("\n");
  return `<g${attrs}>\n${inner}\n</g>`;
};

const nodeMarkup = (w: Writer, node: SceneNode, depth: number): string => {
  switch (node.type) {
    case "group":
      return groupNode(w, node, depth);
    case "path":
      return pathNode(w, node);
    case "text":
      return textNode(node);
    case "textPath":
      return textPathNode(w, node);
    case "image":
      return imageNode(node);
  }
};

/**
 * The dielines, as a layer each on top of the artwork. SVG has no spot
 * colours, so the separation's name travels the ways a cutter's software
 * and a drawing program look for it: the layer's `id` and Inkscape label
 * are the name itself ("CutContour"), and `data-spot-color` says it again
 * for the way back in. The stroke is the stand-in colour, unfilled, at the
 * line's weight.
 */
const dielineLayers = (w: Writer, dielines: readonly DielineStroke[]): string[] => {
  const byName = new Map<string, DielineStroke[]>();
  for (const d of dielines) byName.set(d.name.trim().toLowerCase(), [...(byName.get(d.name.trim().toLowerCase()) ?? []), d]);
  return [...byName.values()].map((group) => {
    const first = group[0];
    const paths = group
      .map(
        (d) =>
          `<path d="${pathD(d.path)}" fill="none" stroke="${xml(d.color)}" stroke-width="${n(d.width)}" stroke-linejoin="round"${d.overprint ? ' style="mix-blend-mode:multiply"' : ""}/>`
      )
      .join("\n");
    return (
      `<g id="${unique(w, idFrom(first.name))}" inkscape:label="${xml(first.name)}" inkscape:groupmode="layer" data-name="${xml(first.name)}" ` +
      `data-dieline="true" data-spot-color="${xml(first.name)}" data-overprint="${first.overprint}"${first.bleed > 0 ? ` data-bleed="${n(first.bleed)}"` : ""}>\n${paths}\n</g>`
    );
  });
};

const cssString = (s: string) => `"${s.replace(/["\\\n<>]/g, "")}"`;

export interface SvgOptions {
  /** Carry the design's uploaded fonts inside the file, so its type looks the same anywhere it is opened in a browser. */
  embedFonts?: boolean;
}

/** The scene as a standalone SVG document. */
export const sceneToSvg = (scene: Scene, { embedFonts = true }: SvgOptions = {}): string => {
  const w: Writer = { defs: [], ids: new Set(), next: 0 };
  // First, so each has its separation's name as its id whatever the layers are called.
  const dielines = dielineLayers(w, scene.dielines ?? []);
  const body = [nodeMarkup(w, scene.root, 0), ...dielines].join("\n");
  const fonts =
    embedFonts && scene.fonts.length
      ? `<style>${scene.fonts.map((f) => `@font-face{font-family:${cssString(f.family)};src:url(${cssString(f.src)});font-weight:${f.weight};font-style:${f.style};}`).join("").replace(/</g, "")}</style>`
      : "";
  const defs = fonts || w.defs.length ? `<defs>\n${fonts}${w.defs.join("\n")}\n</defs>\n` : "";
  return (
    `<?xml version="1.0" encoding="UTF-8"?>\n` +
    `<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" xmlns:inkscape="http://www.inkscape.org/namespaces/inkscape" ` +
    `width="${n(scene.width)}mm" height="${n(scene.height)}mm" viewBox="0 0 ${n(scene.width)} ${n(scene.height)}" style="isolation:isolate">\n` +
    `<title>${xml(scene.name)}</title>\n` +
    defs +
    body +
    `\n</svg>\n`
  );
};
