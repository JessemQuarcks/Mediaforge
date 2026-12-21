/**
 * Style Transfer's AI models, served by the local AI server's `stylize`
 * capability: whichever model the profile (Lite, Standard, Quality) or the
 * user's pick names for it. The dialog sends the picture and the reference
 * and keeps the rendering in the filter's settings, so the filter never
 * needs the server again to be drawn.
 */
import type { StyleRender, StyleTransferSettings } from "../../types";
import type { AiApi } from "../ai/useAi";
import type { ModelFit, Progress } from "../ai/types";
import type { Pixels } from "../filters/noise";
import { fitPixels } from "../filters/blur";
import { compactImage } from "../layerOps";
import { measureImage } from "../imageFiles";
import { encodeRgbaPng } from "../selection/pixels";
import { RENDER_PX, pictureSignature, styleKey } from "./settings";
import { presetReference } from "./presets";
import { tr } from "../../i18n";

export interface StyleAi {
  /** ready: a model can render now. offline: the AI server isn't running. noModel: it is, with no model for this installed. */
  status: "ready" | "offline" | "noModel";
  /** The model a rendering would use, and how it suits this computer. */
  model: { id: string; name: string; fit?: ModelFit | null; fitNote?: string | null } | null;
  /** The rendering under way, if one is. */
  progress: Progress | null;
  render: (picture: Pixels, settings: StyleTransferSettings) => Promise<StyleRender>;
  cancel: () => void;
  /** Open the model manager (Edit ▸ AI models…). */
  manage?: () => void;
}

/** The picture as the models are sent it: no larger than they can use, flat on white. */
const forModel = (picture: Pixels): Pixels => {
  const img = fitPixels(picture, RENDER_PX).img;
  const data = new Uint8ClampedArray(img.data.length);
  for (let i = 0; i < data.length; i += 4) {
    const a = img.data[i + 3] / 255;
    data[i] = img.data[i] * a + 255 * (1 - a);
    data[i + 1] = img.data[i + 1] * a + 255 * (1 - a);
    data[i + 2] = img.data[i + 2] * a + 255 * (1 - a);
    data[i + 3] = 255;
  }
  return { width: img.width, height: img.height, data };
};

/** Ask the AI server to restyle `picture` after the settings' style. */
export const renderStyle = async (ai: Pick<AiApi, "run" | "modelFor">, picture: Pixels, s: StyleTransferSettings): Promise<StyleRender> => {
  const sent = forModel(picture);
  const style = s.style.type === "preset" ? encodeRgbaPng(presetReference(s.style.preset)) : s.style.src;
  const out = await ai.run(
    "stylize",
    { image: encodeRgbaPng(sent), style, strength: s.strength / 100, scale: s.scale / 100, seed: (s.seed >>> 0) % 2 ** 31 },
    tr("common.styleTransfer")
  );
  if (!out.images?.[0]) throw new Error(tr("stylize.theAiServerReturnedNoPicture"));
  const src = await compactImage(out.images[0]);
  const size = await measureImage(src);
  return {
    src,
    width: size?.width ?? sent.width,
    height: size?.height ?? sent.height,
    model: ai.modelFor("stylize") ?? "",
    strength: s.strength,
    styleKey: styleKey(s),
    // Of the picture as the filter will meet it — with its transparency — not of the flat copy the model saw.
    signature: pictureSignature(picture),
  };
};

/** Style Transfer's view of the AI server: whether a model can render right now, which, and how. */
export const styleAi = (ai: AiApi, manage?: () => void): StyleAi => {
  const id = ai.status === "online" ? ai.modelFor("stylize") : null;
  const info = id ? ai.catalog.stylize?.models.find((m) => m.id === id) : undefined;
  return {
    status: ai.status !== "online" ? "offline" : id ? "ready" : "noModel",
    model: id ? { id, name: info?.name ?? id, fit: info?.fit, fitNote: info?.fitNote } : null,
    progress: ai.job?.capability === "stylize" ? ai.job.progress : null,
    render: (picture, settings) => renderStyle(ai, picture, settings),
    cancel: ai.cancel,
    manage,
  };
};
