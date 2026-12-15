/**
 * Numbers and dates as the language on screen writes them.
 *
 * A number in the editor is a measurement more often than a quantity, so by
 * default it is written as the code has it — no thousands separators, no
 * rounding beyond what is asked — with the locale's decimal mark: 12.5 in
 * English, 12,5 in German. Reading a number a person typed takes either
 * mark, and that locale's way of grouping thousands.
 */
import { getFormatLocale } from "./index";

interface Marks {
  decimal: string;
  group: string;
}

let marksFor: { locale: string; marks: Marks } | null = null;
const marks = (): Marks => {
  const locale = getFormatLocale();
  if (marksFor?.locale !== locale) {
    const parts = new Intl.NumberFormat(locale, { useGrouping: true }).formatToParts(12345.6);
    marksFor = {
      locale,
      marks: { decimal: parts.find((p) => p.type === "decimal")?.value ?? ".", group: parts.find((p) => p.type === "group")?.value ?? "," },
    };
  }
  return marksFor.marks;
};

/** The locale's decimal mark: "." or ",". */
export const decimalMark = (): string => marks().decimal;

/** A number as the code has it (`String(n)`), with the locale's decimal mark. */
export const numberText = (n: number): string => {
  const text = String(n);
  const { decimal } = marks();
  return decimal === "." ? text : text.replace(".", decimal);
};

/** A number to exactly `digits` decimal places (as `toFixed`), with the locale's decimal mark. */
export const fixed = (n: number, digits: number): string => {
  const text = n.toFixed(digits);
  const { decimal } = marks();
  return decimal === "." ? text : text.replace(".", decimal);
};

/** A number rounded to at most `digits` decimal places, with the locale's decimal mark: 12.50 is "12.5". */
export const formatNumber = (n: number, digits = 3): string => {
  const factor = 10 ** digits;
  return numberText(Math.round(n * factor) / factor);
};

const counters = new Map<string, Intl.NumberFormat>();
/** A quantity, with the locale's thousands separators: 12,345 or 12.345. */
export const formatCount = (n: number): string => {
  const locale = getFormatLocale();
  let format = counters.get(locale);
  if (!format) counters.set(locale, (format = new Intl.NumberFormat(locale, { maximumFractionDigits: 0 })));
  return format.format(n);
};

/**
 * The number a person typed, or NaN. Either decimal mark is taken. Where the
 * locale writes a comma for the decimal, "1.234,5" is 1234.5 and a lone
 * "1.234" is one thousand two hundred and thirty-four (as a spreadsheet in
 * that locale reads it) while "1.5" is one and a half; where it writes a
 * point, "1,234.5" is 1234.5 and a comma anywhere else is not a number.
 */
export const parseNumber = (text: string): number => {
  let s = text.trim().replace(/[\s\u00a0\u202f’']/g, "").replace(/^[−–]/, "-");
  if (s === "") return Number.NaN;
  const { decimal } = marks();
  if (decimal === ",") {
    if (s.includes(",")) s = s.replace(/\./g, "").replace(",", ".");
    else if (/^-?\d{1,3}(\.\d{3})+$/.test(s)) s = s.replace(/\./g, "");
  } else if (/^-?\d{1,3}(,\d{3})+(\.\d*)?$/.test(s)) s = s.replace(/,/g, "");
  return /^-?(\d+\.?\d*|\.\d+)(e[+-]?\d+)?$/i.test(s) ? Number(s) : Number.NaN;
};

const dates = new Map<string, Intl.DateTimeFormat>();
const dateFormat = (options: Intl.DateTimeFormatOptions): Intl.DateTimeFormat => {
  const key = `${getFormatLocale()}|${JSON.stringify(options)}`;
  let format = dates.get(key);
  if (!format) dates.set(key, (format = new Intl.DateTimeFormat(getFormatLocale(), options)));
  return format;
};

/** A time of day: "14:32" (or "2:32 PM" where the locale keeps a 12-hour clock), with seconds if asked. */
export const formatTime = (at: number | Date, { seconds = false } = {}): string =>
  dateFormat({ hour: "2-digit", minute: "2-digit", ...(seconds ? { second: "2-digit" } : {}) }).format(at);

/** A date: "15 Dec" / "15. Dez.", with the year if asked. */
export const formatDate = (at: number | Date, { year = false } = {}): string =>
  dateFormat({ day: "numeric", month: "short", ...(year ? { year: "numeric" } : {}) }).format(at);
