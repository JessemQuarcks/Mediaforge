import { useState } from "react";
import type { ReactNode } from "react";
import type { ComponentPrefs, Density, Theme, ThemeControls, ThemeMode } from "../lib/theme";
import { ACCENTS, ACCENT_MIN_CONTRAST, DEFAULT_RADIUS, MAX_RADIUS, MAX_THEME_NAME, accentContrast, accentOf, findAccent, shadeHex, themeSwatch } from "../lib/theme";
import type { DockSide, OptionsBarOverflow, PanelId, WorkspacePrefs } from "../lib/workspace";
import { PANEL_TITLES } from "../lib/workspace";
import type { LocaleChoice } from "../i18n";
import { formatCount, formatDate, formatTime, numberText } from "../i18n/format";
import { FORMATS } from "../lib/export/plan";
import { Modal, ShortcutsSection } from "./Dialogs";
import { Button, SegmentedControl, Select, Slider, TextInput, Toggle } from "./controls";
import { LOCALES, autoLocale, getFormatLocale, setLocale, tr, useLocale, useLocaleChoice } from "../i18n";

export type AppearanceTab = "theme" | "components" | "language" | "workspace";

const TABS: { id: AppearanceTab; label: string }[] = [
  { id: "theme", get label() { return tr("appearanceDialog.theme"); } },
  { id: "components", get label() { return tr("appearanceDialog.components"); } },
  { id: "language", get label() { return tr("appearanceDialog.language"); } },
  { id: "workspace", get label() { return tr("common.workspace"); } },
];

const Row = ({ label, children }: { label: string; children: ReactNode }) => (
  <div className="flex flex-col gap-2">
    <h3 className="text-[10px] font-semibold uppercase tracking-[0.07em] text-[var(--text-faint)]">{label}</h3>
    {children}
  </div>
);

const Note = ({ children }: { children: ReactNode }) => <p className="text-[11px] leading-snug text-[var(--text-faint)]">{children}</p>;

/** A theme in the list: its panels and accent as a dot, and its name. */
const ThemeChip = ({ theme, active, modified, onSelect }: { theme: Theme; active: boolean; modified: boolean; onSelect: () => void }) => {
  const swatch = themeSwatch(theme.appearance);
  return (
    <button
      type="button"
      aria-pressed={active}
      title={theme.builtin ? tr("appearanceDialog.nameBuiltIn", { name: theme.name }) : theme.name}
      onClick={onSelect}
      className={`flex items-center gap-2 rounded-[var(--radius)] border px-2 py-1.5 text-[11px] font-medium transition-colors ${
        active
          ? "border-[var(--accent-ink)] bg-[var(--accent-soft)] text-[var(--text)]"
          : "border-[var(--border)] bg-[var(--surface-2)] text-[var(--text-dim)] hover:border-[var(--border-strong)] hover:text-[var(--text)]"
      }`}
    >
      <span
        aria-hidden="true"
        className="h-4 w-4 shrink-0 rounded-full border border-[var(--border-strong)]"
        style={{ background: `linear-gradient(135deg, ${swatch.surface} 0 50%, ${swatch.accent} 50% 100%)` }}
      />
      <span className="max-w-[11rem] truncate">{theme.name}</span>
      {active && modified && <span className="text-[var(--text-faint)]">{tr("appearanceDialog.changed")}</span>}
    </button>
  );
};

