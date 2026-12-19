/**
 * How collaboration things are put into words and onto the canvas: roles,
 * times, invite links, who is here, and where a comment is pinned. Kept
 * apart from the components that show them.
 */
import type { LabelDesign } from "../../types";
import type { CommentAnchor, Peer, Role } from "./protocol";
import { formatDate, formatTime } from "../../i18n/format";
import { tr } from "../../i18n";

export const roleLabel = (role: Role): string => (role === "owner" ? tr("collab.roles.owner") : role === "editor" ? tr("collab.roles.editor") : tr("collab.roles.viewer"));

export const when = (at: number): string => {
  const date = new Date(at);
  return new Date().toDateString() === date.toDateString() ? formatTime(date) : `${formatDate(date)}, ${formatTime(date)}`;
};

/** "just now", "3 min ago", or a time. */
export const ago = (at: number, now = Date.now()): string => {
  const s = Math.max(0, Math.round((now - at) / 1000));
  if (s < 45) return tr("collab.justNow");
  if (s < 3600) return tr("collab.minutesAgo", { count: Math.round(s / 60) });
  return when(at);
};

/** The token in an invite link (or a bare token), or null. */
export const linkToken = (raw: string): string | null => {
  const text = raw.trim();
  if (/^[A-Za-z0-9_-]{43}$/.test(text)) return text;
  try {
    const token = new URL(text).searchParams.get("join");
    return token && /^[A-Za-z0-9_-]{43}$/.test(token) ? token : null;
  } catch {
    return null;
  }
};

/** One entry per person (someone with two editors open is one person), not counting you. */
export const peopleOf = (peers: Peer[], me: string | null | undefined): Peer[] => {
  const seen = new Set<string>();
  return peers.filter((p) => {
    if (p.user.id === me || seen.has(p.user.id)) return false;
    seen.add(p.user.id);
    return true;
  });
};

type Pt = { x: number; y: number };

/** Turn (dx, dy) by `deg` degrees clockwise. */
const turn = (dx: number, dy: number, deg: number): Pt => {
  const r = (deg * Math.PI) / 180;
  return { x: dx * Math.cos(r) - dy * Math.sin(r), y: dx * Math.sin(r) + dy * Math.cos(r) };
};

/** Where a comment is pinned now: on its layer (which may have moved, grown or turned), or where it was put. */
export const anchorPoint = (a: CommentAnchor, design: LabelDesign): Pt => {
  const el = a.elementId ? design.elements.find((e) => e.id === a.elementId) : undefined;
  if (!el || a.u === undefined || a.v === undefined) return { x: a.x, y: a.y };
  const d = turn((a.u - 0.5) * el.width, (a.v - 0.5) * el.height, el.rotation ?? 0);
  return { x: el.x + el.width / 2 + d.x, y: el.y + el.height / 2 + d.y };
};

/** A comment's anchor for a point on the design — on the layer under it, when there is one. */
export const anchorAt = (design: LabelDesign, p: Pt, elementId: string | null): CommentAnchor => {
  const el = elementId ? design.elements.find((e) => e.id === elementId) : undefined;
  const base = { designId: design.id, x: Math.round(p.x * 100) / 100, y: Math.round(p.y * 100) / 100 };
  if (!el || el.width <= 0 || el.height <= 0) return base;
  const d = turn(p.x - (el.x + el.width / 2), p.y - (el.y + el.height / 2), -(el.rotation ?? 0));
  return { ...base, elementId: el.id, u: Math.round((d.x / el.width + 0.5) * 1000) / 1000, v: Math.round((d.y / el.height + 0.5) * 1000) / 1000 };
};
