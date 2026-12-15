import { useState } from "react";
import type { LabelElement } from "../types";
import type { AiApi } from "../lib/ai/useAi";
import type { ModelManagerApi } from "../lib/ai/useModelManager";
import type { GenerativeApi } from "../lib/ai/useGenerative";
import type { Capability } from "../lib/ai/types";
import { CAPABILITIES } from "../lib/ai/types";
import type { AiPrefs } from "../lib/workspace";
import { Button, Disclosure, Section } from "./controls";
import { Icon } from "./icons";
import { tr, trRich } from "../i18n";

const ASPECTS: { label: string; value: string }[] = [
  { get label() { return tr("aiPanel.square1"); }, value: "1" },
  { get label() { return tr("aiPanel.landscape43"); }, value: String(4 / 3) },
  { get label() { return tr("aiPanel.portrait34"); }, value: String(3 / 4) },
  { get label() { return tr("aiPanel.wide169"); }, value: String(16 / 9) },
  { get label() { return tr("aiPanel.tall916"); }, value: String(9 / 16) },
  { get label() { return tr("aiPanel.likeTheLabel"); }, value: "label" },
];

const fieldClass =
  "w-full rounded-[var(--radius)] border border-[var(--border)] bg-[var(--surface-2)] px-2 py-1.5 text-[11.5px] text-[var(--text)] placeholder:text-[var(--text-faint)] focus:border-[var(--accent)] focus:outline-none";

export interface AiPanelProps {
  ai: AiApi;
  gen: GenerativeApi;
  prefs: AiPrefs;
  onPrefs: (patch: Partial<AiPrefs>) => void;
  hasSelection: boolean;
  selected: LabelElement | null;
  labelAspect: number;
  onExpand: (id: string) => void;
  onSelectSubject: () => void;
  /** Hardware-based recommendations, downloads and setup (newer servers). */
  manager?: ModelManagerApi;
  onManageModels?: () => void;
}

const StatusDot = ({ status }: { status: AiApi["status"] }) => (
  <span
    aria-hidden="true"
    className="inline-block h-2 w-2 shrink-0 rounded-full"
    style={{ background: status === "online" ? "#22c55e" : status === "checking" ? "#eab308" : "var(--danger)" }}
  />
);

/** A row of result thumbnails; the current one is outlined. */
const Thumbs = ({
  images,
  current,
  label,
  onPick,
}: {
  images: string[];
  current: number | null;
  label: string;
  onPick: (index: number) => void;
}) => (
  <div role="group" aria-label={label} className="grid grid-cols-3 gap-1.5">
    {images.map((src, i) => (
      <button
        key={i}
        type="button"
        aria-label={`${label} ${i + 1}`}
        aria-pressed={current === i}
        onClick={() => onPick(i)}
        className={`aspect-square overflow-hidden rounded-[5px] border bg-[var(--surface-2)] ${
          current === i ? "border-[var(--accent)] ring-2 ring-[var(--accent)]" : "border-[var(--border)] hover:border-[var(--border-strong)]"
        }`}
      >
        <img src={src} alt="" className="h-full w-full object-cover" />
      </button>
    ))}
  </div>
);

/**
 * The Generative AI panel: the local server's status, the running job, and
 * every generative tool — fill, remove, text-to-image, variations, edits —
 * plus which model serves each job.
 */
