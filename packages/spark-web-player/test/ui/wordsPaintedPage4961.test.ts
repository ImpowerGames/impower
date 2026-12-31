import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { WordsPainted } from "../../src/app/managers/WordsPainted";

const page = () => {
  const listeners = new Set<unknown>();
  const frames: (() => void)[] = [];
  const document = {
    visibilityState: "visible",
    addEventListener: (_: string, listener: unknown) => listeners.add(listener),
    removeEventListener: (_: string, listener: unknown) => listeners.delete(listener),
    defaultView: { requestAnimationFrame: (run: () => void) => frames.push(run) },
  };
  let overlay: HTMLElement | undefined = { ownerDocument: document } as unknown as HTMLElement;
  const words = new WordsPainted({ overlay: () => overlay, waiting: () => true, holds: () => false });
  return { words, listeners, frames, dispose: () => (overlay = undefined) };
};

const settle = async () => {
  for (let i = 0; i < 5; i += 1) {
    await new Promise((resolve) => setImmediate(resolve));
  }
};

describe("a page asked whether a line's words are painted (I-4961)", () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  test("answers and asks for no more frames once its player is gone, though the game was paused", async () => {
    const { words, frames, dispose } = page();
    const answered = vi.fn();
    void words.painted().then(answered);
    frames.shift()!();
    await settle();
    expect([answered.mock.calls.length, frames.length]).toEqual([0, 1]);
    dispose();
    frames.shift()!();
    await settle();
    expect([answered.mock.calls.length, frames.length]).toEqual([1, 0]);
  });

  test("answers without a frame when none comes, and leaves no listener behind", async () => {
    const { words, listeners } = page();
    const answered = vi.fn();
    void words.painted().then(answered);
    expect(listeners.size).toBe(1);
    await vi.advanceTimersByTimeAsync(1000);
    expect([answered.mock.calls.length, listeners.size]).toEqual([1, 0]);
  });
});
