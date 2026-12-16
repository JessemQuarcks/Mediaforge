/**
 * The tour: a few spotlights on the main areas of the editor, in the order
 * a label is made — pick a tool, set it up, draw on the canvas, arrange the
 * layers, print the run. Each step names the element it lights up; a step
 * whose element isn't on screen (the tool strip hidden, say) is passed over.
 *
 * Keys in the text come from the keymap, so a step says the key the user
 * actually has.
 */
import { tr } from "../../i18n";
import type { Keymap } from "../shortcuts";
import { shortcutLabel, toolShortcut } from "../shortcuts";
import type { PanelId } from "../workspace";

export type TourStepId = "welcome" | "toolbar" | "options" | "canvas" | "layers" | "print" | "help";

export interface TourStep {
  id: TourStepId;
  /** The element lit up; none centres the callout over the editor. */
  target?: string;
  /** A panel the step is about: brought into view first, and put back after the tour. */
  panel?: PanelId;
  title: string;
  body: string;
}

export const TOUR_TARGETS: Record<Exclude<TourStepId, "welcome">, string> = {
  toolbar: '[data-tour="toolbar"]',
  options: '[data-tour="options"]',
  canvas: '[data-tour="canvas"]',
  layers: '[data-panel="layers"]',
  print: '[data-panel="print"]',
  help: '[data-menu="help"]',
};

const keyOr = (key: string | undefined, fallback: string) => key ?? fallback;

/** The steps, in the language and with the keys on screen now. */
export const tourSteps = (keymap: Keymap): TourStep[] => {
  const none = tr("help.tour.noKey");
  return [
    { id: "welcome", title: tr("help.tour.welcomeTitle"), body: tr("help.tour.welcomeBody") },
    {
      id: "toolbar",
      target: TOUR_TARGETS.toolbar,
      title: tr("help.tour.toolbarTitle"),
      body: tr("help.tour.toolbarBody", {
        move: keyOr(toolShortcut("move", keymap), none),
        text: keyOr(toolShortcut("text", keymap), none),
        number: keyOr(toolShortcut("number", keymap), none),
      }),
    },
    { id: "options", target: TOUR_TARGETS.options, title: tr("help.tour.optionsTitle"), body: tr("help.tour.optionsBody") },
    {
      id: "canvas",
      target: TOUR_TARGETS.canvas,
      title: tr("help.tour.canvasTitle"),
      body: tr("help.tour.canvasBody", { fit: keyOr(shortcutLabel("view.fit", keymap), none) }),
    },
    { id: "layers", target: TOUR_TARGETS.layers, panel: "layers", title: tr("help.tour.layersTitle"), body: tr("help.tour.layersBody") },
    {
      id: "print",
      target: TOUR_TARGETS.print,
      panel: "print",
      title: tr("help.tour.printTitle"),
      body: tr("help.tour.printBody", { print: keyOr(shortcutLabel("file.print", keymap), none) }),
    },
    {
      id: "help",
      target: TOUR_TARGETS.help,
      title: tr("help.tour.helpTitle"),
      body: tr("help.tour.helpBody", { index: keyOr(shortcutLabel("help.index", keymap), none) }),
    },
  ];
};
