/**
 * Colour management for the editor: the print conditions there are to
 * choose from (the built-in ones and the ICC profiles the user loaded), the
 * one in use, its lookup table while the canvas is proofing, and whether a
 * given colour prints.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { PrintCondition } from "./condition";
import { ICC_MAX_BYTES, IccError, iccCondition } from "./icc";
import type { ColorPrefs } from "./prefs";
import { BUILTIN_CONDITIONS } from "./press";
import type { GamutCheck, ProofSettings, ProofTable } from "./proof";
import { checkColor, proofTable, settingsFor } from "./proof";
import { deleteProfile, loadProfiles, saveProfile } from "./profileStore";
import { tr } from "../../i18n";

export interface ColorManagement {
  conditions: PrintCondition[];
  /** The condition in use: the chosen one, or the first built-in if that one is gone. */
  condition: PrintCondition;
  /** The proof settings as the condition can honour them. */
  settings: ProofSettings;
  /** The lookup table, once built; null while it is being built or isn't needed. */
  table: ProofTable | null;
  /** The canvas is waiting for the table (a second or two, the first time a condition is used). */
  preparing: boolean;
  /** Whether a "#rrggbb" colour prints under the condition, and the nearest that does. */
  check: (hex: string) => GamutCheck | null;
  /** Load an ICC profile from a file and choose it. Resolves to what went wrong, said for the user, or null. */
  addProfile: (file: File) => Promise<string | null>;
  removeProfile: (id: string) => void;
}

const bytesOf = (file: Blob): Promise<Uint8Array> => {
  if (typeof file.arrayBuffer === "function") return file.arrayBuffer().then((b) => new Uint8Array(b));
  // Engines without Blob.arrayBuffer still have a reader.
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(new Uint8Array(reader.result as ArrayBuffer));
    reader.onerror = () => reject(reader.error ?? new Error(tr("color.useColorManagement.theFileCouldntBeRead")));
    reader.readAsArrayBuffer(file);
  });
};

const canDraw = typeof document !== "undefined" && typeof navigator !== "undefined" && !/jsdom/i.test(navigator.userAgent);

const newId = () => `icc-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;

const baseName = (fileName: string) => fileName.replace(/\.(icc|icm)$/i, "");

export const useColorManagement = (prefs: ColorPrefs, update: (patch: Partial<ColorPrefs>) => void): ColorManagement => {
  const [loaded, setLoaded] = useState<PrintCondition[]>([]);

  useEffect(() => {
    let gone = false;
    void loadProfiles().then((stored) => {
      if (gone) return;
      const conditions: PrintCondition[] = [];
      for (const p of stored) {
        try {
          conditions.push(iccCondition(p.bytes, p.id, baseName(p.fileName)));
        } catch {
          // A profile that no longer reads is left out, not fatal.
        }
      }
      // Anything loaded while storage was being read stays.
      setLoaded((now) => [...conditions.filter((c) => !now.some((n) => n.id === c.id)), ...now]);
    });
    return () => {
      gone = true;
    };
  }, []);

  const conditions = useMemo(() => [...BUILTIN_CONDITIONS, ...loaded], [loaded]);
  const condition = conditions.find((c) => c.id === prefs.conditionId) ?? BUILTIN_CONDITIONS[0];
  const { intent, blackPoint, paper } = settingsFor(condition, prefs);
  const settings = useMemo<ProofSettings>(() => ({ intent, blackPoint, paper }), [intent, blackPoint, paper]);

  // The table is for proofing pictures: only where pictures can be drawn (not under test, which has no canvas).
  const needed = (prefs.proof || prefs.gamutWarning) && canDraw;
  const [table, setTable] = useState<ProofTable | null>(null);
  useEffect(() => {
    if (!needed) return setTable(null);
    let gone = false;
    setTable(null);
    void proofTable(condition, settings).then((t) => {
      if (!gone) setTable(t);
    });
    return () => {
      gone = true;
    };
  }, [needed, condition, settings]);

  // A colour is asked about on every render of every colour field: each is worked out once.
  const checks = useRef<{ condition: PrintCondition; seen: Map<string, GamutCheck | null> } | null>(null);
  const check = useCallback(
    (hex: string) => {
      if (checks.current?.condition !== condition) checks.current = { condition, seen: new Map() };
      const { seen } = checks.current;
      const key = hex.trim().toLowerCase();
      let result = seen.get(key);
      if (result === undefined) {
        if (seen.size > 4096) seen.clear();
        result = checkColor(condition, key);
        seen.set(key, result);
      }
      return result;
    },
    [condition]
  );

  const addProfile = useCallback(
    async (file: File): Promise<string | null> => {
      if (file.size > ICC_MAX_BYTES) return tr("color.useColorManagement.thisFileIsTooLargeTo");
      let bytes: Uint8Array;
      try {
        bytes = await bytesOf(file);
      } catch {
        return tr("color.useColorManagement.theFileCouldNotBeRead");
      }
      const id = newId();
      let made: PrintCondition;
      try {
        made = iccCondition(bytes, id, baseName(file.name));
      } catch (error) {
        return error instanceof IccError ? error.message : tr("color.useColorManagement.thisProfileCouldNotBeRead");
      }
      setLoaded((now) => [...now, made]);
      update({ conditionId: id });
      await saveProfile({ id, fileName: file.name, bytes, addedAt: Date.now() });
      return null;
    },
    [update]
  );

  const removeProfile = useCallback((id: string) => {
    setLoaded((now) => now.filter((c) => c.id !== id));
    void deleteProfile(id);
  }, []);

  return { conditions, condition, settings, table, preparing: needed && !table, check, addProfile, removeProfile };
};
