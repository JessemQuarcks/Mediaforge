import type { CompareView } from "../lib/compare/compare";
import { parseSource } from "../lib/compare/compare";
import type { CompareOptionGroup } from "../lib/compare/options";
import type { CompareApi } from "../lib/compare/useCompare";
import { Icon } from "./icons";
import { tr } from "../i18n";

const PROBLEMS = {
  get loading() { return tr("compare.readingThatStep"); },
  get stepGone() { return tr("compare.thatStepIsNoLongerIn"); },
  get pinGone() { return tr("compare.thatPinnedStateIsGone"); },
  get layerGone() { return tr("compare.thatLayerIsGone"); },
  get designGone() { return tr("compare.thatDocumentIsNoLongerOpen"); },
  get nothingSelected() { return tr("compare.selectALayerToCompare"); },
};

const btn =
  "inline-flex h-7 shrink-0 items-center gap-1.5 whitespace-nowrap rounded-[6px] px-2 text-[11px] font-medium text-[var(--text-dim)] transition-colors hover:bg-[var(--surface-3)] hover:text-[var(--text)] disabled:cursor-not-allowed disabled:opacity-35 aria-pressed:bg-[var(--accent)] aria-pressed:text-[var(--accent-text)]";
const rule = <span aria-hidden="true" className="mx-0.5 h-4 w-px shrink-0 bg-[var(--border)]" />;

/**
 * The compare view's controls, along the top of the canvas: what the label
 * is compared against, whether the before, the after or both are showing,
 * and which way the divider runs.
 */
const CompareBar = ({
  compare,
  groups,
  shortcuts,
}: {
  compare: CompareApi;
  /** What can be compared against (see lib/compare/options). */
  groups: CompareOptionGroup[];
  /** The keys that flip before/after and close the view, for the tooltips. */
  shortcuts?: { flip?: string; toggle?: string };
}) => {
  const { state } = compare;
  const split = state.view === "split";
  const vertical = state.orientation === "vertical";
  const known = groups.some((g) => g.options.some((o) => o.value === compare.sourceKey));
  const note = compare.problem ? PROBLEMS[compare.problem] : compare.same ? tr("compare.nothingDiffersYet") : null;
  const views: { view: CompareView; label: string; title: string }[] = [
    { view: "before", label: tr("compare.before"), title: tr("compare.theWholeLabelAsItWas", { shortcut: shortcuts?.flip ?? "" }) },
    { view: "split", label: tr("compare.split"), title: tr("compare.beforeAndAfterEitherSide") },
    { view: "after", label: tr("compare.after"), title: tr("compare.theWholeLabelAsItIs", { shortcut: shortcuts?.flip ?? "" }) },
  ];
  return (
    <div
      role="toolbar"
      aria-label={tr("compare.compare")}
      data-compare-ui=""
      className="pointer-events-auto absolute left-1/2 top-3 z-30 flex max-w-[calc(100%-1.5rem)] -translate-x-1/2 items-center gap-0.5 overflow-x-auto rounded-[10px] border border-[var(--border)] bg-[var(--surface)] p-1 shadow-2xl"
    >
      <label className="flex shrink-0 items-center gap-1.5 pl-1.5 text-[11px] font-semibold text-[var(--text)]">
        {tr("compare.compareWith")}
        <select
          aria-label={tr("compare.compareWith")}
          value={compare.sourceKey}
          onChange={(e) => {
            const source = parseSource(e.target.value);
            if (source) compare.setSource(source);
            // The choice is made: the keyboard goes back to the editor, so the compare keys and undo work at once.
            e.currentTarget.blur();
          }}
          className="h-7 max-w-[15rem] cursor-pointer rounded-[6px] border border-[var(--border)] bg-[var(--surface-2)] px-1.5 text-[11px] font-normal text-[var(--text)] focus:border-[var(--accent)] focus:outline-none"
        >
          {/* What was chosen and is no longer there to choose (a step that left the history) still shows as the choice. */}
          {!known && <option value={compare.sourceKey}>{tr("compare.noLongerAvailable")}</option>}
          {groups.map((g) => (
            <optgroup key={g.label} label={g.label}>
              {g.options.map((o) => (
                <option key={o.value} value={o.value}>
                  {o.label}
                </option>
              ))}
            </optgroup>
          ))}
        </select>
      </label>
      {rule}
      <div role="group" aria-label={tr("compare.show")} className="flex shrink-0 items-center gap-0.5">
        {views.map((v) => (
          <button key={v.view} type="button" aria-pressed={state.view === v.view} title={v.title} onClick={() => compare.setView(v.view)} className={btn}>
            {v.label}
          </button>
        ))}
      </div>
      {rule}
      <button
        type="button"
        disabled={!split}
        aria-label={vertical ? tr("compare.divideTopAndBottom") : tr("compare.divideLeftAndRight")}
        title={vertical ? tr("compare.divideTopAndBottom") : tr("compare.divideLeftAndRight")}
        onClick={() => compare.patch({ orientation: vertical ? "horizontal" : "vertical" })}
        className={btn}
      >
        <span aria-hidden="true" className="text-[13px] leading-none">
          {vertical ? "◫" : "⊟"}
        </span>
      </button>
      <button type="button" disabled={!split} aria-label={tr("compare.swapSides")} title={tr("compare.swapSides")} onClick={() => compare.patch({ swapped: !state.swapped })} className={btn}>
        <Icon name="swap" size={12} />
      </button>
      {rule}
      <button type="button" title={tr("compare.pinTheLabelAsItIs")} onClick={compare.pin} className={btn}>
        <Icon name="plus" size={12} /> {tr("compare.pinCurrent")}
      </button>
      {state.source.kind === "pin" && (
        <button
          type="button"
          aria-label={tr("compare.removeThisPin")}
          title={tr("compare.removeThisPin")}
          onClick={() => state.source.kind === "pin" && compare.unpin(state.source.id)}
          className={btn}
        >
          <Icon name="trash" size={12} />
        </button>
      )}
      {note && (
        <span role="status" className={`shrink-0 whitespace-nowrap px-1.5 text-[10.5px] ${compare.problem && compare.problem !== "loading" ? "text-[var(--danger)]" : "text-[var(--text-faint)]"}`}>
          {note}
        </span>
      )}
      {rule}
      <button
        type="button"
        aria-label={tr("compare.closeCompare")}
        title={shortcuts?.toggle ? tr("compare.closeCompareShortcut", { shortcut: shortcuts.toggle }) : tr("compare.closeCompare")}
        onClick={compare.close}
        className={btn}
      >
        <Icon name="close" size={12} />
      </button>
    </div>
  );
};

export default CompareBar;
