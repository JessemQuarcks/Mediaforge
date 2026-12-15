/**
 * Camera Raw: the panels of the tools other than Edit and Masking —
 * Remove / Heal, Red Eye, Lens Blur and Presets.
 */
import { useState } from "react";
import type { CameraRawBokeh, CameraRawEye, CameraRawHealSpot } from "../../types";
import { applyPreset, CAMERA_RAW_PRESETS, presetFromSettings } from "../../lib/filters/cameraRaw";
import type { CameraRawPreset, CameraRawPresetPatch } from "../../lib/filters/cameraRaw";
import { deleteUserPreset, loadUserPresets, renameUserPreset, saveUserPreset } from "../../lib/cameraRawPresets";
import type { CameraRawUserPreset } from "../../lib/cameraRawPresets";
import { Button, SegmentedControl } from "../controls";
import type { Edit, S } from "./util";
import { Check, CRSlider, DualRange, Hint, PickButton } from "./ui";
import { tr } from "../../i18n";

const Section = ({ title, children }: { title: string; children: React.ReactNode }) => (
  <section aria-label={title} className="flex flex-col gap-3 border-b border-[var(--border)] p-3">
    <h3 className="text-[11.5px] font-semibold">{title}</h3>
    {children}
  </section>
);

/* ---------- Remove / Heal ---------- */

export interface HealDefaults {
  mode: CameraRawHealSpot["mode"];
  /** Radius, fraction of the longer side. */
  size: number;
  feather: number;
  opacity: number;
}

export const HealPanel = ({
  s,
  edit,
  defaults,
  setDefaults,
  sel,
  setSel,
  visualize,
  setVisualize,
  showOverlay,
  setShowOverlay,
}: {
  s: S;
  edit: Edit;
  defaults: HealDefaults;
  setDefaults: (d: HealDefaults) => void;
  sel: string | null;
  setSel: (id: string | null) => void;
  visualize: boolean;
  setVisualize: (on: boolean) => void;
  showOverlay: boolean;
  setShowOverlay: (on: boolean) => void;
}) => {
  const spot = s.healing.find((h) => h.id === sel) ?? null;
  const shown = spot ? { mode: spot.mode, size: spot.size, feather: spot.feather, opacity: spot.opacity } : defaults;
  const set = (patch: Partial<HealDefaults>, mode: "coalesce" | "step" = "coalesce") => {
    setDefaults({ ...defaults, ...patch });
    if (spot) edit((c) => ({ ...c, healing: c.healing.map((h) => (h.id === spot.id ? { ...h, ...patch } : h)) }), mode);
  };
  return (
    <Section title={tr("common.remove")}>
      <SegmentedControl<HealDefaults["mode"]>
        label={tr("common.mode")}
        value={shown.mode}
        onChange={(mode) => set({ mode }, "step")}
        options={[
          { label: tr("common.remove"), value: "remove", title: tr("cameraRaw.toolPanels.fillsTheSpotFromAPlace") },
          { label: tr("cameraRaw.toolPanels.heal"), value: "heal", title: tr("cameraRaw.toolPanels.matchesTheSourcesTextureToSpots") },
          { label: tr("cameraRaw.toolPanels.clone"), value: "clone", title: tr("cameraRaw.toolPanels.copiesTheSourceAsItIs") },
        ]}
      />
      <Hint>{tr("cameraRaw.toolPanels.clickASpotToRemoveIt")}</Hint>
      <CRSlider label={tr("common.size")} value={Math.round(shown.size * 1000) / 10} min={0.3} max={20} step={0.1} suffix=" %" resetTo={3} onChange={(v) => set({ size: v / 100 })} />
      <CRSlider label={tr("common.feather")} value={shown.feather} min={0} max={100} resetTo={50} onChange={(feather) => set({ feather })} />
      <CRSlider label={tr("common.opacity")} value={shown.opacity} min={1} max={100} resetTo={100} onChange={(opacity) => set({ opacity })} />
      <Check label={tr("cameraRaw.toolPanels.visualizeSpots")} checked={visualize} onChange={setVisualize} title={tr("cameraRaw.toolPanels.showThePictureAsAnEdge")} />
      <Check label={tr("common.showOverlay")} checked={showOverlay} onChange={setShowOverlay} title={tr("cameraRaw.toolPanels.showTheSpotAndSourceOutlines")} />
      <div className="flex items-center justify-between text-[10.5px] text-[var(--text-faint)]">
        <span>
          {tr("cameraRaw.toolPanels.countSpotSpots", { count: s.healing.length })}
        </span>
        <span className="flex gap-1">
          {spot && (
            <Button
              variant="ghost"
              onClick={() => {
                edit((c) => ({ ...c, healing: c.healing.filter((h) => h.id !== spot.id) }), "step");
                setSel(null);
              }}
            >
              {tr("cameraRaw.toolPanels.deleteSpot")}
            </Button>
          )}
          {s.healing.length > 0 && (
            <Button
              variant="ghost"
              onClick={() => {
                edit((c) => ({ ...c, healing: [] }), "step");
                setSel(null);
              }}
            >
              {tr("cameraRaw.toolPanels.clearAll")}
            </Button>
          )}
        </span>
      </div>
    </Section>
  );
};

