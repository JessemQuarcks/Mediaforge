/**
 * What every edit to a design is followed by: point text refitted to its
 * words, preset warps made again for boxes that changed shape, then auto
 * layout frames laid out round whatever changed. Anything
 * that changes a design — the editor, a script, an action being played, an
 * edit carried over from a linked layer — goes through here, so a layout
 * can't be left stale by the route an edit took.
 */
import type { LabelDesign } from "../types";
import { fitPointText } from "./textLayout";
import { refitWarps } from "./warpText";
import { reflowFrames } from "./autoLayout/engine";
import { domMeasurer } from "./autoLayout/measure";

export const settleDesign = (prev: LabelDesign, next: LabelDesign): LabelDesign => reflowFrames(prev, refitWarps(prev, fitPointText(prev, next)), domMeasurer);
