/**
 * Whether two sets of settings are the same: what a "Reset to defaults"
 * button asks before it has anything to do (see ResetToDefaults.tsx).
 *
 * Compared by what the settings hold, not by which object holds them:
 * - a key that is unset and a key set to `undefined` are the same;
 * - arrays are the same when every item is, in order;
 * - numbers are the same within a rounding hair (0.1 + 0.2 is 0.3), and
 *   0 is -0;
 * - keys named in `ignore` are passed over at every depth — what isn't a
 *   setting at all: a random seed (the grain of a noise filter, which a
 *   reset keeps), an id made fresh each time defaults are built.
 */
const EPSILON = 1e-9;

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);

export const sameSettings = (a: unknown, b: unknown, ignore: readonly string[] = []): boolean => {
  if (a === b) return true;
  if (typeof a === "number" && typeof b === "number") {
    if (Number.isNaN(a) && Number.isNaN(b)) return true;
    return Math.abs(a - b) <= EPSILON * Math.max(1, Math.abs(a), Math.abs(b));
  }
  if (Array.isArray(a) || Array.isArray(b)) {
    if (!Array.isArray(a) || !Array.isArray(b) || a.length !== b.length) return false;
    return a.every((item, i) => sameSettings(item, b[i], ignore));
  }
  if (ArrayBuffer.isView(a) || ArrayBuffer.isView(b)) {
    if (!ArrayBuffer.isView(a) || !ArrayBuffer.isView(b)) return false;
    const x = a as unknown as ArrayLike<number>;
    const y = b as unknown as ArrayLike<number>;
    if (x.length !== y.length) return false;
    for (let i = 0; i < x.length; i += 1) if (x[i] !== y[i]) return false;
    return true;
  }
  if (!isRecord(a) || !isRecord(b)) return false;
  const keys = new Set([...Object.keys(a), ...Object.keys(b)]);
  for (const key of keys) {
    if (ignore.includes(key)) continue;
    if (!sameSettings(a[key], b[key], ignore)) return false;
  }
  return true;
};
