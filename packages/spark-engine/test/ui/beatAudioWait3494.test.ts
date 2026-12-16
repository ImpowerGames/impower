import { type File } from "@impower/sparkdown/src/compiler/types/File";
import { describe, expect, test, vi } from "vitest";
import type { Clock } from "../../src/game/core/classes/Clock";
import { Coordinator } from "../../src/game/core/classes/Coordinator";
import type { Game } from "../../src/game/core/classes/Game";
import {
  createHarness,
  flattenMessages,
  flushMicrotasks,
  MAIN_URI,
  type UIHarness,
} from "./harness/uiTestHarness";

const LIMIT_SECONDS = 3;

const SPRITE = {
  uri: "inmemory:///sprite.png",
  type: "image",
  name: "SPRITE",
  ext: "png",
  src: "/file:/proj/sprite.png?v=1",
} as File;

const SOURCE = `define assets as config with
  beat_timeout = ${LIMIT_SECONDS}
end

define mia as character with
  name = "MIA"
end

define theme as audio with
  src = "https://example.com/theme.mp3"
end

define storm as audio with
  src = "https://example.com/storm.mp3"
end

define mia_hello as audio with
  src = "https://example.com/mia_hello.wav"
end

scene start
  MIA: The quiet line.
  MIA:
    ((play music theme loop))
    The music line.
  MIA: The line after.
  MIA:
    [[show portrait SPRITE]]
    ((play voice mia_hello))
    The voiced line.
  MIA:
    ((play music storm loop))
    The storm line.
end
`;

const lineOf = (text: string) => SOURCE.split("\n").findIndex((l) => l.includes(text));
const QUIET = lineOf("The quiet line.");
const MUSIC = lineOf("The music line.");
const AFTER = lineOf("The line after.");
const VOICED = lineOf("The voiced line.");

const tick = (deltaMS = 0) => ({ deltaMS }) as Clock;

const audioLoads = (h: UIHarness) =>
  flattenMessages(h.messages)
    .filter((m) => m?.method === "audio/load")
    .map((m) => m.params.key as string);

const starts = (h: UIHarness) =>
  flattenMessages(h.messages)
    .filter((m) => m?.method === "audio/update")
    .flatMap((m) =>
      (m.params.updates as { control: string; key?: string }[])
        .filter((u) => u.control === "start")
        .map((u) => ({ key: u.key, time: m.params.time as number | undefined })),
    );

const startsOf = (h: UIHarness, key: string) => starts(h).filter((s) => s.key === key);

const limits = (h: UIHarness) => h.timerDelays().filter((ms) => ms === LIMIT_SECONDS * 1000);

async function stopped(audio: boolean, holdAssets = false): Promise<UIHarness> {
  const h = createHarness(SOURCE, QUIET, { assets: [SPRITE], holdAssets });
  await h.ready;
  h.game.setPreviewAudio(audio);
  await h.preview(QUIET);
  await flushMicrotasks(20);
  h.flushTimers();
  h.reset();
  h.holdAudioLoads(true);
  return h;
}

async function move(h: UIHarness, line: number, playId?: number) {
  const shown = { yet: false };
  void h.game
    .preview(MAIN_URI, line, undefined, undefined, playId != null ? { playId } : undefined)
    .then((address) => {
      shown.yet = address != null;
    });
  await flushMicrotasks(60);
  return shown;
}

