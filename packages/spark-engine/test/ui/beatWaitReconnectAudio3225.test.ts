import { type File } from "@impower/sparkdown/src/compiler/types/File";
import { describe, expect, test } from "vitest";
import { type Clock } from "../../src/game/core/classes/Clock";
import { Coordinator } from "../../src/game/core/classes/Coordinator";
import { type Game } from "../../src/game/core/classes/Game";
import { EventMessage } from "../../src/game/core/classes/messages/EventMessage";
import {
  createHarness,
  flattenMessages,
  flushMicrotasks,
} from "./harness/uiTestHarness";

const SPRITE: File = {
  uri: "inmemory:///sprite.png",
  type: "image",
  name: "SPRITE",
  ext: "png",
  src: "/file:/proj/sprite.png?v=1",
} as File;

const STORY = `define HERO as character with
  name = "HERO"
end

define beep as audio with
  src = "https://example.com/beep.wav"
end

define SPRITE as image with
  src = "${SPRITE.src}"
end

layout main {
  textbox {
    character_info {
      character_name #clear {
        text
      }
    }
    dialogue #clear {
      text
    }
  }
}

scene start
  HERO:
    [[show portrait SPRITE]]
    ((play sound beep))
    The first line.
end
`;

const playing = (game: Game) => {
  game.context.system.composeBeats = true;
  game.context.system.previewing = undefined;
};

const tick = (deltaMS = 0) => ({ deltaMS }) as Clock;

const beepMessages = (messages: any[]) =>
  flattenMessages(messages).filter(
    (m) =>
      (m.method === "audio/load" && m.params?.key?.includes("beep")) ||
      (m.method === "audio/update" &&
        (m.params?.updates ?? []).some(
          (u: any) => u.control === "start" && u.key?.includes("beep"),
        )),
  );

const playedBeatAt = (messages: any[]) =>
  messages.findIndex((m) => m.method === "ui/beat" && m.params?.time != null);

const firstBeepLoadAt = (messages: any[]) =>
  messages.findIndex(
    (m) => m.method === "audio/load" && m.params?.key?.includes("beep"),
  );

async function stepUntil(
  coordinator: Coordinator<Game>,
  h: ReturnType<typeof createHarness>,
  rounds = 10,
) {
  for (let i = 0; i < rounds; i += 1) {
    h.releaseAssets();
    await flushMicrotasks(20);
    coordinator.onUpdate(tick(16));
  }
  await flushMicrotasks(20);
}

const isBeepUpdate = (m: any) => m.method === "audio/update";

async function waitingBeat(opts?: { auto?: boolean; holdAudio?: boolean }) {
  const h = createHarness(STORY, 0, {
    assets: [SPRITE],
    holdAssets: true,
    beforeConnect: playing,
  });
  await h.ready;
  h.holdAudioLoads(Boolean(opts?.holdAudio));
  h.jumpToFlow("start");
  const beat = h.nextBeat();
  expect(beat?.audio?.["sound"]).toBeTruthy();
  const coordinator = new Coordinator(h.game, {
    ...beat!,
    ...(opts?.auto ? { auto: true } : {}),
  });
  for (let i = 0; i < 10; i += 1) {
    await flushMicrotasks(20);
    coordinator.onUpdate(tick(16));
  }
  return { h, coordinator };
}

