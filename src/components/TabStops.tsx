import { useRef, useState } from "react";
import type { TabAlign, TabStop } from "../types";
import { MAX_TABS, TYPE_LIMITS, normalizeTabs } from "../lib/typography";
import { DEFAULT_TAB } from "../lib/type/tabs";
import { Button, NumberInput, SegmentedControl, TextInput } from "./controls";
import { tr } from "../i18n";

/** How each kind of stop is drawn on the ruler, as InDesign's tab ruler marks them. */
const MARK: Record<TabAlign, string> = {
  left: "M0 0v6h4",
  center: "M0 0v6 M-3 6h6",
  right: "M0 0v6h-4",
  decimal: "M0 0v6h-3 M2 4.5v.1",
};

const ALIGN_OPTIONS = (): { label: string; value: TabAlign; title: string }[] => [
  { label: tr("tabStops.left"), value: "left", title: tr("tabStops.leftHint") },
  { label: tr("tabStops.centre"), value: "center", title: tr("tabStops.centreHint") },
  { label: tr("tabStops.right"), value: "right", title: tr("tabStops.rightHint") },
  { label: tr("tabStops.decimal"), value: "decimal", title: tr("tabStops.decimalHint") },
];

const LEADERS = [".", "·", "-", "_"];

const round = (n: number) => Math.round(n * 2) / 2;

/**
 * A paragraph's tab stops: a ruler across the text box to click a stop onto
 * and drag stops along, and the chosen stop's settings — where it is, what
 * lines up on it, and the leader that fills the space before it.
 */
