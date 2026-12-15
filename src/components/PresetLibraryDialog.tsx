import { useRef, useState } from "react";
import type { ReactNode } from "react";
import type { Gradient, StrokeStyle } from "../types";
import type { PatternData } from "../lib/fill/patterns";
import type { BrushPresetData, LibraryPreset, PresetKind } from "../lib/presets/library";
import {
  builtInPresets,
  createGroup,
  deleteGroup,
  deletePresets,
  describePreset,
  kindInfo,
  movePresets,
  PRESET_KINDS,
  renameGroup,
  renamePreset,
  useLibrary,
} from "../lib/presets/library";
import type { ConflictAction, ConflictDecisions, ImportPlan, ImportProblem, ImportResult, ParsedImport } from "../lib/presets/exchange";
import {
  applyImport,
  decisionErrors,
  planImport,
  presetSetFileName,
  readPresetFiles,
  serializePresetSet,
} from "../lib/presets/exchange";
import { gradientPreviewCss } from "../lib/gradients";
import { Modal } from "./Dialogs";
import { Button, inputClass } from "./controls";
import { Icon } from "./icons";
import { tr } from "../i18n";

type KindFilter = "all" | PresetKind;

interface Notice {
  tone: "info" | "error";
  text: string;
}

interface ImportSession {
  parsed: ParsedImport;
  plan: ImportPlan;
  decisions: ConflictDecisions;
}

const smallInput = `${inputClass} !w-auto min-w-0 flex-1 !py-1`;
const heading = "text-[10px] font-semibold uppercase tracking-[0.07em] text-[var(--text-faint)]";
const linkButton = "rounded-[4px] px-1.5 py-0.5 text-[10.5px] text-[var(--text-dim)] hover:bg-[var(--surface-3)] hover:text-[var(--text)] disabled:opacity-40";

const CHECKER = "repeating-conic-gradient(#ccc 0 25%, #fff 0 50%)";

/** A small picture of what a preset is, by kind. */
export const PresetPreview = ({ preset }: { preset: LibraryPreset }) => {
  const box = "flex h-6 w-9 shrink-0 items-center justify-center overflow-hidden rounded-[4px] border border-[var(--border)]";
  switch (preset.kind) {
    case "brush": {
      const b = preset.data as Partial<BrushPresetData>;
      const round = b.tip === undefined || b.tip === "round" || b.tip === "spray";
      return (
        <span aria-hidden="true" className={`${box} bg-white`}>
          <span
            style={{
              width: 16,
              height: Math.max(3, 16 * ((b.roundness ?? 100) / 100)),
              transform: `rotate(${-(b.angle ?? 0)}deg)`,
              borderRadius: round ? "50%" : 1,
              background: round ? `radial-gradient(circle, #111 ${(b.hardness ?? 80) * 0.7}%, transparent 72%)` : "#111",
              opacity: b.tip === "spray" || b.tip === "chalk" || b.tip === "bristle" ? 0.6 : 1,
            }}
          />
        </span>
      );
    }
    case "gradient":
      return (
        <span
          aria-hidden="true"
          className={box}
          style={{ backgroundImage: `${gradientPreviewCss(preset.data as Gradient)}, ${CHECKER}`, backgroundSize: "100% 100%, 8px 8px" }}
        />
      );
    case "stroke": {
      const st = preset.data as StrokeStyle;
      return (
        <span
          aria-hidden="true"
          className={`${box} p-[3px]`}
          style={st.fill === "gradient" ? { backgroundImage: gradientPreviewCss(st.gradient) } : { backgroundColor: st.color }}
        >
          <span className="h-full w-full rounded-[2px] bg-[var(--surface)]" />
        </span>
      );
    }
    case "layerStyle":
      return (
        <span aria-hidden="true" className={`${box} bg-[var(--surface-2)] text-[var(--text-dim)]`}>
          <Icon name="fx" size={13} />
        </span>
      );
    case "cameraRaw":
      return (
        <span aria-hidden="true" className={`${box} bg-[var(--surface-2)] text-[var(--text-dim)]`}>
          <Icon name="sliders" size={13} />
        </span>
      );
    case "pattern":
      // The tile itself, larger than the other previews: it is the only way to tell patterns apart.
      return (
        <img
          data-pattern-thumb=""
          src={(preset.data as PatternData).src}
          alt=""
          draggable={false}
          className="h-10 w-10 shrink-0 rounded-[4px] border border-[var(--border)] object-contain"
          style={{ backgroundImage: CHECKER, backgroundSize: "8px 8px" }}
        />
      );
  }
};


