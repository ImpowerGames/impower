import { afterEach, describe, expect, test, vi } from "vitest";
import { BeatMessage } from "@impower/spark-engine/src/game/modules/ui/classes/messages/BeatMessage";
import { CreateElementMessage } from "@impower/spark-engine/src/game/modules/ui/classes/messages/CreateElementMessage";
import { MotionBeginMessage } from "@impower/spark-engine/src/game/modules/ui/classes/messages/MotionBeginMessage";
import { MotionEndedMessage } from "@impower/spark-engine/src/game/modules/ui/classes/messages/MotionEndedMessage";
import { MessageRouter } from "../../src/app/MessageRouter";
import UIManager from "../../src/app/managers/UIManager";
import { createStubApp, flushMicrotasks, installJSDOM } from "./domTestHarness";

const cleanups: (() => void)[] = [];

afterEach(() => {
  for (const cleanup of cleanups.splice(0).reverse()) {
    cleanup();
  }
  vi.useRealTimers();
});

interface FakeAnimation {
  playState: string;
  effect: { target: Element; getComputedTiming(): { iterations: number; currentIteration: number } };
}

async function player() {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  const { win, overlay, restore } = installJSDOM();
  cleanups.push(restore, () => win.close());
  const frames: FrameRequestCallback[] = [];
  const animations: FakeAnimation[] = [];
  win.requestAnimationFrame = (callback: FrameRequestCallback) => {
    frames.push(callback);
    return frames.length;
  };
  win.document.getAnimations = () => animations;
  const inGame = win.document.createElement("div");
  overlay.append(inGame);
  const animation = (playState = "running", target: Element = inGame): FakeAnimation => ({
    playState,
    effect: { target, getComputedTiming: () => ({ iterations: 1, currentIteration: 0 }) },
  });
  const manager = new UIManager(createStubApp(overlay, () => {}));
  await manager.onInit();
  const reply = vi.fn();
  const router = new MessageRouter(() => [manager], reply);
  const begin = (epoch = 1) => router.receive({ ...MotionBeginMessage.type.notification({}), epoch });
  const ask = (epoch = 1) => router.receive({ ...MotionEndedMessage.type.request({}), epoch });
  const tick = async (count = 1) => {
    for (let frame = 0; frame < count; frame += 1) {
      for (const callback of frames.splice(0)) {
        callback(0);
      }
      await flushMicrotasks(20);
    }
  };
  return { manager, router, begin, ask, tick, frames, animations, animation, overlay, win, reply };
}

describe("the player answers ui/motion-ended for a replayed beat (#3077)", () => {
  test("it ignores motion running before the play and waits for each animation started since", async () => {
    const p = await player();
    p.animations.push(p.animation());
    p.begin();
    const fade = p.animation();
    const shake = p.animation();
    p.animations.push(fade, shake);
    p.ask();
    await p.tick(3);
    expect(p.reply).not.toHaveBeenCalled();
    shake.playState = "finished";
    await p.tick(3);
    expect(p.reply).not.toHaveBeenCalled();
    fade.playState = "finished";
    await p.tick(2);
    expect(p.reply).toHaveBeenCalledTimes(1);
    expect(p.reply).toHaveBeenCalledWith(expect.objectContaining({ result: null }), undefined);
  });

  test("it waits for a composed beat it has been sent but not yet shown", async () => {
    const p = await player();
    p.begin();
    p.router.receive({
      ...BeatMessage.type.notification({
        time: 500,
        messages: [
          CreateElementMessage.type.request({
            parent: null,
            element: "timed",
            type: "div",
            name: "timed",
            attributes: { id: "timed" },
            breakpoints: {},
          }),
        ],
      }),
      epoch: 1,
    });
    expect(p.overlay.querySelector("#timed")).toBeNull();
    p.ask();
    await p.tick(3);
    expect(p.reply).not.toHaveBeenCalled();
    p.win.document.timeline.currentTime = 500;
    await vi.advanceTimersByTimeAsync(500);
    expect(p.overlay.querySelector("#timed")).not.toBeNull();
    await p.tick(2);
    expect(p.reply).toHaveBeenCalledTimes(1);
  });

  test("motion outside the game, such as a save note beside it, does not hold the answer", async () => {
    const p = await player();
    const saveNote = p.win.document.createElement("div");
    p.overlay.after(saveNote);
    p.begin();
    p.animations.push(p.animation("running", saveNote));
    p.ask();
    await p.tick(3);
    expect(p.reply).toHaveBeenCalledTimes(1);
  });

  test("a new play ends the wait of the play it replaces", async () => {
    const p = await player();
    p.begin();
    p.animations.push(p.animation());
    p.ask();
    await p.tick(1);
    p.begin(2);
    p.animations.push(p.animation());
    p.ask(2);
    await p.tick(3);
    expect(p.frames).toHaveLength(1);
  });

  test("disposing the player ends a wait held by a paused game", async () => {
    const p = await player();
    p.begin();
    p.manager.onPause();
    p.ask();
    await p.tick(2);
    expect(p.reply).not.toHaveBeenCalled();
    p.router.disconnect();
    p.manager.onDispose();
    await p.tick(3);
    expect(p.frames).toHaveLength(0);
  });
});
