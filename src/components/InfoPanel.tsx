/**
 * The Info panel, as Photoshop's: two colour readouts for the pixel under
 * the pointer, where the pointer is, and the size of whatever is selected,
 * dragged or transformed — then the Measure tool's readings, the selected
 * layer's details, the document's status and a line about the tool in hand.
 *
 * What follows the pointer is read from stores outside React state, so only
 * the few numbers that change are drawn again as the mouse moves.
 */
import { useEffect, useMemo, useRef, useState } from "react";
import type { ReactNode } from "react";
import type { LabelDesign, LabelElement, MeasureLine } from "../types";
import { boundsOf } from "../lib/align";
import { colorModeOf, colorModeTag } from "../lib/colorMode";
import type { PrintCondition } from "../lib/color/condition";
import type { Proofed, ProofSettings } from "../lib/color/proof";
import { prover } from "../lib/color/proof";
import { WORKING_SPACE_NAME } from "../lib/color/srgbProfile";
import type { TransformValues } from "../lib/freeTransform";
import { MM_PER_INCH } from "../lib/imageSize/model";
import type { InfoColorMode, InfoPanelPrefs, InfoStatusItem, InfoUnit, InkContext, ReadoutRow, ShownUnit } from "../lib/info/readouts";
import {
  DEFAULT_INFO_PANEL,
  INFO_COLOR_MODES,
  INFO_STATUS_ITEMS,
  INFO_UNITS,
  colorReadout,
  documentPixels,
  formatDegrees,
  formatLength,
  measureInfo,
  pixelAt,
  ppiOf,
  shownUnit,
} from "../lib/info/readouts";
import { useInfoGesture } from "../lib/info/store";
import { blendModeLabel } from "../lib/layerStyle";
import { formatBytes, imageSize } from "../lib/memory";
import { usePointerMm, usePointerOver } from "../lib/pointerStore";
import { composeRgba } from "../lib/selection/compose";
import { Button, Toggle } from "./controls";
import { Modal } from "./Dialogs";
import { Icon } from "./icons";
import type { IconName } from "./icons";
import { tr } from "../i18n";
import { formatCount, formatNumber } from "../i18n/format";
import { ResetToDefaults } from "./ResetToDefaults";
import { sameSettings } from "../lib/sameSettings";

export interface InfoPanelProps {
  /** The label as the canvas shows it. */
  design: LabelDesign;
  /** The serial number the canvas is previewing. */
  number: number;
  /** The selected layers, bottom to top. */
  selected: LabelElement[];
  /** The pixel selection's bounds, label mm; null without one. */
  selectionBox: { x: number; y: number; width: number; height: number } | null;
  /** Free Transform's numbers while it is open (null once distorted, or closed). */
  transform: TransformValues | null;
  /** The measurement to read: the picked one, else the last made. */
  measure: MeasureLine | null;
  /** How many Count tool markers there are. */
  counts: number;
  toolLabel: string;
  hint: string;
  /** The canvas zoom, 1 = 100%. */
  scale: number;
  /** The print condition colours are separated for, and how. */
  condition: PrintCondition;
  proofSettings: ProofSettings;
  /** The canvas is showing the design as it prints. */
  proofing: boolean;
  prefs: InfoPanelPrefs;
  onPrefs: (patch: Partial<InfoPanelPrefs>) => void;
}

/* ---------------------------------------------------------------------
 * Names
 * ------------------------------------------------------------------ */

const modeLabel = (mode: InfoColorMode): string => {
  switch (mode) {
    case "actual":
      return tr("infoPanel.actualColour");
    case "proof":
      return tr("infoPanel.proofColour");
    case "grayscale":
      return tr("infoPanel.grayscale");
    case "rgb":
      return tr("infoPanel.rgbColour");
    case "web":
      return tr("infoPanel.webColour");
    case "hsb":
      return tr("infoPanel.hsbColour");
    case "cmyk":
      return tr("infoPanel.cmykColour");
    case "lab":
      return tr("infoPanel.labColour");
    default:
      return tr("infoPanel.totalInk");
  }
};