/** The saved themes: switching, saving the look as a new one, and keeping, renaming or deleting the active one. */
const Themes = ({ theme }: { theme: ThemeControls }) => {
  const [naming, setNaming] = useState<null | { kind: "new" } | { kind: "rename"; id: string }>(null);
  const [name, setName] = useState("");
  const [error, setError] = useState<string | null>(null);
  const { active, modified } = theme;

  const begin = (next: NonNullable<typeof naming>, initial: string) => {
    setNaming(next);
    setName(initial);
    setError(null);
  };
  const commit = () => {
    if (!naming) return;
    const problem = naming.kind === "new" ? theme.saveAs(name) : theme.rename(naming.id, name);
    setError(problem);
    if (!problem) setNaming(null);
  };

  return (
    <Row label={tr("appearanceDialog.themes")}>
      <div role="group" aria-label={tr("appearanceDialog.themes")} className="flex flex-wrap gap-1.5">
        {theme.themes.map((t) => (
          <ThemeChip
            key={t.id}
            theme={t}
            active={t.id === active.id}
            modified={modified}
            onSelect={() => {
              setNaming(null);
              theme.switchTo(t.id);
            }}
          />
        ))}
      </div>
      {naming ? (
        <form
          className="flex items-end gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            commit();
          }}
        >
          <div className="min-w-0 flex-1">
            <TextInput label={naming.kind === "new" ? tr("appearanceDialog.nameForTheNewTheme") : tr("appearanceDialog.themeName")} value={name} onChange={(v) => setName(v.slice(0, MAX_THEME_NAME))} placeholder={tr("appearanceDialog.myTheme")} />
          </div>
          <Button type="submit" variant="primary">
            {naming.kind === "new" ? tr("appearanceDialog.saveTheme") : tr("common.rename")}
          </Button>
          <Button onClick={() => setNaming(null)}>{tr("common.cancel")}</Button>
        </form>
      ) : (
        <div className="flex flex-wrap items-center gap-1.5">
          <Button onClick={() => begin({ kind: "new" }, "")} title={tr("appearanceDialog.keepTheLookAsItIs")}>
            {tr("appearanceDialog.saveAsNewTheme")}
          </Button>
          {!active.builtin && (
            <>
              <Button disabled={!modified} onClick={theme.saveChanges} title={tr("appearanceDialog.keepTheChangesInName", { name: active.name })}>
                {tr("appearanceDialog.saveChanges")}
              </Button>
              <Button variant="ghost" onClick={() => begin({ kind: "rename", id: active.id }, active.name)}>
                {tr("appearanceDialog.rename")}
              </Button>
              <Button
                variant="danger"
                onClick={() => {
                  if (window.confirm(tr("appearanceDialog.deleteTheThemeNameTheEditor", { name: active.name }))) theme.remove(active.id);
                }}
              >
                {tr("common.delete")}
              </Button>
            </>
          )}
          {modified && (
            <Button variant="ghost" onClick={theme.revert} title={tr("appearanceDialog.putNameBackAsItWas", { name: active.name })}>
              {tr("appearanceDialog.revertChanges")}
            </Button>
          )}
        </div>
      )}
      {naming && error && (
        <p role="alert" className="text-[11px] leading-snug text-[var(--danger)]">
          {error}
        </p>
      )}
      <Note>
        {modified
          ? tr("appearanceDialog.theLookHasBeenChangedSince", { name: active.name, builtin: !!(active.builtin) })
          : tr("appearanceDialog.nameIsInUseEverythingBelow", { name: active.name })}
      </Note>
    </Row>
  );
};

const SHADES: { label: string; shade: number }[] = [
  { get label() { return tr("common.black"); }, shade: 0 },
  { get label() { return tr("appearanceDialog.darkGrey"); }, shade: 20 },
  { get label() { return tr("appearanceDialog.midGrey"); }, shade: 50 },
  { get label() { return tr("appearanceDialog.lightGrey"); }, shade: 80 },
  { get label() { return tr("common.white"); }, shade: 100 },
];


