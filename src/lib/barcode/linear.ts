/**
 * The linear symbologies: Code 128 and EAN-13. Each turns a value into a
 * row of modules (1 = bar, 0 = space), all one module wide. Pure.
 */

export interface LinearCode {
  /** One entry per module, left to right: 1 = bar. */
  modules: Uint8Array;
  /** What to print under the bars. */
  text: string;
  /**
   * EAN-13: which modules are guard bars (start, centre, end), drawn a
   * little longer than the rest, with the digits set between them.
   */
  guards?: Uint8Array;
}

export type Encoded<T> = { ok: true; code: T } | { ok: false; error: string };

/* -------------------------------------------------------------------------
 * Code 128
 * ---------------------------------------------------------------------- */

/** Bar and space widths of each symbol value: 0–102 data, 103–105 the starts, 106 the stop. */
// prettier-ignore
export const CODE128_PATTERNS = [
  "212222", "222122", "222221", "121223", "121322", "131222", "122213", "122312", "132212", "221213",
  "221312", "231212", "112232", "122132", "122231", "113222", "123122", "123221", "223211", "221132",
  "221231", "213212", "223112", "312131", "311222", "321122", "321221", "312212", "322112", "322211",
  "212123", "212321", "232121", "111323", "131123", "131321", "112313", "132113", "132311", "211313",
  "231113", "231311", "112133", "112331", "132131", "113123", "113321", "133121", "313121", "211331",
  "231131", "213113", "213311", "213131", "311123", "311321", "331121", "312113", "312311", "332111",
  "314111", "221411", "431111", "111224", "111422", "121124", "121421", "141122", "141221", "112214",
  "112412", "122114", "122411", "142112", "142211", "241211", "221114", "413111", "241112", "134111",
  "111242", "121142", "121241", "114212", "124112", "124211", "411212", "421112", "421211", "212141",
  "214121", "412121", "111143", "111341", "131141", "114113", "114311", "411113", "411311", "113141",
  "114131", "311141", "411131", "211412", "211214", "211232", "2331112",
];

const START_B = 104;
const START_C = 105;
const TO_B = 100;
const TO_C = 99;
const STOP = 106;

export const CODE128_MAX_LENGTH = 80;

const digitsAt = (s: string, from: number): number => {
  let n = 0;
  while (from + n < s.length && s[from + n] >= "0" && s[from + n] <= "9") n += 1;
  return n;
};

/**
 * The symbol values for `text`: code set B (printable ASCII), switching to
 * the denser set C (digit pairs) for runs of digits long enough to pay for
 * the switch — four at either end, six in the middle. Null when a character
 * can't be encoded.
 */
export const code128Values = (text: string): number[] | null => {
  for (const ch of text) {
    const c = ch.charCodeAt(0);
    if (ch.length !== 1 || c < 32 || c > 126) return null;
  }
  const out: number[] = [];
  let i = 0;
  let inC = false;
  const lead = digitsAt(text, 0);
  if ((lead === text.length && lead >= 2 && lead % 2 === 0) || lead >= 4) {
    out.push(START_C);
    inC = true;
  } else out.push(START_B);
  while (i < text.length) {
    if (inC) {
      if (digitsAt(text, i) >= 2) {
        out.push(Number(text.slice(i, i + 2)));
        i += 2;
      } else {
        out.push(TO_B);
        inC = false;
      }
      continue;
    }
    const run = digitsAt(text, i);
    const toEnd = i + run === text.length;
    if (run >= 6 || (toEnd && run >= 4)) {
      // An odd run leaves its first digit in set B, so the pairs come out even.
      if (run % 2) {
        out.push(text.charCodeAt(i) - 32);
        i += 1;
      }
      out.push(TO_C);
      inC = true;
      continue;
    }
    out.push(text.charCodeAt(i) - 32);
    i += 1;
  }
  return out;
};

