import type { Game } from "@impower/spark-engine/src/game/core/classes/Game";
import { SparkdownCompiler } from "@impower/sparkdown/src/compiler";
import { describe, expect, test } from "vitest";
import { RouteSearchLog } from "../src/main/workers/RouteSearchLog";
import { searchRouteTo } from "../src/main/workers/searchRouteTo";
import { globalOf } from "@impower/sparkdown/test/vmReads";
import { gameUnderTest } from "@impower/spark-engine/test/harness/gameUnderTest";

const URI = "inmemory:///main.sd";

function compile(text: string) {
  const compiler = new SparkdownCompiler();
  compiler.configure({
    useBuiltinsPrelude: true,
    seedBuiltinsIntoStory: true,
    files: [
      {
        uri: URI,
        type: "script",
        name: "main",
        ext: "sd",
        text,
        version: 1,
        languageId: "sparkdown",
      },
    ],
  } as never);
  const program = compiler.compile({ textDocument: { uri: URI } }).program;
  expect(program.chunks, JSON.stringify(program.diagnostics)).toBeTruthy();
  return { compiler, program };
}

function gameOf(program: unknown) {
  return gameUnderTest({
    program,
    now: () => 0,
    setTimeout: ((fn: Function) => {
      fn();
      return 0;
    }) as never,
  } as never);
}

function target(game: Game, text: string, label: string) {
  const line = text.split("\n").findIndex((l) => l.includes(label));
  expect(line).toBeGreaterThanOrEqual(0);
  game.setStartFrom({ file: URI, line });
  return game.startAddress!;
}

const TEXT = [
  "store flag = false",
  "store total = 0",
  "",
  "",
  "",
  "scene start",
  "  Opening beat.",
  "  if flag then",
  "    total = 7",
  "    Inside branch.",
  "    Another inside beat.",
  "  else",
  "    Natural branch.",
  "  end",
  "  Shared beat {total}.",
  "end",
  "",
].join("\n");

describe("a forced branch", () => {
  test("does not carry over to a later line, resumed or searched afresh", () => {
    const { compiler, program } = compile(TEXT);
    const kept = gameOf(program);
    const inside = target(kept, TEXT, "Another inside beat.");
    searchRouteTo(kept, inside, new RouteSearchLog(), {});
    expect(kept.simulation).toBe("success");
    expect(globalOf(kept.vm, "total")).toBe(7);

    const updated = compiler.compile({ textDocument: { uri: URI } }).program;
    kept.updateProgram(updated);
    const shared = target(kept, TEXT, "Shared beat");
    expect(
      kept.routeResumption(kept.routeStartOf(shared), shared).resumeFrom,
    ).toBeDefined();
    searchRouteTo(kept, shared, new RouteSearchLog(), {});
    expect(kept.simulation).toBe("success");

    const fresh = gameOf(updated);
    const freshShared = target(fresh, TEXT, "Shared beat");
    searchRouteTo(fresh, freshShared, new RouteSearchLog(), {});
    expect(fresh.simulation).toBe("success");

    expect({
      resumed: globalOf(kept.vm, "total"),
      fresh: globalOf(fresh.vm, "total"),
    }).toEqual({ resumed: 0, fresh: 0 });
  }, 120_000);
});
