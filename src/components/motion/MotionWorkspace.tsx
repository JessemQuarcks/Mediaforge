import { useEffect, useRef, useState } from "react";
import type { ReactNode } from "react";
import type { LabelDesign } from "../../types";
import type { MenuEntry } from "../Menu";
import type { ToolId } from "../../lib/tools";
import { timecode } from "../../lib/motion/motion";
import type { MotionApi } from "../../lib/motion/useMotion";
import { track } from "../../lib/track";
import { Icon } from "../icons";
import type { IconName } from "../icons";
import { tr } from "../../i18n";
import MotionInspector from "./MotionInspector";
import MotionProject from "./MotionProject";
import type { MediaItem } from "../../lib/motion/media";
import MotionTimeline, { TimeReadout } from "./MotionTimeline";

const LAYOUT_KEY = "label-number-generator:motion-layout:v1";

interface Sizes {
  /** px */
  project: number;
  layers: number;
  timeline: number;
}
const DEFAULT_SIZES: Sizes = { project: 232, layers: 300, timeline: 280 };
const loadSizes = (): Sizes => {
  try {
    const v = JSON.parse(localStorage.getItem(LAYOUT_KEY) ?? "null") as Partial<Sizes> | null;
    const n = (x: unknown, lo: number, hi: number, d: number) => (typeof x === "number" && Number.isFinite(x) ? Math.min(hi, Math.max(lo, x)) : d);
    return { project: n(v?.project, 160, 420, DEFAULT_SIZES.project), layers: n(v?.layers, 220, 480, DEFAULT_SIZES.layers), timeline: n(v?.timeline, 120, 640, DEFAULT_SIZES.timeline) };
  } catch {
    return DEFAULT_SIZES;
  }
};

const TOOLS: { id: ToolId; icon: IconName; label: () => string }[] = [
  { id: "move", icon: "move", label: () => tr("motion.toolMove") },
  { id: "hand", icon: "hand", label: () => tr("motion.toolHand") },
  { id: "zoom", icon: "zoom", label: () => tr("motion.toolZoom") },
];

const isTyping = (target: EventTarget | null) => {
  const el = target as HTMLElement | null;
  return !!el && (/^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName) || el.isContentEditable);
};

export interface MotionWorkspaceProps {
  design: LabelDesign;
  /** The design as it looks at the playhead. */
  shown: LabelDesign;
  api: MotionApi;
  selectedIds: string[];
  onSelect: (id: string, additive: boolean) => void;
  /** The canvas, ready made: the preview. */
  preview: ReactNode;
  /** The Layers panel, ready made: the arrangement. */
  layers: ReactNode;
  compositions: LabelDesign[];
  media: MediaItem[];
  onOpenComposition: (id: string) => void;
  onNewComposition: (event: React.MouseEvent) => void;
  onImport: () => void;
  onAddMedia: (item: MediaItem) => void;
  onAddLayer: (type: "text" | "shape") => void;
  tool: ToolId;
  onTool: (tool: ToolId) => void;
  onFit: () => void;
  onExport: () => void;
  onMenu: (event: React.MouseEvent, items: MenuEntry[], label: string) => void;
  /** No dialog is open over the workspace: its keys are live. */
  keysLive: boolean;
}

/**
 * Motion mode's interface: the project on the left, the preview in the
 * middle with its transport, the layers and their motion on the right, and
 * the timeline along the bottom. The dividers between them drag.
 */
