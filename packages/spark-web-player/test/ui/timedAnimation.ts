import { vi } from "vitest";
import { flushMicrotasks, type DOMHarness } from "./domTestHarness";

export const timeline = { currentTime: 0 };

export class TimedEffect {
  animation?: { currentTime: number | null };
  constructor(
    public target: Element,
    public keyframes: unknown,
    public timing: EffectTiming = {},
  ) {}
  getKeyframes() {
    const frames = Array.isArray(this.keyframes)
      ? this.keyframes
      : this.keyframes
        ? [this.keyframes]
        : [];
    return frames.map((frame) => ({ ...(frame as object) }));
  }
  setKeyframes(keyframes: unknown) {
    this.keyframes = keyframes;
  }
  getTiming() {
    return this.timing;
  }
  getComputedTiming() {
    const {
      delay = 0,
      duration = 0,
      endDelay = 0,
      fill = "auto",
      iterations = 1,
    } = this.timing;
    const length = Number(duration);
    const activeDuration =
      iterations === Infinity
        ? length > 0
          ? Infinity
          : 0
        : length * Number(iterations);
    const time = this.animation?.currentTime;
    let progress: number | null = null;
    if (time != null) {
      const active = time - delay;
      if (active < 0) {
        progress = fill === "backwards" || fill === "both" ? 0 : null;
      } else if (active >= activeDuration) {
        progress = fill === "forwards" || fill === "both" ? 1 : null;
      } else if (length > 0) {
        progress = (active % length) / length;
      }
    }
    return { endTime: delay + activeDuration + endDelay, progress, iterations };
  }
}

export const animations: TimedAnimation[] = [];

export class TimedAnimation {
  timeline = timeline;
  playbackRate = 1;
  replaceState = "active";
  finished!: Promise<TimedAnimation>;
  protected _start: number | null = null;
  protected _hold: number | null = null;
  protected _isFinished = false;
  protected _settle!: () => void;
  protected _fail!: (reason: unknown) => void;
  constructor(public effect: TimedEffect) {
    effect.animation = this;
    this.renew();
    animations.push(this);
  }
  protected renew() {
    this.finished = new Promise((resolve, reject) => {
      this._settle = () => resolve(this);
      this._fail = reject;
    });
    this.finished.catch(() => {});
  }
  get end() {
    return this.effect.getComputedTiming().endTime;
  }
  get startTime() {
    return this._start;
  }
  set startTime(value: number | null) {
    this._start = value;
    if (value != null) {
      this._hold = null;
    }
    this.update(true);
  }
  get currentTime(): number | null {
    if (this._hold != null) {
      return this._hold;
    }
    if (this._start == null) {
      return null;
    }
    return (timeline.currentTime - this._start) * this.playbackRate;
  }
  set currentTime(value: number) {
    if (this._hold != null || this._start == null) {
      this._hold = value;
    } else {
      this._start = timeline.currentTime - value / this.playbackRate;
    }
    this.update(true);
  }
  get playState() {
    const time = this.currentTime;
    if (time == null) {
      return "idle";
    }
    if (this._start == null) {
      return "paused";
    }
    return time >= this.end ? "finished" : "running";
  }
  play() {
    const time = this.currentTime;
    const seek = time == null || time < 0 || time >= this.end ? 0 : time;
    this._start = timeline.currentTime - seek / this.playbackRate;
    this._hold = null;
    this.update(true);
  }
  persist() {
    this.replaceState = "persisted";
  }
  pause() {
    const time = this.currentTime ?? 0;
    this._start = null;
    this._hold = time;
    this.update();
  }
  finish() {
    this._start = timeline.currentTime - this.end / this.playbackRate;
    this._hold = null;
    this.update(true);
  }
  cancel() {
    this._start = null;
    this._hold = null;
    this._isFinished = false;
    this._fail(new Error("cancelled"));
    this.renew();
  }
  update(didSeek = false) {
    if (this._start != null) {
      const unconstrained = didSeek
        ? this.currentTime!
        : (timeline.currentTime - this._start) * this.playbackRate;
      if (unconstrained >= this.end) {
        this._hold = didSeek ? unconstrained : this.end;
      } else {
        if (didSeek && this._hold != null) {
          this._start = timeline.currentTime - this._hold / this.playbackRate;
        }
        this._hold = null;
      }
    }
    const finished = this.playState === "finished";
    if (finished && !this._isFinished) {
      this._settle();
    } else if (!finished && this._isFinished) {
      this.renew();
    }
    this._isFinished = finished;
  }
}

export function useTimedAnimations(h: DOMHarness): () => void {
  const g = globalThis as any;
  const saved = {
    Animation: g.Animation,
    KeyframeEffect: g.KeyframeEffect,
    getComputedStyle: g.getComputedStyle,
  };
  const win = h.overlay.ownerDocument.defaultView!;
  g.Animation = TimedAnimation;
  g.KeyframeEffect = TimedEffect;
  g.getComputedStyle = win.getComputedStyle.bind(win);
  Object.defineProperty(h.overlay.ownerDocument, "timeline", {
    configurable: true,
    value: timeline,
  });
  timeline.currentTime = 0;
  animations.length = 0;
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  (h.game.context.system as any).previewing = undefined;
  h.ui.onUpdate({ elapsedTime: 0 } as never);
  return () => {
    Object.assign(g, saved);
    animations.length = 0;
  };
}

export async function advanceTo(time: number): Promise<void> {
  const delta = time - timeline.currentTime;
  timeline.currentTime = time;
  vi.advanceTimersByTime(delta);
  for (const animation of animations) {
    animation.update();
  }
  await flushMicrotasks(40);
}