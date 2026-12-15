/**
 * The Properties panel's "Code" tab for a barcode layer: its kind, what its
 * value is (typed, or tied to a layer or the serial number), its size and
 * quiet zone — and, underneath, what it encodes right now and anything that
 * would stop it scanning once printed.
 */
import { useMemo } from "react";
import type { BarcodeElement, LabelDesign, LabelElement } from "../types";
import {
  DEFAULT_SERIAL_SOURCE,
  MAX_BARCODE_VALUE,
  MAX_QUIET_ZONE,
  SYMBOLOGIES,
  barcodeValue,
  barcodeView,
  errorLevelOf,
  isSourceLayer,
  scanWarnings,
  showsText,
  symbologyDef,
  symbologyPatch,
} from "../lib/barcode";
import { QR_ERROR_LEVELS } from "../lib/barcode/qr";
import { pictureReason, pictureWarning } from "../lib/barcode/print";
import { MAX_SIZE_MM } from "../lib/storage";
import { fromMm, round, stepFor, toMm } from "../lib/units";
import { NumberInput, Select, TextArea, TextInput, Toggle } from "./controls";
import { tr } from "../i18n";

const TYPED = "typed";
const SERIAL = "serial";
const layerKey = (id: string) => `layer:${id}`;

const BarcodeFields = ({
  element: el,
  design,
  previewNumber,
  onChange,
}: {
  element: BarcodeElement;
  design: LabelDesign;
  /** The serial number the canvas is previewing. */
  previewNumber: number;
  onChange: (patch: Partial<BarcodeElement>) => void;
}) => {
  const unit = design.unit;
  const def = symbologyDef(el.symbology);
  const from = el.valueFrom;
  const layers = design.elements.filter(isSourceLayer);
  const tied = from?.kind === "layer" ? design.elements.find((e) => e.id === from.id) : undefined;

  const sourceKey = !from ? TYPED : from.kind === "serial" ? SERIAL : layerKey(from.id);
  const sources = [
    { label: tr("barcodeFields.aValueTypedHere"), value: TYPED },
    { label: tr("barcodeFields.theSerialNumber"), value: SERIAL },
    ...layers.map((l: LabelElement) => ({ label: tr("barcodeFields.layerNameSerialNumber", { name: l.name, isNumber: l.type === "number" }), value: layerKey(l.id) })),
    // A tie to a layer that is gone still shows, as what it is.
    ...(from?.kind === "layer" && !isSourceLayer(tied) ? [{ label: tr("barcodeFields.aLayerThatWasDeleted"), value: sourceKey }] : []),
  ];
  const pickSource = (key: string) => {
    if (key === TYPED) {
      // Coming back to a typed value starts from what the code said, so nothing changes until it is edited.
      const now = barcodeValue(el, design.elements, previewNumber);
      onChange({ valueFrom: undefined, ...(now.ok && from ? { value: now.value.slice(0, MAX_BARCODE_VALUE) } : {}) });
    } else if (key === SERIAL) onChange({ valueFrom: { ...DEFAULT_SERIAL_SOURCE } });
    else onChange({ valueFrom: { kind: "layer", id: key.slice("layer:".length) } });
  };

  const value = useMemo(() => barcodeValue(el, design.elements, previewNumber), [el, design.elements, previewNumber]);
  const view = useMemo(() => barcodeView(el, value), [el, value]);
  const picture = useMemo(() => pictureReason(design, el), [design, el]);
  const warnings = view.ok ? [...scanWarnings(el, view.layout), ...(picture ? [pictureWarning(picture)] : [])] : [];
  const size = (mm: number) => round(fromMm(mm, unit), 3);
  const sizeField = (label: string, mm: number, set: (mm: number) => void) => (
    <NumberInput
      label={label}
      suffix={unit}
      value={size(mm)}
      min={fromMm(0, unit)}
      max={fromMm(MAX_SIZE_MM, unit)}
      step={stepFor(unit)}
      onChange={(v) => set(round(toMm(v, unit), 4))}
    />
  );

  return (
    <div className="flex flex-col gap-3">
      <Select label={tr("common.kind")} value={el.symbology} options={SYMBOLOGIES.map((s) => ({ label: s.label, value: s.id }))} onChange={(next) => onChange(symbologyPatch(el, next, design))} hint={def.holds} />

      <Select
        label={tr("barcodeFields.valueFrom")}
        value={sourceKey}
        options={sources}
        onChange={pickSource}
        hint={
          !from
            ? undefined
            : from.kind === "serial"
              ? tr("barcodeFields.eachPrintedLabelGetsTheCode")
              : isSourceLayer(tied)
                ? tr("barcodeFields.theCodeIsRemadeFromWhatever", { name: tied.name })
                : undefined
        }
      />
      {!from &&
        (def.kind === "matrix" ? (
          <TextArea label={tr("barcodeFields.value")} value={el.value} onChange={(v) => onChange({ value: v.slice(0, MAX_BARCODE_VALUE) })} />
        ) : (
          <TextInput label={tr("barcodeFields.value")} value={el.value} onChange={(v) => onChange({ value: v.slice(0, MAX_BARCODE_VALUE) })} />
        ))}
      {from?.kind === "serial" && (
        <>
          <div className="grid grid-cols-2 gap-2">
            <TextInput label={tr("common.prefix")} value={from.prefix} onChange={(prefix) => onChange({ valueFrom: { ...from, prefix: prefix.slice(0, 40) } })} />
            <TextInput label={tr("barcodeFields.suffix")} value={from.suffix} onChange={(suffix) => onChange({ valueFrom: { ...from, suffix: suffix.slice(0, 40) } })} />
          </div>
          <NumberInput
            label={tr("barcodeFields.padToDigits")}
            value={from.padTo}
            min={0}
            max={12}
            step={1}
            integer
            allowMin
            hint={el.symbology === "ean13" ? tr("barcodeFields.ean13Needs12DigitsIn") : undefined}
            onChange={(padTo) => onChange({ valueFrom: { ...from, padTo } })}
          />
        </>
      )}

      {def.kind === "matrix" ? (
        sizeField(tr("common.size"), Math.min(el.width, el.height), (mm) => onChange({ width: mm, height: mm }))
      ) : (
        <div className="grid grid-cols-2 gap-2">
          {sizeField(tr("common.width"), el.width, (width) => onChange({ width }))}
          {sizeField(tr("common.height"), el.height, (height) => onChange({ height }))}
        </div>
      )}
      <NumberInput
        label={tr("barcodeFields.quietZone")}
        suffix={tr("barcodeFields.modules")}
        value={el.quietZone}
        min={0}
        max={MAX_QUIET_ZONE}
        step={1}
        integer
        allowMin
        hint={tr("barcodeFields.theClearMarginOnEachSide", { quietZone: view.ok ? round(el.quietZone * view.layout.moduleMm, 2) : "", ok: view.ok, label: def.label, minQuiet: def.minQuiet })}
        onChange={(quietZone) => onChange({ quietZone })}
      />
      {def.kind === "matrix" ? (
        <Select
          label={tr("barcodeFields.errorCorrection")}
          value={errorLevelOf(el)}
          options={QR_ERROR_LEVELS}
          hint={tr("barcodeFields.howMuchOfTheCodeCan")}
          onChange={(level) => onChange({ errorLevel: level === "M" ? undefined : level })}
        />
      ) : (
        <Toggle label={tr("barcodeFields.printTheValueUnderBars")} checked={showsText(el)} onChange={(on) => onChange({ showText: on ? undefined : false })} />
      )}

      <div data-testid="barcode-status" className="flex flex-col gap-1.5 rounded-[6px] border border-[var(--border)] bg-[var(--surface-2)] px-2.5 py-2 text-[11px] leading-snug">
        {view.value !== null && (
          <p className="text-[var(--text-dim)]">
            {from ? tr("barcodeFields.onLabelPreviewnumberItSays", { previewNumber }) : tr("barcodeFields.says")}
            <span data-testid="barcode-value" className="break-all font-medium text-[var(--text)]">
              {view.value === "" ? tr("barcodeFields.nothing") : view.value.length > 120 ? `${view.value.slice(0, 120)}…` : view.value}
            </span>
          </p>
        )}
        {view.ok ? (
          <p className="text-[var(--text-faint)]">
            {def.kind === "matrix"
              ? tr("barcodeFields.versionVersionAcrossDownModulesOf", { version: view.symbol.kind === "matrix" ? view.symbol.qr.version : "", isMatrix: view.symbol.kind === "matrix", across: view.layout.modules.across, down: view.layout.modules.down, moduleMm: round(view.layout.moduleMm, 3) })
              : tr("barcodeFields.acrossModulesNarrowestBarModulemmMm", { across: view.layout.modules.across, moduleMm: round(view.layout.moduleMm, 3) })}
          </p>
        ) : (
          <p role="alert" className="text-[var(--danger)]">
            {tr("barcodeFields.errorNothingIsPrintedForThis", { error: view.error })}
          </p>
        )}
        {warnings.map((w) => (
          <p key={w} role="alert" className="text-[var(--warning,#d97706)]">
            {w}
          </p>
        ))}
        {view.ok && warnings.length === 0 && <p className="text-[var(--text-faint)]">{tr("barcodeFields.drawnAsVectorsItPrintsAt")}</p>}
      </div>
    </div>
  );
};

export default BarcodeFields;
