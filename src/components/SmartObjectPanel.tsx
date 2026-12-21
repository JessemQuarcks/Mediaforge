import type { BlurGalleryTool, FilterKind, LabelDesign, SmartObjectElement } from "../types";
import { Button } from "./controls";
import { Icon } from "./icons";
import { FILTER_DEFS, FILTER_GROUPS, filterDef, filterLabel, settingsSummary } from "../lib/filters";
import { BLUR_GALLERY_TOOLS } from "../lib/filters/blurGallery";
import { findSource, instanceCount, isSmartTransformed } from "../lib/smartObjects";
import type { LinkStatus } from "../lib/assets/model";
import { blendModeLabel } from "../lib/layerStyle";
import { tr, trRich } from "../i18n";
import { fixed } from "../i18n/format";

export interface SmartPanelActions {
  onEditContents: () => void;
  onViaCopy: () => void;
  onReplaceContents: () => void;
  onExportContents: () => void;
  onResetTransform: () => void;
  onConvertToLayers: () => void;
  onRasterize: () => void;
  onAddFilter: (kind: FilterKind) => void;
  /** Filter ▸ Blur Gallery ▸ …: open the gallery with a pin of that blur. */
  onBlurGallery?: (tool: BlurGalleryTool) => void;
  /** Filter ▸ Filter Gallery…: open the gallery for a new smart filter. */
  onFilterGallery?: () => void;
  /** Why the Filter Gallery can't run in this design's mode, if it can't. */
  filterGalleryBlocked?: string;
  onEditFilter: (filterId: string) => void;
  onToggleFilter: (filterId: string | null) => void;
  onRemoveFilter: (filterId: string) => void;
  /** Open the layer's filter graph. */
  onOpenGraph?: () => void;
  /** Set when the contents were placed from the asset library: how they stand to it, and what can be done about it. */
  asset?: AssetLinkInfo;
}

export interface AssetLinkInfo {
  /** The asset's name in the library; null when this browser's library has no such asset. */
  name: string | null;
  status: LinkStatus;
  /** Take the library's contents: brings an outdated placement up to date, or throws away what was edited here. */
  onUpdate: () => void;
  /** Make these contents the library asset (or, when the library has none, add them to it): every other placement follows. */
  onPush: () => void;
  /** Cut the tie: the contents become this design's own. */
  onUnlink: () => void;
}

const fmt = (mm: number, unit: LabelDesign["unit"]) => (unit === "cm" ? `${fixed((mm / 10), 2)} cm` : `${fixed(mm, 1)} mm`);