const ThemeTab = ({ theme }: { theme: ThemeControls }) => {
  const a = theme.appearance;
  const picked = findAccent(a.accent, a.customAccent);
  const used = accentOf(a);
  return (
    <div className="flex flex-col gap-5">
      <Themes theme={theme} />

      <Row label={tr("common.colours")}>
        <SegmentedControl<ThemeMode>
          label={tr("common.mode")}
          value={a.mode}
          options={[
            { label: tr("appearanceDialog.dark"), value: "dark" },
            { label: tr("common.light"), value: "light" },
            { label: tr("appearanceDialog.highContrast"), value: "contrast", title: tr("appearanceDialog.whiteOnBlackWithEveryEdge") },
          ]}
          onChange={(mode) => theme.set({ mode })}
        />
        <div className="flex flex-col gap-1.5">
          <span className="text-[11px] font-medium text-[var(--text-dim)]">{tr("appearanceDialog.accentColour")}</span>
          <div role="group" aria-label={tr("appearanceDialog.accentColour")} className="flex flex-wrap items-center gap-2">
            {ACCENTS.map((accent) => (
              <button
                key={accent.key}
                type="button"
                title={accent.label}
                aria-label={tr("appearanceDialog.labelAccent", { label: accent.label })}
                aria-pressed={a.accent === accent.key}
                onClick={() => theme.set({ accent: accent.key })}
                className={`h-6 w-6 rounded-full transition-transform hover:scale-110 ${
                  a.accent === accent.key ? "ring-2 ring-[var(--text)] ring-offset-2 ring-offset-[var(--surface)]" : ""
                }`}
                style={{ background: accent.value }}
              />
            ))}
            <label
              className={`flex h-6 items-center gap-1.5 rounded-full border border-[var(--border)] pl-1 pr-2 text-[11px] text-[var(--text-dim)] ${
                a.accent === "custom" ? "ring-2 ring-[var(--text)] ring-offset-2 ring-offset-[var(--surface)]" : ""
              }`}
            >
              <input
                type="color"
                aria-label={tr("appearanceDialog.customAccentColour")}
                className="h-4 w-4"
                value={a.customAccent ?? "#4f8ef7"}
                onChange={(e) => theme.set({ accent: "custom", customAccent: e.target.value })}
                // Picking the colour it already has still makes it the accent.
                onClick={() => a.customAccent && theme.set({ accent: "custom" })}
              />
              {tr("common.custom")}
            </label>
          </div>
          {used.value !== picked.value ? (
            <Note>{tr("appearanceDialog.highContrastUsesALighterLabel", { label: picked.label.toLowerCase(), value: used.value.toUpperCase() })}</Note>
          ) : (
            accentContrast(a) < ACCENT_MIN_CONTRAST && (
              <p role="status" className="text-[11px] leading-snug text-[var(--danger)]">
                {tr("appearanceDialog.thisColourIsFaintAgainstThe", { mode: a.mode })}
              </p>
            )
          )}
        </div>
      </Row>

      <Row label={tr("common.layout")}>
        <SegmentedControl<Density>
          label={tr("common.density")}
          value={a.density}
          options={[
            { label: tr("appearanceDialog.comfortable"), value: "comfortable", title: tr("appearanceDialog.roomAroundEveryControl") },
            { label: tr("appearanceDialog.compact"), value: "compact", title: tr("appearanceDialog.theSameTextInLessRoom") },
          ]}
          onChange={(density) => theme.set({ density })}
        />
        <Slider label={tr("appearanceDialog.cornerRadius")} value={a.radius} min={0} max={MAX_RADIUS} step={1} suffix="px" resetTo={DEFAULT_RADIUS} onChange={(radius) => theme.set({ radius })} />
      </Row>

      <Row label={tr("appearanceDialog.canvas")}>
        <SegmentedControl
          label={tr("appearanceDialog.backgroundBehindTheLabel")}
          value={a.canvas.style}
          options={[
            { label: tr("appearanceDialog.theme"), value: "theme", title: tr("appearanceDialog.theThemesOwnCanvasColour") },
            { label: tr("appearanceDialog.shade"), value: "shade", title: tr("appearanceDialog.aGreyOfYourChoosing") },
            { label: tr("appearanceDialog.checker"), value: "checker", title: tr("appearanceDialog.aCheckerboardToTellWhiteLabels") },
          ]}
          onChange={(style) => theme.set({ canvas: { ...a.canvas, style } })}
        />
        {a.canvas.style === "shade" && (
          <>
            <div className="flex items-center gap-3">
              <span aria-hidden="true" className="h-8 w-8 shrink-0 rounded-[var(--radius)] border border-[var(--border-strong)]" style={{ background: shadeHex(a.canvas.shade) }} />
              <div className="min-w-0 flex-1">
                <Slider label={tr("appearanceDialog.shade")} value={a.canvas.shade} min={0} max={100} step={1} suffix="%" onChange={(shade) => theme.set({ canvas: { style: "shade", shade } })} />
              </div>
            </div>
            <div role="group" aria-label={tr("appearanceDialog.commonShades")} className="flex flex-wrap gap-1.5">
              {SHADES.map((s) => (
                <Button key={s.shade} variant={a.canvas.shade === s.shade ? "primary" : "default"} onClick={() => theme.set({ canvas: { style: "shade", shade: s.shade } })}>
                  {s.label}
                </Button>
              ))}
            </div>
          </>
        )}
        <Note>{tr("appearanceDialog.onlyTheEditorIsThemedThe")}</Note>
      </Row>
    </div>
  );
};

