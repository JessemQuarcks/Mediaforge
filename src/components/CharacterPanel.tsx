import type { TextPath, Typography } from "../types";
import { Section } from "./controls";
import type { TypeMode } from "./TypeFields";
import { CharacterFields, ParagraphFields, PathTypeFields } from "./TypeFields";
import { tr, trRich } from "../i18n";

export interface CharacterPanelProps {
  /** The typography being edited: the selected type layers', or the Type tool's defaults. */
  typography: Typography;
  /** What the panel is editing, for the line under its sections. */
  target: { kind: "layers"; count: number; name: string } | { kind: "defaults" };
  mode: TypeMode;
  fontOptions: { label: string; value: string }[];
  onChange: (patch: Partial<Typography>) => void;
  /** The (first) selected layer's box width, pt: how long the tab ruler is. */
  boxWidth?: number;
  /** The selected layer's path, when it is type on a path. */
  textPath?: TextPath;
  onPathChange: (patch: Partial<TextPath>) => void;
  onReleasePath: () => void;
}

/**
 * Window ▸ Character: every character and paragraph setting in one place,
 * as Photoshop's Character and Paragraph panels. It edits the selected type
 * layers (text and serial numbers, all of them at once); with none selected
 * it sets how the Type tool styles the next one.
 */
const CharacterPanel = ({ typography, target, mode, fontOptions, onChange, boxWidth, textPath, onPathChange, onReleasePath }: CharacterPanelProps) => (
  <div data-character-panel="">
    <p role="status" className="border-b border-[var(--border)] px-3.5 py-2 text-[11px] leading-snug text-[var(--text-faint)]">
      {target.kind === "defaults" ? (
        tr("characterPanel.noTypeLayerSelectedTheseStyle")
      ) : target.count > 1 ? (
        <>
          {trRich("characterPanel.editingCountTypeLayersTogether", { count: target.count }, { strong: (c) => <strong className="font-semibold text-[var(--text-dim)]">{c}</strong> })}
        </>
      ) : (
        <>
          {trRich("characterPanel.editingName", { name: target.name }, { strong: (c) => <strong className="font-semibold text-[var(--text-dim)]">{c}</strong> })}
        </>
      )}
    </p>
    <Section title={tr("common.character")}>
      <CharacterFields typography={typography} fontOptions={fontOptions} onChange={onChange} />
    </Section>
    <Section title={tr("common.paragraph")}>
      <ParagraphFields typography={typography} mode={mode} onChange={onChange} boxWidth={boxWidth} />
    </Section>
    {textPath && (
      <Section title={tr("characterPanel.typeOnPath")}>
        <PathTypeFields textPath={textPath} align={typography.align} onChange={onPathChange} onRelease={onReleasePath} />
      </Section>
    )}
  </div>
);

export default CharacterPanel;
