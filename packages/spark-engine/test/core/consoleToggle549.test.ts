import { describe, expect, test } from "vitest";
import { SparkdownCompiler } from "@impower/sparkdown/src/compiler";
import type { SparkProgram } from "@impower/sparkdown/src/compiler/types";
import { gameUnderTest } from "../harness/gameUnderTest";

const MAIN = "file:///local/main.sd";

const compile = (lines: string[]): SparkProgram => {
  const compiler = new SparkdownCompiler();
  compiler.configure({
    files: [
      {
        uri: MAIN,
        type: "script",
        name: "main",
        ext: "sd",
        text: lines.join("\n"),
        version: 1,
        languageId: "sparkdown",
      },
    ] as never,
    seedBuiltinsIntoStory: true,
  });
  return compiler.compile({ textDocument: { uri: MAIN } }).program as SparkProgram;
};

const gameOf = (program: SparkProgram, options: object = {}) => {
  const game = gameUnderTest({
    now: () => 0,
    setTimeout: (() => 0) as never,
    resolve: (path: string) => path,
    fetch: async () => "",
    log: () => {},
    program,
    ...options,
  } as never);
  const toggles: boolean[] = [];
  game.connection.outgoing.addListener("game/toggledConsole", (message: any) => {
    toggles.push(message.params.open);
  });
  return { game, toggles };
};

const TOGGLES = [
  "scene start",
  "  Before.",
  "  & debug.console.open()",
  "  Opened.",
  "  & debug.console.close()",
  "  Closed.",
  "end",
  "",
];

describe("debug.console.open() and debug.console.close()", () => {
  test("compile with no diagnostics", () => {
    expect(Object.values(compile(TOGGLES).diagnostics ?? {}).flat()).toEqual([]);
  });

  test("tell the player to open and close the console in PLAY", () => {
    const { game, toggles } = gameOf(compile(TOGGLES));
    game.start();
    for (let i = 0; i < 8 && toggles.length < 2; i += 1) {
      game.clickedToContinue();
    }
    expect(toggles).toEqual([true, false]);
  });

  test("tell the player nothing in a preview of the line, or of a line after it", async () => {
    const program = compile(TOGGLES);
    for (const line of [2, 3, 5]) {
      const { game, toggles } = gameOf(program, { previewFrom: { file: MAIN, line } });
      game.simulate();
      await game.preview(MAIN, line);
      expect(toggles).toEqual([]);
    }
  });

  test("tell the player nothing while PLAY replays the route to its first line", () => {
    const { game, toggles } = gameOf(compile(TOGGLES), {
      startFrom: { file: MAIN, line: 3 },
    });
    game.simulate();
    expect(game.simulation).toBe("success");
    game.start();
    expect(toggles).toEqual([]);
    for (let i = 0; i < 8 && toggles.length < 1; i += 1) {
      game.clickedToContinue();
    }
    expect(toggles).toEqual([false]);
  });
});
