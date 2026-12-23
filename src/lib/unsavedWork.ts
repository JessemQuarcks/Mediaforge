/**
 * Unsaved work: what closing a tab, reloading or closing the window would
 * actually lose — asked at that moment, so nothing is asked when nothing is
 * at risk.
 *
 * The editor keeps almost everything on its own: every change is written to
 * this browser within a moment (lib/useDesigns.ts), and a closed tab's design
 * stays in the library. What is left at risk is what lives only in memory:
 * an edit still in progress and not yet applied (a Free Transform, a crop,
 * strokes in Liquify), changes the browser refused to store, edits to a shared
 * project not yet delivered. Each part of the editor that holds such a thing
 * registers a check here (components/useUnsavedWork.ts), and the two ways out
 * — a tab's ×, the page going away — ask the checks before they go.
 */

export interface UnsavedWork {
  /** What would be lost, in a few words, as the person would put it. */
  what: string;
  /**
   * The document it belongs to (lib/artboards.ts `documentKey`): closing that
   * document's tab throws it away. Null: it belongs to the whole editor, and
   * only leaving the page loses it.
   */
  document: string | null;
}

export type UnsavedCheck = () => UnsavedWork | null;

/** Held as a box, so a component can swap in its latest check each render without registering again. */
const checks = new Set<{ current: UnsavedCheck }>();

/** Ask `check` from now on, whenever something wants to know; the function returned stops it. */
export const watchUnsaved = (check: { current: UnsavedCheck }): (() => void) => {
  checks.add(check);
  return () => {
    checks.delete(check);
  };
};

/** Everything leaving the page would lose now. A check that throws counts as nothing at risk: a broken check must not trap anyone on the page. */
export const unsavedWork = (): UnsavedWork[] => {
  const found: UnsavedWork[] = [];
  for (const check of checks) {
    try {
      const work = check.current();
      if (work) found.push(work);
    } catch {
      // (See above.)
    }
  }
  return found;
};

/** What closing one document's tab would lose. */
export const unsavedWorkIn = (document: string): UnsavedWork[] => unsavedWork().filter((w) => w.document === document);

/**
 * For `beforeunload`: with something at risk, ask the browser to confirm
 * leaving. (Browsers show their own wording — "Leave site? Changes you made
 * may not be saved" — and ignore any text a page offers.)
 */
export const guardUnload = (event: BeforeUnloadEvent): void => {
  if (!unsavedWork().length) return;
  event.preventDefault();
  // Older browsers want returnValue set as well.
  event.returnValue = "";
};
