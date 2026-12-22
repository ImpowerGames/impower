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
  MAIN_URI,
} from "./harness/uiTestHarness";
import { beatText } from "@impower/sparkdown/test/vmReads";

const SPRITE: File = {
  uri: "inmemory:///sprite.png",
  type: "image",
  name: "SPRITE",
  ext: "png",
  src: "/file:/proj/sprite.png?v=1",
} as File;

const DEFINES = `define character.HERO {
  name = "HERO"
}

define image.SPRITE {
  src = "${SPRITE.src}"
}

define audio.theme {
  src = "https://example.com/theme.wav"
}

define audio.next_theme {
  src = "https://example.com/next.wav"
}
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
    .filter((m) => m.method === "audio/batch" && m.params?.channel === "music")
    .flatMap((m) =>
      (m.params.updates ?? [])
        .filter((u: any) => u.control === "start" && u.key === key)
        .map((u: any) => ({ to: u.to ?? 1, time: m.params.time })),
    );

const timedBatch = (messages: any[]) =>
  flattenMessages(messages).find(
    (m) => (m.method === "ui/batch" && m.params?.beat !== undefined) && m.params?.time != null,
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
  expect(timedBatch(h.messages)).toBeUndefined();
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
    const played = timedBatch(h.messages);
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
      expect(timedBatch(h.messages)).toBeUndefined();
    }

    await step(coordinator, h, true);
    const played = timedBatch(h.messages);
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

      expect(timedBatch(h.messages)).toBeUndefined();
      expect(starts(h.messages, "audio.next_theme")).toEqual([]);
      expect(starts(h.messages)).toEqual([{ to: 1, time: undefined }]);
    },
  );

  test("a waiting line that was continued past starts its loop then, and a later line playing it again does not stop a reconnect restoring it", async () => {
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
    const played = timedBatch(h.messages);
    expect(played).toBeDefined();
    expect(starts(h.messages)).toEqual([
      { to: 1, time: undefined },
      { to: 1, time: played.params.time },
    ]);

    h.reset();
    void h.reconnect();
    await flushMicrotasks(60);
    expect(starts(h.messages)).toEqual([{ to: 1, time: undefined }]);
  });

  const SKIPPED_THEN_WAITING = waitingLine(
    `  HERO:
    [[show portrait SPRITE]]
    ((play music theme loop))
    The skipped line.

