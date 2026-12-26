import { mock } from "node:test";

export async function withReservationClock(run) {
  let now = Date.now(), elapsed = Math.ceil(performance.now());
  const advance = ms => { now += ms;elapsed += ms; };
  const setBack = ms => { now -= ms; };
  const clock = mock.method(Date, "now", () => now);
  const stopwatch = mock.method(performance, "now", () => elapsed);
  const wait = mock.method(Atomics, "wait", (_array, _index, _expected, ms) => {
    advance(ms);
    return "timed-out";
  });
  const timer = mock.method(globalThis, "setTimeout", (callback, ms, ...args) => {
    advance(ms);
    return setImmediate(callback, ...args);
  });
  try {
    return await run(advance, setBack);
  } finally {
    timer.mock.restore();
    wait.mock.restore();
    stopwatch.mock.restore();
    clock.mock.restore();
  }
}
