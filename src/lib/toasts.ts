/**
 * Toasts: the short messages that say how something went — an export that
 * saved, a batch that finished, an AI tool that failed — stacked in a corner
 * of the window and gone again after a few seconds (see components/Toasts.tsx).
 *
 * This is the list itself, with nothing of React in it: what joins it, what
 * is pushed out, and how long each one stays.
 */

/** success: it worked · error: it didn't · info: something worth knowing. */
export type ToastTone = "success" | "error" | "info";

export interface Toast {
  id: number;
  tone: ToastTone;
  message: string;
  /** Goes up each time the same message is sent again while it shows: its time starts over. */
  renewed: number;
}

/** The most shown at once; with more, the oldest make room. */
export const TOAST_LIMIT = 4;

const BASE_MS: Record<ToastTone, number> = { success: 4000, info: 4000, error: 7000 };
/** A long message gets longer to be read: this much for every character past the first sixty… */
const MS_PER_EXTRA_CHARACTER = 40;
const UNHURRIED_LENGTH = 60;
/** …up to this much on top. */
const MOST_EXTRA_MS = 4000;

/** How long a toast stays before it leaves on its own. An error stays longer: it is the one that must not be missed. */
export const toastDuration = (tone: ToastTone, message = ""): number =>
  BASE_MS[tone] + Math.min(MOST_EXTRA_MS, Math.max(0, message.length - UNHURRIED_LENGTH) * MS_PER_EXTRA_CHARACTER);

/**
 * The list with one more toast, newest last.
 *
 * The same message in the same tone, sent again while it still shows, is not
 * stacked a second time: the one there starts its time over. Past the limit
 * the oldest leave — an error only when nothing but errors are left to go.
 */
export const pushToast = (list: readonly Toast[], id: number, tone: ToastTone, message: string): Toast[] => {
  const again = list.find((t) => t.tone === tone && t.message === message);
  if (again) return list.map((t) => (t === again ? { ...t, renewed: t.renewed + 1 } : t));
  const next = [...list, { id, tone, message, renewed: 0 }];
  while (next.length > TOAST_LIMIT) {
    const spare = next.findIndex((t, i) => t.tone !== "error" && i < next.length - 1);
    next.splice(spare === -1 ? 0 : spare, 1);
  }
  return next;
};

export const dropToast = (list: readonly Toast[], id: number): Toast[] => list.filter((t) => t.id !== id);
