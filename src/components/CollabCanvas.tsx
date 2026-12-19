import { useEffect, useMemo, useRef, useState } from "react";
import type { KeyboardEvent as ReactKeyboardEvent, PointerEvent as ReactPointerEvent } from "react";
import type { LabelDesign } from "../types";
import type { CollabSession } from "../lib/collab/session";
import { FLASH_MS } from "../lib/collab/session";
import type { CommentAnchor, CommentThread, PublicUser, Role } from "../lib/collab/protocol";
import { MAX_COMMENT } from "../lib/collab/protocol";
import { useStore } from "../lib/collab/useCollab";
import { Avatar } from "./Collab";
import { ago, anchorPoint } from "../lib/collab/present";
import { Button } from "./controls";
import { tr } from "../i18n";

/** Keep a pointer press on collaboration controls from reaching the canvas under them (where it would start a tool). */
const keep = { onPointerDown: (e: ReactPointerEvent) => e.stopPropagation(), onDoubleClick: (e: React.MouseEvent) => e.stopPropagation() };

/* ------------------------------------------------------------------ other people */

/**
 * Everyone else working on this design: their pointer with their name, an
 * outline round the layers they have selected, and a brief outline round
 * layers they just changed — each in their colour.
 */
export const RemoteLayer = ({ session, design, px, me }: { session: CollabSession; design: LabelDesign; px: (mm: number) => number; me: string | null }) => {
  const peers = useStore(session.peers, []);
  const flashes = useStore(session.flashes, new Map());
  const [now, setNow] = useState(() => Date.now());
  // Marks fade: look again once the newest has had its time.
  useEffect(() => {
    if (flashes.size === 0) return;
    const newest = Math.max(...[...flashes.values()].map((f) => f.at));
    const t = window.setTimeout(() => setNow(Date.now()), Math.max(50, newest + FLASH_MS - Date.now()));
    return () => window.clearTimeout(t);
  }, [flashes, now]);
  const here = peers.filter((p) => p.presence.designId === design.id && p.user.id !== me);
  const byId = useMemo(() => new Map(design.elements.map((e) => [e.id, e])), [design.elements]);

  const outline = (id: string, user: PublicUser, key: string, label: boolean, fade = false) => {
    const el = byId.get(id);
    if (!el) return null;
    return (
      <div
        key={key}
        aria-hidden="true"
        data-remote-outline={user.id}
        className="pointer-events-none absolute"
        style={{
          left: px(el.x),
          top: px(el.y),
          width: px(el.width),
          height: px(el.height),
          transform: el.rotation ? `rotate(${el.rotation}deg)` : undefined,
          outlineWidth: fade ? 2 : 1.5,
          outlineStyle: "solid",
          outlineColor: user.color,
          outlineOffset: 1,
          opacity: fade ? 0.85 : 1,
          transition: "opacity 600ms",
        }}
      >
        {label && (
          <span className="absolute -top-[17px] left-[-2px] whitespace-nowrap rounded-[3px] px-1 text-[10px] font-medium leading-[15px] text-white" style={{ background: user.color }}>
            {user.name}
          </span>
        )}
      </div>
    );
  };

  return (
    <div aria-hidden="true" className="pointer-events-none absolute inset-0 overflow-visible" data-remote-layer="">
      {[...flashes.entries()].filter(([, f]) => now - f.at < FLASH_MS).map(([id, f]) => outline(id, { id: "flash", name: "", color: f.color }, `flash-${id}-${f.at}`, false, true))}
      {here.flatMap((p) => p.presence.selection.map((id, i) => outline(id, p.user, `${p.clientId}-${id}`, i === 0)))}
      {here.map((p) =>
        p.presence.cursor ? (
          <div
            key={p.clientId}
            data-remote-cursor={p.user.name}
            className="pointer-events-none absolute left-0 top-0"
            style={{ transform: `translate(${px(p.presence.cursor.x)}px, ${px(p.presence.cursor.y)}px)`, transition: "transform 90ms linear", zIndex: 30 }}
          >
            <svg width="18" height="18" viewBox="0 0 18 18" style={{ display: "block", filter: "drop-shadow(0 1px 1.5px rgba(0,0,0,0.35))" }}>
              <path d="M2 1.5 L2 15 L5.8 11.4 L8.6 17 L11 15.9 L8.3 10.4 L13.6 10.4 Z" fill={p.user.color} stroke="#ffffff" strokeWidth="1.3" strokeLinejoin="round" />
            </svg>
            <span className="absolute left-[14px] top-[14px] whitespace-nowrap rounded-[4px] px-1.5 py-px text-[10.5px] font-semibold text-white shadow" style={{ background: p.user.color }}>
              {p.user.name}
              {p.presence.tool === "comment" && <span className="font-normal opacity-85"> · {tr("collab.canvas.commenting")}</span>}
            </span>
          </div>
        ) : null
      )}
    </div>
  );
};

