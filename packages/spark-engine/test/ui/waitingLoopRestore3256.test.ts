import { type File } from "@impower/sparkdown/src/compiler/types/File";
import { describe, expect, test } from "vitest";
import { type Clock } from "../../src/game/core/classes/Clock";
import { Coordinator } from "../../src/game/core/classes/Coordinator";
import { type Game } from "../../src/game/core/classes/Game";
import {
  createHarness,
  flattenMessages,
  flushMicrotasks,
  MAIN_URI,
} from "./harness/uiTestHarness";

const SPRITE: File = {
  uri: "inmemory:///sprite.png",
  type: "image",
  name: "SPRITE",
  ext: "png",
  src: "/file:/proj/sprite.png?v=1",
} as File;

const DEFINES = `define HERO as character with
  name = "HERO"
end

define SPRITE as image with
  src = "${SPRITE.src}"
end

define theme as audio with
  src = "https://example.com/theme.wav"
end

define next_theme as audio with
  src = "https://example.com/next.wav"
end
`;

const LOOP_LINE = `  HERO:
    ((play music theme loop))
    The first line.
`;

const waitingLine = (before: string, cue = "") => `${DEFINES}
scene start
${before}  HERO:
    [[show portrait SPRITE]]
    ${cue}
    The waiting line.
end
`;

type Harness = ReturnType<typeof createHarness>;

const playing = (game: Game) => {
  game.context.system.composeBeats = true;
  game.context.system.previewing = undefined;
};

const tick = (deltaMS = 0) => ({ deltaMS }) as Clock;

const starts = (messages: any[], key = "audio.theme") =>
  flattenMessages(messages)
    .filter((m) => m.method === "audio/update" && m.params?.channel === "music")
    .flatMap((m) =>
      (m.params.updates ?? [])
        .filter((u: any) => u.control === "start" && u.key === key)
        .map((u: any) => ({ to: u.to ?? 1, time: m.params.time })),
    );

const timedBeat = (messages: any[]) =>
  flattenMessages(messages).find(
    (m) => m.method === "ui/beat" && m.params?.time != null,
  );

const harness = (source: string) =>
  createHarness(source, 0, {
    assets: [SPRITE],
    holdAssets: true,
    beforeConnect: playing,
  });

async function step(coordinator: Coordinator<Game>, h: Harness, release = false) {
  for (let i = 0; i < 12; i += 1) {
    if (release) {
      h.releaseAssets();
    }
    await flushMicrotasks(20);
    coordinator.onUpdate(tick(16));
  }
  await flushMicrotasks(30);
}

async function waitOnPicture(h: Harness) {
  const coordinator = new Coordinator(h.game, h.nextBeat()!);
  await step(coordinator, h);
  expect(h.heldAssetLoadCount()).toBeGreaterThan(0);
  expect(timedBeat(h.messages)).toBeUndefined();
  return coordinator;
}

async function playFirstLine(h: Harness) {
  await h.ready;
  h.jumpToFlow("start");
  await step(new Coordinator(h.game, h.nextBeat()!), h, true);
  expect(starts(h.messages)).toHaveLength(1);
  h.reset();
}

describe("a looping sound across a page reconnect while a line waits to start (#3256)", () => {
  test("a line's own loop starts once, at the line's start, and not on the reconnect", async () => {
    const h = harness(waitingLine("", "((play music theme loop))"));
    await h.ready;
    h.jumpToFlow("start");
    const coordinator = await waitOnPicture(h);
    expect(starts(h.messages)).toEqual([]);

    h.reset();
    void h.reconnect();
    await flushMicrotasks(60);
    expect(starts(h.messages)).toEqual([]);

    await step(coordinator, h, true);
    const played = timedBeat(h.messages);
    expect(played).toBeDefined();
    expect(starts(h.messages)).toEqual([{ to: 1, time: played.params.time }]);
  });

  test("a line's own loop stays unstarted across several reconnects during its wait", async () => {
    const h = harness(waitingLine("", "((play music theme loop))"));
    await h.ready;
    h.jumpToFlow("start");
    const coordinator = await waitOnPicture(h);

    for (let i = 0; i < 3; i += 1) {
      h.reset();
      void h.reconnect();
      await step(coordinator, h);
      expect(starts(h.messages)).toEqual([]);
      expect(timedBeat(h.messages)).toBeUndefined();
    }

    await step(coordinator, h, true);
    const played = timedBeat(h.messages);
    expect(played).toBeDefined();
    expect(starts(h.messages)).toEqual([{ to: 1, time: played.params.time }]);
  });

  test.each([
    ["no music cue", ""],
    ["a stop", "((stop music))"],
    ["a different track", "((play music next_theme loop))"],
    ["a fade", "((fade music theme to 0.25 over 2s))"],
    ["a replay at a lower volume", "((play music theme loop to 0.25))"],
  ])(
    "a loop already playing is restored unchanged while a line with %s waits",
    async (_, cue) => {
      const h = harness(waitingLine(LOOP_LINE, cue));
      await playFirstLine(h);
      await waitOnPicture(h);

      h.reset();
      void h.reconnect();
      await flushMicrotasks(60);

      expect(timedBeat(h.messages)).toBeUndefined();
      expect(starts(h.messages, "audio.next_theme")).toEqual([]);
      expect(starts(h.messages)).toEqual([{ to: 1, time: undefined }]);
    },
  );

  test("a waiting line that was continued past does not hold back a loop a later line started", async () => {
    const source = `${DEFINES}
scene start
  HERO:
    [[show portrait SPRITE]]
    ((play music theme loop))
    The abandoned line.

  HERO:
    ((play music theme loop))
    The next line.
end
`;
    const h = harness(source);
    await h.ready;
    h.jumpToFlow("start");
    h.game.continue();
    for (let i = 0; i < 10; i += 1) {
      await flushMicrotasks(20);
      h.game.update(tick(16));
    }
    expect(h.heldAssetLoadCount()).toBeGreaterThan(0);
    expect(starts(h.messages)).toEqual([]);

    h.game.continue();
    for (let i = 0; i < 12; i += 1) {
      h.releaseAssets();
      await flushMicrotasks(20);
      h.game.update(tick(16));
    }
    expect(starts(h.messages)).toHaveLength(1);
    expect(timedBeat(h.messages)).toBeDefined();

    h.reset();
    void h.reconnect();
    await flushMicrotasks(60);
    expect(starts(h.messages)).toEqual([{ to: 1, time: undefined }]);
  });

  test("settling a still preview starts the loop its animated play was still loading", async () => {
    const source = `${DEFINES}
scene start
${LOOP_LINE}end
`;
    const line = source
      .split("\n")
      .findIndex((text) => text.includes("The first line."));
    const h = createHarness(source, line);
    await h.ready;
    h.game.setPreviewAudio(true);
    h.holdAudioLoads(true);
    expect(
      await h.game.preview(MAIN_URI, line, undefined, undefined, { playId: 1 }),
    ).not.toBeNull();
    await flushMicrotasks(30);
    expect(h.game.playingBeat).toBe(true);
    expect(starts(h.messages)).toEqual([]);

    h.holdAudioLoads(false);
    h.releaseAudioLoads();
    await h.preview(line);
    await flushMicrotasks(50);
    expect(h.game.playingBeat).toBe(false);
    expect(starts(h.messages)).toEqual([{ to: 1, time: undefined }]);
  });
});
