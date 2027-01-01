import { setInterval as realSetInterval } from "node:timers";
import { afterAll, describe, expect, test } from "vitest";

const BUSY_MS = 250;
const CASES = 6;

function busySpin(ms: number): void {
  const end = performance.now() + ms;
  while (performance.now() < end) {
  }
}

describe("the test worker answers Vitest between tests that never wait (I-4220)", () => {
  let turns = 0;
  const heartbeat = realSetInterval(() => {
    turns += 1;
  }, 1);

  afterAll(() => {
    clearInterval(heartbeat);
  });

  test("starts the count", () => {
    turns = 0;
    busySpin(BUSY_MS);
  });

  for (let i = 1; i <= CASES; i += 1) {
    test(`the event loop ran before busy test ${i}`, () => {
      expect(turns).toBeGreaterThanOrEqual(i);
      busySpin(BUSY_MS);
    });
  }
});
