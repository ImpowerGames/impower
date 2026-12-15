import { clearTimeout as realClearTimeout, setTimeout as realSetTimeout } from "node:timers";
import { afterAll, describe, expect, test, vi } from "vitest";
// @ts-expect-error untyped ESM runner script
import RpcSafeTestRunner from "../../../scripts/vitest-rpc-safe-runner.mjs";

const realHrtime = process.hrtime.bigint.bind(process);

function busySpinMs(ms: number): void {
  const end = realHrtime() + BigInt(ms) * 1_000_000n;
  while (realHrtime() < end) {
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

  let fakeTimerTicks = 0;
  let fakeTimerProbe: ReturnType<typeof setTimeout> | undefined;

  test("fake timers active across a test boundary do not stall the runner and still yield", () => {
    vi.useFakeTimers();
    fakeTimerTicks = 0;
    fakeTimerProbe = realSetTimeout(() => {
      fakeTimerTicks += 1;
    }, 5);
    busySpinMs(220);
    expect(vi.isFakeTimers()).toBe(true);
  });

  test("continues normally after fake timers are restored", () => {
    try {
      expect(vi.isFakeTimers()).toBe(true);
      expect(fakeTimerTicks).toBeGreaterThan(0);
    } finally {
      if (fakeTimerProbe) {
        realClearTimeout(fakeTimerProbe);
        fakeTimerProbe = undefined;
      }
      vi.useRealTimers();
    }
    expect(vi.isFakeTimers()).toBe(false);
  });
});

describe("RpcSafeTestRunner onTaskUpdate tracking and draining", () => {
  function createStubRunner() {
    const runner = Object.create(RpcSafeTestRunner.prototype);
    runner.config = { clearMocks: false, mockReset: false, restoreMocks: false, unstubEnvs: false, unstubGlobals: false };
    runner.snapshotClient = { clear() {} };
    runner.workerState = { current: undefined };
    runner.cancelRun = false;
    runner._lastYieldNs = process.hrtime.bigint();
    runner._pendingTaskUpdates = new Set();
    runner._trackingTaskUpdates = false;
    return runner;
  }

  test("forwards all arguments and drains chained in-flight onTaskUpdate calls before starting the next test", async () => {
    const runner = createStubRunner();
    const received: unknown[][] = [];
    let resolveFirst!: () => void;
    let resolveSecond!: () => void;
    const first = new Promise<void>((resolve) => {
      resolveFirst = resolve;
    });
    const second = new Promise<void>((resolve) => {
      resolveSecond = resolve;
    });
    let calls = 0;
    runner.onTaskUpdate = (...args: unknown[]) => {
      received.push(args);
      calls += 1;
      return calls === 1 ? first : second;
    };
    runner.onBeforeRunFiles([]);

    const p1 = runner.onTaskUpdate([["t1", { state: "run" }, {}]], [{ type: "test-prepare" }]);
    p1.then(() => {
      runner.onTaskUpdate([["t1", { state: "pass" }, {}]], [{ type: "test-finished" }]);
    });

    let startedNext = false;
    const beforeNext = runner.onBeforeRunTask({ mode: "run" }).then(() => {
      startedNext = true;
    });

    await new Promise((resolve) => setTimeout(resolve, 15));
    expect(startedNext).toBe(false);

    resolveFirst();
    await new Promise((resolve) => setTimeout(resolve, 15));
    expect(startedNext).toBe(false);

    resolveSecond();
    await beforeNext;
    expect(startedNext).toBe(true);
    expect(received).toHaveLength(2);
    expect(received[0]).toEqual([[["t1", { state: "run" }, {}]], [{ type: "test-prepare" }]]);
    expect(received[1]).toEqual([[["t1", { state: "pass" }, {}]], [{ type: "test-finished" }]]);
  });

  test("propagates an in-flight onTaskUpdate rejection out of onBeforeRunTask", async () => {
    const runner = createStubRunner();
    runner.onTaskUpdate = () => Promise.reject(new Error("rpc failed"));
    runner.onBeforeRunFiles([]);

    const p = runner.onTaskUpdate([["t1", { state: "run" }, {}]]);
    p.catch(() => {});

    await expect(runner.onBeforeRunTask({ mode: "run" })).rejects.toThrow("rpc failed");
    expect(runner._pendingTaskUpdates.size).toBe(0);
  });
});
