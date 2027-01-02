import { Coordinator } from "@impower/spark-engine/src/game/core/classes/Coordinator";
import { createDOMHarness, flushMicrotasks, untilShown } from "./domTestHarness";

export class FakeTransition {
  transitionProperty: string;
  playState: AnimationPlayState = "running";
  replaceState: AnimationReplaceState = "active";
  playbackRate = 1;
  protected _startTime: number | null = 0;
  get startTime(): number | null {
    return this._startTime;
  }
  set startTime(time: number | null) {
    this._startTime = time;
    if (time != null && this.playState === "paused") {
      this.playState = "running";
    }
  }
  currentTime: number | null = 0;
  timeline = { currentTime: 0 };
  finished: Promise<FakeTransition>;
  effect: { target: Element; getComputedTiming: () => { endTime: number } };
  protected done!: () => void;
  constructor(target: Element, property: string, duration: number) {
    this.transitionProperty = property;
    this.effect = { target, getComputedTiming: () => ({ endTime: duration }) };
    this.finished = new Promise((resolve) => {
      this.done = () => {
        this.playState = "finished";
        resolve(this);
      };
    });
  }
  finish() {
    this.done();
  }
  pause() {
    this.playState = "paused";
    this._startTime = null;
  }
  cancel() {
    this.playState = "idle";
  }
}

export type DOMHarness = ReturnType<typeof createDOMHarness>;

export async function playBeat(h: DOMHarness, beat: Record<string, unknown>) {
  const coordinator = new Coordinator(h.game, { end: 0, ...beat } as any);
  for (let i = 0; i < 10; i += 1) {
    await flushMicrotasks();
    coordinator.onUpdate({ deltaMS: 0 } as any);
  }
  await flushMicrotasks(10);
  await untilShown(h.overlay);
  await flushMicrotasks(20);
}
