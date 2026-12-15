/**
 * Spell check for the active design: which words are wrong, where the
 * Spelling panel's walk through them has got to, and every fix — all as
 * ordinary edits of the type layers, each one undo step.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { LabelDesign, SpellLanguage } from "../../types";
import { checkWords, isLoaded, knownVerdict, suggestFor } from "./engine";
import type { SpellIssue, SpellSettings } from "./text";
import {
  compareSpot,
  defaultLanguage,
  issueFrom,
  issueId,
  languageLabel,
  matchCase,
  mergeSuggestions,
  nearCustomWords,
  replaceEverywhere,
  replaceIssue,
  spellReport,
  spellSettingsOf,
  withSpelling,
  wordKey,
} from "./text";
import { addUserWords, useSpellPrefs } from "./userDictionary";
import { tr } from "../../i18n";

interface Deps {
  design: LabelDesign;
  /** The one selected layer, if exactly one is. */
  selectedId: string | null;
  /** Change the design from its latest state, as an undo step called `label`. */
  updateDesign: (updater: (design: LabelDesign) => LabelDesign, key: string, label?: string) => void;
  /** Select a layer and bring its words into view: the walk through moving on to another layer. */
  showLayer: (id: string) => void;
  notify: (tone: "info" | "error", message: string) => void;
}

export type SpellStatus = "off" | "loading" | "checking" | "ready" | "error";

/** A place in the walk through the issues: a layer, and a word on it. */
interface Cursor {
  rank: number;
  ordinal: number;
}

/** Edits while typing settle for this long, ms, before new words are looked up. */
const SETTLE_MS = 150;

const FALLBACK_LANGUAGE = defaultLanguage();

