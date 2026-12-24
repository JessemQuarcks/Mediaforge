import { useState } from "react";
import type { CSSProperties } from "react";
import type { LabelDesign, TextStyle } from "../types";
import type { StyleKind, TypeLayer } from "../lib/type/styles";
import { overridesByKind, resolvedParagraph, styleUsers, stylesOf } from "../lib/type/styles";
import { DEFAULT_TYPOGRAPHY } from "../lib/defaults";
import { Icon } from "./icons";
import type { IconName } from "./icons";
import { commonStyle, styleLabel } from "./typeStylesContext";
import { tr } from "../i18n";

export interface StylesPanelProps {
  design: LabelDesign;
  /** The selected type layers. */
  layers: TypeLayer[];
  onApply: (kind: StyleKind, id: string | null) => void;
  /** A new style: from the first selected layer, or (none selected) from the default type. */
  onNew: (kind: StyleKind) => void;
  onEdit: (kind: StyleKind, id: string) => void;
  onDuplicate: (kind: StyleKind, id: string) => void;
  onDelete: (kind: StyleKind, id: string) => void;
  onMove: (kind: StyleKind, id: string, by: -1 | 1) => void;
  onRedefine: (kind: StyleKind, id: string) => void;
  onClearOverrides: () => void;
  onSelectLayers: (ids: string[]) => void;
}

/** A sample of a style: its letters in its font, weight, colour and slant. */
const sampleStyle = (design: LabelDesign, kind: StyleKind, style: TextStyle): CSSProperties => {
  const t = { ...DEFAULT_TYPOGRAPHY, ...(kind === "paragraph" ? resolvedParagraph(stylesOf(design), style.id) : style.props) };
  return {
    fontFamily: t.fontFamily,
    fontWeight: t.fontWeight,
    fontStyle: t.italic ? "italic" : "normal",
    color: t.color,
    textDecoration: [t.underline ? "underline" : "", t.strikethrough ? "line-through" : ""].filter(Boolean).join(" ") || "none",
    textTransform: t.textTransform,
  };
};

const ToolButton = ({ icon, label, onClick, disabled }: { icon: IconName; label: string; onClick: () => void; disabled?: boolean }) => (
  <button
    type="button"
    title={label}
    aria-label={label}
    disabled={disabled}
    onClick={onClick}
    className="flex h-6 w-6 items-center justify-center rounded-[5px] text-[var(--text-dim)] hover:bg-[var(--surface-3)] hover:text-[var(--text)] disabled:opacity-35 disabled:hover:bg-transparent"
  >
    <Icon name={icon} size={13} />
  </button>
);

/**
 * Window ▸ Styles: the document's paragraph and character styles. Click a
 * style to set the selected type layers in it; a "+" marks where they have
 * changed what it defines. Double-click (or Edit) to change a style — every
 * layer in it changes too — and New makes one from the selected layer.
 */
