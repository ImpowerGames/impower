import { describe, expect, test } from "vitest";
import {
  compileScript,
  placedProblemsOf,
  placeOf,
  programSession,
} from "./programHarness";
import { coded } from "../reportText";

type Problem = ["error" | "warning", string, string];

const TAIL = [
  "scene other",
  "  Other.",
  "  branch arm",
  "    Arm.",
  "  end",
  "  label spot",
  "  Spot.",
  "end",
  "scene takes(t)",
  "  & same(1)",
  "  Takes.",
  "end",
  "function same(a)",
  "  return a",
  "end",
  "",
].join("\n");
const GAME_SCENE = "scene game\n  -> inner\n  branch inner\n    Inner.\n  end\nend\n";
const X = "@X@";

const block = (header: string, ...body: string[]) =>
  `${header}\n${body.map((line) => `  ${line}\n`).join("")}`;
const scene = (...body: string[]) => `${block("scene start", ...body)}end\n${TAIL}`;
const define = (header: string, ...body: string[]) =>
  `${block(`define ${header} {`, ...body)}}\n${scene("Hi.")}`;

const reported = (text: string): Problem[] => placedProblemsOf(compileScript(text).program);

const placesOf = (text: string, written: string, from = 0): string[] =>
  text.split("\n").flatMap((line, at) => {
    const column = line.indexOf(written);
    return column < 0 ? [] : [placeOf(at, column + from, written.slice(from))];
  });

const notFound = (name: string) => `target not found: \`-> ${name}\``;
const variable = (name: string) =>
  `Since \`${name}\` is a variable, it shouldn't be preceded by '->' here.`;
const callInstead = (name: string) =>
  `A function can't be diverted to: call \`${name}\` instead, as \`& ${name}()\` on a line of its own or \`{${name}()}\` in a line.`;
const captured = (name: string) =>
  `\`${name}\` is a builtin global, so this divert binds to it and cannot reach a scene, branch, or label named \`${name}\``;
const ending = "Can't use '-> DONE' or '-> END' as variable divert targets";
const hint = (name: string) =>
  `Can't use a divert target like that. Did you intend to call \`-> ${name}\` as a function: \`likeThis()\`, or check the read count: \`likeThis\`, with no arrows?`;
const REFUSED = "Initial value must be a number, string, boolean, or reference";
const SCENE_CLASH: Problem = [
  "error",
  "",
  coded("builtin-global-name", { name: "game" }),
];

interface Target {
  name: string;
  before?: string;
  after?: string;
  error?: string;
  at?: string;
  asDivert?: string | null;
}

const STORE = "store x = { y = 1 }\n";
const TARGETS: Target[] = [
  ...["nowhere", "other.nowhere", "max", "math", "math.max", "count.visits"].map((name) => ({
    name,
    error: notFound(name),
  })),
  ...["x", "x.y"].map((name) => ({ name, before: STORE, error: variable(name), asDivert: null })),
  ...["game", "color"].map((name) => ({ name, error: variable(name), asDivert: captured(name) })),
  { name: "game.inner", after: GAME_SCENE, error: captured("game"), at: "game" },
  { name: "print", error: callInstead("print") },
  { name: "END", error: ending, asDivert: null },
  { name: "DONE", error: ending, asDivert: null },
  { name: "other" },
  { name: "other.arm" },
  { name: "other.spot" },
  { name: "same", asDivert: callInstead("same") },
];

const scriptOf = ({ name, before = "", after = "" }: Target, body: string) =>
  before + body.replaceAll(X, name) + after;

const clashIn = (text: string): Problem[] =>
  placesOf(text, "scene game", 6).map((place) => [SCENE_CLASH[0], place, SCENE_CLASH[2]]);

const errorAt = (text: string, { name, at = name }: Target, message: string): Problem[] =>
  placesOf(text, `-> ${name}`).length === 0
    ? []
    : placesOf(text, `-> ${name}`, 3).map((place) => {
        const [line, column] = place.split("-")[0]!.split(":").map(Number);
        return ["error", placeOf(line!, column!, at), message];
      });

const sorted = (problems: Problem[]) =>
  [...problems].sort((a, b) => (JSON.stringify(a) < JSON.stringify(b) ? -1 : 1));

const REFUSES_ANY_TARGET: [string, string][] = [
  ["a table's field", scene(`local t = { a = -> ${X} }`, "& same(t)")],
  ["a table's field on its own line", scene("local t = {", `  a = -> ${X}`, "}", "& same(t)")],
  ["arithmetic", scene(`local c = (-> ${X}) + 1`, "& same(c)")],
  ["a condition", scene(`if -> ${X} then`, "  Yes.", "end")],
  ["story text", scene(`Got {-> ${X}}.`)],
  ["a define's nested block", define("character.bob", "declare inner {", `  goes = -> ${X}`, "}")],
  ["a define's nested table", define("character.bob", `declare inner = { goes = -> ${X} }`)],
  ["a define's list", define("character.bob", `declare goes = { 1, -> ${X} }`)],
  [
    "a define's method",
    define("character.bob", "function go()", `  return { a = -> ${X} }`, "end"),
  ],
];

const TAKES_A_TARGET: [string, string][] = [
  ["a local", scene(`local d = -> ${X}`, "& same(d)")],
  ["an assignment", scene("local d = 1", `& d = -> ${X}`, "& same(d)")],
  ["an argument", scene(`& same(-> ${X})`)],
  ["an argument of a divert", scene(`-> takes(-> ${X})`)],
  ["a comparison", scene("local q = -> other", `if q == -> ${X} then`, "  Yes.", "end")],
  ["a store", `store s = -> ${X}\n${scene("Hi.")}`],
  ["a const", `const k = -> ${X}\n${scene("Hi.")}`],
  ["a returned value", `${scene("Hi.")}function _ret()\n  return -> ${X}\nend\n`],
];

const REFUSED_VALUES: [string, string][] = [
  ["a define", define("character.bob", `declare goes = -> ${X}`)],
  ["a kind's defaults", define("bob", `goes = -> ${X}`)],
  ["a style", define("style.bob", `goes = -> ${X}`)],
  [
    "an override",
    `${define("character.bob", "declare goes = 1")}${block("override character.bob {", `goes = -> ${X}`)}}\n`,
  ],
  ["each of two in one define", define("character.bob", `declare goes = -> ${X}`, `declare also = -> ${X}`)],
];

describe("a divert target where no target can stand is one message (#4526)", () => {
  test.each(REFUSES_ANY_TARGET)("%s", (_, body) => {
    for (const target of TARGETS) {
      const text = scriptOf(target, body);
      const own: Problem[] = target.error
        ? errorAt(text, target, target.error)
        : placesOf(text, `-> ${target.name}`, 3).map((place) => ["warning", place, hint(target.name)]);
      expect(own, target.name).toHaveLength(1);
      expect(sorted(reported(text)), target.name).toEqual(sorted([...own, ...clashIn(text)]));
    }
  });
});

describe("a divert target where one can stand is reported only when it is wrong (#4526)", () => {
  test.each(TAKES_A_TARGET)("%s", (_, body) => {
    for (const target of TARGETS) {
      const text = scriptOf(target, body);
      const own = target.error ? errorAt(text, target, target.error) : [];
      expect(sorted(reported(text)), target.name).toEqual(sorted([...own, ...clashIn(text)]));
    }
  });

  test("a plain divert", () => {
    for (const target of TARGETS) {
      const text = scriptOf(target, scene(`-> ${X}`));
      const message = target.asDivert === undefined ? target.error : target.asDivert;
      const own = message ? errorAt(text, target, message) : [];
      expect(sorted(reported(text)), target.name).toEqual(sorted([...own, ...clashIn(text)]));
    }
  });
});

describe("a divert target as a definition's value is one error, from its arrow (#4526)", () => {
  test.each(REFUSED_VALUES)("%s", (_, body) => {
    for (const target of TARGETS) {
      const text = scriptOf(target, body);
      const own = placesOf(text, `-> ${target.name}`).map((place): Problem => ["error", place, REFUSED]);
      const written = own.filter(([, place]) => !text.split("\n")[Number(place.split(":")[0])]!.startsWith("  ->"));
      expect(written, target.name).toHaveLength(body.split(X).length - 1);
      expect(sorted(reported(text)), target.name).toEqual(sorted([...written, ...clashIn(text)]));
    }
  });

  test("the second value of a repeated key, which only the key's own error covers, keeps the target's error", () => {
    const text = define("character.bob", "declare goes = 1", "goes = -> nowhere");
    expect(sorted(reported(text))).toEqual(
      sorted([
        ["error", placeOf(2, 2, "goes"), "Duplicate identifier `goes`. A property named `goes` already exists on line 2"],
        ["error", placeOf(2, 12, "nowhere"), notFound("nowhere")],
      ]),
    );
  });
});

describe("an arrow before a variable, which the program cannot hold, always has its error on the name (#4526)", () => {
  const countOf = (name: string) =>
    `\`${name}\` is a variable, so remove the \`->\` before it: \`count.visits(${name})\`.`;
  const uncalled = (...body: string[]) => `${scene("Hi.")}${block("function _idle()", ...body)}end\n`;
  const table = ["return {", `  a = -> ${X},`, "}"];
  const count = ["return {", `  a = count.visits(-> ${X}),`, "}"];
  const own = { name: "x", before: STORE };
  const game = { name: "game" };
  const gameScene = { name: "game", after: GAME_SCENE };

  test.each<[string, Target, string, string]>([
    ["the script's variable", own, uncalled(...table), variable("x")],
    ["a builtin global", game, uncalled(...table), variable("game")],
    ["a builtin global with a scene of its name", gameScene, uncalled(...table), captured("game")],
    ["the script's variable in a count", own, uncalled(...count), countOf("x")],
    ["a builtin global in a count", game, uncalled(...count), countOf("game")],
    ["a builtin global with a scene of its name in a count", gameScene, uncalled(...count), countOf("game")],
  ])("%s, in a function that nothing calls", (_, target, body, message) => {
    const text = scriptOf(target, body);
    const [place] = placesOf(text, `-> ${target.name}`, 3);
    const { program } = compileScript(text);
    expect(program.chunks).toBeUndefined();
    expect(sorted(placedProblemsOf(program) as Problem[])).toEqual(
      sorted([["error", place!, message], ...clashIn(text)]),
    );
  });
});

describe("the messages after an edit are a cold compile's (#4526)", () => {
  test.each([
    ["a table's field", scene("local t = { a = -> other }", "& same(t)"), 1, 1],
    ["story text", scene("Got {-> other}."), 1, 1],
    ["a define's nested table", define("character.bob", "declare inner = { goes = -> other }"), 1, 1],
    ["a define's value", define("character.bob", "declare goes = -> other"), 1, 0],
  ])("%s", (_, start, own, afterTarget) => {
    const session = programSession(start);
    const steps: [string, string][] = [
      ["-> other", "-> nowhere"],
      ["-> nowhere", "-> game"],
      ["-> game", "-> print"],
      ["-> print", "-> END"],
      ["-> END", "-> later"],
      [TAIL, `scene later\n  Later.\nend\n${TAIL}`],
      ["scene later", "scene gone"],
      ["scene gone", "scene later"],
      ["scene later\n  Later.\nend\n", ""],
      ["scene start", "store later = 1\nscene start"],
      ["store later = 1\n", ""],
      ["-> later", "-> other"],
    ];
    for (const [before, after] of steps) {
      session.edit(before, after);
      const step = `${before} to ${after}`;
      const problems = placedProblemsOf(session.program) as Problem[];
      expect(problems, step).toHaveLength(own);
      expect(problems, step).toEqual(reported(session.text));
      const named = problems.filter(([, , message]) => message !== REFUSED);
      expect(named, step).toHaveLength(afterTarget);
    }
    expect(session.text).toBe(start);
  });
});
