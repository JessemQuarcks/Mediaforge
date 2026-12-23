import { useEffect, useMemo, useRef, useState } from "react";
import type { LabelDesign, PrintSettings } from "../types";
import type { FindCursor, FindMatch, FindQuery, IssueKind, ReplaceContext, ReplaceIssue, ReplaceOutcome, ReplaceSpec, Resolutions } from "../lib/findReplace";
import { applyReplace, currentIndex, cursorAfter, cursorAt, findMatches, replaceIssues, typeInUse } from "../lib/findReplace";
import { isFamilyAvailable } from "../lib/fontAvailability";
import { FONT_OPTIONS } from "../lib/fonts";
import { useLinkPrefs } from "../lib/linkedLayers";
import { Button, inputClass } from "./controls";
import { Icon } from "./icons";
import { tr } from "../i18n";
import { parseColorText } from "../lib/color/colorText";

export interface FindReplaceDialogProps {
  /** Every design of the project. */
  designs: LabelDesign[];
  activeId: string;
  print: PrintSettings;
  /** Go to a match: open its design if need be and select its layer. */
  onJump: (designId: string, elementId: string) => void;
  /** The layer to mark on the canvas — the current match — or null. */
  onHighlight: (target: { designId: string; elementId: string } | null) => void;
  /** Make the replace, as one undo step called `label`. False when nothing changed. */
  onApply: (outcome: ReplaceOutcome, label: string) => boolean;
  onClose: () => void;
  /** Whether this machine can draw a family; measured by default. */
  isAvailable?: (family: string) => boolean;
}

type Scope = "design" | "all";

/** Rows drawn at once; a search with more says so rather than building thousands of rows. */
const MAX_ROWS = 400;
const OTHER_FONT = "__other";
const FONT_NAME = /^[\w\- ]{1,80}$/;

const small = `${inputClass} !py-1`;
const chip = "shrink-0 rounded-full bg-[var(--surface-3)] px-1.5 py-px text-[9.5px] text-[var(--text-dim)]";
const TRANSFORM_LABEL: Record<string, string> = { uppercase: "shown in CAPITALS", lowercase: "shown in lowercase", capitalize: "shown Capitalised" };

const toggleClass = (on: boolean) =>
  `flex h-[26px] shrink-0 items-center rounded-[var(--radius)] border px-2 text-[11px] font-medium ${
    on
      ? "border-transparent bg-[var(--accent)] text-[var(--accent-text)]"
      : "border-[var(--border)] bg-[var(--surface-2)] text-[var(--text-dim)] hover:border-[var(--border-strong)] hover:text-[var(--text)]"
  }`;

/** What a replace did, in a sentence or two. */
const summarise = (o: ReplaceOutcome): string => {
  if (o.layers === 0 && o.skipped === 0) return tr("findReplaceDialog.nothingToChangeTheMatchesAlready");
  const parts: string[] = [];
  if (o.replaced) parts.push(tr("findReplaceDialog.replacedReplacedMatchOnLayersLayer", { replaced: o.replaced, layers: o.layers, designCount: o.designCount }));
  else if (o.layers) parts.push(tr("findReplaceDialog.changedLayersLayerAcrossDesigncountDesigns", { layers: o.layers, designCount: o.designCount }));
  if (o.fontChanged) parts.push(tr("findReplaceDialog.fontChangedOnFontchanged", { fontChanged: o.fontChanged }));
  if (o.colorChanged) parts.push(tr("findReplaceDialog.colourChangedOnColorchanged", { colorChanged: o.colorChanged }));
  if (o.deleted) parts.push(tr("findReplaceDialog.deletedEmptyLayerLayers", { deleted: o.deleted }));
  if (o.fontsCopied) parts.push(tr("findReplaceDialog.fontCopiedIntoFontscopiedDesignDesigns", { fontsCopied: o.fontsCopied }));
  if (o.linkedFollow) parts.push(tr("findReplaceDialog.linkedfollowLinkedLayerFollowedLayers", { linkedFollow: o.linkedFollow }));
  if (o.skipped) parts.push(tr("findReplaceDialog.skippedLayerLayers", { skipped: o.skipped }));
  return tr("findReplaceDialog.partsUndoBringsItAllBack", { parts: parts.join(" ") });
};

