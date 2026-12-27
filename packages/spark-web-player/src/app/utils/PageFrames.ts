const STALL_MS = 50;

export interface FrameWaiter {
  awaitsFrame?: boolean;
}

export class PageFrames {
  constructor(protected readonly _document: () => Document | undefined) {}

  get hidden(): boolean {
    return this._document()?.hidden === true;
  }

  preciseNow(now: number): number {
    const view = this._document()?.defaultView as (Window & typeof globalThis) | null | undefined;
    const Timeline = view?.DocumentTimeline;
    if (!view || typeof Timeline !== "function" || !(view.document.timeline instanceof Timeline)) {
      return now;
    }
    return Math.max(now, view.performance.now());
  }

  missed(): number {
    const painted = Number(this._document()?.timeline?.currentTime ?? 0);
    return this.preciseNow(painted) - painted;
  }

  stalled(): boolean {
    return !this.hidden && this.missed() > STALL_MS;
  }

  next(waiter: FrameWaiter, resume: () => void): void {
    const page = this._document()!;
    let resumed = false;
    const run = () => {
      if (resumed) {
        return;
      }
      resumed = true;
      page.removeEventListener("visibilitychange", hide);
      waiter.awaitsFrame = false;
      resume();
    };
    const hide = () => {
      if (page.hidden) {
        run();
      }
    };
    page.addEventListener("visibilitychange", hide);
    page.defaultView!.requestAnimationFrame(run);
  }

  awaits(waiter: FrameWaiter, resume: () => void): boolean {
    if (waiter.awaitsFrame === undefined && this.stalled()) {
      waiter.awaitsFrame = true;
      this.next(waiter, resume);
    }
    return waiter.awaitsFrame === true && !this.hidden;
  }
}