/** The outcome of an import, in a sentence or two. */
const importSummary = (result: ImportResult, problems: ImportProblem[]): string => {
  const parts: string[] = [];
  if (result.added) parts.push(tr("presetLibraryDialog.addedAdded", { added: result.added }));
  if (result.replaced) parts.push(tr("presetLibraryDialog.replacedReplaced", { replaced: result.replaced }));
  if (result.skipped) parts.push(tr("presetLibraryDialog.skippedSkipped", { skipped: result.skipped }));
  if (result.identical) parts.push(tr("presetLibraryDialog.identicalAlreadyInYourLibraryUnchanged", { identical: result.identical }));
  let text = parts.length ? tr("presetLibraryDialog.importFinishedParts", { parts: parts.join(", ") }) : tr("presetLibraryDialog.nothingWasImported");
  if (result.overLimit.length) {
    const kinds = [...new Set(result.overLimit.map((p) => kindInfo(p.kind).noun))].join(", ");
    text += tr("presetLibraryDialog.countPresetLeftOutBecauseThe", { count: result.overLimit.length, kinds });
  }
  if (problems.length) text += tr("presetLibraryDialog.countEntryCouldntBeReadEntries", { count: problems.length });
  return text;
};

/**
 * The preset library: every saved preset in one place. Browse by kind,
 * filter by name as you type, rename, delete, file into groups, export a set
 * to a file and import sets — with every name clash shown and decided
 * before anything changes.
 */
