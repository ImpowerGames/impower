import { mock } from "node:test";

export async function withReservationClock(run) {
  let now = Date.now();
  const advance = ms => { now += ms; };
  const clock = mock.method(Date, "now", () => now);
  const wait = mock.method(Atomics, "wait", (_array, _index, _expected, ms) => {
    advance(ms);
    return "timed-out";
  });
  const timer = mock.method(globalThis, "setTimeout", (callback, ms, ...args) => {
    advance(ms);
    return setImmediate(callback, ...args);
  });
  try {
    return await run(advance);
  } finally {
    timer.mock.restore();
    wait.mock.restore();
    clock.mock.restore();
  }
}
