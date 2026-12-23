import { useMemo, useState } from "react";
import type { LabelDesign, TextStyle, TextStyles, Typography } from "../types";
import type { StyleKey, StyleKind } from "../lib/type/styles";
import { CHARACTER_KEYS, basedOnChain, findStyle, keysOf, resolvedParagraph, styleUsers, stylesOf, updateStyle, withoutProp } from "../lib/type/styles";
import { DEFAULT_TYPOGRAPHY } from "../lib/defaults";
import { compactTypography } from "../lib/typography";
import { textBlocks, typographyToCss } from "../lib/textLayout";
import { Modal } from "./Dialogs";
import { Button, Select, TextInput } from "./controls";
import { CharacterFields, ParagraphFields } from "./TypeFields";
import { TypeStylesContext } from "./typeStylesContext";
import { styleKeyLabel } from "../lib/type/labels";
import { tr } from "../i18n";

/** Paragraph styles this one may be based on: any but itself and those based on it. */
const parentsFor = (styles: TextStyles, id: string): TextStyle[] => styles.paragraph.filter((s) => s.id !== id && !basedOnChain(styles, s.id).some((c) => c.id === id));

const SAMPLE = () => tr("textStyles.sampleText");

/**
 * Style Options: a style's name, what it is based on, and its settings —
 * the Character and Paragraph controls, set on the style rather than on a
 * layer. A style defines only the settings changed here (a paragraph style
 * made from a layer defines them all); each can be taken out again, leaving
 * it to the layer, or to the style this one is based on. OK changes every
 * layer in the style, except where a layer has its own setting.
 */