const MotionWorkspace = (p: MotionWorkspaceProps) => {
  const { api } = p;
  const { motion, clock } = api;
  const [sizes, setSizes] = useState(loadSizes);
  useEffect(() => {
    try {
      localStorage.setItem(LAYOUT_KEY, JSON.stringify(sizes));
    } catch {
      // Remembering the layout is a convenience only.
    }
  }, [sizes]);

  const resize = (e: React.PointerEvent, which: keyof Sizes, sign: 1 | -1, lo: number, hi: number) => {
    if (e.button !== 0) return;
    e.preventDefault();
    const start = sizes[which];
    const from = which === "timeline" ? e.clientY : e.clientX;
    track(
      (ev) => setSizes((s) => ({ ...s, [which]: Math.min(hi, Math.max(lo, start + sign * ((which === "timeline" ? ev.clientY : ev.clientX) - from))) })),
      () => {}
    );
  };

  // The transport's keys: Space plays and stops; Home and End; comma and full stop step a frame.
  const live = useRef({ keysLive: p.keysLive, api });
  live.current = { keysLive: p.keysLive, api };
  useEffect(() => {
    const down = (e: KeyboardEvent) => {
      const { keysLive, api: a } = live.current;
      if (!keysLive || isTyping(e.target) || e.ctrlKey || e.metaKey || e.altKey) return;
      let handled = true;
      if (e.code === "Space") {
        if (!e.repeat) a.toggle();
      } else if (e.key === "Home") {
        a.pause();
        a.seek(0);
      } else if (e.key === "End") {
        a.pause();
        a.seek(a.motion.duration);
      } else if (e.key === ",") a.step(e.shiftKey ? -10 : -1);
      else if (e.key === "." ) a.step(e.shiftKey ? 10 : 1);
      else handled = false;
      if (handled) {
        e.preventDefault();
        e.stopImmediatePropagation();
      }
    };
    // Space on a focused button would press it as the key comes up.
    const up = (e: KeyboardEvent) => {
      if (e.code === "Space" && live.current.keysLive && !isTyping(e.target)) e.preventDefault();
    };
    window.addEventListener("keydown", down, true);
    window.addEventListener("keyup", up, true);
    return () => {
      window.removeEventListener("keydown", down, true);
      window.removeEventListener("keyup", up, true);
    };
  }, []);

  const btn = "flex h-7 w-7 items-center justify-center rounded-[6px] text-[var(--text-dim)] hover:bg-[var(--surface-3)] hover:text-[var(--text)] aria-pressed:bg-[var(--accent)] aria-pressed:text-[var(--accent-text)]";
  const glyph = (g: string) => (
    <span aria-hidden="true" className="text-[11px] leading-none">
      {g}
    </span>
  );
  const divider = "shrink-0 bg-[var(--border)] hover:bg-[var(--accent)]";

  return (
    <div data-motion-workspace="" className="flex min-h-0 min-w-0 flex-1 flex-col">
      <div className="flex min-h-0 flex-1">
        <div className="shrink-0" style={{ width: sizes.project }}>
          <MotionProject
            compositions={p.compositions}
            activeId={p.design.id}
            media={p.media}
            onOpen={p.onOpenComposition}
            onNew={p.onNewComposition}
            onImport={p.onImport}
            onAddMedia={p.onAddMedia}
            onAddLayer={p.onAddLayer}
          />
        </div>
        <div role="separator" aria-orientation="vertical" aria-label={tr("motion.resizeProject")} className={`${divider} w-px cursor-col-resize px-px`} onPointerDown={(e) => resize(e, "project", 1, 160, 420)} />

        {/* ---------- preview ---------- */}
        <section aria-label={tr("motion.preview")} className="flex min-w-0 flex-1 flex-col">
          <div className="flex min-h-0 flex-1 flex-col">{p.preview}</div>
          <div role="toolbar" aria-label={tr("motion.transport")} className="flex shrink-0 items-center gap-1 border-t border-[var(--border)] bg-[var(--surface)] px-2 py-1">
            <div role="group" aria-label={tr("common.tools")} className="flex items-center gap-0.5">
              {TOOLS.map((t) => (
                <button key={t.id} type="button" aria-pressed={p.tool === t.id} aria-label={t.label()} title={t.label()} onClick={() => p.onTool(t.id)} className={btn}>
                  <Icon name={t.icon} size={13} />
                </button>
              ))}
              <button type="button" aria-label={tr("motion.fitThePreview")} title={tr("motion.fitThePreview")} onClick={p.onFit} className={btn}>
                <Icon name="fit" size={13} />
              </button>
            </div>
            <div className="mx-auto flex items-center gap-0.5">
              <button type="button" aria-label={tr("motion.goToStart")} title={tr("motion.goToStartKey")} onClick={() => (api.pause(), api.seek(0))} className={btn}>
                {glyph("⏮")}
              </button>
              <button type="button" aria-label={tr("motion.previousFrame")} title={tr("motion.previousFrameKey")} onClick={() => api.step(-1)} className={btn}>
                {glyph("◀")}
              </button>
              <button
                type="button"
                aria-label={api.playing ? tr("motion.pause") : tr("motion.play")}
                title={api.playing ? tr("motion.pauseKey") : tr("motion.playKey")}
                onClick={api.toggle}
                className="flex h-8 w-10 items-center justify-center rounded-[7px] bg-[var(--accent)] text-[var(--accent-text)] hover:brightness-110"
              >
                {api.playing ? glyph("❚❚") : <Icon name="play" size={14} />}
              </button>
              <button type="button" aria-label={tr("motion.nextFrame")} title={tr("motion.nextFrameKey")} onClick={() => api.step(1)} className={btn}>
                {glyph("▶")}
              </button>
              <button type="button" aria-label={tr("motion.goToEnd")} title={tr("motion.goToEndKey")} onClick={() => (api.pause(), api.seek(motion.duration))} className={btn}>
                {glyph("⏭")}
              </button>
              <span className="ml-2 text-[11.5px] text-[var(--text)]">
                <TimeReadout clock={clock} fps={motion.fps} className="font-semibold" />
                <span className="tabular-nums text-[var(--text-faint)]"> / {timecode(motion.duration, motion.fps)}</span>
              </span>
              <button type="button" aria-pressed={api.loop} aria-label={tr("motion.loopPlayback")} title={tr("motion.loopPlayback")} onClick={() => api.setLoop(!api.loop)} className={`${btn} ml-1`}>
                {glyph("⟳")}
              </button>
            </div>
            <button type="button" onClick={p.onExport} className="flex h-7 items-center gap-1.5 rounded-[6px] border border-[var(--border)] px-2.5 text-[11px] font-medium text-[var(--text)] hover:border-[var(--border-strong)] hover:bg-[var(--surface-3)]">
              {tr("motion.exportDots")}
            </button>
          </div>
        </section>

        <div role="separator" aria-orientation="vertical" aria-label={tr("motion.resizeLayers")} className={`${divider} w-px cursor-col-resize px-px`} onPointerDown={(e) => resize(e, "layers", -1, 220, 480)} />
        {/* ---------- layers and arrangement ---------- */}
        <section aria-label={tr("motion.layersAndArrangement")} className="flex shrink-0 flex-col bg-[var(--surface)]" style={{ width: sizes.layers }}>
          <header className="flex shrink-0 items-center border-b border-[var(--border)] px-3 py-1.5">
            <h2 className="text-[10px] font-semibold uppercase tracking-[0.07em] text-[var(--text-faint)]">{tr("motion.layersAndArrangement")}</h2>
          </header>
          <div className="min-h-[6rem] flex-1 overflow-y-auto">{p.layers}</div>
          <div className="max-h-[55%] shrink-0 overflow-y-auto border-t border-[var(--border)]">
            <MotionInspector design={p.design} shown={p.shown} api={api} selectedIds={p.selectedIds} />
          </div>
        </section>
      </div>

      <div role="separator" aria-orientation="horizontal" aria-label={tr("motion.resizeTimeline")} className={`${divider} h-px cursor-row-resize py-px`} onPointerDown={(e) => resize(e, "timeline", -1, 120, 640)} />
      <div className="shrink-0" style={{ height: sizes.timeline }}>
        <MotionTimeline design={p.design} api={api} selectedIds={p.selectedIds} onSelect={p.onSelect} onMenu={p.onMenu} />
      </div>
    </div>
  );
};

export default MotionWorkspace;
