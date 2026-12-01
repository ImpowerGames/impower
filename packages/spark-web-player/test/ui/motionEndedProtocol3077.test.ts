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

class VeiledPlayer extends UIManager {
  protected override prepareDrawing() {
    return { layers: [], unprepared: true };
  }

  protected override veilMade() {
    const lift = () => {
      this._veil = undefined;
      this.drainWaiting();
    };
    this._veil = { lift, overdue: lift };
  }
}

const composed = (name: string, time?: number) => ({
  ...BeatMessage.type.notification({
    ...(time != null ? { time } : {}),
    messages: [
      CreateElementMessage.type.request({
        parent: null,
        element: name,
        type: "div",
        name,
        attributes: { id: name },
        breakpoints: {},
      }),
    ],
  }),
  epoch: 1,
});

async function player(Manager: typeof UIManager = UIManager) {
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
  const animation = (target: Element, playState = "running"): FakeAnimation => ({
    playState,
    effect: { target, getComputedTiming: () => ({ iterations: 1, currentIteration: 0 }) },
  });
  const manager = new Manager(createStubApp(overlay, () => {}));
  await manager.onInit();
  const reply = vi.fn();
  const router = new MessageRouter(() => [manager], reply);
  const begin = (epoch = 1) => router.receive({ ...MotionBeginMessage.type.notification({}), epoch });
  const ask = (epoch = 1) => router.receive({ ...MotionEndedMessage.type.request({}), epoch });
  const show = async (name: string) => {
    router.receive(composed(name));
    await flushMicrotasks(20);
    const element = overlay.querySelector(`#${name}`);
    expect(element).not.toBeNull();
    return element!;
  };
  const tick = async (count = 1) => {
    for (let frame = 0; frame < count; frame += 1) {
      for (const callback of frames.splice(0)) {
        callback(0);
      }
      await flushMicrotasks(20);
    }
  };
  return { manager, router, begin, ask, show, tick, frames, animations, animation, overlay, win, reply };
}

describe("the player answers ui/motion-ended for a replayed beat (#3077)", () => {
  test("it waits for each animation the replay starts, not one already running", async () => {
    const p = await player();
    const portrait = await p.show("portrait");
    p.animations.push(p.animation(portrait));
    p.begin();
    await p.show("portrait");
    const fade = p.animation(portrait);
    const shake = p.animation(portrait);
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
    p.router.receive(composed("timed", 500));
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

  test("it waits for replay output queued behind a picture still being drawn", async () => {
    const p = await player(VeiledPlayer);
    p.router.receive(composed("still-with-undrawn-picture"));
    expect(p.overlay.querySelector("#still-with-undrawn-picture")).not.toBeNull();
    p.begin();
    p.router.receive(composed("replay-output"));
    p.ask();
    await p.tick(3);
    expect(p.overlay.querySelector("#replay-output")).toBeNull();
    expect(p.reply).not.toHaveBeenCalled();
  });

  test("motion the replay did not start does not hold the answer", async () => {
    const p = await player();
    const saveNote = p.win.document.createElement("div");
    p.overlay.after(saveNote);
    const widget = p.win.document.createElement("button");
    p.overlay.append(widget);
    p.begin();
    await p.show("replay-line");
    p.animations.push(p.animation(saveNote), p.animation(widget));
    p.ask();
    await p.tick(3);
    expect(p.reply).toHaveBeenCalledTimes(1);
  });

  test("a new play ends the wait of the play it replaces", async () => {
    const p = await player();
    p.begin();
    p.animations.push(p.animation(await p.show("first")));
    p.ask();
    await p.tick(1);
    p.begin();
    p.animations.push(p.animation(await p.show("second")));
    p.ask();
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
