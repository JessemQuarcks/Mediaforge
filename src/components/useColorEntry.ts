import { useState } from "react";
import type { ClipboardEvent, FormEvent, KeyboardEvent } from "react";
import { parseColorText, type ColorTextProblem } from "../lib/color/colorText";
import { ENTRY_DIRTY_ATTR } from "./useNumberEntry";
import { tr } from "../i18n";

/**
 * A colour typed into a text field (lib/color/colorText.ts reads it): kept
 * as a draft while it's typed, and only ever handed on as a plain
 * "#rrggbb" — never half-typed, never garbage.
 *
 * - Typing changes nothing yet; the swatch previews the colour as soon as
 *   the text makes one, and the tooltip says what Enter will set.
 * - Enter, or leaving the field, sets it. What isn't a colour is turned
 *   away, with the reason, and the colour stays as it was: after Enter the
 *   text stays to be put right; after leaving, it goes back.
 * - A whole colour pasted in is set at once.
 * - Esc puts the text back (and, while there is typing to undo, keeps a
 *   dialog from closing).
 */

const SHOWN_CHARS = 24;
/** The example of an RGB colour the messages give (code, so not translated). */
export const RGB_EXAMPLE = "rgb(29, 78, 216)"; // i18n-ignore

/** Why a colour was turned away, in a sentence. */
export const colorProblemText = (problem: Exclude<ColorTextProblem, "empty">, text: string): string => {
  if (problem === "range") return tr("controls.colourOutOfRange");
  if (problem === "transparent") return tr("controls.colourSeeThrough");
  const t = text.trim();
  return tr("controls.colourNotAColour", { text: t.length > SHOWN_CHARS ? `${t.slice(0, SHOWN_CHARS - 1)}…` : t, rgb: RGB_EXAMPLE });
};

const plainHex = (value: string) => (/^#[0-9a-f]{6}$/i.test(value) ? value.toLowerCase() : null);

export const useColorEntry = ({ value, onChange }: { value: string; onChange: (hex: string) => void }) => {
  /** The text as typed, while it differs from the colour; null when the field shows the colour. */
  const [draft, setDraft] = useState<string | null>(null);
  /** Why the last try was turned away, and what was tried, until the field is next edited. */
  const [problem, setProblem] = useState<{ problem: Exclude<ColorTextProblem, "empty">; text: string } | null>(null);

  const parsed = draft === null ? null : parseColorText(draft);
  /** The colour the draft makes, when it makes one. */
  const pending = parsed?.ok ? parsed.hex : null;

  const set = (hex: string) => {
    if (hex !== value.toLowerCase()) onChange(hex);
    setDraft(null);
    setProblem(null);
  };

  /** Set what was typed; false when it was turned away. */
  const commit = (): boolean => {
    if (draft === null) return true;
    if (draft === value) {
      setDraft(null);
      return true;
    }
    const r = parseColorText(draft);
    if (r.ok) {
      set(r.hex);
      return true;
    }
    // Emptied: nothing was meant, so the colour simply stays.
    if (r.problem === "empty") {
      setDraft(null);
      setProblem(null);
      return true;
    }
    setProblem({ problem: r.problem, text: draft });
    return false;
  };

  const revert = () => {
    setDraft(null);
    setProblem(null);
  };

  const message = problem ? colorProblemText(problem.problem, problem.text) : null;

  return {
    /** The colour for the swatch: what the draft makes, or the colour itself (black when that isn't one). */
    swatch: pending ?? plainHex(value) ?? "#000000",
    /** Set from the swatch's own picker. */
    pick: (hex: string) => set(hex.toLowerCase()),
    /** What Enter would set, while the draft makes a colour other than the one shown. */
    pending: pending && pending !== value.toLowerCase() ? pending : null,
    /** Why the last try was turned away. */
    message,
    editing: draft !== null,
    inputProps: {
      value: draft ?? value,
      "aria-invalid": problem !== null && draft !== null ? true : undefined,
      ...(draft !== null ? { [ENTRY_DIRTY_ATTR]: "" } : {}),
      onChange: (e: FormEvent<HTMLInputElement>) => {
        setDraft(e.currentTarget.value);
        setProblem(null);
      },
      onKeyDown: (e: KeyboardEvent<HTMLInputElement>) => {
        if (e.key === "Enter") {
          e.preventDefault();
          commit();
        } else if (e.key === "Escape" && draft !== null) {
          e.preventDefault();
          e.stopPropagation();
          revert();
        }
      },
      onBlur: () => {
        // Turned away: the colour stays, and so does the reason; the text goes back to it.
        if (!commit()) setDraft(null);
      },
      onPaste: (e: ClipboardEvent<HTMLInputElement>) => {
        const pasted = e.clipboardData.getData("text");
        const input = e.currentTarget;
        const start = input.selectionStart ?? input.value.length;
        const end = input.selectionEnd ?? input.value.length;
        const next = input.value.slice(0, start) + pasted + input.value.slice(end);
        const r = parseColorText(next);
        // A whole colour, pasted: set it now. Anything else is typing like any other.
        if (r.ok) {
          e.preventDefault();
          set(r.hex);
        }
      },
    },
  };
};
