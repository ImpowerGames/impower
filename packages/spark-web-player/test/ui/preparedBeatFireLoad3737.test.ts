// @vitest-environment node
import { describe, expect, test } from "vitest";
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
  stream.thread.messages #height=240px {
    template.dialogue.bubble { text }
  }
}

define stream.phone {
  advance = "auto"
  pause = "0.6s"
  stack = "bottom"
}

define style.thread {
  overflow_y = "auto"
  pointer_events = "auto"
}

define style.messages {
  gap = "6px"
}

define style.bubble {
  min_height = "50px"
  transition_property = "opacity, translate, layout"
  transition_duration = "0.38s"
  transition_timing_function = "linear"
  (@initial) { opacity = 0, translate = "0 12px" }
}

scene start
  [[open phone]]
${Array.from({ length: 24 }, (_, i) => `  RAFFLES: ${message(i + 1)}${i === 23 ? " >" : ""}`).join("\n")}
end
`;

const browser = streamStackBrowser();

describe("prepared beat fire probe under slow frames (I-3737)", () => {
  test("does not attribute a subsequent animation frame's LayoutMotion.update to the firing task when a frame stalls past the fire timer", async () => {
    const page = await browser.open(SCRIPT);
    await call(page, "follow", message(12));
    await page.evaluate(() => {
      const origSetTimeout = window.setTimeout.bind(window);
      let stalled = 0;
      window.setTimeout = ((fn: TimerHandler, delay?: number, ...args: unknown[]) => {
        if (delay === 100 && stalled < 3) {
          stalled += 1;
          origSetTimeout(() => {
            const until = performance.now() + 120;
            while (performance.now() < until) {
              continue;
            }
          }, 0);
        }
        return origSetTimeout(fn, delay, ...args);
      }) as typeof window.setTimeout;
    });
    const result = await call<FireReads>(page, "readsAfterFire", message(20));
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
});
