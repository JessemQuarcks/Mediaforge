import { useEffect, useMemo, useState } from "react";
import type { CustomFont } from "../types";
import type { GlyphSetId } from "../lib/glyphs/sets";
import { GLYPH_SETS, INVISIBLE, allCuratedCodes, fontCharacters, glyphName, hex, matchesSearch, recentGlyphs } from "../lib/glyphs/sets";
import { readUploadedFont } from "../lib/pdfx/fonts";
import { splitStack } from "../lib/fontAvailability";
import { Select } from "./controls";
import { tr } from "../i18n";

/** A font's characters, read once per uploaded file. */
const charsCache = new Map<string, Promise<{ codes: number[]; has: (code: number) => boolean } | null>>();

const fontChars = (font: CustomFont) => {
  let hit = charsCache.get(font.id);
  if (!hit) {
    hit = readUploadedFont(font.src).then((parsed) => {
      if (!parsed) return null;
      const codes = fontCharacters(parsed.glyphOf);
      const set = new Set(codes);
      return { codes, has: (c: number) => set.has(c) };
    });
    charsCache.set(font.id, hit);
  }
  return hit;
};

/** The uploaded font a CSS font stack draws with, if its first family is one. */
const uploadedFont = (fonts: readonly CustomFont[], stack: string): CustomFont | null => {
  const family = (splitStack(stack)[0] ?? "").replace(/^["']|["']$/g, "").trim().toLowerCase();
  // The regular face, where there is one: the cmap is the family's.
  const faces = fonts.filter((f) => f.family.trim().toLowerCase() === family);
  return faces.find((f) => f.style === "normal" && /^(normal|400)$/.test(f.weight)) ?? faces[0] ?? null;
};

export interface GlyphsPanelProps {
  /** The CSS font stack the glyphs are shown in: the selected type layer's, or the Type tool's. */
  fontFamily: string;
  fontWeight: number;
  italic: boolean;
  /** The design's uploaded fonts: one in use lists its own characters, and marks the ones it lacks. */
  fonts: readonly CustomFont[];
  /** The text layer a glyph goes into, or null (it is copied instead). */
  target: { name: string } | null;
  onInsert: (text: string) => void;
}

/**
 * Window ▸ Glyphs: characters a keyboard doesn't type, to put into the
 * selected text layer where its cursor was in the Content field. Shown in
 * the layer's own font; a font uploaded to the design lists everything it
 * has, and greys out what it lacks (a press PDF can't set a glyph its font
 * hasn't got).
 */
const GlyphsPanel = ({ fontFamily, fontWeight, italic, fonts, target, onInsert }: GlyphsPanelProps) => {
  const font = useMemo(() => uploadedFont(fonts, fontFamily), [fonts, fontFamily]);
  const [chars, setChars] = useState<{ codes: number[]; has: (code: number) => boolean } | null>(null);
  const [set, setSet] = useState<GlyphSetId>("punctuation");
  const [query, setQuery] = useState("");
  const [hover, setHover] = useState<number | null>(null);
  const [recent, setRecent] = useState<number[]>(() => recentGlyphs());

  useEffect(() => {
    let live = true;
    setChars(null);
    if (font) void fontChars(font).then((c) => live && setChars(c));
    return () => {
      live = false;
    };
  }, [font]);

  // A newly inserted glyph moves to the front of the recent ones.
  useEffect(() => {
    const refresh = () => setRecent(recentGlyphs());
    window.addEventListener("glyphs:recent", refresh);
    return () => window.removeEventListener("glyphs:recent", refresh);
  }, []);

  const sets = GLYPH_SETS.filter((s) => (s.id === "font" ? !!chars : s.id === "recent" ? recent.length > 0 : true));
  const shownSet = sets.some((s) => s.id === set) ? set : "punctuation";
  const codes = useMemo(() => {
    if (query.trim()) {
      // Searching covers every set, the font's own characters included.
      const pool = [...allCuratedCodes(), ...(chars?.codes ?? [])];
      return [...new Set(pool)].filter((c) => matchesSearch(c, query));
    }
    if (shownSet === "font") return chars?.codes ?? [];
    if (shownSet === "recent") return recent;
    return GLYPH_SETS.find((s) => s.id === shownSet)?.codes ?? [];
  }, [query, shownSet, chars, recent]);

  const shown = hover ?? codes[0] ?? null;
  const cellFont = { fontFamily, fontWeight, fontStyle: italic ? "italic" : "normal" } as const;

  return (
    <div className="flex flex-col gap-2 p-3" data-testid="glyphs-panel">
      <p role="status" className="text-[11px] leading-snug text-[var(--text-faint)]">
        {target ? tr("glyphs.insertsInto", { name: target.name }) : tr("glyphs.noTarget")}
      </p>
      <div className="grid grid-cols-2 gap-2">
        <Select label={tr("glyphs.show")} value={shownSet} options={sets.map((s) => ({ label: s.label, value: s.id }))} onChange={(v) => setSet(v)} />
        <label className="flex flex-col gap-1.5">
          <span className="text-[11px] font-medium text-[var(--text-dim)]">{tr("glyphs.search")}</span>
          <input
            type="search"
            value={query}
            placeholder={tr("glyphs.searchPlaceholder")}
            onChange={(e) => setQuery(e.target.value)}
            className="rounded-[var(--radius)] border border-[var(--border)] bg-[var(--surface-2)] px-2 py-1 text-xs text-[var(--text)]"
          />
        </label>
      </div>
      <p className="truncate text-[10px] text-[var(--text-faint)]" title={fontFamily}>
        {font ? (chars ? tr("glyphs.fontHas", { family: font.family, count: chars.codes.length }) : tr("glyphs.readingFont", { family: font.family })) : tr("glyphs.systemFont", { family: splitStack(fontFamily)[0] ?? fontFamily })}
      </p>
      {codes.length === 0 ? (
        <p className="py-4 text-center text-[11px] text-[var(--text-faint)]">{tr("glyphs.nothingFound")}</p>
      ) : (
        <div role="grid" aria-label={tr("glyphs.glyphs")} className="grid max-h-72 grid-cols-[repeat(auto-fill,minmax(2rem,1fr))] gap-0.5 overflow-y-auto rounded-[var(--radius)] border border-[var(--border)] bg-[var(--surface-2)] p-1">
          {codes.slice(0, 2000).map((code) => {
            const ch = String.fromCodePoint(code);
            const missing = !!chars && !chars.has(code) && !(code in INVISIBLE);
            const name = glyphName(code);
            // Unicode's names are English, as Unicode itself is: they go into the message as names do.
            const title = tr("glyphs.cellTitle", { name, code: hex(code), named: !!name, missing });
            return (
              <button
                key={code}
                type="button"
                role="gridcell"
                title={title}
                aria-label={title}
                onMouseEnter={() => setHover(code)}
                onFocus={() => setHover(code)}
                onClick={() => onInsert(ch)}
                className={`flex h-8 items-center justify-center rounded-[4px] text-[15px] leading-none hover:bg-[var(--accent)] hover:text-[var(--accent-text)] ${missing ? "text-[var(--text-faint)] opacity-40" : "text-[var(--text)]"}`}
                style={code in INVISIBLE ? undefined : cellFont}
              >
                {code in INVISIBLE ? <span className="font-mono text-[8px] tracking-tight">{INVISIBLE[code]}</span> : ch}
              </button>
            );
          })}
        </div>
      )}
      {shown !== null && (
        <div className="flex items-center gap-3 rounded-[var(--radius)] border border-[var(--border)] p-2">
          <span aria-hidden="true" className="flex h-12 w-12 shrink-0 items-center justify-center rounded bg-[var(--surface-2)] text-[28px] leading-none text-[var(--text)]" style={shown in INVISIBLE ? undefined : cellFont}>
            {shown in INVISIBLE ? <span className="font-mono text-[10px]">{INVISIBLE[shown]}</span> : String.fromCodePoint(shown)}
          </span>
          <div className="min-w-0 text-[11px] leading-snug">
            <div className="truncate text-[var(--text)]">{glyphName(shown) ? tr("glyphs.characterName", { name: glyphName(shown) }) : tr("glyphs.unnamed")}</div>
            <div className="font-mono text-[var(--text-faint)]">{tr("glyphs.characterName", { name: hex(shown) })}</div>
            {chars && !chars.has(shown) && !(shown in INVISIBLE) && <div className="text-[var(--danger)]">{tr("glyphs.notInFontLong")}</div>}
          </div>
        </div>
      )}
    </div>
  );
};

export default GlyphsPanel;
