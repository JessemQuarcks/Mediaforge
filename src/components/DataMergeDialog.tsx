import { useMemo, useRef, useState } from "react";
import type { DragEvent } from "react";
import type { DataBinding, LabelDesign, PrintData, PrintSettings } from "../types";
import { Modal } from "./Dialogs";
import { Button, Select, Toggle } from "./controls";
import Label from "./Label";
import { BindingsEditor, RecordPanel } from "./DataBindings";
import { readCsvFile } from "../lib/csv";
import {
  PAGE_MARGIN,
  PAPERS,
  applyRow,
  buildPrintData,
  dataLayers,
  guessMapping,
  sheetLayout,
  toTable,
} from "../lib/printData";
import { applyRecord, bindingDecides, overriddenCount, remapBindings, shiftOverrides, without } from "../lib/dataRules";
import { MAX_COUNT } from "../lib/storage";
import { PX_PER_MM } from "../lib/units";
import { tr } from "../i18n";

/** The preview sheet is scaled to fit a box this size, in px. */
const PREVIEW_BOX = { width: 560, height: 520 };
const NONE = -1;

interface Source {
  fileName: string;
  /** Every row of the file, the first included. */
  raw: string[][];
  /** The file had more rows than a run can print. */
  truncated: boolean;
}

/** The rows a run already uses, as a file would give them (names in the first row). */
const sourceOf = (data: PrintData): Source => ({
  fileName: data.fileName,
  raw: [data.columns, ...data.rows],
  truncated: false,
});

/**
 * File ▸ Labels from CSV… — load a spreadsheet saved as CSV, point its
 * columns at text layers, bind other layers' visibility, colour or picture
 * to it (outright, or by rules), and see the sheets it fills before anything
 * is kept. The preview steps through the records one at a time, and a record
 * the data has wrong can be put right there by itself. Nothing about the run
 * changes until "Use these rows".
 *
 * Only the sheet on show is drawn, so the preview costs the same for thirty
 * rows as for three thousand.
 */
