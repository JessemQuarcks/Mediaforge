/**
 * Image ▸ Image Size… and Image ▸ Canvas Size….
 *
 * Image Size shows the pixel dimensions and the print size side by side, so
 * how they hang together is always in view: pixels = print size × resolution.
 * Resample decides which of them may move (see lib/imageSize/model.ts).
 *
 * Canvas Size changes the working area only: the artwork keeps its size, and
 * the anchor says which way the label grows or is cut.
 */
import { useEffect, useMemo, useState } from "react";
import type { ReactNode } from "react";
import type { LabelDesign } from "../types";
import { Modal } from "./Dialogs";
import { Button, NumberInput, Select, Toggle, ToolButton } from "./controls";
import { Icon } from "./icons";
import type { ImageSizeDraft, ImageSizeEdit, ImageSizePlan, PixelUnit, PrintUnit, ResolutionUnit } from "../lib/imageSize/model";
import {
  checkDraft,
  draftChanges,
  draftPixels,
  editDraft,
  mmToUnit,
  pixelsFor,
  planOf,
  PIXEL_UNITS,
  PRINT_UNITS,
  ppiToUnit,
  resetDraft,
  RESOLUTION_UNITS,
  startDraft,
  unitToMm,
  unitToPpi,
} from "../lib/imageSize/model";
import type { ResampleMethod } from "../lib/imageSize/resample";
import { automaticChoice, RESAMPLE_METHODS } from "../lib/imageSize/resample";
import type { Anchor, CanvasUnit } from "../lib/imageSize/canvasSize";
import { ANCHORS, anchorArrow, canvasBox, canvasSizeProblem, canvasToMm, CENTRE, mmToCanvas } from "../lib/imageSize/canvasSize";
import { designResolution } from "../lib/raster";
import { round } from "../lib/units";
import { tr } from "../i18n";

/* ---------- remembered choices ---------- */

const PREFS_KEY = "label-studio.imageSize";

interface Prefs {
  printUnit: PrintUnit;
  pixelUnit: PixelUnit;
  resolutionUnit: ResolutionUnit;
  canvasUnit: CanvasUnit;
  resample: boolean;
  method: ResampleMethod;
  scaleStyles: boolean;
}

const loadPrefs = (unit: LabelDesign["unit"]): Prefs => {
  const d: Prefs = { printUnit: unit, pixelUnit: "px", resolutionUnit: "ppi", canvasUnit: unit, resample: true, method: "automatic", scaleStyles: true };
  try {
    const v = JSON.parse(localStorage.getItem(PREFS_KEY) ?? "null") as Partial<Prefs> | null;
    if (!v || typeof v !== "object") return d;
    const one = <T extends string>(x: unknown, opts: readonly { value: T }[], fb: T): T => (opts.some((o) => o.value === x) ? (x as T) : fb);
    return {
      printUnit: one(v.printUnit, PRINT_UNITS, d.printUnit),
      pixelUnit: one(v.pixelUnit, PIXEL_UNITS, d.pixelUnit),
      resolutionUnit: one(v.resolutionUnit, RESOLUTION_UNITS, d.resolutionUnit),
      canvasUnit: one(v.canvasUnit, canvasUnits(), d.canvasUnit),
      resample: typeof v.resample === "boolean" ? v.resample : d.resample,
      method: one(v.method, RESAMPLE_METHODS, d.method),
      scaleStyles: typeof v.scaleStyles === "boolean" ? v.scaleStyles : d.scaleStyles,
    };
  } catch {
    return d;
  }
};

const savePrefs = (patch: Partial<Prefs>, unit: LabelDesign["unit"]) => {
  try {
    localStorage.setItem(PREFS_KEY, JSON.stringify({ ...loadPrefs(unit), ...patch }));
  } catch {
    // Remembering is a convenience only.
  }
};

/* ---------- shared bits ---------- */

const UNIT_SUFFIX: Record<PrintUnit | PixelUnit | ResolutionUnit, string> = { mm: "mm", cm: "cm", in: "in", pt: "pt", px: "px", percent: "%", ppi: "ppi", ppcm: "px/cm" };

const Heading = ({ children, aside }: { children: ReactNode; aside?: ReactNode }) => (
  <div className="flex items-end justify-between gap-2">
    <h3 className="pb-1 text-[10px] font-semibold uppercase tracking-[0.07em] text-[var(--text-faint)]">{children}</h3>
    {aside && <div className="w-36">{aside}</div>}
  </div>
);