/* ------------------------------------------------------------------ comments */

export interface CommentDraft {
  anchor: CommentAnchor;
}

const Composer = ({ placeholder, initial = "", busyLabel, submitLabel, onSubmit, onCancel, autoFocus = true }: { placeholder: string; initial?: string; busyLabel: string; submitLabel: string; onSubmit: (body: string) => Promise<void>; onCancel?: () => void; autoFocus?: boolean }) => {
  const [body, setBody] = useState(initial);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const submit = async () => {
    if (!body.trim() || busy) return;
    setBusy(true);
    setError(null);
    try {
      await onSubmit(body);
      setBody("");
    } catch {
      setError(tr("collab.canvas.couldntSend"));
    } finally {
      setBusy(false);
    }
  };
  const onKeyDown = (e: ReactKeyboardEvent) => {
    // Typed text is the comment's: the editor's shortcuts don't hear it.
    e.stopPropagation();
    if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) {
      e.preventDefault();
      void submit();
    }
    if (e.key === "Escape") onCancel?.();
  };
  return (
    <div className="flex flex-col gap-1.5">
      <textarea
        autoFocus={autoFocus}
        aria-label={placeholder}
        placeholder={placeholder}
        rows={2}
        maxLength={MAX_COMMENT}
        value={body}
        onChange={(e) => setBody(e.target.value)}
        onKeyDown={onKeyDown}
        className="ui-field w-full resize-y rounded-[var(--radius)] border border-[var(--border)] bg-[var(--surface-2)] px-2 py-1.5 text-[11.5px] leading-snug text-[var(--text)] focus:border-[var(--accent)] focus:outline-none"
      />
      {error && (
        <p role="alert" className="text-[10.5px] text-[var(--danger)]">
          {error}
        </p>
      )}
      <div className="flex items-center justify-end gap-1.5">
        <span className="mr-auto text-[10px] text-[var(--text-faint)]">{tr("collab.canvas.ctrlEnterToSend")}</span>
        {onCancel && <Button onClick={onCancel}>{tr("common.cancel")}</Button>}
        <Button variant="primary" disabled={!body.trim() || busy} onClick={() => void submit()}>
          {busy ? busyLabel : submitLabel}
        </Button>
      </div>
    </div>
  );
};

