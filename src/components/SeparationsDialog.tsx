import { useEffect, useMemo, useRef, useState } from "react";
import type { LabelDesign } from "../types";
import type { PrintCondition } from "../lib/color/condition";
import type { ProofSettings } from "../lib/color/proof";
import { Modal } from "./Dialogs";
import { Button, Toggle } from "./controls";
import type { SeparationPreview } from "../lib/export/render";
import { ExportError, isAbort, previewSeparations } from "../lib/export/render";
import { PROCESS_INKS, inksAt, maxTotalInk, plateArea, plateToRgba, processLabel, simulatePlates } from "../lib/spots/plates";
import { activeDuotone, duotoneTypeLabel, duotoneUsesInk } from "../lib/duotone/model";
import { inkUses, kindLabel, overprints, partLabel } from "../lib/spots/inks";
import { dielineOverprints } from "../lib/dieline/model";
import { tr, trRich, useLocale } from "../i18n";

/** The long side of the preview, in pixels. */
const PREVIEW_PX = 720;

/**
 * View ▸ Separations preview: the label as the press will print it, plate
 * by plate — cyan, magenta, yellow, black and each spot ink. Switch plates
 * off to see what the others print, show one alone in black as its film
 * would be, and point at the label to read the ink on every plate there.
 */
const SeparationsDialog = ({
  design,
  number,
  color,
  onSelectLayers,
  onClose,
}: {
  design: LabelDesign;
  /** The serial number the canvas shows. */
  number: number;
  color: { condition: PrintCondition; settings: ProofSettings };
  /** Select these layers in the editor (and close). */
  onSelectLayers: (ids: string[]) => void;
  onClose: () => void;
}) => {
  const [preview, setPreview] = useState<SeparationPreview | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [hidden, setHidden] = useState<Set<string>>(() => new Set());
  const [solo, setSolo] = useState<string | null>(null);
  const [asFilm, setAsFilm] = useState(false);
  const [at, setAt] = useState<number | null>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const { condition, settings } = color;
  // A change of language redraws, so an error is said in the new one.
  const locale = useLocale();
  const cmyk = condition.space === "cmyk";
  const duotone = activeDuotone(design);

  useEffect(() => {
    if (!cmyk) return;
    const abort = new AbortController();
    setError(null);
    previewSeparations(design, number, { condition, settings }, PREVIEW_PX, abort.signal).then(
      (result) => {
        if (!abort.signal.aborted) setPreview(result);
      },
      (e: unknown) => {
        if (abort.signal.aborted || isAbort(e)) return;
        setError(e instanceof ExportError ? e.message : "The separations could not be drawn.");
      }
    );
    return () => abort.abort();
  }, [design, number, condition, settings, cmyk, locale]);

  const shown = useMemo(() => {
    if (!preview) return new Set<string>();
    return new Set(preview.plates.filter((p) => (solo ? p.id === solo : !hidden.has(p.id))).map((p) => p.id));
  }, [preview, hidden, solo]);

  useEffect(() => {
    const el = canvas.current;
    if (!el || !preview) return;
    const ctx = el.getContext("2d");
    if (!ctx) return;
    el.width = preview.width;
    el.height = preview.height;
    const image = ctx.createImageData(preview.width, preview.height);
    const only = solo ? preview.plates.find((p) => p.id === solo) : null;
    if (only && asFilm) {
      // Which of C M Y K, not which place in the list: a duotone has only the process plates it prints in.
      const index = only.process ? PROCESS_INKS.indexOf(only.process) : -1;
      const spotIndex = preview.plates.filter((p) => !p.process).indexOf(only);
      const plate = only.process
        ? Uint8Array.from({ length: preview.width * preview.height }, (_, i) => preview.px.cmyk[i * 4 + index])
        : preview.px.spots[spotIndex];
      plateToRgba(plate, image.data);
    } else simulatePlates(preview.px, preview.plates, shown, color.condition, image.data);
    ctx.putImageData(image, 0, 0);
  }, [preview, shown, solo, asFilm, color.condition]);

  const readout = preview && at !== null ? inksAt(preview.px, preview.plates, at) : null;
  const total = useMemo(() => (preview ? maxTotalInk(preview.px, preview.plates) : 0), [preview]);
  const areas = useMemo(() => {
    if (!preview) return [];
    let s = 0;
    return preview.plates.map((p) => {
      const channel = p.process ? PROCESS_INKS.indexOf(p.process) : -1;
      return plateArea(p.process ? Uint8Array.from({ length: preview.width * preview.height }, (_, k) => preview.px.cmyk[k * 4 + channel]) : preview.px.spots[s++]);
    });
  }, [preview]);

  const point = (e: React.MouseEvent<HTMLCanvasElement>) => {
    if (!preview) return;
    const box = e.currentTarget.getBoundingClientRect();
    const x = Math.floor(((e.clientX - box.left) / box.width) * preview.width);
    const y = Math.floor(((e.clientY - box.top) / box.height) * preview.height);
    setAt(x >= 0 && y >= 0 && x < preview.width && y < preview.height ? y * preview.width + x : null);
  };

  const toggle = (id: string) =>
    setHidden((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });

  return (
    <Modal title={tr("separationsDialog.separationsPreview")} onClose={onClose} width="54rem">
      <div className="flex flex-col gap-3 md:flex-row">
        <div
          className="flex min-h-[18rem] flex-1 items-center justify-center overflow-hidden rounded-[var(--radius)] border border-[var(--border)] bg-[var(--surface-3)] p-3"
        >
          {!cmyk ? (
            <p className="max-w-xs text-center text-[11px] text-[var(--text-dim)]">
              {tr("separationsDialog.thePrintConditionInViewProof")}
            </p>
          ) : error ? (
            <p className="max-w-xs text-center text-[11px] text-[var(--danger)]">{error}</p>
          ) : !preview ? (
            <p className="text-[11px] text-[var(--text-dim)]">{tr("separationsDialog.separating")}</p>
          ) : (
            <canvas
              ref={canvas}
              aria-label={tr("separationsDialog.theLabelSeparated")}
              className="max-h-[28rem] max-w-full shadow-md"
              style={{ aspectRatio: `${preview.width} / ${preview.height}` }}
              onMouseMove={point}
              onMouseLeave={() => setAt(null)}
            />
          )}
        </div>

        <div className="flex w-full flex-col gap-2 md:w-72">
          <p className="text-[11px] leading-snug text-[var(--text-faint)]">
            {tr("separationsDialog.separatedForNameUntickAPlate", { name: color.condition.name })}
          </p>
          {duotone && (
            <p className="text-[11px] leading-snug text-[var(--text-dim)]">
              {tr("separationsDialog.duotonePlatesOnly", { type: duotoneTypeLabel(duotone.length), inks: duotone.map((i) => i.label).join(" + ") })}
            </p>
          )}
          <ul className="flex flex-col gap-0.5" aria-label={tr("separationsDialog.plates")}>
            {(preview?.plates ?? []).map((plate, i) => {
              const uses = plate.ink ? inkUses(design, plate.ink.id) : [];
              return (
                <li key={plate.id} className={`rounded px-1.5 py-1 ${solo === plate.id ? "bg-[var(--accent-soft)]" : ""}`}>
                  <div className="flex items-center gap-2 text-xs">
                    <input
                      type="checkbox"
                      aria-label={tr("separationsDialog.showLabel", { label: plate.process ? processLabel(plate.process) : plate.label })}
                      checked={!hidden.has(plate.id)}
                      disabled={!!solo}
                      onChange={() => toggle(plate.id)}
                    />
                    <span
                      aria-hidden="true"
                      className="inline-block h-3.5 w-3.5 shrink-0 rounded-[3px] border border-[var(--border-strong)]"
                      style={{ backgroundColor: `rgb(${plate.screen.join(",")})` }}
                    />
                    <button
                      type="button"
                      aria-pressed={solo === plate.id}
                      className="min-w-0 flex-1 truncate text-left text-[var(--text)] hover:underline"
                      onClick={() => setSolo(solo === plate.id ? null : plate.id)}
                      title={solo === plate.id ? tr("separationsDialog.showEveryPlateAgain") : tr("separationsDialog.showThisPlateAlone")}
                    >
                      {plate.process ? processLabel(plate.process) : plate.label}
                    </button>
                    <span className="w-10 shrink-0 text-right tabular-nums text-[var(--text-dim)]" title={tr("separationsDialog.inkOnThisPlateWhereThe")}>
                      {readout ? `${readout[i]} %` : ""}
                    </span>
                  </div>
                  <div className="ml-6 text-[10px] text-[var(--text-faint)]">
                    {plate.dieline
                      ? tr("separationsDialog.dielinePlateSummary", { overprint: dielineOverprints(plate.dieline) })
                      : plate.ink
                      ? tr("separationsDialog.spotPlateSummary", { kind: kindLabel(plate.ink.kind), overprint: overprints(plate.ink), area: areas[i] ?? 0 })
                      : tr("separationsDialog.processPlateSummary", { area: areas[i] ?? 0 })}
                  </div>
                  {plate.ink && uses.length > 0 && (
                    <div className="ml-6 flex flex-wrap gap-x-2 text-[10px]">
                      {uses.map((use) => (
                        <button
                          key={`${use.element.id}:${use.part}`}
                          type="button"
                          className="text-[var(--accent)] hover:underline"
                          title={tr("separationsDialog.selectThisLayer")}
                          onClick={() => onSelectLayers([use.element.id])}
                        >
                          {use.element.name}
                          {use.part !== "layer" ? ` (${partLabel(use.part)})` : ""}
                          {use.tint !== 100 ? ` ${use.tint} %` : ""}
                        </button>
                      ))}
                    </div>
                  )}
                  {plate.ink && duotoneUsesInk(design, plate.ink.id) && <div className="ml-6 text-[10px] text-[var(--text-faint)]">{tr("separationsDialog.theDuotonePrintsInThisInk")}</div>}
                  {plate.ink && uses.length === 0 && !duotoneUsesInk(design, plate.ink.id) && (
                    <div className="ml-6 text-[10px] text-[var(--text-faint)]">{tr("separationsDialog.noLayerUsesThisInkIts")}</div>
                  )}
                </li>
              );
            })}
          </ul>
          {solo && <Toggle label={tr("separationsDialog.showThePlateAloneInBlack")} checked={asFilm} onChange={setAsFilm} />}
          {preview && (
            <p className="text-[11px] text-[var(--text-dim)]">
              {trRich("separationsDialog.mostInkInOnePlaceTotal", { total, value: readout ? readout.reduce((a, b) => a + b, 0) : "", readout: !!(readout) }, { strong: (c) => <strong className="tabular-nums text-[var(--text)]">{c}</strong> })}
            </p>
          )}
          <div className="mt-auto flex justify-end">
            <Button variant="primary" onClick={onClose}>
              {tr("separationsDialog.done")}
            </Button>
          </div>
        </div>
      </div>
    </Modal>
  );
};

export default SeparationsDialog;
