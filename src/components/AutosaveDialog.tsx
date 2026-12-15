import { useState } from "react";
import { Modal } from "./Dialogs";
import { Button, Select, Toggle } from "./controls";
import type { AutosaveApi } from "../lib/autosave/useAutosave";
import { formatWhen } from "../lib/autosave/useAutosave";
import type { VersionInfo } from "../lib/autosave/store";
import { storedChars } from "../lib/autosave/store";
import { projectFileName } from "../lib/project/format";
import type { AutosavePrefs } from "../lib/workspace";
import { AUTOSAVE_KEEP, AUTOSAVE_MINUTES } from "../lib/workspace";
import { tr, trRich } from "../i18n";
import { fixed } from "../i18n/format";

const size = (chars: number): string =>
  chars < 1000 ? `${chars} B` : chars < 1_000_000 ? `${fixed((chars / 1000), chars < 10_000 ? 1 : 0)} KB` : `${fixed((chars / 1_000_000), 1)} MB`;

/** Why a version is in the list. */
const kindOf = (version: VersionInfo, newest: boolean): string =>
  newest
    ? tr("autosaveDialog.latest")
    : version.checkpoint === "manual"
      ? version.note ?? tr("autosaveDialog.keptOnPurpose")
      : version.checkpoint === "session"
        ? tr("autosaveDialog.endOfAnEarlierSession")
        : tr("autosaveDialog.earlierVersion");

/**
 * File ▸ Autosave & recovery… — the two switches, how often an earlier
 * version is kept, where it all is, and the versions themselves: go back to
 * one, save one as a project file, or delete it.
 */
