import { afterEach, describe, expect, it, vi } from "vitest";
import { MotionClock } from "./clock";

afterEach(() => vi.useRealTimers());

describe("the motion clock", () => {
  it("seeks to frames inside the motion and tells who listens", () => {
    const clock = new MotionClock();
    clock.configure({ duration: 2000, fps: 10, loop: true });
    const time = vi.fn();
    const state = vi.fn();
    clock.subscribe(time);
    clock.onState(state);
    clock.seek(1234);
    expect(clock.getTime()).toBe(1200);
    clock.seek(-50);
    expect(clock.getTime()).toBe(0);
    clock.seek(99999);
    expect(clock.getTime()).toBe(2000);
    expect(time).toHaveBeenCalledTimes(3);
    expect(state).toHaveBeenCalledTimes(3);
    clock.seek(2000);
    expect(time).toHaveBeenCalledTimes(3);
  });

  it("keeps the editor waiting while the playhead is dragged", () => {
    const clock = new MotionClock();
    const state = vi.fn();
    clock.onState(state);
    clock.scrubStart();
    expect(clock.live).toBe(true);
    state.mockClear();
    clock.seek(500);
    clock.seek(1000);
    expect(state).not.toHaveBeenCalled();
    clock.scrubEnd();
    expect(clock.live).toBe(false);
    expect(state).toHaveBeenCalledTimes(1);
  });

  it("pulls the time back when the motion gets shorter", () => {
    const clock = new MotionClock();
    clock.seek(4000);
    clock.configure({ duration: 1000, fps: 30, loop: true });
    expect(clock.getTime()).toBe(1000);
  });

  it("plays in real time, stops at the end without loop and starts over from there", () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "requestAnimationFrame", "cancelAnimationFrame", "performance", "Date"] });
    const clock = new MotionClock();
    clock.configure({ duration: 1000, fps: 10, loop: false });
    clock.play();
    expect(clock.playing).toBe(true);
    vi.advanceTimersByTime(450);
    expect(clock.getTime()).toBe(400);
    clock.pause();
    vi.advanceTimersByTime(300);
    expect(clock.getTime()).toBe(400);
    clock.play();
    vi.advanceTimersByTime(2000);
    expect(clock.playing).toBe(false);
    expect(clock.getTime()).toBe(1000);
    clock.play();
    expect(clock.getTime()).toBe(0);
    clock.dispose();
  });

  it("goes round when looping", () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "requestAnimationFrame", "cancelAnimationFrame", "performance", "Date"] });
    const clock = new MotionClock();
    clock.configure({ duration: 1000, fps: 10, loop: true });
    clock.play();
    vi.advanceTimersByTime(1250);
    expect(clock.playing).toBe(true);
    expect(clock.getTime()).toBeLessThan(400);
    clock.dispose();
  });
});
