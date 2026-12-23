import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { Button } from "./controls";
import { Icon } from "./icons";
import type { OfferedCommand } from "../lib/extensions/manager";
import { hasOptions } from "../lib/extensions/manager";
import { sandboxAvailable } from "../lib/extensions/sandbox";
import { MAX_SCRIPT_CHARS } from "../lib/scripting/engine";
import { EXAMPLE_SCRIPTS } from "../lib/scripting/examples";
import { API_REFERENCE, REFERENCE_OWNERS } from "../lib/scripting/reference";
import type { LogEntry } from "../lib/scripting/runs";
import { clearLog, useRuns } from "../lib/scripting/runs";
import { deleteScript, saveScript, useScripts } from "../lib/scripting/store";
import { tr } from "../i18n";
import { checkTextFile } from "../lib/fileKind";

/** What is in the editor: a saved script (by id), an example, or something new — and its text as it stands. */
interface Draft {
  id: string | null;
  name: string;
  source: string;
}

export const SCRIPT_DRAFT_KEY = "label-number-generator:script-draft:v1";

// i18n-ignore: code.
const STARTER = `// A script works on a copy of the documents; when it ends, what it made
// becomes one undo step. See the Reference tab for everything on \`app\`.
const doc = app.activeDocument;
console.log(doc.name, "has", doc.layers.length, "layers");
`;

const readDraft = (): Draft => {
  try {
    const raw = JSON.parse(localStorage.getItem(SCRIPT_DRAFT_KEY) ?? "null") as Partial<Draft> | null;
    if (raw && typeof raw.source === "string" && raw.source.length <= MAX_SCRIPT_CHARS) {
      return { id: typeof raw.id === "string" ? raw.id : null, name: typeof raw.name === "string" ? raw.name.slice(0, 80) : "", source: raw.source };
    }
  } catch {
    // An unreadable draft is no draft.
  }
  return { id: null, name: "", source: STARTER };
};

const TONE: Record<LogEntry["kind"], string> = {
  log: "text-[var(--text)]",
  info: "text-[var(--text-dim)]",
  warn: "text-amber-500",
  error: "text-[var(--danger)]",
  start: "text-[var(--text-faint)]",
  done: "text-[var(--text-dim)]",
  failed: "text-[var(--danger)]",
  returned: "text-[var(--accent)]",
};
const MARK: Record<LogEntry["kind"], string> = { log: "", info: "", warn: "!", error: "✕", start: "▶", done: "✓", failed: "✕", returned: "←" };

const ListButton = ({ active, title, onClick, children }: { active?: boolean; title?: string; onClick: () => void; children: React.ReactNode }) => (
  <button
    type="button"
    title={title}
    aria-current={active || undefined}
    onClick={onClick}
    className={`w-full truncate rounded-[5px] px-2 py-1 text-left text-[11px] transition-colors ${active ? "bg-[var(--accent-soft)] text-[var(--text)]" : "text-[var(--text-dim)] hover:bg-[var(--surface-3)] hover:text-[var(--text)]"}`}
  >
    {children}
  </button>
);

const Heading = ({ children }: { children: React.ReactNode }) => <h3 className="px-2 pb-0.5 pt-2 text-[10px] font-semibold uppercase tracking-[0.07em] text-[var(--text-faint)]">{children}</h3>;

/**
 * File ▸ Scripts ▸ Script console… — a window that floats over the editor
 * without blocking it. Write a script against `app` (the Reference tab lists
 * everything on it), run it, and see what it printed and what it changed;
 * save it under a name to run again from here or from the File menu. The
 * commands extensions provide are listed too: they use the same API.
 *
 * A script runs in a sandbox, on a copy of the documents. Nothing it does
 * reaches the real ones until it ends well, and then as one undo step.
 */