const StylesPanel = (props: StylesPanelProps) => {
  const { design, layers } = props;
  const styles = stylesOf(design);
  const [focus, setFocus] = useState<{ kind: StyleKind; id: string } | null>(null);

  const section = (kind: StyleKind) => {
    const list = styles[kind];
    const current = layers.length ? commonStyle(layers, kind) : null;
    const overridden = (id: string) => layers.some((l) => (kind === "paragraph" ? l.paragraphStyle : l.characterStyle) === id && overridesByKind(styles, l)[kind].length > 0);
    const focused = focus?.kind === kind && list.some((s) => s.id === focus.id) ? focus.id : current && list.some((s) => s.id === current) ? current : null;
    const title = kind === "paragraph" ? tr("textStyles.paragraphStyles") : tr("textStyles.characterStyles");
    return (
      <section className="flex flex-col gap-1" aria-label={title}>
        <div className="flex items-center justify-between">
          <h3 className="text-[10px] font-semibold uppercase tracking-[0.07em] text-[var(--text-faint)]">{title}</h3>
          <div className="flex gap-0.5">
            <ToolButton icon="plus" label={kind === "paragraph" ? tr("textStyles.newParagraphStyleButton") : tr("textStyles.newCharacterStyleButton")} onClick={() => props.onNew(kind)} />
            <ToolButton icon="sliders" label={tr("textStyles.editStyle")} disabled={!focused} onClick={() => focused && props.onEdit(kind, focused)} />
            <ToolButton icon="copy" label={tr("textStyles.duplicateStyle")} disabled={!focused} onClick={() => focused && props.onDuplicate(kind, focused)} />
            <ToolButton icon="up" label={tr("textStyles.moveUp")} disabled={!focused || list[0]?.id === focused} onClick={() => focused && props.onMove(kind, focused, -1)} />
            <ToolButton icon="down" label={tr("textStyles.moveDown")} disabled={!focused || list[list.length - 1]?.id === focused} onClick={() => focused && props.onMove(kind, focused, 1)} />
            <ToolButton icon="trash" label={tr("textStyles.deleteStyle")} disabled={!focused} onClick={() => focused && props.onDelete(kind, focused)} />
          </div>
        </div>
        <ul className="flex flex-col" aria-label={title} role="listbox">
          <li role="option" aria-selected={current === ""}>
            <button
              type="button"
              disabled={!layers.length}
              onClick={() => props.onApply(kind, null)}
              className={`flex w-full items-center gap-2 rounded px-2 py-1 text-left text-xs ${current === "" ? "bg-[var(--accent-soft)] text-[var(--text)]" : "text-[var(--text-dim)] hover:bg-[var(--surface-3)]"} disabled:cursor-default disabled:hover:bg-transparent`}
            >
              {tr("textStyles.noneBracketed")}
            </button>
          </li>
          {list.map((s) => {
            const users = styleUsers(design, kind, s.id);
            const applied = current === s.id;
            return (
              <li key={s.id} role="option" aria-selected={applied}>
                <button
                  type="button"
                  data-style-id={s.id}
                  onClick={() => {
                    setFocus({ kind, id: s.id });
                    if (layers.length) props.onApply(kind, s.id);
                  }}
                  onDoubleClick={() => props.onEdit(kind, s.id)}
                  title={layers.length ? tr("textStyles.applyHint") : tr("textStyles.selectToApplyHint")}
                  className={`flex w-full items-center gap-2 rounded px-2 py-1 text-left text-xs ${
                    applied ? "bg-[var(--accent-soft)] text-[var(--text)]" : focused === s.id ? "bg-[var(--surface-3)] text-[var(--text)]" : "text-[var(--text)] hover:bg-[var(--surface-3)]"
                  }`}
                >
                  <span aria-hidden="true" className="w-6 shrink-0 text-center text-[13px] leading-none" style={sampleStyle(design, kind, s)}>
                    {tr("common.typeSpecimen")}
                  </span>
                  <span className="min-w-0 flex-1 truncate whitespace-pre">
                    {styleLabel(styles, kind, s)}
                    {applied && overridden(s.id) && (
                      <span className="ml-1 text-[var(--accent)]" title={tr("textStyles.overriddenHint")}>
                        +
                      </span>
                    )}
                  </span>
                  <span
                    role="button"
                    tabIndex={-1}
                    onClick={(e) => {
                      e.stopPropagation();
                      if (users.length) props.onSelectLayers(users.map((u) => u.id));
                    }}
                    onKeyDown={(e) => {
                      if (e.key !== "Enter" && e.key !== " ") return;
                      e.preventDefault();
                      e.stopPropagation();
                      if (users.length) props.onSelectLayers(users.map((u) => u.id));
                    }}
                    className="shrink-0 rounded-full bg-[var(--surface-3)] px-1.5 text-[10px] tabular-nums text-[var(--text-dim)] hover:text-[var(--text)]"
                    title={tr("textStyles.countLayersUseIt", { count: users.length })}
                  >
                    {users.length}
                  </span>
                </button>
              </li>
            );
          })}
        </ul>
        {list.length === 0 && <p className="px-2 text-[11px] leading-snug text-[var(--text-faint)]">{kind === "paragraph" ? tr("textStyles.noParagraphStyles") : tr("textStyles.noCharacterStyles")}</p>}
        {focused && layers.length > 0 && (current === focused || overridden(focused)) && (
          <div className="flex flex-wrap gap-x-3 px-2 text-[10px]">
            {overridden(focused) && (
              <button type="button" className="text-[var(--accent)] hover:underline" onClick={props.onClearOverrides} title={tr("textStyles.clearOverridesHint")}>
                {tr("textStyles.clearOverrides")}
              </button>
            )}
            <button type="button" className="text-[var(--accent)] hover:underline" onClick={() => props.onRedefine(kind, focused)} title={tr("textStyles.redefineHint")}>
              {tr("textStyles.redefine")}
            </button>
          </div>
        )}
      </section>
    );
  };

  return (
    <div className="flex flex-col gap-3 p-3" data-testid="styles-panel">
      <p role="status" className="text-[11px] leading-snug text-[var(--text-faint)]">
        {layers.length === 0
          ? tr("textStyles.panelNoSelection")
          : tr("textStyles.panelEditing", { count: layers.length, name: layers[0].name })}
      </p>
      {section("paragraph")}
      {section("character")}
    </div>
  );
};

export default StylesPanel;
