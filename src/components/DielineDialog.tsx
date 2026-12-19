/**
 * Dieline options: what a path marked as a dieline is called on the press,
 * how its line is drawn, and how much bleed the cut is given.
 */
import { useState } from "react";
import type { Dieline } from "../types";
import { Modal } from "./Dialogs";
import { Button, ColorInput, NumberInput, TextInput, Toggle } from "./controls";
import { DIELINE_NAMES, MAX_BLEED, MAX_DIELINE_WIDTH, MIN_DIELINE_WIDTH, MM_PER_POINT, bleedOf, dielineOverprints, normalizeDieline } from "../lib/dieline/model";
import { tr } from "../i18n";

const round = (n: number, places: number) => Math.round(n * 10 ** places) / 10 ** places;

export const DielineDialog = ({
  title,
  initial,
  problems = [],
  onApply,
  onRelease,
  onClose,
}: {
  title: string;
  initial: Dieline;
  /** What is wrong with the dieline as it stands (see `dielineProblems`). */
  problems?: string[];
  onApply: (dieline: Dieline) => void;
  /** Make it an ordinary path again. Unset for a dieline that is only now being made. */
  onRelease?: () => void;
  onClose: () => void;
}) => {
  const [name, setName] = useState(initial.name);
  const [color, setColor] = useState(initial.color);
  const [points, setPoints] = useState(round(initial.width / MM_PER_POINT, 2));
  const [overprint, setOverprint] = useState(dielineOverprints(initial));
  const [bleed, setBleed] = useState(bleedOf(initial));
  return (
    <Modal title={title} onClose={onClose} width="24rem">
      <form
        className="flex flex-col gap-3"
        onSubmit={(e) => {
          e.preventDefault();
          const next = normalizeDieline({ name, color, width: points * MM_PER_POINT, overprint, bleed });
          if (next) onApply(next);
          onClose();
        }}
      >
        <TextInput label={tr("dielineDialog.spotColourName")} value={name} onChange={setName} hint={tr("dielineDialog.exactlyAsThePressOrCutter")} />
        <div className="flex flex-wrap gap-1" role="group" aria-label={tr("dielineDialog.usualNames")}>
          {DIELINE_NAMES.map((preset) => (
            <button
              key={preset}
              type="button"
              aria-pressed={name.trim() === preset}
              onClick={() => setName(preset)}
              className={`rounded-[5px] border px-1.5 py-0.5 text-[11px] ${
                name.trim() === preset
                  ? "border-[var(--accent)] bg-[var(--accent-soft)] text-[var(--text)]"
                  : "border-[var(--border-strong)] text-[var(--text-dim)] hover:bg-[var(--surface-3)] hover:text-[var(--text)]"
              }`}
            >
              {preset}
            </button>
          ))}
        </div>
        <ColorInput label={tr("dielineDialog.shownAs")} value={color} onChange={setColor} />
        <NumberInput
          label={tr("dielineDialog.lineWeight")}
          suffix="pt"
          value={points}
          min={round(MIN_DIELINE_WIDTH / MM_PER_POINT, 2)}
          max={round(MAX_DIELINE_WIDTH / MM_PER_POINT, 2)}
          step={0.05}
          allowMin
          onChange={setPoints}
        />
        <NumberInput label={tr("dielineDialog.bleed")} suffix="mm" value={bleed} min={0} max={MAX_BLEED} step={0.5} allowMin onChange={setBleed} hint={tr("dielineDialog.howFarTheArtworkRunsPast")} />
        <Toggle label={tr("dielineDialog.overprint")} checked={overprint} onChange={setOverprint} />
        <p className="text-[11px] leading-snug text-[var(--text-faint)]">
          {overprint ? tr("dielineDialog.theLineLiesOverTheArtwork") : tr("dielineDialog.theLineKnocksTheArtworkOut")}
        </p>
        {problems.length > 0 && (
          <ul className="flex flex-col gap-1 rounded-[6px] border border-[var(--border-strong)] bg-[var(--surface-2)] px-2 py-1.5 text-[11px] leading-snug text-[var(--text-dim)]" aria-label={tr("dielineDialog.toCheck")}>
            {problems.map((problem) => (
              <li key={problem}>{problem}</li>
            ))}
          </ul>
        )}
        <div className="mt-2 flex items-center gap-2">
          {onRelease && (
            <Button
              onClick={() => {
                onRelease();
                onClose();
              }}
            >
              {tr("dielineDialog.releaseDieline")}
            </Button>
          )}
          <span className="flex-1" />
          <Button onClick={onClose}>{tr("common.cancel")}</Button>
          <Button type="submit" variant="primary">
            {tr("common.ok")}
          </Button>
        </div>
      </form>
    </Modal>
  );
};

export default DielineDialog;