/* ---------- Red Eye ---------- */

export const RedEyePanel = ({
  s,
  edit,
  type,
  setType,
  sel,
  setSel,
}: {
  s: S;
  edit: Edit;
  type: CameraRawEye["type"];
  setType: (t: CameraRawEye["type"]) => void;
  sel: string | null;
  setSel: (id: string | null) => void;
}) => {
  const eye = s.redEye.find((e) => e.id === sel) ?? null;
  const patch = (p: Partial<CameraRawEye>, mode: "coalesce" | "step" = "coalesce") => eye && edit((c) => ({ ...c, redEye: c.redEye.map((e) => (e.id === eye.id ? { ...e, ...p } : e)) }), mode);
  const shownType = eye?.type ?? type;
  return (
    <Section title={tr("cameraRaw.toolPanels.redEye")}>
      <SegmentedControl<CameraRawEye["type"]>
        label={tr("common.type")}
        value={shownType}
        onChange={(t) => {
          setType(t);
          patch({ type: t }, "step");
        }}
        options={[
          { label: tr("cameraRaw.toolPanels.redEye"), value: "red" },
          { label: tr("cameraRaw.toolPanels.petEye"), value: "pet" },
        ]}
      />
      <Hint>{tr("cameraRaw.toolPanels.dragABoxRoundAnEye")}</Hint>
      {eye ? (
        <>
          <CRSlider label={tr("cameraRaw.toolPanels.pupilSize")} value={eye.pupilSize} min={0} max={100} resetTo={50} onChange={(pupilSize) => patch({ pupilSize })} />
          <CRSlider label={tr("common.darken")} value={eye.darken} min={0} max={100} resetTo={50} onChange={(darken) => patch({ darken })} />
          {eye.type === "pet" && <Check label={tr("cameraRaw.toolPanels.addCatchlight")} checked={eye.catchlight} onChange={(catchlight) => patch({ catchlight }, "step")} />}
          <Button
            variant="ghost"
            onClick={() => {
              edit((c) => ({ ...c, redEye: c.redEye.filter((e) => e.id !== eye.id) }), "step");
              setSel(null);
            }}
          >
            {tr("cameraRaw.toolPanels.deleteEye")}
          </Button>
        </>
      ) : (
        <Hint>{s.redEye.length ? tr("cameraRaw.toolPanels.clickAnEyesBoxToChange") : tr("cameraRaw.toolPanels.noEyesYet")}</Hint>
      )}
    </Section>
  );
};

/* ---------- Lens Blur ---------- */

