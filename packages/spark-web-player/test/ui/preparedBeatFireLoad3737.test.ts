// @vitest-environment node
import { describe, expect, test } from "vitest";
import type { Page } from "playwright";
import { FRAME_MS } from "./harness/frameControl";
import { call, streamStackBrowser } from "./harness/streamStackBrowser";

interface FireReads {
  fires: number;
  deferred: number;
  moved: number;
  reads: Record<string, number>;
  scrollEventReads: Record<string, number>;
}

const message = (n: number) => `message ${n}`;

const SCRIPT = `define character.RAFFLES {
  name = "Raffles"
}

layout phone {
  stream.thread.messages #advance=auto #pause=0.6s #stack=bottom #height=240px {
    template.bubble #kind=dialogue { text }
  }
}

define style.phone {
  (>> thread) {
    overflow_y = "auto"
    pointer_events = "auto"
  }
  (>> messages) {
    gap = "6px"
  }
  (>> bubble) {
    min_height = "50px"
    transition_property = "opacity, translate, layout"
    transition_duration = "0.38s"
    transition_timing_function = "linear"
    (@initial) { opacity = 0, translate = "0 12px" }
  }
}

scene start
  [[open phone]]
${Array.from({ length: 24 }, (_, i) => `  RAFFLES: ${message(i + 1)}${i === 23 ? " >" : ""}`).join("\n")}
end
`;

const browser = streamStackBrowser();
const drivenBrowser = streamStackBrowser({ frameControl: true });

const LONGER_THAN_SLIDE_MS = 500;

interface LateFrames {
  held: number;
  lateReads: number;
  injected: number;
  justFired: boolean;
  justOpened: boolean;
}

const holdClearTimers = (page: Page, injectRead: boolean) =>
  page.evaluate(
    (injectRead) => {
      const target = document.querySelector<HTMLElement>("#game-ui .stream")!;
      const counts = { held: 0, lateReads: 0, injected: 0, justFired: false, justOpened: false };
      (window as unknown as { __lateFrames: typeof counts }).__lateFrames = counts;
      const origSetTimeout = window.setTimeout.bind(window);
      const origRaf = window.requestAnimationFrame.bind(window);
      const origMark = performance.mark.bind(performance);
      const origPlay = Animation.prototype.play;
      let justFired = false;
      let holding = 0;
      Animation.prototype.play = function (this: Animation) {
        origPlay.call(this);
        this.finished.then(
          () => {
            if (holding > 0) {
              counts.lateReads += 1;
              void target.scrollHeight;
            }
          },
          () => undefined,
        );
      };
      performance.mark = ((name: string, options?: PerformanceMarkOptions) => {
        const mark = origMark(name, options);
        if (name.includes("fired")) {
          justFired = true;
          counts.justFired = true;
          if (injectRead) {
            queueMicrotask(() => {
              counts.injected += 1;
              void target.scrollHeight;
            });
          }
        }
        return mark;
      }) as typeof performance.mark;
      window.setTimeout = ((fn: TimerHandler, delay?: number, ...args: unknown[]) => {
        if (!justFired || delay !== 0) {
          return origSetTimeout(fn, delay, ...args);
        }
        counts.held += 1;
        holding += 1;
        return origRaf(() => {
          justFired = false;
          origRaf(() => {
            holding -= 1;
            origSetTimeout(fn, 0, ...args);
          });
        });
      }) as typeof window.setTimeout;
    },
    injectRead,
  );

const withholdFrameAfterOpening = (page: Page) => () =>
  page.evaluate(
    ({ usual, late }) => {
      const counts = (window as unknown as { __lateFrames: LateFrames }).__lateFrames;
      const interval = counts.justOpened ? late : usual;
      counts.justOpened = counts.justFired;
      counts.justFired = false;
      return interval;
    },
    { usual: FRAME_MS, late: LONGER_THAN_SLIDE_MS },
  );

const readLateFrames = (page: Page) =>
  page.evaluate(() => (window as unknown as { __lateFrames: LateFrames }).__lateFrames);

