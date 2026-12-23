import { createContext, useContext } from "react";
import type { TextStyle, TextStyles } from "../types";
import type { StyleKey, StyleKind, TypeLayer } from "../lib/type/styles";
import { basedOnChain } from "../lib/type/styles";

/**
 * What the Character and Paragraph controls need to offer styles: the
 * document's styles, the type layers being edited, and what to do with
 * them. The editor provides it; the Style Options dialog (which edits a
 * style rather than layers) provides none, and the pickers don't show.
 */
export interface TypeStylesApi {
  styles: TextStyles;
  /** The selected type layers. None: the Type tool's defaults are being edited, and styles are not offered. */
  layers: TypeLayer[];
  /** The settings where the selected layers differ from their styles: those of the character style, and those the paragraph style alone defines. */
  overrides: Record<StyleKind, StyleKey[]>;
  apply: (kind: StyleKind, id: string | null) => void;
  clearOverrides: () => void;
  /** A new style, from the first selected layer, applied to the selection. */
  newFromSelection: (kind: StyleKind) => void;
  /** Open a style's options. */
  edit: (kind: StyleKind, id: string) => void;
  /** The style made to match the first selected layer. */
  redefine: (kind: StyleKind, id: string) => void;
  /** Window ▸ Styles. */
  showPanel: () => void;
}

export const TypeStylesContext = createContext<TypeStylesApi | null>(null);

export const useTypeStyles = () => useContext(TypeStylesContext);

/** The value the pickers show for layers in different styles, and for none. */
export const MIXED = "\u0000mixed";
export const NONE = "";

/** The style every selected layer is in, "" for none, or MIXED when they differ. */
export const commonStyle = (layers: readonly TypeLayer[], kind: StyleKind): string => {
  const ids = new Set(layers.map((l) => (kind === "paragraph" ? l.paragraphStyle : l.characterStyle) ?? NONE));
  return ids.size === 1 ? [...ids][0] : MIXED;
};

/** A style's name as a list shows it: indented under the style it is based on. */
export const styleLabel = (styles: TextStyles, kind: StyleKind, style: TextStyle): string => {
  const depth = kind === "paragraph" ? basedOnChain(styles, style.id).length - 1 : 0;
  return `${" ".repeat(Math.min(depth, 4))}${style.name}`;
};

