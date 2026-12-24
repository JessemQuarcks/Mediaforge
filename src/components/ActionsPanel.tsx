import { useRef, useState } from "react";
import type { ActionDef, ActionStep } from "../lib/actions/model";
import { BUILT_IN_ACTIONS, describeStep, isUnsupported, MAX_STEPS, playable } from "../lib/actions/model";
import {
  actionsFileName,
  deleteAction,
  deleteStep,
  freeActionName,
  getActions,
  importActions,
  IMPORT_MAX_BYTES,
  moveAction,
  moveStep,
  parseActionsFile,
  renameAction,
  serializeActions,
  toggleStep,
  useActions,
} from "../lib/actions/store";
import type { ParsedActions } from "../lib/actions/store";
import { Button, inputClass } from "./controls";
import { Icon } from "./icons";
import { tr } from "../i18n";

export interface ActionsPanelProps {
  /** What is being recorded right now, or null. */
  recording: { name: string; appendTo: string | null; steps: ActionStep[] } | null;
  /** An action is playing: nothing else can start. */
  playing: boolean;
  onRecordNew: (name: string) => void;
  onRecordMore: (id: string, name: string) => void;
  onStopRecording: (keep: boolean) => void;
  onPlay: (action: ActionDef) => void;
  /** Hand a file to the browser to save. */
  onSaveFile: (text: string, filename: string) => void;
}

const small = `${inputClass} !py-1`;
const iconButton =
  "flex h-6 w-6 shrink-0 items-center justify-center rounded-[5px] text-[var(--text-faint)] hover:bg-[var(--surface-3)] hover:text-[var(--text)] disabled:pointer-events-none disabled:opacity-30";

/** Read text from a file, or why it couldn't be. */
const readFile = async (file: File): Promise<ParsedActions> => {
  if (file.size > IMPORT_MAX_BYTES) return { actions: [], problems: [tr("actionsPanel.nameTheFileIsTooBig", { name: file.name })], unplayable: [] };
  try {
    const text =
      typeof file.text === "function"
        ? await file.text()
        : await new Promise<string>((resolve, reject) => {
            const r = new FileReader();
            r.onload = () => resolve(String(r.result ?? ""));
            r.onerror = () => reject(r.error);
            r.readAsText(file);
          });
    return parseActionsFile(text, file.name);
  } catch {
    return { actions: [], problems: [tr("actionsPanel.nameTheFileCouldntBeRead", { name: file.name })], unplayable: [] };
  }
};

/** One step of one of the user's actions: on/off, its place, and delete. */
const StepRow = ({
  step,
  index,
  count,
  actionId,
  live,
  onError,
}: {
  step: ActionStep;
  index: number;
  count: number;
  actionId: string;
  /** A step still being recorded: shown, not yet editable. */
  live?: boolean;
  onError: (message: string) => void;
}) => {
  const blocked = isUnsupported(step);
  const report = (r: { ok: boolean; message?: string }) => !r.ok && r.message && onError(r.message);
  const detail = describeStep(step);
  return (
    <li aria-label={tr("actionsPanel.stepIndexLabel", { index: index + 1, label: step.label })} className={`flex items-start gap-1.5 px-2 py-1 ${blocked ? "bg-[var(--danger-soft)]" : ""}`}>
      <input
        type="checkbox"
        className="mt-[3px] shrink-0"
        aria-label={tr("actionsPanel.playStepIndexLabel", { index: index + 1, label: step.label })}
        title={blocked ? tr("actionsPanel.thisStepCantBePlayedBack") : step.enabled ? tr("actionsPanel.onPlayedWithTheActionUntick") : tr("actionsPanel.offSkippedWhenTheActionPlays")}
        checked={step.enabled && !blocked}
        disabled={blocked || live}
        onChange={() => report(toggleStep(actionId, step.id))}
      />
      <span className="flex min-w-0 flex-1 flex-col">
        <span className={`flex items-center gap-1 text-[11px] ${step.enabled && !blocked ? "text-[var(--text)]" : "text-[var(--text-faint)] line-through"}`}>
          <span className="tabular-nums text-[var(--text-faint)]">{index + 1}.</span>
          <span className="truncate">{step.label}</span>
          {blocked && (
            <span role="img" aria-label={tr("actionsPanel.cantBePlayedBack")} className="shrink-0 text-[var(--danger)] no-underline">
              <Icon name="warning" size={11} />
            </span>
          )}
        </span>
        <span className={`text-[10px] leading-snug ${blocked ? "text-[var(--danger)]" : "text-[var(--text-faint)]"}`} title={detail}>
          {detail.length > 140 ? `${detail.slice(0, 140)}…` : detail}
        </span>
      </span>
      {!live && (
        <span className="flex shrink-0 items-center">
          <button type="button" className={iconButton} aria-label={tr("actionsPanel.moveStepIndexUp", { index: index + 1 })} title={tr("actionsPanel.moveUp")} disabled={index === 0} onClick={() => report(moveStep(actionId, step.id, -1))}>
            <Icon name="up" size={11} />
          </button>
          <button type="button" className={iconButton} aria-label={tr("actionsPanel.moveStepIndexDown", { index: index + 1 })} title={tr("actionsPanel.moveDown")} disabled={index === count - 1} onClick={() => report(moveStep(actionId, step.id, 1))}>
            <Icon name="down" size={11} />
          </button>
          <button type="button" className={`${iconButton} hover:!text-[var(--danger)]`} aria-label={tr("actionsPanel.deleteStepIndex", { index: index + 1 })} title={tr("actionsPanel.deleteStep")} onClick={() => report(deleteStep(actionId, step.id))}>
            <Icon name="trash" size={11} />
          </button>
        </span>
      )}
    </li>
  );
};

