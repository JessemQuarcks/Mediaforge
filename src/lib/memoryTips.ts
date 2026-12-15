/**
 * Recommended practices for using less memory, in the editor and on the
 * computer. Tips that match what the latest measurement found come first,
 * with the numbers; the general ones follow. Some carry a one-click action.
 */
import type { MemoryReport, Picture } from "./memory";
import { decodedBytes, formatBytes, printPixels } from "./memory";
import { tr } from "../i18n";

export type TipAction = "clearHistory" | "clearAlternatives" | "unloadModels" | "scratchSettings";

export interface Tip {
  id: string;
  /** In the editor, or on the computer around it. */
  scope: "app" | "computer";
  /** "warn": something specific is using a lot right now. */
  tone: "warn" | "suggest";
  title: string;
  detail: string;
  action?: { kind: TipAction; label: string };
}

export interface TipContext {
  /** Some scratch disk is switched on. */
  scratchOn: boolean;
  /** Every scratch disk that is switched on reported itself full. */
  scratchAllFull: boolean;
  keepRecent: number;
}

const MB = 1024 * 1024;
/** Thresholds for "this is a lot". */
const BIG_HISTORY = 50 * MB;
const BIG_ALTERNATIVES = 20 * MB;
const BIG_PICTURE = 24 * MB;
const BIG_DESIGNS = 100 * MB;

/** A picture far bigger than its printed size needs. */
const oversized = (p: Picture) => {
  if (!p.width || !p.height || p.kind === "mask") return null;
  const needW = printPixels(p.widthMm);
  const needH = printPixels(p.heightMm);
  if (decodedBytes(p) < BIG_PICTURE || p.width < needW * 2 || p.height < needH * 2) return null;
  return { needW, needH };
};