const unitLabel = (unit: InfoUnit): string => {
  switch (unit) {
    case "document":
      return tr("infoPanel.rulerUnits");
    case "mm":
      return tr("imageSize.millimetres");
    case "cm":
      return tr("imageSize.centimetres");
    case "in":
      return tr("imageSize.inches");
    case "pt":
      return tr("imageSize.points");
    default:
      return tr("imageSize.pixels");
  }
};

const statusLabel = (item: InfoStatusItem): string => {
  switch (item) {
    case "dimensions":
      return tr("infoPanel.documentDimensions");
    case "profile":
      return tr("infoPanel.documentProfile");
    case "sizes":
      return tr("infoPanel.documentSizes");
    case "zoom":
      return tr("common.zoom");
    default:
      return tr("infoPanel.currentTool");
  }
};

const kindLabel = (el: LabelElement): string => {
  switch (el.type) {
    case "text":
      return tr("common.text");
    case "number":
      return tr("common.serialNumber");
    case "image":
      return tr("common.image");
    case "shape":
      return tr("common.shape");
    case "raster":
      return tr("infoPanel.pixelLayer");
    case "adjustment":
      return tr("infoPanel.adjustmentLayer");
    case "smart":
      return tr("common.smartObject");
    default:
      return tr("tools.barcode");
  }
};

/* ---------------------------------------------------------------------
 * The label's pixels, for the colour readouts
 * ------------------------------------------------------------------ */

/** The label is read at its own resolution, up to this many px a side. */
const MAX_SAMPLE_PX = 1400;
/** The pixels are read again once edits have paused for this long, ms. */
const SAMPLE_DELAY = 180;

interface Pixels {
  width: number;
  height: number;
  data: Uint8ClampedArray;
  pxPerMm: number;
  designId: string;
  /** The label's size when it was read, mm. */
  mmWidth: number;
  mmHeight: number;
}

/**
 * The label as pixels, for reading the colour under the pointer. Drawing it
 * costs as much as drawing the canvas, so it is drawn only while the pointer
 * is over the label, and only once edits have paused.
 */
const useLabelPixels = (design: LabelDesign, number: number, wanted: boolean): Pixels | null => {
  const [pixels, setPixels] = useState<Pixels | null>(null);
  /** What the pixels in hand were drawn from. */
  const drawn = useRef<{ design: LabelDesign; number: number } | null>(null);
  useEffect(() => {
    if (!wanted) return;
    if (drawn.current?.design === design && drawn.current.number === number) return;
    let gone = false;
    const timer = window.setTimeout(
      () => {
        const pxPerMm = Math.min(ppiOf(design) / MM_PER_INCH, MAX_SAMPLE_PX / Math.max(design.width, design.height, 1));
        void composeRgba(design, { pxPerMm, number })
          .then((rgba) => {
            if (gone || !rgba) return;
            drawn.current = { design, number };
            setPixels({ ...rgba, pxPerMm: rgba.width / design.width, designId: design.id, mmWidth: design.width, mmHeight: design.height });
          })
          .catch(() => undefined);
      },
      // The first look is at once; after that, wait for a pause.
      drawn.current ? SAMPLE_DELAY : 0
    );
    return () => {
      gone = true;
      window.clearTimeout(timer);
    };
  }, [design, number, wanted]);
  // Another label (a different tab, or a new size): what was read no longer fits.
  return pixels && pixels.designId === design.id && pixels.mmWidth === design.width && pixels.mmHeight === design.height ? pixels : null;
};

/* ---------------------------------------------------------------------
 * Pieces
 * ------------------------------------------------------------------ */

const Row = ({ label, value, title, mark }: { label: string; value: string; title?: string; mark?: string }) => (
  <div className="flex items-baseline gap-1.5 leading-[15px]" title={title} data-info-row={label}>
    <span className="w-5 shrink-0 text-right text-[var(--text-faint)]">{label}:</span>
    <span className="min-w-0 truncate tabular-nums text-[var(--text)]" data-info-value="">
      {value || " "}
      {mark && value ? <span className="text-[var(--danger)]">{mark}</span> : null}
    </span>
  </div>
);

