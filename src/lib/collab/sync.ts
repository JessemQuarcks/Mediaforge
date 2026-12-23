/**
 * One editor's side of keeping a shared document in step: what it has
 * changed and not yet heard back about, what to send, and what to make of
 * what arrives.
 *
 * - The editor changes its own document at once (no waiting on the
 *   network). Every so often `takeLocal` compares it with what was last
 *   sent or received and sends the difference, numbered.
 * - What it changed is "pending" until the server sends the edit back in
 *   its place in the order. Until then, someone else's change to the same
 *   field is not applied: it came earlier in the order, and ours, coming
 *   after, will win on every screen.
 * - The server sends the sender its own edit back with what it actually
 *   did: an order merged with what others did meanwhile is applied from
 *   that, so every editor ends with the same order.
 *
 * Pure: no network and no editor — tested on its own, and with many of
 * them at once against the server's rules.
 */
import type { Change, Doc } from "./changes.ts";
import { applyChanges, changeKeys, diffDocs, withoutKeys } from "./changes.ts";

export interface Outgoing {
  id: number;
  changes: Change[];
}

export interface Incoming {
  /** The sender's number for it — present when it is one of ours coming back. */
  id?: number;
  changes: Change[];
}

/** Order changes: the server rewrites them, so even our own come back with something to apply. */
const isOrder = (c: Change) => c.t === "dorder" || c.t === "eorder";

export class SyncCore {
  /** The document as last sent or received: what the next difference is taken from. */
  synced: Doc;
  private pending = new Map<string, number>();
  private nextId = 1;

  constructor(doc: Doc) {
    this.synced = doc;
  }

  /** Whether any of our edits are still on their way. */
  get waiting(): boolean {
    return this.pending.size > 0;
  }

  /** Whether `live` holds edits not yet taken to be sent (without taking them). */
  differs(live: Doc): boolean {
    return live !== this.synced && diffDocs(this.synced, live).length > 0;
  }

  isPending(key: string): boolean {
    return this.pending.has(key);
  }

  /** What changed since last time, numbered, to send — or null when nothing did. */
  takeLocal(live: Doc): Outgoing | null {
    if (live === this.synced) return null;
    const changes = diffDocs(this.synced, live);
    this.synced = live;
    if (changes.length === 0) return null;
    const id = this.nextId++;
    for (const c of changes) for (const k of changeKeys(c)) this.pending.set(k, id);
    return { id, changes };
  }

  /**
   * An edit from the server. Returns what to apply to the editor's document
   * (which must be in step with `synced`, i.e. everything local sent first);
   * `synced` moves on by the same.
   */
  receive(message: Incoming): Change[] {
    let apply: Change[];
    if (message.id !== undefined) {
      // One of ours, back in its place. Everything it wrote is settled now — what the server did with it, and
      // what it dropped as changing nothing — unless written again since (a later edit's number is on that key).
      for (const [k, v] of this.pending) if (v === message.id) this.pending.delete(k);
      apply = withoutKeys(message.changes.filter(isOrder), (k) => this.pending.has(k));
    } else {
      apply = withoutKeys(message.changes, (k) => this.pending.has(k));
    }
    if (apply.length) this.synced = applyChanges(this.synced, apply);
    return apply;
  }

  /** An edit of ours was refused: whatever it wrote is no longer waiting (the caller starts over from the server's document). */
  rejected(id: number) {
    for (const [k, v] of this.pending) if (v === id) this.pending.delete(k);
  }

  /** Start over from the server's document (after reconnecting, or a refusal). */
  reset(doc: Doc) {
    this.synced = doc;
    this.pending.clear();
  }
}
