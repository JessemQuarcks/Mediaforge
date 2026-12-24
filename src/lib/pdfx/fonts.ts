/**
 * The fonts a press PDF embeds: for every face a design's type is set in,
 * the font file it is drawn from — or the reason there is none, so the type
 * is embedded as it looks (a picture) and the preflight says so.
 *
 * A face is looked for where the browser looks: along its family list, in
 * the fonts uploaded with the design first, then among the fonts installed
 * on this computer, where the browser lets a page read those (the Local
 * Font Access API: Chromium, with the user's permission). The face has to
 * be the weight and slant asked for: a browser fakes a bold or an italic a
 * family lacks, and a faked face is not one a font file holds.
 */
import type { CustomFont, LabelDesign, LabelElement } from "../../types";
import { BARCODE_FONT } from "../barcode";
import type { FontProblem, PressFont } from "./sfnt";
import { FontError, isWoff, parseFont, woffToSfnt } from "./sfnt";

/** Why a face has no font file to embed. */
export type FontMiss =
  /** No uploaded or readable installed font of that family. */
  | "missing"
  /** The family is there, but not in this weight or slant. */
  | "style"
  /** A variable font asked for at a weight other than its default: a PDF can draw only the default. */
  | "variable"
  | FontProblem;

export interface FaceRequest {
  /** A CSS family list. */
  family: string;
  weight: number;
  italic: boolean;
}

export interface FaceStatus extends FaceRequest {
  font?: PressFont;
  /** The family of the list the font was found under. */
  found?: string;
  source?: "uploaded" | "local";
  miss?: FontMiss;
}

export interface FontBook {
  /** The font a face is embedded in; null when it has none. */
  resolve: (face: FaceRequest) => PressFont | null;
  faces: FaceStatus[];
  /** Whether this computer's fonts could be read: "unsupported" where the browser has no way, "denied" where it was refused, "prompt" where it was not asked. */
  local: LocalAccess;
}

export type LocalAccess = "granted" | "prompt" | "denied" | "unsupported";

/** One installed font, as the Local Font Access API lists it. */
export interface LocalFont {
  family: string;
  fullName: string;
  postscriptName: string;
  style: string;
  blob: () => Promise<Blob>;
}

