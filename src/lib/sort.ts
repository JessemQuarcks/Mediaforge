/**
 * Strings in code-unit order: what `Array.prototype.sort()` does with no
 * compare function, said out loud. For keys and signatures that only need a
 * fixed, locale-independent order (not for lists people read).
 */
export const byCodeUnit = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);
