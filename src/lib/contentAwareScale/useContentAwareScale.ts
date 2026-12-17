/**
 * Content-Aware Scale while it runs: the layer read once at preview size,
 * its protection laid over it, and a carved picture for every size the
 * handles reach — shown in the layer's place, so it keeps its place among
 * the other layers, its opacity, effects and mask.
 */
import { useEffect, useRef, useState } from "react";
import type { LabelDesign } from "../../types";
import type { TransformSession } from "../freeTransform";
import { transformValues } from "../freeTransform";
import type { Selection } from "../selection/mask";
import { layerPixels } from "../selection/compose";
import { decodeToGray } from "../selection/pixels";
import type { Planes } from "./carve";
import type { PreviewEngine, PreviewFrame } from "./preview";
import { createPreviewEngine } from "./preview";
import type { LabelPlane } from "./source";
import { previewPxPerMm, protectionPlane } from "./source";
import { PROTECT_SELECTION } from "./settings";

export interface ContentAwarePreview {
  /** A picture of the layer at the size the handles show. */
  src: string;
  pxWidth: number;
  pxHeight: number;
}

/** A blob: URL may still be loading into the canvas: let it go a little later. */
const REVOKE_AFTER = 4000;
const revokeLater = (url: string | null | undefined) => {
  if (url?.startsWith("blob:")) window.setTimeout(() => URL.revokeObjectURL(url), REVOKE_AFTER);
};

/**
 * The plane protection is read from: the selection, or an alpha channel
 * (decoded here). Null for none, or one that can't be read.
 */
export const protectionSource = async (design: LabelDesign, protect: string | null, selection: Selection | null): Promise<LabelPlane | null> => {
  if (!protect) return null;
  if (protect === PROTECT_SELECTION) {
    return selection ? { width: selection.width, height: selection.height, pxPerMmX: selection.pxPerMm, pxPerMmY: selection.pxPerMm, data: selection.data } : null;
  }
  const channel = design.channels?.find((c) => c.id === protect);
  if (!channel) return null;
  const data = await decodeToGray(channel.src, channel.pxWidth, channel.pxHeight);
  return data ? { width: channel.pxWidth, height: channel.pxHeight, pxPerMmX: channel.pxWidth / design.width, pxPerMmY: channel.pxHeight / design.height, data } : null;
};

export const useContentAwareScale = ({
  session,
  design,
  number,
  selection,
}: {
  session: TransformSession | null;
  design: LabelDesign;
  number: number;
  selection: Selection | null;
}): { preview: ContentAwarePreview | null; preparing: boolean; failed: string | null } => {
  const settings = session?.contentAware ?? null;
  const element = settings ? session!.originals[0] : null;
  /** One session on one layer: a new one starts over. */
  const key = element ? `${session!.designId}:${element.id}` : null;

  const [base, setBase] = useState<{ key: string; planes: Planes } | null>(null);
  const [frame, setFrame] = useState<(PreviewFrame & { key: string }) | null>(null);
  const [failed, setFailed] = useState<string | null>(null);
  const engine = useRef<PreviewEngine | null>(null);
  const latest = useRef({ design, number, selection, element });
  latest.current = { design, number, selection, element };

  // A session begins: read the layer at preview size, and start an engine for it.
  useEffect(() => {
    if (!key) return;
    let gone = false;
    setFailed(null);
    const eng = createPreviewEngine(
      (f) => {
        if (gone) return revokeLater(f.url);
        setFrame((prev) => {
          revokeLater(prev?.url);
          return { ...f, key };
        });
      },
      (message) => !gone && setFailed(message)
    );
    engine.current = eng;
    const { design: d, number: n, element: el } = latest.current;
    void layerPixels(el!, d, previewPxPerMm(el!), n)
      .then((px) => {
        if (gone) return;
        if (!px) return setFailed("unreadable");
        setBase({ key, planes: { width: px.width, height: px.height, rgba: px.data } });
      })
      .catch(() => !gone && setFailed("unreadable"));
    return () => {
      gone = true;
      eng.dispose();
      if (engine.current === eng) engine.current = null;
      setBase(null);
      setFrame((prev) => {
        revokeLater(prev?.url);
        return null;
      });
    };
  }, [key]);

  // The picture, with what is protected over it, goes to the engine — again whenever the protection changes.
  const protect = settings?.protect ?? null;
  const skin = !!settings?.skin;
  const [sourced, setSourced] = useState<string | null>(null);
  useEffect(() => {
    if (!base || base.key !== key) return;
    let gone = false;
    const { design: d, selection: s, element: el } = latest.current;
    void protectionSource(d, protect, s).then((plane) => {
      if (gone || !engine.current) return;
      const shield = plane ? protectionPlane(plane, el!, base.planes.width, base.planes.height) : null;
      engine.current.source({ ...base.planes, protect: shield }, skin);
      setSourced(`${key}:${protect}:${skin}`);
    });
    return () => {
      gone = true;
    };
  }, [base, key, protect, skin]);

  // Every size the handles reach.
  const values = session && settings ? transformValues(session) : null;
  const widthPct = values ? Math.abs(values.width) : 100;
  const heightPct = values ? Math.abs(values.height) : 100;
  const amount = settings?.amount ?? 100;
  useEffect(() => {
    if (!base || !sourced || !engine.current) return;
    engine.current.request((base.planes.width * widthPct) / 100, (base.planes.height * heightPct) / 100, amount / 100);
  }, [base, sourced, widthPct, heightPct, amount]);

  const current = frame && frame.key === key ? frame : null;
  return {
    preview: current ? { src: current.url, pxWidth: current.width, pxHeight: current.height } : null,
    preparing: !!key && !current && !failed,
    failed: key ? failed : null,
  };
};
