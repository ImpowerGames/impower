import { describe, expect, test } from "vitest";
import { SparkdownCompiler } from "@impower/sparkdown/src/compiler";
import type { SparkProgram } from "@impower/sparkdown/src/compiler/types";
import type { Clock } from "../../src/game/core/classes/Clock";
import type { Game } from "../../src/game/core/classes/Game";
import {
  createHarness,
  flushMicrotasks,
  MAIN_URI,
} from "../ui/harness/uiTestHarness";
import { gameUnderTest } from "../harness/gameUnderTest";

const MAIN = "file:///local/main.sd";

const SOURCE = [
  "define audio.theme {",
  '  src = "https://example.com/theme.wav"',
  "}",
  "",
  "define audio.rain {",
  '  src = "https://example.com/rain.wav"',
  "}",
  "",
  "scene start",
  "  ((play music theme))",
  "  The first beat.",
  "  ((play ambient rain))",
  "  The second beat.",
  "  The third beat.",
  "end",
  "",
].join("\n");

const SECOND = SOURCE.split("\n").findIndex(
  (line) => line.trim() === "The second beat.",
);

function compile(source: string): SparkProgram {
  const compiler = new SparkdownCompiler();
  compiler.configure({
    files: [
      {
        uri: MAIN,
        type: "script",
        name: "main",
        ext: "sd",
        text: source,
        version: 1,
        languageId: "sparkdown",
      },
    ] as never,
    seedBuiltinsIntoStory: true,
  });
  return compiler.compile({ textDocument: { uri: MAIN } })
    .program as SparkProgram;
}

const pending = (game: Game) => {
  const audio = game.module.audio as any;
  return {
    ready: new Set<number>(audio._triggerReady.keys()),
    loads: new Set<number>(audio._triggerLoads.keys()),
  };
};

const beatTriggers = (game: Game): number[] =>
  [...((game as any)._coordinator?._audioTriggerIds ?? [])] as number[];

const expectReleased = (game: Game, ids: number[]) => {
  const { ready, loads } = pending(game);
  for (const id of ids) {
    expect(ready.has(id)).toBe(false);
    expect(loads.has(id)).toBe(false);
  }
};

function run() {
  const game = gameUnderTest({
    now: () => 0,
    setTimeout: (() => 0) as never,
    resolve: (path: string) => path,
    fetch: async () => "",
    log: () => {},
    program: compile(SOURCE),
  } as never);
  (game.module.audio as any).loadAllAudio = async () => {};
  return game;
}

const scheduledOf = (game: Game, before: Set<number>) =>
  [...pending(game).loads].filter((id) => !before.has(id));

describe("a dropped beat releases its audio triggers (#3254)", () => {
  test("a step that replaces a beat still waiting to start releases its triggers", async () => {
    const game = run();
    game.start();
    await flushMicrotasks(5);
    const ids = scheduledOf(game, new Set());
    expect(ids.length).toBeGreaterThan(0);
    expect(ids.every((id) => pending(game).ready.has(id))).toBe(true);
    game.continue();
    await flushMicrotasks(5);
    expectReleased(game, ids);
  });

  test("rolling back releases the triggers of the beat it leaves", async () => {
    const game = run();
    game.start();
    await flushMicrotasks(5);
    game.module.audio.triggerAll(
      [...pending(game).loads],
      0,
    );
    const before = pending(game).loads;
    game.continue();
    await flushMicrotasks(5);
    const ids = scheduledOf(game, before);
    expect(ids.length).toBeGreaterThan(0);
    await game.rollBack("beat");
    await flushMicrotasks(5);
    expectReleased(game, ids);
  });

  test("stopping a preview beat play releases the triggers it scheduled", async () => {
    const h = createHarness(SOURCE, SECOND);
    await h.ready;
    (h.game.module.audio as any).loadAllAudio = () => new Promise(() => {});
    (h.game.module.audio as any).whenBeatAudioLoaded = () => undefined;
    h.game.setPreviewAudio(true);
    await flushMicrotasks(20);
    const before = pending(h.game).loads;
    await h.game.preview(MAIN_URI, SECOND, undefined, undefined, {
      playId: 1,
    });
    await flushMicrotasks(20);
    h.game.update({ deltaMS: 0 } as Clock);
    expect(h.game.playingBeat).toBe(true);
    const ids = [...beatTriggers(h.game), ...scheduledOf(h.game, before)];
    expect(ids.length).toBeGreaterThan(0);
    h.game.stopBeatPlay();
    expectReleased(h.game, ids);
  });

  test("a beat that starts normally still fires its triggers", async () => {
    const game = run();
    game.start();
    await flushMicrotasks(5);
    const ids = scheduledOf(game, new Set());
    expect(ids.length).toBeGreaterThan(0);
    (game as any)._coordinator.onUpdate({ deltaMS: 0 });
    await flushMicrotasks(5);
    (game as any)._coordinator.onUpdate({ deltaMS: 1000 });
    expectReleased(game, ids);
    expect(game.module.audio.state.channels?.["music"]?.looping ?? []).not.toEqual(
      [],
    );
  });
});
