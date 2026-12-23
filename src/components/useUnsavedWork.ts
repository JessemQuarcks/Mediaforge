import { useEffect, useRef } from "react";
import { watchUnsaved, type UnsavedCheck } from "../lib/unsavedWork";

/**
 * Report what this part of the editor holds that leaving would lose
 * (lib/unsavedWork.ts). `check` is asked only when a tab closes or the page
 * goes away, never on render — so it may read the latest state freely, and
 * returns null while there is nothing at risk.
 */
export const useUnsavedWork = (check: UnsavedCheck): void => {
  const box = useRef(check);
  box.current = check;
  useEffect(() => watchUnsaved(box), []);
};
