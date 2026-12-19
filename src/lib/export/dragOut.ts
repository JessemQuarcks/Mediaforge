/**
 * Dragging a layer out of the editor, onto the desktop or into a folder, to
 * export it there.
 *
 * A browser hands a file to the place it is dropped only if the drag carries
 * it from its first moment (`dragstart`), and drawing a layer takes longer
 * than that. So the file is made ahead: as soon as a drag looks likely — a
 * press on a layer's row, Alt held over the canvas — the layer is exported
 * in the background, and the drag that follows carries the finished file.
 *
 * Handing a file over this way (the `DownloadURL` drag type) is something
 * Chromium browsers do — Chrome, Edge, Brave, Opera. Elsewhere, or when the
 * drag starts before the file is ready, a drag that ends outside the window
 * saves the file as a download instead: the layer is exported either way.
 */
import { useCallback, useEffect, useMemo, useRef } from "react";
import type { LabelDesign } from "../../types";
import type { LayerState } from "../layers";
import { expandSelection, topLevelItems } from "../layers";
import type { ExportFormat, ExportJob, ExportSettings } from "./plan";
import { DEFAULT_EXPORT, EXPORT_SETTINGS_KEY, FORMATS, formatBytes, formatInfo, sanitizeSettings } from "./plan";
import { ExportError, isAbort, runExport, saveBlob, supportsWebp } from "./render";
import { tr } from "../../i18n";

/** A dragged-out layer is a picture file (SVG is File ▸ Export's). */
export const DRAG_OUT_FORMATS: ExportFormat[] = FORMATS.map((f) => f.value).filter((f) => f !== "svg");
export const DEFAULT_DRAG_OUT_FORMAT: ExportFormat = "png";

/**
 * What a quick export of `ids` (layers and groups, as selected) is: the
 * layers it covers, and what it is called — the layer's or group's own name,
 * or for several, how many there are.
 */
export const layerExportTarget = (
  ids: string[],
  state: LayerState
): { layerIds: string[]; only: NonNullable<ExportJob["only"]> } | null => {
  const top = topLevelItems(ids, state);
  const layerIds = expandSelection(top, state);
  if (!layerIds.length) return null;
  if (top.length === 1) {
    const group = state.groups.find((g) => g.id === top[0]);
    if (group) return { layerIds, only: { name: group.name, kind: "group" } };
    const layer = state.elements.find((e) => e.id === top[0]);
    if (layer) return { layerIds, only: { name: layer.name, kind: "layer" } };
  }
  return { layerIds, only: { name: tr("export.dragOut.countLayers", { count: layerIds.length }), kind: "layers" } };
};

/** The settings a dragged-out layer is exported with: File ▸ Export's last resolution, quality and profile, in `format`. */
export const dragOutSettings = (format: ExportFormat, design: Pick<LabelDesign, "resolution">, stored: unknown): ExportSettings => {
  const base = sanitizeSettings(stored);
  return {
    ...base,
    format: format === "webp" && !supportsWebp() ? "png" : format,
    source: "selection",
    dpi: design.resolution ?? base.dpi ?? DEFAULT_EXPORT.dpi,
    transparent: true,
    annotations: false,
    color: "rgb",
  };
};

const storedSettings = (): unknown => {
  try {
    return JSON.parse(localStorage.getItem(EXPORT_SETTINGS_KEY) ?? "null");
  } catch {
    return null;
  }
};

/** The `DownloadURL` drag payload: "type:name:url". The name can hold no colon (export names never do). */
export const downloadUrlPayload = (mime: string, filename: string, url: string) => `${mime}:${filename.replace(/:/g, "")}:${url}`;

/** Chromium browsers take a `DownloadURL` drag; others ignore it. */
export const takesDownloadUrl = (): boolean => {
  if (typeof navigator === "undefined") return false;
  const brands = (navigator as Navigator & { userAgentData?: { brands?: { brand: string }[] } }).userAgentData?.brands;
  if (brands?.length) return brands.some((b) => b.brand === "Chromium");
  return /Chrome\//.test(navigator.userAgent) && !/Edge\//.test(navigator.userAgent);
};

/** Whether a drag ended outside the editor's window. */
export const endedOutside = (e: { clientX: number; clientY: number }, win: { innerWidth: number; innerHeight: number }) =>
  e.clientX < 0 || e.clientY < 0 || e.clientX > win.innerWidth || e.clientY > win.innerHeight;

interface Prepared {
  key: string;
  /** The design's layers when this was made: any edit makes a new array, and this stale. */
  elements: unknown;
  abort: AbortController;
  done: Promise<void>;
  file?: { blob: Blob; url: string; filename: string; mime: string };
  /** A small picture of it, to show under the pointer while it is dragged. */
  thumb?: HTMLImageElement;
  error?: string;
}

/** Longest side of the picture shown under the pointer, px. */
const THUMB_PX = 140;

