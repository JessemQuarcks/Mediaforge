import { useEffect, useRef, useState } from "react";
import type { DragEvent } from "react";
import type { LabelDesign } from "../types";
import { Modal } from "./Dialogs";
import { Button, IconButton, Slider, Toggle } from "./controls";
import type { StackOptions } from "../lib/focusStack";
import { DEFAULT_STACK, MAX_FRAMES, TOO_FEW } from "../lib/focusStack";
import type { StackStep, Stacked } from "../lib/focusStack/sources";
import { inShootingOrder, stackPhotos } from "../lib/focusStack/sources";
import type { PhotoSource } from "../lib/panorama/sources";
import { UnreadablePhoto, sourceFromFile } from "../lib/panorama/sources";
import { isCancelled } from "../lib/jobs";
import { isImageFile } from "../lib/imageFiles";
import { tr } from "../i18n";
import { ResetToDefaults } from "./ResetToDefaults";
import { sameSettings } from "../lib/sameSettings";

const smallHeading = "text-[10px] font-semibold uppercase tracking-[0.07em] text-[var(--text-faint)]";

/**
 * File ▸ Focus Stack… — frames of one subject focused at different depths,
 * made into one picture that is sharp throughout: added from files or taken
 * from the selected layers, lined up, and each area taken from the frame
 * that is sharpest there. The result is a group with a layer per frame,
 * each with a layer mask to paint out a halo or a ghost by hand.
 */
