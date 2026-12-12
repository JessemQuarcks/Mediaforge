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
    { label: "A value typed here", value: TYPED },
    { label: "The serial number", value: SERIAL },
    ...layers.map((l: LabelElement) => ({ label: `Layer: ${l.name}${l.type === "number" ? " (serial number)" : ""}`, value: layerKey(l.id) })),
    // A tie to a layer that is gone still shows, as what it is.
    ...(from?.kind === "layer" && !isSourceLayer(tied) ? [{ label: "A layer that was deleted", value: sourceKey }] : []),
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
      <Select label="Kind" value={el.symbology} options={SYMBOLOGIES.map((s) => ({ label: s.label, value: s.id }))} onChange={(next) => onChange(symbologyPatch(el, next, design))} hint={def.holds} />

      <Select
        label="Value from"
        value={sourceKey}
        options={sources}
        onChange={pickSource}
        hint={
          !from
            ? undefined
            : from.kind === "serial"
              ? "Each printed label gets the code for its own number."
              : isSourceLayer(tied)
                ? `The code is remade from whatever “${tied.name}” prints — on every label of a run, and for every row of a CSV.`
                : undefined
        }
      />
      {!from &&
        (def.kind === "matrix" ? (
          <TextArea label="Value" value={el.value} onChange={(v) => onChange({ value: v.slice(0, MAX_BARCODE_VALUE) })} />
        ) : (
          <TextInput label="Value" value={el.value} onChange={(v) => onChange({ value: v.slice(0, MAX_BARCODE_VALUE) })} />
        ))}
      {from?.kind === "serial" && (
        <>
          <div className="grid grid-cols-2 gap-2">
            <TextInput label="Prefix" value={from.prefix} onChange={(prefix) => onChange({ valueFrom: { ...from, prefix: prefix.slice(0, 40) } })} />
            <TextInput label="Suffix" value={from.suffix} onChange={(suffix) => onChange({ valueFrom: { ...from, suffix: suffix.slice(0, 40) } })} />
          </div>
          <NumberInput
            label="Pad to digits"
            value={from.padTo}
            min={0}
            max={12}
            step={1}
            integer
            allowMin
            hint={el.symbology === "ean13" ? "EAN-13 needs 12 digits in all: pad to 12, less the prefix." : undefined}
            onChange={(padTo) => onChange({ valueFrom: { ...from, padTo } })}
          />
        </>
      )}

      {def.kind === "matrix" ? (
        sizeField("Size", Math.min(el.width, el.height), (mm) => onChange({ width: mm, height: mm }))
      ) : (
        <div className="grid grid-cols-2 gap-2">
          {sizeField("Width", el.width, (width) => onChange({ width }))}
          {sizeField("Height", el.height, (height) => onChange({ height }))}
        </div>
      )}
      <NumberInput
        label="Quiet zone"
        suffix="modules"
        value={el.quietZone}
        min={0}
        max={MAX_QUIET_ZONE}
        step={1}
        integer
        allowMin
        hint={`The clear margin on each side${view.ok ? `: ${round(el.quietZone * view.layout.moduleMm, 2)} mm here` : ""}. ${def.label} asks for at least ${def.minQuiet}.`}
        onChange={(quietZone) => onChange({ quietZone })}
      />
      {def.kind === "matrix" ? (
        <Select
          label="Error correction"
          value={errorLevelOf(el)}
          options={QR_ERROR_LEVELS}
          hint="How much of the code can be damaged or covered and still scan. More makes a denser code."
          onChange={(level) => onChange({ errorLevel: level === "M" ? undefined : level })}
        />
      ) : (
        <Toggle label="Print the value under the bars" checked={showsText(el)} onChange={(on) => onChange({ showText: on ? undefined : false })} />
      )}

      <div data-testid="barcode-status" className="flex flex-col gap-1.5 rounded-[6px] border border-[var(--border)] bg-[var(--surface-2)] px-2.5 py-2 text-[11px] leading-snug">
        {view.value !== null && (
          <p className="text-[var(--text-dim)]">
            {from ? `On label #${previewNumber} it says ` : "Says "}
            <span data-testid="barcode-value" className="break-all font-medium text-[var(--text)]">
              {view.value === "" ? "(nothing)" : view.value.length > 120 ? `${view.value.slice(0, 120)}…` : view.value}
            </span>
          </p>
        )}
        {view.ok ? (
          <p className="text-[var(--text-faint)]">
            {def.kind === "matrix"
              ? `Version ${view.symbol.kind === "matrix" ? view.symbol.qr.version : ""} · ${view.layout.modules.across} × ${view.layout.modules.down} modules of ${round(view.layout.moduleMm, 3)} mm`
              : `${view.layout.modules.across} modules · narrowest bar ${round(view.layout.moduleMm, 3)} mm`}
          </p>
        ) : (
          <p role="alert" className="text-[var(--danger)]">
            {view.error} Nothing is printed for this layer until it is fixed.
          </p>
        )}
        {warnings.map((w) => (
          <p key={w} role="alert" className="text-[var(--warning,#d97706)]">
            {w}
          </p>
        ))}
        {view.ok && warnings.length === 0 && <p className="text-[var(--text-faint)]">Drawn as vectors: it prints at the printer's full resolution.</p>}
      </div>
    </div>
  );
};

export default BarcodeFields;
