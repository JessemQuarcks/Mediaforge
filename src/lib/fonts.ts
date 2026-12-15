import { tr } from "../i18n";
/**
 * Font stacks offered in the inspector. These are deliberately limited to
 * families that ship with Windows/macOS so a design prints the same way it
 * previews, without a webfont round-trip.
 */
export interface FontOption {
  label: string;
  value: string;
}

export const FONT_OPTIONS: FontOption[] = [
  { get label() { return tr("fonts.arialHelvetica"); }, value: "Arial, Helvetica, sans-serif" },
  { get label() { return tr("fonts.segoeUi"); }, value: "'Segoe UI', Tahoma, sans-serif" },
  { get label() { return tr("fonts.verdana"); }, value: "Verdana, Geneva, sans-serif" },
  { get label() { return tr("fonts.tahoma"); }, value: "Tahoma, Verdana, sans-serif" },
  { get label() { return tr("fonts.trebuchetMs"); }, value: "'Trebuchet MS', Tahoma, sans-serif" },
  { get label() { return tr("fonts.calibri"); }, value: "Calibri, 'Segoe UI', sans-serif" },
  { get label() { return tr("fonts.impactCondensed"); }, value: "Impact, 'Arial Narrow Bold', sans-serif" },
  { get label() { return tr("fonts.georgiaSerif"); }, value: "Georgia, 'Times New Roman', serif" },
  { get label() { return tr("fonts.timesNewRomanSerif"); }, value: "'Times New Roman', Times, serif" },
  { get label() { return tr("fonts.garamondSerif"); }, value: "Garamond, Georgia, serif" },
  { get label() { return tr("fonts.palatinoSerif"); }, value: "'Palatino Linotype', Palatino, serif" },
  { get label() { return tr("fonts.courierNewMono"); }, value: "'Courier New', Courier, monospace" },
  { get label() { return tr("fonts.consolasMono"); }, value: "Consolas, 'Courier New', monospace" },
  { get label() { return tr("fonts.brushScriptHandwriting"); }, value: "'Brush Script MT', 'Segoe Script', cursive" },
  { get label() { return tr("fonts.segoeScriptHandwriting"); }, value: "'Segoe Script', 'Brush Script MT', cursive" },
];

export const FONT_WEIGHTS = [
  { get label() { return tr("fonts.n300Light"); }, value: 300 },
  { get label() { return tr("fonts.n400Regular"); }, value: 400 },
  { get label() { return tr("fonts.n500Medium"); }, value: 500 },
  { get label() { return tr("fonts.n600Semibold"); }, value: 600 },
  { get label() { return tr("fonts.n700Bold"); }, value: 700 },
  { get label() { return tr("fonts.n800Extrabold"); }, value: 800 },
  { get label() { return tr("fonts.n900Black"); }, value: 900 },
];