describe("a beat that waits to start across a page reconnect (#3225)", () => {
  test("loads its sound on the new page before starting it", async () => {
    const { h, coordinator } = await waitingBeat();
    expect(beepMessages(h.messages).map((m) => m.method)).toEqual([
      "audio/load",
    ]);

    void h.reconnect();
    await flushMicrotasks(40);
    const mark = h.messages.length;

    await stepUntil(coordinator, h);

    const after = h.messages.slice(mark);
    expect(beepMessages(after).map((m) => m.method)).toEqual([
      "audio/load",
      "audio/update",
    ]);
    expect(firstBeepLoadAt(after)).toBeGreaterThan(-1);
    expect(playedBeatAt(after)).toBeGreaterThan(firstBeepLoadAt(after));
  });

  test("loads its sound on the last page when a page it asked never answers", async () => {
    const { h, coordinator } = await waitingBeat();

    void h.reconnect();
    await flushMicrotasks(40);
    h.holdAudioLoads(true);
    coordinator.onUpdate(tick(16));
    await flushMicrotasks(20);
    expect(
      beepMessages(h.messages).filter((m) => m.method === "audio/load"),
    ).toHaveLength(2);

    void h.reconnect();
    await flushMicrotasks(40);
    h.holdAudioLoads(false);
    const mark = h.messages.length;

    await stepUntil(coordinator, h);

    expect(beepMessages(h.messages.slice(mark)).map((m) => m.method)).toEqual([
      "audio/load",
      "audio/update",
    ]);
  });

  test("waits for the new page's answer when the old page answers late", async () => {
    const { h, coordinator } = await waitingBeat({ holdAudio: true });
    const old = h.heldAudioLoads();
    expect(beepMessages(old)).toHaveLength(1);

    void h.reconnect();
    await flushMicrotasks(40);
    coordinator.onUpdate(tick(16));
    await flushMicrotasks(20);
    expect(
      beepMessages(h.heldAudioLoads().filter((m) => !old.includes(m))),
    ).toHaveLength(1);
    const mark = h.messages.length;

    h.releaseAudioLoads(old);
    await stepUntil(coordinator, h);
    expect(beepMessages(h.messages.slice(mark)).filter(isBeepUpdate)).toEqual(
      [],
    );

    h.holdAudioLoads(false);
    h.releaseAudioLoads();
    await stepUntil(coordinator, h);
    expect(beepMessages(h.messages.slice(mark)).map((m) => m.method)).toEqual([
      "audio/update",
    ]);
  });

  test("finished before it starts, sends the new page no start it never loaded", async () => {
    const { h, coordinator } = await waitingBeat({ auto: true });
    coordinator.onMessage(
      EventMessage.type.notification({ type: "pointerdown", button: 0 } as never),
    );
    coordinator.shouldContinue();
    expect((coordinator as any)._finishingBeforeStart).toBe(true);

    void h.reconnect();
    await flushMicrotasks(40);
    const mark = h.messages.length;

    await stepUntil(coordinator, h);

    const methods = beepMessages(h.messages.slice(mark)).map((m) => m.method);
    const update = methods.indexOf("audio/update");
    expect(update === -1 || methods.indexOf("audio/load") < update).toBe(true);
  });

  test("starts its sound once, with one load, when no reconnect comes between", async () => {
    const { h, coordinator } = await waitingBeat();

    await stepUntil(coordinator, h);

    expect(beepMessages(h.messages).map((m) => m.method)).toEqual([
      "audio/load",
      "audio/update",
    ]);
  });

  test("a sound that was ready before a reconnect is not ready again until the new page has loaded it", async () => {
    const h = createHarness(STORY, 0, { beforeConnect: playing });
    await h.ready;
    const audio = h.game.module.audio;
    const id = audio.schedule("sound", [
      { control: "play", assets: ["beep"] } as any,
    ]);
    await flushMicrotasks(20);
    expect(audio.isReady(id)).toBe(true);

    await h.reconnect();
    await flushMicrotasks(20);
    const mark = h.messages.length;

    expect(audio.isReady(id)).toBe(false);
    await flushMicrotasks(20);
    expect(audio.isReady(id)).toBe(true);
    audio.triggerAll([id], 100);
    await flushMicrotasks(20);

    const sent = beepMessages(h.messages.slice(mark));
    expect(sent.map((m) => m.method)).toEqual(["audio/load", "audio/update"]);
    expect(sent[1].params.time).toBe(100);
  });
});
