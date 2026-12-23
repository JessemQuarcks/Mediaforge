import { useEffect, useRef, useState } from "react";
import type { DragEvent } from "react";
import type { LabelDesign } from "../types";
import { Modal } from "./Dialogs";
import { Button, IconButton, Toggle } from "./controls";
import type { Layout } from "../lib/panorama";
import { LAYOUTS, MAX_PHOTOS, NO_OVERLAP, TOO_FEW } from "../lib/panorama";
import type { Merged } from "../lib/panorama/place";
import type { MergeOptions, PhotoSource } from "../lib/panorama/sources";
import { UnreadablePhoto, mergePhotos, sourceFromFile } from "../lib/panorama/sources";
import { isCancelled } from "../lib/jobs";
import { isImageFile } from "../lib/imageFiles";
import { tr } from "../i18n";
import { ResetToDefaults } from "./ResetToDefaults";

const layoutLabel = (layout: Layout): string =>
  layout === "auto" ? tr("panorama.auto") : layout === "perspective" ? tr("panorama.perspective") : layout === "cylindrical" ? tr("panorama.cylindrical") : tr("panorama.reposition");

const layoutHint = (layout: Layout): string =>
  layout === "auto"
    ? tr("panorama.autoHint")
    : layout === "perspective"
      ? tr("panorama.perspectiveHint")
      : layout === "cylindrical"
        ? tr("panorama.cylindricalHint")
        : tr("panorama.repositionHint");

const smallHeading = "text-[10px] font-semibold uppercase tracking-[0.07em] text-[var(--text-faint)]";

/**
 * File ▸ Merge to Panorama… — overlapping photos made into one: added from
 * files or taken from the selected layers, matched and aligned in the chosen
 * layout, their exposure evened out and their seams blended, cropped to a
 * clean rectangle. The result is a group with a layer per photo, each with a
 * layer mask to touch the blend up by hand.
 */
