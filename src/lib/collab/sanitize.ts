/**
 * What collaborators send, made as safe as a file being opened.
 *
 * Everything a design is made of is checked when it is loaded from storage
 * or a file (lib/storage: normalizeDesign, normalizeElement — sizes in
 * range, colours real colours, pictures real pictures). Changes from the
 * collaboration server get the same: each layer or design a change touches
 * is checked as it would be after the change, and the change keeps the
 * checked values. A layer that couldn't be loaded from a file isn't taken
 * from a collaborator either.
 *
 * Field by field: a change to one field stays a change to that field, so
 * it can be applied to the undo history without disturbing anything else.
 */
import type { AppState, LabelDesign } from "../../types";
import type { Change, Fields } from "./changes";
import { normalizeDesign, normalizeElement, normalizePrint } from "../storage";

const isRec = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);

/** The checked values of the fields a change set; a field the check removed becomes one the change removes. */
const checked = (normalized: Record<string, unknown>, f: Fields, u: string[]): { f: Fields; u: string[] } => {
  const out: Fields = {};
  const unset = [...u];
  for (const k of Object.keys(f)) {
    if (normalized[k] === undefined) unset.push(k);
    else out[k] = normalized[k];
  }
  return { f: out, u: [...new Set(unset)] };
};

const merged = (obj: Record<string, unknown>, f: Fields, u: string[]): Record<string, unknown> => {
  const out: Record<string, unknown> = { ...obj, ...f };
  for (const k of u) delete out[k];
  return out;
};

/**
 * The changes, checked against the document they are about to be applied
 * to. Changes to things that aren't there are passed on as they are (they
 * change nothing); changes that would make something that can't be loaded
 * are dropped.
 */
export const sanitizeChanges = (app: AppState, changes: readonly Change[]): Change[] => {
  const designs = new Map<string, LabelDesign>(app.designs.map((d) => [d.id, d]));
  const out: Change[] = [];
  for (const c of changes) {
    switch (c.t) {
      case "dput": {
        const d = normalizeDesign(c.d);
        if (!d || d.id !== c.d.id) break;
        designs.set(d.id, d);
        out.push({ t: "dput", d: d as unknown as typeof c.d });
        break;
      }
      case "dset": {
        const d = designs.get(c.id);
        if (!d) {
          out.push(c);
          break;
        }
        const keys = Object.keys(c.f);
        // The stamp every edit leaves is checked on its own: no need to check the whole design for it.
        if (c.u.length === 0 && keys.every((k) => k === "updatedAt")) {
          const at = c.f.updatedAt;
          if (typeof at === "number" && Number.isFinite(at) && at > 0) out.push({ ...c, f: { updatedAt: Math.round(at) } });
          break;
        }
        const n = normalizeDesign(merged(d as unknown as Record<string, unknown>, c.f, c.u));
        if (!n) break;
        const { f, u } = checked(n as unknown as Record<string, unknown>, c.f, c.u);
        designs.set(d.id, { ...d, ...(f as Partial<LabelDesign>) });
        out.push({ ...c, f, u });
        break;
      }
      case "eput": {
        const e = normalizeElement(c.e);
        if (!e || e.id !== c.e.id) break;
        out.push({ t: "eput", id: c.id, e: e as unknown as typeof c.e });
        break;
      }
      case "eset": {
        const d = designs.get(c.id);
        const el = d?.elements.find((x) => x.id === c.eid);
        if (!el) {
          out.push(c);
          break;
        }
        const n = normalizeElement(merged(el as unknown as Record<string, unknown>, c.f, c.u));
        if (!n || n.id !== el.id) break;
        out.push({ ...c, ...checked(n as unknown as Record<string, unknown>, c.f, c.u) });
        break;
      }
      case "pset": {
        const n = normalizePrint(merged(isRec(app.print) ? (app.print as unknown as Record<string, unknown>) : {}, c.f, c.u));
        out.push({ ...c, ...checked(n as unknown as Record<string, unknown>, c.f, c.u) });
        break;
      }
      default:
        out.push(c);
    }
  }
  return out;
};