/** One kind of control: its settings on the left, the control itself, live, on the right. */
const Component = ({ title, children, sample }: { title: string; children: ReactNode; sample: ReactNode }) => (
  <section aria-label={title} className="grid grid-cols-[minmax(0,1fr)_13.5rem] gap-4 border-t border-[var(--border)] pt-4 first:border-t-0 first:pt-0">
    <div className="flex flex-col gap-2.5">
      <h3 className="text-[10px] font-semibold uppercase tracking-[0.07em] text-[var(--text-faint)]">{title}</h3>
      {children}
    </div>
    <div role="group" aria-label={tr("appearanceDialog.titlePreview", { title })} className="flex flex-col justify-center gap-2 rounded-[var(--radius)] border border-[var(--border)] bg-[var(--bg)] p-3">
      {sample}
    </div>
  </section>
);

const checkLabel = "flex items-center gap-2 text-[11px] text-[var(--text-dim)]";

const ComponentsTab = ({ theme }: { theme: ThemeControls }) => {
  const c = theme.appearance.components;
  const set = theme.setComponents;
  // What the samples hold, so they can be tried.
  const [text, setText] = useState(tr("appearanceDialog.bestBefore"));
  const [option, setOption] = useState("jar");
  const [checks, setChecks] = useState({ a: true, b: false });
  const [radio, setRadio] = useState("one");
  const [switches, setSwitches] = useState({ a: true, b: false });
  const [amount, setAmount] = useState(60);
  const seg = <K extends keyof ComponentPrefs>(key: K, label: string, options: { label: string; value: ComponentPrefs[K] & string; title?: string }[]) => (
    <SegmentedControl label={label} value={c[key] as ComponentPrefs[K] & string} options={options} onChange={(value) => set({ [key]: value } as Partial<ComponentPrefs>)} />
  );

  return (
    <div className="flex flex-col gap-4">
      <Note>{tr("appearanceDialog.howTheStandardControlsAreDrawn")}</Note>

      <Component
        title={tr("appearanceDialog.buttons")}
        sample={
          <div className="flex flex-wrap gap-1.5">
            <Button variant="primary">{tr("appearanceDialog.main")}</Button>
            <Button>{tr("common.standard")}</Button>
            <Button variant="ghost">{tr("appearanceDialog.quiet")}</Button>
          </div>
        }
      >
        {seg("buttonStyle", tr("appearanceDialog.mainButton"), [
          { label: tr("common.solid"), value: "solid", title: tr("appearanceDialog.filledWithTheAccentColour") },
          { label: tr("appearanceDialog.soft"), value: "soft", title: tr("appearanceDialog.tintedWithTheAccentColour") },
          { label: tr("appearanceDialog.outline"), value: "outline", title: tr("appearanceDialog.outlinedInTheAccentColour") },
        ])}
        {seg("buttonShape", tr("common.shape"), [
          { label: tr("appearanceDialog.cornerRadius"), value: "corners", title: tr("appearanceDialog.roundedAsTheCornerRadiusHas") },
          { label: tr("appearanceDialog.pill"), value: "pill", title: tr("appearanceDialog.fullyRoundedEnds") },
        ])}
      </Component>

      <Component
        title={tr("appearanceDialog.textFieldsDropdowns")}
        sample={
          <>
            <TextInput label={tr("appearanceDialog.textField")} value={text} onChange={setText} />
            <Select
              label={tr("appearanceDialog.dropdown")}
              value={option}
              options={[
                { label: tr("appearanceDialog.jarLabel"), value: "jar" },
                { label: tr("appearanceDialog.bottleLabel"), value: "bottle" },
              ]}
              onChange={setOption}
            />
          </>
        }
      >
        {seg("fieldStyle", tr("common.style"), [
          { label: tr("appearanceDialog.filled"), value: "filled" },
          { label: tr("appearanceDialog.outline"), value: "outline" },
          { label: tr("appearanceDialog.underline"), value: "underline" },
        ])}
      </Component>

      <Component
        title={tr("appearanceDialog.checkboxesRadioButtons")}
        sample={
          <>
            <label className={checkLabel}>
              <input type="checkbox" checked={checks.a} onChange={(e) => setChecks({ ...checks, a: e.target.checked })} />
              {tr("appearanceDialog.ticked")}
            </label>
            <label className={checkLabel}>
              <input type="checkbox" checked={checks.b} onChange={(e) => setChecks({ ...checks, b: e.target.checked })} />
              {tr("appearanceDialog.notTicked")}
            </label>
            <label className={checkLabel}>
              <input type="radio" name="appearance-sample" checked={radio === "one"} onChange={() => setRadio("one")} />
              {tr("appearanceDialog.thisOne")}
            </label>
            <label className={checkLabel}>
              <input type="radio" name="appearance-sample" checked={radio === "two"} onChange={() => setRadio("two")} />
              {tr("appearanceDialog.orThisOne")}
            </label>
          </>
        }
      >
        {seg("checkSize", tr("common.size"), [
          { label: tr("common.small"), value: "small" },
          { label: tr("common.medium"), value: "medium" },
          { label: tr("common.large"), value: "large" },
        ])}
        {seg("checkboxShape", tr("appearanceDialog.checkboxShape"), [
          { label: tr("common.square"), value: "square" },
          { label: tr("appearanceDialog.rounded"), value: "rounded" },
          { label: tr("common.circle"), value: "circle" },
        ])}
        {seg("radioStyle", tr("appearanceDialog.chosenRadioButton"), [
          { label: tr("appearanceDialog.filled"), value: "filled", title: tr("appearanceDialog.filledWithTheAccentColour") },
          { label: tr("appearanceDialog.dot"), value: "dot", title: tr("appearanceDialog.aRingWithADotOf") },
        ])}
      </Component>

      <Component
        title={tr("appearanceDialog.switches")}
        sample={
          <>
            <Toggle label={tr("appearanceDialog.on")} checked={switches.a} onChange={(a) => setSwitches({ ...switches, a })} />
            <Toggle label={tr("common.off")} checked={switches.b} onChange={(b) => setSwitches({ ...switches, b })} />
          </>
        }
      >
        {seg("switchShape", tr("common.shape"), [
          { label: tr("appearanceDialog.pill"), value: "pill" },
          { label: tr("common.square"), value: "square" },
        ])}
      </Component>

      <Component title={tr("appearanceDialog.sliders")} sample={<Slider label={tr("common.amount")} value={amount} min={0} max={100} onChange={setAmount} />}>
        {seg("sliderThumb", tr("appearanceDialog.handle"), [
          { label: tr("common.round"), value: "round" },
          { label: tr("common.square"), value: "square" },
          { label: tr("appearanceDialog.bar"), value: "bar" },
        ])}
        {seg("sliderTrack", tr("appearanceDialog.track"), [
          { label: tr("appearanceDialog.thin"), value: "thin" },
          { label: tr("appearanceDialog.thick"), value: "thick" },
        ])}
      </Component>

      <Component
        title={tr("appearanceDialog.menusChosenOptions")}
        sample={
          <div aria-hidden="true" className="rounded-[var(--radius)] border border-[var(--border-strong)] bg-[var(--surface)] p-1">
            <div className="menu-row">{tr("common.undo")}</div>
            <div className="menu-row" aria-expanded="true">
              {tr("appearanceDialog.underThePointer")}
            </div>
            <div className="menu-row">{tr("appearanceDialog.paste")}</div>
          </div>
        }
      >
        {seg("highlight", tr("appearanceDialog.highlight"), [
          { label: tr("common.solid"), value: "solid", title: tr("appearanceDialog.filledWithTheAccentColour") },
          { label: tr("appearanceDialog.soft"), value: "soft", title: tr("appearanceDialog.aTintOfTheAccentColour") },
        ])}
        <Note>{tr("appearanceDialog.theRowUnderThePointerIn")}</Note>
      </Component>

      <Component
        title={tr("appearanceDialog.keyboardFocus")}
        sample={
          <span
            className="self-start rounded-[4px] px-2.5 py-1.5 text-[11px] font-medium text-[var(--text)]"
            style={{ outline: "var(--focus-width) solid var(--accent)", outlineOffset: 1 }}
          >
            {tr("appearanceDialog.focusedControl")}
          </span>
        }
      >
        <SegmentedControl
          label={tr("appearanceDialog.ringThickness")}
          value={String(c.focusRing)}
          options={[
            { label: tr("appearanceDialog.thin"), value: "1", title: tr("appearanceDialog.n1Pixel") },
            { label: tr("common.medium"), value: "2", title: tr("appearanceDialog.n2Pixels") },
            { label: tr("appearanceDialog.thick"), value: "3", title: tr("appearanceDialog.n3Pixels") },
          ]}
          onChange={(v) => set({ focusRing: Number(v) as ComponentPrefs["focusRing"] })}
        />
        <Note>{tr("appearanceDialog.theOutlineOnWhateverTheKeyboard")}</Note>
      </Component>
    </div>
  );
};