const DataMergeDialog = ({
  design,
  print,
  onApply,
  onClose,
}: {
  design: LabelDesign;
  print: PrintSettings;
  onApply: (data: PrintData) => void;
  onClose: () => void;
}) => {
  const layers = useMemo(() => dataLayers(design), [design]);
  const current = print.data?.designId === design.id ? print.data : undefined;

  const [source, setSource] = useState<Source | null>(() => (current ? sourceOf(current) : null));
  const [hasHeader, setHasHeader] = useState(true);
  const [mapping, setMapping] = useState<Record<string, number>>(() => current?.mapping ?? {});
  const [paperId, setPaperId] = useState(PAPERS[0].id);
  const [bindings, setBindings] = useState<DataBinding[]>(() => current?.bindings ?? []);
  /** Row index → what is put right for that record alone. */
  const [overrides, setOverrides] = useState<Record<string, Record<string, string>>>(() => current?.overrides ?? {});
  /** The record on show: the sheet drawn is the one it is on. */
  const [record, setRecord] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const [reading, setReading] = useState(false);
  const [dragging, setDragging] = useState(false);
  const fileInput = useRef<HTMLInputElement>(null);
  /** The newest file asked for: a slower, older read never overwrites it. */
  const request = useRef(0);

  const table = useMemo(() => (source ? toTable(source.raw, hasHeader) : null), [source, hasHeader]);
  const rowCount = table?.rows.length ?? 0;
  const width = table?.columns.length ?? 0;
  /** The columns some layer shows. */
  const usedColumns = useMemo(
    () => [...new Set(layers.map((l) => mapping[l.id] ?? NONE).filter((c) => c >= 0 && c < width))],
    [layers, mapping, width]
  );
  const mappedCount = layers.filter((l) => usedColumns.includes(mapping[l.id] ?? NONE)).length;
  /** Bindings that read the data and whose layer is still there. */
  const boundCount = bindings.filter((b) => bindingDecides(b) && design.elements.some((e) => e.id === b.layerId)).length;

  const load = async (file: File | undefined) => {
    if (!file) return;
    const id = (request.current += 1);
    setReading(true);
    setError(null);
    try {
      // One more than fits, so a longer file is noticed (the first row may be names).
      const raw = await readCsvFile(file, MAX_COUNT + 2);
      if (id !== request.current) return;
      const truncated = raw.length > MAX_COUNT + 1;
      const next: Source = { fileName: file.name, raw: truncated ? raw.slice(0, MAX_COUNT + 1) : raw, truncated };
      const columns = toTable(next.raw, true).columns;
      // Rules made for the last file follow their columns, by name, into this one; its records are other records.
      setBindings((prev) => remapBindings(prev, table?.columns ?? [], columns));
      setOverrides({});
      setSource(next);
      setHasHeader(true);
      setMapping(guessMapping(layers, columns));
      setRecord(0);
    } catch (e) {
      if (id === request.current) setError(e instanceof Error ? e.message : "That file could not be read.");
    } finally {
      if (id === request.current) setReading(false);
    }
  };

  const onDrop = (e: DragEvent) => {
    e.preventDefault();
    setDragging(false);
    void load(e.dataTransfer.files[0]);
  };

  const paper = PAPERS.find((p) => p.id === paperId) ?? PAPERS[0];
  const layout = sheetLayout(design, print.gap, paper);
  const pages = Math.max(1, Math.ceil(rowCount / layout.perPage));
  const shownRecord = Math.max(0, Math.min(record, rowCount - 1));
  const shownPage = Math.min(Math.floor(shownRecord / layout.perPage), pages - 1);
  const first = shownPage * layout.perPage;
  const scale = Math.min(
    PREVIEW_BOX.width / (paper.width * PX_PER_MM),
    PREVIEW_BOX.height / (paper.height * PX_PER_MM)
  );

  // Only this sheet's labels: the rest are never built.
  const pageLabels = useMemo(
    () =>
      (table?.rows.slice(first, first + layout.perPage) ?? []).map((row, i) => ({
        index: first + i,
        design: applyRecord(applyRow(design, mapping, row), row, bindings, overrides[first + i]),
      })),
    [table, first, layout.perPage, design, mapping, bindings, overrides]
  );
  const overridden = overriddenCount(overrides);

  const setOverride = (key: string, value: string | undefined) =>
    setOverrides((prev) => {
      const rest = without(prev[shownRecord] ?? {}, key);
      const next = value === undefined ? rest : { ...rest, [key]: value };
      const others = without(prev, String(shownRecord));
      return Object.keys(next).length ? { ...others, [shownRecord]: next } : others;
    });

  const emptyCells = useMemo(() => {
    let n = 0;
    for (const row of table?.rows ?? []) for (const c of usedColumns) if (!row[c]) n += 1;
    return n;
  }, [table, usedColumns]);

  const columnOptions = [
    { label: tr("dataMergeDialog.keepTheLayersOwnText"), value: NONE },
    ...(table?.columns ?? []).map((name, i) => ({ label: name, value: i })),
  ];

  const canApply = !!table && rowCount > 0 && mappedCount + boundCount > 0;
  const apply = () => {
    if (!table || !source || !canApply) return;
    onApply(buildPrintData(design, source.fileName, table, mapping, { bindings, overrides }));
    onClose();
  };

  return (
    <Modal title={tr("dataMergeDialog.labelsFromCsv")} onClose={onClose} width="62rem">
      <div
        className="flex gap-5"
        onDragOver={(e) => {
          e.preventDefault();
          setDragging(true);
        }}
        onDragLeave={() => setDragging(false)}
        onDrop={onDrop}
      >
        {/* ---------- File and columns ---------- */}
        <div className="flex max-h-[50rem] w-[19rem] shrink-0 flex-col gap-4 overflow-y-auto pr-1">
          <div
            className={`flex flex-col items-center gap-2 rounded-[var(--radius)] border border-dashed px-3 py-4 text-center ${
              dragging ? "border-[var(--accent)] bg-[var(--accent-soft)]" : "border-[var(--border-strong)] bg-[var(--surface-2)]"
            }`}
          >
            {source ? (
              <p className="text-[12px] font-medium text-[var(--text)]" data-testid="csv-summary">
                {tr("dataMergeDialog.filenameRowcountRowRows", { fileName: source.fileName, rowCount })}
              </p>
            ) : (
              <p className="text-[11px] leading-snug text-[var(--text-dim)]">
                {tr("dataMergeDialog.dropACsvFileHereSpreadsheet")}
              </p>
            )}
            <Button onClick={() => fileInput.current?.click()} disabled={reading}>
              {reading ? tr("common.reading") : source ? tr("dataMergeDialog.chooseAnotherFile") : tr("dataMergeDialog.chooseACsvFile")}
            </Button>
            <input
              ref={fileInput}
              type="file"
              accept=".csv,.tsv,.txt,text/csv,text/tab-separated-values,text/plain"
              aria-label={tr("dataMergeDialog.csvFile")}
              className="hidden"
              onChange={(e) => {
                void load(e.target.files?.[0]);
                e.target.value = "";
              }}
            />
          </div>
          {error && (
            <p role="alert" className="text-[11px] font-medium leading-snug text-[var(--danger)]">
              {error}
            </p>
          )}
          {source?.truncated && (
            <p className="text-[11px] leading-snug text-[var(--text-dim)]">
              {tr("dataMergeDialog.thatFileHasMoreRowsThan", { maxCount: MAX_COUNT })}
            </p>
          )}

          {table && (
            <>
              <Toggle
                label={tr("dataMergeDialog.firstRowIsColumnNames")}
                checked={hasHeader}
                onChange={(next) => {
                  setHasHeader(next);
                  // The first row joins the records, or leaves them: what was put right stays with its record.
                  setOverrides((prev) => shiftOverrides(prev, next ? -1 : 1));
                  setRecord(0);
                }}
              />
              <div className="flex flex-col gap-3">
                <h3 className="text-[10px] font-semibold uppercase tracking-[0.07em] text-[var(--text-faint)]">
                  {tr("dataMergeDialog.layersFilledFromTheFile")}
                </h3>
                {layers.length === 0 ? (
                  <p className="text-[11px] leading-snug text-[var(--text-dim)]">
                    {tr("dataMergeDialog.thisDesignHasNoTextLayers")}
                  </p>
                ) : (
                  layers.map((layer) => (
                    <Select
                      key={layer.id}
                      label={layer.type === "number" ? tr("dataMergeDialog.nameSerialNumber", { name: layer.name }) : layer.name}
                      value={Math.min(mapping[layer.id] ?? NONE, table.columns.length - 1)}
                      options={columnOptions}
                      onChange={(column) => setMapping((prev) => ({ ...prev, [layer.id]: column }))}
                    />
                  ))
                )}
                {layers.some((l) => l.type === "number") && (
                  <p className="text-[11px] leading-snug text-[var(--text-faint)]">
                    {tr("dataMergeDialog.aSerialNumberWithNoColumn")}
                  </p>
                )}
              </div>
              <BindingsEditor design={design} columns={table.columns} rows={table.rows} bindings={bindings} onChange={setBindings} />
            </>
          )}
        </div>

        {/* ---------- The filled sheet ---------- */}
        <div className="flex min-w-0 flex-1 flex-col gap-3">
          <div className="flex items-end justify-between gap-3">
            <div className="w-44">
              <Select
                label={tr("dataMergeDialog.previewOn")}
                value={paperId}
                options={PAPERS.map((p) => ({ label: p.label, value: p.id }))}
                onChange={setPaperId}
              />
            </div>
            <div className="flex items-center gap-2">
              <Button disabled={shownPage === 0} onClick={() => setRecord((shownPage - 1) * layout.perPage)}>
                {tr("dataMergeDialog.previous")}
              </Button>
              <span className="min-w-[9rem] text-center text-[11px] text-[var(--text-dim)]" aria-live="polite">
                {rowCount > 0
                  ? tr("dataMergeDialog.sheetShownpageOfPagesRowsFirst", { shownPage: shownPage + 1, pages, first: first + 1, first2: Math.min(first + layout.perPage, rowCount) })
                  : tr("dataMergeDialog.noRowsYet")}
              </span>
              <Button disabled={shownPage >= pages - 1} onClick={() => setRecord((shownPage + 1) * layout.perPage)}>
                {tr("dataMergeDialog.next")}
              </Button>
            </div>
          </div>

          <div
            className="flex items-center justify-center rounded-[var(--radius)] bg-[var(--surface-3)] p-4"
            style={{ minHeight: PREVIEW_BOX.height + 32 }}
          >
            {/* The page at its real size, shrunk to fit: labels flow exactly as the print sheet lays them out. */}
            <div
              className="relative shrink-0 overflow-hidden bg-white shadow-lg"
              style={{ width: paper.width * PX_PER_MM * scale, height: paper.height * PX_PER_MM * scale }}
            >
              <div
                data-testid="sheet-preview"
                style={{
                  width: `${paper.width}mm`,
                  height: `${paper.height}mm`,
                  padding: `${PAGE_MARGIN}mm`,
                  boxSizing: "border-box",
                  display: "flex",
                  flexWrap: "wrap",
                  alignItems: "flex-start",
                  alignContent: "flex-start",
                  gap: `${print.gap}mm`,
                  transform: `scale(${scale})`,
                  transformOrigin: "top left",
                }}
              >
                {pageLabels.map(({ index, design: filled }) => {
                  const selected = index === shownRecord;
                  return (
                    // Click a label to make it the record on show. No text of its own: the label is all there is to read.
                    <div
                      key={index}
                      role="button"
                      tabIndex={0}
                      aria-label={tr("dataMergeDialog.recordIndex", { index: index + 1 })}
                      aria-pressed={selected}
                      data-overridden={overrides[index] ? "" : undefined}
                      onClick={() => setRecord(index)}
                      onKeyDown={(e) => {
                        if (e.key !== "Enter" && e.key !== " ") return;
                        e.preventDefault();
                        setRecord(index);
                      }}
                      style={{
                        position: "relative",
                        flex: "none",
                        cursor: "pointer",
                        // Drawn at the page's scale: keep the ring the same on screen whatever the paper.
                        outline: selected ? `${2 / scale}px solid var(--accent)` : undefined,
                        outlineOffset: `${1 / scale}px`,
                      }}
                    >
                      <Label design={filled} number={print.startNumber + index} hidePlaceholders />
                      {overrides[index] && (
                        <div
                          aria-hidden="true"
                          style={{
                            position: "absolute",
                            top: 0,
                            right: 0,
                            width: `${8 / scale}px`,
                            height: `${8 / scale}px`,
                            borderRadius: "50%",
                            background: "var(--accent)",
                            transform: "translate(40%, -40%)",
                          }}
                        />
                      )}
                    </div>
                  );
                })}
              </div>
            </div>
          </div>

          {table && rowCount > 0 && (
            <RecordPanel
              design={design}
              columns={table.columns}
              row={table.rows[shownRecord] ?? []}
              index={shownRecord}
              count={rowCount}
              mapping={mapping}
              bindings={bindings}
              overrides={overrides[shownRecord] ?? {}}
              onOverride={setOverride}
              onReset={() => setOverrides((prev) => without(prev, String(shownRecord)))}
              onStep={(by) => setRecord(Math.max(0, Math.min(rowCount - 1, shownRecord + by)))}
            />
          )}

          <p className="text-[11px] leading-snug text-[var(--text-faint)]">
            {tr("dataMergeDialog.columnsRowsLabelsPerLabelSheet", { columns: layout.columns, rows: layout.rows, label: paper.label, pageMargin: PAGE_MARGIN })}
            {emptyCells > 0 && (
              <strong className="font-medium text-[var(--text-dim)]">
                {tr("dataMergeDialog.emptycellsCellIsEmptyInThe", { emptyCells })}
              </strong>
            )}
            {overridden > 0 && (
              <strong className="font-medium text-[var(--text-dim)]" data-testid="override-count">
                {tr("dataMergeDialog.countRecordsAreOverridden", { count: overridden })}
              </strong>
            )}
          </p>
        </div>
      </div>

      <div className="mt-4 flex items-center justify-end gap-2">
        {table && mappedCount + boundCount === 0 && (
          <span className="mr-auto text-[11px] text-[var(--text-dim)]">{tr("dataMergeDialog.pointAtLeastOneColumnA")}</span>
        )}
        <Button onClick={onClose}>{tr("common.cancel")}</Button>
        <Button variant="primary" disabled={!canApply} onClick={apply}>
          {canApply ? tr("dataMergeDialog.useTheseRowcountRowRows", { rowCount }) : tr("dataMergeDialog.useTheseRows")}
        </Button>
      </div>
    </Modal>
  );
};

export default DataMergeDialog;