const AiPanel = ({
  ai,
  gen,
  prefs,
  onPrefs,
  hasSelection,
  selected,
  labelAspect,
  onExpand,
  onSelectSubject,
  manager,
  onManageModels,
}: AiPanelProps) => {
  const [fillPrompt, setFillPrompt] = useState("");
  const [genPrompt, setGenPrompt] = useState("");
  const [aspect, setAspect] = useState("1");
  const [instruction, setInstruction] = useState("");
  const [endpoint, setEndpoint] = useState(prefs.endpoint);
  const busy = !!ai.job;
  const online = ai.status === "online";

  const generated = selected?.type === "image" && selected.generative ? selected : null;
  const variants = generated ? gen.variations[generated.id] : undefined;
  const pixelLayer = selected && (selected.type === "image" || selected.type === "raster") ? selected : null;
  const rec = manager?.hardware?.recommendation;
  const setup = manager?.setup;
  const needsSetup = !!setup && (!setup.ready || setup.buildMismatch);
  const downloading = manager ? Object.values(manager.downloads).filter((d) => d.state === "planning" || d.state === "downloading") : [];

  return (
    <div className="flex flex-col">
      {/* ---------- Server ---------- */}
      <Section title={tr("aiPanel.localAiServer")}>
        <div className="flex items-center gap-2 text-[11.5px]">
          <StatusDot status={ai.status} />
          <span className="font-medium text-[var(--text)]" role="status">
            {ai.status === "online" ? tr("aiPanel.connected") : ai.status === "checking" ? tr("aiPanel.connecting") : tr("aiPanel.notRunning")}
          </span>
          {ai.health && (
            <span className="truncate text-[var(--text-faint)]">
              {tr("aiPanel.deviceProfileAuto", { device: ai.health.device.toUpperCase(), profile: ai.health.profile, isAuto: ai.health.profileMode === "auto" })}
            </span>
          )}
          <span className="ml-auto">
            <Button variant="ghost" onClick={ai.refresh} title={tr("aiPanel.checkTheServerAgain")}>
              {tr("aiPanel.retry")}
            </Button>
          </span>
        </div>
        {ai.status === "offline" && (
          <div className="rounded-[var(--radius)] border border-[var(--border)] bg-[var(--surface-2)] p-2.5 text-[11px] leading-relaxed text-[var(--text-dim)]">
            <p>
              {trRich("aiPanel.theAiToolsRunOnOpen", undefined, { em: (c) => <em>{c}</em> })}
            </p>
            <pre className="mt-1.5 overflow-x-auto rounded bg-[var(--surface-3)] p-1.5 text-[10.5px] text-[var(--text)]">
{`cd ai-server
python -m venv .venv && . .venv/bin/activate
pip install -r requirements.txt
python -m label_ai`}
            </pre>
            <p className="mt-1.5">
              {trRich("aiPanel.thatsASmallDownloadOnceIt", undefined, { strong: (c) => <strong>{c}</strong> })}
            </p>
            <p className="mt-1.5">{tr("aiPanel.marqueeLassoMagicWandQuickSelection")}</p>
          </div>
        )}
        <form
          className="flex items-center gap-1.5"
          onSubmit={(e) => {
            e.preventDefault();
            onPrefs({ endpoint: endpoint.trim() });
          }}
        >
          <label className="sr-only" htmlFor="ai-endpoint">
            {tr("aiPanel.serverAddress")}
          </label>
          <input id="ai-endpoint" value={endpoint} onChange={(e) => setEndpoint(e.target.value)} className={fieldClass} />
          <Button type="submit" disabled={endpoint.trim() === prefs.endpoint}>
            {tr("common.use")}
          </Button>
        </form>
        {online && rec && (
          <p className="text-[11px] leading-relaxed text-[var(--text-dim)]" aria-label={tr("aiPanel.recommendation")}>
            {rec.summary}
          </p>
        )}
        {online && needsSetup && (
          <div className="rounded-[var(--radius)] border border-[var(--accent)] bg-[var(--accent-soft)] p-2.5 text-[11px] leading-relaxed text-[var(--text-dim)]">
            {setup?.install.state === "running"
              ? tr("aiPanel.installingTheAiPackages")
              : setup?.buildMismatch
                ? tr("aiPanel.yourGraphicsCardIsNotBeing")
                : tr("aiPanel.onlyTheBasicToolsWorkUntil")}
          </div>
        )}
        {downloading.length > 0 && (
          <p className="text-[11px] text-[var(--text-dim)]" role="status">
            {tr("aiPanel.downloadingCountModelProgressModels", { count: downloading.length, progress: downloading.length === 1 && downloading[0].progress != null ? Math.round(downloading[0].progress * 100) : "", count2: downloading.length === 1 && downloading[0].progress != null })}
          </p>
        )}
        {online && onManageModels && manager?.supported && (
          <Button variant={needsSetup ? "primary" : "default"} onClick={onManageModels} title={tr("aiPanel.recommendationsDownloadsAndSetup")}>
            <Icon name="server" size={12} /> {needsSetup ? tr("aiPanel.setUpAi") : tr("aiPanel.manageModels")}
          </Button>
        )}
      </Section>

      {/* ---------- Running job ---------- */}
      {ai.job && (
        <div role="status" aria-label={tr("aiPanel.aiJob")} className="flex flex-col gap-1.5 border-b border-[var(--border)] px-3.5 py-3">
          <div className="flex items-center gap-2 text-[11.5px]">
            <span aria-hidden="true" className="ai-spinner" />
            <span className="font-medium text-[var(--text)]">{ai.job.label}</span>
            <span className="ml-auto">
              <Button variant="danger" onClick={ai.cancel}>
                {tr("common.cancel")}
              </Button>
            </span>
          </div>
          <div className="h-1.5 overflow-hidden rounded-full bg-[var(--surface-3)]">
            <div
              className="h-full bg-[var(--accent)] transition-[width]"
              style={{ width: `${Math.round((ai.job.progress.fraction ?? 0.05) * 100)}%` }}
            />
          </div>
          {ai.job.progress.message && <p className="text-[10.5px] text-[var(--text-faint)]">{ai.job.progress.message}</p>}
        </div>
      )}

      {/* ---------- Selection: fill / replace / remove ---------- */}
      <Section title={tr("common.generativeFill")}>
        {hasSelection ? (
          <>
            <textarea
              aria-label={tr("aiPanel.generativeFillPrompt")}
              value={fillPrompt}
              onChange={(e) => setFillPrompt(e.target.value)}
              rows={2}
              placeholder={tr("aiPanel.describeWhatToAddOrLeave")}
              className={fieldClass}
              onKeyDown={(e) => {
                if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) void gen.fill(fillPrompt, "fill");
              }}
            />
            <div className="flex flex-wrap gap-1.5">
              <Button variant="primary" disabled={!online || busy || !ai.can("inpaint")} onClick={() => void gen.fill(fillPrompt, "fill")}>
                <Icon name="sparkle" size={12} /> {tr("aiPanel.generate")}
              </Button>
              <Button
                disabled={!online || busy || !fillPrompt.trim() || !ai.can("inpaint")}
                onClick={() => void gen.fill(fillPrompt, "replace")}
                title={tr("aiPanel.replaceTheSelectedObjectWithWhat")}
              >
                {tr("common.replace")}
              </Button>
              <Button
                disabled={!online || busy || (!ai.can("remove") && !ai.can("inpaint"))}
                onClick={() => void gen.remove()}
                title={tr("aiPanel.removeTheSelectedObjectNoPrompt")}
              >
                <Icon name="remove" size={12} /> {tr("common.remove")}
              </Button>
            </div>
          </>
        ) : (
          <p className="text-[11px] leading-relaxed text-[var(--text-faint)]">
            {tr("aiPanel.selectAnAreaMarqueeLassoObject")}
          </p>
        )}
      </Section>

      {/* ---------- Variations of a generated layer ---------- */}
      {generated && (
        <Section title={tr("aiPanel.variations")}>
          {generated.generative?.prompt && (
            <p className="text-[11px] italic text-[var(--text-dim)]">“{generated.generative.prompt}”</p>
          )}
          {variants && variants.images.length > 1 && (
            <Thumbs
              images={variants.images}
              current={variants.index}
              label={tr("common.variation")}
              onPick={(i) => gen.showVariation(generated.id, i)}
            />
          )}
          <Button disabled={!online || busy} onClick={() => void gen.generateMore(generated)}>
            <Icon name="sparkle" size={12} /> {tr("aiPanel.generateMore")}
          </Button>
        </Section>
      )}

      {/* ---------- Text to image ---------- */}
      <Section title={tr("common.generateImage")}>
        <textarea
          aria-label={tr("aiPanel.imagePrompt")}
          value={genPrompt}
          onChange={(e) => setGenPrompt(e.target.value)}
          rows={2}
          placeholder={tr("aiPanel.aWatercolourLemonOnAWhite")}
          className={fieldClass}
        />
        <div className="flex items-center gap-1.5">
          <label className="sr-only" htmlFor="ai-aspect">
            {tr("aiPanel.aspectRatio")}
          </label>
          <select
            id="ai-aspect"
            value={aspect}
            onChange={(e) => setAspect(e.target.value)}
            className={fieldClass}
            disabled={hasSelection}
            title={hasSelection ? tr("aiPanel.fitsTheSelection") : undefined}
          >
            {ASPECTS.map((a) => (
              <option key={a.value} value={a.value}>
                {hasSelection ? tr("aiPanel.fitTheSelection") : a.label}
              </option>
            ))}
          </select>
          <Button
            variant="primary"
            disabled={!online || busy || !genPrompt.trim() || !ai.can("generate")}
            onClick={() => void gen.generate(genPrompt, aspect === "label" ? labelAspect : Number(aspect))}
          >
            {tr("aiPanel.generate")}
          </Button>
        </div>
        {gen.pending && (
          <div className="flex flex-col gap-1.5">
            <p className="text-[11px] text-[var(--text-dim)]">{tr("aiPanel.clickOneToPlaceItIn", { rect: !!(gen.pending.rect) })}</p>
            <Thumbs images={gen.pending.images} current={null} label={tr("aiPanel.generatedImage")} onPick={(i) => void gen.placePending(i)} />
            <Button variant="ghost" onClick={() => gen.setPending(null)}>
              {tr("aiPanel.discard")}
            </Button>
          </div>
        )}
      </Section>

      {/* ---------- Layer tools ---------- */}
      <Section title={tr("aiPanel.selectedLayer")}>
        {pixelLayer ? (
          <>
            <div className="flex flex-wrap gap-1.5">
              <Button disabled={!online || busy || !ai.can("subject")} onClick={() => void gen.removeBackground(pixelLayer)}>
                <Icon name="subject" size={12} /> {tr("common.removeBackground")}
              </Button>
              <Button disabled={!online || busy || !ai.can("subject")} onClick={onSelectSubject}>
                {tr("common.selectSubject")}
              </Button>
              <Button disabled={!online || busy || !ai.can("variations")} onClick={() => void gen.similar(pixelLayer)}>
                {tr("common.generateSimilar")}
              </Button>
              {pixelLayer.type === "image" && (
                <Button disabled={!online || busy || (!ai.can("inpaint") && !ai.can("remove"))} onClick={() => onExpand(pixelLayer.id)}>
                  <Icon name="expand" size={12} /> {tr("aiPanel.expand")}
                </Button>
              )}
            </div>
            <form
              className="flex items-center gap-1.5"
              onSubmit={(e) => {
                e.preventDefault();
                void gen.edit(instruction, pixelLayer);
              }}
            >
              <input
                aria-label={tr("aiPanel.editInstruction")}
                value={instruction}
                onChange={(e) => setInstruction(e.target.value)}
                placeholder={hasSelection ? tr("aiPanel.editTheSelectedAreaMakeIt") : tr("aiPanel.editWithWordsMakeItAutumn")}
                className={fieldClass}
              />
              <Button type="submit" disabled={!online || busy || !instruction.trim() || !ai.can("edit")}>
                {tr("common.edit")}
              </Button>
            </form>
          </>
        ) : (
          <p className="text-[11px] text-[var(--text-faint)]">{tr("aiPanel.selectAnImageOrPixelLayer")}</p>
        )}
      </Section>

      {/* ---------- Models ---------- */}
      <Section title={tr("aiPanel.models")} collapsible defaultOpen={false}>
        <label className="flex items-center justify-between gap-2 text-[11px] text-[var(--text-dim)]">
          {tr("aiPanel.resultsPerRequest")}
          <select
            value={prefs.count}
            onChange={(e) => onPrefs({ count: Number(e.target.value) })}
            className="rounded-[5px] border border-[var(--border)] bg-[var(--surface-2)] px-1.5 py-0.5 text-[11px] text-[var(--text)]"
          >
            {[1, 2, 3, 4].map((n) => (
              <option key={n} value={n}>
                {n}
              </option>
            ))}
          </select>
        </label>
        {CAPABILITIES.map((cap) => {
          const entry = ai.catalog[cap.id];
          const models = entry?.models ?? [];
          return (
            <label key={cap.id} className="flex flex-col gap-1 text-[11px] text-[var(--text-dim)]" title={cap.hint}>
              {cap.label}
              <select
                value={prefs.models[cap.id] ?? ""}
                disabled={!online || models.length === 0}
                onChange={(e) =>
                  onPrefs({ models: { ...prefs.models, [cap.id as Capability]: e.target.value || undefined } })
                }
                className={fieldClass}
              >
                <option value="">
                  {entry?.default ? tr("aiPanel.serverDefault", { default: entry.default }) : online ? tr("aiPanel.noModelAvailable") : "—"}
                </option>
                {models.map((m) => (
                  <option key={m.id} value={m.id} disabled={!m.available} title={m.fitNote ?? m.reason ?? m.description}>
                    {m.recommended ? "★ " : ""}
                    {m.name} · {m.license}
                    {m.size ? ` · ${m.size}` : ""}
                    {m.fit === "too_heavy" ? ` · ${tr("aiPanel.tooHeavy")}` : m.fit === "slow" ? ` · ${tr("aiPanel.slowHere")}` : ""}
                    {m.available ? "" : ` ${tr("aiPanel.notInstalled")}`}
                  </option>
                ))}
              </select>
            </label>
          );
        })}
        <Disclosure label={tr("aiPanel.negativePrompt")}>
          <textarea
            aria-label={tr("aiPanel.negativePrompt")}
            value={prefs.negativePrompt}
            onChange={(e) => onPrefs({ negativePrompt: e.target.value.slice(0, 500) })}
            rows={2}
            placeholder={tr("aiPanel.blurryWatermarkText")}
            className={fieldClass}
          />
        </Disclosure>
      </Section>
    </div>
  );
};

export default AiPanel;