/** A quarter of the panel: what it is, and its rows. */
const Quadrant = ({ label, head, children, footer }: { label: string; head: ReactNode; children: ReactNode; footer?: ReactNode }) => (
  <div role="group" aria-label={label} className="flex min-w-0 gap-1.5 px-2.5 py-2">
    <div className="flex w-4 shrink-0 flex-col items-center pt-px text-[var(--text-faint)]">{head}</div>
    <div className="flex min-w-0 flex-1 flex-col">
      {children}
      {footer}
    </div>
  </div>
);

/** An icon that is a menu: click it to choose what its quarter of the panel shows. */
function Picker<T extends string>({ icon, label, value, options, onChange }: { icon: IconName; label: string; value: T; options: { value: T; label: string }[]; onChange: (value: T) => void }) {
  return (
    <span className="relative flex h-4 w-4 items-center justify-center rounded-[3px] hover:bg-[var(--surface-3)] hover:text-[var(--text)]" title={label}>
      <Icon name={icon} size={12} />
      <select aria-label={label} value={value} onChange={(e) => onChange(e.target.value as T)} className="absolute inset-0 h-full w-full cursor-pointer opacity-0">
        {options.map((o) => (
          <option key={o.value} value={o.value}>
            {o.label}
          </option>
        ))}
      </select>
    </span>
  );
}

const modeOptions = () => INFO_COLOR_MODES.map((value) => ({ value, label: modeLabel(value) }));
const unitOptions = () => INFO_UNITS.map((value) => ({ value, label: unitLabel(value) }));

const Rows = ({ rows, mark }: { rows: ReadoutRow[]; mark?: string }) => (
  <>
    {rows.map((r) => (
      <Row key={r.label} label={r.label} value={r.value} mark={mark} />
    ))}
  </>
);

/** What both colour readouts are told about the document. */
interface ColorContext {
  pixels: Pixels | null;
  grayscale: boolean;
  ink: InkContext;
}

/** One colour readout: the pixel under the pointer, said the way `mode` says it. */
const ColorQuadrant = ({ which, mode, depth, color, onMode }: { which: "first" | "second"; mode: InfoColorMode; depth?: number; color: ColorContext; onMode: (mode: InfoColorMode) => void }) => {
  const pointer = usePointerMm();
  const readout = colorReadout(mode, pixelAt(color.pixels, pointer), { grayscale: color.grayscale, ink: color.ink });
  const label = which === "first" ? tr("infoPanel.firstColourReadout") : tr("infoPanel.secondColourReadout");
  return (
    <Quadrant
      label={label}
      head={<Picker icon="eyedropper" label={label} value={mode} options={modeOptions()} onChange={onMode} />}
      footer={depth ? <span className="mt-0.5 pl-[26px] text-[10px] text-[var(--text-faint)]">{tr("infoPanel.depthBit", { depth })}</span> : undefined}
    >
      <Rows rows={readout.rows} mark={readout.outOfGamut ? "!" : undefined} />
    </Quadrant>
  );
};

/** Where the pointer is on the label. */
const PointerQuadrant = ({ unit, shown, ppi, onUnit }: { unit: InfoUnit; shown: ShownUnit; ppi: number; onUnit: (unit: InfoUnit) => void }) => {
  const pointer = usePointerMm();
  const label = tr("infoPanel.pointerPosition");
  return (
    <Quadrant
      label={label}
      head={<Picker icon="cross" label={tr("infoPanel.units")} value={unit} options={unitOptions()} onChange={onUnit} />}
      footer={<span className="mt-0.5 pl-[26px] text-[10px] text-[var(--text-faint)]">{shown}</span>}
    >
      <Row label="X" value={pointer ? formatLength(pointer.x, shown, ppi) : ""} />
      <Row label="Y" value={pointer ? formatLength(pointer.y, shown, ppi) : ""} />
    </Quadrant>
  );
};

/* ---------------------------------------------------------------------
 * Options
 * ------------------------------------------------------------------ */