const modulesOf = (patterns: string[]): Uint8Array => {
  const total = patterns.reduce((n, p) => n + [...p].reduce((s, d) => s + Number(d), 0), 0);
  const out = new Uint8Array(total);
  let at = 0;
  for (const p of patterns) {
    [...p].forEach((d, k) => {
      const w = Number(d);
      // Widths alternate bar, space, bar…
      if (k % 2 === 0) out.fill(1, at, at + w);
      at += w;
    });
  }
  return out;
};

export const encodeCode128 = (text: string): Encoded<LinearCode> => {
  if (text === "") return { ok: false, error: "Nothing to encode: the value is empty." };
  if (text.length > CODE128_MAX_LENGTH) return { ok: false, error: `Code 128 here holds up to ${CODE128_MAX_LENGTH} characters; this value has ${text.length}.` };
  const values = code128Values(text);
  if (!values) {
    const bad = [...text].find((ch) => ch.length !== 1 || ch.charCodeAt(0) < 32 || ch.charCodeAt(0) > 126) as string;
    const name = bad === "\n" || bad === "\r" ? "a line break" : bad === "\t" ? "a tab" : `“${bad}”`;
    return { ok: false, error: `Code 128 here holds plain ASCII letters, digits and punctuation: it can't encode ${name}.` };
  }
  const check = values.reduce((sum, v, i) => sum + v * Math.max(i, 1), 0) % 103;
  return { ok: true, code: { modules: modulesOf([...values, check, STOP].map((v) => CODE128_PATTERNS[v])), text } };
};

/* -------------------------------------------------------------------------
 * EAN-13
 * ---------------------------------------------------------------------- */

const EAN_L = ["0001101", "0011001", "0010011", "0111101", "0100011", "0110001", "0101111", "0111011", "0110111", "0001011"];
const complement = (s: string) => [...s].map((c) => (c === "1" ? "0" : "1")).join("");
const EAN_R = EAN_L.map(complement);
const EAN_G = EAN_R.map((s) => [...s].reverse().join(""));
/** Which of the left six digits use the G patterns, by the first digit. */
const EAN_PARITY = ["LLLLLL", "LLGLGG", "LLGGLG", "LLGGGL", "LGLLGG", "LGGLLG", "LGGGLL", "LGLGLG", "LGLGGL", "LGGLGL"];

/** The check digit for the first twelve digits. */
export const ean13CheckDigit = (twelve: string): number => {
  let sum = 0;
  for (let i = 0; i < 12; i += 1) sum += Number(twelve[i]) * (i % 2 ? 3 : 1);
  return (10 - (sum % 10)) % 10;
};

/**
 * EAN-13 from twelve digits (the check digit is worked out) or thirteen
 * (it is checked). Anything else is an error: a number is never padded or
 * cut to fit, since that would print a different number from the one given.
 */
export const encodeEan13 = (text: string): Encoded<LinearCode> => {
  const value = text.trim();
  if (value === "") return { ok: false, error: "Nothing to encode: the value is empty." };
  if (!/^\d+$/.test(value)) return { ok: false, error: "EAN-13 holds digits only." };
  if (value.length !== 12 && value.length !== 13) {
    return { ok: false, error: `EAN-13 needs 12 digits (the 13th, the check digit, is worked out) or all 13; this value has ${value.length}.` };
  }
  const check = ean13CheckDigit(value);
  if (value.length === 13 && Number(value[12]) !== check) {
    return { ok: false, error: `The last digit of an EAN-13 is a check digit: for ${value.slice(0, 12)} it must be ${check}, not ${value[12]}.` };
  }
  const digits = value.slice(0, 12) + check;
  const parity = EAN_PARITY[Number(digits[0])];
  let bits = "101";
  for (let i = 1; i <= 6; i += 1) bits += (parity[i - 1] === "L" ? EAN_L : EAN_G)[Number(digits[i])];
  bits += "01010";
  for (let i = 7; i <= 12; i += 1) bits += EAN_R[Number(digits[i])];
  bits += "101";
  const modules = Uint8Array.from(bits, (c) => Number(c));
  const guards = new Uint8Array(modules.length);
  guards.fill(1, 0, 3);
  guards.fill(1, 45, 50);
  guards.fill(1, 92, 95);
  return { ok: true, code: { modules, text: digits, guards } };
};