const FocusStackDialog = ({
  design,
  initial,
  onApply,
  onClose,
}: {
  design: LabelDesign;
  /** The frames it opens with: the picture layers that were selected. */
  initial: PhotoSource[];
  onApply: (stacked: Stacked, options: { hide: string[] }) => void;
  onClose: () => void;
}) => {
  const [frames, setFrames] = useState<PhotoSource[]>(initial);
  const [options, setOptions] = useState<StackOptions>(DEFAULT_STACK);
  const set = (patch: Partial<StackOptions>) => setOptions((o) => ({ ...o, ...patch }));
  const [hideSources, setHideSources] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [dragging, setDragging] = useState(false);
  const [running, setRunning] = useState<{ fraction: number; step: StackStep } | null>(null);
  const fileInput = useRef<HTMLInputElement>(null);
  const stop = useRef<AbortController | null>(null);
  // Closing mid-stack stops it.
  useEffect(() => () => stop.current?.abort(), []);

  const add = async (files: File[]) => {
    setError(null);
    const pictures = files.filter(isImageFile);
    if (pictures.length < files.length) setError(tr("focusStack.onlyPictures"));
    const room = MAX_FRAMES - frames.length;
    if (pictures.length > room) setError(tr("focusStack.atMostCountFrames", { count: MAX_FRAMES }));
    const added: PhotoSource[] = [];
    for (const file of pictures.slice(0, Math.max(0, room))) {
      try {
        added.push(await sourceFromFile(file));
      } catch (e) {
        setError(e instanceof Error ? e.message : tr("focusStack.couldntReadName", { name: file.name }));
      }
    }
    // Files come in whatever order they were picked in: a camera's numbering says the order they were shot.
    setFrames((prev) => [...prev, ...inShootingOrder(added)].slice(0, MAX_FRAMES));
  };

  const onDrop = (e: DragEvent) => {
    e.preventDefault();
    setDragging(false);
    if (!running) void add(Array.from(e.dataTransfer.files));
  };

  const move = (key: string, by: -1 | 1) =>
    setFrames((prev) => {
      const at = prev.findIndex((p) => p.key === key);
      const to = at + by;
      if (at < 0 || to < 0 || to >= prev.length) return prev;
      const next = [...prev];
      [next[at], next[to]] = [next[to], next[at]];
      return next;
    });

  const hasLayers = frames.some((p) => p.kind === "layer");

  const run = async () => {
    if (frames.length < 2 || running) return;
    setError(null);
    const controller = new AbortController();
    stop.current = controller;
    setRunning({ fraction: 0, step: "reading" });
    try {
      const stacked = await stackPhotos(frames, design, options, {
        signal: controller.signal,
        onProgress: (fraction, step) => setRunning({ fraction, step }),
      });
      if (controller.signal.aborted) return;
      onApply(stacked, { hide: hasLayers && hideSources ? frames.flatMap((p) => (p.kind === "layer" ? [p.layerId] : [])) : [] });
    } catch (e) {
      if (controller.signal.aborted || isCancelled(e)) return;
      const message = e instanceof Error ? e.message : "";
      setError(e instanceof UnreadablePhoto ? tr("focusStack.couldntReadName", { name: e.photo }) : message === TOO_FEW ? tr("focusStack.addAtLeastTwo") : tr("focusStack.stackFailed"));
    } finally {
      if (stop.current === controller) stop.current = null;
      setRunning(null);
    }
  };

  const cancel = () => {
    stop.current?.abort();
    setRunning(null);
  };

  const stepText = running?.step === "reading" ? tr("focusStack.readingFrames") : running?.step === "stacking" ? tr("focusStack.aligningAndChoosing") : tr("focusStack.makingLayers");

  return (
    <Modal title={tr("focusStack.focusStack")} onClose={onClose} width="46rem" escapeCloses={!running}>
      <div
        className="flex gap-5"
        onDragOver={(e) => {
          e.preventDefault();
          if (!running) setDragging(true);
        }}
        onDragLeave={() => setDragging(false)}
        onDrop={onDrop}
      >
        {/* ---------- The frames ---------- */}
        <div className="flex min-w-0 flex-1 flex-col gap-2">
          <h3 className={smallHeading}>{tr("focusStack.framesCount", { count: frames.length })}</h3>
          <div
            className={`flex min-h-[14rem] flex-col gap-1.5 rounded-[var(--radius)] border border-dashed p-2 ${
              dragging ? "border-[var(--accent)] bg-[var(--accent-soft)]" : "border-[var(--border-strong)] bg-[var(--surface-2)]"
            }`}
          >
            {frames.length === 0 ? (
              <p className="m-auto max-w-[18rem] text-center text-[11px] leading-snug text-[var(--text-dim)]">{tr("focusStack.dropFramesHere")}</p>
            ) : (
              <ol className="flex max-h-[19rem] flex-col gap-1 overflow-auto" aria-label={tr("focusStack.frames")}>
                {frames.map((p, i) => (
                  <li key={p.key} className="flex items-center gap-2 rounded-[5px] px-1 py-0.5 text-[11px] text-[var(--text)] hover:bg-[var(--surface-3)]">
                    <img src={p.src} alt="" className="h-9 w-12 shrink-0 rounded-[3px] border border-[var(--border)] object-cover" />
                    <div className="min-w-0 flex-1">
                      <div className="truncate font-medium">{p.name}</div>
                      <div className="text-[10px] text-[var(--text-faint)]">
                        {i === 0 ? tr("focusStack.bottomLayerTheBase") : p.kind === "layer" ? tr("focusStack.fromALayer") : tr("focusStack.fromAFile")}
                      </div>
                    </div>
                    <IconButton title={tr("focusStack.moveNameDown", { name: p.name })} disabled={!!running || i === 0} onClick={() => move(p.key, -1)}>
                      ↑
                    </IconButton>
                    <IconButton title={tr("focusStack.moveNameUp", { name: p.name })} disabled={!!running || i === frames.length - 1} onClick={() => move(p.key, 1)}>
                      ↓
                    </IconButton>
                    <IconButton title={tr("focusStack.removeName", { name: p.name })} danger disabled={!!running} onClick={() => setFrames((prev) => prev.filter((x) => x.key !== p.key))}>
                      ✕
                    </IconButton>
                  </li>
                ))}
              </ol>
            )}
          </div>
          <input
            ref={fileInput}
            type="file"
            multiple
            accept="image/png,image/jpeg,image/webp,image/gif,image/bmp,image/avif"
            aria-label={tr("focusStack.frameFiles")}
            className="hidden"
            onChange={(e) => {
              void add(Array.from(e.target.files ?? []));
              e.target.value = "";
            }}
          />
          <div className="flex items-center gap-2">
            <Button onClick={() => fileInput.current?.click()} disabled={!!running || frames.length >= MAX_FRAMES}>
              {tr("focusStack.addFrames")}
            </Button>
            <span className="text-[11px] leading-snug text-[var(--text-faint)]">{tr("focusStack.orderTip")}</span>
          </div>
        </div>

        {/* ---------- How ---------- */}
        <fieldset disabled={!!running} className="flex w-[17rem] shrink-0 flex-col gap-3 border-0 p-0">
          <div className="flex flex-col gap-1">
            <Toggle label={tr("focusStack.autoAlignFrames")} checked={options.align} onChange={(align) => set({ align })} />
            <p className="text-[11px] leading-snug text-[var(--text-faint)]">{options.align ? tr("focusStack.alignHint") : tr("focusStack.noAlignHint")}</p>
          </div>
          <div className="flex flex-col gap-1">
            <Slider label={tr("focusStack.sharpnessThreshold")} value={options.threshold} min={0} max={100} step={1} resetTo={DEFAULT_STACK.threshold} onChange={(threshold) => set({ threshold })} />
            <p className="text-[11px] leading-snug text-[var(--text-faint)]">
              {options.threshold <= 3 ? tr("focusStack.thresholdLowHint") : options.threshold >= 50 ? tr("focusStack.thresholdHighHint") : tr("focusStack.thresholdHint")}
            </p>
          </div>
          <div className="flex flex-col gap-1">
            <Slider label={tr("focusStack.detailRadius")} value={options.radius} min={1} max={20} step={1} suffix="px" resetTo={DEFAULT_STACK.radius} onChange={(radius) => set({ radius })} />
            <p className="text-[11px] leading-snug text-[var(--text-faint)]">{tr("focusStack.radiusHint")}</p>
          </div>
          <div className="flex flex-col gap-1">
            <Slider label={tr("focusStack.feather")} value={options.feather} min={0} max={30} step={1} suffix="px" resetTo={DEFAULT_STACK.feather} onChange={(feather) => set({ feather })} />
            <p className="text-[11px] leading-snug text-[var(--text-faint)]">{tr("focusStack.featherHint")}</p>
          </div>
          <Toggle label={tr("focusStack.cropToTheSharedArea")} checked={options.crop} onChange={(crop) => set({ crop })} />
          {hasLayers && <Toggle label={tr("focusStack.hideTheSourceLayers")} checked={hideSources} onChange={setHideSources} />}
          <p className="text-[11px] leading-snug text-[var(--text-faint)]">{tr("focusStack.resultWithMasks")}</p>
        </fieldset>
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
        {!running && frames.length < 2 && <span className="mr-auto text-[11px] text-[var(--text-dim)]">{tr("focusStack.addAtLeastTwo")}</span>}
        <ResetToDefaults
          // The stacking options — not the frames chosen.
          atDefaults={!!running || (sameSettings(options, DEFAULT_STACK) && hideSources)}
          onReset={() => {
            setOptions(DEFAULT_STACK);
            setHideSources(true);
          }}
        />
        <Button onClick={running ? cancel : onClose}>{tr("common.cancel")}</Button>
        <Button variant="primary" disabled={frames.length < 2 || !!running} onClick={() => void run()}>
          {tr("focusStack.stackCountFrames", { count: frames.length })}
        </Button>
      </div>
    </Modal>
  );
};

export default FocusStackDialog;