/**
 * Find and Replace: a floating window, so the canvas stays in view. It
 * searches the words on every type layer of this design or all of them,
 * lists the matches with a running count, and goes to each one — selecting
 * its layer and marking it on the canvas. Replace changes the current match
 * or all of them, and can switch the font and colour of the layers they are
 * on. Anything that needs a decision first is put to the user here.
 */
const FindReplaceDialog = ({ designs, activeId, print, onJump, onHighlight, onApply, onClose, isAvailable = isFamilyAvailable }: FindReplaceDialogProps) => {
  const documents = useMemo(() => designs.filter((d) => !d.smartContentOf), [designs]);
  const active = designs.find((d) => d.id === activeId) ?? designs[0];
  const [scope, setScope] = useState<Scope>(documents.length > 1 ? "all" : "design");
  const [query, setQuery] = useState<FindQuery>({ text: "", caseSensitive: false, wholeWord: false, font: null, color: null });
  const [textOn, setTextOn] = useState(true);
  const [replaceText, setReplaceText] = useState("");
  const [fontOn, setFontOn] = useState(false);
  const [fontChoice, setFontChoice] = useState(FONT_OPTIONS[0].value);
  const [otherFont, setOtherFont] = useState("");
  const [colorOn, setColorOn] = useState(false);
  const [color, setColor] = useState("#000000");
  const [styleOpen, setStyleOpen] = useState(false);
  const [cursor, setCursor] = useState<FindCursor | null>(null);
  const [resolutions, setResolutions] = useState<Resolutions>({});
  const [status, setStatus] = useState<{ tone: "info" | "error"; text: string } | null>(null);
  const [offset, setOffset] = useState({ x: 0, y: 0 });
  const findRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLDivElement>(null);
  /** After a replace, go to whatever is the current match once the document has changed. */
  const jumpNext = useRef(false);
  const link = useLinkPrefs();

  const searched = useMemo(() => (scope === "all" ? documents : active ? [active] : []), [scope, documents, active]);
  const matches = useMemo(() => findMatches(searched, query), [searched, query]);
  const at = currentIndex(searched, matches, cursor);
  const current = at >= 0 ? matches[at] : null;
  const inUse = useMemo(() => typeInUse(searched), [searched]);

  /* ---------- what to replace with ---------- */

  const uploaded = useMemo(() => {
    const seen = new Map<string, string>();
    for (const d of designs) for (const f of d.fonts ?? []) if (!seen.has(f.family.toLowerCase())) seen.set(f.family.toLowerCase(), f.family);
    return [...seen.values()];
  }, [designs]);
  const otherName = otherFont.trim().replace(/["']/g, "");
  const otherValid = FONT_NAME.test(otherName);
  const fontStack = fontChoice === OTHER_FONT ? (otherValid ? `"${otherName}", sans-serif` : null) : fontChoice;
  // Read as the colour fields read it (lib/color/colorText.ts): 3 or 6 digits, with or without "#", or rgb(…).
  const colorRead = parseColorText(color);
  const colorValid = colorRead.ok;
  const colorHex = colorRead.ok ? colorRead.hex : null;
  const spec: ReplaceSpec = useMemo(
    () => ({
      text: textOn && query.text ? replaceText : null,
      font: fontOn ? fontStack : null,
      color: colorOn ? colorHex : null,
    }),
    [textOn, query.text, replaceText, fontOn, fontStack, colorOn, colorHex]
  );
  const hasSpec = spec.text !== null || spec.font !== null || spec.color !== null;

  const ctx: ReplaceContext = useMemo(() => ({ designs, print, isAvailable, link, activeId }), [designs, print, isAvailable, link, activeId]);
  const allIssues = useMemo(() => (hasSpec && matches.length ? replaceIssues(matches, spec, ctx) : []), [hasSpec, matches, spec, ctx]);
  const oneIssues = useMemo(() => (hasSpec && current ? replaceIssues([current], spec, ctx) : []), [hasSpec, current, spec, ctx]);
  // Issues that only arise when one match is replaced on its own are listed after the rest.
  const shownIssues: (ReplaceIssue & { onlyThis?: boolean })[] = [
    ...allIssues,
    ...oneIssues.filter((i) => !allIssues.some((a) => a.kind === i.kind)).map((i) => ({ ...i, onlyThis: true })),
  ];
  const decided = (issue: ReplaceIssue) => issue.options.some((o) => o.value === resolutions[issue.kind]);
  const allBlocked = allIssues.filter((i) => !decided(i)).length;
  const oneBlocked = oneIssues.filter((i) => !decided(i)).length;

  // A decision is for the replace it was made about: a different search or replacement asks again.
  const specKey = JSON.stringify([query, spec, scope]);
  useEffect(() => {
    setResolutions({});
  }, [specKey]);

  /* ---------- the canvas follows the current match ---------- */

  const currentKey = current ? `${current.designId}:${current.elementId}` : "";
  const highlight = useRef(onHighlight);
  highlight.current = onHighlight;
  useEffect(() => {
    const [designId, elementId] = currentKey.split(":");
    highlight.current(currentKey ? { designId, elementId } : null);
  }, [currentKey]);
  useEffect(() => () => highlight.current(null), []);

  const goTo = (m: FindMatch) => {
    setCursor(cursorAt(m));
    onJump(m.designId, m.elementId);
  };
  const step = (direction: 1 | -1) => {
    if (matches.length === 0) return;
    // The first step goes to the current match itself; later ones move on from it.
    const index = cursor === null && direction === 1 ? at : (at + direction + matches.length) % matches.length;
    goTo(matches[index]);
  };

  useEffect(() => {
    if (!jumpNext.current) return;
    jumpNext.current = false;
    if (current) onJump(current.designId, current.elementId);
    // Runs when the document settles after a replace; `current` is read as it is then.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [matches]);

  // The current row stays in view in the list.
  useEffect(() => {
    const row = listRef.current?.querySelector<HTMLElement>('[aria-current="true"]');
    row?.scrollIntoView?.({ block: "nearest" });
  }, [at, matches]);

  useEffect(() => {
    findRef.current?.focus();
    findRef.current?.select();
  }, []);

  // A button that was just pressed can end up disabled (Replace all leaves no
  // matches). A disabled button gets no keys, so Esc and Enter would stop
  // working: hand the focus back to the Find field.
  // (Browsers differ: some leave the focus on the disabled button, some drop it to the page.)
  const windowRef = useRef<HTMLDivElement>(null);
  const afterRun = useRef(false);
  useEffect(() => {
    if (!afterRun.current) return;
    afterRun.current = false;
    const focused = document.activeElement;
    const lost = !windowRef.current?.contains(focused) || (focused instanceof HTMLButtonElement && focused.disabled);
    if (lost) findRef.current?.focus();
  });

  /* ---------- replacing ---------- */

  const run = (which: "one" | "all") => {
    const targets = which === "one" ? (current ? [current] : []) : matches;
    if (targets.length === 0 || !hasSpec) return;
    const outcome = applyReplace(targets, spec, ctx, resolutions);
    if (outcome.pending.length) {
      setStatus({ tone: "error", text: tr("findReplaceDialog.chooseHowToHandleThePoints") });
      return;
    }
    if (outcome.layers > 0 && !onApply(outcome, which === "one" ? tr("common.replace") : tr("findReplaceDialog.replaceAll"))) {
      setStatus({ tone: "error", text: tr("findReplaceDialog.theReplaceCouldntBeMade") });
      return;
    }
    setStatus({ tone: "info", text: summarise(outcome) });
    afterRun.current = true;
    if (which === "one" && current) {
      // Move on from what was just replaced — past it, so a replacement that contains the search isn't offered again.
      if (outcome.layers > 0) {
        setCursor(cursorAfter(current, spec.text !== null ? spec.text.length : current.end - current.start));
        jumpNext.current = true;
      } else step(1);
    }
  };

  /* ---------- window ---------- */

  const startMove = (e: React.PointerEvent) => {
    if ((e.target as HTMLElement).closest("button")) return;
    e.preventDefault();
    const start = { x: e.clientX - offset.x, y: e.clientY - offset.y };
    const move = (ev: PointerEvent) => setOffset({ x: ev.clientX - start.x, y: ev.clientY - start.y });
    const end = () => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", end);
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", end);
  };

  const onKeyDown = (e: React.KeyboardEvent) => {
    const field = e.target instanceof HTMLInputElement && e.target.type !== "checkbox" && e.target.type !== "radio" ? e.target : null;
    if (e.key === "Escape") {
      e.stopPropagation();
      onClose();
      return;
    }
    if (e.key === "Enter" && field) {
      e.preventDefault();
      e.stopPropagation();
      if (field.dataset.role === "replace") run("one");
      else step(e.shiftKey ? -1 : 1);
      return;
    }
    // Plain keys pressed in here are for this window, not tool shortcuts or nudging the layer;
    // Ctrl/⌘ combinations (undo, save) still reach the editor.
    if (!e.ctrlKey && !e.metaKey) e.stopPropagation();
  };

  /* ---------- the list ---------- */

  const layerCount = new Set(matches.map((m) => `${m.designId}:${m.elementId}`)).size;
  const designCount = new Set(matches.map((m) => m.designId)).size;
  const elsewhere = useMemo(
    () => (scope === "design" && matches.length === 0 && (query.text || query.font || query.color) ? findMatches(documents.filter((d) => d.id !== active?.id), query).length : 0),
    [scope, matches.length, query, documents, active]
  );
  const capitals = useMemo(
    () => (query.caseSensitive && query.text ? searched.flatMap((d) => d.elements).filter((e) => (e.type === "text" || e.type === "number") && e.typography.textTransform !== "none").length : 0),
    [query.caseSensitive, query.text, searched]
  );
  const searching = !!query.text || !!query.font || !!query.color;
  const rows = matches.slice(0, MAX_ROWS);

  const countLine = !searching
    ? tr("findReplaceDialog.typeWhatToFind")
    : matches.length === 0
      ? tr("findReplaceDialog.noMatches")
      : `${tr("findReplaceDialog.matchesOnLayers", { matches: matches.length, layers: layerCount })}${scope === "all" ? ` ${tr("findReplaceDialog.inCountDesigns", { count: designCount })}` : ""}`;

  return (
    <div className="pointer-events-none fixed inset-0 z-[60]">
      <div
        ref={windowRef}
        role="dialog"
        aria-label={tr("findReplaceDialog.findAndReplace")}
        onKeyDown={onKeyDown}
        className="pointer-events-auto absolute right-2 top-24 flex max-h-[calc(100vh-8rem)] w-[26rem] max-w-[calc(100vw-2rem)] flex-col overflow-hidden rounded-[calc(var(--radius)+4px)] border border-[var(--border-strong)] bg-[var(--surface)] shadow-2xl"
        style={{ transform: `translate(${offset.x}px, ${offset.y}px)` }}
      >
        <header className="flex cursor-move select-none items-center justify-between border-b border-[var(--border)] px-3 py-2" onPointerDown={startMove}>
          <h2 className="text-[12.5px] font-semibold">{tr("findReplaceDialog.findAndReplace")}</h2>
          <button
            type="button"
            aria-label={tr("findReplaceDialog.closeFindAndReplace")}
            onClick={onClose}
            className="flex h-6 w-6 items-center justify-center rounded-[5px] text-[var(--text-faint)] hover:bg-[var(--surface-3)] hover:text-[var(--text)]"
          >
            <Icon name="close" size={12} />
          </button>
        </header>

        <div className="flex min-h-0 flex-1 flex-col gap-2.5 overflow-y-auto p-3">
          {/* ---- find ---- */}
          <div className="flex items-center gap-1.5">
            <input
              ref={findRef}
              type="search"
              aria-label={tr("findReplaceDialog.find")}
              placeholder={tr("findReplaceDialog.findTextOnTypeLayers")}
              className={small}
              value={query.text}
              onChange={(e) => {
                setQuery({ ...query, text: e.target.value });
                setCursor(null);
                setStatus(null);
              }}
            />
            <button type="button" aria-pressed={query.caseSensitive} title={tr("findReplaceDialog.matchCase")} aria-label={tr("findReplaceDialog.matchCase")} className={toggleClass(query.caseSensitive)} onClick={() => setQuery({ ...query, caseSensitive: !query.caseSensitive })}>
              {tr("findReplaceDialog.aa")}
            </button>
            <button type="button" aria-pressed={query.wholeWord} title={tr("findReplaceDialog.wholeWordsOnly")} aria-label={tr("findReplaceDialog.wholeWordsOnly")} className={toggleClass(query.wholeWord)} onClick={() => setQuery({ ...query, wholeWord: !query.wholeWord })}>
              {tr("findReplaceDialog.word")}
            </button>
          </div>

          {/* ---- replace ---- */}
          <div className="flex items-center gap-1.5">
            <label className="flex shrink-0 items-center gap-1.5 text-[11px] text-[var(--text-dim)]" title={tr("findReplaceDialog.changeTheMatchedWords")}>
              <input type="checkbox" aria-label={tr("findReplaceDialog.replaceTheText")} checked={textOn} onChange={(e) => setTextOn(e.target.checked)} />
              {tr("findReplaceDialog.replaceWith")}
            </label>
            <input
              type="text"
              data-role="replace"
              aria-label={tr("findReplaceDialog.replaceWith")}
              placeholder={textOn ? tr("findReplaceDialog.nothingRemovesTheMatch") : tr("findReplaceDialog.wordsAreLeftAsThey")}
              disabled={!textOn}
              className={`${small} disabled:opacity-50`}
              value={replaceText}
              onChange={(e) => {
                setReplaceText(e.target.value);
                setStatus(null);
              }}
            />
          </div>

          <div role="group" aria-label={tr("findReplaceDialog.searchIn")} className="flex items-center gap-1.5">
            <span className="text-[11px] text-[var(--text-dim)]">{tr("findReplaceDialog.searchIn")}</span>
            <button type="button" aria-pressed={scope === "design"} className={toggleClass(scope === "design")} onClick={() => (setScope("design"), setCursor(null))}>
              {tr("findReplaceDialog.thisDesign")}
            </button>
            <button
              type="button"
              aria-pressed={scope === "all"}
              disabled={documents.length < 2}
              title={documents.length < 2 ? tr("findReplaceDialog.thereIsOnlyOneDesignIn") : tr("findReplaceDialog.everyDesignInTheProjectOpen")}
              className={`${toggleClass(scope === "all")} disabled:opacity-40`}
              onClick={() => (setScope("all"), setCursor(null))}
            >
              {tr("findReplaceDialog.allDesignsCount", { count: documents.length })}
            </button>
          </div>

          {/* ---- font and colour ---- */}
          <div className="rounded-[var(--radius)] border border-[var(--border)]">
            <button
              type="button"
              aria-expanded={styleOpen}
              onClick={() => setStyleOpen((o) => !o)}
              className="flex w-full items-center gap-1.5 px-2 py-1.5 text-left text-[11px] font-medium text-[var(--text-dim)] hover:text-[var(--text)]"
            >
              <span className={`transition-transform ${styleOpen ? "rotate-90" : ""}`}>
                <Icon name="chevron" size={10} />
              </span>
              {tr("findReplaceDialog.fontAndColour")}
              {(query.font || query.color || fontOn || colorOn) && <span className={chip}>{tr("findReplaceDialog.inUse")}</span>}
            </button>
            {styleOpen && (
              <div className="flex flex-col gap-2 border-t border-[var(--border)] p-2">
                <div className="grid grid-cols-[auto_1fr_1fr] items-center gap-1.5">
                  <span className="text-[11px] text-[var(--text-dim)]">{tr("findReplaceDialog.onlyLayersIn")}</span>
                  <select
                    aria-label={tr("findReplaceDialog.onlyLayersInThisFont")}
                    className={`${small} cursor-pointer`}
                    value={query.font ?? ""}
                    onChange={(e) => (setQuery({ ...query, font: e.target.value || null }), setCursor(null))}
                  >
                    <option value="">{tr("findReplaceDialog.anyFont")}</option>
                    {inUse.fonts.map((f) => (
                      <option key={f.family} value={f.family}>
                        {f.family} ({f.layers})
                      </option>
                    ))}
                    {query.font && !inUse.fonts.some((f) => f.family.toLowerCase() === query.font?.toLowerCase()) && <option value={query.font}>{query.font} (0)</option>}
                  </select>
                  <select
                    aria-label={tr("findReplaceDialog.onlyLayersOfThisColour")}
                    className={`${small} cursor-pointer`}
                    value={query.color ?? ""}
                    onChange={(e) => (setQuery({ ...query, color: e.target.value || null }), setCursor(null))}
                  >
                    <option value="">{tr("findReplaceDialog.anyColour")}</option>
                    {inUse.colors.map((c) => (
                      <option key={c.color} value={c.color}>
                        {c.color} ({c.layers})
                      </option>
                    ))}
                    {query.color && !inUse.colors.some((c) => c.color === query.color) && <option value={query.color}>{query.color} (0)</option>}
                  </select>
                </div>
                <div className="flex items-center gap-1.5">
                  <label className="flex w-[7.5rem] shrink-0 items-center gap-1.5 text-[11px] text-[var(--text-dim)]">
                    <input type="checkbox" aria-label={tr("findReplaceDialog.changeTheFont")} checked={fontOn} onChange={(e) => setFontOn(e.target.checked)} />
                    {tr("findReplaceDialog.changeFontTo")}
                  </label>
                  <select
                    aria-label={tr("findReplaceDialog.newFont")}
                    disabled={!fontOn}
                    className={`${small} cursor-pointer disabled:opacity-50`}
                    value={fontChoice}
                    onChange={(e) => setFontChoice(e.target.value)}
                  >
                    {uploaded.map((family) => (
                      <option key={`u:${family}`} value={`"${family}", sans-serif`}>
                        {tr("findReplaceDialog.familyUploaded", { family })}
                      </option>
                    ))}
                    {FONT_OPTIONS.map((o) => (
                      <option key={o.value} value={o.value}>
                        {o.label}
                      </option>
                    ))}
                    <option value={OTHER_FONT}>{tr("findReplaceDialog.anotherFont")}</option>
                  </select>
                </div>
                {fontOn && fontChoice === OTHER_FONT && (
                  <div className="flex flex-col gap-1 pl-[7.875rem]">
                    <input
                      type="text"
                      aria-label={tr("findReplaceDialog.fontName")}
                      aria-invalid={!!otherFont && !otherValid}
                      placeholder={tr("findReplaceDialog.fontNameAsInstalledFutura")}
                      className={small}
                      value={otherFont}
                      onChange={(e) => setOtherFont(e.target.value)}
                    />
                    {otherFont && !otherValid && (
                      <p role="alert" className="text-[10.5px] text-[var(--danger)]">
                        {tr("findReplaceDialog.aFontNameCanHaveLetters")}
                      </p>
                    )}
                  </div>
                )}
                <div className="flex items-center gap-1.5">
                  <label className="flex w-[7.5rem] shrink-0 items-center gap-1.5 text-[11px] text-[var(--text-dim)]">
                    <input type="checkbox" aria-label={tr("findReplaceDialog.changeTheColour")} checked={colorOn} onChange={(e) => setColorOn(e.target.checked)} />
                    {tr("findReplaceDialog.changeColourTo")}
                  </label>
                  <input type="color" aria-label={tr("findReplaceDialog.newColourSwatch")} disabled={!colorOn} className="h-6 w-8 shrink-0 disabled:opacity-50" value={colorHex ?? "#000000"} onChange={(e) => setColor(e.target.value)} />
                  <input
                    type="text"
                    aria-label={tr("findReplaceDialog.newColour")}
                    aria-invalid={colorOn && !colorValid}
                    spellCheck={false}
                    disabled={!colorOn}
                    className={`${small} font-mono uppercase disabled:opacity-50`}
                    value={color}
                    // (Spaces are kept while typing — "29 78 216" needs them; the reading ignores the stray ones.)
                    onChange={(e) => setColor(e.target.value)}
                  />
                </div>
                <p className="text-[10.5px] leading-snug text-[var(--text-faint)]">
                  {tr("findReplaceDialog.aTypeLayerHasOneFont")}
                </p>
              </div>
            )}
          </div>

          {/* ---- matches ---- */}
          <div className="flex items-center justify-between gap-2">
            <p role="status" aria-label={tr("findReplaceDialog.matchesFound")} className="text-[11.5px] font-medium text-[var(--text)]">
              {countLine}
              {matches.length > 0 && <span className="font-normal text-[var(--text-faint)]"> {tr("findReplaceDialog.atOfCount", { at: at + 1, count: matches.length })}</span>}
            </p>
            <span className="flex shrink-0 gap-1">
              <Button onClick={() => step(-1)} disabled={matches.length === 0} title={tr("findReplaceDialog.goToThePreviousMatchShift")}>
                {tr("findReplaceDialog.previous")}
              </Button>
              <Button onClick={() => step(1)} disabled={matches.length === 0} title={tr("findReplaceDialog.goToTheNextMatchEnter")}>
                {tr("findReplaceDialog.next")}
              </Button>
            </span>
          </div>
          {matches.length === 0 && elsewhere > 0 && (
            <p className="flex flex-wrap items-center gap-2 text-[11px] text-[var(--text-dim)]">
              {tr("findReplaceDialog.elsewhereMatchOnOtherDesignsMatches", { elsewhere })}
              <Button onClick={() => setScope("all")}>{tr("findReplaceDialog.searchAllDesigns")}</Button>
            </p>
          )}
          {matches.length === 0 && capitals > 0 && (
            <p className="text-[10.5px] leading-snug text-[var(--text-faint)]">
              {tr("findReplaceDialog.matchCaseComparesTheTextAs", { capitals })}
            </p>
          )}
          {matches.length > 0 && (
            <div ref={listRef} role="list" aria-label={tr("findReplaceDialog.matches")} className="flex max-h-56 min-h-[4.5rem] shrink-0 flex-col overflow-y-auto rounded-[var(--radius)] border border-[var(--border)]">
              {rows.map((m, i) => {
                const heading = scope === "all" && (i === 0 || rows[i - 1].designId !== m.designId);
                return (
                  <div key={m.key} role="listitem" aria-label={`${m.elementName}: ${m.before}${m.text}${m.after}`} className="border-b border-[var(--border)] last:border-b-0">
                    {heading && (
                      <div className="bg-[var(--surface-2)] px-2 py-1 text-[10px] font-semibold uppercase tracking-[0.07em] text-[var(--text-faint)]">
                        {tr("findReplaceDialog.designnameOpenNow", { designName: m.designName, designId: m.designId === activeId })}
                      </div>
                    )}
                    <button
                      type="button"
                      aria-current={i === at ? "true" : undefined}
                      onClick={() => goTo(m)}
                      title={tr("findReplaceDialog.goToThisMatch")}
                      className={`flex w-full flex-col gap-0.5 px-2 py-1.5 text-left ${i === at ? "bg-[var(--accent-soft)]" : "hover:bg-[var(--surface-3)]"}`}
                    >
                      <span className="flex items-center gap-1.5">
                        <span className="min-w-0 truncate text-[10.5px] text-[var(--text-faint)]">{m.elementName}</span>
                        {m.field !== "text" && !m.whole && <span className={chip}>{tr("findReplaceDialog.numberField", { field: m.field })}</span>}
                        {m.hidden && <span className={chip}>{tr("findReplaceDialog.hidden")}</span>}
                        {m.transform !== "none" && <span className={chip}>{TRANSFORM_LABEL[m.transform]}</span>}
                        {m.whole && <span className={chip}>{m.font}</span>}
                      </span>
                      <span className="truncate text-[11.5px] text-[var(--text-dim)]">
                        {m.before}
                        {m.whole ? (
                          <span className="text-[var(--text)]">{m.text}</span>
                        ) : (
                          <mark className="rounded-[2px] bg-[#ffd54a] px-px text-black">{m.text}</mark>
                        )}
                        {m.after}
                      </span>
                    </button>
                  </div>
                );
              })}
              {matches.length > rows.length && (
                <p className="px-2 py-1.5 text-[10.5px] text-[var(--text-faint)]">
                  {tr("findReplaceDialog.andCountMoreNextAndReplace", { count: matches.length - rows.length })}
                </p>
              )}
            </div>
          )}

          {/* ---- decisions ---- */}
          {shownIssues.length > 0 && (
            <section aria-label={tr("findReplaceDialog.beforeReplacing")} className="flex flex-col gap-2 rounded-[var(--radius)] border border-[var(--danger)] p-2">
              <h3 className="text-[11px] font-semibold text-[var(--danger)]">{tr("findReplaceDialog.beforeReplacingCountThingNeedsYour", { count: shownIssues.length })}</h3>
              {shownIssues.map((issue) => (
                <fieldset key={issue.kind} aria-label={issue.title} className="flex flex-col gap-1">
                  <legend className="text-[11.5px] font-medium text-[var(--text)]">
                    {issue.title}
                    {issue.onlyThis && <span className="font-normal text-[var(--text-faint)]"> {tr("findReplaceDialog.whenReplacingThisMatchAlone")}</span>}
                  </legend>
                  <p className="text-[10.5px] leading-snug text-[var(--text-dim)]">{issue.detail}</p>
                  <p className="truncate text-[10.5px] text-[var(--text-faint)]" title={issue.layers.map((l) => `${l.elementName} (${l.designName})`).join(", ")}>
                    {issue.layers
                      .slice(0, 4)
                      .map((l) => (scope === "all" || l.designId !== activeId ? `${l.elementName} (${l.designName})` : l.elementName))
                      .join(", ")}
                    {issue.layers.length > 4 ? tr("findReplaceDialog.andCountMore", { count: issue.layers.length - 4 }) : ""}
                  </p>
                  {issue.options.map((o) => (
                    <label key={o.value} className="flex cursor-pointer items-start gap-1.5 text-[11px] text-[var(--text)]">
                      <input
                        type="radio"
                        className="mt-0.5"
                        name={`find-issue-${issue.kind}`}
                        checked={resolutions[issue.kind] === o.value}
                        onChange={() => (setResolutions({ ...resolutions, [issue.kind as IssueKind]: o.value }), setStatus(null))}
                      />
                      {o.label}
                    </label>
                  ))}
                </fieldset>
              ))}
            </section>
          )}

          {status && (
            <p
              role={status.tone === "error" ? "alert" : "status"}
              aria-label={tr("findReplaceDialog.result")}
              className={`rounded-[var(--radius)] border px-2 py-1.5 text-[11px] leading-snug ${
                status.tone === "error" ? "border-[var(--danger)] bg-[var(--danger-soft)] text-[var(--danger)]" : "border-[var(--border)] bg-[var(--surface-2)] text-[var(--text)]"
              }`}
            >
              {status.text}
            </p>
          )}
        </div>

        <footer className="flex items-center justify-between gap-2 border-t border-[var(--border)] px-3 py-2">
          <span className="min-w-0 truncate text-[10.5px] text-[var(--text-faint)]">
            {!hasSpec
              ? fontOn && !fontStack
                ? tr("findReplaceDialog.nameTheFontToChange")
                : colorOn && !colorValid
                  ? tr("findReplaceDialog.theColourNeedsToBeLike", { rgb: "rgb(26, 43, 60)" /* i18n-ignore */ })
                  : tr("findReplaceDialog.tickWhatToChangeTheText")
              : allBlocked > 0
                ? tr("findReplaceDialog.decideAllblockedPointAboveToReplace", { allBlocked })
                : ""}
          </span>
          <span className="flex shrink-0 gap-1.5">
            <Button onClick={() => run("one")} disabled={!current || !hasSpec || oneBlocked > 0} title={oneBlocked > 0 ? tr("findReplaceDialog.decideThePointsUnderBeforeReplacing") : tr("findReplaceDialog.replaceTheCurrentMatchAndGo")}>
              {tr("common.replace")}
            </Button>
            <Button
              variant="primary"
              onClick={() => run("all")}
              disabled={matches.length === 0 || !hasSpec || allBlocked > 0}
              title={allBlocked > 0 ? tr("findReplaceDialog.decideThePointsUnderBeforeReplacing") : tr("findReplaceDialog.replaceEveryMatchOnDesignThis", { isAll: scope === "all" })}
            >
              {tr("findReplaceDialog.replaceAllCount", { count: matches.length ? matches.length : "", count2: !!(matches.length) })}
            </Button>
          </span>
        </footer>
      </div>
    </div>
  );
};

export default FindReplaceDialog;
