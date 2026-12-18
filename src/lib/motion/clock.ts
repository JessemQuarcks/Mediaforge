/**
 * The playhead: where in time the motion is, whether it is playing, and
 * whether it is being dragged. Kept outside React so that a playing preview
 * redraws only what watches the time (the preview picture, the playhead
 * line) and not the whole editor thirty times a second.
 */

export interface ClockConfig {
  duration: number;
  fps: number;
  loop: boolean;
}

type Listener = () => void;

const now = () => (typeof performance !== "undefined" ? performance.now() : Date.now());

export class MotionClock {
  private t = 0;
  private isPlaying = false;
  private isScrubbing = false;
  private config: ClockConfig = { duration: 5000, fps: 30, loop: true };
  private listeners = new Set<Listener>();
  private stateListeners = new Set<Listener>();
  private handle: number | null = null;
  /** The wall-clock moment that is time zero of this run of playback. */
  private origin = 0;

  /** Hear every change of the time. */
  subscribe = (fn: Listener): (() => void) => {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  };
  /** Hear playback and scrubbing start and stop, and the time settle. */
  onState = (fn: Listener): (() => void) => {
    this.stateListeners.add(fn);
    return () => this.stateListeners.delete(fn);
  };

  getTime = (): number => this.t;
  get playing() {
    return this.isPlaying;
  }
  /** Playing or being dragged: the time is changing faster than the editor should follow. */
  get live() {
    return this.isPlaying || this.isScrubbing;
  }

  private emit() {
    for (const fn of this.listeners) fn();
  }
  private emitState() {
    for (const fn of this.stateListeners) fn();
  }

  private snap(t: number) {
    const f = 1000 / Math.max(1, this.config.fps);
    return Math.min(this.config.duration, Math.max(0, Math.round(Math.round(t / f) * f * 1000) / 1000));
  }

  configure(config: ClockConfig) {
    this.config = config;
    if (this.t > config.duration) this.seek(config.duration);
  }

  /** Go to a time (on the nearest frame). Playback carries on from there. */
  seek(t: number) {
    const next = this.snap(t);
    if (this.isPlaying) this.origin = now() - next;
    if (next === this.t) return;
    this.t = next;
    this.emit();
    if (!this.live) this.emitState();
  }

  private tick = () => {
    if (!this.isPlaying) return;
    const { duration, loop } = this.config;
    let t = now() - this.origin;
    if (t >= duration) {
      if (!loop) {
        this.t = duration;
        this.emit();
        this.pause();
        return;
      }
      t %= duration;
      this.origin = now() - t;
    }
    const f = 1000 / Math.max(1, this.config.fps);
    const frame = Math.min(duration, Math.floor(t / f) * f);
    if (frame !== this.t) {
      this.t = frame;
      this.emit();
    }
    this.schedule();
  };

  private schedule() {
    this.handle = typeof requestAnimationFrame === "function" ? requestAnimationFrame(this.tick) : (setTimeout(this.tick, 16) as unknown as number);
  }
  private unschedule() {
    if (this.handle === null) return;
    if (typeof cancelAnimationFrame === "function") cancelAnimationFrame(this.handle);
    clearTimeout(this.handle);
    this.handle = null;
  }

  play() {
    if (this.isPlaying) return;
    // From the end, play starts over.
    if (this.t >= this.config.duration) {
      this.t = 0;
      this.emit();
    }
    this.isPlaying = true;
    this.origin = now() - this.t;
    this.emitState();
    this.schedule();
  }

  pause() {
    if (!this.isPlaying) return;
    this.isPlaying = false;
    this.unschedule();
    this.emitState();
  }

  toggle() {
    if (this.isPlaying) this.pause();
    else this.play();
  }

  /** The playhead is being dragged: playback stops, and the editor waits for it to be let go. */
  scrubStart() {
    this.pause();
    if (this.isScrubbing) return;
    this.isScrubbing = true;
    this.emitState();
  }
  scrubEnd() {
    if (!this.isScrubbing) return;
    this.isScrubbing = false;
    this.emitState();
  }

  /** Stop everything (the editor is leaving Motion mode). */
  dispose() {
    this.isPlaying = false;
    this.isScrubbing = false;
    this.unschedule();
  }
}