const AutosaveDialog = ({
  autosave,
  prefs,
  onPrefs,
  onSaveFile,
  onClose,
}: {
  autosave: AutosaveApi;
  prefs: AutosavePrefs;
  onPrefs: (patch: Partial<AutosavePrefs>) => void;
  /** Hand a project file to the browser to save. */
  onSaveFile: (text: string, filename: string) => void;
  onClose: () => void;
}) => {
  const [busy, setBusy] = useState<string | null>(null);
  const { versions, status, recovery } = autosave;
  const run = async (id: string, job: () => Promise<unknown>) => {
    setBusy(id);
    try {
      await job();
    } finally {
      setBusy(null);
    }
  };

  const where = !autosave.available
    ? tr("autosaveDialog.thisBrowserGivesTheEditorNowhere")
    : autosave.kind === "file"
      ? tr("autosaveDialog.filesInLocation", { location: autosave.location ?? tr("autosaveDialog.theAppsDataFolder") })
      : tr("autosaveDialog.thisBrowsersStorageForThisSite");

  const state =
    status.state === "unavailable"
      ? tr("autosaveDialog.notAvailable")
      : status.state === "off"
        ? tr("autosaveDialog.offNothingIsBeingSavedFor")
        : status.state === "error"
          ? status.error ?? tr("autosaveDialog.theLastAutosaveFailed")
          : status.state === "starting"
            ? tr("common.checking")
            : status.state === "saving" || status.state === "pending"
              ? tr("autosaveDialog.saving")
              : status.savedAt
                ? tr("autosaveDialog.savedAtSavedat", { savedAt: formatWhen(status.savedAt) })
                : tr("autosaveDialog.nothingToSaveYet");

  return (
    <Modal title={tr("autosaveDialog.autosaveRecovery")} onClose={onClose} width="44rem">
      <div className="flex flex-col gap-5">
        <div className="flex flex-col gap-3">
          <Toggle label={tr("autosaveDialog.autosaveTheProjectAfterEveryChange")} checked={prefs.enabled} onChange={(enabled) => onPrefs({ enabled })} />
          <Toggle
            label={tr("autosaveDialog.whenTheEditorStartsBringBack")}
            checked={prefs.recover}
            onChange={(recover) => onPrefs({ recover })}
          />
          <p className="text-[11px] leading-snug text-[var(--text-faint)]">
            {tr("autosaveDialog.afterACrashClosedWindowOr")}
          </p>
          <div className="grid grid-cols-2 gap-3">
            <Select
              label={tr("autosaveDialog.keepAnEarlierVersionEvery")}
              value={prefs.everyMinutes}
              options={AUTOSAVE_MINUTES.map((m) => ({ label: m === 1 ? tr("autosaveDialog.minute") : tr("autosaveDialog.mMinutes", { m }), value: m as number }))}
              onChange={(everyMinutes) => onPrefs({ everyMinutes })}
            />
            <Select
              label={tr("autosaveDialog.earlierVersionsKept")}
              value={prefs.keep}
              options={AUTOSAVE_KEEP.map((n) => ({ label: String(n), value: n as number }))}
              onChange={(keep) => onPrefs({ keep })}
            />
          </div>
        </div>

        <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1.5 text-[11px]">
          <dt className="text-[var(--text-faint)]">{tr("autosaveDialog.status")}</dt>
          <dd data-testid="autosave-state" className={status.state === "error" ? "font-medium text-[var(--danger)]" : "text-[var(--text)]"}>
            {state}
          </dd>
          <dt className="text-[var(--text-faint)]">{tr("autosaveDialog.keptIn")}</dt>
          <dd className="break-all text-[var(--text-dim)]" data-testid="autosave-where">
            {where}
          </dd>
          {autosave.available && (
            <>
              <dt className="text-[var(--text-faint)]">{tr("autosaveDialog.spaceUsed")}</dt>
              <dd className="text-[var(--text-dim)]" data-testid="autosave-usage">
                {tr("autosaveDialog.valueForCountVersionAPicture", { value: size(storedChars([...versions])), count: versions.length })}
              </dd>
            </>
          )}
        </dl>

        {recovery?.available && (
          <p role="status" className="rounded-[var(--radius)] border border-[var(--accent)] bg-[var(--accent-soft)] px-2.5 py-2 text-[11px] leading-snug text-[var(--text)]">
            {tr("autosaveDialog.theAutosaveOfSavedatIsNewer", { savedAt: formatWhen(recovery.available.savedAt) })}
          </p>
        )}

        {autosave.available && (
          <div className="flex flex-col gap-2">
            <h3 className="text-[10px] font-semibold uppercase tracking-[0.07em] text-[var(--text-faint)]">{tr("autosaveDialog.versions")}</h3>
            {versions.length === 0 ? (
              <p className="text-[11px] text-[var(--text-dim)]">{tr("autosaveDialog.noAutosavesYetTheFirstIs")}</p>
            ) : (
              <ul aria-label={tr("autosaveDialog.autosavedVersions")} className="flex max-h-64 flex-col overflow-y-auto rounded-[var(--radius)] border border-[var(--border)]">
                {versions.map((version, i) => (
                  <li
                    key={version.id}
                    className="flex items-center gap-3 border-b border-[var(--border)] px-2.5 py-1.5 text-[11px] last:border-b-0"
                  >
                    <span className="w-28 shrink-0 tabular-nums text-[var(--text)]">{formatWhen(version.savedAt, Date.now(), true)}</span>
                    <span className="min-w-0 flex-1 truncate text-[var(--text-dim)]" title={`${version.name} · ${kindOf(version, i === 0)}`}>
                      {trRich("autosaveDialog.nameVersionDesignsDesign", { name: version.name, version: kindOf(version, i === 0), designs: version.designs }, { strong: (c) => <strong className="font-medium text-[var(--text)]">{c}</strong> })}
                    </span>
                    <Button
                      disabled={!!busy}
                      title={tr("autosaveDialog.openThisVersionInPlaceOf")}
                      onClick={() => void run(version.id, async () => (await autosave.restore(version)) && onClose())}
                    >
                      {busy === version.id ? tr("autosaveDialog.working") : tr("autosaveDialog.goBackToThis")}
                    </Button>
                    <Button
                      variant="ghost"
                      disabled={!!busy}
                      title={tr("autosaveDialog.saveThisVersionAsAProject")}
                      onClick={() =>
                        void run(version.id, async () => {
                          try {
                            onSaveFile(await autosave.exportVersion(version), projectFileName(version.name));
                          } catch {
                            // restore() reports unreadable versions; here the button simply does nothing more.
                          }
                        })
                      }
                    >
                      {tr("autosaveDialog.saveAsFile")}
                    </Button>
                    <Button variant="danger" disabled={!!busy} title={tr("autosaveDialog.deleteThisVersion")} onClick={() => void run(version.id, () => autosave.remove(version.id))}>
                      {tr("common.delete")}
                    </Button>
                  </li>
                ))}
              </ul>
            )}
          </div>
        )}
      </div>

      <div className="mt-4 flex items-center justify-between gap-2">
        <Button
          variant="danger"
          disabled={!autosave.available || versions.length === 0 || !!busy}
          onClick={() => {
            if (window.confirm(tr("autosaveDialog.deleteEveryAutosavedVersionWhatIs"))) void run("all", autosave.clear);
          }}
        >
          {tr("autosaveDialog.deleteAllAutosaves")}
        </Button>
        <Button variant="primary" onClick={onClose}>
          {tr("common.done")}
        </Button>
      </div>
    </Modal>
  );
};

export default AutosaveDialog;