const WorkspaceTab = ({
  workspace,
  onWorkspace,
  onTogglePanel,
  onShortcuts,
}: {
  workspace: WorkspacePrefs;
  onWorkspace: (patch: Partial<WorkspacePrefs>) => void;
  onTogglePanel: (id: PanelId) => void;
  onShortcuts: () => void;
}) => (
  <div className="flex flex-col gap-5">
    <Row label={tr("common.layout")}>
      <div className="grid grid-cols-2 gap-x-4 gap-y-3">
        <SegmentedControl<DockSide>
          label={tr("common.tools")}
          value={workspace.toolbarSide}
          options={[
            { label: tr("common.left"), value: "left" },
            { label: tr("common.right"), value: "right" },
          ]}
          onChange={(toolbarSide) => onWorkspace({ toolbarSide })}
        />
        <SegmentedControl<OptionsBarOverflow>
          label={tr("appearanceDialog.toolOptionsThatDontFit")}
          value={workspace.optionsBarOverflow}
          options={[
            { label: tr("appearanceDialog.wrap"), value: "wrap", title: tr("appearanceDialog.flowOntoMoreRows") },
            { label: tr("appearanceDialog.scroll"), value: "scroll", title: tr("appearanceDialog.oneRowTheWheelOrButtons") },
          ]}
          onChange={(optionsBarOverflow) => onWorkspace({ optionsBarOverflow })}
        />
      </div>
      <Toggle label={tr("appearanceDialog.foldDocksToIconsWhenThe")} checked={workspace.autoCompact} onChange={(autoCompact) => onWorkspace({ autoCompact })} />
      <Note>
        {tr("appearanceDialog.foldingKeepsTheCanvasUsableOn")}
      </Note>
    </Row>

    <Row label={tr("appearanceDialog.panelsBars")}>
      <div className="grid grid-cols-2 gap-x-4 gap-y-2.5">
        {(Object.keys(PANEL_TITLES) as PanelId[]).map((id) => (
          <Toggle key={id} label={PANEL_TITLES[id]} checked={workspace.panels[id].visible} onChange={() => onTogglePanel(id)} />
        ))}
        <Toggle label={tr("common.tools")} checked={workspace.showToolbar} onChange={(showToolbar) => onWorkspace({ showToolbar })} />
        <Toggle label={tr("appearanceDialog.toolOptionsBar")} checked={workspace.showOptionsBar} onChange={(showOptionsBar) => onWorkspace({ showOptionsBar })} />
        <Toggle label={tr("appearanceDialog.documentTabs")} checked={workspace.showTabs} onChange={(showTabs) => onWorkspace({ showTabs })} />
        <Toggle label={tr("appearanceDialog.statusBar")} checked={workspace.showStatusBar} onChange={(showStatusBar) => onWorkspace({ showStatusBar })} />
      </div>
      <Note>{tr("appearanceDialog.panelsCanAlsoBeClosedFrom")}</Note>
    </Row>

    <Row label={tr("appearanceDialog.draggingLayersOut")}>
      <div className="grid grid-cols-2 gap-x-4">
        <Select
          label={tr("appearanceDialog.fileTypeOfADraggedOutLayer")}
          value={workspace.dragExportFormat}
          options={FORMATS.filter((f) => f.value !== "svg").map((f) => ({ label: f.label, value: f.value as WorkspacePrefs["dragExportFormat"] }))}
          onChange={(dragExportFormat) => onWorkspace({ dragExportFormat })}
        />
      </div>
      <Note>{tr("appearanceDialog.dragALayerOutOfThe")}</Note>
    </Row>

    <ShortcutsSection onOpen={onShortcuts} />
  </div>
);

