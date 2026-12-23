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

  test("carry the last call on the route to PLAY's first line into PLAY", () => {
    const { game, toggles } = gameOf(compile(TOGGLES), {
      startFrom: { file: MAIN, line: 3 },
    });
    game.simulate();
    expect(game.simulation).toBe("success");
    expect(toggles).toEqual([]);
    game.start();
    expect(toggles).toEqual([true]);
    for (let i = 0; i < 8 && toggles.length < 2; i += 1) {
      game.clickedToContinue();
    }
    expect(toggles).toEqual([true, false]);
  });

  test("open the console when the call comes before PLAY's first line, or inside it", () => {
    const before = ["scene start", "  & debug.console.open()", "  Hello.", "end", ""];
    const inside = [
      "function peek()",
      "  debug.console.open()",
      '  return "Hello"',
      "end",
      "",
      "scene start",
      "  {peek()}.",
      "end",
      "",
    ];
    for (const [lines, line] of [[before, 0], [inside, 6]] as const) {
      const { game, toggles } = gameOf(compile([...lines]), {
        startFrom: { file: MAIN, line },
      });
      game.simulate();
      game.start();
      expect(toggles).toEqual([true]);
    }
  });

  test("reach PLAY through the checkpoint another game's route search left", () => {
    const program = compile(TOGGLES);
    const searched = gameOf(program, { startFrom: { file: MAIN, line: 3 } });
    searched.game.simulate();
    const checkpoint = searched.game.checkpointJson(searched.game.newestCheckpoint());
    const { game, toggles } = gameOf(program, { startFrom: { file: MAIN, line: 3 } });
    expect(game.load(checkpoint!)).toBe(true);
    game.start();
    expect(toggles).toEqual([true]);
    expect(searched.toggles).toEqual([]);
  });

  test("leave a player's save without the console, so loading it opens nothing", () => {
    const program = compile(TOGGLES);
    const { game } = gameOf(program, { startFrom: { file: MAIN, line: 3 } });
    game.simulate();
    game.start();
    const save = game.saveHere();
    const loaded = gameOf(program);
    expect(loaded.game.loadToResume(save!.data)).toBe(true);
    loaded.game.start();
    expect(loaded.toggles).toEqual([]);
  });
});
