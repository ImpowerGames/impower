import { describe, expect, test } from "vitest";
import { SparkdownCompiler } from "@impower/sparkdown/src/compiler";
import { gameUnderTest } from "../harness/gameUnderTest";

const MAIN = "file:///C:/proj/main.sd";
const HELPER = "file:///C:/proj/helper.luau";

function files(texts: Record<string, string>) {
  return Object.entries(texts).map(([uri, text]) => ({
    uri,
    type: "script",
    name: uri.split("/").pop()!.replace(/\.[^.]+$/, ""),
    ext: uri.endsWith(".luau") ? "luau" : "sd",
    text,
    version: 1,
    languageId: "sparkdown",
  }));
}

function endedGame(luau: string) {
  const compiler = new SparkdownCompiler();
  compiler.configure({
    files: files({
      [MAIN]: 'scene start\n  run "helper"\n  After.\nend\n',
      [HELPER]: luau,
    }) as never,
    seedBuiltinsIntoStory: true,
  });
  const program = compiler.compile({ textDocument: { uri: MAIN } }).program;
  const game = gameUnderTest({
    now: () => 0,
    setTimeout: (() => 0) as never,
    resolve: (p: string) => p,
    fetch: async () => "",
    log: () => {},
    program,
  } as never);
  game.start();
  for (let i = 0; i < 12 && !game.ending; i += 1) {
    game.continue();
  }
  return game;
}

describe("an error ending inside a run file names the thread, frame and line by the file (I-3284, I-3890)", () => {
  test.each([
    { variant: "a top-level error", luau: 'error("boom")\n', line: 0 },
    { variant: "a nil call", luau: "local x = nil\nx()\n", line: 1 },
    {
      variant: "an error inside a declared function",
      luau: 'function f()\n  error("boom")\nend\nf()\n',
      line: 1,
    },
  ])("$variant", ({ luau, line }) => {
    const game = endedGame(luau);
    expect(game.ending?.kind).toBe("error");
    const threads = game.getThreads();
    expect(threads.map((t) => t.name)).toEqual(["helper"]);
    const frames = game.getStackTrace(threads[0]!.id).stackFrames;
    expect(frames.map((f) => f.name)).toEqual(["helper"]);
    for (const location of [game.ending?.location, frames[0]!.location]) {
      expect(location?.uri).toBe(HELPER);
      expect(location?.range.start.line).toBe(line);
    }
  });
});
