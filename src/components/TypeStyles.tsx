import type { StyleKind } from "../lib/type/styles";
import { Icon } from "./icons";
import { MIXED, NONE, commonStyle, styleLabel, useTypeStyles } from "./typeStylesContext";
import { tr } from "../i18n";

/**
 * The paragraph or character style of the selected type layers: pick one to
 * apply it, and see (and clear) where the layers have overridden it.
 */
export const StylePicker = ({ kind }: { kind: StyleKind }) => {
  const api = useTypeStyles();
  if (!api || !api.layers.length) return null;
  const { styles, layers } = api;
  const list = styles[kind];
  const current = commonStyle(layers, kind);
  const label = kind === "paragraph" ? tr("textStyles.paragraphStyle") : tr("textStyles.characterStyle");
  // Each picker shows the overrides of the settings its own style defines.
  const overridden = current !== NONE && current !== MIXED && api.overrides[kind].length > 0;
  const id = `style-picker-${kind}`;
  return (
    <div className="flex flex-col gap-1.5" data-style-picker={kind}>
      <div className="flex items-center justify-between">
        <label htmlFor={id} className="text-[11px] font-medium text-[var(--text-dim)]">
          {label}
          {overridden && (
            <span className="ml-1 text-[var(--accent)]" title={tr("textStyles.overriddenHint")} aria-label={tr("textStyles.overridden")}>
              +
            </span>
          )}
        </label>
        <button type="button" className="text-[10px] text-[var(--accent)] hover:underline" onClick={api.showPanel}>
          {tr("textStyles.allStyles")}
        </button>
      </div>
      <div className="flex gap-1">
        <select
          id={id}
          value={current}
          onChange={(e) => {
            const v = e.target.value;
            if (v === "\u0000new") api.newFromSelection(kind);
            else if (v !== MIXED) api.apply(kind, v || null);
          }}
          className="min-w-0 flex-1 cursor-pointer rounded-[var(--radius)] border border-[var(--border)] bg-[var(--surface-2)] px-2 py-1 text-xs text-[var(--text)]"
        >
          {current === MIXED && <option value={MIXED}>{tr("textStyles.mixed")}</option>}
          <option value={NONE}>{tr("textStyles.none")}</option>
          {list.map((s) => (
            <option key={s.id} value={s.id}>
              {styleLabel(styles, kind, s)}
            </option>
          ))}
          <option value={"\u0000new"}>{tr("textStyles.newFromSelectionOption")}</option>
        </select>
        {current !== NONE && current !== MIXED && (
          <>
            <button
              type="button"
              title={tr("textStyles.editStyle")}
              aria-label={tr("textStyles.editStyle")}
              onClick={() => api.edit(kind, current)}
              className="flex h-[26px] w-[26px] items-center justify-center rounded-[5px] text-[var(--text-dim)] hover:bg-[var(--surface-3)] hover:text-[var(--text)]"
            >
              <Icon name="sliders" size={13} />
            </button>
          </>
        )}
      </div>
      {overridden && (
        <div className="flex flex-wrap gap-x-3 gap-y-0.5 text-[10px]">
          <button type="button" className="text-[var(--accent)] hover:underline" onClick={api.clearOverrides} title={tr("textStyles.clearOverridesHint")}>
            {tr("textStyles.clearOverrides")}
          </button>
          <button type="button" className="text-[var(--accent)] hover:underline" onClick={() => api.redefine(kind, current)} title={tr("textStyles.redefineHint")}>
            {tr("textStyles.redefine")}
          </button>
        </div>
      )}
    </div>
  );
};
