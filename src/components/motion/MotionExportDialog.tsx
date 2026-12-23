import { useEffect, useRef, useState } from "react";
import type { LabelDesign } from "../../types";
import type { ToastTone } from "../../lib/toasts";
import { gifSize } from "../../lib/animation/export";
import { saveBlob } from "../../lib/export/render";
import { formatBytes } from "../../lib/export/plan";
import { isCancelled } from "../../lib/jobs";
import type { MotionExportSettings, MotionFormat } from "../../lib/motion/export";
import { DEFAULT_MOTION_EXPORT, GIF_FPS, MotionExportError, exportMotionGif, exportMotionVideo, videoType } from "../../lib/motion/export";
import { frameCount, motionOf, timecode } from "../../lib/motion/motion";
import { Modal } from "../Dialogs";
import { Button, Select, Slider } from "../controls";
import { tr } from "../../i18n";

/**
 * Motion ▸ Export…: the composition as a video file (recorded in the
 * browser, so it takes as long as the motion runs) or as an animated GIF.
 */
const MotionExportDialog = ({ design, number, onClose, notify }: { design: LabelDesign; number: number; onClose: () => void; notify: (tone: ToastTone, message: string) => void }) => {
  const canVideo = !!videoType();
  const [settings, setSettings] = useState<MotionExportSettings>({ ...DEFAULT_MOTION_EXPORT, format: canVideo ? "video" : "gif" });
  const [progress, setProgress] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);
  const abort = useRef<AbortController | null>(null);
  useEffect(() => () => abort.current?.abort(), []);

  const motion = motionOf(design);
  const size = gifSize(design, settings.scale);
  const fps = settings.format === "gif" ? settings.gifFps : motion.fps;
  const frames = frameCount({ duration: motion.duration, fps });
  const busy = progress !== null;

  const start = async () => {
    if (busy) return;
    const stop = new AbortController();
    abort.current = stop;
    setError(null);
    setProgress(0);
    try {
      const run = settings.format === "gif" ? exportMotionGif : exportMotionVideo;
      const out = await run(design, number, settings, { signal: stop.signal, onProgress: setProgress });
      if (stop.signal.aborted) return;
      saveBlob(out.blob, out.filename);
      notify("success", tr("motion.export.exportedFilenameSize", { filename: out.filename, size: formatBytes(out.blob.size) }));
      onClose();
    } catch (e) {
      if (stop.signal.aborted || isCancelled(e)) return;
      setError(e instanceof MotionExportError ? e.message : tr("motion.export.theExportFailed"));
      setProgress(null);
    }
  };
  const cancel = () => {
    if (!busy) return onClose();
    abort.current?.abort();
    setProgress(null);
  };

  return (
    <Modal title={tr("motion.export.exportMotion")} onClose={cancel} width="26rem">
      <fieldset disabled={busy} className="flex flex-col gap-3 border-0 p-0">
        <Select<MotionFormat>
          label={tr("motion.export.format")}
          value={settings.format}
          options={[...(canVideo ? [{ label: tr("motion.export.videoWebm"), value: "video" as const }] : []), { label: tr("motion.export.animatedGif"), value: "gif" as const }]}
          onChange={(format) => setSettings((s) => ({ ...s, format }))}
        />
        {settings.format === "gif" && (
          <Select label={tr("motion.frameRate")} value={settings.gifFps} options={GIF_FPS.map((f) => ({ label: tr("motion.fpsValue", { fps: f }), value: f }))} onChange={(gifFps) => setSettings((s) => ({ ...s, gifFps: Number(gifFps) }))} />
        )}
        <Slider label={tr("common.scale")} value={settings.scale} min={10} max={400} step={5} suffix=" %" resetTo={100} onChange={(scale) => setSettings((s) => ({ ...s, scale: Math.round(scale) }))} />
        <p data-testid="motion-export-summary" className="text-[11px] leading-snug text-[var(--text-dim)]">
          {tr("motion.export.summary", { width: size.width, height: size.height, frames, fps, duration: timecode(motion.duration, motion.fps) })}
        </p>
        <p className="text-[11px] leading-snug text-[var(--text-faint)]">
          {settings.format === "video" ? tr("motion.export.aboutVideo") : tr("motion.export.aboutGif")}
          {!canVideo && ` ${tr("motion.export.noVideoHere")}`}
        </p>
      </fieldset>
      {busy && (
        <div role="progressbar" aria-label={tr("motion.export.exporting")} aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round((progress ?? 0) * 100)} className="mt-3 h-1.5 overflow-hidden rounded-full bg-[var(--surface-3)]">
          <div className="h-full bg-[var(--accent)]" style={{ width: `${Math.round((progress ?? 0) * 100)}%` }} />
        </div>
      )}
      {error && (
        <p role="alert" className="mt-3 text-[11px] font-medium text-[var(--danger)]">
          {error}
        </p>
      )}
      <div className="mt-4 flex justify-end gap-2">
        <Button onClick={cancel}>{tr("common.cancel")}</Button>
        <Button variant="primary" disabled={busy} onClick={() => void start()}>
          {busy ? tr("motion.export.exporting") : tr("common.export")}
        </Button>
      </div>
    </Modal>
  );
};

export default MotionExportDialog;