describe("a previewed line and the looping sounds heard with it show together (#3494)", () => {
  test("the line waits for the loop, and the loop starts as the line shows", async () => {
    const h = await stopped(true);
    const shown = await move(h, MUSIC);
    expect(h.heldAudioLoads().map((m) => m.params.key)).toEqual(["audio.theme"]);
    expect(shown.yet).toBe(false);
    expect(starts(h)).toEqual([]);

    h.holdAudioLoads(false);
    h.releaseAudioLoads();
    await flushMicrotasks(60);
    expect(shown.yet).toBe(true);
    expect(startsOf(h, "audio.theme")).toHaveLength(1);
  });

  test("a loop already playing is neither waited for nor requested again", async () => {
    const h = await stopped(true);
    h.holdAudioLoads(false);
    await move(h, MUSIC);
    expect(startsOf(h, "audio.theme")).toHaveLength(1);
    h.reset();
    h.holdAudioLoads(true);
    expect((await move(h, AFTER)).yet).toBe(true);
    expect(audioLoads(h)).toEqual([]);
    expect(starts(h)).toEqual([]);
  });

  test("with beat audio off the line shows at once and no audio is requested", async () => {
    const h = await stopped(false);
    for (const line of [MUSIC, AFTER, VOICED]) {
      expect((await move(h, line)).yet).toBe(true);
    }
    expect((await move(h, MUSIC, 1)).yet).toBe(true);
    expect(audioLoads(h).filter((key) => key.startsWith("audio."))).toEqual([]);
  });

  test("moving to a line neither waits for nor requests a sound that only plays with the beat", async () => {
    const h = await stopped(true);
    h.holdAudioLoads(false);
    await move(h, MUSIC);
    h.reset();
    h.holdAudioLoads(true);
    expect((await move(h, VOICED)).yet).toBe(true);
    expect(audioLoads(h)).toEqual([]);
  });

  test("a loop that never answers holds one line up to `beat_timeout` and no later line, and starts when it arrives", async () => {
    const h = await stopped(true);
    const first = await move(h, MUSIC);
    expect(first.yet).toBe(false);
    expect(limits(h)).toHaveLength(1);
    h.flushTimers();
    await flushMicrotasks(60);
    expect(first.yet).toBe(true);
    for (const line of [AFTER, MUSIC, AFTER, MUSIC, AFTER]) {
      expect((await move(h, line)).yet).toBe(true);
    }
    expect(startsOf(h, "audio.theme")).toEqual([]);

    h.holdAudioLoads(false);
    h.releaseAudioLoads();
    await flushMicrotasks(60);
    expect(startsOf(h, "audio.theme")).toHaveLength(1);
  });

  test("a loop given up on is waited for again once its file changes", async () => {
    const h = await stopped(true);
    await move(h, MUSIC);
    const warned = vi.spyOn(console, "warn").mockImplementation(() => {});
    h.flushTimers();
    expect(warned).toHaveBeenCalledWith(
      `spark-engine: audio still loading after ${LIMIT_SECONDS}s: audio.theme`,
    );
    warned.mockRestore();
    await flushMicrotasks(60);
    await move(h, QUIET);
    const theme = h.game.module.audio.context.audio!["theme"] as { src: string };
    theme.src = "https://example.com/theme-fixed.mp3";
    const shown = await move(h, MUSIC);
    expect(shown.yet).toBe(false);
    h.holdAudioLoads(false);
    h.releaseAudioLoads();
    await flushMicrotasks(60);
    expect(shown.yet).toBe(true);
    expect(startsOf(h, "audio.theme")).toHaveLength(1);
  });

  test("a line the cursor moves on to does not wait for the loop of the line it left", async () => {
    const h = await stopped(true);
    const left = await move(h, MUSIC);
    expect(left.yet).toBe(false);
    expect((await move(h, QUIET)).yet).toBe(true);
    expect(left.yet).toBe(false);
    const warned = vi.spyOn(console, "warn").mockImplementation(() => {});
    h.flushTimers();
    await flushMicrotasks(60);
    expect(warned).not.toHaveBeenCalled();
    warned.mockRestore();
  });

  test("switching beat audio off ends the wait for a loop", async () => {
    const h = await stopped(true);
    const shown = await move(h, MUSIC);
    expect(shown.yet).toBe(false);
    h.game.setPreviewAudio(false);
    await flushMicrotasks(60);
    expect(shown.yet).toBe(true);
    const warned = vi.spyOn(console, "warn").mockImplementation(() => {});
    h.flushTimers();
    await flushMicrotasks(60);
    expect(warned).not.toHaveBeenCalled();
    warned.mockRestore();
    h.releaseAudioLoads();
    await flushMicrotasks(60);
    expect(startsOf(h, "audio.theme")).toEqual([]);
  });

  test.each([
    [
      "the cursor leaves every scene",
      async (h: UIHarness) => expect(await h.game.preview("inmemory:///notes.sd", 0)).toBeNull(),
    ],
    ["the game is destroyed", async (h: UIHarness) => h.game.destroy()],
  ])("a wait for a loop warns of nothing once %s", async (_, leave) => {
    const h = await stopped(true);
    expect((await move(h, MUSIC)).yet).toBe(false);
    expect(limits(h)).toHaveLength(1);
    await leave(h);
    await flushMicrotasks(60);
    const warned = vi.spyOn(console, "warn").mockImplementation(() => {});
    h.flushTimers();
    await flushMicrotasks(60);
    expect(warned).not.toHaveBeenCalled();
    warned.mockRestore();
  });

  test("a played line's wait for its sound warns of nothing once the game is destroyed", async () => {
    const h = createHarness(SOURCE, 0, {
      beforeConnect: (game) => {
        game.context.system.previewing = undefined;
      },
    });
    await h.ready;
    h.holdAudioLoads(true);
    h.game.module.audio.schedule("voice", [{ control: "play", assets: ["mia_hello"] }]);
    await flushMicrotasks(20);
    expect(limits(h).length).toBeGreaterThan(0);
    h.game.destroy();
    const warned = vi.spyOn(console, "warn").mockImplementation(() => {});
    h.flushTimers();
    expect(warned).not.toHaveBeenCalled();
    warned.mockRestore();
  });

  test("a game whose page is replaced while a loop loads waits for that loop again", async () => {
    const h = await stopped(true);
    await move(h, MUSIC);
    await h.reconnect();
    const warned = vi.spyOn(console, "warn").mockImplementation(() => {});
    h.flushTimers();
    expect(warned).not.toHaveBeenCalled();
    warned.mockRestore();
    await move(h, QUIET);
    expect((await move(h, MUSIC)).yet).toBe(false);
  });

  test.each([
    ["is switched off before it arrives", true],
    ["fails to load", false],
  ])("a loop played past its limit requests nothing more when beat audio or the file %s", async (_, off) => {
    const h = await stopped(true);
    await move(h, MUSIC, 1);
    h.flushTimers();
    await flushMicrotasks(60);
    for (let i = 0; i < 4; i += 1) {
      h.game.update(tick(16));
      await flushMicrotasks(20);
    }
    h.reset();
    if (off) {
      h.game.setPreviewAudio(false);
      h.releaseAudioLoads();
    } else {
      for (const { id, method } of h.heldAudioLoads()) {
        h.game.connection.receive({
          jsonrpc: "2.0",
          id,
          method,
          error: { code: -32603, message: "unreadable" },
        } as never);
      }
    }
    await flushMicrotasks(60);
    expect(audioLoads(h)).toEqual([]);
    expect(startsOf(h, "audio.theme")).toEqual([]);
  });

  test("a beat played in the preview loads its picture and its sound together, under one `beat_timeout`", async () => {
    const h = await stopped(true, true);
    h.holdAudioLoads(false);
    await move(h, MUSIC);
    h.flushTimers();
    h.reset();
    h.holdAudioLoads(true);
    const shown = await move(h, VOICED, 1);
    expect(h.heldAssetLoadCount()).toBeGreaterThan(0);
    expect(h.heldAudioLoads().map((m) => m.params.key)).toContain("audio.mia_hello");
    expect(shown.yet).toBe(false);

    h.flushTimers();
    await flushMicrotasks(60);
    expect(shown.yet).toBe(true);
    for (let i = 0; i < 4; i += 1) {
      h.releaseAssets();
      await flushMicrotasks(60);
      h.game.update(tick(16));
    }
    expect(h.game.module.ui.image.shown("portrait")).toBeDefined();
    expect(startsOf(h, "audio.mia_hello")).toEqual([]);
  });
});

