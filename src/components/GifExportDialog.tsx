/**
 * File ▸ Export animated GIF… (and Export GIF… in the Timeline panel): how
 * big the frames are and whether see-through parts stay see-through. The
 * frames, their delays and the loop count are the Timeline's own.
 *
 * Export closes the window at once: the work goes on behind the editor —
 * the frames encoded in the worker pool — with its progress, and Cancel, in
 * the indicator over the canvas.
 */
import { useEffect, useState } from "react";
import type { LabelDesign } from "../types";
import { durationOf, framesOf } from "../lib/animation/frames";
import type { GifSettings } from "../lib/animation/export";
import { MAX_GIF_SCALE, MIN_GIF_SCALE, gifProblem, gifShots, gifSize, sanitizeGifSettings } from "../lib/animation/export";
import { Modal } from "./Dialogs";
import { Button, NumberInput, Toggle } from "./controls";
import { tr } from "../i18n";

export const GIF_SETTINGS_KEY = "label-number-generator:gif-export:v1";

const loadSettings = (): GifSettings => {
  try {
    return sanitizeGifSettings(JSON.parse(localStorage.getItem(GIF_SETTINGS_KEY) ?? "null"));
  } catch {
    return sanitizeGifSettings(null);
  }
};

const GifExportDialog = ({ design, onExport, onClose }: { design: LabelDesign; onExport: (settings: GifSettings) => void; onClose: () => void }) => {
  const [settings, setSettings] = useState<GifSettings>(loadSettings);
  useEffect(() => {
    try {
      localStorage.setItem(GIF_SETTINGS_KEY, JSON.stringify(settings));
    } catch {
      // Remembering the settings is a convenience only.
    }
  }, [settings]);

  const frames = framesOf(design);
  const pictures = gifShots(design).length;
  const loop = design.animation?.loop ?? 0;
  const size = gifSize(design, settings.scale);
  const problem = gifProblem(design, settings);
  const seconds = Math.round(durationOf(frames) / 10) / 100;

  return (
    <Modal title={tr("gifExportDialog.exportAnimatedGif")} onClose={onClose} width="24rem">
      <div className="flex flex-col gap-4">
        <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 text-[11px]">
          <dt className="text-[var(--text-faint)]">{tr("gifExportDialog.frames")}</dt>
          <dd className="text-[var(--text-dim)]" data-testid="gif-frames">
            {frames.length}
            {pictures < frames.length && tr("gifExportDialog.picturesDrawnNeighboursThatLookThe", { pictures })} {tr("gifExportDialog.secondsSAPass", { seconds })}
          </dd>
          <dt className="text-[var(--text-faint)]">{tr("gifExportDialog.plays")}</dt>
          <dd className="text-[var(--text-dim)]" data-testid="gif-loop">
            {loop === 0 ? tr("gifExportDialog.forever") : loop === 1 ? tr("gifExportDialog.once") : tr("gifExportDialog.loopTimes", { loop })}
          </dd>
          <dt className="text-[var(--text-faint)]">{tr("common.size")}</dt>
          <dd className="font-semibold tabular-nums text-[var(--text)]" data-testid="gif-size">
            {tr("gifExportDialog.widthHeightPx", { width: size.width, height: size.height })}
          </dd>
        </dl>

        <NumberInput
          label={tr("common.scale")}
          value={settings.scale}
          onChange={(scale) => setSettings((s) => ({ ...s, scale }))}
          min={MIN_GIF_SCALE}
          max={MAX_GIF_SCALE}
          step={5}
          allowMin
          integer
          suffix="%"
          hint={tr("gifExportDialog.n100IsTheLabelAtScreen")}
        />
        <Toggle
          label={tr("gifExportDialog.keepTransparency")}
          checked={settings.transparent}
          onChange={(transparent) => setSettings((s) => ({ ...s, transparent }))}
        />
        <p className="-mt-2 text-[11px] leading-snug text-[var(--text-faint)]">
          {tr("gifExportDialog.roundedCornersAndATransparentBackground", { transparent: settings.transparent })}
        </p>

        {problem && (
          <p role="alert" className="text-[11px] font-medium leading-snug text-[var(--danger)]">
            {problem}
          </p>
        )}
      </div>

      <div className="mt-4 flex items-center justify-end gap-2">
        <Button onClick={onClose}>{tr("common.cancel")}</Button>
        <Button
          variant="primary"
          disabled={!!problem}
          onClick={() => {
            onExport(settings);
            onClose();
          }}
        >
          {tr("common.export")}
        </Button>
      </div>
    </Modal>
  );
};

export default GifExportDialog;