const BOKEH: { id: CameraRawBokeh; label: string }[] = [
  { id: "circle", get label() { return tr("common.circle"); } },
  { id: "bubble", get label() { return tr("cameraRaw.toolPanels.bubble"); } },
  { id: "blade", get label() { return tr("cameraRaw.toolPanels.n5Blade"); } },
  { id: "ring", get label() { return tr("common.ring"); } },
  { id: "catEye", get label() { return tr("cameraRaw.toolPanels.catEye"); } },
];

const BokehIcon = ({ shape }: { shape: CameraRawBokeh }) => (
  <svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true">
    {shape === "circle" && <circle cx="8" cy="8" r="6" fill="currentColor" />}
    {shape === "bubble" && <circle cx="8" cy="8" r="6" fill="currentColor" fillOpacity={0.35} stroke="currentColor" strokeWidth={1.6} />}
    {shape === "blade" && <path d="M8 2 13.7 6.1 11.5 12.9H4.5L2.3 6.1Z" fill="currentColor" />}
    {shape === "ring" && <circle cx="8" cy="8" r="5.2" fill="none" stroke="currentColor" strokeWidth={2} />}
    {shape === "catEye" && <path d="M2 8c2-4 10-4 12 0-2 4-10 4-12 0Z" fill="currentColor" />}
  </svg>
);

export const LensBlurPanel = ({
  s,
  edit,
  focusPicking,
  toggleFocus,
  aiAvailable,
  busy,
  onEstimate,
  onSubjectFocus,
  visualize,
  setVisualize,
}: {
  s: S;
  edit: Edit;
  focusPicking: boolean;
  toggleFocus: () => void;
  aiAvailable: boolean;
  busy: boolean;
  onEstimate: () => void;
  onSubjectFocus: () => void;
  visualize: boolean;
  setVisualize: (on: boolean) => void;
}) => {
  const lb = s.lensBlur;
  const set = (patch: Partial<S["lensBlur"]>, mode: "coalesce" | "step" = "coalesce") => edit((c) => ({ ...c, lensBlur: { ...c.lensBlur, ...patch } }), mode);
  return (
    <Section title={tr("common.lensBlur")}>
      <Check
        label={tr("common.apply")}
        checked={lb.enabled}
        onChange={(enabled) => {
          set({ enabled }, "step");
          if (enabled && !lb.depth) onEstimate();
        }}
      />
      <div className={`flex flex-col gap-3 ${lb.enabled ? "" : "opacity-50"}`}>
        <CRSlider label={tr("cameraRaw.toolPanels.blurAmount")} value={lb.amount} min={0} max={100} resetTo={50} onChange={(amount) => set({ amount })} />
        <div className="flex flex-col gap-1">
          <span className="text-[11px] text-[var(--text-dim)]">{tr("cameraRaw.toolPanels.bokeh")}</span>
          <div role="group" aria-label={tr("cameraRaw.toolPanels.bokeh")} className="flex gap-1">
            {BOKEH.map((b) => (
              <button
                key={b.id}
                type="button"
                aria-label={b.label}
                aria-pressed={lb.bokeh === b.id}
                title={b.label}
                onClick={() => set({ bokeh: b.id }, "step")}
                className={`flex h-7 flex-1 items-center justify-center rounded border ${lb.bokeh === b.id ? "border-[var(--accent)] bg-[var(--accent-soft)] text-[var(--text)]" : "border-[var(--border)] text-[var(--text-dim)]"}`}
              >
                <BokehIcon shape={b.id} />
              </button>
            ))}
          </div>
        </div>
        <CRSlider label={tr("cameraRaw.toolPanels.boost")} value={lb.boost} min={0} max={100} resetTo={50} onChange={(boost) => set({ boost })} />
        <DualRange label={tr("cameraRaw.toolPanels.focalRange")} value={lb.focalRange} track="linear-gradient(to right, #f0a040, #303060)" resetTo={[0, 20]} onChange={(focalRange) => set({ focalRange })} />
        <div className="flex flex-wrap items-center gap-1.5">
          <PickButton label={tr("cameraRaw.toolPanels.focusPoint")} pressed={focusPicking} onClick={toggleFocus} title={tr("cameraRaw.toolPanels.clickThePictureWhereItShould")}>
            {tr("cameraRaw.toolPanels.pickFocus")}
          </PickButton>
          <PickButton label={tr("cameraRaw.toolPanels.subjectFocus")} pressed={false} disabled={!aiAvailable || busy} onClick={onSubjectFocus} title={aiAvailable ? tr("cameraRaw.toolPanels.keepTheSubjectFoundByAi") : tr("cameraRaw.toolPanels.needsTheAiServer")}>
            {tr("cameraRaw.toolPanels.subjectFocus")}
          </PickButton>
          <Button variant="ghost" onClick={onEstimate} disabled={busy}>
            {tr("cameraRaw.toolPanels.estimateDepth")}
          </Button>
        </div>
        <Hint>{lb.depth ? tr("cameraRaw.toolPanels.depthMapWidthHeightFocusAt", { width: lb.depth.width, height: lb.depth.height, x: lb.focus ? Math.round(lb.focus.x * 100) : "", y: lb.focus ? Math.round(lb.focus.y * 100) : "", focus: !!(lb.focus) }) : tr("cameraRaw.toolPanels.noDepthMapYetEstimateOne")}</Hint>
        <Check label={tr("cameraRaw.toolPanels.visualizeDepth")} checked={visualize} onChange={setVisualize} title={tr("cameraRaw.toolPanels.showTheDepthMapWarmIs")} />
      </div>
    </Section>
  );
};