const PanoramaDialog = ({
  design,
  initial,
  onApply,
  onClose,
}: {
  design: LabelDesign;
  /** The photos it opens with: the picture layers that were selected. */
  initial: PhotoSource[];
  onApply: (merged: Merged, options: MergeOptions & { hide: string[] }) => void;
  onClose: () => void;
}) => {
  const [photos, setPhotos] = useState<PhotoSource[]>(initial);
  const [layout, setLayout] = useState<Layout>("auto");
  const [blend, setBlend] = useState(true);
  const [tones, setTones] = useState(true);
  const [crop, setCrop] = useState(true);
  const [hideSources, setHideSources] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [dragging, setDragging] = useState(false);
  const [running, setRunning] = useState<{ fraction: number; step: "reading" | "aligning" | "saving" } | null>(null);
  const fileInput = useRef<HTMLInputElement>(null);
  const stop = useRef<AbortController | null>(null);
  // Closing mid-merge stops it.
  useEffect(() => () => stop.current?.abort(), []);

  const add = async (files: File[]) => {
    setError(null);
    const pictures = files.filter(isImageFile);
    if (pictures.length < files.length) setError(tr("panorama.onlyPictures"));
    const room = MAX_PHOTOS - photos.length;
    if (pictures.length > room) setError(tr("panorama.atMostCountPhotos", { count: MAX_PHOTOS }));
    const added: PhotoSource[] = [];
    for (const file of pictures.slice(0, Math.max(0, room))) {
      try {
        added.push(await sourceFromFile(file));
      } catch (e) {
        setError(e instanceof Error ? e.message : tr("panorama.couldntReadName", { name: file.name }));
      }
    }
    setPhotos((prev) => [...prev, ...added].slice(0, MAX_PHOTOS));
  };

  const onDrop = (e: DragEvent) => {
    e.preventDefault();
    setDragging(false);
    if (!running) void add(Array.from(e.dataTransfer.files));
  };

  const hasLayers = photos.some((p) => p.kind === "layer");
  const options: MergeOptions = { layout, blend, tones, crop };

  const merge = async () => {
    if (photos.length < 2 || running) return;
    setError(null);
    const controller = new AbortController();
    stop.current = controller;
    setRunning({ fraction: 0, step: "reading" });
    try {
      const merged = await mergePhotos(photos, design, options, {
        signal: controller.signal,
        onProgress: (fraction, step) => setRunning({ fraction, step }),
      });
      if (controller.signal.aborted) return;
      onApply(merged, { ...options, hide: hasLayers && hideSources ? photos.flatMap((p) => (p.kind === "layer" ? [p.layerId] : [])) : [] });
    } catch (e) {
      if (controller.signal.aborted || isCancelled(e)) return;
      const message = e instanceof Error ? e.message : "";
      setError(
        e instanceof UnreadablePhoto
          ? tr("panorama.couldntReadName", { name: e.photo })
          : message === NO_OVERLAP
            ? tr("panorama.noOverlap")
            : message === TOO_FEW
              ? tr("panorama.addAtLeastTwo")
              : tr("panorama.mergeFailed")
      );
    } finally {
      if (stop.current === controller) stop.current = null;
      setRunning(null);
    }
  };

  const cancel = () => {
    stop.current?.abort();
    setRunning(null);
  };

  const stepText = running?.step === "reading" ? tr("panorama.readingPhotos") : running?.step === "aligning" ? tr("panorama.aligningAndBlending") : tr("panorama.makingLayers");

  return (
    <Modal title={tr("panorama.mergeToPanorama")} onClose={onClose} width="46rem" escapeCloses={!running}>
      <div
        className="flex gap-5"
        onDragOver={(e) => {
          e.preventDefault();
          if (!running) setDragging(true);
        }}
        onDragLeave={() => setDragging(false)}
        onDrop={onDrop}
      >
        {/* ---------- The photos ---------- */}
        <div className="flex min-w-0 flex-1 flex-col gap-2">
          <h3 className={smallHeading}>{tr("panorama.photosCount", { count: photos.length })}</h3>
          <div
            className={`flex min-h-[14rem] flex-col gap-1.5 rounded-[var(--radius)] border border-dashed p-2 ${
              dragging ? "border-[var(--accent)] bg-[var(--accent-soft)]" : "border-[var(--border-strong)] bg-[var(--surface-2)]"
            }`}
          >
            {photos.length === 0 ? (
              <p className="m-auto max-w-[18rem] text-center text-[11px] leading-snug text-[var(--text-dim)]">{tr("panorama.dropPhotosHere")}</p>
            ) : (
              <ul className="flex flex-col gap-1" aria-label={tr("panorama.photos")}>
                {photos.map((p) => (
                  <li key={p.key} className="flex items-center gap-2 rounded-[5px] px-1 py-0.5 text-[11px] text-[var(--text)] hover:bg-[var(--surface-3)]">
                    <img src={p.src} alt="" className="h-9 w-12 shrink-0 rounded-[3px] border border-[var(--border)] object-cover" />
                    <div className="min-w-0 flex-1">
                      <div className="truncate font-medium">{p.name}</div>
                      <div className="text-[10px] text-[var(--text-faint)]">{p.kind === "layer" ? tr("panorama.fromALayer") : tr("panorama.fromAFile")}</div>
                    </div>
                    <IconButton title={tr("panorama.removeName", { name: p.name })} danger disabled={!!running} onClick={() => setPhotos((prev) => prev.filter((x) => x.key !== p.key))}>
                      ✕
                    </IconButton>
                  </li>
                ))}
              </ul>
            )}
          </div>
          <input
            ref={fileInput}
            type="file"
            multiple
            accept="image/png,image/jpeg,image/webp,image/gif,image/bmp,image/avif"
            aria-label={tr("panorama.photoFiles")}
            className="hidden"
            onChange={(e) => {
              void add(Array.from(e.target.files ?? []));
              e.target.value = "";
            }}
          />
          <div className="flex items-center gap-2">
            <Button onClick={() => fileInput.current?.click()} disabled={!!running || photos.length >= MAX_PHOTOS}>
              {tr("panorama.addPhotos")}
            </Button>
            <span className="text-[11px] leading-snug text-[var(--text-faint)]">{tr("panorama.overlapTip")}</span>
          </div>
        </div>

        {/* ---------- How ---------- */}
        <div className="flex w-[17rem] shrink-0 flex-col gap-4">
          <div className="flex flex-col gap-1.5">
            <h3 className={smallHeading} id="panorama-layout">
              {tr("panorama.layout")}
            </h3>
            <div role="radiogroup" aria-labelledby="panorama-layout" className="flex flex-col gap-1">
              {LAYOUTS.map((l) => (
                <button
                  key={l}
                  type="button"
                  role="radio"
                  aria-checked={layout === l}
                  disabled={!!running}
                  onClick={() => setLayout(l)}
                  className={`flex flex-col items-start rounded-[var(--radius)] border px-2.5 py-1.5 text-left transition-colors ${
                    layout === l ? "border-[var(--accent)] bg-[var(--accent-soft)]" : "border-[var(--border)] bg-[var(--surface-2)] hover:border-[var(--border-strong)]"
                  }`}
                >
                  <span className="text-[11px] font-semibold text-[var(--text)]">{layoutLabel(l)}</span>
                  <span className="text-[10.5px] leading-snug text-[var(--text-dim)]">{layoutHint(l)}</span>
                </button>
              ))}
            </div>
          </div>
          <div className="flex flex-col gap-2.5">
            <Toggle label={tr("panorama.blendImagesTogether")} checked={blend} onChange={setBlend} />
            <Toggle label={tr("panorama.evenOutExposureAndColour")} checked={tones} onChange={setTones} />
            <Toggle label={tr("panorama.autoCropToARectangle")} checked={crop} onChange={setCrop} />
            {hasLayers && <Toggle label={tr("panorama.hideTheSourceLayers")} checked={hideSources} onChange={setHideSources} />}
            <p className="text-[11px] leading-snug text-[var(--text-faint)]">{blend ? tr("panorama.resultWithMasks") : tr("panorama.resultWithoutMasks")}</p>
          </div>
        </div>
      </div>

      {error && (
        <p role="alert" className="mt-3 text-[11px] font-medium leading-snug text-[var(--danger)]">
          {error}
        </p>
      )}

      <div className="mt-4 flex items-center justify-end gap-2">
        {running && (
          <div className="mr-auto flex min-w-0 flex-1 items-center gap-2">
            <div
              role="progressbar"
              aria-label={stepText}
              aria-valuemin={0}
              aria-valuemax={100}
              aria-valuenow={Math.round(running.fraction * 100)}
              className="h-1.5 w-40 overflow-hidden rounded-full bg-[var(--surface-3)]"
            >
              <div className="h-full bg-[var(--accent)] transition-[width]" style={{ width: `${Math.round(running.fraction * 100)}%` }} />
            </div>
            <span className="truncate text-[11px] text-[var(--text-dim)]" aria-live="polite">
              {stepText}
            </span>
          </div>
        )}
        {!running && photos.length < 2 && <span className="mr-auto text-[11px] text-[var(--text-dim)]">{tr("panorama.addAtLeastTwo")}</span>}
        <ResetToDefaults
          // How the photos are merged — not which photos.
          atDefaults={!!running || (layout === "auto" && blend && tones && crop && hideSources)}
          onReset={() => {
            setLayout("auto");
            setBlend(true);
            setTones(true);
            setCrop(true);
            setHideSources(true);
          }}
        />
        <Button onClick={running ? cancel : onClose}>{tr("common.cancel")}</Button>
        <Button variant="primary" disabled={photos.length < 2 || !!running} onClick={() => void merge()}>
          {tr("panorama.mergeCountPhotos", { count: photos.length })}
        </Button>
      </div>
    </Modal>
  );
};

export default PanoramaDialog;
