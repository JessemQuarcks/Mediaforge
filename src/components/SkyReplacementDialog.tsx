import { useEffect, useMemo, useRef, useState } from "react";
import type { LabelDesign } from "../types";
import { Modal } from "./Dialogs";
import { Button, SegmentedControl, Slider, Toggle } from "./controls";
import type { AiApi } from "../lib/ai/useAi";
import type { FindMethod, LoadedSky, PhotoLayer, PhotoRead, SkyFindResult, SkySource } from "../lib/sky";
import { buildReplacement, findSky, frameFor, loadSky, previewMask, readPhoto, sourceKey } from "../lib/sky";
import type { SkyPresetId } from "../lib/sky/library";
import { SKY_PRESETS, renderSky } from "../lib/sky/library";
import type { PreviewView } from "../lib/sky/match";
import { composite, matchLighting } from "../lib/sky/match";
import type { SkyFit, SkyReplacement } from "../lib/sky/place";
import { DEFAULT_FIT, photoGeometry, placeSkyPixels } from "../lib/sky/place";
import { context2d, encodeRgbaPng } from "../lib/selection/pixels";
import { imageNameOf, isImageFile } from "../lib/imageFiles";
import { readPicture } from "../lib/pictureFiles";
import { maskFrame } from "../lib/masks";
import { tr } from "../i18n";
import { ResetToDefaults } from "./ResetToDefaults";
import { sameSettings } from "../lib/sameSettings";

const smallHeading = "text-[10px] font-semibold uppercase tracking-[0.07em] text-[var(--text-faint)]";
const hint = "text-[11px] leading-snug text-[var(--text-faint)]";

const DEFAULT_EDGE = { shift: 0, fade: 10 };
const DEFAULT_LIGHTING = 50;

type Phase = "finding" | "ready" | "building" | "failed";

/**
 * Edit ▸ Sky Replacement… — the sky in a photo layer found and masked, and a
 * new one put behind it: a built-in sky or a picture of the user's own, the
 * horizons lined up and the foreground's colour and light matched to it.
 * Everything it makes stays editable: a layer mask on the photo, the sky as
 * a picture layer behind it, and a Photo Filter and an Exposure clipped to
 * the photo.
 */
