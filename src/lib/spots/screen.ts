/**
 * How inks show on screen, one laid over another: shared by the separations
 * preview (`plates.ts`) and the duotone's look (`duotone/model.ts`), so the
 * canvas and the plates agree.
 */
import type { ProcessInkName, SpotInkKind } from "../../types";

/** A full process ink on white paper, where no print condition says better (sRGB, 0–255). */
export const PROCESS_SCREEN: Record<ProcessInkName, [number, number, number]> = {
  cyan: [0, 160, 227],
  magenta: [229, 0, 126],
  yellow: [255, 237, 0],
  black: [35, 31, 32],
};

/** How strongly white and varnish show on screen over what is beneath them (on white paper they would not show at all). */
export const COVER: Partial<Record<SpotInkKind, number>> = { white: 0.6, varnish: 0.35 };

/**
 * `amount` (0–1) of an ink laid over `rgb` (0–1 each, changed in place): a
 * colour or a metallic darkens what is beneath, as transparent ink does;
 * white and varnish are laid over it.
 */
export const layInk = (rgb: [number, number, number], amount: number, screen: readonly [number, number, number], kind: SpotInkKind | "process" | "dieline"): void => {
  if (!amount) return;
  const cover = COVER[kind as SpotInkKind];
  for (let c = 0; c < 3; c += 1) {
    if (cover !== undefined) {
      const t = amount * cover;
      rgb[c] = rgb[c] * (1 - t) + (screen[c] / 255) * t;
    } else rgb[c] *= 1 - amount * (1 - screen[c] / 255);
  }
};
