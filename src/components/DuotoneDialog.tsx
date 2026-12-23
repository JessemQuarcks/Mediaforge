import { useMemo, useState } from "react";
import type { CurvePoint, DuotoneInk, LabelDesign, ProcessInkName } from "../types";
import { Modal } from "./Dialogs";
import { Button, ColorInput, Select, TextInput } from "./controls";
import { CurveGraph } from "./AdjustmentEditor";
import Label from "./Label";
import {
  DUOTONE_PRESETS,
  LINEAR_CURVE,
  MAX_DUOTONE_INKS,
  PROCESS_INK_NAMES,
  addDuotoneInk,
  applyDuotonePreset,
  duotoneInks,
  duotoneTypeLabel,
  enterDuotone,
  matchingPreset,
  normalizeCurve,
  processInkLabel,
  toneRampCss,
  withDuotoneInks,
  withInkCount,
} from "../lib/duotone/model";
import type { ToneInk } from "../lib/duotone/model";
import { addInk, clashingNames, inkKey, inkUses, inksOf, newInk, removeInk, updateInk } from "../lib/spots/inks";
import { PX_PER_MM } from "../lib/units";
import { tr } from "../i18n";

/** The long side of the preview, in CSS pixels. */
const PREVIEW_PX = 300;

const NEW_INK = "new";
const processValue = (ink: ProcessInkName) => `process:${ink}`;
const spotValue = (id: string) => `spot:${id}`;

/** The design the dialog starts from: its own duotone, or the first preset if it never had one. */
const startingDraft = (design: LabelDesign): LabelDesign => (duotoneInks(design).length ? design : applyDuotonePreset(design, DUOTONE_PRESETS[0]));

/**
 * Image ▸ Mode ▸ Duotone…: the design printed as a greyscale picture in one
 * to four inks. Start from a preset, pick each ink — a process ink or one of
 * the design's spot inks — and shape its curve: how much of it prints for
 * each grey. The preview is the label as those plates print it. OK puts the
 * design in Duotone mode; nothing changes until then.
 */
