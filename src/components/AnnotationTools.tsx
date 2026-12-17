import { useEffect, useRef, useState } from "react";
import type { ReactNode } from "react";
import type { Annotations, CountMarker, MeasureLine, NotePin, Unit } from "../types";
import type { ToolId } from "../lib/tools";
import { isAnnotationTool } from "../lib/tools";
import type { AnnotationRef, PointSnap, Pt } from "../lib/annotations/model";
import {
  annotationMarks,
  constrainAngle,
  MARK,
  MAX_ANNOTATIONS,
  MAX_NOTE_LENGTH,
  removeAnnotation,
  snapPoint,
} from "../lib/annotations/model";
import { newId, round } from "../lib/units";
import { track } from "../lib/track";
import { setInfoGesture } from "../lib/info/store";
import { AnnotationMarks } from "./AnnotationMarks";
import { tr } from "../i18n";

/** The working overlay on the canvas: what there is, and what changing it does. */
export interface CanvasAnnotations {
  data: Annotations;
  /** View ▸ Annotations. */
  show: boolean;
  /** The annotation picked with its tool, if any. */
  selected: AnnotationRef | null;
  onSelect: (ref: AnnotationRef | null) => void;
  /** Replace the design's annotations, as one undo step called `label`. */
  onChange: (next: Annotations, key: string, label: string) => void;
  /** Right-click on an annotation. */
  onMenu: (event: React.MouseEvent, ref: AnnotationRef) => void;
}

/** Pointer travel, screen px, before a press becomes a drag. */
const DRAG_THRESHOLD_PX = 3;

type MeasurePoint = "a" | "b" | "c";

/** A note open for reading and editing. `fresh`: just dropped, not on the design yet. */
interface NoteEdit {
  id: string;
  x: number;
  y: number;
  text: string;
  fresh: boolean;
}

const isTyping = (target: EventTarget | null) => {
  const el = target as HTMLElement | null;
  return !!el && (/^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName) || el.isContentEditable);
};

/**
 * The Measure, Count and Note tools, and the overlay they draw on. Nothing
 * here touches the label: annotations sit above it, in screen pixels, so
 * they keep their size at any zoom.
 */