const Thread = ({ session, thread, number, me, role, onClose }: { session: CollabSession; thread: CommentThread; number: number; me: string | null; role: Role | null; onClose: () => void }) => {
  const [editing, setEditing] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const list = useRef<HTMLDivElement>(null);
  // The newest message in view.
  useEffect(() => {
    if (list.current) list.current.scrollTop = list.current.scrollHeight;
  }, [thread.messages.length]);
  const act = async (fn: () => Promise<unknown>) => {
    setError(null);
    try {
      await fn();
    } catch {
      setError(tr("collab.canvas.couldntSend"));
    }
  };
  const owner = role === "owner";
  return (
    <div
      role="dialog"
      aria-label={tr("collab.canvas.commentNumber", { number })}
      data-comment-thread={thread.id}
      className="flex w-[17rem] flex-col gap-2 rounded-[10px] border border-[var(--border)] bg-[var(--surface)] p-2.5 shadow-2xl"
      onKeyDown={(e) => {
        e.stopPropagation();
        if (e.key === "Escape") onClose();
      }}
    >
      <div className="flex items-center gap-1.5">
        <span className="text-[11px] font-semibold text-[var(--text)]">{tr("collab.canvas.commentNumber", { number })}</span>
        {thread.resolvedAt && <span className="rounded-full bg-[var(--surface-3)] px-1.5 text-[10px] text-[var(--text-dim)]">{tr("collab.canvas.resolvedBy", { name: thread.resolvedBy?.name ?? "" })}</span>}
        <span className="ml-auto" />
        <Button variant="ghost" onClick={() => void act(() => session.comment({ action: "resolve", thread: thread.id, resolved: !thread.resolvedAt }))}>
          {thread.resolvedAt ? tr("collab.canvas.reopen") : tr("collab.canvas.resolve")}
        </Button>
        <button type="button" aria-label={tr("collab.canvas.closeComment")} onClick={onClose} className="flex h-5 w-5 items-center justify-center rounded text-[var(--text-faint)] hover:bg-[var(--surface-3)] hover:text-[var(--text)]">
          ×
        </button>
      </div>
      <div ref={list} className="flex max-h-60 flex-col gap-2 overflow-y-auto">
        {thread.messages.map((m, i) => (
          <div key={m.id} className="flex gap-2" data-comment-message={m.id}>
            <Avatar user={m.author} size={20} />
            <div className="min-w-0 flex-1">
              <div className="flex items-baseline gap-1.5 text-[10.5px]">
                <span className="truncate font-semibold text-[var(--text)]">{m.author.name}</span>
                <span className="shrink-0 text-[var(--text-faint)]">
                  {ago(m.createdAt)}
                  {m.editedAt ? ` · ${tr("collab.canvas.edited")}` : ""}
                </span>
              </div>
              {editing === m.id ? (
                <Composer
                  initial={m.body}
                  placeholder={tr("collab.canvas.editYourComment")}
                  submitLabel={tr("collab.canvas.save")}
                  busyLabel={tr("collab.working")}
                  onCancel={() => setEditing(null)}
                  onSubmit={async (body) => {
                    await session.comment({ action: "edit", thread: thread.id, message: m.id, body });
                    setEditing(null);
                  }}
                />
              ) : (
                <p className="whitespace-pre-wrap break-words text-[11.5px] leading-snug text-[var(--text)]">{m.body}</p>
              )}
              {editing !== m.id && (m.author.id === me || owner) && (
                <div className="mt-0.5 flex gap-2 text-[10.5px]">
                  {m.author.id === me && (
                    <button type="button" className="text-[var(--text-faint)] hover:text-[var(--text)]" onClick={() => setEditing(m.id)}>
                      {tr("collab.canvas.edit")}
                    </button>
                  )}
                  <button
                    type="button"
                    className="text-[var(--text-faint)] hover:text-[var(--danger)]"
                    onClick={() => {
                      if (i === 0 && !window.confirm(tr("collab.canvas.deleteThreadConfirm"))) return;
                      void act(async () => {
                        await session.comment({ action: "delete", thread: thread.id, ...(i === 0 ? {} : { message: m.id }) });
                        if (i === 0) onClose();
                      });
                    }}
                  >
                    {i === 0 ? tr("collab.canvas.deleteThread") : tr("collab.canvas.delete")}
                  </button>
                </div>
              )}
            </div>
          </div>
        ))}
      </div>
      {error && (
        <p role="alert" className="text-[10.5px] text-[var(--danger)]">
          {error}
        </p>
      )}
      <Composer
        autoFocus={false}
        placeholder={tr("collab.canvas.reply")}
        submitLabel={tr("collab.canvas.reply")}
        busyLabel={tr("collab.working")}
        onSubmit={async (body) => {
          await session.comment({ action: "reply", thread: thread.id, body });
        }}
      />
    </div>
  );
};

