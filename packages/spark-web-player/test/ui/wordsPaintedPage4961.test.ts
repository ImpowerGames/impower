import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { WordsPaintedMessage } from "../../../spark-engine/src/game/modules/ui/classes/messages/WordsPaintedMessage";
import { WordsPainted } from "../../src/app/managers/WordsPainted";
import { createDOMHarness } from "./domTestHarness";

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

test("a player that is stopped while its game is paused answers and asks for no more frames (I-4961)", async () => {
  const h = createDOMHarness("SAM: One.\n", 0, { compose: true });
  await h.ready;
  const view = h.overlay.ownerDocument.defaultView as any;
  const frames: (() => void)[] = [];
  view.requestAnimationFrame = (run: () => void) => frames.push(run);
  const nextFrame = async () => {
    frames.splice(0).forEach((run) => run());
    await settle();
  };
  const answered = vi.fn();
  h.ui.onPause();
  void h.ui.onReceiveRequest(WordsPaintedMessage.type.request({}) as never).then(answered);
  await nextFrame();
  expect([answered.mock.calls.length, frames.length]).toEqual([0, 1]);
  h.ui.onDispose();
  await nextFrame();
  expect([answered.mock.calls.length, frames.length]).toEqual([1, 0]);
});

test("words without ink are over on a page that cannot tell what is animated (I-4961)", async () => {
  const { overlay } = createDOMHarness("SAM: One.\n", 0, { compose: true });
  const page = overlay.ownerDocument;
  (page.defaultView as any).requestAnimationFrame = (run: () => void) => setTimeout(run);
  const text = page.createElement("div");
  text.innerHTML = '<span class="textletter" style="opacity: 0">O</span>';
  overlay.append(text);
  const words = new WordsPainted({ overlay: () => overlay, waiting: () => false, holds: () => false });
  words.written([text]);
  await expect(words.painted()).resolves.toBeUndefined();
});