/** The editor's language, and how it writes numbers and dates: both follow the choice as it is made. */
const LanguageTab = () => {
  const choice = useLocaleChoice();
  useLocale();
  const [error, setError] = useState<string | null>(null);
  const pick = (next: LocaleChoice) => {
    setError(null);
    // English is at hand; another language's catalogue is fetched first.
    setLocale(next).catch(() => setError(tr("appearanceDialog.thatLanguageCouldntBeLoaded")));
  };
  const now = new Date();
  const rows: [string, string][] = [
    [tr("appearanceDialog.number"), numberText(1234.5)],
    [tr("appearanceDialog.length"), tr("appearanceDialog.valueMm", { value: 62.5 })],
    [tr("appearanceDialog.quantity"), `${tr("appearanceDialog.countLabels", { count: 1 })} · ${tr("appearanceDialog.countLabels", { count: 250 })} · ${formatCount(12500)}`],
    [tr("appearanceDialog.date"), formatDate(now, { year: true })],
    [tr("appearanceDialog.time"), formatTime(now)],
  ];
  return (
    <div className="flex flex-col gap-5">
      <Row label={tr("appearanceDialog.language")}>
        <Select<LocaleChoice>
          label={tr("appearanceDialog.languageOfTheEditor")}
          value={choice}
          options={[
            { label: tr("appearanceDialog.automaticLanguage", { language: LOCALES.find((l) => l.id === autoLocale())?.name ?? "English" }), value: "auto" },
            ...LOCALES.map((l) => ({ label: l.name, value: l.id as LocaleChoice })),
          ]}
          onChange={pick}
        />
        {error && (
          <p role="alert" className="text-[11px] leading-snug text-[var(--danger)]">
            {error}
          </p>
        )}
        <Note>{tr("appearanceDialog.theEditorChangesLanguageAtOnce")}</Note>
        <Note>{tr("appearanceDialog.yourDesignsAreNotTranslated")}</Note>
      </Row>
      <Row label={tr("appearanceDialog.numbersAndDates")}>
        <dl aria-label={tr("appearanceDialog.numbersAndDates")} className="grid grid-cols-[8rem_minmax(0,1fr)] gap-x-3 gap-y-1.5 text-[11.5px]">
          {rows.map(([name, value]) => (
            <div key={name} className="contents">
              <dt className="text-[var(--text-faint)]">{name}</dt>
              <dd className="tabular-nums text-[var(--text)]">{value}</dd>
            </div>
          ))}
        </dl>
        <Note>{tr("appearanceDialog.numbersDatesAndTimesFollowThe", { locale: getFormatLocale() })}</Note>
      </Row>
    </div>
  );
};