export const useAnnotationTools = ({
  tool,
  annotations,
  unit,
  hidden,
  pointToMm,
  snap,
}: {
  tool: ToolId;
  annotations: CanvasAnnotations | undefined;
  unit: Unit;
  /** Something else owns the canvas (cropping it): draw nothing. */
  hidden: boolean;
  pointToMm: (clientX: number, clientY: number) => Pt;
  /** What a measurement's points snap to right now. */
  snap: () => PointSnap | null;
}) => {
  /** A measurement being drawn or reshaped: shown in place of the stored one with its id. */
  const [draft, setDraft] = useState<MeasureLine | null>(null);
  /** A marker or pin being dragged. */
  const [moving, setMoving] = useState<{ kind: "count" | "note"; id: string; x: number; y: number } | null>(null);
  const [noteEdit, setNoteEdit] = useState<NoteEdit | null>(null);
  /** The open note as of now, for handlers that run before the next render (blur after a click). */
  const noteRef = useRef<NoteEdit | null>(null);

  const latest = useRef(annotations);
  latest.current = annotations;

  // The Info panel reads a measurement while it is still being dragged.
  useEffect(() => {
    setInfoGesture("measure", draft ? { kind: "line", tool: "measure", a: draft.a, b: draft.b, ...(draft.c ? { c: draft.c } : {}) } : null);
    return () => setInfoGesture("measure", null);
  }, [draft]);
  const active = isAnnotationTool(tool) && !!annotations && !hidden;

  const snapped = (e: { clientX: number; clientY: number; ctrlKey: boolean; metaKey: boolean }) =>
    // Ctrl / Cmd held: exactly where the pointer is.
    snapPoint(pointToMm(e.clientX, e.clientY), e.ctrlKey || e.metaKey ? null : snap());
  const free = (e: { clientX: number; clientY: number }) => {
    const p = pointToMm(e.clientX, e.clientY);
    return { x: round(p.x, 2), y: round(p.y, 2) };
  };
  const travelled = (e: { clientX: number; clientY: number }, from: { clientX: number; clientY: number }) =>
    Math.hypot(e.clientX - from.clientX, e.clientY - from.clientY) >= DRAG_THRESHOLD_PX;

  const change = (update: (a: Annotations) => Annotations, key: string, label: string) => {
    const a = latest.current;
    if (a) a.onChange(update(a.data), `${key}:${Date.now()}`, label);
  };
  const full = (a: Annotations) => a.measures.length + a.counts.length + a.notes.length >= MAX_ANNOTATIONS;

  /* ---------- notes ---------- */

  const openNote = (note: NoteEdit | null) => {
    noteRef.current = note;
    setNoteEdit(note);
  };

  /** Close the open note, keeping what was typed. A note left empty is removed. */
  const closeNote = (discard = false) => {
    const note = noteRef.current;
    if (!note) return;
    openNote(null);
    const text = note.text.trim().slice(0, MAX_NOTE_LENGTH);
    if (note.fresh) {
      if (text && !discard) change((a) => ({ ...a, notes: [...a.notes, { id: note.id, x: note.x, y: note.y, text }] }), "note-add", tr("annotationTools.addNote"));
      return;
    }
    const stored = latest.current?.data.notes.find((n) => n.id === note.id);
    if (!stored) return;
    if (discard || !text) change((a) => removeAnnotation(a, { kind: "note", id: note.id }), "note-remove", tr("annotationTools.deleteNote"));
    else if (text !== stored.text) change((a) => ({ ...a, notes: a.notes.map((n) => (n.id === note.id ? { ...n, text } : n)) }), "note-edit", tr("annotationTools.editNote"));
  };

  // Leaving for a tool that cannot open notes, or hiding the overlay, closes the note (and keeps it).
  const canReadNotes = !!annotations?.show && !hidden && (tool === "note" || tool === "move");
  useEffect(() => {
    if (!canReadNotes) closeNote();
    // eslint-disable-next-line react-hooks/exhaustive-deps -- closeNote reads refs only
  }, [canReadNotes]);

  const pressNote = (event: React.PointerEvent, note: NotePin) => {
    if (event.button !== 0) return;
    event.stopPropagation();
    event.preventDefault();
    closeNote();
    latest.current?.onSelect({ kind: "note", id: note.id });
    let at: Pt | null = null;
    track(
      (e) => {
        if (!at && !travelled(e, event)) return;
        at = free(e);
        setMoving({ kind: "note", id: note.id, ...at });
      },
      () => {
        setMoving(null);
        const to = at;
        if (to) change((a) => ({ ...a, notes: a.notes.map((n) => (n.id === note.id ? { ...n, ...to } : n)) }), "note-move", tr("annotationTools.moveNote"));
        // A click, not a drag: open it.
        else openNote({ ...note, fresh: false });
      }
    );
  };

  /* ---------- count ---------- */

  const dragMarker = (event: React.PointerEvent, marker: CountMarker, fresh: boolean) => {
    let at: Pt | null = null;
    if (fresh) setMoving({ kind: "count", id: marker.id, x: marker.x, y: marker.y });
    track(
      (e) => {
        if (!at && !travelled(e, event)) return;
        at = free(e);
        setMoving({ kind: "count", id: marker.id, ...at });
      },
      () => {
        setMoving(null);
        const placed = { ...marker, ...(at ?? {}) };
        if (fresh) change((a) => ({ ...a, counts: [...a.counts, placed] }), "count-add", tr("annotationTools.addCountMarker"));
        else if (at) change((a) => ({ ...a, counts: a.counts.map((c) => (c.id === marker.id ? placed : c)) }), "count-move", tr("annotationTools.moveCountMarker"));
        latest.current?.onSelect({ kind: "count", id: marker.id });
      }
    );
  };

  const pressMarker = (event: React.PointerEvent, marker: CountMarker) => {
    if (event.button !== 0) return;
    event.stopPropagation();
    event.preventDefault();
    // Alt-click takes a marker off; the rest renumber.
    if (event.altKey) {
      change((a) => removeAnnotation(a, { kind: "count", id: marker.id }), "count-remove", tr("annotationTools.removeCountMarker"));
      return;
    }
    dragMarker(event, marker, false);
  };

  /* ---------- measure ---------- */

  /** Drag one point of `line`; `anchor` is what Shift keeps it at 45° steps from. */
  const dragPoint = (event: React.PointerEvent, line: MeasureLine, which: MeasurePoint, fresh: boolean) => {
    const anchor = which === "a" ? line.b : line.a;
    let next: MeasureLine | null = null;
    if (fresh) setDraft(line);
    track(
      (e) => {
        if (!next && !travelled(e, event)) return;
        const p = e.shiftKey ? constrainAngle(anchor, pointToMm(e.clientX, e.clientY)) : snapped(e);
        next = { ...line, [which]: p };
        setDraft(next);
      },
      () => {
        setDraft(null);
        const made = next;
        if (!made) {
          // A click that drew nothing: with a new line, that lets go of the current one.
          if (fresh) latest.current?.onSelect(null);
          return;
        }
        if (fresh) change((a) => ({ ...a, measures: [...a.measures, made] }), "measure-add", tr("annotationTools.measure"));
        else change((a) => ({ ...a, measures: a.measures.map((m) => (m.id === made.id ? made : m)) }), "measure-edit", which === "c" && !line.c ? tr("annotationTools.measureAngle") : tr("annotationTools.moveMeasurement"));
        latest.current?.onSelect({ kind: "measure", id: made.id });
      }
    );
  };

  const pressPoint = (event: React.PointerEvent, line: MeasureLine, which: MeasurePoint) => {
    if (event.button !== 0) return;
    event.stopPropagation();
    event.preventDefault();
    latest.current?.onSelect({ kind: "measure", id: line.id });
    // Alt-drag off an end: a second segment from it, for the angle between the two.
    if (event.altKey && which !== "c") {
      const from = which === "a" ? line : { ...line, a: line.b, b: line.a };
      const { c: _old, ...base } = from;
      void _old;
      dragPoint(event, base, "c", false);
      return;
    }
    dragPoint(event, line, which, false);
  };

  const pressLine = (event: React.PointerEvent, line: MeasureLine) => {
    if (event.button !== 0) return;
    event.stopPropagation();
    event.preventDefault();
    latest.current?.onSelect({ kind: "measure", id: line.id });
    const start = pointToMm(event.clientX, event.clientY);
    let next: MeasureLine | null = null;
    track(
      (e) => {
        if (!next && !travelled(e, event)) return;
        const p = pointToMm(e.clientX, e.clientY);
        const shift = (q: Pt) => ({ x: round(q.x + p.x - start.x, 3), y: round(q.y + p.y - start.y, 3) });
        next = { ...line, a: shift(line.a), b: shift(line.b), ...(line.c ? { c: shift(line.c) } : {}) };
        setDraft(next);
      },
      () => {
        setDraft(null);
        const made = next;
        if (made) change((a) => ({ ...a, measures: a.measures.map((m) => (m.id === made.id ? made : m)) }), "measure-move", tr("annotationTools.moveMeasurement"));
      }
    );
  };

  /* ---------- presses on the canvas itself ---------- */

  /** A press on empty canvas (or through a layer). True when a tool here took it. */
  const onPointerDown = (event: React.PointerEvent): boolean => {
    const a = latest.current;
    if (!active || !a) return false;
    event.preventDefault();
    // A click away from an open note closes it, and does nothing else.
    if (noteRef.current) {
      closeNote();
      return true;
    }
    if (full(a.data)) return true;
    if (tool === "measure") {
      const at = snapped(event);
      dragPoint(event, { id: newId(), a: at, b: at }, "b", true);
    } else if (tool === "count") {
      dragMarker(event, { id: newId(), ...free(event) }, true);
    } else {
      a.onSelect(null);
      openNote({ id: newId(), ...free(event), text: "", fresh: true });
    }
    return true;
  };

  // Delete removes the picked annotation and Esc lets go of it. In the capture
  // phase, so Delete here never also deletes the selected layers.
  const selected = annotations?.selected ?? null;
  useEffect(() => {
    if (!active || !selected) return;
    const onKey = (event: KeyboardEvent) => {
      const a = latest.current;
      if (!a || !a.selected || isTyping(event.target) || event.ctrlKey || event.metaKey || event.altKey) return;
      if ((event.target as HTMLElement | null)?.closest?.('[role="dialog"], [role="menu"]')) return;
      if (event.key === "Delete" || event.key === "Backspace") {
        const ref = a.selected;
        a.onSelect(null);
        a.onChange(removeAnnotation(a.data, ref), `annotation-remove:${Date.now()}`, ref.kind === "measure" ? tr("annotationTools.deleteMeasurement") : ref.kind === "count" ? tr("annotationTools.removeCountMarker") : tr("annotationTools.deleteNote"));
      } else if (event.key === "Escape") a.onSelect(null);
      else return;
      event.preventDefault();
      event.stopImmediatePropagation();
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [active, selected]);

  /* ---------- drawing ---------- */

  const overlay = (px: (mm: number) => number): ReactNode => {
    if (!annotations || !annotations.show || hidden) return null;
    const { data } = annotations;
    // What is on screen: the design's annotations, with whatever is mid-gesture in place.
    const measures = draft ? (data.measures.some((m) => m.id === draft.id) ? data.measures.map((m) => (m.id === draft.id ? draft : m)) : [...data.measures, draft]) : data.measures;
    const place = <T extends { id: string; x: number; y: number }>(kind: "count" | "note", list: T[]): T[] =>
      moving?.kind === kind ? list.map((x) => (x.id === moving.id ? { ...x, x: moving.x, y: moving.y } : x)) : list;
    let counts = place("count", data.counts);
    if (moving?.kind === "count" && !counts.some((c) => c.id === moving.id)) counts = [...counts, { id: moving.id, x: moving.x, y: moving.y }];
    let notes = place("note", data.notes);
    if (noteEdit?.fresh) notes = [...notes, { id: noteEdit.id, x: noteEdit.x, y: noteEdit.y, text: noteEdit.text }];
    const shown: Annotations = { measures, counts, notes };
    const isSelected = (kind: AnnotationRef["kind"], id: string) => selected?.kind === kind && selected.id === id;
    const menu = (ref: AnnotationRef) => (e: React.MouseEvent) => {
      e.preventDefault();
      e.stopPropagation();
      annotations.onMenu(e, ref);
    };
    const measuring = tool === "measure";
    const counting = tool === "count";
    const reading = tool === "note" || tool === "move";
    const ring = { fill: "none", stroke: "var(--accent)", strokeWidth: 2 };

    return (
      <>
        <svg data-annotations="" className="pointer-events-none absolute left-0 top-0 overflow-visible" width="1" height="1">
          <AnnotationMarks marks={annotationMarks(shown, unit)} k={px(1)} s={1} />

          {measures.map((m) => {
            const picked = isSelected("measure", m.id);
            if (!measuring && !picked) return null;
            const points: [MeasurePoint, Pt][] = [["a", m.a], ["b", m.b], ...(m.c ? [["c", m.c] as [MeasurePoint, Pt]] : [])];
            return (
              <g key={m.id} data-measure={m.id} onContextMenu={measuring ? menu({ kind: "measure", id: m.id }) : undefined}>
                {measuring &&
                  [m.b, ...(m.c ? [m.c] : [])].map((end, i) => (
                    <line
                      key={i}
                      x1={px(m.a.x)}
                      y1={px(m.a.y)}
                      x2={px(end.x)}
                      y2={px(end.y)}
                      stroke="transparent"
                      strokeWidth={11}
                      pointerEvents="stroke"
                      style={{ cursor: "move" }}
                      onPointerDown={(e) => pressLine(e, m)}
                    />
                  ))}
                {points.map(([which, p]) => (
                  <circle
                    key={which}
                    role={measuring ? "button" : undefined}
                    aria-label={measuring ? tr("annotationTools.measurementPointWhich", { which: which.toUpperCase() }) : undefined}
                    cx={px(p.x)}
                    cy={px(p.y)}
                    r={picked ? 4.5 : 7}
                    fill={picked ? "#fff" : "transparent"}
                    stroke={picked ? "var(--accent)" : "none"}
                    strokeWidth={1.5}
                    pointerEvents={measuring ? "all" : "none"}
                    style={{ cursor: "crosshair" }}
                    onPointerDown={(e) => pressPoint(e, m, which)}
                  >
                    {measuring && <title>{m.c ? tr("annotationTools.dragToMoveThisPoint") : tr("annotationTools.dragToMoveThisEndAlt")}</title>}
                  </circle>
                ))}
              </g>
            );
          })}

          {counts.map((c, i) => (
            <g key={c.id}>
              {counting && isSelected("count", c.id) && <circle cx={px(c.x)} cy={px(c.y)} r={MARK.count + 3} {...ring} />}
              {counting && (
                <circle
                  role="button"
                  aria-label={tr("annotationTools.countMarkerI", { i: i + 1 })}
                  cx={px(c.x)}
                  cy={px(c.y)}
                  r={MARK.count + 1}
                  fill="transparent"
                  pointerEvents="all"
                  style={{ cursor: "move" }}
                  onPointerDown={(e) => pressMarker(e, c)}
                  onContextMenu={menu({ kind: "count", id: c.id })}
                >
                  <title>{tr("annotationTools.dragToMoveAltClickRemove")}</title>
                </circle>
              )}
            </g>
          ))}

          {notes.map((n) => {
            const open = noteEdit?.id === n.id;
            const h = MARK.note + 1;
            return (
              <g key={n.id}>
                {reading && (open || isSelected("note", n.id)) && (
                  <rect x={px(n.x) - h - 2} y={px(n.y) - h - 2} width={(h + 2) * 2} height={(h + 2) * 2} {...ring} />
                )}
                {reading && !(open && noteEdit?.fresh) && (
                  <rect
                    role="button"
                    aria-label={tr("annotationTools.noteText", { text: n.text })}
                    x={px(n.x) - h}
                    y={px(n.y) - h}
                    width={h * 2}
                    height={h * 2}
                    fill="transparent"
                    pointerEvents="all"
                    style={{ cursor: "pointer" }}
                    onPointerDown={(e) => pressNote(e, n)}
                    onContextMenu={menu({ kind: "note", id: n.id })}
                  >
                    <title>{n.text}</title>
                  </rect>
                )}
              </g>
            );
          })}
        </svg>

        {noteEdit && (
          <div
            role="group"
            aria-label={tr("annotationTools.note")}
            className="pointer-events-auto absolute z-10 flex w-56 cursor-default flex-col gap-1.5 rounded-[var(--radius)] border border-[var(--border-strong)] bg-[var(--surface)] p-2 shadow-xl"
            style={{ left: px(noteEdit.x) + MARK.note + 8, top: px(noteEdit.y) - MARK.note }}
            onPointerDown={(e) => e.stopPropagation()}
            onContextMenu={(e) => e.stopPropagation()}
            onBlur={(e) => {
              // Focus gone anywhere outside the note: keep what was typed and close.
              if (!e.currentTarget.contains(e.relatedTarget as Node | null)) closeNote();
            }}
          >
            <textarea
              aria-label={tr("annotationTools.noteText2")}
              autoFocus
              rows={4}
              maxLength={MAX_NOTE_LENGTH}
              placeholder={tr("annotationTools.typeANote")}
              className="w-full resize-y rounded-[5px] border border-[var(--border)] bg-[var(--surface-2)] px-1.5 py-1 text-xs text-[var(--text)] outline-none focus:border-[var(--accent)]"
              value={noteEdit.text}
              onChange={(e) => openNote({ ...noteEdit, text: e.target.value })}
              onKeyDown={(e) => {
                if (e.key === "Escape" || (e.key === "Enter" && (e.ctrlKey || e.metaKey))) {
                  e.preventDefault();
                  e.stopPropagation();
                  closeNote();
                }
              }}
            />
            <div className="flex items-center justify-between gap-2">
              <button
                type="button"
                className="rounded-[5px] px-1.5 py-0.5 text-[11px] font-medium text-[var(--danger)] hover:bg-[var(--surface-3)]"
                onClick={() => closeNote(true)}
              >
                {tr("annotationTools.deleteNote2")}
              </button>
              <button
                type="button"
                title={tr("annotationTools.keepTheNoteAndCloseEsc")}
                className="rounded-[5px] bg-[var(--accent)] px-2 py-0.5 text-[11px] font-medium text-[var(--accent-text)]"
                onClick={() => closeNote()}
              >
                {tr("common.done")}
              </button>
            </div>
          </div>
        )}
      </>
    );
  };

  return { active, onPointerDown, overlay };
};
