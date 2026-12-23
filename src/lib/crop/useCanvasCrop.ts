/**
 * The canvas crop for the active design: the draft the Crop tool is
 * dragging about, the commands on it (ratio, straighten, reset), and
 * applying it — the label, its layers, guides, paths, alpha channels and
 * the selection all move together, as one undo step.
 */
import { useCallback, useMemo, useRef, useState } from "react";
import type { AlphaChannel, LabelDesign } from "../../types";
import type { Rect } from "../imageEdit";
import type { Selection } from "../selection/mask";
import { boundsToMm, selectionBounds, selectionSize } from "../selection/mask";
import { encodeGrayPng } from "../selection/pixels";
import { alphaPixels } from "../channels/useChannels";
import type { CanvasCrop } from "../../components/CropTool";
import { stageDesign } from "../../components/CropTool";
import type { CanvasCropDraft, CropToolSettings } from "./canvasCrop";
import {
  cropDesign,
  cropGray,
  cropRatioOf,
  cropSelection,
  cropUnmap,
  draftChanges,
  fitRatio,
  labelRect,
  limitBox,
  boxInStage,
  rectCenter,
  roundRect,
  sameRect,
  stageRect,
  startDraft,
  straightenDraft,
  MIN_CROP_MM,
} from "./canvasCrop";
import { deleteCroppedPixels } from "./pixels";
import { tr } from "../../i18n";
import { useUnsavedWork } from "../../components/useUnsavedWork";
import { documentKey } from "../artboards";

interface Deps {
  /** The Crop tool is on the canvas (no image layer is being cropped). */
  active: boolean;
  design: LabelDesign;
  settings: CropToolSettings;
  setSettings: (patch: Partial<CropToolSettings>) => void;
  /** The pixel selection, if there is one. */
  selection: Selection | null;
  setSelection: (next: Selection | null, label?: string) => void;
  /** Replace a design, as an undo step, without carrying the moves to linked layers on other designs. */
  replaceDesign: (next: LabelDesign, label: string) => void;
  /** Run edits as one undo step. */
  batch: <T>(label: string, fn: () => T) => T;
  previewNumber: number;
  notify: (tone: "info" | "error", message: string) => void;
}

/** The alpha channels as they lie over the cropped label. One that can't be read here is left as it is. */
export const cropChannels = async (
  channels: AlphaChannel[],
  from: { width: number; height: number },
  to: { width: number; height: number },
  unmap: ReturnType<typeof cropUnmap>
): Promise<AlphaChannel[]> => {
  const size = selectionSize(to.width, to.height);
  const out: AlphaChannel[] = [];
  for (const ch of channels) {
    const data = await alphaPixels(ch);
    if (!data) {
      out.push(ch);
      continue;
    }
    const next = cropGray(data, { width: ch.pxWidth, height: ch.pxHeight }, from, size, unmap);
    out.push({ ...ch, src: encodeGrayPng(next, size.width, size.height), pxWidth: size.width, pxHeight: size.height });
  }
  return out;
};