const Notes = ({ errors, warnings }: { errors: string[]; warnings: string[] }) =>
  errors.length || warnings.length ? (
    <ul className="flex flex-col gap-1 text-[11px]">
      {errors.map((e) => (
        <li key={e} role="alert" className="text-[var(--danger,#d33)]">
          {e}
        </li>
      ))}
      {warnings.map((w) => (
        <li key={w} className="text-[var(--warning,#b7791f)]">
          {w}
        </li>
      ))}
    </ul>
  ) : null;

/** "1181 × 591 px · 100 × 50 mm at 300 ppi", in the chosen print unit. */
const describe = (px: { width: number; height: number }, widthMm: number, heightMm: number, ppi: number, unit: PrintUnit) =>
  tr("imageSize.summary", {
    width: px.width,
    height: px.height,
    printWidth: round(mmToUnit(widthMm, unit), 3),
    printHeight: round(mmToUnit(heightMm, unit), 3),
    unit: UNIT_SUFFIX[unit],
    ppi: round(ppi, 2),
  });

/* ---------- Image Size ---------- */

export const ImageSizeDialog = ({
  design,
  onApply,
  onClose,
}: {
  design: LabelDesign;
  /** Apply the plan; resolves when done. */
  onApply: (plan: ImageSizePlan) => Promise<void>;
  onClose: () => void;
}) => {
  const [prefs, setPrefs] = useState(() => loadPrefs(design.unit));
  const [draft, setDraft] = useState<ImageSizeDraft>(() => startDraft(design, prefs));
  const [busy, setBusy] = useState(false);
  const setPref = (patch: Partial<Prefs>) => {
    setPrefs((p) => ({ ...p, ...patch }));
    savePrefs(patch, design.unit);
  };
  const edit = (e: ImageSizeEdit) => setDraft((d) => editDraft(d, e));
  useEffect(() => savePrefs({ resample: draft.resample, method: draft.method, scaleStyles: draft.scaleStyles }, design.unit), [draft.resample, draft.method, draft.scaleStyles, design.unit]);

  const px = draftPixels(draft);
  const originalPx = draftPixels(draft.original);
  const layers = useMemo(
    () => design.elements.flatMap((e) => (e.type === "raster" && e.src ? [{ name: e.name, pxWidth: e.pxWidth, pxHeight: e.pxHeight, width: e.width, height: e.height }] : [])),
    [design.elements]
  );
  const { errors, warnings } = checkDraft(draft, layers);
  const plan = planOf(draft);
  const changed = draftChanges(draft);
  const pu = prefs.printUnit;
  const ru = prefs.resolutionUnit;
  const percent = prefs.pixelUnit === "percent";
  const automatic = draft.method === "automatic" && (plan.fx !== 1 || plan.fy !== 1) ? automaticChoice(plan.fx, plan.fy) : null;
  const methodHint = RESAMPLE_METHODS.find((m) => m.value === draft.method)?.hint ?? "";

  const link = (
    <ToolButton
      size="sm"
      title={draft.resample ? (draft.constrain ? tr("imageSize.linkedClickToUnlink") : tr("imageSize.linkWidthAndHeight")) : tr("imageSize.alwaysLinkedWithoutResampling")}
      pressed={draft.constrain}
      disabled={!draft.resample}
      onClick={() => edit({ field: "constrain", on: !draft.constrain })}
    >
      <Icon name="link" size={13} />
    </ToolButton>
  );

  const submit = async () => {
    if (errors.length || busy) return;
    if (!changed) return onClose();
    setBusy(true);
    try {
      await onApply(plan);
      onClose();
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal title={tr("imageSize.imageSize")} onClose={busy ? () => undefined : onClose} width="30rem">
      <form
        className="flex flex-col gap-3"
        onSubmit={(e) => {
          e.preventDefault();
          void submit();
        }}
      >
        <p className="text-[11px] text-[var(--text-dim)]">
          {tr("imageSize.now", { size: describe(originalPx, draft.original.widthMm, draft.original.heightMm, draft.original.resolution, pu) })}
        </p>

        <section aria-label={tr("imageSize.pixelDimensions")} className="flex flex-col gap-1.5">
          <Heading aside={draft.resample ? <Select label={tr("imageSize.pixelUnit")} value={prefs.pixelUnit} options={PIXEL_UNITS} onChange={(pixelUnit) => setPref({ pixelUnit })} /> : null}>
            {tr("imageSize.pixelDimensions")}
          </Heading>
          {draft.resample ? (
            <div className="grid grid-cols-[1fr_auto_1fr] items-end gap-2">
              <NumberInput
                label={tr("imageSize.pixelWidth")}
                suffix={UNIT_SUFFIX[prefs.pixelUnit]}
                value={percent ? round((px.width / originalPx.width) * 100, 2) : px.width}
                integer={!percent}
                step={percent ? 1 : 1}
                max={percent ? 100000 : 1_000_000}
                onChange={(v) => edit(percent ? { field: "percentWidth", percent: v } : { field: "pixelWidth", px: v })}
              />
              <span className="pb-2 text-[var(--text-faint)]" aria-hidden="true">
                {draft.constrain ? <Icon name="link" size={12} /> : null}
              </span>
              <NumberInput
                label={tr("imageSize.pixelHeight")}
                suffix={UNIT_SUFFIX[prefs.pixelUnit]}
                value={percent ? round((px.height / originalPx.height) * 100, 2) : px.height}
                integer={!percent}
                step={1}
                max={percent ? 100000 : 1_000_000}
                onChange={(v) => edit(percent ? { field: "percentHeight", percent: v } : { field: "pixelHeight", px: v })}
              />
            </div>
          ) : (
            <p className="text-[12px] text-[var(--text)]" data-testid="fixed-pixels">
              {tr("imageSize.pixelsStay", { width: px.width, height: px.height })}
            </p>
          )}
        </section>

        <section aria-label={tr("imageSize.printSize")} className="flex flex-col gap-1.5">
          <Heading aside={<Select label={tr("imageSize.printUnit")} value={pu} options={PRINT_UNITS} onChange={(printUnit) => setPref({ printUnit })} />}>
            {tr("imageSize.printSize")}
          </Heading>
          <div className="grid grid-cols-[1fr_auto_1fr] items-end gap-2">
            <NumberInput
              label={tr("imageSize.printWidth")}
              suffix={UNIT_SUFFIX[pu]}
              value={round(mmToUnit(draft.widthMm, pu), 4)}
              step={pu === "in" ? 0.01 : pu === "cm" ? 0.1 : 1}
              max={1_000_000}
              onChange={(v) => edit({ field: "printWidth", mm: unitToMm(v, pu) })}
            />
            <span className="pb-1">{link}</span>
            <NumberInput
              label={tr("imageSize.printHeight")}
              suffix={UNIT_SUFFIX[pu]}
              value={round(mmToUnit(draft.heightMm, pu), 4)}
              step={pu === "in" ? 0.01 : pu === "cm" ? 0.1 : 1}
              max={1_000_000}
              onChange={(v) => edit({ field: "printHeight", mm: unitToMm(v, pu) })}
            />
          </div>
          <div className="grid grid-cols-[1fr_auto_1fr] items-end gap-2">
            <NumberInput
              label={tr("imageSize.resolution")}
              suffix={UNIT_SUFFIX[ru]}
              value={round(ppiToUnit(draft.resolution, ru), 3)}
              step={1}
              max={1_000_000}
              onChange={(v) => edit({ field: "resolution", ppi: unitToPpi(v, ru) })}
            />
            <span />
            <Select label={tr("imageSize.resolutionUnit")} value={ru} options={RESOLUTION_UNITS} onChange={(resolutionUnit) => setPref({ resolutionUnit })} />
          </div>
        </section>

        <section className="flex flex-col gap-2 border-t border-[var(--border)] pt-3">
          <div className="grid grid-cols-[auto_1fr] items-end gap-3">
            <span className="pb-1.5" title={tr("imageSize.resampleHint")}>
              <Toggle label={tr("imageSize.resample")} checked={draft.resample} onChange={(on) => edit({ field: "resample", on })} />
            </span>
            {draft.resample ? (
              <Select<ResampleMethod> label={tr("imageSize.resampleMethod")} value={draft.method} options={RESAMPLE_METHODS} onChange={(method) => edit({ field: "method", method })} />
            ) : (
              <span className="pb-1.5 text-[11px] text-[var(--text-dim)]">{tr("imageSize.notResampling")}</span>
            )}
          </div>
          {draft.resample && (
            <p className="text-[11px] text-[var(--text-dim)]">
              {automatic && automatic !== "automatic" ? tr("imageSize.automaticUses", { method: RESAMPLE_METHODS.find((m) => m.value === automatic)?.label ?? "" }) : methodHint}
            </p>
          )}
          <span title={tr("imageSize.scaleStylesHint")}>
            <Toggle label={tr("imageSize.scaleStyles")} checked={draft.scaleStyles} onChange={(on) => edit({ field: "scaleStyles", on })} />
          </span>
        </section>

        <p className="text-[12px] font-medium text-[var(--text)]" aria-live="polite">
          {tr("imageSize.after", { size: describe(px, draft.widthMm, draft.heightMm, draft.resolution, pu) })}
        </p>
        <Notes errors={errors} warnings={warnings} />

        <div className="mt-1 flex items-center justify-between gap-2">
          <Button variant="ghost" disabled={!changed || busy} onClick={() => setDraft(resetDraft)}>
            {tr("common.reset")}
          </Button>
          <div className="flex gap-2">
            <Button onClick={onClose} disabled={busy}>
              {tr("common.cancel")}
            </Button>
            <Button type="submit" variant="primary" disabled={errors.length > 0 || busy}>
              {busy ? tr("imageSize.resampling") : "OK"}
            </Button>
          </div>
        </div>
      </form>
    </Modal>
  );
};

/* ---------- Canvas Size ---------- */

const canvasUnits = (): { value: CanvasUnit; label: string }[] => [...PRINT_UNITS, ...PIXEL_UNITS];

const ANCHOR_NAMES: Record<string, () => string> = {
  "0,0": () => tr("imageSize.anchorTopLeft"),
  "0.5,0": () => tr("imageSize.anchorTop"),
  "1,0": () => tr("imageSize.anchorTopRight"),
  "0,0.5": () => tr("imageSize.anchorLeft"),
  "0.5,0.5": () => tr("imageSize.anchorCentre"),
  "1,0.5": () => tr("imageSize.anchorRight"),
  "0,1": () => tr("imageSize.anchorBottomLeft"),
  "0.5,1": () => tr("imageSize.anchorBottom"),
  "1,1": () => tr("imageSize.anchorBottomRight"),
};

const ARROWS: Record<string, string> = { "-1,-1": "↖", "0,-1": "↑", "1,-1": "↗", "-1,0": "←", "1,0": "→", "-1,1": "↙", "0,1": "↓", "1,1": "↘" };

const AnchorGrid = ({ anchor, onChange, grow }: { anchor: Anchor; onChange: (a: Anchor) => void; grow: { x: boolean; y: boolean } }) => (
  <div role="radiogroup" aria-label={tr("imageSize.anchor")} className="grid w-[5.5rem] grid-cols-3 gap-0.5">
    {ANCHORS.map((a) => {
      const on = a.x === anchor.x && a.y === anchor.y;
      const arrow = anchorArrow(a, anchor, grow);
      return (
        <button
          key={`${a.x},${a.y}`}
          type="button"
          role="radio"
          aria-checked={on}
          aria-label={ANCHOR_NAMES[`${a.x},${a.y}`]()}
          onClick={() => onChange(a)}
          className={`flex h-7 items-center justify-center rounded border text-[13px] leading-none transition-colors ${
            on ? "border-[var(--accent)] bg-[var(--accent)] text-[var(--accent-text)]" : "border-[var(--border)] text-[var(--text-dim)] hover:bg-[var(--surface-3)]"
          }`}
        >
          <span aria-hidden="true">{on ? "●" : arrow ? ARROWS[`${arrow[0]},${arrow[1]}`] : ""}</span>
        </button>
      );
    })}
  </div>
);

export const CanvasSizeDialog = ({
  design,
  onApply,
  onClose,
}: {
  design: LabelDesign;
  /** The crop box (old label mm) to resize the label to; resolves true when done. */
  onApply: (box: { x: number; y: number; width: number; height: number }, deletePixels: boolean) => Promise<boolean>;
  onClose: () => void;
}) => {
  const ppi = designResolution(design);
  const current = { width: design.width, height: design.height };
  const [unit, setUnit] = useState<CanvasUnit>(() => loadPrefs(design.unit).canvasUnit);
  const [size, setSize] = useState(current);
  const [relative, setRelative] = useState(false);
  const [anchor, setAnchor] = useState<Anchor>(CENTRE);
  const [deletePixels, setDeletePixels] = useState(false);
  const [busy, setBusy] = useState(false);

  const problem = canvasSizeProblem(size);
  const shrinks = size.width < current.width - 1e-9 || size.height < current.height - 1e-9;
  const changed = Math.abs(size.width - current.width) > 1e-9 || Math.abs(size.height - current.height) > 1e-9;
  const printUnit: PrintUnit = unit === "px" || unit === "percent" ? design.unit : unit;
  const isPx = unit === "px";
  const shown = (mm: number, cur: number) => {
    const v = mmToCanvas(mm, unit, cur, ppi, relative);
    return isPx ? v : round(v, 4);
  };

  const submit = async () => {
    if (problem || busy) return;
    if (!changed) return onClose();
    setBusy(true);
    try {
      if (await onApply(canvasBox(current, size, anchor), deletePixels && shrinks)) onClose();
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal title={tr("imageSize.canvasSize")} onClose={busy ? () => undefined : onClose} width="26rem">
      <form
        className="flex flex-col gap-3"
        onSubmit={(e) => {
          e.preventDefault();
          void submit();
        }}
      >
        <p className="text-[11px] text-[var(--text-dim)]">
          {tr("imageSize.now", { size: describe({ width: pixelsFor(current.width, ppi), height: pixelsFor(current.height, ppi) }, current.width, current.height, ppi, printUnit) })}
        </p>
        <Heading
          aside={
            <Select<CanvasUnit>
              label={tr("imageSize.unit")}
              value={unit}
              options={canvasUnits()}
              onChange={(u) => {
                setUnit(u);
                savePrefs({ canvasUnit: u }, design.unit);
              }}
            />
          }
        >
          {tr("imageSize.newSize")}
        </Heading>
        <div className="grid grid-cols-2 gap-2">
          <NumberInput
            label={tr("imageSize.canvasWidth")}
            suffix={UNIT_SUFFIX[unit]}
            value={shown(size.width, current.width)}
            integer={isPx}
            min={relative ? -1_000_000 : 0}
            allowMin={relative}
            max={1_000_000}
            step={isPx ? 1 : unit === "in" ? 0.01 : 1}
            onChange={(v) => setSize((s) => ({ ...s, width: canvasToMm(v, unit, current.width, ppi, relative) }))}
          />
          <NumberInput
            label={tr("imageSize.canvasHeight")}
            suffix={UNIT_SUFFIX[unit]}
            value={shown(size.height, current.height)}
            integer={isPx}
            min={relative ? -1_000_000 : 0}
            allowMin={relative}
            max={1_000_000}
            step={isPx ? 1 : unit === "in" ? 0.01 : 1}
            onChange={(v) => setSize((s) => ({ ...s, height: canvasToMm(v, unit, current.height, ppi, relative) }))}
          />
        </div>
        <span title={tr("imageSize.relativeHint")}>
          <Toggle label={tr("imageSize.relative")} checked={relative} onChange={setRelative} />
        </span>
        <div className="flex items-start gap-4">
          <div className="flex flex-col gap-1.5">
            <span className="text-[11px] font-medium text-[var(--text-dim)]">{tr("imageSize.anchor")}</span>
            <AnchorGrid anchor={anchor} onChange={setAnchor} grow={{ x: size.width >= current.width, y: size.height >= current.height }} />
          </div>
          <div className="flex flex-1 flex-col gap-2 pt-5 text-[11px] text-[var(--text-dim)]">
            <p className="flex items-center gap-1.5">
              <span aria-hidden="true" className="inline-block h-3 w-3 rounded-sm border border-[var(--border-strong)]" style={{ background: design.background }} />
              {tr("imageSize.newAreaShowsBackground")}
            </p>
            {shrinks && (
              <span title={tr("imageSize.deleteCroppedPixelsHint")}>
                <Toggle label={tr("imageSize.deleteCroppedPixels")} checked={deletePixels} onChange={setDeletePixels} />
              </span>
            )}
          </div>
        </div>
        <p className="text-[12px] font-medium text-[var(--text)]" aria-live="polite">
          {tr("imageSize.after", { size: describe({ width: pixelsFor(size.width, ppi), height: pixelsFor(size.height, ppi) }, size.width, size.height, ppi, printUnit) })}
        </p>
        <Notes errors={problem ? [problem] : []} warnings={[]} />
        <div className="mt-1 flex justify-end gap-2">
          <Button onClick={onClose} disabled={busy}>
            {tr("common.cancel")}
          </Button>
          <Button type="submit" variant="primary" disabled={!!problem || busy}>
            OK
          </Button>
        </div>
      </form>
    </Modal>
  );
};