export const useSpelling = ({ design, selectedId, updateDesign, showLayer, notify }: Deps) => {
  const prefs = useSpellPrefs();
  const settings: SpellSettings = useMemo(() => spellSettingsOf(design, FALLBACK_LANGUAGE), [design]);
  const { enabled, language } = settings;

  // Verdicts arrive outside React: this ticks when they do.
  const [tick, setTick] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const [retry, setRetry] = useState(0);

  const accepted = useMemo(() => {
    const keys = new Set([...prefs.words.map(wordKey), ...settings.ignored]);
    return (key: string) => keys.has(key);
  }, [prefs.words, settings.ignored]);

  const report = useMemo(
    () =>
      enabled
        ? spellReport(design, { verdict: (w) => knownVerdict(language, w), accepted, ignoreUppercase: prefs.ignoreUppercase })
        : { issues: [] as SpellIssue[], pending: [] as string[] },
    // `tick`: new verdicts are in.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [enabled, design.elements, language, accepted, prefs.ignoreUppercase, tick]
  );
  const pendingKey = report.pending.join("\n");

  useEffect(() => {
    if (!enabled || !pendingKey) return;
    let live = true;
    const timer = window.setTimeout(() => {
      checkWords(language, pendingKey.split("\n")).then(
        () => {
          if (!live) return;
          setError(null);
          setTick((t) => t + 1);
        },
        (e: unknown) => {
          if (live) setError(e instanceof Error ? e.message : "The dictionary could not be loaded.");
        }
      );
    }, SETTLE_MS);
    return () => {
      live = false;
      window.clearTimeout(timer);
    };
  }, [enabled, language, pendingKey, retry]);

  // A new language, or a retry: the last failure is old news.
  useEffect(() => setError(null), [language, retry]);

  const status: SpellStatus = !enabled ? "off" : error ? "error" : report.pending.length ? (isLoaded(language) ? "checking" : "loading") : "ready";

  /* ---------- the walk through the issues ---------- */

  const [cursorState, setCursorState] = useState<{ designId: string; at: Cursor } | null>(null);
  const cursor = cursorState?.designId === design.id ? cursorState.at : null;
  const setCursor = useCallback((at: Cursor | null) => setCursorState(at ? { designId: design.id, at } : null), [design.id]);
  const { issues } = report;
  const current = cursor ? issueFrom(issues, cursor) : null;
  /** Walked past the last issue. */
  const finished = !!cursor && !current && status === "ready";

  // Only the panel's own moves select another layer: never a fix typed into the layer itself.
  const jump = useRef(false);
  const latest = useRef({ current, issues, design, settings, prefs, selectedId });
  latest.current = { current, issues, design, settings, prefs, selectedId };
  useEffect(() => {
    if (!jump.current || !current) return;
    jump.current = false;
    showLayer(current.elementId);
  }, [current, showLayer]);

  // Picking a layer that has wrong words shows the first of them.
  useEffect(() => {
    const { current: cur, issues: list } = latest.current;
    if (!selectedId || cur?.elementId === selectedId) return;
    const first = list.find((i) => i.elementId === selectedId);
    if (first) setCursor(first);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- only when the selection changes
  }, [selectedId]);

  /** Check whole document: from the first wrong word, layer by layer. */
  const start = useCallback(() => {
    const first = latest.current.issues[0];
    if (!first) {
      setCursor(null);
      notify("info", latest.current.settings.enabled ? tr("spelling.useSpelling.noSpellingProblemsInThisDesign") : tr("spelling.useSpelling.spellCheckIsOffForThis"));
      return;
    }
    jump.current = true;
    setCursor({ rank: first.rank, ordinal: first.ordinal });
    // Already on it: still bring it into view.
    if (latest.current.current && issueId(latest.current.current) === issueId(first)) showLayer(first.elementId);
  }, [notify, setCursor, showLayer]);

  const goTo = useCallback(
    (issue: SpellIssue) => {
      jump.current = true;
      setCursor({ rank: issue.rank, ordinal: issue.ordinal });
    },
    [setCursor]
  );

  /** Skip: on to the next wrong word, leaving this one as it is. */
  const next = useCallback(() => {
    const cur = latest.current.current;
    if (!cur) return;
    jump.current = true;
    setCursor({ rank: cur.rank, ordinal: cur.ordinal + 1 });
  }, [setCursor]);

  const previous = useCallback(() => {
    const { current: cur, issues: list } = latest.current;
    const before = cur ? [...list].reverse().find((i) => compareSpot(i, cur) < 0) : list[list.length - 1];
    if (before) goTo(before);
  }, [goTo]);

  const stop = useCallback(() => setCursor(null), [setCursor]);

  /* ---------- fixes ---------- */

  /** Change this one word. */
  const change = useCallback(
    (replacement: string) => {
      const cur = latest.current.current;
      if (!cur || !replacement) return;
      if (!replaceIssue(latest.current.design, cur, replacement)) {
        notify("info", tr("spelling.useSpelling.wordHasChangedSinceItWas", { word: cur.word }));
        return;
      }
      jump.current = true;
      updateDesign((d) => replaceIssue(d, cur, replacement) ?? d, `spell-change:${Date.now()}`, tr("spelling.useSpelling.changeSpelling"));
    },
    [notify, updateDesign]
  );

  /** Change every occurrence of the word, on every layer, each in its own capitals. */
  const changeAll = useCallback(
    (replacement: string) => {
      const cur = latest.current.current;
      if (!cur || !replacement) return;
      // Capitals the replacement only has because the word had them are matched per occurrence instead.
      const base = replacement === matchCase(cur.word, replacement.toLowerCase()) ? replacement.toLowerCase() : replacement;
      const { count } = replaceEverywhere(latest.current.design, cur.key, base);
      if (!count) return;
      jump.current = true;
      updateDesign((d) => replaceEverywhere(d, cur.key, base).design, `spell-change-all:${Date.now()}`, tr("spelling.useSpelling.changeAll"));
      notify("info", tr("spelling.useSpelling.changedCountWordToBaseWords", { count, base }));
    },
    [notify, updateDesign]
  );

  /** Ignore: this design stops flagging the word. */
  const ignore = useCallback(
    (issue?: SpellIssue) => {
      const target = issue ?? latest.current.current;
      if (!target) return;
      jump.current = !issue;
      updateDesign(
        (d) => {
          const ignored = spellSettingsOf(d, FALLBACK_LANGUAGE).ignored;
          return ignored.includes(target.key) ? d : withSpelling(d, { ignored: [...ignored, target.key] });
        },
        `spell-ignore:${Date.now()}`,
        tr("spelling.useSpelling.ignoreWord")
      );
    },
    [updateDesign]
  );

  const unignore = useCallback(
    (key: string) =>
      updateDesign((d) => withSpelling(d, { ignored: spellSettingsOf(d, FALLBACK_LANGUAGE).ignored.filter((k) => k !== key) }), `spell-unignore:${Date.now()}`, tr("spelling.useSpelling.stopIgnoringWord")),
    [updateDesign]
  );

  /** Add to dictionary: no design flags the word again. */
  const addToDictionary = useCallback(
    (issue?: SpellIssue) => {
      const target = issue ?? latest.current.current;
      if (!target) return;
      const result = addUserWords([target.word]);
      if (!result.ok) return notify("error", result.message);
      jump.current = !issue;
    },
    [notify]
  );

  /* ---------- settings ---------- */

  const setEnabled = useCallback(
    (on: boolean) => {
      setCursor(null);
      updateDesign((d) => withSpelling(d, { enabled: on }), `spell-enabled:${Date.now()}`, on ? tr("spelling.useSpelling.turnOnSpellCheck") : tr("spelling.useSpelling.turnOffSpellCheck"));
    },
    [setCursor, updateDesign]
  );

  const setLanguage = useCallback(
    (next: SpellLanguage) => {
      setCursor(null);
      updateDesign((d) => withSpelling(d, { language: next }), `spell-language:${Date.now()}`, tr("spelling.useSpelling.spellCheckInNext", { next: languageLabel(next) }));
    },
    [setCursor, updateDesign]
  );

  /** Suggestions for a word: close custom dictionary words first, then the dictionary's. */
  const suggest = useCallback(
    async (issue: SpellIssue): Promise<string[]> => {
      const { prefs: p, settings: s } = latest.current;
      const fromDictionary = await suggestFor(s.language, issue.word).catch(() => [] as string[]);
      return mergeSuggestions(issue.word, fromDictionary, nearCustomWords(issue.word, p.words));
    },
    []
  );

  return {
    settings,
    prefs,
    status,
    error,
    retry: useCallback(() => setRetry((n) => n + 1), []),
    issues,
    current,
    finished,
    start,
    goTo,
    next,
    previous,
    stop,
    change,
    changeAll,
    ignore,
    unignore,
    addToDictionary,
    setEnabled,
    setLanguage,
    suggest,
  };
};

export type SpellingApi = ReturnType<typeof useSpelling>;
