import { type File } from "@impower/sparkdown/src/compiler/types/File";
import { describe, expect, test } from "vitest";
import { type Clock } from "../../src/game/core/classes/Clock";
import { Coordinator } from "../../src/game/core/classes/Coordinator";
import { type Game } from "../../src/game/core/classes/Game";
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

const DEFINES = `define HERO as character with
  name = "HERO"
end

define SPRITE as image with
  src = "${SPRITE.src}"
end

define theme as audio with
  src = "https://example.com/theme.wav"
end
`;

const LOOP_ON_WAITING_LINE = `${DEFINES}
scene start
  HERO:
    [[show portrait SPRITE]]
    ((play music theme loop))
    The first line.
end
`;

const LOOP_BEFORE_WAITING_LINE = `${DEFINES}
scene start
  HERO:
    ((play music theme loop))
    The first line.

  HERO:
    [[show portrait SPRITE]]
    The second line.
end
`;

const playing = (game: Game) => {
  game.context.system.composeBeats = true;
  game.context.system.previewing = undefined;
};

const tick = (deltaMS = 0) => ({ deltaMS }) as Clock;

const themeStarts = (messages: any[]) =>
  messages.flatMap((m, index) =>
    m.method === "audio/update" &&
    (m.params?.updates ?? []).some(
      (u: any) => u.control === "start" && u.key?.includes("theme"),
    )
      ? [index]
      : [],
  );

const playedBeatAt = (messages: any[]) =>
  messages.findIndex((m) => m.method === "ui/beat" && m.params?.time != null);

async function waitOnPicture(
  h: ReturnType<typeof createHarness>,
): Promise<Coordinator<Game>> {
  const coordinator = new Coordinator(h.game, h.nextBeat()!);
  for (let i = 0; i < 10; i += 1) {
    await flushMicrotasks(20);
    coordinator.onUpdate(tick(16));
  }
  return coordinator;
}

async function stepReleasing(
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

describe("a looping sound across a page reconnect while a line waits to start (#3256)", () => {
  test("a line's own loop starts once, at the line's start, and not on the reconnect", async () => {
    const h = createHarness(LOOP_ON_WAITING_LINE, 0, {
      assets: [SPRITE],
      holdAssets: true,
      beforeConnect: playing,
    });
    await h.ready;
    h.jumpToFlow("start");
    const coordinator = await waitOnPicture(h);
    expect(themeStarts(flattenMessages(h.messages))).toEqual([]);

    void h.reconnect();
    await flushMicrotasks(40);
    const mark = h.messages.length;
    const onReconnect = flattenMessages(h.messages.slice(0, mark));
    expect(themeStarts(onReconnect)).toEqual([]);

    await stepReleasing(coordinator, h);

    const after = flattenMessages(h.messages.slice(mark));
    const starts = themeStarts(after);
    expect(starts).toHaveLength(1);
    const played = after[playedBeatAt(after)];
    expect(played).toBeTruthy();
    expect(after[starts[0]!].params.time).toBe(played.params.time);
  });

  test("a loop already playing before the waiting line is restored on the new page", async () => {
    const h = createHarness(LOOP_BEFORE_WAITING_LINE, 0, {
      assets: [SPRITE],
      holdAssets: true,
      beforeConnect: playing,
    });
    await h.ready;
    h.jumpToFlow("start");
    const first = new Coordinator(h.game, h.nextBeat()!);
    await stepReleasing(first, h);
    expect(themeStarts(flattenMessages(h.messages))).toHaveLength(1);

    const second = await waitOnPicture(h);
    const mark = h.messages.length;
    void h.reconnect();
    await flushMicrotasks(40);

    const onReconnect = flattenMessages(h.messages.slice(mark));
    expect(themeStarts(onReconnect)).toHaveLength(1);
    expect(playedBeatAt(onReconnect)).toBe(-1);

    await stepReleasing(second, h);
    expect(themeStarts(flattenMessages(h.messages.slice(mark)))).toHaveLength(1);
  });
});