const PresetLibraryDialog = ({
  onClose,
  onSaveFile,
  initialKind,
}: {
  /** The kind to show first; left out, every kind. */
  initialKind?: PresetKind;
  onClose: () => void;
  /** Hand a file to the browser to save. */
  onSaveFile: (text: string, filename: string) => void;
}) => {
  const library = useLibrary();
  const [kind, setKind] = useState<KindFilter>(initialKind ?? "all");
  const [query, setQuery] = useState("");
  const [picked, setPicked] = useState<ReadonlySet<string>>(new Set());
  const [renaming, setRenaming] = useState<{ id: string; name: string; error?: string } | null>(null);
  const [groupEdit, setGroupEdit] = useState<{ from: string | null; name: string; error?: string; moveSelection?: boolean } | null>(null);
  const [confirm, setConfirm] = useState<{ what: "presets"; ids: string[] } | { what: "group"; name: string } | null>(null);
  const [exporting, setExporting] = useState<{ ids: string[]; name: string } | null>(null);
  const [notice, setNotice] = useState<Notice | null>(null);
  const [session, setSession] = useState<ImportSession | null>(null);
  const [reading, setReading] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);

  const say = (tone: Notice["tone"], text: string) => setNotice({ tone, text });
  const report = (result: { ok: true } | { ok: false; message: string }): boolean => {
    if (!result.ok) say("error", result.message);
    return result.ok;
  };

  /* ---------- what is shown ---------- */

  const tokens = query.toLowerCase().split(/\s+/).filter(Boolean);
  const matches = (p: LibraryPreset) => (kind === "all" || p.kind === kind) && tokens.every((t) => p.name.toLowerCase().includes(t));
  const shown = library.presets.filter(matches);
  const shownBuiltIns = builtInPresets().filter(matches);
  const selected = shown.filter((p) => picked.has(p.id));
  const selectedIds = selected.map((p) => p.id);
  const groups = [...library.groups].sort((a, b) => a.localeCompare(b));
  const filtering = tokens.length > 0 || kind !== "all";

  const toggle = (ids: string[], on: boolean) =>
    setPicked((prev) => {
      const next = new Set(prev);
      for (const id of ids) {
        if (on) next.add(id);
        else next.delete(id);
      }
      return next;
    });

  /* ---------- actions ---------- */

  const commitRename = () => {
    if (!renaming) return;
    const result = renamePreset(renaming.id, renaming.name);
    if (result.ok) setRenaming(null);
    else setRenaming({ ...renaming, error: result.message });
  };

  const commitGroup = () => {
    if (!groupEdit) return;
    const result = groupEdit.from === null ? createGroup(groupEdit.name) : renameGroup(groupEdit.from, groupEdit.name);
    if (!result.ok) {
      setGroupEdit({ ...groupEdit, error: result.message });
      return;
    }
    if (groupEdit.moveSelection && selectedIds.length) report(movePresets(selectedIds, result.group));
    setGroupEdit(null);
  };

  const startExport = (presets: LibraryPreset[], name: string) => {
    setNotice(null);
    if (presets.length === 0) return say("info", tr("presetLibraryDialog.thereIsNothingOfYourOwn"));
    setExporting({ ids: presets.map((p) => p.id), name });
  };

  const commitExport = () => {
    if (!exporting) return;
    const ids = new Set(exporting.ids);
    const presets = library.presets.filter((p) => ids.has(p.id));
    const filename = presetSetFileName(exporting.name);
    try {
      onSaveFile(serializePresetSet(exporting.name, presets), filename);
      say("info", tr("presetLibraryDialog.exportedCountPresetToFilenamePresets", { count: presets.length, filename }));
    } catch {
      say("error", tr("presetLibraryDialog.theFileCouldntBeSaved"));
    }
    setExporting(null);
  };

  const startImport = async (files: File[]) => {
    if (files.length === 0) return;
    setNotice(null);
    setReading(true);
    let parsed: ParsedImport;
    try {
      parsed = await readPresetFiles(files);
    } catch {
      parsed = { presets: [], problems: files.map((f) => ({ file: f.name, reason: tr("presetLibraryDialog.theFileCouldntBeRead") })), notes: [] };
    }
    setReading(false);
    setSession({ parsed, plan: planImport(library, parsed.presets), decisions: {} });
  };

  /* ---------- the import review ---------- */

  const importView = (s: ImportSession) => {
    const { plan, parsed, decisions } = s;
    const errors = decisionErrors(library, plan, decisions);
    const undecided = plan.conflicts.filter((c) => !decisions[c.key]).length;
    const blocked = Object.keys(errors).length;
    const decide = (key: string, action: ConflictAction) =>
      setSession({ ...s, decisions: { ...decisions, [key]: { action, name: action === "keepBoth" ? decisions[key]?.name : undefined } } });
    const decideAll = (action: ConflictAction) =>
      setSession({ ...s, decisions: Object.fromEntries(plan.conflicts.map((c) => [c.key, { action, name: action === "keepBoth" ? decisions[c.key]?.name : undefined }])) });
    const willAdd = plan.fresh.length + plan.conflicts.filter((c) => decisions[c.key]?.action === "keepBoth").length;
    const willReplace = plan.conflicts.filter((c) => decisions[c.key]?.action === "replace").length;
    const nothing = plan.fresh.length === 0 && plan.conflicts.length === 0;

    const run = () => {
      const result = applyImport(plan, decisions);
      if (!result.ok) return say("error", result.error ?? tr("presetLibraryDialog.theImportCouldntBeSaved"));
      setSession(null);
      setPicked(new Set());
      say(result.overLimit.length ? "error" : "info", importSummary(result, parsed.problems));
    };

    const ACTIONS: { action: ConflictAction; label: string; title: string }[] = [
      { action: "replace", label: tr("common.replace"), title: tr("presetLibraryDialog.swapTheOneInYourLibrary") },
      { action: "keepBoth", label: tr("presetLibraryDialog.keepBoth"), title: tr("presetLibraryDialog.keepYoursAndAddTheIncoming") },
      { action: "skip", label: tr("presetLibraryDialog.skip"), title: tr("presetLibraryDialog.leaveYourLibraryAsItIs") },
    ];

    return (
      <div className="flex flex-col gap-3" aria-label={tr("presetLibraryDialog.importPresets")} role="region">
        <div className="flex flex-col gap-1">
          <h3 className="text-[12px] font-semibold">{tr("presetLibraryDialog.importPresets")}</h3>
          <p role="status" className="text-[11.5px] text-[var(--text-dim)]">
            {nothing && plan.identical.length === 0
              ? tr("presetLibraryDialog.nothingInWhatYouChoseCan")
              : [
                  plan.fresh.length ? tr("presetLibraryDialog.countNew", { count: plan.fresh.length }) : "",
                  plan.conflicts.length ? tr("presetLibraryDialog.countConflictToDecideConflicts", { count: plan.conflicts.length }) : "",
                  plan.identical.length ? tr("presetLibraryDialog.countAlreadyInYourLibraryUnchanged", { count: plan.identical.length }) : "",
                  parsed.problems.length ? tr("presetLibraryDialog.countEntryCouldntBeReadEntries2", { count: parsed.problems.length }) : "",
                ]
                  .filter(Boolean)
                  .join(" · ")}
          </p>
          <p className="text-[10.5px] text-[var(--text-faint)]">{tr("presetLibraryDialog.nothingChangesInYourLibraryUntil")}</p>
        </div>

        {parsed.problems.length > 0 && (
          <details open={nothing} className="rounded-[var(--radius)] border border-[var(--border)] p-2 text-[11px]">
            <summary className="cursor-pointer select-none font-medium text-[var(--danger)]">
              {tr("presetLibraryDialog.countEntryCouldntBeReadAnd", { count: parsed.problems.length })}
            </summary>
            <ul aria-label={tr("presetLibraryDialog.unreadableEntries")} className="mt-1.5 flex max-h-40 flex-col gap-1 overflow-y-auto">
              {parsed.problems.map((p, i) => (
                <li key={i} className="text-[var(--text-dim)]">
                  <span className="text-[var(--text)]">{p.item ? tr("presetLibraryDialog.itemInFile", { item: p.item, file: p.file }) : p.file}</span>: {p.reason}
                </li>
              ))}
            </ul>
          </details>
        )}
        {[...parsed.notes, ...plan.notes].length > 0 && (
          <ul aria-label={tr("presetLibraryDialog.importNotes")} className="flex flex-col gap-0.5 text-[10.5px] text-[var(--text-dim)]">
            {[...parsed.notes, ...plan.notes].map((n, i) => (
              <li key={i}>{n}</li>
            ))}
          </ul>
        )}

        {plan.conflicts.length > 0 && (
          <section aria-label={tr("presetLibraryDialog.conflicts")} className="flex flex-col gap-2">
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-[var(--radius)] border border-[var(--border)] bg-[var(--surface-2)] px-2.5 py-2">
              <span className="text-[11.5px] text-[var(--text)]">
                {plan.conflicts.length === 1
                  ? tr("presetLibraryDialog.n1IncomingPresetHasTheSame")
                  : tr("presetLibraryDialog.countIncomingPresetsHaveTheSame", { count: plan.conflicts.length })}
              </span>
              <span role="group" aria-label={tr("presetLibraryDialog.applyToAllConflicts")} className="flex items-center gap-1.5">
                <span className="text-[10.5px] text-[var(--text-faint)]">{tr("presetLibraryDialog.applyToAll")}</span>
                {ACTIONS.map((a) => (
                  <Button key={a.action} title={tr("presetLibraryDialog.titleForEveryConflict", { title: a.title })} onClick={() => decideAll(a.action)}>
                    {tr("presetLibraryDialog.labelAll", { label: a.label })}
                  </Button>
                ))}
              </span>
            </div>
            <ul className="flex flex-col rounded-[var(--radius)] border border-[var(--border)]">
              {plan.conflicts.map((c) => {
                const d = decisions[c.key];
                const error = d ? errors[c.key] : undefined;
                const label = `${c.incoming.name} (${kindInfo(c.incoming.kind).noun})`;
                return (
                  <li key={c.key} aria-label={label} className="flex flex-col gap-1.5 border-b border-[var(--border)] px-2.5 py-2 last:border-b-0">
                    <div className="flex items-center gap-3">
                      <span className="flex min-w-0 flex-1 flex-col gap-1">
                        <span className="flex items-center gap-1.5 text-[11.5px] text-[var(--text)]">
                          <span className="truncate font-medium">{c.incoming.name}</span>
                          <span className="shrink-0 rounded-full bg-[var(--surface-3)] px-1.5 py-px text-[9.5px] text-[var(--text-dim)]">{kindInfo(c.incoming.kind).title}</span>
                        </span>
                        <span className="grid grid-cols-2 gap-2 text-[10.5px] text-[var(--text-dim)]">
                          <span className="flex min-w-0 items-center gap-1.5">
                            <PresetPreview preset={c.existing} />
                            <span className="min-w-0 truncate" title={describePreset(c.existing)}>
                              <span className="text-[var(--text-faint)]">{tr("presetLibraryDialog.yours")} </span>
                              {describePreset(c.existing)}
                            </span>
                          </span>
                          <span className="flex min-w-0 items-center gap-1.5">
                            <PresetPreview preset={{ ...c.existing, data: c.incoming.data }} />
                            <span className="min-w-0 truncate" title={describePreset({ ...c.existing, data: c.incoming.data })}>
                              <span className="text-[var(--text-faint)]">{tr("presetLibraryDialog.incoming")} </span>
                              {describePreset({ ...c.existing, data: c.incoming.data })}
                            </span>
                          </span>
                        </span>
                      </span>
                      <span role="radiogroup" aria-label={tr("presetLibraryDialog.whatToDoWithLabel", { label })} className="flex shrink-0 gap-0.5 rounded-[var(--radius)] border border-[var(--border)] bg-[var(--surface-2)] p-0.5">
                        {ACTIONS.map((a) => (
                          <button
                            key={a.action}
                            type="button"
                            role="radio"
                            aria-checked={d?.action === a.action}
                            title={a.title}
                            onClick={() => decide(c.key, a.action)}
                            className={`rounded-[5px] px-2 py-1 text-[11px] font-medium ${
                              d?.action === a.action ? "bg-[var(--accent)] text-[var(--accent-text)]" : "text-[var(--text-dim)] hover:bg-[var(--surface-3)] hover:text-[var(--text)]"
                            }`}
                          >
                            {a.label}
                          </button>
                        ))}
                      </span>
                    </div>
                    {d?.action === "keepBoth" && (
                      <label className="flex items-center gap-2 text-[10.5px] text-[var(--text-dim)]">
                        {tr("presetLibraryDialog.importTheIncomingOneAs")}
                        <input
                          aria-label={tr("presetLibraryDialog.newNameForTheIncomingLabel", { label })}
                          aria-invalid={!!error}
                          className={smallInput}
                          value={d.name ?? c.suggestedName}
                          onChange={(e) => setSession({ ...s, decisions: { ...decisions, [c.key]: { action: "keepBoth", name: e.target.value } } })}
                        />
                      </label>
                    )}
                    {d?.action === "replace" && <p className="text-[10.5px] text-[var(--text-faint)]">{tr("presetLibraryDialog.yourNameWillBeReplacedThis", { name: c.existing.name })}</p>}
                    {error && (
                      <p role="alert" className="text-[10.5px] text-[var(--danger)]">
                        {error}
                      </p>
                    )}
                  </li>
                );
              })}
            </ul>
          </section>
        )}

        {plan.fresh.length > 0 && (
          <details className="rounded-[var(--radius)] border border-[var(--border)] p-2 text-[11px]">
            <summary className="cursor-pointer select-none font-medium text-[var(--text)]">{tr("presetLibraryDialog.countNewPresetWillBeAdded", { count: plan.fresh.length })}</summary>
            <ul aria-label={tr("presetLibraryDialog.newPresets")} className="mt-1.5 flex max-h-40 flex-col gap-1 overflow-y-auto">
              {plan.fresh.map((p) => (
                <li key={p.key} className="flex items-center gap-2 text-[var(--text-dim)]">
                  <span className="text-[var(--text)]">{p.name}</span>
                  <span className="text-[var(--text-faint)]">
                    {kindInfo(p.kind).title}
                    {p.group ? ` · ${p.group}` : ""}
                  </span>
                </li>
              ))}
            </ul>
          </details>
        )}

        <div className="flex items-center justify-between gap-3 border-t border-[var(--border)] pt-3">
          <span role="status" className="text-[11px] text-[var(--text-dim)]">
            {undecided > 0
              ? tr("presetLibraryDialog.undecidedConflictStillNeedsAChoice", { undecided })
              : blocked > 0
                ? tr("presetLibraryDialog.blockedNameNeedsFixingNamesNeed", { blocked })
                : nothing
                  ? ""
                  : tr("presetLibraryDialog.readyWilladdToAddWillreplaceReplace", { willAdd, willReplace })}
          </span>
          <span className="flex gap-2">
            <Button variant="ghost" onClick={() => setSession(null)}>
              {nothing ? tr("presetLibraryDialog.back") : tr("presetLibraryDialog.cancelImport")}
            </Button>
            {!nothing && (
              <Button variant="primary" disabled={blocked > 0} onClick={run} title={blocked > 0 ? tr("presetLibraryDialog.decideEveryConflictFirst") : undefined}>
                {tr("common.import")}
              </Button>
            )}
          </span>
        </div>
      </div>
    );
  };

  /* ---------- the browser ---------- */

  const row = (p: LibraryPreset, showGroup = false) => {
    const editing = renaming?.id === p.id ? renaming : null;
    return (
      <li key={p.id} aria-label={p.name} className="flex flex-col gap-1 border-b border-[var(--border)] px-2.5 py-1.5 last:border-b-0">
        <div className="flex items-center gap-2.5">
          {p.builtIn ? (
            <span className="w-[13px] shrink-0" />
          ) : (
            <input type="checkbox" aria-label={tr("presetLibraryDialog.selectName", { name: p.name })} className="shrink-0" checked={picked.has(p.id)} onChange={(e) => toggle([p.id], e.target.checked)} />
          )}
          <PresetPreview preset={p} />
          {editing ? (
            <span className="flex min-w-0 flex-1 items-center gap-1.5">
              <input
                autoFocus
                aria-label={tr("presetLibraryDialog.newNameFor", { name: p.name })}
                aria-invalid={!!editing.error}
                className={smallInput}
                value={editing.name}
                onFocus={(e) => e.target.select()}
                onChange={(e) => setRenaming({ id: p.id, name: e.target.value })}
                onKeyDown={(e) => {
                  if (e.key === "Enter") commitRename();
                  else if (e.key === "Escape") setRenaming(null);
                }}
              />
              <Button variant="primary" onClick={commitRename}>
                {tr("common.save")}
              </Button>
              <Button variant="ghost" onClick={() => setRenaming(null)}>
                {tr("common.cancel")}
              </Button>
            </span>
          ) : (
            <>
              <span className="flex min-w-0 flex-1 flex-col">
                <span className="truncate text-[11.5px] text-[var(--text)]">{p.name}</span>
                <span className="truncate text-[10px] text-[var(--text-faint)]">
                  {kind === "all" ? `${kindInfo(p.kind).title} · ` : ""}
                  {showGroup && p.group ? `${p.group} · ` : ""}
                  {describePreset(p)}
                </span>
              </span>
              {!p.builtIn && (
                <span className="flex shrink-0 items-center gap-0.5">
                  <button type="button" className={linkButton} aria-label={tr("presetLibraryDialog.renameName", { name: p.name })} onClick={() => setRenaming({ id: p.id, name: p.name })}>
                    {tr("common.rename")}
                  </button>
                  <button
                    type="button"
                    className={`${linkButton} hover:!text-[var(--danger)]`}
                    aria-label={tr("presetLibraryDialog.deleteName", { name: p.name })}
                    title={tr("common.delete")}
                    onClick={() => setConfirm({ what: "presets", ids: [p.id] })}
                  >
                    <Icon name="trash" size={12} />
                  </button>
                </span>
              )}
            </>
          )}
        </div>
        {editing?.error && (
          <p role="alert" className="pl-[70px] text-[10.5px] text-[var(--danger)]">
            {editing.error}
          </p>
        )}
      </li>
    );
  };

  const section = (title: string, items: LibraryPreset[], extra?: ReactNode, group?: string) => {
    const ids = items.map((p) => p.id);
    const all = ids.length > 0 && ids.every((id) => picked.has(id));
    return (
      <section key={title} aria-label={title} className="flex flex-col gap-1">
        <div className="flex items-center gap-2">
          {items.length > 0 && (
            <input type="checkbox" aria-label={tr("presetLibraryDialog.selectEverythingInTitle", { title })} checked={all} onChange={(e) => toggle(ids, e.target.checked)} />
          )}
          <h3 className={heading}>
            {title} <span className="font-normal normal-case tracking-normal">({items.length})</span>
          </h3>
          <span className="flex-1" />
          {extra}
        </div>
        {items.length > 0 ? (
          <ul className="flex flex-col rounded-[var(--radius)] border border-[var(--border)]">{items.map((p) => row(p))}</ul>
        ) : (
          <p className="rounded-[var(--radius)] border border-dashed border-[var(--border)] px-2.5 py-2 text-[11px] text-[var(--text-faint)]">
            {filtering ? tr("presetLibraryDialog.nothingHereMatches") : group ? tr("presetLibraryDialog.emptySelectPresetsAndChooseThis") : tr("presetLibraryDialog.nothingHere")}
          </p>
        )}
      </section>
    );
  };

  const groupTools = (g: string, items: LibraryPreset[]) =>
    groupEdit?.from === g ? null : (
      <span className="flex items-center gap-0.5">
        <button type="button" className={linkButton} aria-label={tr("presetLibraryDialog.exportGroupG", { g })} disabled={items.length === 0} onClick={() => startExport(items, g)}>
          {tr("common.export")}
        </button>
        <button type="button" className={linkButton} aria-label={tr("presetLibraryDialog.renameGroupG", { g })} onClick={() => setGroupEdit({ from: g, name: g })}>
          {tr("common.rename")}
        </button>
        <button type="button" className={`${linkButton} hover:!text-[var(--danger)]`} aria-label={tr("presetLibraryDialog.deleteGroupG", { g })} onClick={() => setConfirm({ what: "group", name: g })}>
          {tr("presetLibraryDialog.deleteGroup")}
        </button>
      </span>
    );

  const groupForm = (label: string) =>
    groupEdit && (
      <div className="flex flex-col gap-1 rounded-[var(--radius)] border border-[var(--border)] bg-[var(--surface-2)] p-2">
        <div className="flex items-center gap-1.5">
          <input
            autoFocus
            aria-label={label}
            aria-invalid={!!groupEdit.error}
            placeholder={tr("presetLibraryDialog.groupName")}
            className={smallInput}
            value={groupEdit.name}
            onChange={(e) => setGroupEdit({ ...groupEdit, name: e.target.value, error: undefined })}
            onKeyDown={(e) => {
              if (e.key === "Enter") commitGroup();
              else if (e.key === "Escape") setGroupEdit(null);
            }}
          />
          <Button variant="primary" onClick={commitGroup}>
            {groupEdit.from === null ? (groupEdit.moveSelection ? tr("presetLibraryDialog.createAndMove") : tr("presetLibraryDialog.createGroup")) : tr("common.save")}
          </Button>
          <Button variant="ghost" onClick={() => setGroupEdit(null)}>
            {tr("common.cancel")}
          </Button>
        </div>
        {groupEdit.error && (
          <p role="alert" className="text-[10.5px] text-[var(--danger)]">
            {groupEdit.error}
          </p>
        )}
      </div>
    );

  const browser = () => {
    const ungrouped = shown.filter((p) => !p.group);
    const total = library.presets.length;
    return (
      <div className="flex flex-col gap-3">
        <div className="flex items-center gap-2">
          <input
            type="search"
            aria-label={tr("presetLibraryDialog.searchPresets")}
            placeholder={tr("presetLibraryDialog.searchPresetsByName")}
            className={inputClass}
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
          {query && (
            <Button variant="ghost" onClick={() => setQuery("")}>
              {tr("common.clear")}
            </Button>
          )}
        </div>
        <div role="group" aria-label={tr("common.kind")} className="flex flex-wrap gap-1">
          {[{ kind: "all" as KindFilter, title: tr("common.all") }, ...PRESET_KINDS].map((k) => {
            const n = k.kind === "all" ? total : library.presets.filter((p) => p.kind === k.kind).length;
            return (
              <button
                key={k.kind}
                type="button"
                aria-pressed={kind === k.kind}
                onClick={() => setKind(k.kind)}
                className={`rounded-full border px-2.5 py-1 text-[11px] font-medium ${
                  kind === k.kind
                    ? "border-transparent bg-[var(--accent)] text-[var(--accent-text)]"
                    : "border-[var(--border)] text-[var(--text-dim)] hover:border-[var(--border-strong)] hover:text-[var(--text)]"
                }`}
              >
                {k.title} ({n})
              </button>
            );
          })}
        </div>

        {filtering && (
          <p role="status" className="text-[10.5px] text-[var(--text-faint)]">
            {tr("presetLibraryDialog.showingCountOfTotalPresetYour", { count: shown.length, total, count2: shownBuiltIns.length ? shownBuiltIns.length : "", count3: !!(shownBuiltIns.length) })}
          </p>
        )}

        {notice && (
          <p
            role={notice.tone === "error" ? "alert" : "status"}
            className={`rounded-[var(--radius)] border px-2.5 py-1.5 text-[11px] ${
              notice.tone === "error" ? "border-[var(--danger)] bg-[var(--danger-soft)] text-[var(--danger)]" : "border-[var(--border)] bg-[var(--surface-2)] text-[var(--text)]"
            }`}
          >
            {notice.text}
          </p>
        )}

        {selected.length > 0 && !confirm && !exporting && (
          <div role="toolbar" aria-label={tr("presetLibraryDialog.selectedPresets")} className="flex flex-wrap items-center gap-2 rounded-[var(--radius)] border border-[var(--accent)] bg-[var(--accent-soft)] px-2.5 py-1.5">
            <span className="text-[11.5px] font-medium text-[var(--text)]">{tr("presetLibraryDialog.countSelected", { count: selected.length })}</span>
            <select
              aria-label={tr("presetLibraryDialog.moveSelectedToGroup")}
              className={`${inputClass} !w-auto cursor-pointer !py-1`}
              value=""
              onChange={(e) => {
                const v = e.target.value;
                if (v === "__new") setGroupEdit({ from: null, name: "", moveSelection: true });
                else if (v === "__none") report(movePresets(selectedIds, null));
                else if (v) report(movePresets(selectedIds, v));
              }}
            >
              <option value="">{tr("presetLibraryDialog.moveTo")}</option>
              <option value="__none">{tr("presetLibraryDialog.noGroup")}</option>
              {groups.map((g) => (
                <option key={g} value={g}>
                  {g}
                </option>
              ))}
              <option value="__new">{tr("presetLibraryDialog.newGroup")}</option>
            </select>
            <Button onClick={() => startExport(selected, tr("presetLibraryDialog.myPresets"))}>{tr("presetLibraryDialog.exportSelected")}</Button>
            <Button variant="danger" onClick={() => setConfirm({ what: "presets", ids: selectedIds })}>
              {tr("presetLibraryDialog.deleteSelected")}
            </Button>
            <span className="flex-1" />
            <Button variant="ghost" onClick={() => setPicked(new Set())}>
              {tr("presetLibraryDialog.clearSelection")}
            </Button>
          </div>
        )}

        {confirm && (
          <div role="alertdialog" aria-label={tr("presetLibraryDialog.confirm")} className="flex flex-wrap items-center gap-2 rounded-[var(--radius)] border border-[var(--danger)] bg-[var(--danger-soft)] px-2.5 py-1.5 text-[11.5px] text-[var(--text)]">
            <span className="min-w-0 flex-1">
              {confirm.what === "group"
                ? tr("presetLibraryDialog.deleteTheGroupNameItsPresets", { name: confirm.name })
                : confirm.ids.length === 1
                  ? tr("presetLibraryDialog.deleteNameThisCantBeUndone", { name: library.presets.find((p) => p.id === confirm.ids[0])?.name ?? tr("presetLibraryDialog.thisPreset") })
                  : tr("presetLibraryDialog.deleteCountPresetsThisCantBe", { count: confirm.ids.length })}
            </span>
            <Button
              variant="danger"
              onClick={() => {
                if (confirm.what === "group") report(deleteGroup(confirm.name));
                else {
                  const result = deletePresets(confirm.ids);
                  if (report(result) && result.ok) say("info", tr("presetLibraryDialog.deletedCountPresetPresets", { count: result.count }));
                  toggle(confirm.ids, false);
                }
                setConfirm(null);
              }}
            >
              {confirm.what === "group" ? tr("presetLibraryDialog.deleteGroup") : tr("common.delete")}
            </Button>
            <Button variant="ghost" onClick={() => setConfirm(null)}>
              {tr("common.cancel")}
            </Button>
          </div>
        )}

        {exporting && (
          <div className="flex flex-wrap items-center gap-2 rounded-[var(--radius)] border border-[var(--border)] bg-[var(--surface-2)] px-2.5 py-1.5">
            <label className="flex min-w-0 flex-1 items-center gap-2 text-[11.5px] text-[var(--text)]">
              {tr("presetLibraryDialog.exportCountPresetAsPresets", { count: exporting.ids.length })}
              <input
                autoFocus
                aria-label={tr("presetLibraryDialog.setName")}
                className={smallInput}
                value={exporting.name}
                onFocus={(e) => e.target.select()}
                onChange={(e) => setExporting({ ...exporting, name: e.target.value })}
                onKeyDown={(e) => {
                  if (e.key === "Enter") commitExport();
                  else if (e.key === "Escape") setExporting(null);
                }}
              />
            </label>
            <Button variant="primary" onClick={commitExport}>
              {tr("presetLibraryDialog.saveFile")}
            </Button>
            <Button variant="ghost" onClick={() => setExporting(null)}>
              {tr("common.cancel")}
            </Button>
          </div>
        )}

        {groupEdit?.from === null && groupForm(tr("presetLibraryDialog.newGroupName"))}

        {total === 0 && !filtering && (
          <p className="rounded-[var(--radius)] border border-dashed border-[var(--border)] px-3 py-4 text-center text-[11.5px] leading-relaxed text-[var(--text-dim)]">
            {tr("presetLibraryDialog.youHaventSavedAnyPresetsYet")}
          </p>
        )}

        {groups.map((g) => {
          const items = shown.filter((p) => p.group === g);
          if (filtering && items.length === 0) return null;
          return (
            <div key={g} className="flex flex-col gap-1">
              {groupEdit?.from === g && groupForm(tr("presetLibraryDialog.newNameForGroupG", { g }))}
              {section(g, items, groupTools(g, items), g)}
            </div>
          );
        })}
        {(ungrouped.length > 0 || (groups.length > 0 && !filtering)) && section(groups.length ? tr("presetLibraryDialog.ungrouped") : tr("presetLibraryDialog.yourPresets"), ungrouped)}
        {filtering && shown.length === 0 && total > 0 && (
          <p className="py-3 text-center text-[11.5px] text-[var(--text-faint)]">{tr("presetLibraryDialog.noneOfYourPresetsMatch")}</p>
        )}

        {shownBuiltIns.length > 0 && (
          <details className="text-[11.5px]" open={tokens.length > 0}>
            <summary className="cursor-pointer select-none text-[11px] font-medium text-[var(--text-dim)]">
              {tr("presetLibraryDialog.builtInPresetsCountPartOf", { count: shownBuiltIns.length })}
            </summary>
            <ul aria-label={tr("presetLibraryDialog.builtInPresets")} className="mt-1.5 flex flex-col rounded-[var(--radius)] border border-[var(--border)]">
              {shownBuiltIns.map((p) => row(p, true))}
            </ul>
          </details>
        )}

        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[var(--border)] pt-3">
          <span className="flex flex-wrap gap-2">
            <Button onClick={() => fileRef.current?.click()} disabled={reading} title={tr("presetLibraryDialog.bringInOneOrMorePreset")}>
              {reading ? tr("common.reading") : tr("common.import2")}
            </Button>
            <Button
              onClick={() => startExport(filtering ? shown : library.presets, tr("presetLibraryDialog.myPresets"))}
              disabled={total === 0}
              title={filtering ? tr("presetLibraryDialog.exportThePresetsShown") : tr("presetLibraryDialog.exportEveryPresetOfYourOwn")}
            >
              {filtering ? tr("presetLibraryDialog.exportShownCount", { count: shown.length }) : tr("presetLibraryDialog.exportAll")}
            </Button>
            <Button variant="ghost" onClick={() => setGroupEdit({ from: null, name: "" })}>
              <Icon name="folderPlus" size={12} /> {tr("presetLibraryDialog.newGroup2")}
            </Button>
          </span>
          <Button variant="primary" onClick={onClose}>
            {tr("common.done")}
          </Button>
        </div>
      </div>
    );
  };

  const busy = !!session || !!renaming || !!groupEdit || !!confirm || !!exporting || reading;
  return (
    <Modal title={tr("presetLibraryDialog.presetLibrary")} onClose={onClose} width="52rem" escapeCloses={!busy}>
      <input
        ref={fileRef}
        type="file"
        aria-label={tr("presetLibraryDialog.presetSetFiles")}
        accept=".json,application/json"
        multiple
        hidden
        onChange={(e) => {
          const files = Array.from(e.target.files ?? []);
          // Cleared so choosing the same file again still fires.
          e.target.value = "";
          void startImport(files);
        }}
      />
      {session ? (
        <>
          {notice?.tone === "error" && (
            <p role="alert" className="mb-3 rounded-[var(--radius)] border border-[var(--danger)] bg-[var(--danger-soft)] px-2.5 py-1.5 text-[11px] text-[var(--danger)]">
              {notice.text}
            </p>
          )}
          {importView(session)}
        </>
      ) : (
        browser()
      )}
    </Modal>
  );
};

export default PresetLibraryDialog;