const TextStyleDialog = ({
  design,
  kind,
  styleId,
  fontOptions,
  onSave,
  onClose,
}: {
  design: LabelDesign;
  kind: StyleKind;
  styleId: string;
  fontOptions: { label: string; value: string }[];
  onSave: (styles: TextStyles) => void;
  onClose: () => void;
}) => {
  const [styles, setStyles] = useState(() => stylesOf(design));
  const style = findStyle(styles, kind, styleId);
  const users = useMemo(() => styleUsers(design, kind, styleId), [design, kind, styleId]);

  // What the style looks like: the default type, what it is based on, and its own settings.
  const preview: Typography = useMemo(() => {
    if (!style) return DEFAULT_TYPOGRAPHY;
    const inherited = kind === "paragraph" ? resolvedParagraph(styles, style.basedOn) : {};
    return compactTypography({ ...DEFAULT_TYPOGRAPHY, ...inherited, ...style.props } as Typography);
  }, [styles, style, kind]);

  if (!style) return null;
  const allowed = new Set<string>(keysOf(kind));
  const change = (patch: Partial<Typography>) => {
    const own: Record<string, unknown> = Object.fromEntries(Object.entries(patch).filter(([k]) => allowed.has(k)));
    // Turning justification off takes the last line's setting with it.
    if ("align" in own && own.align !== "justify") own.alignLast = undefined;
    const props = { ...style.props, ...own } as Record<string, unknown>;
    for (const [k, v] of Object.entries(own)) if (v === undefined) delete props[k];
    if ("align" in own) props.alignLast = own.alignLast;
    setStyles((s) => updateStyle(s, kind, style.id, { props: props as Partial<Typography> }));
  };
  const defined = (Object.keys(style.props) as StyleKey[]).filter((k) => style.props[k] !== undefined);
  const parents = kind === "paragraph" ? parentsFor(styles, style.id) : [];

  return (
    <Modal title={kind === "paragraph" ? tr("textStyles.paragraphStyleOptions") : tr("textStyles.characterStyleOptions")} onClose={onClose} width="44rem">
      {/* The controls here set the style itself: no style pickers inside them. */}
      <TypeStylesContext.Provider value={null}>
        <div className="flex flex-col gap-3 md:flex-row" data-testid="style-options">
          <div className="flex w-full flex-col gap-3 md:w-[18rem] md:shrink-0">
            <TextInput label={tr("textStyles.styleName")} value={style.name} onChange={(name) => setStyles((s) => updateStyle(s, kind, style.id, { name }))} />
            {kind === "paragraph" && (
              <Select
                label={tr("textStyles.basedOn")}
                value={style.basedOn ?? ""}
                options={[{ label: tr("textStyles.noneBracketed"), value: "" }, ...parents.map((p) => ({ label: p.name, value: p.id }))]}
                onChange={(basedOn) => setStyles((s) => updateStyle(s, kind, style.id, { basedOn: basedOn || undefined }))}
              />
            )}
            <div
              aria-label={tr("textStyles.preview")}
              role="img"
              className="max-h-48 overflow-hidden rounded-[var(--radius)] border border-[var(--border)] bg-white p-3"
              style={{ ...typographyToCss(preview), display: "flex", flexDirection: "column", whiteSpace: "pre-wrap", justifyContent: "flex-start" }}
            >
              {textBlocks(SAMPLE(), preview).map((b, i) => (
                <span key={i} style={b.style}>
                  {b.text}
                </span>
              ))}
            </div>
            <div className="flex flex-col gap-1">
              <span className="text-[11px] font-medium text-[var(--text-dim)]">{tr("textStyles.definedSettings")}</span>
              {defined.length === 0 ? (
                <p className="text-[11px] leading-snug text-[var(--text-faint)]">{tr("textStyles.definesNothing")}</p>
              ) : (
                <ul className="flex flex-wrap gap-1" aria-label={tr("textStyles.definedSettings")}>
                  {defined.map((k) => (
                    <li key={k} className="flex items-center gap-1 rounded-full bg-[var(--surface-3)] py-0.5 pl-2 pr-1 text-[10px] text-[var(--text)]">
                      {styleKeyLabel(k)}
                      <button
                        type="button"
                        aria-label={tr("textStyles.stopDefining", { setting: styleKeyLabel(k) })}
                        title={tr("textStyles.stopDefining", { setting: styleKeyLabel(k) })}
                        className="flex h-4 w-4 items-center justify-center rounded-full text-[var(--text-faint)] hover:bg-[var(--surface-2)] hover:text-[var(--text)]"
                        onClick={() => setStyles((s) => updateStyle(s, kind, style.id, { props: withoutProp(style.props, k) }))}
                      >
                        ×
                      </button>
                    </li>
                  ))}
                </ul>
              )}
              <p className="text-[10px] leading-snug text-[var(--text-faint)]">
                {kind === "paragraph" ? tr("textStyles.definedParagraphHint") : tr("textStyles.definedCharacterHint", { count: CHARACTER_KEYS.length })}
              </p>
            </div>
            <p className="text-[11px] leading-snug text-[var(--text-dim)]">{tr("textStyles.usedBy", { count: users.length })}</p>
          </div>
          <div className="flex min-w-0 flex-1 flex-col gap-3">
            <h3 className="text-[10px] font-semibold uppercase tracking-[0.07em] text-[var(--text-faint)]">{tr("common.character")}</h3>
            <CharacterFields typography={preview} fontOptions={fontOptions} onChange={change} />
            {kind === "paragraph" && (
              <>
                <h3 className="mt-1 text-[10px] font-semibold uppercase tracking-[0.07em] text-[var(--text-faint)]">{tr("common.paragraph")}</h3>
                <ParagraphFields typography={preview} mode="paragraph" onChange={change} />
              </>
            )}
            <div className="mt-auto flex justify-end gap-2 pt-2">
              <Button onClick={onClose}>{tr("common.cancel")}</Button>
              <Button variant="primary" onClick={() => onSave(styles)}>
                {tr("common.ok")}
              </Button>
            </div>
          </div>
        </div>
      </TypeStylesContext.Provider>
    </Modal>
  );
};

export default TextStyleDialog;