const thumbnail = async (blob: Blob): Promise<HTMLImageElement | undefined> => {
  if (typeof createImageBitmap !== "function") return undefined;
  const bitmap = await createImageBitmap(blob);
  const k = Math.min(1, THUMB_PX / Math.max(bitmap.width, bitmap.height));
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(bitmap.width * k));
  canvas.height = Math.max(1, Math.round(bitmap.height * k));
  canvas.getContext("2d")?.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  bitmap.close();
  const img = new Image();
  img.src = canvas.toDataURL("image/png");
  await img.decode();
  return img;
};

export interface DragOutApi {
  /** A drag of these layers looks likely: start making their file. */
  prepare: (ids: string[]) => void;
  /** A drag of these layers has started: give it their file, if it is ready. `image`: show its picture under the pointer. */
  start: (event: { dataTransfer: DataTransfer | null }, ids: string[], opts?: { image?: boolean }) => void;
  /** The drag is over. Ended outside the window with no file handed over, the file is saved as a download. */
  end: (event: { clientX: number; clientY: number }) => void;
}

export const useDragOut = ({
  job,
  format,
  notify,
}: {
  /** The export of these layers as the editor stands, or null when they are nothing to export. */
  job: (ids: string[]) => ExportJob | null;
  format: ExportFormat;
  notify: (tone: "info" | "error", message: string) => void;
}): DragOutApi => {
  const live = useRef({ job, format, notify });
  live.current = { job, format, notify };
  const prepared = useRef<Prepared | null>(null);
  /** The drag in progress: what it carries, and whether the browser was given the file. */
  const drag = useRef<{ entry: Prepared | null; handed: boolean } | null>(null);

  const drop = (entry: Prepared | null) => {
    if (!entry) return;
    entry.abort.abort();
    // A drop reads the URL after the drag ends: give it time.
    const url = entry.file?.url;
    if (url) window.setTimeout(() => URL.revokeObjectURL(url), 60_000);
  };
  useEffect(() => () => drop(prepared.current), []);

  const ensure = useCallback((ids: string[]): Prepared | null => {
    const { format: f } = live.current;
    const j = live.current.job(ids);
    if (!j) return null;
    const key = JSON.stringify([j.design.id, j.layerIds, f, j.number]);
    const current = prepared.current;
    if (current && current.key === key && current.elements === j.design.elements && !current.error) return current;
    drop(current);
    const abort = new AbortController();
    const settings = dragOutSettings(f, j.design, storedSettings());
    const entry: Prepared = { key, elements: j.design.elements, abort, done: Promise.resolve() };
    entry.done = runExport(j, settings, { signal: abort.signal })
      .then(async (result) => {
        if (abort.signal.aborted) return;
        const mime = formatInfo(settings.format).mime;
        entry.file = { blob: result.blob, url: URL.createObjectURL(result.blob), filename: result.filename, mime };
        if (settings.format !== "pdf") entry.thumb = await thumbnail(result.blob).catch(() => undefined);
      })
      .catch((e) => {
        if (abort.signal.aborted || isAbort(e)) return;
        entry.error = e instanceof ExportError ? e.message : tr("export.dragOut.theLayerCouldNotBeExported");
      });
    prepared.current = entry;
    return entry;
  }, []);

  const prepare = useCallback((ids: string[]) => void ensure(ids), [ensure]);

  const start = useCallback<DragOutApi["start"]>(
    (event, ids, opts) => {
      const entry = ensure(ids);
      drag.current = { entry, handed: false };
      const dt = event.dataTransfer;
      if (!entry?.file || !dt) return;
      try {
        dt.effectAllowed = "copyMove";
        dt.setData("DownloadURL", downloadUrlPayload(entry.file.mime, entry.file.filename, entry.file.url));
        if (opts?.image && entry.thumb) dt.setDragImage(entry.thumb, entry.thumb.width / 2, entry.thumb.height / 2);
        drag.current.handed = takesDownloadUrl();
      } catch {
        // A browser that refuses the type: the drop falls back to a download.
      }
    },
    [ensure]
  );

  const end = useCallback<DragOutApi["end"]>((event) => {
    const d = drag.current;
    drag.current = null;
    if (!d?.entry || d.handed || !endedOutside(event, window)) return;
    const { entry } = d;
    const { notify: say } = live.current;
    void entry.done.then(() => {
      if (entry.error) return say("error", entry.error);
      if (!entry.file) return;
      saveBlob(entry.file.blob, entry.file.filename);
      say("info", tr("export.dragOut.savedFilenameSizeToDownloads", { filename: entry.file.filename, size: formatBytes(entry.file.blob.size) }));
    });
  }, []);

  // One object for good: the panels it is handed to need not draw again for it.
  return useMemo(() => ({ prepare, start, end }), [prepare, start, end]);
};
