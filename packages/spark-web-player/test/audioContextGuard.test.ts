import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { Application } from "../src/app/Application";
import { createFrameClock } from "../src/app/frameClock";
import { captureProperty, restoreProperty } from "./ui/domGlobalsRegistry";

const setAudioContext = Application.prototype.setAudioContext;

const page = document as unknown as Record<string, unknown>;

let pending: (() => void)[];
let timeline: ReturnType<typeof captureProperty>;

beforeEach(() => {
  pending = [];
  timeline = captureProperty(page, "timeline");
  Object.defineProperty(page, "timeline", {
    configurable: true,
    writable: true,
    value: { currentTime: 1000 },
  });
  vi.spyOn(window, "requestAnimationFrame").mockImplementation((callback) =>
    pending.push(() => callback(0)),
  );
});

afterEach(() => {
  vi.restoreAllMocks();
  restoreProperty(page, "timeline", timeline);
});

function fakeApp() {
  return {
    _audioContext: undefined as AudioContext | undefined,
    _clock: createFrameClock(),
    _manager: { audio: { onAudioContextRunning: vi.fn() } },
    watchAudioContext: () => {},
  };
}

function fakeAudioContext(state: AudioContextState = "running") {
  return { state, currentTime: 5 } as unknown as AudioContext;
}

function frame(startedAt: number, reachedAt = startedAt) {
  (document.timeline as unknown as { currentTime: number }).currentTime = startedAt;
  vi.spyOn(performance, "now").mockReturnValue(reachedAt);
  pending.splice(0).forEach((run) => run());
}

describe("Application.setAudioContext identity guard (#394)", () => {
  test("adopts the same running context once, and a different one again", () => {
    const app = fakeApp();
    const adopted = app._manager.audio.onAudioContextRunning;
    const first = fakeAudioContext();

    setAudioContext.call(app as never, first);
    setAudioContext.call(app as never, first);
    expect(app._audioContext).toBe(first);
    expect(adopted).toHaveBeenCalledTimes(1);

    const second = fakeAudioContext();
    setAudioContext.call(app as never, second);
    expect(app._audioContext).toBe(second);
    expect(adopted).toHaveBeenCalledTimes(2);
  });

  test("a non-running context is ignored entirely", () => {
    const app = fakeApp();
    setAudioContext.call(app as never, fakeAudioContext("suspended"));
    expect(app._audioContext).toBeUndefined();
  });
});

describe("the player's clock (I-4415)", () => {
  test.each([
    ["without sound", false],
    ["once the page's audio runs", true],
  ])("advances by the time between frames however late the page reaches them, %s", (_, sound) => {
    const app = fakeApp();
    const clock = app._clock;
    const deltas: number[] = [];
    clock.add(({ deltaMS }) => deltas.push(Math.round(deltaMS)));
    clock.start();
    if (sound) {
      setAudioContext.call(app as never, fakeAudioContext());
    }

    frame(1020, 1032);
    frame(1040, 1041);
    frame(1060, 1075);
    expect(deltas).toEqual([20, 20, 20]);

    clock.speed = 0;
    frame(1080);
    clock.speed = 1;
    frame(1100);
    expect(deltas).toEqual([20, 20, 20, 0, 20]);
    expect(clock.elapsedTime).toBeCloseTo(0.08, 9);
  });
});