`,
    "((play music next_theme loop))",
  );

  async function skipToSuccessorWait(h: Harness) {
    await h.ready;
    h.jumpToFlow("start");
    h.game.continue();
    for (let i = 0; i < 10; i += 1) {
      await flushMicrotasks(20);
      h.game.update(tick(16));
    }
    expect(h.heldAssetLoadCount()).toBeGreaterThan(0);
    expect(starts(h.messages)).toEqual([]);

    h.holdAudioLoads(true);
    h.game.continue();
    for (let i = 0; i < 10; i += 1) {
      await flushMicrotasks(20);
      h.game.update(tick(16));
    }
    expect(timedBatch(h.messages)).toBeUndefined();
    expect(
      h.heldAudioLoads().some((m) => m.params?.key === "audio.next_theme"),
    ).toBe(true);
    h.releaseAudioLoads(
      h.heldAudioLoads().filter((m) => m.params?.key === "audio.theme"),
    );
    await flushMicrotasks(30);
  }

  test("a skipped line's loop starts once when it is skipped, before its successor starts", async () => {
    const h = harness(SKIPPED_THEN_WAITING);
    await skipToSuccessorWait(h);

    expect(timedBatch(h.messages)).toBeUndefined();
    expect(starts(h.messages)).toEqual([{ to: 1, time: undefined }]);
    expect(starts(h.messages, "audio.next_theme")).toEqual([]);
  });

  test("a reconnect while the successor of a skipped line waits restores the skipped line's loop and not the successor's", async () => {
    const h = harness(SKIPPED_THEN_WAITING);
    await skipToSuccessorWait(h);

    h.reset();
    h.holdAudioLoads(false);
    void h.reconnect();
    await flushMicrotasks(60);
    expect(timedBatch(h.messages)).toBeUndefined();
    expect(starts(h.messages)).toEqual([{ to: 1, time: undefined }]);
    expect(starts(h.messages, "audio.next_theme")).toEqual([]);
  });

  async function finishBeforeLoopLoads(h: Harness) {
    await h.ready;
    h.jumpToFlow("start");
    const beat = { ...h.nextBeat()!, auto: true };
    delete beat.onward;
    const coordinator = new Coordinator(h.game, beat);
    coordinator.onMessage(
      EventMessage.type.notification({ type: "pointerdown", button: 0 } as never),
    );
    expect(coordinator.shouldContinue()).toBe(0);
    await flushMicrotasks(60);

    h.reset();
    h.holdAudioLoads(true);
    void h.reconnect();
    await flushMicrotasks(60);
    await step(coordinator, h, true);
    expect(timedBatch(h.messages)).toBeDefined();
    expect(starts(h.messages)).toEqual([]);
    expect(
      h.heldAudioLoads().some((m) => m.params?.key === "audio.theme"),
    ).toBe(true);
    h.holdAudioLoads(false);
    h.releaseAudioLoads();
    await flushMicrotasks(60);
  }

  test("a line finished before its loop loaded starts the loop once the load answers", async () => {
    const h = harness(waitingLine("", "((play music theme loop))"));
    await finishBeforeLoopLoads(h);

    expect(starts(h.messages)).toEqual([{ to: 1, time: undefined }]);
  });

  test("a later reconnect restores the loop of a line finished before its loop loaded", async () => {
    const h = harness(waitingLine("", "((play music theme loop))"));
    await finishBeforeLoopLoads(h);

    h.reset();
    void h.reconnect();
    await flushMicrotasks(60);
    expect(starts(h.messages)).toEqual([{ to: 1, time: undefined }]);
  });

  async function loadedFresh(source: string, saved: string) {
    const fresh = harness(source);
    await fresh.ready;
    expect(fresh.game.load(saved)).toBe(true);
    fresh.reset();
    void fresh.reconnect();
    await flushMicrotasks(60);
    return fresh;
  }

  test("a save after a line finished before its loop loaded restores the loop when loaded into a new game", async () => {
    const source = waitingLine("", "((play music theme loop))");
    const h = harness(source);
    await finishBeforeLoopLoads(h);

    const fresh = await loadedFresh(source, h.game.save() as string);
    expect(starts(fresh.messages)).toEqual([{ to: 1, time: undefined }]);
  });

  test("a save taken while a line waits loads into a new game with that line's turn over, so its loop sounds", async () => {
    const h = harness(SKIPPED_THEN_WAITING);
    await skipToSuccessorWait(h);

    const fresh = await loadedFresh(
      SKIPPED_THEN_WAITING,
      h.game.save() as string,
    );
    expect(starts(fresh.messages, "audio.next_theme")).toEqual([
      { to: 1, time: undefined },
    ]);
    expect(starts(fresh.messages)).toEqual([]);
  });

  const musicBatches = (messages: any[]) =>
    flattenMessages(messages)
      .filter((m) => m.method === "audio/batch" && m.params?.channel === "music")
      .map((m) =>
        (m.params.updates ?? []).map((u: any) => [u.control, u.key]),
      )
      .filter((updates) => updates.length > 0);

  const REPLACED_BY_SKIPPED_LINE = `${DEFINES}
scene start
${LOOP_LINE}
  HERO:
    [[show portrait SPRITE]]
    ((play music next_theme loop))
    The skipped line.

  HERO:
    The successor.
