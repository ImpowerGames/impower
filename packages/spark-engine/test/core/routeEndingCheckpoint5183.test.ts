import { describe, expect, test } from "vitest";
import { SparkdownCompiler } from "@impower/sparkdown/src/compiler";
import { Game } from "../../src/game/core/classes/Game";
import { requireChunks } from "../harness/compileProgram";
import { gameUnderTest } from "../harness/gameUnderTest";

const URI = "inmemory:///main.sd";

const compile = (text: string) => {
  const compiler = new SparkdownCompiler();
  compiler.configure({
    useBuiltinsPrelude: true,
    seedBuiltinsIntoStory: true,
    files: [{ uri: URI, type: "script", name: "main", ext: "sd", text, version: 1, languageId: "sparkdown" }],
  } as never);
  return requireChunks(compiler.compile({ textDocument: { uri: URI } } as never).program);
};

const DEFINES = [
  ...["hero", "villain"].flatMap((name) => [`define image.${name} {`, `  src = "https://example.com/${name}.png"`, "}", ""]),
  "layout banner {",
  "  text #note",
  "}",
  "",
  "layout notice {",
  "  if true then",
  "    text #line",
  "  end",
  "}",
  "",
  "layout hud {",
  "  text #label",
  "}",
  "",
];

const scene = (...lines: string[]) =>
  [...DEFINES, "scene start", ...lines.map((line) => `  ${line}`), "end", ""].join("\n");

const gameFor = (text: string) => {
  const program = compile(text);
  const game = gameUnderTest({
    program: program as any,
    setTimeout: ((fn: Function, _ms?: number, ...a: any[]) => {
      fn(...a);
      return 0;
    }) as any,
  } as any);
  return { game: game as any, program: program as any };
};

const lineOf = (text: string, at: string) => text.split("\n").findLastIndex((l) => l.trim() === at);

const routeTo = ({ game, program }: ReturnType<typeof gameFor>, line: number) => {
  game.setStartFrom({ file: URI, line }, "last");
  const to = game.startAddress as number;
  const route = Game.planRoute(game.vm, program.chunks, game.routeStartOf(to), to);
  expect(route).toBeTruthy();
  const saved = JSON.parse(game.patchAndSimulateRoute(route!)!);
  expect(game.simulation).toBe("success");
  const { hold, ...beat } = game.module.interpreter.nextBeat;
  return { beat, ui: saved.modules.ui, audio: saved.modules.audio, ending: game.routeTargetEnding };
};

const SETUP = ["[[show portrait villain]]", "Setup."];

const CASES: [string, string, string, string][] = [
  ["a show before fin", scene(...SETUP, "[[show portrait hero]]", "One.", "fin"), "One.", "fin"],
  ["a show before -> END", scene(...SETUP, "[[show portrait hero]]", "One.", "-> END"), "One.", "-> END"],
  ["a hide", scene(...SETUP, "[[hide portrait]]", "One.", "fin"), "One.", "fin"],
  [
    "several shows",
    scene(...SETUP, "[[show portrait hero]]", "[[show backdrop villain]]", "[[show portrait villain]]", "One.", "fin"),
    "One.",
    "fin",
  ],
  ["the story's first beat", scene("[[show portrait hero]]", "One.", "fin"), "One.", "fin"],
  ["a layout the beat opens", scene("[[open hud]]", "Setup.", "[[open banner]]", "One.", "fin"), "One.", "fin"],
  ["a layout the beat closes", scene("[[open hud]]", "Setup.", "[[close hud]]", "One.", "fin"), "One.", "fin"],
  [
    "a layout the beat opens beside a picture",
    scene(...SETUP, "[[open banner]]", "[[show portrait hero]]", "One.", "fin"),
    "One.",
    "fin",
  ],
  ["a layout opened two lines above the beat", scene("Setup.", "[[open banner]]", "", "One.", "fin"), "One.", "fin"],
  ["a layout with a branch the beat opens", scene("Setup.", "[[open notice]]", "One.", "fin"), "One.", "fin"],
  ["the text of another box", scene("banner: First.", "Setup.", "banner: Second.", "One.", "fin"), "One.", "fin"],
  [
    "an ending reached through a divert",
    scene(...SETUP, "[[show portrait hero]]", "One.", "-> start.last", "branch last", "  fin", "end"),
    "One.",
    "fin",
  ],
  [
    "a beat inside an option",
    scene(...SETUP, "choose", "  * [Go]", "    [[show portrait hero]]", "    One.", "    fin", "end"),
    "One.",
    "fin",
  ],
  ["code between the beat and the ending", scene("& local n = 1", ...SETUP, "[[show portrait hero]]", "One.", "& n = 2", "fin"), "One.", "fin"],
];

describe("the route to the line that ends a story keeps the screen from before the beat it shows (#5183)", () => {
  test.each(CASES)("%s", (_name, text, beat, ending) => {
    const own = routeTo(gameFor(text), lineOf(text, beat));
    const last = routeTo(gameFor(text), lineOf(text, ending));
    expect(last.beat).toEqual(own.beat);
    expect(last.ui).toEqual(own.ui);
    expect(last.audio).toEqual(own.audio);
  });

  test("again on a route resumed from the one before it", () => {
    const [, text, beat, ending] = CASES[0]!;
    const own = routeTo(gameFor(text), lineOf(text, beat));
    const moving = gameFor(text);
    for (const at of [beat, ending, ending, beat, ending]) {
      const there = routeTo(moving, lineOf(text, at));
      expect(there.beat).toEqual(own.beat);
      expect(there.ui).toEqual(own.ui);
    }
  });
});
