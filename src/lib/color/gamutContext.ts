import { createContext } from "react";
import type { GamutCheck } from "./proof";

/**
 * While colours are being proofed or the gamut warning is on: whether a
 * colour prints under the print condition in use, for every colour field to
 * ask. Null otherwise.
 */
export const GamutContext = createContext<((hex: string) => GamutCheck | null) | null>(null);