export const buildTips = (r: MemoryReport, ctx: TipContext): Tip[] => {
  const tips: Tip[] = [];
  const add = (tip: Tip) => tips.push(tip);

  /* ---------- what this measurement found ---------- */

  if (r.saved.failed) {
    add({
      id: "save-failed",
      scope: "app",
      tone: "warn",
      title: tr("memoryTips.browserStorageIsFullRecentChanges"),
      detail:
        tr("memoryTips.exportYourWorkNowFileAll"),
    });
  }

  const historyMem = r.history.inMemoryChars;
  if (historyMem >= BIG_HISTORY) {
    add({
      id: "history-big",
      scope: "app",
      tone: "warn",
      title: tr("memoryTips.undoHistoryIsHoldingHistorymemOf", { historyMem: formatBytes(historyMem) }),
      detail: ctx.scratchOn
        ? tr("memoryTips.theseAreTheKeeprecentMostRecent", { keepRecent: ctx.keepRecent })
        : tr("memoryTips.imagesYouReplacedOrDeletedStay"),
      action: { kind: "clearHistory", label: tr("memoryTips.clearUndoHistory") },
    });
  }

  if (ctx.scratchOn && ctx.scratchAllFull) {
    add({
      id: "scratch-full",
      scope: "app",
      tone: "warn",
      title: tr("memoryTips.everyScratchDiskIsFull"),
      detail: tr("memoryTips.oldUndoStepsAreStayingIn"),
      action: { kind: "scratchSettings", label: tr("memoryTips.scratchDisks") },
    });
  } else if (!ctx.scratchOn) {
    add({
      id: "scratch-off",
      scope: "app",
      tone: historyMem >= BIG_HISTORY ? "warn" : "suggest",
      title: tr("memoryTips.useAScratchDiskForUndo"),
      detail:
        tr("memoryTips.withAScratchDiskOnAll"),
      action: { kind: "scratchSettings", label: tr("memoryTips.scratchDisks") },
    });
  }

  for (const p of r.designs.pictures) {
    const over = oversized(p);
    if (!over) continue;
    add({
      id: `big-picture-${p.layerId}`,
      scope: "app",
      tone: "warn",
      title: tr("memoryTips.layernameInDesignnameIsWidthHeight", { layerName: p.layerName, designName: p.designName, width: p.width, height: p.height, p: formatBytes(decodedBytes(p)) }),
      detail: tr("memoryTips.itPrintsWidthmmHeightmmMmSo", { widthMm: Math.round(p.widthMm), heightMm: Math.round(p.heightMm), needW: over.needW, needH: over.needH }),
    });
    if (tips.filter((t) => t.id.startsWith("big-picture-")).length >= 3) break;
  }

  if (r.alternatives.chars >= BIG_ALTERNATIVES) {
    add({
      id: "alternatives",
      scope: "app",
      tone: "warn",
      title: tr("memoryTips.imagesUnusedAiResultKeptFor", { images: r.alternatives.images, chars: formatBytes(r.alternatives.chars) }),
      detail:
        tr("memoryTips.theResultsYouPickedStayOn"),
      action: { kind: "clearAlternatives", label: tr("memoryTips.clearUnusedResults") },
    });
  }

  if (r.designs.chars >= BIG_DESIGNS && r.designs.count > 1) {
    const top = r.designs.perDesign
      .slice(0, 3)
      .map((d) => `“${d.name}” (${formatBytes(d.chars)})`)
      .join(", ");
    add({
      id: "designs-big",
      scope: "app",
      tone: "warn",
      title: tr("memoryTips.yourCountProjectsTakeChars", { count: r.designs.count, chars: formatBytes(r.designs.chars) }),
      detail: tr("memoryTips.everyProjectStaysInMemoryEven", { top }),
    });
  }

  const models = r.server?.loadedModels ?? [];
  if (models.length > 0) {
    add({
      id: "models-loaded",
      scope: "app",
      tone: "warn",
      title: tr("memoryTips.countAiModelIsLoadedOn", { count: models.length }),
      detail: tr("memoryTips.modelsTheyStayInMemoryBetween", { models: models.map((m) => (m.size ? `${m.name} (${m.size})` : m.name)).join(", ") }),
      action: { kind: "unloadModels", label: tr("memoryTips.unloadModels") },
    });
  }

  const sys = r.server?.system;
  if (sys && sys.available / sys.total < 0.15) {
    add({
      id: "ram-low",
      scope: "computer",
      tone: "warn",
      title: tr("memoryTips.onlyAvailableOfTotalMemoryIs", { available: formatBytes(sys.available), total: formatBytes(sys.total) }),
      detail: tr("memoryTips.closeProgramsYouAreNotUsing"),
    });
  }

  /* ---------- general practice: in the editor ---------- */

  if (historyMem < BIG_HISTORY && r.history.undo > 0) {
    add({
      id: "history",
      scope: "app",
      tone: "suggest",
      title: tr("memoryTips.clearTheUndoHistoryAfterHeavy"),
      detail: tr("memoryTips.everyReplacedOrErasedImageStays"),
      action: { kind: "clearHistory", label: tr("memoryTips.clearUndoHistory") },
    });
  }
  add({
    id: "resize-before-placing",
    scope: "app",
    tone: "suggest",
    title: tr("memoryTips.resizePhotosBeforePlacingThem"),
    detail:
      tr("memoryTips.aLabelRarelyNeedsMoreThan"),
  });
  if (!tips.some((t) => t.id === "designs-big")) {
    add({
      id: "delete-projects",
      scope: "app",
      tone: "suggest",
      title: tr("memoryTips.keepOnlyTheProjectsYouAre"),
      detail: tr("memoryTips.allProjectsAreLoadedAtStart"),
    });
  }
  if (r.server) {
    add({
      id: "server-flags",
      scope: "app",
      tone: "suggest",
      title: tr("memoryTips.startTheAiServerWithSmaller"),
      detail: tr("memoryTips.runItWithMaxLoaded1", { maxLoaded: r.server.maxLoaded, profile: r.server.profile === "lite" ? "" : r.server.profile, isLite: r.server.profile === "lite" }),
    });
  }

  /* ---------- general practice: on the computer ---------- */

  add({
    id: "close-tabs",
    scope: "computer",
    tone: "suggest",
    title: tr("memoryTips.closeOtherBrowserTabsAndHeavy"),
    detail:
      tr("memoryTips.everyTabHasItsOwnMemory"),
  });
  add({
    id: "restart-browser",
    scope: "computer",
    tone: "suggest",
    title: tr("memoryTips.restartTheBrowserAfterLongSessions"),
    detail: tr("memoryTips.browsersDoNotAlwaysGiveMemory"),
  });
  add({
    id: "disk-space",
    scope: "computer",
    tone: "suggest",
    title: tr("memoryTips.keepFreeSpaceOnYourDrives"),
    detail:
      tr("memoryTips.theOperatingSystemSwapsToDisk"),
  });
  add({
    id: "stop-server",
    scope: "computer",
    tone: "suggest",
    title: tr("memoryTips.stopTheAiServerWhenYou"),
    detail: tr("memoryTips.pressCtrlCInItsTerminal"),
  });
  if (r.server?.gpu) {
    add({
      id: "gpu",
      scope: "computer",
      tone: "suggest",
      title: tr("memoryTips.closeOtherProgramsThatUseThe"),
      detail: tr("memoryTips.gamesVideoEditorsAndOtherAi", { total: formatBytes(r.server.gpu.total), device: r.server.gpu.device }),
    });
  }

  const rank = (t: Tip) => (t.tone === "warn" ? 0 : 1);
  return tips.map((t, i) => [t, i] as const).sort((a, b) => rank(a[0]) - rank(b[0]) || a[1] - b[1]).map(([t]) => t);
};
