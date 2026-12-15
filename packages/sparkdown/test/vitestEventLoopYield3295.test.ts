import { afterAll, describe, expect, test, vi } from "vitest";

function busySpinMs(ms: number): void {
  const end = performance.now() + ms;
  while (performance.now() < end) {
  }
}

describe("vitest worker yields to the event loop between microtask-chained tests", () => {
  let ticks = 0;
  let timer: ReturnType<typeof setTimeout> | undefined;

  function scheduleHeartbeat(): void {
    timer = setTimeout(() => {
      ticks += 1;
      scheduleHeartbeat();
    }, 5);
  }

  afterAll(() => {
    vi.useRealTimers();
    if (timer) {
      clearTimeout(timer);
      timer = undefined;
    }
  });

  test("triggers an initial macrotask turn and starts the heartbeat", async () => {
    await new Promise((resolve) => setTimeout(resolve, 20));
    ticks = 0;
    scheduleHeartbeat();
    expect(ticks).toBe(0);
  });

  for (let i = 0; i < 12; i += 1) {
    test(`microtask-only case ${i + 1}`, async () => {
      await Promise.resolve();
      busySpinMs(30);
      expect(i).toBeGreaterThanOrEqual(0);
    });
  }

  test("the event loop turned at least once during the chained cases", () => {
    if (timer) {
      clearTimeout(timer);
      timer = undefined;
    }
    expect(ticks).toBeGreaterThan(0);
  });

  test("fake timers active across a test boundary do not stall the runner", () => {
    vi.useFakeTimers();
    busySpinMs(220);
    expect(vi.isFakeTimers()).toBe(true);
  });

  test("continues normally after fake timers are restored", () => {
    try {
      expect(vi.isFakeTimers()).toBe(true);
    } finally {
      vi.useRealTimers();
    }
    expect(vi.isFakeTimers()).toBe(false);
  });
});
