import { describe, expect, test } from "vitest";
import {
  compileScript,
  placedErrorsOf,
  placeOf,
  programSession,
  warningsOf,
} from "./programHarness";

const scene = (...body: string[]) =>
  [
    "scene start",
    ...body.map((line) => `  ${line}`),
    "end",
    "scene other",
    "  Other.",
    "end",
    "scene takes(t)",
    "  Takes.",
    "end",
    "function same(a)",
    "  return a",
    "end",
    "",
  ].join("\n");

const reported = (text: string) => placedErrorsOf(compileScript(text).program);

const nameIn = (text: string, target: string, name = target) => {
  const lines = text.split("\n");
  const line = lines.findIndex((l) => l.includes(`-> ${target}`));
  return placeOf(line, lines[line]!.indexOf(`-> ${target}`) + 3, name);
};

const headerIn = (text: string, header: string): [string, string] => {
  const name = header.split(" ").at(-1)!;
  const line = text.split("\n").findIndex((l) => l.startsWith(header));
  return [
    placeOf(line, header.length - name.length, name),
    `\`${name}\` is a builtin global, so it cannot also be the name of a scene or function`,
  ];
};

const variable = (name: string) =>
  `Since \`${name}\` is a variable, it shouldn't be preceded by '->' here.`;
const captured = (name: string) =>
  `\`${name}\` is a builtin global, so this divert binds to it and cannot reach a scene, branch, or label named \`${name}\``;

const GAME_SCENE = "scene game\n  Game.\nend\n";
const GAME_FUNCTION = "function game()\n  return 1\nend\n";
const GAME_BRANCHES = "scene game\n  -> inner\n  branch inner\n    Inner.\n  end\nend\n";

const VALUES: [string, string][] = [
  ["a local", scene("local d = -> game")],
  ["an assignment", scene("local d = 1", "& d = -> game")],
  ["an argument of the script's function", scene("local r = same(-> game)")],
  ["an argument of a library function", scene("local r = tostring(-> game)")],
  ["an argument of a call statement", scene("& same(-> game)")],
  ["an argument of a divert", scene("-> takes(-> game)")],
  ["a table's field", scene("local t = { a = -> game }")],
  ["a comparison", scene("local q = -> other", "local c = q == -> game")],
  ["a condition", scene("if -> game then", "  Yes.", "end")],
  ["a call in story text", scene("Got {same(-> game)}.")],
  ["story text", scene("Got {-> game}.")],
  ["a store", `store s = -> game\n${scene("Hi.")}`],
  ["a const", `const k = -> game\n${scene("Hi.")}`],
  ["a returned value", `${scene("Hi.")}function ret()\n  return -> game\nend\n`],
];

describe("an arrow before a builtin global's name as a value is one error (#4511)", () => {
  test.each(VALUES)("%s", (_, text) => {
    expect(reported(text)).toEqual([[nameIn(text, "game"), variable("game")]]);
  });

  test.each(VALUES)("%s, with a scene of the name", (_, alone) => {
    const text = alone + GAME_SCENE;
    expect(reported(text)).toEqual([
      [nameIn(text, "game"), captured("game")],
      headerIn(text, "scene game"),
    ]);
  });

  test.each(["", GAME_SCENE])("a define's value, followed by %j", (after) => {
    const text = `define character.bob {\n  goes = -> game\n}\n${scene("Hi.")}${after}`;
    expect(reported(text)).toEqual([
      [placeOf(1, 9, "-> game"), "Initial value must be a number, string, boolean, or reference"],
      ...(after ? [headerIn(text, "scene game")] : []),
    ]);
  });

  test.each([
    ["a branch", ["local d = -> game", "branch game", "  Game.", "end"]],
    ["a label", ["label game", "Hi.", "local d = -> game"]],
  ])("with %s of the name in the scene", (_, body) => {
    const text = scene(...body);
    expect(reported(text)).toEqual([[nameIn(text, "game"), captured("game")]]);
  });

  test("with a branch of the name in another scene, which the name alone does not reach", () => {
    const text = `${scene("local d = -> game")}scene more\n  branch game\n    Game.\n  end\nend\n`;
    expect(reported(text)).toEqual([[nameIn(text, "game"), variable("game")]]);
  });

  test("with a function of the name", () => {
    const text = scene("local d = -> game") + GAME_FUNCTION;
    expect(reported(text)).toEqual([
      [nameIn(text, "game"), variable("game")],
      headerIn(text, "function game"),
    ]);
  });

  test("a type's name", () => {
    const text = scene("local d = -> color");
    expect(reported(text)).toEqual([[nameIn(text, "color"), variable("color")]]);
  });

  test("a dotted name", () => {
    const text = scene("local d = -> game.inner");
    expect(reported(text)).toEqual([[nameIn(text, "game.inner"), variable("game.inner")]]);
  });

  test.each(["game.inner", "game.nowhere"])("the dotted name %s with a scene of its first name", (name) => {
    const text = scene(`local d = -> ${name}`) + GAME_BRANCHES;
    expect(reported(text)).toEqual([
      [nameIn(text, name, "game"), captured("game")],
      headerIn(text, "scene game"),
    ]);
  });
});