describe("a previewed line and its slow picture show together, within `beat_timeout` (#3494)", () => {
  test("nothing of the line is written until its picture arrives, and then all of it once", async () => {
    const h = await stopped(false, true);
    const shown = await move(h, VOICED);
    expect(h.heldAssetLoadCount()).toBeGreaterThan(0);
    expect(limits(h)).toHaveLength(1);
    expect(shown.yet).toBe(false);
    const writes = () => JSON.stringify(h.messages);
    expect(writes()).not.toContain("voiced");
    expect(writes()).not.toContain("ui/write-image");
    h.releaseAssets();
    await flushMicrotasks(60);
    expect(shown.yet).toBe(true);
    expect(h.game.module.ui.image.shown("portrait")).toBeDefined();
  });
});

describe("a played line and its own sounds share `beat_timeout` (#3494)", () => {
  const played = async () => {
    const h = createHarness(SOURCE, 0, {
      beforeConnect: (game) => {
        game.context.system.composeBeats = true;
        game.context.system.previewing = undefined;
      },
    });
    await h.ready;
    h.jumpToFlow("start");
    const beats = [h.nextBeat()!, h.nextBeat()!, h.nextBeat()!, h.nextBeat()!];
    h.reset();
    return { h, beats };
  };

  const step = async (coordinator: Coordinator<Game>) => {
    for (let i = 0; i < 6; i += 1) {
      await flushMicrotasks(20);
      coordinator.onUpdate(tick(16));
    }
    await flushMicrotasks(60);
  };

  const beatTime = (h: UIHarness) =>
    flattenMessages(h.messages).find((m) => m.method === "ui/beat" && m.params?.time != null)
      ?.params.time as number | undefined;

  test("a sound that loads in time starts with the line", async () => {
    const { h, beats } = await played();
    h.holdAudioLoads(true);
    const coordinator = new Coordinator(h.game, beats[3]!);
    await step(coordinator);
    expect(beatTime(h)).toBeUndefined();
    h.releaseAudioLoads();
    await step(coordinator);
    expect(beatTime(h)).toBeDefined();
    expect(startsOf(h, "audio.mia_hello")).toEqual([
      { key: "audio.mia_hello", time: beatTime(h) },
    ]);
  });

  test("a sound that never answers holds the line only up to the limit, and does not start when it arrives later", async () => {
    const { h, beats } = await played();
    h.holdAudioLoads(true);
    const coordinator = new Coordinator(h.game, beats[3]!);
    await step(coordinator);
    expect(beatTime(h)).toBeUndefined();
    expect(limits(h).length).toBeGreaterThan(0);
    h.flushTimers();
    await step(coordinator);
    expect(beatTime(h)).toBeDefined();

    h.holdAudioLoads(false);
    h.releaseAudioLoads();
    await step(coordinator);
    expect(startsOf(h, "audio.mia_hello")).toEqual([]);
  });

  test("a line's own loop that arrives after the limit starts then, while the game still holds it", async () => {
    const { h, beats } = await played();
    h.holdAudioLoads(true);
    const coordinator = new Coordinator(h.game, beats[1]!);
    await step(coordinator);
    h.flushTimers();
    await step(coordinator);
    expect(beatTime(h)).toBeDefined();
    expect(startsOf(h, "audio.theme")).toEqual([]);

    h.holdAudioLoads(false);
    h.releaseAudioLoads();
    await step(coordinator);
    expect(startsOf(h, "audio.theme")).toHaveLength(1);
  });
});