const families = (stack: string): string[] =>
  stack
    .split(",")
    .map((f) => f.trim().replace(/^["']|["']$/g, "").toLowerCase())
    .filter(Boolean);

const faceKey = (f: FaceRequest) => `${f.family}|${f.weight}|${f.italic ? "i" : "n"}`;

/** Bold and not bold are different faces; within each, the nearest weight is the one a browser takes. */
const sameBoldness = (wanted: number, has: number) => wanted >= 600 === has >= 600;

/* -------------------------------------------------------------------------
 * What a design is set in
 * ---------------------------------------------------------------------- */

const facesOf = (elements: readonly LabelElement[], into: Map<string, FaceRequest>) => {
  for (const el of elements) {
    if (!el.visible) continue;
    if (el.type === "text" || el.type === "number") {
      const t = el.typography;
      const face = { family: t.fontFamily, weight: t.fontWeight, italic: t.italic };
      into.set(faceKey(face), face);
    } else if (el.type === "barcode") {
      const face = { family: BARCODE_FONT, weight: 400, italic: false };
      into.set(faceKey(face), face);
    }
  }
};

/** Every face the designs' type is set in: their own layers', and those inside their smart objects. */
export const facesUsed = (designs: readonly Pick<LabelDesign, "elements" | "smartObjects">[]): FaceRequest[] => {
  const faces = new Map<string, FaceRequest>();
  for (const design of designs) {
    facesOf(design.elements, faces);
    for (const source of design.smartObjects ?? []) facesOf(source.elements, faces);
  }
  return [...faces.values()];
};

/* -------------------------------------------------------------------------
 * Uploaded fonts
 * ---------------------------------------------------------------------- */

const dataUrlBytes = (src: string): Uint8Array | null => {
  const comma = src.indexOf(",");
  if (!src.startsWith("data:") || comma < 0) return null;
  try {
    const body = src.slice(comma + 1);
    if (!/;base64/i.test(src.slice(0, comma))) return new TextEncoder().encode(decodeURIComponent(body));
    const raw = atob(body);
    const out = new Uint8Array(raw.length);
    for (let i = 0; i < raw.length; i += 1) out[i] = raw.charCodeAt(i);
    return out;
  } catch {
    return null;
  }
};

/** An uploaded font's file (a data: URL), read: null when it isn't one this can read. */
export const readUploadedFont = async (src: string, inflate: (data: Uint8Array) => Promise<Uint8Array> = browserInflate): Promise<PressFont | null> => {
  const bytes = dataUrlBytes(src);
  if (!bytes) return null;
  try {
    return parseFont(isWoff(bytes) ? await woffToSfnt(bytes, inflate) : bytes);
  } catch {
    return null;
  }
};

/** The weights an uploaded font says it supplies: one, or a range ("100 900"). */
const weightRange = (weight: string): [number, number] => {
  const parts = weight
    .trim()
    .split(/\s+/)
    .map((w) => (w === "normal" ? 400 : w === "bold" ? 700 : Number(w)))
    .filter((n) => Number.isFinite(n));
  if (parts.length === 0) return [400, 400];
  return [Math.min(...parts), Math.max(...parts)];
};

const uploadedFor = (fonts: readonly CustomFont[], family: string, face: FaceRequest): CustomFont | "style" | null => {
  const ofFamily = fonts.filter((f) => f.family.trim().toLowerCase() === family);
  if (ofFamily.length === 0) return null;
  const fits = ofFamily.filter((f) => {
    const [lo, hi] = weightRange(f.weight);
    const inRange = face.weight >= lo && face.weight <= hi;
    return (f.style === "italic") === face.italic && (inRange || (lo === hi && sameBoldness(face.weight, lo)));
  });
  if (fits.length === 0) return "style";
  const distance = (f: CustomFont) => {
    const [lo, hi] = weightRange(f.weight);
    return face.weight < lo ? lo - face.weight : face.weight > hi ? face.weight - hi : 0;
  };
  return fits.reduce((best, f) => (distance(f) < distance(best) ? f : best), fits[0]);
};

/* -------------------------------------------------------------------------
 * Installed fonts
 * ---------------------------------------------------------------------- */

type LocalQuery = () => Promise<LocalFont[]>;

/** Installed fonts are read once a session: the list is long, and asking twice asks the user twice. */
let localList: Promise<LocalFont[]> | null = null;

const localQuery = (): LocalQuery | null => {
  const w = typeof window !== "undefined" ? (window as unknown as { queryLocalFonts?: LocalQuery }) : null;
  return w && typeof w.queryLocalFonts === "function" ? () => (w.queryLocalFonts as LocalQuery)() : null;
};

/** Whether this computer's fonts can be read, without asking for anything. */
export const localFontAccess = async (): Promise<LocalAccess> => {
  if (!localQuery()) return "unsupported";
  try {
    const status = await navigator.permissions.query({ name: "local-fonts" as PermissionName });
    return status.state === "granted" ? "granted" : status.state === "denied" ? "denied" : "prompt";
  } catch {
    return "prompt";
  }
};

/**
 * Ask to read this computer's fonts now (a click is behind this: the
 * browser may ask the user). What came of it.
 */
export const requestLocalFonts = async (): Promise<LocalAccess> => {
  const query = localQuery();
  if (!query) return "unsupported";
  try {
    const list = await query();
    if (list.length === 0) return "denied";
    localList = Promise.resolve(list);
    return "granted";
  } catch {
    return "denied";
  }
};

const STYLE_WEIGHTS: [RegExp, number][] = [
  [/thin|hairline/i, 100],
  [/extra\s*-?light|ultra\s*-?light/i, 200],
  [/semi\s*-?light/i, 350],
  [/light/i, 300],
  [/medium/i, 500],
  [/semi\s*-?bold|demi\s*-?bold|demi/i, 600],
  [/extra\s*-?bold|ultra\s*-?bold|heavy/i, 800],
  [/black/i, 900],
  [/bold/i, 700],
];

/** A weight and a slant from a style name ("Bold Italic", "Semibold", "Regular"). */
export const styleOf = (style: string): { weight: number; italic: boolean } => ({
  weight: STYLE_WEIGHTS.find(([re]) => re.test(style))?.[1] ?? 400,
  italic: /italic|oblique/i.test(style),
});

const localFor = (fonts: readonly LocalFont[], family: string, face: FaceRequest): LocalFont | "style" | null => {
  const ofFamily = fonts.filter((f) => f.family.trim().toLowerCase() === family);
  if (ofFamily.length === 0) return null;
  // Narrow, condensed and the like are other widths of the family: not what its plain name asks for.
  const plain = ofFamily.filter((f) => !/condensed|narrow|compressed|extended|expanded/i.test(f.style));
  const fits = (plain.length ? plain : ofFamily).filter((f) => {
    const s = styleOf(f.style);
    return s.italic === face.italic && sameBoldness(face.weight, s.weight);
  });
  if (fits.length === 0) return "style";
  return fits.reduce((best, f) => (Math.abs(styleOf(f.style).weight - face.weight) < Math.abs(styleOf(best.style).weight - face.weight) ? f : best), fits[0]);
};

/* -------------------------------------------------------------------------
 * The book
 * ---------------------------------------------------------------------- */

export interface FontBookOptions {
  /**
   * This computer's fonts: "ask" reads them, asking the user's leave where
   * the browser wants it asked (an export, started by a click); "granted"
   * reads them only where leave was already given (a preview); "never"
   * leaves them alone.
   */
  local?: "ask" | "granted" | "never";
  /** Undo zlib, for WOFF files. Unset: the browser's own, where it has one. */
  inflate?: (data: Uint8Array) => Promise<Uint8Array>;
  /** The installed fonts, instead of asking the browser (tests). */
  localFonts?: LocalFont[];
}

const browserInflate = async (data: Uint8Array): Promise<Uint8Array> => {
  if (typeof DecompressionStream === "undefined") throw new FontError("format");
  const stream = new Blob([data as BlobPart]).stream().pipeThrough(new DecompressionStream("deflate"));
  return new Uint8Array(await new Response(stream).arrayBuffer());
};

/** A file's contents in a few characters: an upload replaced under the same id is a different font. */
const fingerprint = (src: string): string => {
  let h = 0x811c9dc5;
  for (let i = 0; i < src.length; i += 1) h = Math.imul(h ^ src.charCodeAt(i), 0x01000193);
  return `${src.length}:${(h >>> 0).toString(36)}`;
};

const problemOf = (error: unknown): FontMiss => (error instanceof FontError ? error.problem : "damaged");

/** Font files read once: a file is megabytes, and every estimate asks again. */
const parsed = new Map<string, Promise<PressFont>>();

const once = (key: string, read: () => Promise<PressFont>): Promise<PressFont> => {
  let hit = parsed.get(key);
  if (!hit) {
    if (parsed.size > 64) parsed.clear();
    hit = read();
    parsed.set(key, hit);
    // A failure isn't kept: the next try may be allowed what this one wasn't.
    hit.catch(() => parsed.delete(key));
  }
  return hit;
};

/**
 * The fonts for everything these designs set in type. Never throws: a face
 * that can't be found or read is listed with why.
 */
export const buildFontBook = async (designs: readonly Pick<LabelDesign, "elements" | "smartObjects" | "fonts">[], options: FontBookOptions = {}): Promise<FontBook> => {
  const inflate = options.inflate ?? browserInflate;
  const uploaded = designs.flatMap((d) => d.fonts ?? []);
  const requests = facesUsed(designs);

  let access: LocalAccess = options.localFonts ? "granted" : options.local === "never" || !options.local ? "prompt" : await localFontAccess();
  let installed: LocalFont[] = options.localFonts ?? [];
  const mayRead = !options.localFonts && (options.local === "ask" ? access === "granted" || access === "prompt" : options.local === "granted" && access === "granted");
  // Only when some face needs it: nobody is asked for their fonts on account of a design that uploads its own.
  const needsLocal = requests.some((face) => !families(face.family).some((family) => typeof uploadedFor(uploaded, family, face) === "object" && uploadedFor(uploaded, family, face) !== null));
  if (mayRead && needsLocal) {
    const query = localQuery();
    try {
      localList ??= query ? query() : Promise.resolve([]);
      installed = await localList;
      // A refusal comes back as an empty list, or as an error.
      access = installed.length ? "granted" : "denied";
    } catch {
      localList = null;
      access = "denied";
    }
  }

  const read = async (bytes: Uint8Array): Promise<PressFont> => parseFont(isWoff(bytes) ? await woffToSfnt(bytes, inflate) : bytes);

  const faces: FaceStatus[] = [];
  for (const face of requests) {
    const status: FaceStatus = { ...face };
    let miss: FontMiss = "missing";
    for (const family of families(face.family)) {
      const mine = uploadedFor(uploaded, family, face);
      const theirs = mine === null ? localFor(installed, family, face) : null;
      const candidate = mine ?? theirs;
      if (candidate === null) continue;
      // The family is there: this is the one the browser draws, whatever comes after it in the list.
      if (candidate === "style") {
        miss = "style";
        break;
      }
      try {
        if (mine && mine !== "style") {
          const bytes = dataUrlBytes(mine.src);
          if (!bytes) throw new FontError("damaged");
          status.font = await once(`u:${mine.id}:${fingerprint(mine.src)}`, () => read(bytes));
          status.source = "uploaded";
        } else if (theirs && theirs !== "style") {
          status.font = await once(`l:${theirs.postscriptName}`, async () => read(new Uint8Array(await (await theirs.blob()).arrayBuffer())));
          status.source = "local";
        }
        // Embedded, a variable font is its default weight and nothing else: any other would come out wrong, silently.
        if (status.font?.variable && Math.abs(status.font.weight - face.weight) >= 50) {
          delete status.font;
          delete status.source;
          miss = "variable";
          break;
        }
        status.found = family;
      } catch (error) {
        miss = problemOf(error);
      }
      break;
    }
    if (!status.font) status.miss = miss;
    faces.push(status);
  }

  const byKey = new Map(faces.map((f) => [faceKey(f), f]));
  return { resolve: (face) => byKey.get(faceKey(face))?.font ?? null, faces, local: access };
};

/** Forget what was read (tests, and a font uploaded anew under an old id). */
export const __resetFontBook = () => {
  localList = null;
  parsed.clear();
};