/* ---------- Presets ---------- */

export interface AppliedPreset {
  name: string;
  patch: CameraRawPresetPatch;
  /** The settings it was applied on, and the result (the Amount slider shows while nothing else has changed). */
  before: S;
  after: S;
  amount: number;
}

export const PresetsPanel = ({
  s,
  edit,
  setHover,
  applied,
  setApplied,
  notify,
}: {
  s: S;
  edit: Edit;
  setHover: (patch: CameraRawPresetPatch | null) => void;
  applied: AppliedPreset | null;
  setApplied: (a: AppliedPreset | null) => void;
  notify: (text: string) => void;
}) => {
  const [user, setUser] = useState<CameraRawUserPreset[]>(loadUserPresets);
  const [creating, setCreating] = useState<string | null>(null);
  const [renaming, setRenaming] = useState<{ id: string; name: string } | null>(null);
  const groups = [...new Set(CAMERA_RAW_PRESETS.map((p) => p.group))];

  const apply = (name: string, patch: CameraRawPresetPatch) => {
    setHover(null);
    let before: S | null = null;
    let after: S | null = null;
    edit((c) => {
      before = c;
      after = applyPreset(c, patch, 100);
      return after;
    }, "step");
    if (before && after) setApplied({ name, patch, before, after, amount: 100 });
  };

  const row = (key: string, name: string, patch: CameraRawPresetPatch, extra?: React.ReactNode, title?: string) => (
    <li key={key} className="flex items-center gap-1">
      <button
        type="button"
        onClick={() => apply(name, patch)}
        onMouseEnter={() => setHover(patch)}
        onMouseLeave={() => setHover(null)}
        onFocus={() => setHover(patch)}
        onBlur={() => setHover(null)}
        title={title ?? tr("cameraRaw.toolPanels.hoverToPreviewClickApply")}
        className={`flex-1 truncate rounded px-2 py-1 text-left text-[11px] hover:bg-[var(--surface-3)] ${applied?.name === name && applied.after === s ? "text-[var(--accent)]" : "text-[var(--text)]"}`}
      >
        {name}
      </button>
      {extra}
    </li>
  );

  return (
    <div className="flex flex-col">
      {applied && applied.after === s && (
        <Section title={tr("cameraRaw.toolPanels.amountName", { name: applied.name })}>
          <CRSlider
            label={tr("cameraRaw.toolPanels.presetAmount")}
            value={applied.amount}
            min={0}
            max={200}
            suffix=" %"
            resetTo={100}
            onChange={(amount) => {
              const next = applyPreset(applied.before, applied.patch, amount);
              edit(() => next);
              setApplied({ ...applied, amount, after: next });
            }}
          />
        </Section>
      )}
      <section aria-label={tr("cameraRaw.toolPanels.userPresets")} className="flex flex-col gap-2 border-b border-[var(--border)] p-3">
        <div className="flex items-center justify-between">
          <h3 className="text-[11.5px] font-semibold">{tr("cameraRaw.toolPanels.userPresets")}</h3>
          <Button variant="ghost" onClick={() => setCreating(creating === null ? `Preset ${user.length + 1}` : null)}>
            {tr("cameraRaw.toolPanels.createPreset")}
          </Button>
        </div>
        {creating !== null && (
          <form
            className="flex items-center gap-1"
            onSubmit={(e) => {
              e.preventDefault();
              const next = saveUserPreset(creating, presetFromSettings(s));
              if (next) {
                setUser(next);
                notify(tr("cameraRaw.toolPanels.savedPresetName", { name: next[next.length - 1].name }));
              } else notify(tr("cameraRaw.toolPanels.thePresetCouldntBeSavedStorage"));
              setCreating(null);
            }}
          >
            <input
              autoFocus
              aria-label={tr("common.presetName")}
              value={creating}
              onChange={(e) => setCreating(e.target.value)}
              onKeyDown={(e) => e.key === "Escape" && setCreating(null)}
              className="min-w-0 flex-1 rounded border border-[var(--border)] bg-[var(--surface-2)] px-1.5 py-1 text-[11px]"
            />
            <Button type="submit" variant="primary">
              {tr("common.save")}
            </Button>
          </form>
        )}
        {user.length === 0 && creating === null && <Hint>{tr("cameraRaw.toolPanels.saveTheCurrentEditSettingsNot")}</Hint>}
        <ul className="flex flex-col">
          {user.map((u) =>
            renaming?.id === u.id ? (
              <li key={u.id}>
                <input
                  autoFocus
                  aria-label={tr("cameraRaw.toolPanels.newPresetName")}
                  value={renaming.name}
                  onChange={(e) => setRenaming({ id: u.id, name: e.target.value })}
                  onBlur={() => {
                    setUser(renameUserPreset(u.id, renaming.name));
                    setRenaming(null);
                  }}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") (e.target as HTMLInputElement).blur();
                    if (e.key === "Escape") setRenaming(null);
                  }}
                  className="w-full rounded border border-[var(--accent)] bg-[var(--surface-2)] px-1.5 py-1 text-[11px]"
                />
              </li>
            ) : (
              row(
                u.id,
                u.name,
                u.patch,
                <>
                  <button type="button" aria-label={tr("cameraRaw.toolPanels.renameName", { name: u.name })} title={tr("common.rename")} onClick={() => setRenaming({ id: u.id, name: u.name })} className="px-1 text-[11px] text-[var(--text-faint)] hover:text-[var(--text)]">
                    ✎
                  </button>
                  <button type="button" aria-label={tr("cameraRaw.toolPanels.deleteName", { name: u.name })} title={tr("common.delete")} onClick={() => setUser(deleteUserPreset(u.id))} className="px-1 text-[11px] text-[var(--text-faint)] hover:text-[var(--danger)]">
                    ×
                  </button>
                </>
              )
            )
          )}
        </ul>
      </section>
      {groups.map((g) => (
        <section key={g} aria-label={tr("cameraRaw.toolPanels.gPresets", { g })} className="border-b border-[var(--border)] p-3">
          <h3 className="mb-1 text-[11.5px] font-semibold">{g}</h3>
          <ul className="flex flex-col">{CAMERA_RAW_PRESETS.filter((p: CameraRawPreset) => p.group === g).map((p) => row(p.id, p.name, p.patch))}</ul>
        </section>
      ))}
    </div>
  );
};
