/**
 * The Timeline panel's state and commands for the active design: its frames,
 * what each button does to them, and playing them back.
 *
 * Frames live on the design (see frames.ts), so adding, deleting, reordering
 * and retiming them are undo steps and are saved with the project. Selecting
 * a frame poses the layers as it has them; it is a change of view, not an
 * edit, so it adds nothing to the history. Playing is view state only: the
 * canvas is shown each frame in turn (`pose`) and the design isn't touched.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { AnimationFrame, LabelDesign } from "../../types";
import { MAX_FRAMES, addFrame, animationOf, applyFrame, deleteFrame, duplicateFrame, moveFrame, selectFrame, setFrameDelay, setLoop } from "./frames";
import { tr } from "../../i18n";

interface Deps {
  design: LabelDesign;
  /** Change the design from its latest state: an undo step called `label`, or with a null key a change of view. */
  updateDesign: (updater: (design: LabelDesign) => LabelDesign, key: string | null, label?: string) => void;
}

/** Where a preview has got to. */
interface Playback {
  designId: string;
  /** The layers it started on: an edit ends it. */
  elements: LabelDesign["elements"];
  groups: LabelDesign["groups"];
  index: number;
  /** Whole passes shown so far. */
  round: number;
}

const NO_FRAMES: AnimationFrame[] = [];

export const useAnimation = ({ design, updateDesign }: Deps) => {
  const anim = animationOf(design);
  const frames = anim?.frames ?? NO_FRAMES;
  const currentId = anim?.current ?? null;
  const loop = anim?.loop ?? 0;

  const [playback, setPlayback] = useState<Playback | null>(null);
  // Only while the layers are as they were when it started: anything else is an edit, or another document.
  const live = playback && playback.designId === design.id && playback.elements === design.elements && playback.groups === design.groups ? playback : null;
  const playingFrame = live ? (frames[live.index] ?? null) : null;

  useEffect(() => {
    if (!playback) return;
    if (!live || !playingFrame) {
      setPlayback(null);
      return;
    }
    const timer = window.setTimeout(() => {
      setPlayback((p) => {
        if (p !== live) return p;
        if (p.index + 1 < frames.length) return { ...p, index: p.index + 1 };
        // The end of a pass: go round again, unless that was the last one asked for.
        return loop === 0 || p.round + 1 < loop ? { ...p, index: 0, round: p.round + 1 } : null;
      });
    }, playingFrame.delay);
    return () => window.clearTimeout(timer);
  }, [playback, live, playingFrame, frames.length, loop]);

  const latest = useRef({ design, frames });
  latest.current = { design, frames };

  const stop = useCallback(() => setPlayback(null), []);
  const play = useCallback(() => {
    const { design: d, frames: f } = latest.current;
    if (!f.length) return;
    setPlayback({ designId: d.id, elements: d.elements, groups: d.groups, index: 0, round: 0 });
  }, []);

  /** Run a command on the frames, ending any preview first. */
  const edit = useCallback(
    (updater: (design: LabelDesign) => LabelDesign, key: string | null, label?: string) => {
      setPlayback(null);
      updateDesign(updater, key, label);
    },
    [updateDesign]
  );

  const add = useCallback(() => edit(addFrame, `frame-add:${Date.now()}`, tr("animation.useAnimation.newFrame")), [edit]);
  const duplicate = useCallback((id: string) => edit((d) => duplicateFrame(d, id), `frame-duplicate:${Date.now()}`, tr("animation.useAnimation.duplicateFrame")), [edit]);
  const remove = useCallback((id: string) => edit((d) => deleteFrame(d, id), `frame-delete:${Date.now()}`, tr("animation.useAnimation.deleteFrame")), [edit]);
  const move = useCallback((id: string, to: number) => edit((d) => moveFrame(d, id, to), `frame-move:${Date.now()}`, tr("animation.useAnimation.moveFrame")), [edit]);
  const select = useCallback((id: string) => edit((d) => selectFrame(d, id), null), [edit]);
  /** With a null id, every frame. Typing a delay digit by digit is one undo step. */
  const setDelay = useCallback((id: string | null, ms: number) => edit((d) => setFrameDelay(d, id, ms), `frame-delay:${id ?? "all"}`, tr("animation.useAnimation.frameDelay")), [edit]);
  const changeLoop = useCallback((n: number) => edit((d) => setLoop(d, n), "animation-loop", tr("animation.useAnimation.loopCount")), [edit]);

  /** A design as the preview shows it now: posed as the frame being played, or as it is. */
  const pose = useCallback(<D extends Pick<LabelDesign, "elements" | "groups">>(d: D): D => (playingFrame ? applyFrame(d, playingFrame) : d), [playingFrame]);

  return useMemo(
    () => ({
      frames,
      currentId,
      loop,
      /** The frame the preview is showing, or null when nothing is playing. */
      playingId: playingFrame?.id ?? null,
      playing: !!playingFrame,
      canAdd: frames.length < MAX_FRAMES,
      play,
      stop,
      pose,
      add,
      duplicate,
      remove,
      move,
      select,
      setDelay,
      setLoop: changeLoop,
    }),
    [frames, currentId, loop, playingFrame, play, stop, pose, add, duplicate, remove, move, select, setDelay, changeLoop]
  );
};

export type AnimationControls = ReturnType<typeof useAnimation>;
