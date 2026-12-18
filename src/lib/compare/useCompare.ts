/**
 * The compare view's state: whether it is on, how it is shown, what the
 * label is compared against — and the "before" design that choice comes to.
 *
 * Nothing here is an edit: comparing never changes the document, makes no
 * undo step and is not saved.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { LabelDesign } from "../../types";
import type { HistoryItem } from "../history";
import type { LayerState } from "../layers";
import { expandSelection } from "../layers";
import { newId } from "../units";
import type { ComparePin, CompareSource, CompareState, CompareView } from "./compare";
import { DEFAULT_COMPARE, MAX_PINS, clampSplit, sourceKey, ungraded, withLayerShown, withPlainLayers, withoutLayers } from "./compare";

interface Deps {
  /** The design on the canvas. */
  design: LabelDesign;
  /** Every open design, for comparing against another document. */
  designs: LabelDesign[];
  /** The selected layers and groups. */
  selectedIds: string[];
  layerState: LayerState;
  history: { items: HistoryItem[]; cursor: number };
  /** A design as a history step left it (see useDesigns). */
  designAt: (entryId: number, designId: string) => Promise<LabelDesign | null>;
}

/** Why there is nothing to show as "before". */
export type CompareProblem = "loading" | "stepGone" | "pinGone" | "layerGone" | "designGone" | "nothingSelected";

export const useCompare = ({ design, designs, selectedIds, layerState, history, designAt }: Deps) => {
  const [state, setState] = useState<CompareState>(DEFAULT_COMPARE);
  const patch = useCallback((next: Partial<CompareState>) => setState((s) => ({ ...s, ...next })), []);

  /* ---------- the document as it was first opened ---------- */

  // Kept apart from the undo history, which forgets: a hundred brush strokes into a retouch the
  // history's oldest step is no longer the original, and this still is.
  const originals = useRef(new Map<string, LabelDesign>());
  for (const d of designs) if (!originals.current.has(d.id)) originals.current.set(d.id, d);
  /** Another project was opened: what "as opened" means starts over. */
  const forgetOriginals = useCallback(() => originals.current.clear(), []);

  /* ---------- pinned references ---------- */

  const [pins, setPins] = useState<Record<string, ComparePin[]>>({});
  const designPins = pins[design.id] ?? NO_PINS;
  /** Pin the label as it is now, and compare against that from here on. */
  const pin = useCallback(() => {
    const made: ComparePin = { id: newId(), at: Date.now(), design };
    setPins((all) => ({ ...all, [design.id]: [...(all[design.id] ?? []), made].slice(-MAX_PINS) }));
    setState((s) => ({ ...s, on: true, source: { kind: "pin", id: made.id } }));
  }, [design]);
  const unpin = useCallback(
    (id: string) => {
      setPins((all) => ({ ...all, [design.id]: (all[design.id] ?? []).filter((p) => p.id !== id) }));
      setState((s) => (s.source.kind === "pin" && s.source.id === id ? { ...s, source: { kind: "original" } } : s));
    },
    [design.id]
  );

  /* ---------- a step of the history ---------- */

  const source = state.source;
  const stepId = source.kind === "history" ? source.id : null;
  const [step, setStep] = useState<{ key: string; design: LabelDesign | null } | null>(null);
  const stepKey = stepId === null ? null : `${design.id}:${stepId}`;
  // Whether the step is still in the history at all.
  const stepListed = stepId !== null && history.items.some((i) => i.id === stepId);
  useEffect(() => {
    if (!state.on || stepId === null || stepKey === null) return;
    if (!stepListed) return setStep({ key: stepKey, design: null });
    let live = true;
    designAt(stepId, design.id).then(
      (d) => live && setStep({ key: stepKey, design: d }),
      () => live && setStep({ key: stepKey, design: null })
    );
    return () => {
      live = false;
    };
    // The step is fixed once made: only which step, of which design, matters.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [state.on, stepKey, stepListed]);

  /* ---------- the "before" ---------- */

  const covered = useMemo(() => expandSelection(selectedIds, layerState), [selectedIds, layerState]);
  const resolved = useMemo((): { before: LabelDesign | null; problem: CompareProblem | null } => {
    const ok = (before: LabelDesign | null, problem: CompareProblem) => (before ? { before, problem: null } : { before: null, problem });
    switch (source.kind) {
      case "original":
        return { before: originals.current.get(design.id) ?? design, problem: null };
      case "history":
        if (!step || step.key !== stepKey) return { before: null, problem: stepListed ? "loading" : "stepGone" };
        return ok(step.design, "stepGone");
      case "pin":
        return ok(designPins.find((p) => p.id === source.id)?.design ?? null, "pinGone");
      case "withoutSelected":
        return covered.length ? { before: withoutLayers(design, covered), problem: null } : { before: null, problem: "nothingSelected" };
      case "plainSelected":
        return covered.length ? { before: withPlainLayers(design, covered), problem: null } : { before: null, problem: "nothingSelected" };
      case "ungraded":
        return { before: ungraded(design), problem: null };
      case "layer":
        return ok(withLayerShown(design, source.id, covered), "layerGone");
      case "design":
        return ok(designs.find((d) => d.id === source.id && d.id !== design.id) ?? null, "designGone");
    }
    // `source` and `stepKey` say which; the rest is what it is made from.
  }, [source, design, designs, designPins, covered, step, stepKey, stepListed]);

  /* ---------- commands ---------- */

  /** Compare view on or off; turning it on shows the divider. */
  const toggle = useCallback(() => setState((s) => (s.on ? { ...s, on: false } : { ...s, on: true, view: s.view === "after" ? "split" : s.view })), []);
  /** Flip between the whole label before and the whole label after — turning the view on if it is off. */
  const flip = useCallback(() => setState((s) => ({ ...s, on: true, view: s.on && s.view === "before" ? "after" : "before" })), []);
  const open = useCallback((next: CompareSource, view?: CompareView) => setState((s) => ({ ...s, on: true, source: next, view: view ?? (s.view === "after" ? "split" : s.view) })), []);
  const close = useCallback(() => patch({ on: false }), [patch]);
  const setView = useCallback((view: CompareView) => patch({ view }), [patch]);
  const setSource = useCallback((next: CompareSource) => patch({ source: next }), [patch]);
  const setSplit = useCallback((split: number) => patch({ split: clampSplit(split) }), [patch]);

  return {
    state,
    /** The design drawn as "before"; null while there is none to draw (see `problem`). */
    before: state.on ? resolved.before : null,
    problem: state.on ? resolved.problem : null,
    /** The before is the very design on the canvas: nothing differs. */
    same: state.on && resolved.before === design,
    pins: designPins,
    sourceKey: sourceKey(source),
    toggle,
    flip,
    open,
    close,
    setView,
    setSource,
    setSplit,
    patch,
    pin,
    unpin,
    forgetOriginals,
  };
};

const NO_PINS: ComparePin[] = [];

export type CompareApi = ReturnType<typeof useCompare>;
