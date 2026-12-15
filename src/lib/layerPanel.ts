import type { CSSProperties } from "react";
import type { LayerColorTag } from "../types";
import type { ThumbBackground } from "./workspace";
import { tr } from "../i18n";

/** Colour labels, as swatches. Shared by the rows and the menus that set them. */
export const COLOR_TAGS: { tag: LayerColorTag; label: string; color: string }[] = [
  { tag: "red", get label() { return tr("common.red"); }, color: "#e5484d" },
  { tag: "orange", get label() { return tr("common.orange"); }, color: "#f08c2e" },
  { tag: "yellow", get label() { return tr("common.yellow"); }, color: "#e2c22f" },
  { tag: "green", get label() { return tr("common.green"); }, color: "#46a758" },
  { tag: "blue", get label() { return tr("common.blue"); }, color: "#3e8ef0" },
  { tag: "violet", get label() { return tr("common.violet"); }, color: "#8e62d9" },
  { tag: "gray", get label() { return tr("common.gray"); }, color: "#8b939e" },
];

export const colorTagHex = (tag: LayerColorTag | undefined): string | undefined =>
  COLOR_TAGS.find((c) => c.tag === tag)?.color;

/** What sits behind a thumbnail's transparent parts. */
export const thumbBackdrop = (background: ThumbBackground, custom: string): { className: string; style: CSSProperties } =>
  background === "checker"
    ? { className: "thumb-checker", style: {} }
    : { className: "", style: { backgroundColor: background === "light" ? "#ffffff" : background === "dark" ? "#16181c" : custom } };