export const useCanvasCropSession = ({ active, design, settings, setSettings, selection, setSelection, replaceDesign, batch, previewNumber, notify }: Deps) => {
  const [stored, setStored] = useState<{ designId: string; draft: CanvasCropDraft } | null>(null);
  /** The next drag on the canvas draws a Straighten line. */
  const [straighten, setStraighten] = useState(false);
  const [busy, setBusy] = useState(false);

  const stage = useMemo(() => stageRect(design), [design]);
  const whole = useMemo(() => labelRect(design), [design.width, design.height]); // eslint-disable-line react-hooks/exhaustive-deps
  const ratio = cropRatioOf(settings, design);
  const fresh = useMemo(() => startDraft(whole), [whole]);
  // A draft belongs to one design, and to the stage it was drawn on.
  const draft = stored && stored.designId === design.id && boxInStage(stored.draft.box, stage, stored.draft.angle, stored.draft.pivot) ? stored.draft : fresh;
  const changed = draftChanges(draft, design);
  // A crop box drawn but not committed: closing the design's tab, or leaving the page, drops it.
  useUnsavedWork(() => (active && changed ? { what: tr("unsavedWork.cropOfTheLabel"), document: documentKey(design) } : null));
  /** Layers reach past the label's edges: Reveal All has something to show. */
  const hidden = !sameRect(stage, whole, 0.005);

  const latest = useRef({ design, draft, stage, ratio, settings, selection, changed, previewNumber });
  latest.current = { design, draft, stage, ratio, settings, selection, changed, previewNumber };

  const setDraft = useCallback((next: CanvasCropDraft) => {
    const { design: d } = latest.current;
    // Unstraightened, the box is its own base: what a later Straighten re-crops inside.
    const value = Math.abs(next.angle) < 1e-4 ? { ...next, base: next.box, pivot: rectCenter(next.box) } : next;
    latest.current = { ...latest.current, draft: value };
    setStored({ designId: d.id, draft: value });
  }, []);

  /** Throw the draft away: the box goes back round the whole label, level. */
  const reset = useCallback(() => {
    setStored(null);
    setStraighten(false);
  }, []);

  /** Start from a rectangle of the label (the selection's bounds, say) instead of all of it. */
  const startFrom = useCallback(
    (rect: Rect) => {
      const { design: d, settings: s } = latest.current;
      const box = roundRect(fitRatio(rect, cropRatioOf(s, d)));
      if (box.width >= MIN_CROP_MM && box.height >= MIN_CROP_MM) setDraft(startDraft(box));
    },
    [setDraft]
  );

  /** With a selection, the crop starts round it, as in Photoshop. */
  const startFromSelection = useCallback(() => {
    const { selection: s } = latest.current;
    const b = s ? selectionBounds(s, 127) : null;
    if (s && b) startFrom(boundsToMm(s, b));
  }, [startFrom]);

  /** Change the ratio options; the box takes the new shape, as large as fits where it is. */
  const changeSettings = useCallback(
    (patch: Partial<CropToolSettings>) => {
      const { design: d, draft: cur, stage: st, settings: s } = latest.current;
      setSettings(patch);
      const next = cropRatioOf({ ...s, ...patch }, d);
      const reshape = "ratio" in patch || "swapped" in patch || "customWidth" in patch || "customHeight" in patch;
      if (!reshape || !next) return;
      if (Math.abs(cur.angle) > 1e-4) setDraft(straightenDraft(cur, cur.angle, next, st));
      else setDraft({ ...cur, box: roundRect(fitRatio(cur.box, next)) });
    },
    [setDraft, setSettings]
  );

  /** Set the straighten angle (degrees, clockwise): the picture turns and the box re-crops inside it. */
  const setAngle = useCallback(
    (angle: number) => {
      const { draft: cur, ratio: r, stage: st } = latest.current;
      const next = straightenDraft(cur, angle, r, st);
      setDraft({ ...next, box: roundRect(next.box) });
      setStraighten(false);
    },
    [setDraft]
  );

  const straightenBy = useCallback((delta: number) => setAngle(latest.current.draft.angle + delta), [setAngle]);

  /** Crop the design to a draft, as one undo step. */
  const working = useRef(false);
  const commit = useCallback(
    async (d: LabelDesign, cur: CanvasCropDraft, deletePixels: boolean, label: string): Promise<boolean> => {
      // One crop at a time: a second Enter while pixels are being cut is not a second crop.
      if (working.current) return false;
      working.current = true;
      const unmap = cropUnmap(cur);
      let next = cropDesign(d, cur);
      setBusy(true);
      try {
        let note = "";
        if (deletePixels) {
          const report = await deleteCroppedPixels(next, latest.current.previewNumber);
          next = report.design;
          if (report.kept.length) {
            const names = report.kept.slice(0, 3).map((n) => `"${n}"`).join(", ");
            note = tr("crop.useCanvasCrop.namesAndCountMoreCouldNot", { names, count: report.kept.length > 3 ? report.kept.length - 3 : "", hasCount: report.kept.length > 3, count2: report.kept.length });
          }
        }
        if (d.channels?.length) next = { ...next, channels: await cropChannels(d.channels, d, next, unmap) };
        // The design moved on while pixels were being cut: this crop was of something else.
        if (latest.current.design !== d) {
          notify("error", tr("crop.useCanvasCrop.theDesignChangedWhileItWas"));
          return false;
        }
        const sel = latest.current.selection;
        const result = next;
        batch(label, () => {
          replaceDesign(result, label);
          if (sel) setSelection(cropSelection(sel, selectionSize(result.width, result.height), unmap), label);
        });
        if (note) notify("info", note);
        return true;
      } finally {
        working.current = false;
        setBusy(false);
      }
    },
    [batch, notify, replaceDesign, setSelection]
  );

  /** Apply the crop (Enter). */
  const apply = useCallback(async () => {
    const { design: d, draft: cur, changed: dirty, settings: s, stage: st } = latest.current;
    if (!dirty) return;
    // Belt and braces: never a box that takes in nothing.
    const point: Rect = { x: cur.pivot.x, y: cur.pivot.y, width: 0, height: 0 };
    const box = roundRect(limitBox(point, cur.box, (r) => boxInStage(r, st, cur.angle, cur.pivot, 0.02)));
    if (box.width < MIN_CROP_MM || box.height < MIN_CROP_MM) return;
    if (await commit(d, { ...cur, box }, s.deletePixels, tr("common.crop"))) reset();
  }, [commit, reset]);

  /** Image ▸ Reveal All: grow the label to show everything hanging over its edges. Never deletes. */
  const revealAll = useCallback(async () => {
    const { design: d, stage: st } = latest.current;
    if (sameRect(st, labelRect(d), 0.005)) {
      notify("info", tr("crop.useCanvasCrop.nothingIsHiddenPastTheLabels"));
      return;
    }
    if (await commit(d, startDraft(st), false, tr("crop.useCanvasCrop.revealAll"))) reset();
  }, [commit, notify, reset]);

  /**
   * Image ▸ Canvas Size: the label becomes `box` (old label mm; larger than
   * the label where it grows), the artwork staying where it is on it.
   */
  const resizeCanvas = useCallback(
    async (box: Rect, deletePixels: boolean): Promise<boolean> => {
      const { design: d } = latest.current;
      if (sameRect(box, labelRect(d), 1e-6)) return true;
      const ok = await commit(d, startDraft(box), deletePixels, tr("imageSize.canvasSize"));
      if (ok) reset();
      return ok;
    },
    [commit, reset]
  );

  const stageLabel = useMemo(() => (active ? stageDesign(design, stage) : null), [active, design, stage]);

  /** What the canvas needs while the Crop tool is on it. */
  const canvas: CanvasCrop | null = useMemo(
    () =>
      active && stageLabel
        ? { stage, stageDesign: stageLabel, draft, ratio, straighten, changed, onChange: setDraft, onStraighten: straightenBy, onApply: () => void apply() }
        : null,
    [active, stageLabel, stage, draft, ratio, straighten, changed, setDraft, straightenBy, apply]
  );

  return {
    canvas,
    stage,
    draft,
    ratio,
    changed,
    hidden,
    busy,
    straighten,
    setStraighten,
    setAngle,
    changeSettings,
    startFromSelection,
    reset,
    apply,
    revealAll,
    resizeCanvas,
  };
};

export type CanvasCropApi = ReturnType<typeof useCanvasCropSession>;