const ScriptConsole = ({
  onRun,
  onStop,
  onClose,
  commands,
  onCommand,
  onDownload,
}: {
  /** Run this text as a script called `name`. */
  onRun: (source: string, name: string) => void;
  onStop: () => void;
  onClose: () => void;
  /** The commands running extensions provide. */
  commands: OfferedCommand[];
  onCommand: (command: OfferedCommand) => void;
  /** Hand a script to the browser as a .js file. */
  onDownload: (source: string, filename: string) => void;
}) => {
  const { scripts, persisted } = useScripts();
  const { running, log } = useRuns();
  const [draft, setDraft] = useState<Draft>(readDraft);
  const [tab, setTab] = useState<"output" | "reference">("output");
  const [query, setQuery] = useState("");
  const [problem, setProblem] = useState<string | null>(null);
  /** Something that would throw the editor's unsaved text away, waiting to be confirmed. */
  const [pending, setPending] = useState<{ what: "open"; draft: Draft } | { what: "delete" } | null>(null);
  const [at, setAt] = useState<{ x: number; y: number } | null>(null);
  const ref = useRef<HTMLDivElement>(null);
  const editor = useRef<HTMLTextAreaElement>(null);
  const gutter = useRef<HTMLPreElement>(null);
  const output = useRef<HTMLDivElement>(null);
  const fileInput = useRef<HTMLInputElement>(null);
  const available = sandboxAvailable();

  const saved = draft.id ? scripts.find((s) => s.id === draft.id) : undefined;
  const example = draft.id ? EXAMPLE_SCRIPTS.find((e) => e.id === draft.id) : undefined;
  /** The text differs from what it was opened from. */
  const dirty = saved ? saved.source !== draft.source || saved.name !== draft.name : example ? example.source !== draft.source : draft.source !== STARTER && draft.source.trim() !== "";

  useEffect(() => {
    try {
      localStorage.setItem(SCRIPT_DRAFT_KEY, JSON.stringify(draft));
    } catch {
      // Keeping the draft is a convenience only.
    }
  }, [draft]);

  // Beside the canvas's top-left corner, like the editor's other floating windows.
  useLayoutEffect(() => {
    const canvas = document.querySelector('[data-tour="canvas"]')?.getBoundingClientRect();
    setAt({ x: (canvas?.left ?? 64) + 24, y: (canvas?.top ?? 96) + 16 });
    editor.current?.focus();
  }, []);

  // New output is what one wants to see.
  useEffect(() => {
    if (tab === "output" && output.current) output.current.scrollTop = output.current.scrollHeight;
  }, [log, tab]);

  const startMove = (e: React.PointerEvent) => {
    if ((e.target as HTMLElement).closest("button") || !at) return;
    e.preventDefault();
    const start = { x: e.clientX - at.x, y: e.clientY - at.y };
    const move = (ev: PointerEvent) => setAt({ x: Math.min(Math.max(ev.clientX - start.x, 0), window.innerWidth - 120), y: Math.min(Math.max(ev.clientY - start.y, 0), window.innerHeight - 40) });
    const end = () => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", end);
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", end);
  };

  const run = () => {
    if (!available || running !== null || !draft.source.trim()) return;
    setTab("output");
    onRun(draft.source, draft.name.trim() || example?.name || tr("scriptConsole.untitledScript"));
  };

  /** Save over the script that is open, or — for something new or an example — as a new one. */
  const save = (asNew = false) => {
    setProblem(null);
    const result = saveScript({ ...(saved && !asNew ? { id: saved.id } : {}), name: draft.name.trim() || example?.name || tr("scriptConsole.untitledScript"), source: draft.source });
    if (!result.ok) return setProblem(result.message);
    setDraft({ id: result.script.id, name: result.script.name, source: result.script.source });
  };

  const openDraft = (next: Draft) => {
    setProblem(null);
    if (dirty && next.id !== draft.id) setPending({ what: "open", draft: next });
    else {
      setPending(null);
      setDraft(next);
    }
  };

  const onKeyDown = (e: React.KeyboardEvent) => {
    const mod = e.ctrlKey || e.metaKey;
    if (mod && e.key === "Enter") {
      e.preventDefault();
      e.stopPropagation();
      run();
    } else if (mod && e.key.toLowerCase() === "s") {
      e.preventDefault();
      e.stopPropagation();
      save();
    } else if (e.key === "Escape") {
      e.stopPropagation();
      if (pending) setPending(null);
      else if (running === null) onClose();
    } else if (!mod) {
      // Plain keys typed in here are for this window, not tool shortcuts.
      e.stopPropagation();
    }
  };

  /** Tab indents (and Shift+Tab is left to move on, so the keyboard never gets stuck in the editor). */
  const onEditorKey = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key !== "Tab" || e.shiftKey || e.ctrlKey || e.metaKey || e.altKey) return;
    e.preventDefault();
    const el = e.currentTarget;
    const { selectionStart: from, selectionEnd: to, value } = el;
    const source = `${value.slice(0, from)}  ${value.slice(to)}`;
    setDraft((d) => ({ ...d, source }));
    requestAnimationFrame(() => el.setSelectionRange(from + 2, from + 2));
  };

  const lines = useMemo(() => draft.source.split("\n").length, [draft.source]);
  const numbers = useMemo(() => Array.from({ length: lines }, (_, i) => i + 1).join("\n"), [lines]);

  const found = useMemo(() => {
    const q = query.trim().toLowerCase();
    return q ? API_REFERENCE.filter((e) => `${e.signature} ${e.description}`.toLowerCase().includes(q)) : API_REFERENCE;
  }, [query]);

  const tabButton = (id: typeof tab, label: string) => (
    <button
      type="button"
      role="tab"
      aria-selected={tab === id}
      onClick={() => setTab(id)}
      className={`rounded-t-[5px] px-2.5 py-1 text-[11px] font-medium ${tab === id ? "bg-[var(--surface-2)] text-[var(--text)]" : "text-[var(--text-faint)] hover:text-[var(--text)]"}`}
    >
      {label}
    </button>
  );

  return (
    <div className="pointer-events-none fixed inset-0 z-[60]">
      <div
        ref={ref}
        role="dialog"
        aria-label={tr("scriptConsole.scriptConsole")}
        onKeyDown={onKeyDown}
        className="pointer-events-auto absolute flex h-[36rem] max-h-[calc(100vh-5rem)] w-[56rem] max-w-[calc(100vw-1rem)] flex-col overflow-hidden rounded-[calc(var(--radius)+4px)] border border-[var(--border-strong)] bg-[var(--surface)] shadow-2xl outline-none"
        style={at ? { left: at.x, top: at.y } : { left: 0, top: 0, visibility: "hidden" }}
      >
        <header className="flex cursor-move select-none items-center justify-between border-b border-[var(--border)] px-3 py-2" onPointerDown={startMove}>
          <h2 className="min-w-0 truncate text-[12.5px] font-semibold">
            {tr("scriptConsole.scriptConsole")}
            {running !== null && <span className="ml-2 font-normal text-[var(--text-faint)]">{tr("scriptConsole.runningRunning", { running })}</span>}
          </h2>
          <button type="button" aria-label={tr("scriptConsole.closeTheScriptConsole")} onClick={onClose} className="flex h-6 w-6 shrink-0 items-center justify-center rounded-[5px] text-[var(--text-faint)] hover:bg-[var(--surface-3)] hover:text-[var(--text)]">
            <Icon name="close" size={12} />
          </button>
        </header>

        <div className="flex min-h-0 flex-1">
          {/* ---------- what there is to open ---------- */}
          <nav aria-label={tr("scriptConsole.scripts")} className="flex w-48 shrink-0 flex-col overflow-y-auto border-r border-[var(--border)] p-1.5">
            <ListButton active={draft.id === null} onClick={() => openDraft({ id: null, name: "", source: STARTER })}>
              {tr("scriptConsole.newScript")}
            </ListButton>
            <Heading>{tr("scriptConsole.saved")}</Heading>
            {scripts.length === 0 && <p className="px-2 text-[11px] leading-snug text-[var(--text-faint)]">{tr("scriptConsole.nothingSavedYetSaveAScript")}</p>}
            {scripts.map((s) => (
              <ListButton key={s.id} active={draft.id === s.id} title={s.name} onClick={() => openDraft({ id: s.id, name: s.name, source: s.source })}>
                {s.name}
              </ListButton>
            ))}
            <Heading>{tr("scriptConsole.examples")}</Heading>
            {EXAMPLE_SCRIPTS.map((ex) => (
              <ListButton key={ex.id} active={draft.id === ex.id} title={ex.about} onClick={() => openDraft({ id: ex.id, name: ex.name, source: ex.source })}>
                {ex.name}
              </ListButton>
            ))}
            {commands.length > 0 && (
              <>
                <Heading>{tr("scriptConsole.fromExtensions")}</Heading>
                {commands.map((c) => (
                  <ListButton key={`${c.extension}/${c.id}`} title={c.description || tr("scriptConsole.extensionnameRunsThroughTheSameApi", { extensionName: c.extensionName })} onClick={() => onCommand(c)}>
                    ▶ {hasOptions(c) ? `${c.name}…` : c.name}
                  </ListButton>
                ))}
              </>
            )}
          </nav>

          {/* ---------- the script ---------- */}
          <div className="flex min-w-0 flex-1 flex-col">
            <div className="flex flex-wrap items-center gap-1.5 border-b border-[var(--border)] px-2 py-1.5">
              <input
                type="text"
                aria-label={tr("scriptConsole.scriptName")}
                placeholder={tr("scriptConsole.untitledScript")}
                maxLength={80}
                value={draft.name}
                onChange={(e) => setDraft((d) => ({ ...d, name: e.target.value }))}
                className="ui-field min-w-0 flex-1 rounded-[var(--radius)] border border-[var(--border)] bg-[var(--surface-2)] px-2 py-1 text-xs text-[var(--text)] outline-none focus:border-[var(--accent)]"
              />
              {dirty && (
                <span className="text-[11px] text-[var(--text-faint)]" title={tr("scriptConsole.theTextHasChangesThatAre")}>
                  {tr("scriptConsole.unsaved")}
                </span>
              )}
              {running === null ? (
                <Button variant="primary" disabled={!available || !draft.source.trim()} onClick={run} title={tr("scriptConsole.runTheScriptCtrlEnter")}>
                  {tr("scriptConsole.run")}
                </Button>
              ) : (
                <Button variant="danger" onClick={onStop} title={tr("scriptConsole.endTheScriptNowNothingIt")}>
                  {tr("scriptConsole.stop")}
                </Button>
              )}
              <Button onClick={() => save()} disabled={!draft.source.trim() || (!!saved && !dirty)} title={tr("scriptConsole.saveTheScriptCtrlS")}>
                {tr("scriptConsole.save")}
              </Button>
              {saved && (
                <Button onClick={() => save(true)} title={tr("scriptConsole.saveTheTextAsAnotherScript")}>
                  {tr("scriptConsole.saveAsNew")}
                </Button>
              )}
              <Button onClick={() => onDownload(draft.source, `${(draft.name.trim() || "script").replace(/[^\w\- ]+/g, "").trim() || "script"}.js`)} disabled={!draft.source.trim()} title={tr("scriptConsole.downloadTheScriptAsAJs")}>
                {tr("scriptConsole.download")}
              </Button>
              <Button onClick={() => fileInput.current?.click()} title={tr("scriptConsole.openAJsFileInThe")}>
                {tr("scriptConsole.openFile")}
              </Button>
              {saved && (
                <Button variant="danger" onClick={() => setPending({ what: "delete" })}>
                  {tr("scriptConsole.delete")}
                </Button>
              )}
              <input
                ref={fileInput}
                type="file"
                aria-label={tr("scriptConsole.openAScriptFile")}
                accept=".js,.mjs,.txt,text/javascript,text/plain"
                className="sr-only"
                tabIndex={-1}
                onChange={(e) => {
                  const file = e.target.files?.[0];
                  e.target.value = "";
                  if (!file) return;
                  if (file.size > MAX_SCRIPT_CHARS) return setProblem(tr("scriptConsole.thatFileIsTooLargeTo"));
                  // Not text (a picture, a PDF…): it isn't a script, and would open as a page of garbage.
                  void checkTextFile(file).then(
                    () => {
                      const reader = new FileReader();
                      reader.onload = () => openDraft({ id: null, name: file.name.replace(/\.[^.]+$/, "").slice(0, 80), source: typeof reader.result === "string" ? reader.result : "" });
                      reader.readAsText(file);
                    },
                    (error: unknown) => setProblem(error instanceof Error ? error.message : tr("scriptConsole.thatFileIsTooLargeTo"))
                  );
                }}
              />
            </div>

            {pending && (
              <div role="alertdialog" aria-label={tr("scriptConsole.confirm")} className="flex flex-wrap items-center gap-2 border-b border-[var(--danger)] bg-[var(--danger-soft)] px-2.5 py-1.5 text-[11px] text-[var(--text)]">
                <span className="min-w-0 flex-1">
                  {pending.what === "delete" ? tr("scriptConsole.deleteNameADeletedScriptCant", { name: saved?.name ?? "" }) : tr("scriptConsole.theScriptInTheEditorHas")}
                </span>
                <Button onClick={() => setPending(null)}>{tr("scriptConsole.cancel")}</Button>
                <Button
                  variant="danger"
                  onClick={() => {
                    if (pending.what === "delete") {
                      if (saved) deleteScript(saved.id);
                      setDraft({ id: null, name: "", source: STARTER });
                    } else setDraft(pending.draft);
                    setPending(null);
                  }}
                >
                  {pending.what === "delete" ? tr("scriptConsole.deleteScript") : tr("scriptConsole.discardChanges")}
                </Button>
              </div>
            )}
            {(problem || !available || !persisted) && (
              <p role="alert" className="border-b border-[var(--border)] px-2.5 py-1 text-[11px] text-[var(--danger)]">
                {problem ?? (!available ? tr("scriptConsole.scriptsCantRunInThisBrowser") : tr("scriptConsole.thisBrowserWouldNotStoreScripts"))}
              </p>
            )}

            <div className="flex min-h-0 flex-[3] bg-[var(--surface-2)] font-mono text-[12px] leading-[1.5]">
              <pre ref={gutter} aria-hidden="true" className="m-0 w-10 shrink-0 select-none overflow-hidden border-r border-[var(--border)] px-1.5 py-2 text-right text-[var(--text-faint)]">
                {numbers}
              </pre>
              <textarea
                ref={editor}
                aria-label={tr("scriptConsole.script")}
                spellCheck={false}
                autoCapitalize="off"
                autoCorrect="off"
                wrap="off"
                maxLength={MAX_SCRIPT_CHARS}
                value={draft.source}
                onChange={(e) => setDraft((d) => ({ ...d, source: e.target.value }))}
                onKeyDown={onEditorKey}
                onScroll={(e) => {
                  if (gutter.current) gutter.current.scrollTop = e.currentTarget.scrollTop;
                }}
                className="min-w-0 flex-1 resize-none whitespace-pre bg-transparent px-2 py-2 font-mono text-[12px] leading-[1.5] text-[var(--text)] outline-none"
              />
            </div>

            {/* ---------- what it said, and what there is to say ---------- */}
            <div className="flex items-end justify-between border-t border-[var(--border)] px-2 pt-1" role="tablist" aria-label={tr("scriptConsole.console")}>
              <div className="flex gap-0.5">
                {tabButton("output", tr("scriptConsole.output"))}
                {tabButton("reference", tr("scriptConsole.reference"))}
              </div>
              {tab === "output" ? (
                <button type="button" onClick={clearLog} disabled={log.length === 0} className="pb-1 text-[11px] text-[var(--text-faint)] hover:text-[var(--text)] disabled:opacity-40">
                  {tr("scriptConsole.clear")}
                </button>
              ) : (
                <input
                  type="search"
                  aria-label={tr("scriptConsole.searchTheReference")}
                  placeholder={tr("scriptConsole.search")}
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                  className="mb-1 w-40 rounded-[var(--radius)] border border-[var(--border)] bg-[var(--surface-2)] px-2 py-0.5 text-[11px] text-[var(--text)] outline-none focus:border-[var(--accent)]"
                />
              )}
            </div>
            {tab === "output" ? (
              <div ref={output} role="log" aria-label={tr("scriptConsole.output")} className="min-h-0 flex-[2] overflow-y-auto bg-[var(--surface-2)] px-2.5 py-1.5 font-mono text-[11.5px] leading-[1.45]">
                {log.length === 0 && <p className="font-sans text-[11px] text-[var(--text-faint)]">{tr("scriptConsole.whatAScriptPrintsWithConsole")}</p>}
                {log.map((entry) => (
                  <div key={entry.id} data-kind={entry.kind} className={`flex gap-1.5 whitespace-pre-wrap break-words ${TONE[entry.kind]}`}>
                    <span aria-hidden="true" className="w-3 shrink-0 text-center">
                      {MARK[entry.kind]}
                    </span>
                    <span className="min-w-0 flex-1">{entry.text}</span>
                  </div>
                ))}
              </div>
            ) : (
              <div role="tabpanel" aria-label={tr("scriptConsole.reference")} className="min-h-0 flex-[2] overflow-y-auto bg-[var(--surface-2)] px-2.5 py-1.5 text-[11px] leading-snug">
                <p className="pb-1 text-[var(--text-faint)]">
                  {tr("scriptConsole.aScriptHasAppConsoleAnd")}
                </p>
                {REFERENCE_OWNERS.map((owner) => {
                  const entries = found.filter((e) => e.owner === owner);
                  if (entries.length === 0) return null;
                  return (
                    <section key={owner} aria-label={owner}>
                      <h4 className="pt-1.5 font-mono text-[11px] font-semibold text-[var(--text)]">{owner}</h4>
                      <dl>
                        {entries.map((e) => (
                          <div key={`${e.owner}.${e.name}`} className="flex gap-2 py-0.5">
                            <dt className="w-[19rem] shrink-0 font-mono text-[var(--accent)]">{e.signature}</dt>
                            <dd className="min-w-0 flex-1 text-[var(--text-dim)]">{e.description}</dd>
                          </div>
                        ))}
                      </dl>
                    </section>
                  );
                })}
                {found.length === 0 && <p className="text-[var(--text-faint)]">{tr("scriptConsole.nothingInTheReferenceMatches")}</p>}
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};

export default ScriptConsole;