/** Properties ▸ Smart Object: what it holds, its smart filters, and the Layer ▸ Smart Objects commands. */
const SmartObjectPanel = ({ design, element, actions }: { design: LabelDesign; element: SmartObjectElement; actions: SmartPanelActions }) => {
  const source = findSource(design.smartObjects, element.sourceId);
  const linked = instanceCount(design, element.sourceId);
  const filters = element.filters ?? [];
  const allOn = element.filtersEnabled !== false;
  if (!source) {
    return <p className="text-[11px] text-[var(--danger)]">{tr("smartObjectPanel.thisSmartObjectsContentsAreMissing")}</p>;
  }
  const sx = (element.width / source.width) * 100;
  const sy = (element.height / source.height) * 100;
  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-col gap-1.5 rounded-[var(--radius)] border border-[var(--border)] bg-[var(--surface-2)] p-2.5 text-[11px] text-[var(--text-dim)]">
        <div className="flex items-center gap-2 font-medium text-[var(--text)]">
          <Icon name="smart" size={13} /> {tr("smartObjectPanel.embeddedSmartObject")}
        </div>
        <div>
          {trRich("smartObjectPanel.contentsNameCountLayerLayers", { name: source.name, count: source.elements.length }, { span: (c) => <span className="text-[var(--text)]">{c}</span> })}
        </div>
        <div>
          {tr("smartObjectPanel.originalSizeWidthHeight", { width: fmt(source.width, design.unit), height: fmt(source.height, design.unit) })}
        </div>
        <div>
          {tr("smartObjectPanel.shownAtSxSyRotatedRotation", { sx: fixed(sx, 1), sy: fixed(sy, 1), rotation: element.rotation ? element.rotation : "", rotation2: !!(element.rotation) })}
        </div>
        {linked > 1 && (
          <div title={tr("smartObjectPanel.editingTheContentsOfOneLinked")}>
            {tr("smartObjectPanel.linkedLinkedInstancesShareTheseContents", { linked })}
          </div>
        )}
      </div>

      {actions.asset && (
        <div className="flex flex-col gap-1.5 rounded-[var(--radius)] border border-[var(--border)] bg-[var(--surface-2)] p-2.5 text-[11px] text-[var(--text-dim)]" data-testid="asset-link" data-status={actions.asset.status}>
          <div className="flex items-center gap-2 font-medium text-[var(--text)]">
            <Icon name="link" size={13} /> {actions.asset.name ? tr("smartObjectPanel.libraryAssetName", { name: actions.asset.name }) : tr("smartObjectPanel.placedFromAnAssetLibrary")}
          </div>
          <div>
            {actions.asset.status === "current"
              ? tr("smartObjectPanel.upToDateWhenTheAsset")
              : actions.asset.status === "outdated"
                ? tr("smartObjectPanel.theLibraryHasANewerVersion")
                : actions.asset.status === "edited"
                  ? tr("smartObjectPanel.editedInThisDesignItNo")
                  : tr("smartObjectPanel.thisLibraryDoesNotHaveThe")}
          </div>
          <div className="flex flex-wrap gap-1.5">
            {actions.asset.status === "outdated" && <Button onClick={actions.asset.onUpdate}>{tr("smartObjectPanel.updateFromLibrary")}</Button>}
            {actions.asset.status === "edited" && (
              <>
                <Button onClick={actions.asset.onPush} title={tr("smartObjectPanel.makeTheseContentsTheLibraryAsset")}>
                  {tr("smartObjectPanel.updateLibraryAsset")}
                </Button>
                <Button onClick={actions.asset.onUpdate} title={tr("smartObjectPanel.throwAwayWhatWasChangedHere")}>
                  {tr("smartObjectPanel.revertToLibrary")}
                </Button>
              </>
            )}
            {actions.asset.status === "missing" && <Button onClick={actions.asset.onPush}>{tr("smartObjectPanel.addToMyLibrary")}</Button>}
            <Button onClick={actions.asset.onUnlink} title={tr("smartObjectPanel.keepTheContentsAsTheyAre")}>
              {tr("smartObjectPanel.unlink")}
            </Button>
          </div>
        </div>
      )}

      <div className="flex flex-wrap gap-1.5">
        <Button onClick={actions.onEditContents} title={tr("smartObjectPanel.openTheOriginalLayersInTheir")}>
          {tr("smartObjectPanel.editContents")}
        </Button>
        <Button onClick={actions.onConvertToLayers} title={tr("smartObjectPanel.takeTheOriginalLayersBackOut")}>
          {tr("common.convertToLayers")}
        </Button>
        <Button
          onClick={actions.onResetTransform}
          disabled={!isSmartTransformed(element, source)}
          title={tr("smartObjectPanel.backToTheOriginalSizeUpright")}
        >
          {tr("common.resetTransform")}
        </Button>
        <Button onClick={actions.onViaCopy} title={tr("smartObjectPanel.aCopyWithContentsOfIts")}>
          {tr("smartObjectPanel.newViaCopy")}
        </Button>
        <Button onClick={actions.onReplaceContents}>{tr("smartObjectPanel.replaceContents")}</Button>
        <Button onClick={actions.onExportContents}>{tr("smartObjectPanel.exportContents")}</Button>
        <Button onClick={actions.onRasterize} title={tr("smartObjectPanel.turnIntoAPixelLayerSmart")}>
          {tr("common.rasterize")}
        </Button>
      </div>

      <div className="flex flex-col gap-2">
        <div className="flex items-center justify-between">
          <h4 className="text-[10px] font-semibold uppercase tracking-[0.07em] text-[var(--text-faint)]">{tr("smartObjectPanel.smartFilters")}</h4>
          {filters.length > 0 && (
            <button
              type="button"
              onClick={() => actions.onToggleFilter(null)}
              aria-pressed={allOn}
              className="flex items-center gap-1 rounded px-1 text-[10.5px] text-[var(--text-faint)] hover:text-[var(--text)]"
            >
              <Icon name={allOn ? "eye" : "eyeOff"} size={11} /> {allOn ? tr("smartObjectPanel.allOn") : tr("smartObjectPanel.allOff")}
            </button>
          )}
        </div>
        {element.graph ? (
          // The filtering is a graph: one way in, in place of the list.
          <div className="flex flex-col gap-1.5">
            <p className="text-[10.5px] leading-relaxed text-[var(--text-faint)]">{tr("smartObjectPanel.thisLayersFilteringIsAGraph", { count: element.graph.nodes.length })}</p>
            {actions.onOpenGraph && <Button onClick={actions.onOpenGraph}>{tr("smartObjectPanel.openFilterGraph")}</Button>}
          </div>
        ) : filters.length === 0 ? (
          <p className="text-[10.5px] leading-relaxed text-[var(--text-faint)]">
            {tr("smartObjectPanel.noneYetFiltersAddedToA")}
          </p>
        ) : (
          <ul className="flex flex-col gap-px">
            {[...filters].reverse().map((f) => (
              <li key={f.id} className="flex items-center gap-1 rounded-[5px] pr-1 hover:bg-[var(--surface-3)]">
                <button
                  type="button"
                  aria-label={f.enabled ? tr("smartObjectPanel.turnOffSettings", { settings: filterLabel(f.settings) }) : tr("smartObjectPanel.turnOnSettings", { settings: filterLabel(f.settings) })}
                  aria-pressed={f.enabled}
                  onClick={() => actions.onToggleFilter(f.id)}
                  className="flex h-6 w-6 items-center justify-center text-[var(--text-faint)] hover:text-[var(--text)]"
                >
                  <Icon name={f.enabled ? "eye" : "eyeOff"} size={12} />
                </button>
                <button
                  type="button"
                  onClick={() => actions.onEditFilter(f.id)}
                  title={tr("smartObjectPanel.editSettings")}
                  className={`min-w-0 flex-1 truncate py-1 text-left text-[11px] ${f.enabled && allOn ? "text-[var(--text)]" : "line-through opacity-50"}`}
                >
                  {filterLabel(f.settings)}
                  <span className="ml-1.5 text-[10px] text-[var(--text-faint)]">
                    {settingsSummary(f.settings)}
                    {f.blendMode !== "normal" || f.opacity !== 100 ? ` · ${blendModeLabel(f.blendMode)} ${f.opacity} %` : ""}
                  </span>
                </button>
                <button
                  type="button"
                  aria-label={tr("smartObjectPanel.deleteSettings", { settings: filterLabel(f.settings) })}
                  onClick={() => actions.onRemoveFilter(f.id)}
                  className="flex h-6 w-6 items-center justify-center text-[var(--text-faint)] hover:text-[var(--danger)]"
                >
                  <Icon name="trash" size={11} />
                </button>
              </li>
            ))}
          </ul>
        )}
        <div role="group" aria-label={tr("smartObjectPanel.addACameraRawFilter")} className="flex flex-col gap-1">
          <span className="text-[10px] font-medium uppercase tracking-wide text-[var(--text-faint)]">{tr("common.cameraRaw")}</span>
          <div className="flex flex-wrap gap-1">
            <Button variant="ghost" onClick={() => actions.onAddFilter("cameraRaw")} title={filterDef("cameraRaw").description}>
              <Icon name="plus" size={10} /> {tr("smartObjectPanel.cameraRawFilter")}
            </Button>
            <Button variant="ghost" onClick={() => actions.onAddFilter("styleTransfer")} title={filterDef("styleTransfer").description}>
              <Icon name="plus" size={10} /> {tr("menus.styleTransfer")}
            </Button>
          </div>
        </div>
        <div role="group" aria-label={tr("smartObjectPanel.addALiquifyOrVanishingPoint")} className="flex flex-col gap-1">
          <span className="text-[10px] font-medium uppercase tracking-wide text-[var(--text-faint)]">{tr("smartObjectPanel.reshape")}</span>
          <div className="flex flex-wrap gap-1">
            <Button variant="ghost" onClick={() => actions.onAddFilter("liquify")} title={filterDef("liquify").description}>
              <Icon name="plus" size={10} /> {tr("common.liquify")}
            </Button>
            <Button variant="ghost" onClick={() => actions.onAddFilter("vanishingPoint")} title={filterDef("vanishingPoint").description}>
              <Icon name="plus" size={10} /> {tr("common.vanishingPoint")}
            </Button>
            <Button variant="ghost" onClick={() => actions.onAddFilter("puppetWarp")} title={filterDef("puppetWarp").description}>
              <Icon name="plus" size={10} /> {tr("common.puppetWarp")}
            </Button>
            <Button variant="ghost" onClick={() => actions.onAddFilter("perspectiveWarp")} title={filterDef("perspectiveWarp").description}>
              <Icon name="plus" size={10} /> {tr("common.perspectiveWarp")}
            </Button>
          </div>
        </div>
        {actions.onFilterGallery && (
          <div role="group" aria-label={tr("smartObjectPanel.addAFilterGalleryFilter")} className="flex flex-col gap-1">
            <span className="text-[10px] font-medium uppercase tracking-wide text-[var(--text-faint)]">{tr("common.filterGallery")}</span>
            <div className="flex flex-wrap gap-1">
              <Button variant="ghost" onClick={actions.onFilterGallery} title={actions.filterGalleryBlocked ?? filterDef("filterGallery").description}>
                <Icon name="plus" size={10} /> {tr("smartObjectPanel.filterGallery")}
              </Button>
            </div>
            {actions.filterGalleryBlocked && <span className="text-[10px] leading-snug text-[var(--text-faint)]">{actions.filterGalleryBlocked}</span>}
          </div>
        )}
        {FILTER_GROUPS.map(({ group, label }) => (
          <div key={group} role="group" aria-label={tr("smartObjectPanel.addALabelFilter", { label })} className="flex flex-col gap-1">
            <span className="text-[10px] font-medium uppercase tracking-wide text-[var(--text-faint)]">{label}</span>
            <div className="flex flex-wrap gap-1">
              {FILTER_DEFS.filter((d) => d.group === group).map((d) => (
                <Button key={d.kind} variant="ghost" onClick={() => actions.onAddFilter(d.kind)}>
                  <Icon name="plus" size={10} /> {d.label}
                </Button>
              ))}
            </div>
          </div>
        ))}
        {actions.onBlurGallery && (
          <div role="group" aria-label={tr("smartObjectPanel.addABlurGalleryFilter")} className="flex flex-col gap-1">
            <span className="text-[10px] font-medium uppercase tracking-wide text-[var(--text-faint)]">{tr("common.blurGallery")}</span>
            <div className="flex flex-wrap gap-1">
              {BLUR_GALLERY_TOOLS.map((t) => (
                <Button key={t.tool} variant="ghost" onClick={() => actions.onBlurGallery?.(t.tool)} title={t.description}>
                  <Icon name="plus" size={10} /> {t.label}
                </Button>
              ))}
            </div>
          </div>
        )}
      </div>
    </div>
  );
};

export default SmartObjectPanel;