/**
 * Appearance & workspace: the theme (mode, accent, density, corners, canvas
 * background, saved themes), how the standard controls are drawn, and the
 * workspace's layout. Everything applies as it is set; the editor behind is
 * left undimmed, so the change is seen on the real thing.
 */
const AppearanceDialog = ({
  theme,
  workspace,
  onWorkspace,
  onTogglePanel,
  onReset,
  onShortcuts,
  onClose,
  initialTab = "theme",
}: {
  theme: ThemeControls;
  workspace: WorkspacePrefs;
  onWorkspace: (patch: Partial<WorkspacePrefs>) => void;
  onTogglePanel: (id: PanelId) => void;
  onReset: () => void;
  onShortcuts: () => void;
  onClose: () => void;
  initialTab?: AppearanceTab;
}) => {
  const [tab, setTab] = useState<AppearanceTab>(initialTab);
  return (
    <Modal title={tr("appearanceDialog.appearanceWorkspace")} onClose={onClose} width="44rem" dim={false}>
      <div className="flex flex-col gap-4">
        <div role="tablist" aria-label={tr("appearanceDialog.settings")} className="flex gap-1 border-b border-[var(--border)]">
          {TABS.map((t) => (
            <button
              key={t.id}
              type="button"
              role="tab"
              id={`appearance-tab-${t.id}`}
              aria-selected={tab === t.id}
              aria-controls="appearance-tabpanel"
              onClick={() => setTab(t.id)}
              className={`-mb-px border-b-2 px-3 py-1.5 text-[11.5px] font-medium transition-colors ${
                tab === t.id ? "border-[var(--accent-ink)] text-[var(--text)]" : "border-transparent text-[var(--text-dim)] hover:text-[var(--text)]"
              }`}
            >
              {t.label}
            </button>
          ))}
        </div>

        <div role="tabpanel" id="appearance-tabpanel" aria-labelledby={`appearance-tab-${tab}`}>
          {tab === "theme" && <ThemeTab theme={theme} />}
          {tab === "components" && <ComponentsTab theme={theme} />}
          {tab === "language" && <LanguageTab />}
          {tab === "workspace" && <WorkspaceTab workspace={workspace} onWorkspace={onWorkspace} onTogglePanel={onTogglePanel} onShortcuts={onShortcuts} />}
        </div>

        <div className="flex justify-between border-t border-[var(--border)] pt-4">
          {tab === "language" ? (
            <span />
          ) : tab === "workspace" ? (
            <Button variant="ghost" onClick={onReset} title={tr("appearanceDialog.panelsBarsAndLayoutBackTo")}>
              {tr("appearanceDialog.resetWorkspace")}
            </Button>
          ) : (
            <Button variant="ghost" disabled={!theme.modified} onClick={theme.revert} title={tr("appearanceDialog.putNameBackAsItWas2", { name: theme.active.name, builtin: !!(theme.active.builtin) })}>
              {tr("appearanceDialog.revertToName", { name: theme.active.name })}
            </Button>
          )}
          <Button variant="primary" onClick={onClose}>
            {tr("common.done")}
          </Button>
        </div>
      </div>
    </Modal>
  );
};

export default AppearanceDialog;