const SkyReplacementDialog = ({
  design,
  photo,
  ai,
  onApply,
  onClose,
}: {
  design: LabelDesign;
  photo: PhotoLayer;
  /** The AI server, when one is running: it finds the sky better than the built-in finder. */
  ai: Pick<AiApi, "can" | "run" | "cancel"> | null;
  onApply: (replacement: SkyReplacement) => void;
  onClose: () => void;
}) => {
  const [phase, setPhase] = useState<Phase>("finding");
  const [error, setError] = useState<string | null>(null);
  const [read, setRead] = useState<PhotoRead | null>(null);
  const [found, setFound] = useState<SkyFindResult | null>(null);
  const [source, setSource] = useState<SkySource>({ kind: "preset", id: "fair", seed: 1 });
  const [own, setOwn] = useState<Extract<SkySource, { kind: "file" }> | null>(null);
  const [sky, setSky] = useState<LoadedSky | null>(null);
  const [edge, setEdge] = useState(DEFAULT_EDGE);
  const [fit, setFit] = useState<SkyFit>(DEFAULT_FIT);
  const [lighting, setLighting] = useState(DEFAULT_LIGHTING);
  const [keepMask, setKeepMask] = useState(false);
  const [view, setView] = useState<PreviewView>("result");
  const canvas = useRef<HTMLCanvasElement>(null);
  const fileInput = useRef<HTMLInputElement>(null);
  const asking = useRef(false);
  const aiRef = useRef(ai);
  aiRef.current = ai;

  // The photo read and its sky found, once, when the dialog opens. Closing mid-way stops the AI job.
  useEffect(() => {
    let live = true;
    void (async () => {
      try {
        const r = await readPhoto(photo, design);
        if (!live) return;
        if (!r) {
          setError(tr("sky.couldntReadThePhoto"));
          setPhase("failed");
          return;
        }
        setRead(r);
        asking.current = !!aiRef.current?.can("segment_text");
        const f = await findSky(r.img, aiRef.current);
        asking.current = false;
        if (!live) return;
        setFound(f);
        setPhase("ready");
      } catch (e) {
        asking.current = false;
        if (!live) return;
        setError(e instanceof Error && e.message ? e.message : tr("sky.couldntFindTheSky"));
        setPhase("failed");
      }
    })();
    return () => {
      live = false;
      if (asking.current) aiRef.current?.cancel();
    };
    // Once per dialog: the photo it opened on.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // The chosen sky, read for the preview.
  const key = sourceKey(source);
  useEffect(() => {
    let live = true;
    void loadSky(source).then((s) => {
      if (!live) return;
      if (s) setSky(s);
      else setError(tr("sky.couldntReadThatPicture"));
    });
    return () => {
      live = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);

  const thumbs = useMemo(() => SKY_PRESETS.map((p) => ({ ...p, url: encodeRgbaPng(renderSky(p.id, 64, 40, 1)) })), []);

  const shaped = useMemo(() => (read && found ? previewMask(read, found.coarse, edge) : null), [read, found, edge]);

  // The preview covers the photo's mask frame; the sky is fitted to its visible box.
  const geometry = useMemo(() => ({ ...photoGeometry(photo), mask: maskFrame(photo) }), [photo]);
  const frame = useMemo(() => (shaped && sky ? frameFor(photo, sky.shape, shaped.line, fit) : null), [photo, shaped, sky, fit]);
  const placed = useMemo(() => {
    if (!read || !frame || !sky) return null;
    const { box, mask } = geometry;
    const rel = { x: frame.x + box.x - mask.x, y: frame.y + box.y - mask.y, width: frame.width, height: frame.height };
    return placeSkyPixels(sky.preview, rel, fit.flip, read.img.width, read.img.height, mask.width, mask.height);
  }, [read, frame, sky, fit.flip, geometry]);
  const match = useMemo(() => (read && shaped && placed ? matchLighting(read.img, shaped.mask, placed, lighting) : null), [read, shaped, placed, lighting]);

  // Drawn onto the canvas, cropped to the photo's visible box.
  useEffect(() => {
    const c = canvas.current;
    if (!c || !read || !shaped || !placed || !match) return;
    const img = composite(read.img, shaped.mask, placed, match, view);
    const { box, mask } = geometry;
    const kx = img.width / mask.width;
    const ky = img.height / mask.height;
    const bx = Math.round((box.x - mask.x) * kx);
    const by = Math.round((box.y - mask.y) * ky);
    c.width = Math.max(1, Math.round(box.width * kx));
    c.height = Math.max(1, Math.round(box.height * ky));
    const ctx = context2d(c);
    if (!ctx) return;
    const data = ctx.createImageData(img.width, img.height);
    data.data.set(img.data);
    ctx.putImageData(data, -bx, -by);
  }, [read, shaped, placed, match, view, geometry]);

  const chooseFile = async (file: File | undefined) => {
    if (!file) return;
    setError(null);
    if (!isImageFile(file)) return setError(tr("sky.onlyPictures"));
    try {
      const next: Extract<SkySource, { kind: "file" }> = { kind: "file", name: imageNameOf(file), src: (await readPicture(file)).src };
      setOwn(next);
      setSource(next);
    } catch (e) {
      setError(e instanceof Error ? e.message : tr("sky.couldntReadThatPicture"));
    }
  };

  const pickPreset = (id: SkyPresetId) => {
    setError(null);
    setSource((s) => (s.kind === "preset" && s.id === id ? s : { kind: "preset", id, seed: 1 }));
  };

  // With no sky found it can still go behind, to be painted in through the mask by hand.
  const ready = phase === "ready" && !!found && !!sky && !!match;

  const apply = async () => {
    if (!ready || !found || !sky || !match) return;
    setPhase("building");
    setError(null);
    try {
      const replacement = await buildReplacement({ photo, design, coarse: found.coarse, edge, sky, fit, match, keepMask });
      onApply(replacement);
    } catch (e) {
      setError(e instanceof Error && e.message ? e.message : tr("sky.replaceFailed"));
      setPhase("ready");
    }
  };

  const methodText = (m: FindMethod, aiFailed?: boolean) =>
    m === "ai" ? tr("sky.foundByTheAi") : aiFailed ? tr("sky.aiFailedBuiltInUsed") : tr("sky.foundByTheBuiltInFinder");

  const busy = phase === "building" || phase === "finding";

  return (
    <Modal title={tr("sky.skyReplacement")} onClose={onClose} width="52rem" escapeCloses={phase !== "building"}>
      <div className="flex gap-5">
        {/* ---------- Preview ---------- */}
        <div className="flex min-w-0 flex-1 flex-col gap-2">
          <div className="relative flex min-h-[16rem] items-center justify-center overflow-hidden rounded-[var(--radius)] border border-[var(--border)] bg-[var(--surface-2)]">
            <canvas ref={canvas} aria-label={tr("sky.preview")} className={`max-h-[24rem] max-w-full ${shaped ? "" : "hidden"}`} />
            {phase === "finding" && (
              <p className="absolute text-[11px] text-[var(--text-dim)]" aria-live="polite">
                {tr("sky.findingTheSky")}
              </p>
            )}
          </div>
          <div className="flex items-center gap-3">
            <SegmentedControl
              label={tr("sky.show")}
              value={view}
              options={[
                { label: tr("sky.result"), value: "result" },
                { label: tr("sky.mask"), value: "mask" },
              ]}
              onChange={setView}
            />
          </div>
          {found && (
            <p className={hint} aria-live="polite">
              {found.found ? methodText(found.method, found.aiFailed) : tr("sky.noSkyFound")}
            </p>
          )}
        </div>

        {/* ---------- Settings ---------- */}
        <fieldset disabled={busy} className="flex max-h-[34rem] w-[18rem] shrink-0 flex-col gap-3 overflow-y-auto border-0 p-0 pr-1">
          <h3 className={smallHeading}>{tr("sky.sky")}</h3>
          <div className="grid grid-cols-4 gap-1.5" role="radiogroup" aria-label={tr("sky.builtInSkies")}>
            {thumbs.map((p) => {
              const on = source.kind === "preset" && source.id === p.id;
              return (
                <button
                  key={p.id}
                  type="button"
                  role="radio"
                  aria-checked={on}
                  title={p.name}
                  onClick={() => pickPreset(p.id)}
                  className={`flex flex-col items-center gap-0.5 rounded-[5px] border p-0.5 text-[9.5px] ${on ? "border-[var(--accent)] text-[var(--text)]" : "border-transparent text-[var(--text-dim)] hover:border-[var(--border-strong)]"}`}
                >
                  <img src={p.url} alt="" className="h-8 w-full rounded-[3px] object-cover" />
                  <span className="w-full truncate text-center">{p.name}</span>
                </button>
              );
            })}
            {own && (
              <button
                type="button"
                role="radio"
                aria-checked={source.kind === "file"}
                title={own.name}
                onClick={() => setSource(own)}
                className={`flex flex-col items-center gap-0.5 rounded-[5px] border p-0.5 text-[9.5px] ${source.kind === "file" ? "border-[var(--accent)] text-[var(--text)]" : "border-transparent text-[var(--text-dim)] hover:border-[var(--border-strong)]"}`}
              >
                <img src={own.src} alt="" className="h-8 w-full rounded-[3px] object-cover" />
                <span className="w-full truncate text-center">{own.name}</span>
              </button>
            )}
          </div>
          <input
            ref={fileInput}
            type="file"
            accept="image/png,image/jpeg,image/webp,image/gif,image/bmp,image/avif"
            aria-label={tr("sky.skyPicture")}
            className="hidden"
            onChange={(e) => {
              void chooseFile(e.target.files?.[0]);
              e.target.value = "";
            }}
          />
          <div className="flex flex-wrap gap-2">
            <Button onClick={() => fileInput.current?.click()}>{tr("sky.useYourOwnPicture")}</Button>
            {source.kind === "preset" && (
              <Button variant="ghost" onClick={() => setSource((s) => (s.kind === "preset" ? { ...s, seed: s.seed + 1 } : s))}>
                {tr("sky.newClouds")}
              </Button>
            )}
          </div>

          <h3 className={smallHeading}>{tr("sky.edge")}</h3>
          <div className="flex flex-col gap-1">
            <Slider label={tr("sky.shiftEdge")} value={edge.shift} min={-100} max={100} resetTo={DEFAULT_EDGE.shift} onChange={(shift) => setEdge((e) => ({ ...e, shift }))} />
            <p className={hint}>{tr("sky.shiftEdgeHint")}</p>
          </div>
          <Slider label={tr("sky.fadeEdge")} value={edge.fade} min={0} max={100} resetTo={DEFAULT_EDGE.fade} onChange={(fade) => setEdge((e) => ({ ...e, fade }))} />

          <h3 className={smallHeading}>{tr("sky.skyFit")}</h3>
          <Slider label={tr("sky.horizon")} value={fit.offsetY} min={-50} max={50} suffix="%" resetTo={DEFAULT_FIT.offsetY} onChange={(offsetY) => setFit((f) => ({ ...f, offsetY }))} />
          <Slider label={tr("sky.scale")} value={fit.scale} min={100} max={300} suffix="%" resetTo={DEFAULT_FIT.scale} onChange={(scale) => setFit((f) => ({ ...f, scale }))} />
          <Slider label={tr("sky.position")} value={fit.offsetX} min={-100} max={100} resetTo={DEFAULT_FIT.offsetX} onChange={(offsetX) => setFit((f) => ({ ...f, offsetX }))} />
          <Toggle label={tr("sky.flipTheSky")} checked={fit.flip} onChange={(flip) => setFit((f) => ({ ...f, flip }))} />

          <h3 className={smallHeading}>{tr("sky.foreground")}</h3>
          <div className="flex flex-col gap-1">
            <Slider label={tr("sky.matchLighting")} value={lighting} min={0} max={100} suffix="%" resetTo={DEFAULT_LIGHTING} onChange={setLighting} />
            <p className={hint}>{tr("sky.matchLightingHint")}</p>
          </div>
          {photo.mask && <Toggle label={tr("sky.keepTheLayersMask")} checked={keepMask} onChange={setKeepMask} />}
          <p className={hint}>{tr("sky.resultIsLayers")}</p>
        </fieldset>
      </div>

      {error && (
        <p role="alert" className="mt-3 text-[11px] font-medium leading-snug text-[var(--danger)]">
          {error}
        </p>
      )}

      <div className="mt-4 flex items-center justify-end gap-2">
        {phase === "building" && (
          <span className="mr-auto text-[11px] text-[var(--text-dim)]" aria-live="polite">
            {tr("sky.makingTheLayers")}
          </span>
        )}
        <ResetToDefaults
          // The edge, the fit and the lighting — not which sky is chosen.
          atDefaults={phase === "building" || (sameSettings(edge, DEFAULT_EDGE) && sameSettings(fit, DEFAULT_FIT) && lighting === DEFAULT_LIGHTING && !keepMask)}
          onReset={() => {
            setEdge(DEFAULT_EDGE);
            setFit(DEFAULT_FIT);
            setLighting(DEFAULT_LIGHTING);
            setKeepMask(false);
          }}
        />
        <Button onClick={onClose} disabled={phase === "building"}>
          {tr("common.cancel")}
        </Button>
        <Button variant="primary" disabled={!ready} onClick={() => void apply()}>
          {tr("sky.replaceSky")}
        </Button>
      </div>
    </Modal>
  );
};

export default SkyReplacementDialog;