end
`;

  async function skipReplacement(holdReplacement: boolean) {
    const h = harness(REPLACED_BY_SKIPPED_LINE);
    await h.ready;
    h.jumpToFlow("start");
    h.game.start();
    for (let i = 0; i < 12; i += 1) {
      h.releaseAssets();
      await flushMicrotasks(20);
      h.game.update(tick(16));
    }
    expect(starts(h.messages)).toHaveLength(1);

    h.holdAudioLoads(holdReplacement);
    h.game.continue();
    for (let i = 0; i < 10; i += 1) {
      await flushMicrotasks(20);
      h.game.update(tick(16));
    }
    expect(h.heldAssetLoadCount()).toBeGreaterThan(0);
    h.reset();

    h.game.continue();
    for (let i = 0; i < 12; i += 1) {
      h.releaseAssets();
      await flushMicrotasks(20);
      h.game.update(tick(16));
    }
    expect(beatText(h.game.vm).trim()).toBe("The successor.");
    return h;
  }

  test("skipping a line that replaces the music keeps the old loop until the new one loads, then stops it as the new one starts", async () => {
    const h = await skipReplacement(true);
    expect(
      h.heldAudioLoads().some((m) => m.params?.key === "audio.next_theme"),
    ).toBe(true);
    expect(musicBatches(h.messages)).toEqual([]);

    h.holdAudioLoads(false);
    expect(h.releaseAudioLoads()).toBeGreaterThan(0);
    await flushMicrotasks(60);
    expect(musicBatches(h.messages)).toEqual([
      [
        ["stop", "audio.theme"],
        ["start", "audio.next_theme"],
      ],
    ]);

    h.reset();
    void h.reconnect();
    await flushMicrotasks(60);
    expect(
      musicBatches(h.messages)
        .flat()
        .filter(([control]: string[]) => control === "start"),
    ).toEqual([["start", "audio.next_theme"]]);
  });

  test("a replacement whose load fails leaves the old loop playing", async () => {
    const h = await skipReplacement(true);
    const replacementLoads = h
      .heldAudioLoads()
      .filter((m) => m.params?.key === "audio.next_theme");
    expect(replacementLoads.length).toBeGreaterThan(0);
    for (const request of replacementLoads) {
      h.game.connection.receive({
        jsonrpc: "2.0",
        id: request.id,
        method: request.method,
        error: { code: -32603, message: "The replacement could not be decoded" },
      } as any);
    }
    await flushMicrotasks(60);
    expect(musicBatches(h.messages)).toEqual([]);
  });

  test("a rollback after a reconnect starts the old loop on the new page, which only heard its replacement", async () => {
    const h = await skipReplacement(true);
    h.reset();
    h.holdAudioLoads(false);
    await h.reconnect();
    await flushMicrotasks(60);
    expect(musicBatches(h.messages).flat()).toEqual([
      ["start", "audio.next_theme"],
    ]);

    h.reset();
    const rolled = await h.game.rollBack("choice");
    for (let i = 0; i < 12; i += 1) {
      h.releaseAssets();
      await flushMicrotasks(20);
      h.game.update(tick(16));
    }
    expect(rolled.moved).toBe(true);
    expect(beatText(h.game.vm).trim().endsWith("The first line.")).toBe(true);
    expect(musicBatches(h.messages).flat()).toContainEqual([
      "start",
      "audio.theme",
    ]);
  });

  test("after a reconnect, skipping a line that plays the old page's loop again starts it on the new page", async () => {
    const source = `${DEFINES}
scene start
${LOOP_LINE}
  HERO:
    [[show portrait SPRITE]]
    ((play music next_theme loop))
    The skipped line.

  HERO:
    [[show portrait SPRITE]]
    ((play music theme loop))
    The line that brings the theme back.

  HERO:
    The successor.