/**
 * The Actions panel: record what you do, then play it back on any
 * document. Your own actions open up to show their steps — switch one off,
 * delete it, move it — and can be renamed, reordered, exported and
 * imported. The built-in ones just play.
 */
const ActionsPanel = ({ recording, playing, onRecordNew, onRecordMore, onStopRecording, onPlay, onSaveFile }: ActionsPanelProps) => {
  const own = useActions();
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [open, setOpen] = useState<ReadonlySet<string>>(new Set());
  const [naming, setNaming] = useState<string | null>(null);
  const [renaming, setRenaming] = useState<{ id: string; name: string; error?: string } | null>(null);
  const [confirmDelete, setConfirmDelete] = useState<string | null>(null);
  const [notice, setNotice] = useState<{ tone: "info" | "error"; text: string; details?: string[] } | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);

  const busy = !!recording || playing;
  const say = (tone: "info" | "error", text: string, details?: string[]) => setNotice({ tone, text, details });
  const toggleOpen = (id: string) =>
    setOpen((cur) => {
      const next = new Set(cur);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });

  const commitRename = () => {
    if (!renaming) return;
    const r = renameAction(renaming.id, renaming.name);
    if (r.ok) setRenaming(null);
    else setRenaming({ ...renaming, error: r.message });
  };

  const exportActions = (list: ActionDef[], name: string) => {
    if (list.length === 0) return say("info", tr("actionsPanel.thereIsNoActionOfYour"));
    const filename = actionsFileName(name);
    onSaveFile(serializeActions(list), filename);
    say("info", tr("actionsPanel.exportedCountActionToFilenameActions", { count: list.length, filename }));
  };

  const importFiles = async (files: File[]) => {
    if (files.length === 0) return;
    const parts = await Promise.all(files.map(readFile));
    const merged: ParsedActions = { actions: parts.flatMap((p) => p.actions), problems: parts.flatMap((p) => p.problems), unplayable: parts.flatMap((p) => p.unplayable) };
    const result = importActions(merged);
    if (result.error) return say("error", result.error, result.problems);
    const details = [
      ...result.added.filter((a) => a.renamed).map((a) => tr("actionsPanel.nameWasAlreadyTakenSoIt", { name: a.name, renamed: a.renamed ?? "" })),
      ...result.unplayable.map((u) => tr("actionsPanel.nameStepsStepCantBePlayed", { name: u.name, steps: u.steps })),
      ...result.problems,
    ];
    if (result.added.length === 0) return say("error", tr("actionsPanel.nothingWasImported"), details);
    setOpen((cur) => new Set([...cur, ...getAddedIds(result.added.map((a) => a.renamed ?? a.name))]));
    say(result.problems.length || result.unplayable.length ? "error" : "info", tr("actionsPanel.importedCountActionActions", { count: result.added.length }), details);
  };
  /** The ids of just-imported actions, to open them. */
  const getAddedIds = (names: string[]) => getActions().filter((a) => names.includes(a.name)).map((a) => a.id);

  const recordingInto = recording?.appendTo ?? null;

  const actionRow = (a: ActionDef, index: number) => {
    const mine = !a.builtIn;
    const expanded = mine && open.has(a.id);
    const selectedRow = selectedId === a.id;
    const onCount = a.steps.filter(playable).length;
    const live = recordingInto === a.id ? recording : null;
    return (
      <li key={a.id} aria-label={a.name} className="border-b border-[var(--border)] last:border-b-0">
        <div // NOSONAR: pointer shortcut for selecting; the row's buttons take the keys
          className={`flex items-center gap-1 px-1.5 py-1 ${selectedRow ? "bg-[var(--accent-soft)]" : "hover:bg-[var(--surface-3)]"}`}
          onClick={() => setSelectedId(a.id)}
        >
          {mine ? (
            <button
              type="button"
              className={iconButton}
              aria-label={expanded ? tr("actionsPanel.hideTheStepsOfName", { name: a.name }) : tr("actionsPanel.showTheStepsOfName", { name: a.name })}
              aria-expanded={expanded}
              onClick={(e) => {
                e.stopPropagation();
                toggleOpen(a.id);
              }}
            >
              <span className={`transition-transform ${expanded ? "rotate-90" : ""}`}>
                <Icon name="chevron" size={10} />
              </span>
            </button>
          ) : (
            <span className="w-6 shrink-0" />
          )}
          {renaming?.id === a.id ? (
            <span className="flex min-w-0 flex-1 flex-col gap-0.5" onClick={(e) => e.stopPropagation()}>{/* NOSONAR: only keeps a click in the name field from selecting the row */}
              <input
                autoFocus
                aria-label={tr("actionsPanel.newNameFor", { name: a.name })}
                aria-invalid={!!renaming.error}
                className={small}
                value={renaming.name}
                onFocus={(e) => e.target.select()}
                onChange={(e) => setRenaming({ id: a.id, name: e.target.value })}
                onBlur={commitRename}
                onKeyDown={(e) => {
                  e.stopPropagation();
                  if (e.key === "Enter") commitRename();
                  else if (e.key === "Escape") setRenaming(null);
                }}
              />
              {renaming.error && (
                <span role="alert" className="text-[10px] text-[var(--danger)]">
                  {renaming.error}
                </span>
              )}
            </span>
          ) : (
            <span className="flex min-w-0 flex-1 flex-col" onDoubleClick={() => mine && !busy && setRenaming({ id: a.id, name: a.name })}>
              <span className="flex items-center gap-1">
                <span className="truncate text-[11.5px] text-[var(--text)]">{a.name}</span>
                {!mine && <span className="shrink-0 rounded-full bg-[var(--surface-3)] px-1.5 py-px text-[9px] text-[var(--text-dim)]">{tr("actionsPanel.builtInTag")}</span>}
              </span>
              {mine && (
                <span className="text-[10px] text-[var(--text-faint)]">
                  {tr("actionsPanel.countStepOncountOnSteps", { count: a.steps.length, onCount: onCount !== a.steps.length ? onCount : "", onCount2: onCount !== a.steps.length })}
                </span>
              )}
            </span>
          )}
          <button
            type="button"
            className={`${iconButton} !text-[var(--accent)]`}
            aria-label={tr("actionsPanel.playName", { name: a.name })}
            title={busy ? (recording ? tr("actionsPanel.stopRecordingFirst") : tr("actionsPanel.anActionIsPlaying")) : onCount ? tr("actionsPanel.playOnThisDocumentOncountStep", { onCount }) : tr("actionsPanel.noStepsAreSwitchedOn")}
            disabled={busy || onCount === 0}
            onClick={(e) => {
              e.stopPropagation();
              onPlay(a);
            }}
          >
            <Icon name="play" size={12} />
          </button>
          {mine && (
            <>
              <button type="button" className={iconButton} aria-label={tr("actionsPanel.moveNameUp", { name: a.name })} title={tr("actionsPanel.moveUp")} disabled={index === 0} onClick={(e) => (e.stopPropagation(), moveAction(a.id, -1))}>
                <Icon name="up" size={11} />
              </button>
              <button type="button" className={iconButton} aria-label={tr("actionsPanel.moveNameDown", { name: a.name })} title={tr("actionsPanel.moveDown")} disabled={index === own.length - 1} onClick={(e) => (e.stopPropagation(), moveAction(a.id, 1))}>
                <Icon name="down" size={11} />
              </button>
            </>
          )}
        </div>
        {confirmDelete === a.id && (
          <div role="alertdialog" aria-label={tr("actionsPanel.deleteName", { name: a.name })} className="flex flex-wrap items-center gap-1.5 bg-[var(--danger-soft)] px-2 py-1.5 text-[11px]">
            <span className="min-w-0 flex-1">{tr("actionsPanel.deleteNameThisCantBeUndone", { name: a.name })}</span>
            <Button
              variant="danger"
              onClick={() => {
                const r = deleteAction(a.id);
                if (!r.ok) say("error", r.message);
                setConfirmDelete(null);
                if (selectedId === a.id) setSelectedId(null);
              }}
            >
              {tr("common.delete")}
            </Button>
            <Button variant="ghost" onClick={() => setConfirmDelete(null)}>
              {tr("common.cancel")}
            </Button>
          </div>
        )}
        {(expanded || live) && (
          <div className="border-t border-[var(--border)] bg-[var(--surface-2)]">
            {a.steps.length === 0 && !live ? (
              <p className="px-3 py-1.5 text-[10.5px] text-[var(--text-faint)]">{tr("actionsPanel.noStepsRecordSomeWithMore")}</p>
            ) : (
              <ol aria-label={tr("actionsPanel.stepsOfName", { name: a.name })} className="flex flex-col">
                {a.steps.map((s, i) => (
                  <StepRow key={s.id} step={s} index={i} count={a.steps.length} actionId={a.id} live={busy} onError={(m) => say("error", m)} />
                ))}
                {live?.steps.map((s, i) => <StepRow key={`live-${i}`} step={s} index={a.steps.length + i} count={0} actionId={a.id} live onError={() => {}} />)}
              </ol>
            )}
            <div className="flex flex-wrap gap-1 px-2 py-1.5">
              <Button variant="ghost" disabled={busy || a.steps.length >= MAX_STEPS} onClick={() => onRecordMore(a.id, a.name)} title={tr("actionsPanel.recordMoreStepsOntoTheEnd")}>
                <Icon name="record" size={11} /> {tr("actionsPanel.recordMore")}
              </Button>
              <Button variant="ghost" disabled={busy} onClick={() => setRenaming({ id: a.id, name: a.name })}>
                {tr("common.rename")}
              </Button>
              <Button variant="ghost" onClick={() => exportActions([a], a.name)}>
                {tr("common.export")}
              </Button>
              <Button variant="ghost" disabled={busy} onClick={() => setConfirmDelete(a.id)}>
                {tr("common.delete")}
              </Button>
            </div>
          </div>
        )}
      </li>
    );
  };

  return (
    <div role="region" aria-label={tr("common.actions")} className="flex flex-col gap-2 p-2.5">
      {recording ? (
        <div role="status" aria-label={tr("actionsPanel.recording")} className="flex flex-col gap-1.5 rounded-[var(--radius)] border border-[var(--danger)] bg-[var(--danger-soft)] p-2">
          <span className="flex items-center gap-1.5 text-[11.5px] font-medium text-[var(--text)]">
            <span aria-hidden="true" className="h-2 w-2 shrink-0 animate-pulse rounded-full bg-[var(--danger)]" />
            {tr("actionsPanel.recordingNameCountStepSteps", { name: recording.name, count: recording.steps.length })}
          </span>
          <span className="flex gap-1.5">
            <Button variant="primary" onClick={() => onStopRecording(true)}>
              <Icon name="stop" size={10} /> {tr("actionsPanel.stopAndSave")}
            </Button>
            <Button variant="ghost" onClick={() => onStopRecording(false)}>
              {tr("common.cancel")}
            </Button>
          </span>
        </div>
      ) : naming !== null ? (
        <div className="flex flex-col gap-1.5">
          <input
            autoFocus
            aria-label={tr("actionsPanel.nameOfTheNewAction")}
            className={small}
            value={naming}
            onFocus={(e) => e.target.select()}
            onChange={(e) => setNaming(e.target.value)}
            onKeyDown={(e) => {
              e.stopPropagation();
              if (e.key === "Enter" && naming.trim()) {
                onRecordNew(freeActionName(naming));
                setNaming(null);
              } else if (e.key === "Escape") setNaming(null);
            }}
          />
          <span className="flex gap-1.5">
            <Button
              variant="primary"
              disabled={!naming.trim()}
              onClick={() => {
                onRecordNew(freeActionName(naming));
                setNaming(null);
              }}
            >
              <Icon name="record" size={11} /> {tr("actionsPanel.record")}
            </Button>
            <Button variant="ghost" onClick={() => setNaming(null)}>
              {tr("common.cancel")}
            </Button>
          </span>
        </div>
      ) : (
        <div className="flex flex-wrap gap-1.5">
          <Button variant="primary" disabled={playing} onClick={() => setNaming(freeActionName(tr("actionsPanel.actionCount", { count: own.length + 1 })))} title={tr("actionsPanel.nameANewActionAndStart")}>
            <Icon name="record" size={11} /> {tr("actionsPanel.newAction")}
          </Button>
          <Button disabled={busy} onClick={() => fileRef.current?.click()} title={tr("actionsPanel.bringInActionsFromAFile")}>
            {tr("common.import2")}
          </Button>
          <Button disabled={own.length === 0} onClick={() => exportActions(own, tr("actionsPanel.myActions"))} title={tr("actionsPanel.saveEveryActionOfYourOwn")}>
            {tr("actionsPanel.exportAll")}
          </Button>
        </div>
      )}

      {recording && !recording.appendTo && recording.steps.length > 0 && (
        <ol aria-label={tr("actionsPanel.stepsOfName", { name: recording.name })} className="flex flex-col rounded-[var(--radius)] border border-[var(--border)] bg-[var(--surface-2)]">
          {recording.steps.map((s, i) => (
            <StepRow key={`live-${i}`} step={s} index={i} count={0} actionId="" live onError={() => {}} />
          ))}
        </ol>
      )}

      {notice && (
        <div
          role={notice.tone === "error" ? "alert" : "status"}
          aria-label={tr("actionsPanel.actionsMessage")}
          className={`rounded-[var(--radius)] border px-2 py-1.5 text-[11px] leading-snug ${
            notice.tone === "error" ? "border-[var(--danger)] bg-[var(--danger-soft)] text-[var(--text)]" : "border-[var(--border)] bg-[var(--surface-2)] text-[var(--text)]"
          }`}
        >
          <span className="flex items-start justify-between gap-2">
            <span>{notice.text}</span>
            <button type="button" className={iconButton} aria-label={tr("actionsPanel.dismissMessage")} onClick={() => setNotice(null)}>
              <Icon name="close" size={9} />
            </button>
          </span>
          {notice.details && notice.details.length > 0 && (
            <ul className="mt-1 flex list-disc flex-col gap-0.5 pl-4 text-[10.5px] text-[var(--text-dim)]">
              {notice.details.map((d, i) => (
                <li key={i}>{d}</li>
              ))}
            </ul>
          )}
        </div>
      )}

      {own.length > 0 && (
        <section aria-label={tr("actionsPanel.yourActions")} className="flex flex-col gap-1">
          <h3 className="text-[10px] font-semibold uppercase tracking-[0.07em] text-[var(--text-faint)]">{tr("actionsPanel.yourActions")}</h3>
          <ul className="flex flex-col rounded-[var(--radius)] border border-[var(--border)]">{own.map((a, i) => actionRow(a, i))}</ul>
        </section>
      )}
      {own.length === 0 && !recording && (
        <p className="text-[10.5px] leading-snug text-[var(--text-faint)]">
          {tr("actionsPanel.recordWhatYouDoAnAdjustment")}
        </p>
      )}

      <section aria-label={tr("actionsPanel.builtInActions")} className="flex flex-col gap-1">
        <h3 className="text-[10px] font-semibold uppercase tracking-[0.07em] text-[var(--text-faint)]">{tr("actionsPanel.builtIn")}</h3>
        <ul className="flex flex-col rounded-[var(--radius)] border border-[var(--border)]">{BUILT_IN_ACTIONS.map((a, i) => actionRow(a, i))}</ul>
      </section>

      <input
        ref={fileRef}
        type="file"
        aria-label={tr("actionsPanel.actionsFiles")}
        accept=".json,application/json"
        multiple
        hidden
        onChange={(e) => {
          const files = Array.from(e.target.files ?? []);
          e.target.value = "";
          void importFiles(files);
        }}
      />
    </div>
  );
};

export default ActionsPanel;
