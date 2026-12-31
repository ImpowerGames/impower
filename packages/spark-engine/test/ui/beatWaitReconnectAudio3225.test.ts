import { type File } from "@impower/sparkdown/src/compiler/types";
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

const STORY = `define character.HERO {
  name = "HERO"
}

define audio.beep {
  src = "https://example.com/beep.wav"
}

define audio.boop {
  src = "https://example.com/boop.wav"
}

define image.SPRITE {
  src = "${SPRITE.src}"
}

replace layout main {
  talkbox {
    speakerinfo {
      speakername #clear {
        text
      }
    }
    content #kind=dialogue #clear {
      text
    }
  }
}

scene start
  HERO:
    [[show portrait SPRITE]]
    ((play sound beep))
    ((play voice boop))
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
      (m.method === "audio/batch" &&
        (m.params?.updates ?? []).some(
          (u: any) => u.control === "start" && u.key?.includes("beep"),
        )),
  );

const loadedKeys = (messages: any[]) =>
  flattenMessages(messages)
    .filter((m) => m.method === "audio/load")
    .map((m) => m.params?.key);

const playedBeatAt = (messages: any[]) =>
  messages.findIndex((m) => (m.method === "ui/batch" && m.params?.beat !== undefined) && m.params?.time != null);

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

async function waitingBeat(opts?: { auto?: boolean }) {
  const h = createHarness(STORY, 0, {
    assets: [SPRITE],
    holdAssets: true,
    beforeConnect: playing,
  });
  await h.ready;
  h.jumpToFlow("start");
  const beat = h.nextBeat();
  expect(beat?.audio?.["sound"]).toBeTruthy();
  const instructions = { ...beat! };
  if (opts?.auto) {
    instructions.auto = true;
    delete instructions.onward;
  }
  const coordinator = new Coordinator(h.game, instructions);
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
      "audio/batch",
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
      "audio/batch",
    ]);
  });

  test("a late answer from the old page does not make a reloading sound ready", async () => {
    const h = createHarness(STORY, 0, { beforeConnect: playing });
    await h.ready;
    h.holdAudioLoads(true);
    const audio = h.game.module.audio;
    const id = audio.schedule("sound", [
      { control: "play", assets: ["beep"] } as any,
    ]);
    await flushMicrotasks(20);
    const old = h.heldAudioLoads();
    expect(beepMessages(old)).toHaveLength(1);

    await h.reconnect();
    await flushMicrotasks(20);
    expect(audio.isReady(id)).toBe(false);
    await flushMicrotasks(20);
    expect(
      beepMessages(h.heldAudioLoads().filter((m) => !old.includes(m))),
    ).toHaveLength(1);

    h.releaseAudioLoads(old);
    await flushMicrotasks(20);
    expect(audio.isReady(id)).toBe(false);

    h.releaseAudioLoads();
    await flushMicrotasks(20);
    expect(audio.isReady(id)).toBe(true);
  });

  test("finished before it starts, sends the new page no start it never loaded", async () => {
    const { h, coordinator } = await waitingBeat({ auto: true });
    coordinator.onMessage(
      EventMessage.type.notification({ type: "pointerdown", button: 0 } as never),
    );
    expect(coordinator.shouldContinue()).toBe(0);
    const mark = h.messages.length;
    await h.reconnect();

    await stepUntil(coordinator, h);

    expect(beepMessages(h.messages.slice(mark)).map((m) => m.method)).toEqual([
      "audio/load",
    ]);
  });

  test("reloads every channel's sounds on the first check after a reconnect", async () => {
    const { h, coordinator } = await waitingBeat();

    await h.reconnect();
    await flushMicrotasks(40);
    const mark = h.messages.length;
    coordinator.onUpdate(tick(16));

    const keys = loadedKeys(h.messages.slice(mark));
    expect(keys.some((key) => key?.includes("beep"))).toBe(true);
    expect(keys.some((key) => key?.includes("boop"))).toBe(true);
  });

  test("a trigger called while its first load is in flight does nothing, and starts when called once that load is answered", async () => {
    const h = createHarness(STORY, 0, { beforeConnect: playing });
    await h.ready;
    h.holdAudioLoads(true);
    const audio = h.game.module.audio;
    const id = audio.schedule("sound", [
      { control: "play", assets: ["beep"] } as any,
    ]);
    await flushMicrotasks(20);
    audio.trigger(id, 100);
    h.releaseAudioLoads();
    await flushMicrotasks(20);
    expect(audio.isReady(id)).toBe(true);

    audio.trigger(id, 120);
    await flushMicrotasks(20);

    const sent = beepMessages(h.messages);
    expect(sent.map((m) => m.method)).toEqual(["audio/load", "audio/batch"]);
    expect(sent[1].params.time).toBe(120);
  });

  test("a carried sound still in its wait reloads on the new page without holding the line", async () => {
    const h = createHarness(STORY, 0, { beforeConnect: playing });
    await h.ready;
    const audio = h.game.module.audio;
    const id = audio.scheduleWithCarried(
      "sound",
      [{ control: "play", assets: ["boop"] } as any],
      [{ control: "play", assets: ["beep"] } as any],
    );
    await flushMicrotasks(20);
    expect(audio.isReady(id)).toBe(true);
    expect(audio.carriedLoadsSettled(id)).toBe(true);

    await h.reconnect();
    await flushMicrotasks(20);
    h.holdAudioLoads(true);
    expect(audio.isReady(id)).toBe(false);
    const held = h.heldAudioLoads();
    expect(loadedKeys(held).some((key) => key?.includes("boop"))).toBe(true);
    expect(audio.carriedLoadsSettled(id)).toBe(false);

    h.releaseAudioLoads(held.filter((m) => m.params?.key?.includes("beep")));
    await flushMicrotasks(20);
    expect(audio.isReady(id)).toBe(true);
    expect(audio.carriedLoadsSettled(id)).toBe(false);

    h.releaseAudioLoads();
    await flushMicrotasks(20);
    expect(audio.carriedLoadsSettled(id)).toBe(true);
    expect(audio.carriedLoadFailed(id)).toBe(false);
  });

  test.each([
    ["answers", ["beep", "boop"]],
    ["never answers", ["beep"]],
    ["fails", ["beep"]],
  ] as const)(
    "a carried sound the line kept starts with the line only once the new page loads it, without holding the line, when that page %s",
    async (answer, started) => {
      const h = createHarness(STORY, 0, { beforeConnect: playing });
      await h.ready;
      const audio = h.game.module.audio;
      const id = audio.scheduleWithCarried(
        "sound",
        [{ control: "play", assets: ["boop"] } as any],
        [{ control: "play", assets: ["beep"] } as any],
      );
      await flushMicrotasks(20);
      audio.endCarriedWait([id]);

      await h.reconnect();
      await flushMicrotasks(20);
      h.holdAudioLoads(true);
      expect(audio.isReady(id)).toBe(false);
      const held = h.heldAudioLoads();
      const carried = held.filter((m) => m.params?.key?.includes("boop"));
      expect(carried).toHaveLength(1);

      if (answer === "answers") {
        h.releaseAudioLoads(carried);
      } else if (answer === "fails") {
        h.game.connection.receive({
          jsonrpc: "2.0",
          id: carried[0].id,
          method: carried[0].method,
          error: { code: -32000, message: "load failed" },
        } as any);
      }
      h.releaseAudioLoads(held.filter((m) => m.params?.key?.includes("beep")));
      await flushMicrotasks(20);
      expect(audio.isReady(id)).toBe(true);

      const mark = h.messages.length;
      audio.triggerAll([id], 100);
      await flushMicrotasks(20);
      const starts = flattenMessages(h.messages.slice(mark))
        .filter((m) => m.method === "audio/batch")
        .flatMap((m) => m.params.updates)
        .filter((u: any) => u.control === "start")
        .map((u: any) => (String(u.key).includes("boop") ? "boop" : "beep"));
      expect(starts.sort()).toEqual([...started]);
    },
  );

  test("a direct trigger call on a load the reconnect superseded neither starts nor reloads it", async () => {
    const h = createHarness(STORY, 0, { beforeConnect: playing });
    await h.ready;
    h.holdAudioLoads(true);
    const audio = h.game.module.audio;
    const id = audio.schedule("sound", [
      { control: "play", assets: ["beep"] } as any,
    ]);
    await flushMicrotasks(20);

    await h.reconnect();
    await flushMicrotasks(20);
    const mark = h.messages.length;
    audio.trigger(id, 100);
    await flushMicrotasks(20);

    expect(beepMessages(h.messages.slice(mark))).toEqual([]);
  });

  test("a trigger fired after a reconnect before any readiness check sends nothing to the new page", async () => {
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
    audio.triggerAll([id], 100);
    await flushMicrotasks(20);
    expect(beepMessages(h.messages.slice(mark))).toEqual([]);

    expect(audio.isReady(id)).toBe(false);
    await flushMicrotasks(20);
    expect(audio.isReady(id)).toBe(true);
    audio.triggerAll([id], 200);
    await flushMicrotasks(20);
    const sent = beepMessages(h.messages.slice(mark));
    expect(sent.map((m) => m.method)).toEqual(["audio/load", "audio/batch"]);
    expect(sent[1].params.time).toBe(200);
  });

  test("a new epoch on the same page leaves a loaded sound ready to start without reloading", async () => {
    const h = createHarness(STORY, 0, { beforeConnect: playing });
    await h.ready;
    const audio = h.game.module.audio;
    const id = audio.schedule("sound", [
      { control: "play", assets: ["beep"] } as any,
    ]);
    await flushMicrotasks(20);
    const mark = h.messages.length;

    h.game.connection.beginEpoch();
    expect(audio.isReady(id)).toBe(true);
    audio.triggerAll([id], 100);
    await flushMicrotasks(20);

    expect(beepMessages(h.messages.slice(mark)).map((m) => m.method)).toEqual([
      "audio/batch",
    ]);
  });

  test("a batch with one sound not yet reloaded for the new page starts none of them and keeps both", async () => {
    const h = createHarness(STORY, 0, { beforeConnect: playing });
    await h.ready;
    const audio = h.game.module.audio;
    const beep = audio.schedule("sound", [
      { control: "play", assets: ["beep"] } as any,
    ]);
    const boop = audio.schedule("voice", [
      { control: "play", assets: ["boop"] } as any,
    ]);
    await flushMicrotasks(20);

    await h.reconnect();
    await flushMicrotasks(20);
    expect(audio.isReady(boop)).toBe(false);
    await flushMicrotasks(20);
    expect(audio.isReady(boop)).toBe(true);
    const mark = h.messages.length;
    audio.triggerAll([beep, boop], 100);
    await flushMicrotasks(20);
    expect(
      flattenMessages(h.messages.slice(mark)).filter(
        (m) => m.method === "audio/batch",
      ),
    ).toEqual([]);

    expect(audio.isReady(beep)).toBe(false);
    await flushMicrotasks(20);
    expect(audio.isReady(beep)).toBe(true);
    audio.triggerAll([beep, boop], 200);
    await flushMicrotasks(20);
    const starts = flattenMessages(h.messages.slice(mark))
      .filter((m) => m.method === "audio/batch")
      .flatMap((m) => m.params.updates)
      .filter((u: any) => u.control === "start")
      .map((u: any) => (String(u.key).includes("boop") ? "boop" : "beep"));
    expect(starts.sort()).toEqual(["beep", "boop"]);
  });

  test("starts its sound once, with one load, when no reconnect comes between", async () => {
    const { h, coordinator } = await waitingBeat();

    await stepUntil(coordinator, h);

    expect(beepMessages(h.messages).map((m) => m.method)).toEqual([
      "audio/load",
      "audio/batch",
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
    expect(sent.map((m) => m.method)).toEqual(["audio/load", "audio/batch"]);
    expect(sent[1].params.time).toBe(100);
  });
});
