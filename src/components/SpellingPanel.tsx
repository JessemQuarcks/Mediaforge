/**
 * The Spelling panel: spell check for the open design. Switch it on or off
 * and pick its language; "Check whole document" walks through the words it
 * doesn't know, layer by layer, with suggestions to click, Change, Change
 * all, Skip, Ignore and Add to dictionary. Below: the custom dictionary of
 * brand terms and product names (every design), and the words ignored in
 * this one.
 */
import { useEffect, useRef, useState } from "react";
import type { LabelDesign, SpellLanguage } from "../types";
import type { SpellingApi } from "../lib/spelling/useSpelling";
import type { SpellIssue } from "../lib/spelling/text";
import { SPELL_LANGUAGES, issueContext, issueId, languageLabel } from "../lib/spelling/text";
import { addUserWords, exportUserWords, removeUserWord, setIgnoreUppercase, splitWords } from "../lib/spelling/userDictionary";
import { Button } from "./controls";
import { Icon } from "./icons";
import { tr } from "../i18n";
import { checkTextFile } from "../lib/fileKind";

export interface SpellingPanelProps {
  design: LabelDesign;
  spelling: SpellingApi;
  /** Whether the browser can underline words on the canvas. */
  underlines: boolean;
  /** Hand a text file to the browser to save. */
  onSaveFile: (text: string, filename: string) => void;
  notify: (tone: "info" | "error", message: string) => void;
}

const field =
  "h-6 min-w-0 rounded-[5px] border border-[var(--border)] bg-[var(--surface-2)] px-1.5 text-[11px] text-[var(--text)] outline-none focus:border-[var(--accent)]";
const chip = "flex items-center gap-1 rounded-full border border-[var(--border)] bg-[var(--surface-2)] py-0.5 pl-2 pr-1 text-[11px] text-[var(--text)]";
const small = "text-[10.5px] leading-snug text-[var(--text-faint)]";

