import { useEffect, useId, useMemo, useRef, useState } from "react";
import type { HelpEntry, HelpKind } from "../lib/help/helpIndex";
import { searchHelp } from "../lib/help/helpIndex";
import type { TourStepId } from "../lib/help/tour";
import { setHelpPrefs, useHelpPrefs } from "../lib/help/prefs";
import { Modal } from "./Dialogs";
import { Button, inputClass, Toggle } from "./controls";
import { tr } from "../i18n";

const kindLabel = (kind: HelpKind): string =>
  ({
    topic: tr("help.index.kindTopic"),
    tool: tr("help.index.kindTool"),
    command: tr("help.index.kindCommand"),
    key: tr("help.index.kindKey"),
  })[kind];

/**
 * Help ▸ Help index: one search over the help topics, the tools, every menu
 * command and every key. Choosing a result does it — runs the command, picks
 * the tool, or lights up the area a topic is about — so the index is also
 * the quickest way to a command whose menu you can't remember.
 */
const HelpIndexDialog = ({
  entries,
  onClose,
  onShow,
  onTour,
  onShortcuts,
}: {
  entries: HelpEntry[];
  onClose: () => void;
  /** Light up one area of the editor. */
  onShow: (step: TourStepId) => void;
  onTour: () => void;
  onShortcuts: () => void;
}) => {
  const { aids } = useHelpPrefs();
  const [query, setQuery] = useState("");
  const [active, setActive] = useState(0);
  const listId = useId();
  const searchRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLUListElement>(null);

  // The dialog takes focus as it opens; the search field takes it straight after.
  useEffect(() => {
    const t = setTimeout(() => searchRef.current?.focus(), 0);
    return () => clearTimeout(t);
  }, []);

  const results = useMemo(
    () => (query.trim() ? searchHelp(entries, query) : entries.filter((e) => e.kind === "topic")),
    [entries, query]
  );
  const current = Math.min(active, Math.max(0, results.length - 1));
  useEffect(() => {
    listRef.current?.querySelector<HTMLElement>('[aria-selected="true"]')?.scrollIntoView?.({ block: "nearest" });
  }, [current, results]);
  const counts = useMemo(() => entries.filter((e) => e.kind !== "topic").length, [entries]);

  const choose = (entry: HelpEntry) => {
    if (entry.disabled) return;
    if (entry.show) {
      onClose();
      onShow(entry.show);
    } else if (entry.run) {
      onClose();
      entry.run();
    }
  };

  const verb = (entry: HelpEntry): string | null =>
    entry.disabled ? tr("help.index.unavailable") : entry.show ? tr("help.index.showMe") : entry.kind === "tool" ? tr("help.index.useTool") : entry.run ? tr("help.index.run") : null;

  const onKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      const n = results.length;
      if (n) setActive((current + (e.key === "ArrowDown" ? 1 : -1) + n) % n);
    } else if (e.key === "Enter" && results[current]) {
      e.preventDefault();
      choose(results[current]);
    }
  };

  return (
    <Modal title={tr("help.helpIndex")} onClose={onClose} width="40rem">
      <div className="flex flex-col gap-3">
        <input
          ref={searchRef}
          type="search"
          role="combobox"
          aria-expanded="true"
          aria-controls={listId}
          aria-activedescendant={results[current] ? `${listId}-${current}` : undefined}
          aria-label={tr("help.index.search")}
          placeholder={tr("help.index.placeholder")}
          value={query}
          onChange={(e) => {
            setQuery(e.target.value);
            setActive(0);
          }}
          onKeyDown={onKeyDown}
          className={inputClass}
        />
        <p className="text-[10.5px] text-[var(--text-faint)]">
          {query.trim() ? tr("help.index.resultCount", { count: results.length }) : tr("help.index.emptyHint", { count: counts })}
        </p>
        <ul ref={listRef} id={listId} role="listbox" aria-label={tr("help.index.results")} className="flex max-h-[50vh] flex-col gap-0.5 overflow-y-auto">
          {results.map((entry, i) => {
            const action = verb(entry);
            return (
              <li // NOSONAR: the search field drives the list from the keyboard (aria-activedescendant)
                key={entry.id}
                id={`${listId}-${i}`}
                role="option"
                aria-selected={i === current}
                aria-disabled={entry.disabled || undefined}
                onPointerEnter={() => setActive(i)}
                onClick={() => choose(entry)}
                className={`flex cursor-default items-start gap-2 rounded-[6px] px-2 py-1.5 ${i === current ? "bg-[var(--surface-3)]" : ""} ${entry.disabled ? "opacity-50" : ""}`}
              >
                <span className="mt-px w-[4.5rem] shrink-0 text-[9.5px] font-semibold uppercase tracking-[0.06em] text-[var(--text-faint)]">{kindLabel(entry.kind)}</span>
                <span className="min-w-0 flex-1">
                  <span className="block text-[12px] font-medium">{entry.title}</span>
                  {entry.path && <span className="block text-[10.5px] text-[var(--text-faint)]">{entry.path}</span>}
                  {entry.body && <span className="mt-0.5 block text-[11px] leading-snug text-[var(--text-dim)]">{entry.body}</span>}
                </span>
                <span className="flex shrink-0 flex-col items-end gap-1">
                  {entry.keys.length > 0 && (
                    <span className="flex gap-1">
                      {entry.keys.slice(0, 2).map((k) => (
                        <kbd key={k} className="rounded-[4px] border border-[var(--border)] bg-[var(--surface-2)] px-1.5 font-sans text-[10.5px] leading-[18px]">
                          {k}
                        </kbd>
                      ))}
                    </span>
                  )}
                  {action && i === current && <span className="text-[10px] text-[var(--accent)]">{action}</span>}
                </span>
              </li>
            );
          })}
          {results.length === 0 && <li className="px-2 py-6 text-center text-[11px] text-[var(--text-faint)]">{tr("help.index.nothing")}</li>}
        </ul>
        <div className="flex items-center gap-2 border-t border-[var(--border)] pt-3">
          <Toggle label={tr("help.explainControls")} checked={aids} onChange={(on) => setHelpPrefs({ aids: on })} />
          <span className="flex-1" />
          <Button
            variant="ghost"
            onClick={() => {
              onClose();
              onShortcuts();
            }}
          >
            {tr("help.index.editShortcuts")}
          </Button>
          <Button
            onClick={() => {
              onClose();
              onTour();
            }}
          >
            {tr("help.takeTheTour")}
          </Button>
        </div>
      </div>
    </Modal>
  );
};

export default HelpIndexDialog;