const fieldClass =
  "h-7 min-w-0 flex-1 cursor-pointer rounded-[5px] border border-[var(--border)] bg-[var(--surface-2)] px-2 text-[11px] text-[var(--text)] hover:border-[var(--border-strong)] focus:border-[var(--accent)] focus:outline-none";

function OptionSelect<T extends string>({ label, value, options, onChange }: { label: string; value: T; options: { value: T; label: string }[]; onChange: (value: T) => void }) {
  return (
    <label className="flex items-center gap-3 text-[11px] font-medium text-[var(--text-dim)]">
      <span className="w-32 shrink-0">{label}</span>
      <select value={value} onChange={(e) => onChange(e.target.value as T)} className={fieldClass}>
        {options.map((o) => (
          <option key={o.value} value={o.value}>
            {o.label}
          </option>
        ))}
      </select>
    </label>
  );
}

const Heading = ({ children }: { children: ReactNode }) => <h3 className="text-[10px] font-semibold uppercase tracking-wide text-[var(--text-faint)]">{children}</h3>;

/** Info panel options, as Photoshop's: what each readout shows, the units, and which lines of status there are. */
const InfoPanelOptions = ({ prefs, onChange, onClose }: { prefs: InfoPanelPrefs; onChange: (patch: Partial<InfoPanelPrefs>) => void; onClose: () => void }) => (
  <Modal title={tr("infoPanel.infoPanelOptions")} onClose={onClose} width="24rem">
    <div className="flex flex-col gap-4">
      <div className="flex flex-col gap-2">
        <Heading>{tr("infoPanel.colourReadouts")}</Heading>
        <OptionSelect label={tr("infoPanel.firstColourReadout")} value={prefs.first} options={modeOptions()} onChange={(first) => onChange({ first })} />
        <OptionSelect label={tr("infoPanel.secondColourReadout")} value={prefs.second} options={modeOptions()} onChange={(second) => onChange({ second })} />
      </div>
      <div className="flex flex-col gap-2">
        <Heading>{tr("infoPanel.pointerCoordinates")}</Heading>
        <OptionSelect label={tr("infoPanel.units")} value={prefs.unit} options={unitOptions()} onChange={(unit) => onChange({ unit })} />
      </div>
      <div className="flex flex-col gap-2">
        <Heading>{tr("infoPanel.show")}</Heading>
        <Toggle label={tr("infoPanel.layerDetails")} checked={prefs.showLayer} onChange={(showLayer) => onChange({ showLayer })} />
        <Toggle label={tr("infoPanel.measurements")} checked={prefs.showMeasure} onChange={(showMeasure) => onChange({ showMeasure })} />
        <Toggle label={tr("infoPanel.toolHints")} checked={prefs.showHints} onChange={(showHints) => onChange({ showHints })} />
      </div>
      <div className="flex flex-col gap-2">
        <Heading>{tr("infoPanel.statusInformation")}</Heading>
        {INFO_STATUS_ITEMS.map((item) => (
          <Toggle key={item} label={statusLabel(item)} checked={prefs.status[item]} onChange={(on) => onChange({ status: { ...prefs.status, [item]: on } })} />
        ))}
      </div>
      <div className="flex justify-between">
        <ResetToDefaults atDefaults={sameSettings(prefs, DEFAULT_INFO_PANEL)} onReset={() => onChange({ ...DEFAULT_INFO_PANEL, status: { ...DEFAULT_INFO_PANEL.status } })} />
        <Button variant="primary" onClick={onClose}>
          {tr("common.done")}
        </Button>
      </div>
    </div>
  </Modal>
);

/* ---------------------------------------------------------------------
 * The panel
 * ------------------------------------------------------------------ */

const Section = ({ label, title, children }: { label: string; title?: ReactNode; children: ReactNode }) => (
  <div role="group" aria-label={label} className="flex flex-col gap-1 border-t border-[var(--border)] px-2.5 py-2">
    <div className="flex items-baseline gap-1.5">
      <span className="shrink-0 text-[10px] font-semibold uppercase tracking-wide text-[var(--text-faint)]">{label}</span>
      {title}
    </div>
    {children}
  </div>
);

