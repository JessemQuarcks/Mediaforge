import { useSyncExternalStore } from "react";
import type { ExtensionState } from "./manager";
import { getExtensions, subscribeExtensions } from "./manager";

/** The extensions as they stand, re-rendering when one is added, switched, fails or comes up. */
export const useExtensions = (): ExtensionState[] => useSyncExternalStore(subscribeExtensions, getExtensions, getExtensions);
