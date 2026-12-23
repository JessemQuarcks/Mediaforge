import { useCallback, useMemo, useRef, useState } from "react";
import { dropToast, pushToast, type Toast, type ToastTone } from "../lib/toasts";

export interface Toasts {
  /** What is showing, oldest first. */
  list: Toast[];
  /** Show a message. The same one sent again while it shows only renews it. */
  show: (tone: ToastTone, message: string) => void;
  dismiss: (id: number) => void;
}

/** The toasts of one window: hand `list` and `dismiss` to <ToastStack>, and `show` to whatever has something to say. */
export const useToasts = (): Toasts => {
  const [list, setList] = useState<Toast[]>([]);
  const nextId = useRef(1);
  const show = useCallback((tone: ToastTone, message: string) => {
    const id = nextId.current;
    nextId.current += 1;
    setList((now) => pushToast(now, id, tone, message));
  }, []);
  const dismiss = useCallback((id: number) => setList((now) => dropToast(now, id)), []);
  return useMemo(() => ({ list, show, dismiss }), [list, show, dismiss]);
};