const Pair = ({ children }: { children: ReactNode }) => <div className="grid grid-cols-2 gap-x-3">{children}</div>;

const Line = ({ label, children }: { label: string; children: ReactNode }) => (
  <div className="flex items-baseline gap-1.5 leading-[15px]" data-info-line={label}>
    <span className="shrink-0 text-[var(--text-faint)]">{label}:</span>
    <span className="min-w-0 break-words tabular-nums text-[var(--text)]">{children}</span>
  </div>
);

const InfoPanel = ({ design, number, selected, selectionBox, transform, measure, counts, toolLabel, hint, scale, condition, proofSettings, proofing, prefs, onPrefs }: InfoPanelProps) => {
  const [optionsOpen, setOptionsOpen] = useState(false);
  const gesture = useInfoGesture();
  const over = usePointerOver();
  const pixels = useLabelPixels(design, number, over);

  const ppi = ppiOf(design);
  const unit = shownUnit(prefs.unit, design.unit);
  const len = (mm: number) => formatLength(mm, unit, ppi);
  const mode = colorModeOf(design);

  // Asking the print condition about a colour takes setting up: once per condition, not per pixel.
  const ink = useMemo<InkContext>(() => {
    const ask = prover(condition, proofSettings);
    // Both readouts ask about the same pixel, and a pointer crossing flat colour asks again and again.
    const seen = new Map<number, Proofed>();
    return {
      proof: (r, g, b) => {
        const key = (Math.round(r * 255) << 16) | (Math.round(g * 255) << 8) | Math.round(b * 255);
        let answer = seen.get(key);
        if (!answer) {
          if (seen.size > 2048) seen.clear();
          answer = ask(r, g, b);
          seen.set(key, answer);
        }
        return answer;
      },
      space: condition.space,
      tolerance: condition.tolerance,
    };
  }, [condition, proofSettings]);
  const color = useMemo<ColorContext>(() => ({ pixels, grayscale: mode.model === "grayscale", ink }), [pixels, mode.model, ink]);

  /* ---------- top right: a drag's numbers take the second readout's place, as in Photoshop ---------- */

  const line = gesture?.kind === "line" ? measureInfo(gesture) : null;
  let dragRows: ReadoutRow[] | null = null;
  if (gesture?.kind === "move") {
    dragRows = [
      // i18n-ignore
      { label: "ΔX", value: len(gesture.dx) },
      // i18n-ignore
      { label: "ΔY", value: len(gesture.dy) },
      { label: "A", value: formatDegrees(gesture.dx || gesture.dy ? (Math.atan2(-gesture.dy, gesture.dx) * 180) / Math.PI : 0) },
      { label: "L", value: len(Math.hypot(gesture.dx, gesture.dy)) },
    ];
  } else if (line) {
    dragRows = [
      { label: "A", value: formatDegrees(line.angle) },
      { label: line.length2 === undefined ? "L" : "L1", value: len(line.length) },
      ...(line.length2 === undefined ? [] : [{ label: "L2", value: len(line.length2) }]),
    ];
  } else if (transform) {
    dragRows = [
      { label: "W", value: `${formatNumber(transform.width, 1)}%` },
      { label: "H", value: `${formatNumber(transform.height, 1)}%` },
      { label: "A", value: formatDegrees(transform.angle) },
      ...(Math.abs(transform.skew) > 0.05 ? [{ label: "S", value: formatDegrees(transform.skew) }] : []),
    ];
  }

  /* ---------- bottom right: the size of what is dragged, selected or picked ---------- */

  const layerBox = useMemo(() => boundsOf(selected), [selected]);
  const size: { width: number; height: number; of: string } | null =
    gesture?.kind === "box"
      ? { width: gesture.width, height: gesture.height, of: tr("infoPanel.sizeOfTheDrag") }
      : line
        ? { width: line.width, height: line.height, of: tr("infoPanel.sizeOfTheDrag") }
        : selectionBox
          ? { width: selectionBox.width, height: selectionBox.height, of: tr("infoPanel.sizeOfTheSelection") }
          : layerBox
            ? { width: layerBox.width, height: layerBox.height, of: tr("infoPanel.sizeOfTheSelectedLayers") }
            : null;

  /* ---------- measure ---------- */

  const measuring = gesture?.kind === "line" && gesture.tool === "measure" ? gesture : null;
  const reading = measuring ? measureInfo(measuring) : measure ? measureInfo(measure) : null;

  /* ---------- layer ---------- */

  const layer = selected.length === 1 ? selected[0] : null;
  const layerPixels = useMemo(() => {
    if (!layer) return null;
    if (layer.type === "raster") return { width: layer.pxWidth, height: layer.pxHeight };
    if (layer.type === "image") return imageSize(layer.src);
    return null;
  }, [layer]);
  const flags = layer
    ? [
        !layer.visible && tr("infoPanel.hidden"),
        layer.mask && tr("infoPanel.mask"),
        layer.vectorMask && tr("infoPanel.vectorMask"),
        layer.linkId && tr("infoPanel.linked"),
        (layer.flipX || layer.flipY) && tr("infoPanel.flipped"),
      ].filter((f): f is string => !!f)
    : [];

  /* ---------- document ---------- */

  const doc = documentPixels(design);
  const status: Partial<Record<InfoStatusItem, ReactNode>> = {
    dimensions:
      unit === "px"
        ? tr("infoPanel.widthHeightPxAtPpi", { width: len(design.width), height: len(design.height), ppi: formatNumber(ppi, 1) })
        : tr("infoPanel.widthHeightUnitPixelsAtPpi", { width: len(design.width), height: len(design.height), unit, pxWidth: formatCount(doc.width), pxHeight: formatCount(doc.height), ppi: formatNumber(ppi, 1) }),
    profile: `${colorModeTag(mode)} · ${WORKING_SPACE_NAME}${proofing ? ` · ${tr("infoPanel.proofName", { name: condition.name })}` : ""}`,
    sizes: `${formatBytes(doc.bytes)} · ${tr("infoPanel.countLayers", { count: design.elements.length })}`,
    zoom: `${formatNumber(scale * 100, 1)}%`,
    tool: toolLabel,
  };
  const shownStatus = INFO_STATUS_ITEMS.filter((item) => prefs.status[item]);

  return (
    <div className="flex flex-col text-[11px]" data-info-panel="">
      <div className="relative grid grid-cols-2 divide-x divide-[var(--border)]">
        <ColorQuadrant which="first" mode={prefs.first} depth={mode.depth} color={color} onMode={(first) => onPrefs({ first })} />
        {dragRows ? (
          <Quadrant label={tr("infoPanel.dragReadout")} head={<Icon name={transform && !gesture ? "resize" : "move"} size={12} />}>
            <Rows rows={dragRows} />
          </Quadrant>
        ) : (
          <ColorQuadrant which="second" mode={prefs.second} color={color} onMode={(second) => onPrefs({ second })} />
        )}
      </div>
      <div className="grid grid-cols-2 divide-x divide-[var(--border)] border-t border-[var(--border)]">
        <PointerQuadrant unit={prefs.unit} shown={unit} ppi={ppi} onUnit={(next) => onPrefs({ unit: next })} />
        <Quadrant label={tr("common.size")} head={<Icon name="marqueeRect" size={12} />}>
          <Row label="W" value={size ? len(size.width) : ""} title={size?.of} />
          <Row label="H" value={size ? len(size.height) : ""} title={size?.of} />
        </Quadrant>
      </div>

      {prefs.showMeasure && (reading || counts > 0) && (
        <Section label={tr("infoPanel.measure")}>
          {reading && (
            <Pair>
              <Row label="X" value={len(reading.x)} />
              <Row label="W" value={len(reading.width)} />
              <Row label="Y" value={len(reading.y)} />
              <Row label="H" value={len(reading.height)} />
              <Row label="A" value={formatDegrees(reading.angle)} />
              <Row label={reading.length2 === undefined ? "L" : "L1"} value={`${len(reading.length)} ${unit}`} />
              {reading.length2 !== undefined && (
                <>
                  <span />
                  <Row label="L2" value={`${len(reading.length2)} ${unit}`} />
                </>
              )}
            </Pair>
          )}
          {counts > 0 && <Line label={tr("infoPanel.count")}>{formatCount(counts)}</Line>}
        </Section>
      )}

      {prefs.showLayer && (
        <Section
          label={tr("common.layer")}
          title={
            layer ? (
              <span className="min-w-0 truncate font-medium text-[var(--text)]" title={layer.name} data-info-layer-name="">
                {layer.name}
              </span>
            ) : undefined
          }
        >
          {layer ? (
            <>
              <Pair>
                <Row label="X" value={len(layer.x)} />
                <Row label="W" value={len(layer.width)} />
                <Row label="Y" value={len(layer.y)} />
                <Row label="H" value={len(layer.height)} />
              </Pair>
              <Line label={tr("common.kind")}>{kindLabel(layer)}</Line>
              {layer.rotation ? <Line label={tr("common.rotation")}>{formatDegrees(layer.rotation)}</Line> : null}
              <Line label={tr("common.opacity")}>{`${formatNumber(layer.opacity ?? 100, 0)}%`}</Line>
              <Line label={tr("common.blendMode")}>{blendModeLabel(layer.layerStyle?.blendMode ?? "normal")}</Line>
              {layerPixels && layer.width > 0 && (
                <Line label={tr("imageSize.pixels")}>
                  {tr("infoPanel.widthHeightAtPpi", { width: formatCount(layerPixels.width), height: formatCount(layerPixels.height), ppi: formatNumber((layerPixels.width / layer.width) * MM_PER_INCH, 0) })}
                </Line>
              )}
              {(layer.type === "text" || layer.type === "number") && (
                <Line label={tr("infoPanel.font")}>{tr("infoPanel.familySizePt", { family: layer.typography.fontFamily.split(",")[0].replace(/["']/g, ""), size: formatNumber(layer.typography.fontSize, 2) })}</Line>
              )}
              {flags.length > 0 && <span className="text-[var(--text-faint)]">{flags.join(" · ")}</span>}
            </>
          ) : selected.length > 1 && layerBox ? (
            <>
              <span className="text-[var(--text)]">{tr("infoPanel.countLayersSelected", { count: selected.length })}</span>
              <Pair>
                <Row label="X" value={len(layerBox.x)} />
                <Row label="W" value={len(layerBox.width)} />
                <Row label="Y" value={len(layerBox.y)} />
                <Row label="H" value={len(layerBox.height)} />
              </Pair>
            </>
          ) : (
            <span className="text-[var(--text-faint)]">{tr("infoPanel.noLayerSelected")}</span>
          )}
        </Section>
      )}

      {shownStatus.length > 0 && (
        <Section label={tr("infoPanel.document")}>
          {shownStatus.map((item) => (
            <Line key={item} label={statusLabel(item)}>
              {status[item]}
            </Line>
          ))}
        </Section>
      )}

      <div className="flex items-start gap-1.5 border-t border-[var(--border)] px-2.5 py-1.5">
        <p className="min-w-0 flex-1 leading-snug text-[var(--text-faint)]" data-info-hint="">
          {prefs.showHints ? hint : ""}
        </p>
        <button
          type="button"
          aria-label={tr("infoPanel.infoPanelOptions")}
          title={tr("infoPanel.infoPanelOptions")}
          onClick={() => setOptionsOpen(true)}
          className="flex h-5 w-5 shrink-0 items-center justify-center rounded-[4px] text-[var(--text-faint)] hover:bg-[var(--surface-3)] hover:text-[var(--text)]"
        >
          <Icon name="gear" size={12} />
        </button>
      </div>

      {optionsOpen && <InfoPanelOptions prefs={prefs} onChange={onPrefs} onClose={() => setOptionsOpen(false)} />}
    </div>
  );
};

export default InfoPanel;