/** Suggestions for the word the panel is on, fetched as it changes. */
const useSuggestions = (spelling: SpellingApi, issue: SpellIssue | null) => {
  const [state, setState] = useState<{ id: string; list: string[] } | null>(null);
  const id = issue ? `${issueId(issue)}:${issue.word}` : null;
  useEffect(() => {
    if (!issue || !id) return;
    let live = true;
    void spelling.suggest(issue).then((list) => live && setState({ id, list }));
    return () => {
      live = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- the issue is identified by `id`
  }, [id, spelling.prefs.words, spelling.settings.language]);
  return state?.id === id ? state.list : null;
};

const WordList = ({ label, words, empty, onRemove }: { label: string; words: string[]; empty: string; onRemove: (word: string) => void }) =>
  words.length ? (
    <ul aria-label={label} className="flex max-h-32 flex-wrap gap-1 overflow-y-auto">
      {words.map((w) => (
        <li key={w} className={chip}>
          <span className="max-w-[10rem] truncate">{w}</span>
          <button
            type="button"
            aria-label={tr("spellingPanel.removeW", { w })}
            title={tr("common.remove")}
            onClick={() => onRemove(w)}
            className="flex h-4 w-4 items-center justify-center rounded-full text-[var(--text-faint)] hover:bg-[var(--surface-3)] hover:text-[var(--text)]"
          >
            <Icon name="close" size={9} />
          </button>
        </li>
      ))}
    </ul>
  ) : (
    <p className={small}>{empty}</p>
  );

const SpellingPanel = ({ design, spelling, underlines, onSaveFile, notify }: SpellingPanelProps) => {
  const { settings, status, issues, current, finished } = spelling;
  const suggestions = useSuggestions(spelling, current);
  const [changeTo, setChangeTo] = useState("");
  const [adding, setAdding] = useState("");
  const fileRef = useRef<HTMLInputElement>(null);
  /** Add the words of a dictionary file (one checked to be text) to the custom dictionary. */
  const readDictionary = (file: File) => {
    const reader = new FileReader();
    reader.onload = () => {
      // A Hunspell .dic starts with its word count and may carry flags after a slash.
      const words = splitWords(String(reader.result ?? "").replace(/^\d+\s*$/m, "").replace(/\/\S*/g, ""));
      const result = addUserWords(words);
      if (!result.ok) notify("error", result.message);
      else notify("info", tr("spellingPanel.addedCountWordToTheCustom", { count: result.added.length }));
    };
    reader.readAsText(file);
  };

  // The change-to field starts on the best suggestion for each new word.
  const currentKey = current ? `${issueId(current)}:${current.word}` : "";
  const firstSuggestion = suggestions?.[0] ?? "";
  useEffect(() => setChangeTo(firstSuggestion), [currentKey, firstSuggestion]);

  const layers = new Set(issues.map((i) => i.elementId)).size;
  const position = current ? issues.findIndex((i) => issueId(i) === issueId(current)) : -1;
  const ctx = current ? issueContext(design, current) : null;
  const hidden = current ? design.elements.find((e) => e.id === current.elementId)?.visible === false : false;

  const addWords = (text: string) => {
    const words = splitWords(text);
    if (!words.length) return;
    const result = addUserWords(words);
    if (!result.ok) return notify("error", result.message);
    setAdding("");
    if (result.added.length < words.length) notify("info", tr("spellingPanel.countOfThoseWereInThe", { count: words.length - result.added.length }));
  };

  const summary =
    status === "off"
      ? tr("spellingPanel.spellCheckIsOffForThis")
      : status === "error"
        ? tr("spellingPanel.spellCheckCouldntLoadTheLanguage", { language: languageLabel(settings.language) })
        : status === "loading"
          ? tr("spellingPanel.loadingTheLanguageDictionary", { language: languageLabel(settings.language) })
          : status === "checking"
            ? tr("common.checking")
            : issues.length === 0
              ? tr("spellingPanel.noSpellingProblems")
              : tr("spellingPanel.countWordToReviewInLayers", { count: issues.length, layers });

  return (
    <div className="flex flex-col gap-2.5 p-2.5">
      <div className="flex items-center gap-2">
        <label className="flex min-w-0 flex-1 cursor-pointer items-center gap-1.5 text-[11.5px] text-[var(--text)]">
          <input type="checkbox" checked={settings.enabled} onChange={(e) => spelling.setEnabled(e.target.checked)} />
          <span className="truncate">{tr("spellingPanel.checkSpellingInThisDesign")}</span>
        </label>
        <select
          aria-label={tr("spellingPanel.spellingLanguage")}
          title={tr("spellingPanel.theDictionaryThisDesignIsChecked")}
          value={settings.language}
          disabled={!settings.enabled}
          onChange={(e) => spelling.setLanguage(e.target.value as SpellLanguage)}
          className={`${field} w-[7.5rem] cursor-pointer disabled:opacity-50`}
        >
          {SPELL_LANGUAGES.map((l) => (
            <option key={l.id} value={l.id}>
              {l.label}
            </option>
          ))}
        </select>
      </div>

      <div className="flex items-center gap-2">
        <p role="status" aria-label={tr("spellingPanel.spellingStatus")} className={`min-w-0 flex-1 text-[11.5px] ${status === "error" ? "text-[var(--danger)]" : "text-[var(--text-dim)]"}`}>
          {summary}
        </p>
        {status === "error" && <Button onClick={spelling.retry}>{tr("spellingPanel.tryAgain")}</Button>}
      </div>
      {settings.enabled && (
        <Button variant={current ? "default" : "primary"} disabled={status === "error"} onClick={spelling.start} title={tr("spellingPanel.goThroughEveryWordItDoesnt")}>
          {tr("spellingPanel.checkWholeDocument")}
        </Button>
      )}
      {settings.enabled && !underlines && status === "ready" && issues.length > 0 && (
        <p className={small}>{tr("spellingPanel.thisBrowserCantUnderlineWordsOn")}</p>
      )}

      {current && ctx && (
        <section aria-label={tr("spellingPanel.misspelledWord")} className="flex flex-col gap-2 rounded-[var(--radius)] border border-[var(--border)] bg-[var(--surface-2)] p-2">
          <div className="flex items-center justify-between gap-2 text-[10.5px] text-[var(--text-faint)]">
            <span className="min-w-0 truncate" data-testid="spelling-layer">
              {current.layerName}
              {current.field !== "text" && ` (${current.field})`}
              {hidden && tr("spellingPanel.hiddenLayer")}
            </span>
            <span className="flex shrink-0 items-center gap-0.5 tabular-nums">
              <button
                type="button"
                aria-label={tr("spellingPanel.previousWord")}
                disabled={position <= 0}
                onClick={spelling.previous}
                className="flex h-5 w-5 items-center justify-center rounded-[4px] hover:bg-[var(--surface-3)] disabled:opacity-30"
              >
                <span className="flex -rotate-90">
                  <Icon name="up" size={11} />
                </span>
              </button>
              <span data-testid="spelling-position">
                {position + 1} of {issues.length}
              </span>
              <button
                type="button"
                aria-label={tr("spellingPanel.nextWord")}
                disabled={position >= issues.length - 1}
                onClick={spelling.next}
                className="flex h-5 w-5 items-center justify-center rounded-[4px] hover:bg-[var(--surface-3)] disabled:opacity-30"
              >
                <span className="flex rotate-90">
                  <Icon name="up" size={11} />
                </span>
              </button>
            </span>
          </div>
          <p className="break-words text-[12px] leading-snug text-[var(--text-dim)]" data-testid="spelling-context">
            {ctx.before}
            <mark className="rounded-[2px] bg-[rgb(250_204_21/0.45)] px-0.5 font-semibold text-[var(--text)] underline decoration-[rgb(225_29_72)] decoration-wavy">{ctx.word}</mark>
            {ctx.after}
          </p>
          <div className="flex flex-col gap-1">
            <span className={small}>{tr("spellingPanel.suggestions")}</span>
            {suggestions === null ? (
              <span className={small}>{tr("spellingPanel.looking")}</span>
            ) : suggestions.length ? (
              <div role="group" aria-label={tr("spellingPanel.suggestions")} className="flex flex-wrap gap-1">
                {suggestions.map((s) => (
                  <button
                    key={s}
                    type="button"
                    title={tr("spellingPanel.changeWordToS", { word: current.word, s })}
                    onClick={() => spelling.change(s)}
                    className="rounded-[5px] border border-[var(--border)] bg-[var(--surface)] px-1.5 py-0.5 text-[11.5px] text-[var(--text)] hover:border-[var(--accent)] hover:bg-[var(--accent-soft)]"
                  >
                    {s}
                  </button>
                ))}
              </div>
            ) : (
              <span className={small}>{tr("spellingPanel.noneTypeTheRightSpellingBelow")}</span>
            )}
          </div>
          <div className="flex items-center gap-1">
            <input
              aria-label={tr("spellingPanel.changeTo")}
              placeholder={tr("spellingPanel.changeTo2")}
              value={changeTo}
              onChange={(e) => setChangeTo(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter" && changeTo.trim()) spelling.change(changeTo.trim());
              }}
              className={`${field} flex-1`}
            />
            <Button disabled={!changeTo.trim()} onClick={() => spelling.change(changeTo.trim())} title={tr("spellingPanel.changeThisWord")}>
              {tr("spellingPanel.change")}
            </Button>
            <Button disabled={!changeTo.trim()} onClick={() => spelling.changeAll(changeTo.trim())} title={tr("spellingPanel.changeEveryWordInThisDesign", { word: current.word })}>
              {tr("common.all")}
            </Button>
          </div>
          <div className="flex flex-wrap gap-1">
            <Button onClick={spelling.next} title={tr("spellingPanel.leaveItAsIsAndGo")}>
              {tr("spellingPanel.skip")}
            </Button>
            <Button onClick={() => spelling.ignore()} title={tr("spellingPanel.stopFlaggingWordInThisDesign", { word: current.word })}>
              {tr("spellingPanel.ignore")}
            </Button>
            <Button onClick={() => spelling.addToDictionary()} title={tr("spellingPanel.addWordToTheCustomDictionary", { word: current.word })}>
              {tr("spellingPanel.addToDictionary")}
            </Button>
          </div>
        </section>
      )}
      {finished && (
        <p role="status" aria-label={tr("spellingPanel.spellCheckFinished")} className="rounded-[var(--radius)] border border-[var(--border)] bg-[var(--surface-2)] px-2 py-1.5 text-[11.5px] text-[var(--text)]">
          {tr("spellingPanel.endOfTheDocumentCountSkipped", { count: issues.length ? issues.length : "", count2: !!(issues.length) })}
          {issues.length > 0 && (
            <button type="button" className="text-[var(--accent)] hover:underline" onClick={spelling.start}>
              {tr("spellingPanel.startAgain")}
            </button>
          )}
        </p>
      )}

      <details className="flex flex-col gap-1.5 border-t border-[var(--border)] pt-2">
        <summary className="cursor-pointer select-none text-[11px] font-medium text-[var(--text-dim)]">{tr("spellingPanel.customDictionaryCount", { count: spelling.prefs.words.length })}</summary>
        <p className={`${small} mt-1`}>{tr("spellingPanel.brandTermsAndProductNamesNever")}</p>
        <div className="mt-1 flex items-center gap-1">
          <input
            aria-label={tr("spellingPanel.addWordsToTheCustomDictionary")}
            placeholder={tr("spellingPanel.addWordsCommasOrSpacesBetween")}
            value={adding}
            onChange={(e) => setAdding(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter") addWords(adding);
            }}
            className={`${field} flex-1`}
          />
          <Button disabled={!adding.trim()} onClick={() => addWords(adding)}>
            {tr("common.add")}
          </Button>
        </div>
        <div className="mt-1">
          <WordList label={tr("spellingPanel.customDictionary")} words={spelling.prefs.words} empty={tr("spellingPanel.nothingYet")} onRemove={(w) => removeUserWord(w)} />
        </div>
        <div className="mt-1 flex gap-1">
          <Button onClick={() => fileRef.current?.click()} title={tr("spellingPanel.addTheWordsOfAText")}>
            {tr("common.import2")}
          </Button>
          <Button disabled={!spelling.prefs.words.length} onClick={() => onSaveFile(exportUserWords(), "custom-dictionary.txt")} title={tr("spellingPanel.saveTheCustomDictionaryAsA")}>
            {tr("spellingPanel.export")}
          </Button>
        </div>
        <input
          ref={fileRef}
          type="file"
          hidden
          aria-label={tr("spellingPanel.customDictionaryFile")}
          accept=".txt,.dic,text/plain"
          onChange={(e) => {
            const file = e.target.files?.[0];
            e.target.value = "";
            if (!file) return;
            if (file.size > 1_000_000) return notify("error", tr("spellingPanel.thatFileIsTooBigTo"));
            // Not text (a picture, a PDF…): it would fill the dictionary with nonsense words.
            void checkTextFile(file).then(
              () => readDictionary(file),
              (error: unknown) => notify("error", error instanceof Error ? error.message : tr("spellingPanel.thatFileIsTooBigTo"))
            );
          }}
        />
        <label className="mt-1.5 flex cursor-pointer items-center gap-1.5 text-[11px] text-[var(--text)]">
          <input type="checkbox" checked={spelling.prefs.ignoreUppercase} onChange={(e) => setIgnoreUppercase(e.target.checked)} />
          {tr("spellingPanel.ignoreWordsInCapitalsAllDesigns")}
        </label>
      </details>

      <details className="flex flex-col gap-1.5">
        <summary className="cursor-pointer select-none text-[11px] font-medium text-[var(--text-dim)]">{tr("spellingPanel.ignoredInThisDesignCount", { count: settings.ignored.length })}</summary>
        <div className="mt-1">
          <WordList label={tr("spellingPanel.ignoredInThisDesign")} words={settings.ignored} empty={tr("spellingPanel.nothingIgnored")} onRemove={(w) => spelling.unignore(w)} />
        </div>
      </details>
    </div>
  );
};

export default SpellingPanel;
