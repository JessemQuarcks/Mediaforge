/**
 * Reading a colour typed or pasted into a colour field — forgivingly, but
 * never guessing. What it takes, all giving a plain "#rrggbb":
 *
 * - **Hex**, 3 or 6 digits, with or without the "#", in any case, with stray
 *   spaces anywhere: "#1D4ED8", "1d4ed8", "#fff", " FFF ", "# 1d 4e d8".
 *   (A "0x" prefix too, as code writes it.) 8 digits — hex with an alpha,
 *   as design tools copy it — are taken when the alpha is fully opaque
 *   ("#1d4ed8ff"). 4 digits are not: "#ff00" is far likelier a colour
 *   half-typed than one with an alpha.
 * - **RGB**, as CSS or a design tool writes it: "rgb(29, 78, 216)",
 *   "rgb(29 78 216)", "rgba(29, 78, 216, 1)", "rgb(29 78 216 / 100%)",
 *   percentages ("rgb(11%, 31%, 85%)"), or just the three numbers
 *   ("29, 78, 216", "29 78 216").
 * - Wrapped the way code copies it: in quotes, or with a trailing ";".
 *
 * And what it turns away, with the reason, so the field keeps the colour it
 * had rather than taking a wrong one:
 *
 * - anything else ("format"): "#ff00" (half-typed), "#gggggg", "red", "rgb(1, 2)";
 * - numbers out of range ("range"): "rgb(300, 0, 0)", "rgb(-1, 0, 0)";
 * - a colour that is partly see-through ("transparent"): "rgba(0, 0, 0, 0.5)",
 *   "#00000080" — a colour field holds a solid colour, and quietly dropping
 *   the transparency would set a different colour from the one pasted;
 * - nothing at all ("empty").
 *
 * Digits only, separated — "12 34 56" — are read as RGB numbers; with a "#"
 * ("#12 34 56") they are hex.
 */

export type ColorTextProblem = "empty" | "format" | "range" | "transparent";

export type ColorTextResult = { ok: true; hex: string } | { ok: false; problem: ColorTextProblem };

const fail = (problem: ColorTextProblem): ColorTextResult => ({ ok: false, problem });

const hex2 = (n: number) => Math.round(n).toString(16).padStart(2, "0");

/** A plain number: "29", "29.5", ".5", "+29". (No exponents, no hex.) */
const NUMBER = /^[+]?(\d+(\.\d*)?|\.\d+)$/;
const PERCENT = /^[+]?(\d+(\.\d*)?|\.\d+)%$/;

/**
 * One colour channel, 0–255: a number up to 255, or a percentage up to
 * 100%. Null when it is no number; NaN when it is one but out of range.
 */
const channel = (token: string): number | null => {
  const t = token.trim();
  if (/^-/.test(t) && (NUMBER.test(t.slice(1)) || PERCENT.test(t.slice(1)))) return Number.NaN;
  if (PERCENT.test(t)) {
    const p = parseFloat(t);
    return p <= 100 ? (p / 100) * 255 : Number.NaN;
  }
  if (NUMBER.test(t)) {
    const n = parseFloat(t);
    return n <= 255 ? n : Number.NaN;
  }
  return null;
};

/** An alpha, 0–1 or 0%–100%: whether it is fully opaque. Null when it is no alpha at all. */
const opaque = (token: string): boolean | null => {
  const t = token.trim();
  if (PERCENT.test(t)) {
    const p = parseFloat(t);
    return p > 100 ? null : p === 100;
  }
  if (NUMBER.test(t)) {
    const a = parseFloat(t);
    return a > 1 ? null : a === 1;
  }
  return null;
};

/** Three channels (and perhaps an alpha) as a colour. */
const fromChannels = (tokens: string[], alpha?: string): ColorTextResult => {
  if (tokens.length !== 3) return fail("format");
  const values = tokens.map(channel);
  if (values.some((v) => v === null)) return fail("format");
  if (alpha !== undefined) {
    const solid = opaque(alpha);
    if (solid === null) return fail("format");
    if (!solid) return fail("transparent");
  }
  if (values.some((v) => Number.isNaN(v))) return fail("range");
  return { ok: true, hex: `#${(values as number[]).map(hex2).join("")}` };
};

/** The inside of rgb(…): "29, 78, 216", "29, 78, 216, 0.5", "29 78 216", "29 78 216 / 50%". */
const rgbArguments = (inside: string): ColorTextResult => {
  const t = inside.trim();
  if (t.includes(",")) {
    const parts = t.split(",").map((p) => p.trim());
    if (parts.some((p) => p === "")) return fail("format");
    if (parts.length === 4) return fromChannels(parts.slice(0, 3), parts[3]);
    return fromChannels(parts);
  }
  const [colour, alpha, ...more] = t.split("/");
  if (more.length) return fail("format");
  const parts = colour.trim().split(/\s+/).filter(Boolean);
  return fromChannels(parts, alpha);
};

/** Hex digits (spaces already gone): 3, 6 or 8 of them. */
const fromHex = (digits: string): ColorTextResult => {
  if (!/^[0-9a-f]+$/i.test(digits)) return fail("format");
  let d = digits.toLowerCase();
  if (d.length === 3) d = d.replace(/./g, "$&$&");
  if (d.length === 8) {
    if (d.slice(6) !== "ff") return fail("transparent");
    d = d.slice(0, 6);
  }
  return d.length === 6 ? { ok: true, hex: `#${d}` } : fail("format");
};

export const parseColorText = (text: string): ColorTextResult => {
  let t = text.trim();
  // As code copies it: "#1d4ed8", '#1d4ed8', `#1d4ed8`, #1d4ed8;
  t = t.replace(/;+$/, "").trim();
  const quoted = /^(["'`])(.*)\1$/s.exec(t);
  if (quoted) t = quoted[2].trim();
  if (!t) return fail("empty");

  const rgb = /^rgba?\s*\((.*)\)$/is.exec(t);
  if (rgb) return rgbArguments(rgb[1]);

  // Three numbers on their own: "29, 78, 216", "29 78 216", "(29, 78, 216)".
  const bare = /^\(?\s*([^()]*?)\s*\)?$/.exec(t)?.[1] ?? t;
  const numbers = bare.split(/\s*,\s*|\s+/);
  if (numbers.length >= 2 && numbers.every((p) => channel(p) !== null)) {
    if (numbers.length === 3) return fromChannels(numbers);
    // A fourth number is an alpha only when it is written with a comma: "29, 78, 216, 1".
    if (numbers.length === 4 && bare.includes(",")) return fromChannels(numbers.slice(0, 3), numbers[3]);
    // Two numbers, or five, or four with only spaces: numbers, but no colour.
    return fail("format");
  }

  // Hex: one "#" (or "0x") at most, then digits; spaces anywhere are stray.
  const squeezed = t.replace(/\s+/g, "");
  const digits = squeezed.replace(/^(#|0x)/i, "");
  return fromHex(digits);
};