const TabStops = ({ tabs, boxWidth, onChange }: { tabs: TabStop[]; /** The text box's width, pt: how long the ruler is. */ boxWidth?: number; onChange: (tabs: TabStop[]) => void }) => {
  const [selected, setSelected] = useState<number | null>(tabs.length ? 0 : null);
  const svg = useRef<SVGSVGElement>(null);
  const drag = useRef<{ index: number; moved: boolean } | null>(null);
  const last = tabs.length ? tabs[tabs.length - 1].position : 0;
  // The whole box, and room to set a stop just past what is there.
  const span = Math.max(boxWidth && boxWidth > 0 ? boxWidth : DEFAULT_TAB * 6, last + DEFAULT_TAB);
  const at = selected !== null && selected < tabs.length ? selected : null;
  const stop = at !== null ? tabs[at] : null;

  const commit = (next: TabStop[], keep?: TabStop) => {
    const clean = normalizeTabs(next);
    onChange(clean);
    if (keep) {
      const i = clean.findIndex((t) => Math.abs(t.position - keep.position) < 0.01);
      setSelected(i >= 0 ? i : null);
    }
  };

  const positionAt = (clientX: number) => {
    const r = svg.current?.getBoundingClientRect();
    if (!r || r.width <= 0) return 0;
    return round(Math.min(Math.max(((clientX - r.left) / r.width) * span, 0), TYPE_LIMITS.tabPosition[1]));
  };

  const patch = (change: Partial<TabStop>) => {
    if (at === null || !stop) return;
    const next = { ...stop, ...change };
    if (next.align !== "decimal") delete next.decimal;
    if (!next.leader) delete next.leader;
    commit(tabs.map((t, i) => (i === at ? next : t)), next);
  };

  const add = (position: number, align: TabAlign = stop?.align ?? "left") => {
    if (tabs.length >= MAX_TABS) return;
    const fresh: TabStop = { position, align };
    commit([...tabs.filter((t) => Math.abs(t.position - position) > 0.01), fresh], fresh);
  };

  const ticks = Array.from({ length: Math.floor(span / 9) + 1 }, (_, i) => i * 9);

  return (
    <div className="flex flex-col gap-2" data-testid="tab-stops">
      <svg
        ref={svg}
        role="img"
        aria-label={tr("tabStops.ruler", { count: tabs.length })}
        viewBox={`0 0 ${span} 16`}
        preserveAspectRatio="none"
        className="h-7 w-full cursor-copy rounded-[4px] border border-[var(--border)] bg-[var(--surface-2)] touch-none"
        onPointerDown={(e) => {
          if ((e.target as Element).closest("[data-stop]")) return;
          add(positionAt(e.clientX));
        }}
        onPointerMove={(e) => {
          const d = drag.current;
          if (!d) return;
          d.moved = true;
          const position = positionAt(e.clientX);
          commit(tabs.map((t, i) => (i === d.index ? { ...t, position } : t)), { ...tabs[d.index], position });
          drag.current = { index: tabs.findIndex((t) => Math.abs(t.position - position) < 0.01), moved: true };
          if (drag.current.index < 0) drag.current = null;
        }}
        onPointerUp={() => {
          drag.current = null;
        }}
      >
        {ticks.map((x) => (
          <line key={x} x1={x} x2={x} y1={x % DEFAULT_TAB === 0 ? 0 : x % 18 === 0 ? 3 : 5} y2={7} stroke="var(--border-strong)" strokeWidth={span / 400} vectorEffect="non-scaling-stroke" />
        ))}
        {tabs.map((t, i) => (
          <g
            key={`${t.position}-${i}`}
            data-stop=""
            transform={`translate(${t.position} 8)`}
            className="cursor-ew-resize"
            onPointerDown={(e) => {
              e.stopPropagation();
              setSelected(i);
              drag.current = { index: i, moved: false };
              svg.current?.setPointerCapture?.(e.pointerId);
            }}
          >
            {/* A wider target than the mark itself. */}
            <rect x={-span / 60} y={-8} width={span / 30} height={16} fill="transparent" />
            <path
              d={MARK[t.align]}
              transform={`scale(${span / 200} 1)`}
              fill="none"
              stroke={i === at ? "var(--accent)" : "var(--text)"}
              strokeWidth={1.4}
              vectorEffect="non-scaling-stroke"
            />
          </g>
        ))}
      </svg>
      <p className="text-[10px] leading-snug text-[var(--text-faint)]">{tr("tabStops.rulerHint")}</p>

      {stop ? (
        <div className="flex flex-col gap-2 rounded-[var(--radius)] border border-[var(--border)] p-2" data-testid="tab-stop">
          <div className="grid grid-cols-2 gap-2">
            <NumberInput
              label={tr("tabStops.position")}
              suffix="pt"
              value={stop.position}
              min={0}
              max={TYPE_LIMITS.tabPosition[1]}
              step={0.5}
              allowMin
              onChange={(position) => patch({ position })}
            />
            <TextInput label={tr("tabStops.leader")} value={stop.leader ?? ""} placeholder={tr("tabStops.noLeader")} onChange={(leader) => patch({ leader: [...leader].slice(0, 2).join("") })} />
          </div>
          <SegmentedControl label={tr("tabStops.alignOn")} value={stop.align} options={ALIGN_OPTIONS()} onChange={(align) => patch({ align })} />
          <div className="flex flex-wrap items-center gap-1 text-[10px] text-[var(--text-faint)]">
            <span>{tr("tabStops.leaders")}</span>
            {LEADERS.map((l) => (
              <button
                key={l}
                type="button"
                aria-pressed={stop.leader === l}
                className={`rounded px-1.5 py-0.5 font-mono ${stop.leader === l ? "bg-[var(--accent)] text-[var(--accent-text)]" : "bg-[var(--surface-3)] text-[var(--text)]"}`}
                onClick={() => patch({ leader: stop.leader === l ? "" : l })}
                title={tr("tabStops.leaderOf", { leader: l })}
                aria-label={tr("tabStops.leaderOf", { leader: l })}
              >
                {l.repeat(3)}
              </button>
            ))}
          </div>
          {stop.align === "decimal" && (
            <TextInput label={tr("tabStops.alignOnCharacter")} value={stop.decimal ?? "."} onChange={(decimal) => patch({ decimal: [...decimal].slice(-1).join("") || "." })} />
          )}
          <div className="flex justify-between gap-2">
            <Button
              onClick={() => {
                commit(tabs.filter((_, i) => i !== at));
                setSelected(null);
              }}
            >
              {tr("tabStops.removeStop")}
            </Button>
            <Button
              onClick={() => {
                // Copies of this stop every as-far-again, to the box's edge: InDesign's "Repeat tab".
                if (at === null) return;
                const prev = at > 0 ? tabs[at - 1].position : 0;
                const step = stop.position - prev;
                if (step <= 0) return;
                const more: TabStop[] = [];
                for (let x = stop.position + step; x <= span + 0.01 && tabs.length + more.length < MAX_TABS; x += step) more.push({ ...stop, position: round(x) });
                commit([...tabs, ...more], stop);
              }}
              title={tr("tabStops.repeatHint")}
            >
              {tr("tabStops.repeat")}
            </Button>
          </div>
        </div>
      ) : null}
      <div className="flex gap-2">
        <Button disabled={tabs.length >= MAX_TABS} onClick={() => add(round(Math.min(last + DEFAULT_TAB, TYPE_LIMITS.tabPosition[1])), "left")}>
          {tr("tabStops.addStop")}
        </Button>
        {tabs.length > 0 && (
          <Button
            onClick={() => {
              commit([]);
              setSelected(null);
            }}
          >
            {tr("tabStops.clearAll")}
          </Button>
        )}
      </div>
    </div>
  );
};

export default TabStops;
