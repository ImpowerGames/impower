import { SparkdownCompiler } from "@impower/sparkdown/src/compiler";
import type { SparkProgram } from "@impower/sparkdown/src/compiler/types";
import { describe, expect, test } from "vitest";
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

interface Sent {
  message: string;
  line: number;
  type?: number;
}

const gameOf = (lines: string[], options: object = {}) => {
  const game = gameUnderTest({
    now: () => 0,
    setTimeout: (() => 0) as never,
    resolve: (path: string) => path,
    fetch: async () => "",
    log: () => {},
    program: compile(lines),
    ...options,
  } as never);
  const heard = (method: string) => {
    const sent: Sent[] = [];
    game.connection.outgoing.addListener(method, ({ params }: any) => {
      const { message, type, location } = params;
      sent.push({ message, line: location.range.start.line, ...(type ? { type } : {}) });
    });
    return sent;
  };
  const prints = heard("game/printed");
  const errors = heard("game/runtimeError");
  const playUntil = (done: () => boolean) => {
    for (let i = 0; i < 8 && !done(); i += 1) {
      game.clickedToContinue();
    }
  };
  return { game, prints, errors, playUntil };
};

const SCRIPT = [
  "scene start",
  "  Before.",
  '  & print("first", 1)',
  '  & warn("low", 2)',
  "  Between.",
  "  & check()",
  "  After.",
  "end",
  "",
  "function check()",
  '  print("second")',
  "end",
  "",
];

const LOW = { message: "low 2", line: 3, type: 2 };

describe("print() and warn() in a game (I-548)", () => {
  test("PLAY reports each print and each warning at its own line, and goes on", () => {
    const { game, prints, errors, playUntil } = gameOf(SCRIPT);
    game.start();
    playUntil(() => prints.length === 2);
    expect(prints).toEqual([
      { message: "first 1", line: 2 },
      { message: "second", line: 10 },
    ]);
    expect(errors).toEqual([LOW]);
    expect(game.state).toBe("running");
  });

  test.each([
    ["warn()", 2, "The script raised a warning with no text."],
    ['warn(" ")', 2, "The script raised a warning with no text."],
    ['error("")', 1, "The script raised an error with no text."],
  ])("%s is reported with a text that says it had none", (call, type, message) => {
    const { game, errors, playUntil } = gameOf(["scene start", "  Before.", `  & ${call}`, "  After.", "end", ""]);
    game.start();
    playUntil(() => errors.length === 1);
    expect(errors).toEqual([{ message, line: 2, type }]);
  });

  test.each([2, 4, 6])("a scrubbed preview of line %i reports no print", async (line) => {
    const { game, prints } = gameOf(SCRIPT, { previewFrom: { file: MAIN, line } });
    game.simulate();
    await game.preview(MAIN, line);
    expect(prints).toEqual([]);
  });

  test("PLAY from a later line reports no print from the route it replays to reach that line", () => {
    const { game, prints, playUntil } = gameOf(SCRIPT, { startFrom: { file: MAIN, line: 4 } });
    game.simulate();
    expect(game.simulation).toBe("success");
    game.start();
    expect(prints).toEqual([]);
    playUntil(() => prints.length === 1);
    expect(prints).toEqual([{ message: "second", line: 10 }]);
  });

  test.each([
    ["from its first line", 2, false],
    ["from a later line, after replaying its route", 3, true],
  ])("PLAY %s reports what a declaration prints once, when the run starts", (_, line, replays) => {
    const { game, prints } = gameOf(
      ['store ready = print("declared")', "scene start", "  Hello.", "  Bye.", "end", ""],
      { startFrom: { file: MAIN, line } },
    );
    if (replays) {
      game.simulate();
    }
    expect(prints).toEqual([]);
    game.start();
    expect(prints).toEqual([{ message: "declared", line: 0 }]);
  });

  const DECLARED = ['store ready = print("declared")', "scene start", "  Hello.", "  Bye.", "end", ""];

  test("a run resumed from a save reports nothing its declarations print", () => {
    const saved = gameOf(DECLARED);
    saved.game.start();
    const save = saved.game.save();
    const resumed = gameOf(DECLARED);
    expect(resumed.game.loadToResume(save)).toBe(true);
    resumed.game.start();
    expect(resumed.prints).toEqual([]);
    const loaded = gameOf(DECLARED);
    loaded.game.start(save);
    expect(loaded.prints).toEqual([]);
  });

  test.each([
    ["changed", ['store ready = print("changed")', ...DECLARED.slice(1)], [{ message: "changed", line: 0 }]],
    ["removed", ["store ready = 1", ...DECLARED.slice(1)], []],
    ["left alone", [...DECLARED.slice(0, 3), "  Farewell.", "end", ""], [{ message: "declared", line: 0 }]],
  ])("a declaration's print %s by an update before the run is reported as the new program has it", (_, lines, expected) => {
    const { game, prints } = gameOf(DECLARED, { startFrom: { file: MAIN, line: 3 } });
    game.updateProgram(compile(lines));
    game.simulate();
    expect(game.simulation).toBe("success");
    game.start();
    expect(prints).toEqual(expected);
  });

  test("PLAY from a line no route reaches reports what a declaration prints once", () => {
    const { game, prints } = gameOf(
      [
        'store ready = print("declared")',
        "scene start",
        "  Hello.",
        "  if false then",
        "    Never.",
        "  end",
        "  done",
        "  Unreached.",
        "end",
        "",
      ],
      { startFrom: { file: MAIN, line: 7 } },
    );
    game.simulate();
    expect(game.simulation).toBe("fail");
    game.start();
    expect(prints).toEqual([{ message: "declared", line: 0 }]);
  });
});
