import { Game } from "@impower/spark-engine/src/game/core/classes/Game";
import { SparkdownCompiler } from "@impower/sparkdown/src/compiler/classes/SparkdownCompiler";
import { afterEach, describe, expect, test, vi } from "vitest";
import { RouteSearchLog } from "../src/main/workers/RouteSearchLog";
import { searchRouteTo } from "../src/main/workers/searchRouteTo";

const URI = "inmemory:///main.sd";

const BEATS = 60;

const TEXT = [
  "store trust = 0",
  "",
  "scene start",
  ...Array.from({ length: BEATS }, (_, i) =>
    i % 3 === 0
      ? [`  Opening action ${i}.`]
      : [`  ${i % 3 === 1 ? "RAFFLES" : "BUNNY"}:`, `    Line ${i} of the talk.`],
  ).flat(),
  "  choose",
  "    * [Trust him.]",
  "      trust += 2",
  "    * [Doubt him.]",
  "      trust -= 1",
  "  end",
  "  He's watching Raffles.",
  "  RAFFLES:",
  "    Bunny.",
  "  Raffles turns to face him.",
  "  RAFFLES:",
  "    (searching his face)",
  "    _Do you understand_? {trust}",
  "  The thunder answers.",
  "end",
  "",
].join("\n");

const lineOf = (label: string) => {
  const line = TEXT.split("\n").findIndex((l) => l.includes(label));
  expect(line).toBeGreaterThanOrEqual(0);
  return line;
};

function compile() {
  const compiler = new SparkdownCompiler();
  compiler.configure({
    useBuiltinsPrelude: true,
    seedBuiltinsIntoStory: true,
    files: [{ uri: URI, type: "script", name: "main", ext: "sd", text: TEXT, version: 1, languageId: "sparkdown" }],
  } as never);
  const program = compiler.compile({ textDocument: { uri: URI } }).program;
  expect(program.chunks, JSON.stringify(program.diagnostics)).toBeTruthy();
  return program;
}

function gameOf(program: unknown) {
  return new Game({
    program,
    now: () => 0,
    setTimeout: ((fn: Function) => {
      fn();
      return 0;
    }) as never,
  } as never);
}

function select(game: Game, label: string, log: RouteSearchLog) {
  game.setStartFrom({ file: URI, line: lineOf(label) }, "last");
  const to = game.startAddress!;
  const checkpoint = searchRouteTo(game, to, log, {});
  expect(game.simulation).toBe("success");
  return { to, checkpoint: JSON.parse(checkpoint!) };
}

function shownWhile(run: () => void): number {
  const showBeat = vi.spyOn(Game.prototype as never, "showBeat" as never);
  try {
    run();
    return showBeat.mock.calls.length;
  } finally {
    showBeat.mockRestore();
  }
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe("a selection on the program the last route was planned on", () => {
  for (const [first, second] of [
    ["He's watching Raffles.", "_Do you understand_?"],
    ["He's watching Raffles.", "Raffles turns to face him."],
    ["_Do you understand_?", "He's watching Raffles."],
  ] as const) {
    test(`resumes from a checkpoint of that route when the caret moves from "${first}" to "${second}"`, () => {
      const program = compile();
      const kept = gameOf(program);
      const log = new RouteSearchLog();
      const fromTop = shownWhile(() => select(kept, first, log));
      expect(fromTop).toBeGreaterThan(BEATS / 2);

      kept.setStartFrom({ file: URI, line: lineOf(second) }, "last");
      const to = kept.startAddress!;
      expect(kept.routeResumption(kept.routeStartOf(to), to).resumeFrom).toBeDefined();

      let resumed!: ReturnType<typeof select>;
      const shown = shownWhile(() => {
        resumed = select(kept, second, log);
      });
      expect(shown).toBeLessThan(8);

      const fresh = select(gameOf(program), second, new RouteSearchLog());
      expect(resumed.to).toBe(fresh.to);
      expect(resumed.checkpoint).toEqual(fresh.checkpoint);
    }, 120_000);
  }
});