describe("a name the script gives a value of its own (#4511)", () => {
  test.each([
    ["a local", scene("local game = -> other", "local d = -> game")],
    ["an assignment", scene("& game = -> other", "local d = -> game")],
    ["a parameter", `${scene("Hi.")}scene go(game)\n  local d = -> game\nend\n`],
  ])("%s", (_, alone) => {
    for (const text of [alone, alone + GAME_SCENE]) {
      const { program } = compileScript(text);
      expect(placedErrorsOf(program)).toEqual([
        [nameIn(text, "game"), variable("game")],
        ...(text === alone ? [] : [headerIn(text, "scene game")]),
      ]);
      expect(warningsOf(program).filter(([, message]) => message.includes("this divert"))).toEqual([]);
    }
  });

  test("a store", () => {
    const text = `store game = 1\n${scene("local d = -> game")}`;
    expect(reported(text)).toEqual([
      [placeOf(0, 6, "game"), "Duplicate identifier `game`. A builtin define named `game` already exists"],
      [nameIn(text, "game"), variable("game")],
    ]);
  });
});

test.each([
  ["alone", ""],
  ["with a scene of the name", GAME_SCENE],
])("a plain divert to a builtin global's name keeps its one error, %s (#4511)", (_, after) => {
  const text = scene("-> game") + after;
  expect(reported(text)).toEqual([
    [nameIn(text, "game"), captured("game")],
    ...(after ? [headerIn(text, "scene game")] : []),
  ]);
});

test("the errors after an edit are a cold compile's (#4511)", () => {
  const session = programSession(scene("local d = -> game") + GAME_SCENE);
  const good = session.text;
  const steps: [string, string, string][] = [
    ["scene game", "scene gone", variable("game")],
    ["scene gone", "scene game", captured("game")],
    [GAME_SCENE, "", variable("game")],
    ["scene other", `${GAME_SCENE}scene other`, captured("game")],
    [`${GAME_SCENE}scene other`, "scene other", variable("game")],
    ["scene start\n", "scene start\n  label game\n  Hi.\n", captured("game")],
    ["  label game\n  Hi.\n", "", variable("game")],
    ["function same", `${GAME_SCENE}function same`, captured("game")],
    ["  Other.", "  & game = -> start", variable("game")],
    ["  & game = -> start", "  Other.", captured("game")],
    [`${GAME_SCENE}function same`, "function same", variable("game")],
    ["return a\nend\n", `return a\nend\n${GAME_SCENE}`, captured("game")],
  ];
  for (const [before, after, message] of steps) {
    session.edit(before, after);
    const placed = placedErrorsOf(session.program);
    const step = `${before} to ${after}`;
    const place = nameIn(session.text, "game");
    expect(placed.filter(([at]) => at === place), step).toEqual([[place, message]]);
    expect(placed, step).toEqual(reported(session.text));
  }
  expect(session.text).toBe(good);
});