end
`;
    const h = harness(source);
    await h.ready;
    h.jumpToFlow("start");
    h.game.start();
    for (let i = 0; i < 12; i += 1) {
      h.releaseAssets();
      await flushMicrotasks(20);
      h.game.update(tick(16));
    }
    expect(starts(h.messages)).toHaveLength(1);

    h.holdAudioLoads(true);
    h.game.continue();
    for (let i = 0; i < 10; i += 1) {
      await flushMicrotasks(20);
      h.game.update(tick(16));
    }
    h.game.continue();
    for (let i = 0; i < 10; i += 1) {
      await flushMicrotasks(20);
      h.game.update(tick(16));
    }
    expect(musicBatches(h.messages)).toEqual([
      [["start", "audio.theme"]],
    ]);

    h.reset();
    h.holdAudioLoads(false);
    h.releaseAudioLoads();
    await h.reconnect();
    await flushMicrotasks(60);
    h.reset();

    h.game.continue();
    for (let i = 0; i < 12; i += 1) {
      h.releaseAssets();
      await flushMicrotasks(20);
      h.game.update(tick(16));
    }
    expect(beatText(h.game.vm).trim()).toBe("The successor.");
    expect(
      musicBatches(h.messages)
        .flat()
        .filter(([control]: string[]) => control === "start"),
    ).toContainEqual(["start", "audio.theme"]);
  });

  test("skipping a waiting line while a reconnect restores sends its loop's start once to the new page", async () => {
    const source = `${DEFINES}
scene start
  HERO:
    [[show portrait SPRITE]]
    ((play music theme loop))
    The skipped line.

  HERO:
    The successor.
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

    h.reset();
    const reconnecting = h.reconnect();
    h.game.continue();
    for (let i = 0; i < 12; i += 1) {
      h.releaseAssets();
      await flushMicrotasks(20);
      h.game.update(tick(16));
    }
    await reconnecting;
    expect(starts(h.messages)).toEqual([{ to: 1, time: undefined }]);
  });

  test("a loop already playing starts on the new page when its load answers after the restore timeout", async () => {
    const h = harness(waitingLine(LOOP_LINE, "((play music next_theme loop))"));
    await playFirstLine(h);
    await waitOnPicture(h);

    h.holdAudioLoads(true);
    const reconnecting = h.reconnect();
    await flushMicrotasks(60);
    const themeLoads = () =>
      h.heldAudioLoads().filter((m) => m.params?.key === "audio.theme");
    expect(themeLoads()).toHaveLength(1);
    expect(h.timerDelays()).toContain(
      h.game.module.assets.config.beat_timeout * 1000,
    );
    h.flushTimers();
    await reconnecting;
    expect(starts(h.messages)).toEqual([]);

    expect(h.releaseAudioLoads(themeLoads())).toBe(1);
    await flushMicrotasks(60);
    expect(timedBatch(h.messages)).toBeUndefined();
    expect(starts(h.messages, "audio.next_theme")).toEqual([]);
    expect(starts(h.messages)).toEqual([{ to: 1, time: undefined }]);
  });

  test("muting an animated preview while its loop loads keeps the loop silent after the load answers", async () => {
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
    const previewed = h.game.preview(MAIN_URI, line, undefined, undefined, { playId: 1 });
    await flushMicrotasks(30);
    h.flushTimers();
    expect(await previewed).not.toBeNull();
    await flushMicrotasks(30);
    expect(h.game.playingBeat).toBe(true);

    h.game.setPreviewAudio(false);
    expect(h.game.playingBeat).toBe(false);
    h.holdAudioLoads(false);
    expect(h.releaseAudioLoads()).toBeGreaterThan(0);
    await flushMicrotasks(60);
    expect(starts(h.messages)).toEqual([]);
  });

  test("finishing an animated preview with a click starts the loop it was still loading", async () => {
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
    const previewed = h.game.preview(MAIN_URI, line, undefined, undefined, { playId: 1 });
    await flushMicrotasks(30);
    h.flushTimers();
    expect(await previewed).not.toBeNull();
    await flushMicrotasks(30);
    expect(h.game.playingBeat).toBe(true);
    expect(starts(h.messages)).toEqual([]);

    h.emitEvent("pointerdown", "root", { button: 0 });
    await flushMicrotasks(30);
    expect(h.game.playingBeat).toBe(false);
    h.holdAudioLoads(false);
    h.releaseAudioLoads();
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
    const previewed = h.game.preview(MAIN_URI, line, undefined, undefined, { playId: 1 });
    await flushMicrotasks(30);
    h.flushTimers();
    expect(await previewed).not.toBeNull();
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