const DuotoneDialog = ({
  design,
  number,
  onApply,
  onClose,
}: {
  design: LabelDesign;
  /** The serial number the canvas shows. */
  number: number;
  /** The design in Duotone mode, with its duotone (and any ink made for it). */
  onApply: (next: LabelDesign) => void;
  onClose: () => void;
}) => {
  const [draft, setDraft] = useState(() => startingDraft(design));
  const [active, setActive] = useState(0);
  const inks = duotoneInks(draft);
  const at = Math.min(active, inks.length - 1);
  const current: ToneInk | undefined = inks[at];
  const preset = matchingPreset(draft);
  const clash = clashingNames(draft);
  const shown = useMemo(() => ({ ...draft, ...enterDuotone(draft) }), [draft]);
  const scale = Math.min(1, PREVIEW_PX / (Math.max(draft.width, draft.height) * PX_PER_MM));

  const refs = (): DuotoneInk[] => inks.map((t) => t.ref);
  const setInk = (i: number, patch: Partial<DuotoneInk>, base: LabelDesign = draft) => {
    const next = duotoneInks(base).map((t, k): DuotoneInk => {
      if (k !== i) return t.ref;
      const merged = { ...t.ref, ...patch };
      return patch.process ? { process: patch.process, curve: merged.curve } : patch.inkId ? { inkId: patch.inkId, curve: merged.curve } : merged;
    });
    setDraft(withDuotoneInks(base, next));
  };

  /** Row `i` printed in another ink: a process ink, a spot ink of the design, or a new one. */
  const chooseInk = (i: number, value: string) => {
    if (value === NEW_INK) {
      const ink = newInk(draft, "spot");
      setInk(i, { inkId: ink.id }, addInk(draft, ink));
    } else if (value.startsWith("process:")) setInk(i, { process: value.slice(8) as ProcessInkName });
    else setInk(i, { inkId: value.slice(5) });
  };

  const inkOptions = (i: number) => {
    // An ink prints once: those the other rows have are not offered.
    const taken = new Set(inks.filter((_, k) => k !== i).map((t) => t.key));
    return [
      ...PROCESS_INK_NAMES.filter((p) => !taken.has(`process:${p}`)).map((p) => ({ label: tr("duotoneDialog.processInk", { ink: processInkLabel(p) }), value: processValue(p) })),
      ...inksOf(draft)
        .filter((ink) => !taken.has(`spot:${inkKey(ink)}`))
        .map((ink) => ({ label: ink.name, value: spotValue(ink.id) })),
      { label: tr("duotoneDialog.newSpotInk"), value: NEW_INK },
    ];
  };

  const addOne = () => {
    const next = addDuotoneInk(draft);
    const had = new Set(inks.map((t) => t.key));
    setDraft(next);
    // The new one is opened (black is added first, a colour last).
    setActive(Math.max(0, duotoneInks(next).findIndex((t) => !had.has(t.key))));
  };

  const remove = (i: number) => {
    setDraft(withDuotoneInks(draft, refs().filter((_, k) => k !== i)));
    setActive(Math.max(0, Math.min(at, inks.length - 2)));
  };

  const apply = () => {
    // Inks made here and then left out of the duotone are not kept.
    const before = new Set(inksOf(design).map((i) => i.id));
    const printed = new Set(inks.flatMap((t) => (t.ink ? [t.ink.id] : [])));
    let next = draft;
    for (const ink of inksOf(draft)) if (!before.has(ink.id) && !printed.has(ink.id) && inkUses(next, ink.id).length === 0) next = removeInk(next, ink.id);
    onApply({ ...next, ...enterDuotone(next) });
  };

  /** The active ink's curve, edited in the graph. Its first point is paper, and stays there. */
  const moveCurve = (pts: CurvePoint[]) => {
    if (!current) return;
    const next = pts.map((p) => [...p] as CurvePoint);
    // A point dragged, not one added or removed: the first is held where it is, rather than a new one put in under it.
    if (next.length === current.ref.curve.length && next.length) next[0] = [0, 0];
    setInk(at, { curve: normalizeCurve(next) });
  };

  const amounts = current ? [25, 50, 75, 100].map((p) => ({ grey: p, ink: Math.round((current.lut[Math.round((p / 100) * 255)] / 255) * 100) })) : [];

  return (
    <Modal title={tr("duotoneDialog.duotoneOptions")} onClose={onClose} width="56rem">
      <div className="flex flex-col gap-4 md:flex-row">
        <div className="flex w-full flex-col gap-2 md:w-[20rem] md:shrink-0">
          <div className="flex min-h-[14rem] items-center justify-center overflow-hidden rounded-[var(--radius)] border border-[var(--border)] bg-[var(--surface-3)] p-3">
            <div role="img" aria-label={tr("duotoneDialog.theLabelAsTheseInksPrint")} style={{ width: draft.width * PX_PER_MM * scale, height: draft.height * PX_PER_MM * scale }}>
              <div style={{ transform: `scale(${scale})`, transformOrigin: "top left", pointerEvents: "none" }}>
                <Label design={shown} number={number} />
              </div>
            </div>
          </div>
          <div>
            <div
              role="img"
              aria-label={tr("duotoneDialog.theTonesFromPaperToThe")}
              className="h-5 w-full rounded-[4px] border border-[var(--border)]"
              style={{ backgroundImage: toneRampCss(inks) }}
            />
            <div className="mt-0.5 flex justify-between text-[10px] text-[var(--text-faint)]">
              <span>{tr("duotoneDialog.paper")}</span>
              <span>{tr("duotoneDialog.darkest")}</span>
            </div>
          </div>
          <p className="text-[11px] leading-snug text-[var(--text-faint)]">{tr("duotoneDialog.everyInkIsAPlateOf", { count: inks.length })}</p>
        </div>

        <div className="flex min-w-0 flex-1 flex-col gap-3">
          <div className="grid grid-cols-2 gap-2">
            <Select
              label={tr("common.presets")}
              value={preset?.id ?? ""}
              options={[...(preset ? [] : [{ label: tr("common.custom"), value: "" }]), ...DUOTONE_PRESETS.map((p) => ({ label: p.label, value: p.id }))]}
              onChange={(id) => {
                const picked = DUOTONE_PRESETS.find((p) => p.id === id);
                if (!picked) return;
                setDraft(applyDuotonePreset(draft, picked));
                setActive(0);
              }}
            />
            <Select
              label={tr("common.type")}
              value={inks.length}
              options={[1, 2, 3, 4].map((n) => ({ label: duotoneTypeLabel(n), value: n }))}
              onChange={(n) => setDraft(withInkCount(draft, n))}
            />
          </div>

          <ul className="flex flex-col gap-1" aria-label={tr("duotoneDialog.inks")}>
            {inks.map((ink, i) => (
              <li
                key={ink.process ?? ink.ink!.id}
                className={`rounded-[var(--radius)] border p-2 ${i === at ? "border-[var(--accent)] bg-[var(--accent-soft)]" : "border-[var(--border)] bg-[var(--surface-2)]"}`}
              >
                <div className="flex items-end gap-2">
                  <button
                    type="button"
                    aria-pressed={i === at}
                    aria-label={tr("duotoneDialog.editTheCurveOfInk", { ink: ink.label })}
                    title={tr("duotoneDialog.editTheCurveOfInk", { ink: ink.label })}
                    onClick={() => setActive(i)}
                    className="h-[30px] w-16 shrink-0 rounded-[4px] border border-[var(--border-strong)]"
                    style={{ backgroundImage: toneRampCss([ink]) }}
                  />
                  <div className="min-w-0 flex-1">
                    <Select label={tr("duotoneDialog.inkN", { n: i + 1 })} value={ink.process ? processValue(ink.process) : spotValue(ink.ink!.id)} options={inkOptions(i)} onChange={(v) => chooseInk(i, v)} />
                  </div>
                  <Button variant="ghost" disabled={inks.length <= 1} title={tr("duotoneDialog.removeThisInk")} onClick={() => remove(i)}>
                    {tr("common.remove")}
                  </Button>
                </div>
                {i === at && ink.ink && (
                  <div className="mt-2 grid grid-cols-2 gap-2">
                    <TextInput
                      label={tr("spotInksPanel.inkName")}
                      value={ink.ink.name}
                      hint={tr("spotInksPanel.asThePrintShopKnowsIt")}
                      onChange={(name) => setDraft(updateInk(draft, ink.ink!.id, { name }))}
                    />
                    <ColorInput
                      label={tr("spotInksPanel.screenColour")}
                      value={ink.ink.color}
                      onChange={(color) => {
                        if (/^#[0-9a-f]{6}$/i.test(color)) setDraft(updateInk(draft, ink.ink!.id, { color: color.toLowerCase() }));
                      }}
                    />
                    {clash.has(inkKey(ink.ink)) && <p className="col-span-2 text-[11px] text-[var(--danger)]">{tr("spotInksPanel.anotherInkOrAProcessPlate")}</p>}
                  </div>
                )}
              </li>
            ))}
          </ul>
          <div>
            <Button disabled={inks.length >= MAX_DUOTONE_INKS} onClick={addOne}>
              {tr("duotoneDialog.addAnInk")}
            </Button>
          </div>

          {current && (
            <div className="flex gap-3">
              <div className="w-44 shrink-0">
                <CurveGraph
                  points={current.ref.curve}
                  channel="rgb"
                  label={tr("duotoneDialog.curveOfInk", { ink: current.label })}
                  onChange={moveCurve}
                />
              </div>
              <div className="flex min-w-0 flex-1 flex-col gap-1.5 text-[11px] leading-snug text-[var(--text-dim)]">
                <p className="font-medium text-[var(--text)]">{tr("duotoneDialog.curveOfInk", { ink: current.label })}</p>
                <p>{tr("duotoneDialog.acrossTheDarknessOfThePicture")}</p>
                <table className="w-full max-w-[14rem] tabular-nums" aria-label={tr("duotoneDialog.inkAtEachGrey")}>
                  <tbody>
                    {amounts.map((a) => (
                      <tr key={a.grey}>
                        <td className="pr-2 text-[var(--text-faint)]">{tr("duotoneDialog.greyPercent", { grey: a.grey })}</td>
                        <td className="text-right text-[var(--text)]">{tr("duotoneDialog.inkPercent", { ink: a.ink })}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
                <div>
                  <Button onClick={() => setInk(at, { curve: LINEAR_CURVE.map((p) => [...p] as CurvePoint) })}>{tr("duotoneDialog.straightenTheCurve")}</Button>
                </div>
              </div>
            </div>
          )}

          <div className="mt-auto flex justify-end gap-2 pt-1">
            <Button onClick={onClose}>{tr("common.cancel")}</Button>
            <Button variant="primary" onClick={apply}>
              {tr("common.ok")}
            </Button>
          </div>
        </div>
      </div>
    </Modal>
  );
};

export default DuotoneDialog;