/**
 * Comments pinned on this design: a numbered pin for each conversation
 * (resolved ones hidden unless open), the conversation beside the one that
 * is open, and a box to write a new one where the Comment tool was clicked.
 * Viewers comment as editors do.
 */
export const CommentLayer = ({
  session,
  design,
  px,
  me,
  role,
  openId,
  draft,
  onOpen,
  onDraftDone,
}: {
  session: CollabSession;
  design: LabelDesign;
  px: (mm: number) => number;
  me: string | null;
  role: Role | null;
  openId: string | null;
  draft: CommentDraft | null;
  onOpen: (id: string | null) => void;
  onDraftDone: (thread: CommentThread | null) => void;
}) => {
  const threads = useStore(session.threads, []);
  const numbered = useMemo(
    () =>
      threads
        .slice()
        .sort((a, b) => (a.messages[0]?.createdAt ?? 0) - (b.messages[0]?.createdAt ?? 0))
        .map((t, i) => ({ thread: t, number: i + 1 })),
    [threads]
  );
  const here = numbered.filter(({ thread }) => thread.anchor.designId === design.id && (!thread.resolvedAt || thread.id === openId));
  const open = here.find(({ thread }) => thread.id === openId);
  const draftHere = draft && draft.anchor.designId === design.id ? draft : null;
  const at = (p: { x: number; y: number }) => ({ left: px(p.x), top: px(p.y) });

  return (
    <div className="pointer-events-none absolute inset-0 overflow-visible" data-comment-layer="">
      {here.map(({ thread, number }) => {
        const p = anchorPoint(thread.anchor, design);
        const author = thread.messages[0]?.author;
        const active = thread.id === openId;
        return (
          <button
            key={thread.id}
            type="button"
            {...keep}
            data-comment-pin={number}
            aria-label={tr("collab.canvas.commentNumberByName", { number, name: author?.name ?? "" })}
            aria-pressed={active}
            onClick={() => onOpen(active ? null : thread.id)}
            className="pointer-events-auto absolute flex h-[26px] min-w-[26px] items-center justify-center rounded-full rounded-bl-[3px] border-2 border-white px-1 text-[11px] font-bold text-white shadow-md transition-transform hover:scale-110"
            style={{ ...at(p), transform: `translate(0, -100%) ${active ? "scale(1.12)" : ""}`, background: author?.color ?? "#5b7083", opacity: thread.resolvedAt ? 0.6 : 1, zIndex: active ? 41 : 40 }}
          >
            {number}
          </button>
        );
      })}
      {open && (
        <div {...keep} className="pointer-events-auto absolute" style={{ left: px(anchorPoint(open.thread.anchor, design).x) + 32, top: px(anchorPoint(open.thread.anchor, design).y) - 30, zIndex: 50 }}>
          <Thread session={session} thread={open.thread} number={open.number} me={me} role={role} onClose={() => onOpen(null)} />
        </div>
      )}
      {draftHere && (
        <>
          <span aria-hidden="true" className="absolute h-[26px] w-[26px] rounded-full rounded-bl-[3px] border-2 border-white bg-[var(--accent)] shadow-md" style={{ ...at(draftHere.anchor), transform: "translate(0, -100%)", zIndex: 40 }} />
          <div
            {...keep}
            role="dialog"
            aria-label={tr("collab.canvas.newComment")}
            className="pointer-events-auto absolute w-[16rem] rounded-[10px] border border-[var(--border)] bg-[var(--surface)] p-2.5 shadow-2xl"
            style={{ left: px(draftHere.anchor.x) + 32, top: px(draftHere.anchor.y) - 30, zIndex: 50 }}
          >
            <Composer
              placeholder={tr("collab.canvas.addAComment")}
              submitLabel={tr("collab.canvas.post")}
              busyLabel={tr("collab.working")}
              onCancel={() => onDraftDone(null)}
              onSubmit={async (body) => {
                const thread = await session.comment({ action: "create", anchor: draftHere.anchor, body });
                onDraftDone(thread);
              }}
            />
          </div>
        </>
      )}
    </div>
  );
};