describe("prepared beat fire probe under slow frames (I-3737)", () => {
  test("does not attribute a subsequent animation frame's LayoutMotion.update to the firing task when a frame stalls past the fire timer", async () => {
    const page = await browser.open(SCRIPT);
    await call(page, "follow", message(12));
    await page.evaluate(() => {
      const origSetTimeout = window.setTimeout.bind(window);
      let stalled = 0;
      (window as unknown as { __stalledCount: number }).__stalledCount = 0;
      window.setTimeout = ((fn: TimerHandler, delay?: number, ...args: unknown[]) => {
        if (typeof delay === "number" && delay > 0 && stalled < 3) {
          stalled += 1;
          (window as unknown as { __stalledCount: number }).__stalledCount = stalled;
          const stallMs = delay + 20;
          origSetTimeout(() => {
            const until = performance.now() + stallMs;
            while (performance.now() < until) {
              continue;
            }
          }, 0);
        }
        return origSetTimeout(fn, delay, ...args);
      }) as typeof window.setTimeout;
    });
    const result = await call<FireReads>(page, "readsAfterFire", message(20));
    const stalled = await page.evaluate(() => (window as unknown as { __stalledCount: number }).__stalledCount);
    expect(stalled, "frames stalled past the fallback fire timer").toBe(3);
    expect(result.fires, "beats fired while the thread grew").toBeGreaterThanOrEqual(6);
    expect(result.moved, "beats whose thread slid").toBeGreaterThanOrEqual(6);
    expect(result.deferred, "beats that fired after the task that prepared them").toBeGreaterThanOrEqual(result.moved);
    expect(result.reads, "layout reads and measures after a fired mark").toEqual({});
    await page.close();
  }, 120_000);

  test("does not attribute a subsequent animation frame's LayoutMotion.update when an rAF-fired beat's clear timer lags behind the next frame", async () => {
    const page = await browser.open(SCRIPT);
    await call(page, "follow", message(12));
    await page.evaluate(() => {
      const origSetTimeout = window.setTimeout.bind(window);
      const origRaf = window.requestAnimationFrame.bind(window);
      const origMark = performance.mark.bind(performance);
      let inRaf = false;
      let firedInRaf = false;
      let delayedClears = 0;
      (window as unknown as { __delayedClears: number }).__delayedClears = 0;
      window.requestAnimationFrame = ((callback: FrameRequestCallback) =>
        origRaf((time) => {
          const prev = inRaf;
          inRaf = true;
          try {
            callback(time);
          } finally {
            inRaf = prev;
            firedInRaf = false;
          }
        })) as typeof window.requestAnimationFrame;
      performance.mark = ((name: string, options?: PerformanceMarkOptions) => {
        const mark = origMark(name, options);
        if (inRaf && name.includes("fired")) {
          firedInRaf = true;
        }
        return mark;
      }) as typeof performance.mark;
      window.setTimeout = ((fn: TimerHandler, delay?: number, ...args: unknown[]) => {
        if (firedInRaf && (delay === 0 || delay === undefined) && delayedClears < 3) {
          firedInRaf = false;
          delayedClears += 1;
          (window as unknown as { __delayedClears: number }).__delayedClears = delayedClears;
          return origRaf(() => {
            origRaf(() => {
              origSetTimeout(fn, 0, ...args);
            });
          });
        }
        return origSetTimeout(fn, delay, ...args);
      }) as typeof window.setTimeout;
    });
    const result = await call<FireReads>(page, "readsAfterFire", message(20));
    const delayedClears = await page.evaluate(() => (window as unknown as { __delayedClears: number }).__delayedClears);
    expect(delayedClears, "rAF-fired clear timers delayed past the next frame").toBe(3);
    expect(result.fires, "beats fired while the thread grew").toBeGreaterThanOrEqual(6);
    expect(result.moved, "beats whose thread slid").toBeGreaterThanOrEqual(6);
    expect(result.deferred, "beats that fired after the task that prepared them").toBeGreaterThanOrEqual(result.moved);
    expect(result.reads, "layout reads and measures after a fired mark").toEqual({});
    await page.close();
  }, 120_000);

  test("still records layout reads from microtasks triggered during the firing task", async () => {
    const page = await browser.open(SCRIPT);
    await call(page, "follow", message(12));
    await page.evaluate(() => {
      const target = document.querySelector<HTMLElement>("#game-ui .stream")!;
      let injected = false;
      const origMark = performance.mark.bind(performance);
      performance.mark = ((name: string, options?: PerformanceMarkOptions) => {
        const mark = origMark(name, options);
        if (!injected && name.includes("fired")) {
          injected = true;
          queueMicrotask(() => {
            void target.scrollHeight;
          });
        }
        return mark;
      }) as typeof performance.mark;
    });
    const result = await call<FireReads>(page, "readsAfterFire", message(16));
    expect(result.fires, "beats fired while the thread grew").toBeGreaterThanOrEqual(2);
    expect(result.reads["scrollHeight"], "microtask layout read after a fired mark").toBeGreaterThanOrEqual(1);
    await page.close();
  }, 120_000);

  test("still records layout reads from a trailing requestAnimationFrame callback in the same firing frame", async () => {
    const page = await browser.open(SCRIPT);
    await call(page, "follow", message(12));
    await page.evaluate(() => {
      const target = document.querySelector<HTMLElement>("#game-ui .stream")!;
      const origRaf = window.requestAnimationFrame.bind(window);
      const origMark = performance.mark.bind(performance);
      let currentFrame: number | null = null;
      let firedFrame: number | null = null;
      let injected = false;
      (window as unknown as { __sameFrameInjected: boolean }).__sameFrameInjected = false;
      window.requestAnimationFrame = ((callback: FrameRequestCallback) => {
        const id = origRaf((time) => {
          const prev = currentFrame;
          currentFrame = time;
          try {
            callback(time);
          } finally {
            currentFrame = prev;
          }
        });
        if (!injected) {
          origRaf((time) => {
            if (!injected && firedFrame !== null && firedFrame === time) {
              injected = true;
              (window as unknown as { __sameFrameInjected: boolean }).__sameFrameInjected = true;
              void target.scrollHeight;
            }
          });
        }
        return id;
      }) as typeof window.requestAnimationFrame;
      performance.mark = ((name: string, options?: PerformanceMarkOptions) => {
        const mark = origMark(name, options);
        if (!injected && currentFrame !== null && name.includes("fired")) {
          firedFrame = currentFrame;
        }
        return mark;
      }) as typeof performance.mark;
    });
    const result = await call<FireReads>(page, "readsAfterFire", message(16));
    const injected = await page.evaluate(() => (window as unknown as { __sameFrameInjected: boolean }).__sameFrameInjected);
    expect(injected, "trailing same-frame rAF read executed").toBe(true);
    expect(result.fires, "beats fired while the thread grew").toBeGreaterThanOrEqual(2);
    expect(result.reads["scrollHeight"], "same-frame trailing rAF layout read after a fired mark").toBeGreaterThanOrEqual(1);
    await page.close();
  }, 120_000);

  test("does not attribute the work that follows a slide's end to the firing task when no frame follows the slide's first until it is over (I-4130)", async () => {
    const { page, frames } = await drivenBrowser.openDriven(SCRIPT);
    await call(page, "follow", message(12));
    await holdClearTimers(page, false);
    frames.spaceBy(withholdFrameAfterOpening(page));
    const result = await call<FireReads>(page, "readsAfterFire", message(20));
    const late = await readLateFrames(page);
    expect(late.held, "fires whose clear timer waited past the late frame").toBeGreaterThanOrEqual(6);
    expect(late.lateReads, "layout reads at a slide's end, before the held clear timer runs").toBeGreaterThanOrEqual(6);
    expect(result.moved, "beats whose thread slid").toBeGreaterThanOrEqual(6);
    expect(result.reads, "layout reads and measures after a fired mark").toEqual({});
  }, 120_000);

  test("records exactly the firing task's own layout reads when no frame follows the slide's first until it is over (I-4130)", async () => {
    const { page, frames } = await drivenBrowser.openDriven(SCRIPT);
    await call(page, "follow", message(12));
    await holdClearTimers(page, true);
    frames.spaceBy(withholdFrameAfterOpening(page));
    const result = await call<FireReads>(page, "readsAfterFire", message(20));
    const late = await readLateFrames(page);
    expect(late.injected, "layout reads injected into a firing task").toBeGreaterThanOrEqual(6);
    expect(late.lateReads, "layout reads at a slide's end, before the held clear timer runs").toBeGreaterThanOrEqual(6);
    expect(result.reads, "layout reads and measures after a fired mark").toEqual({ scrollHeight: late.injected });
  }, 120_000);
});
