import { describe, expect, test } from "vitest";
import {
  compileScript,
  placedErrorsOf,
  placeOf,
  programSession,
  warningsOf,
} from "./programHarness";
import { isCoded } from "../reportText";

const scene = (...body: string[]) =>
  [
    "scene start",
    ...body.map((line) => `  ${line}`),
    "end",
    "scene other",
    "  Other.",
    "end",
    "function same(a)",
    "  return a",
    "end",
    "",
  ].join("\n");

const reported = (text: string) => placedErrorsOf(compileScript(text).program);

const nameIn = (text: string, name: string) => {
  const lines = text.split("\n");
  const line = lines.findIndex((l) => l.includes(`-> ${name}`));
  return placeOf(line, lines[line]!.indexOf(`-> ${name}`) + 3, name);
};

const missing = (call: string, name: string) =>
  `\`${call}\` cannot find a scene, branch or label at \`-> ${name}\`.`;

const CALLS = ["count.visits", "count.visited", "count.turns"] as const;

const OWN_COUNT = "store count = { turns = same, visits = same, visited = same }\n";

describe.each(CALLS)("a wrong target in %s is one error on its name (#4498)", (call) => {
  test.each([
    ["a local's value", [`local a = ${call}(-> nowhere)`], "nowhere"],
    ["story text", ["One.", `Got {${call}(-> nowhere)}.`], "nowhere"],
    ["a condition", [`if ${call}(-> nowhere) then`, "  Yes.", "end"], "nowhere"],
    ["an argument of a builtin", [`local a = math.abs(${call}(-> nowhere))`], "nowhere"],
    ["a statement", [`& ${call}(-> nowhere)`], "nowhere"],
    ["a dotted name", [`local a = ${call}(-> other.nowhere)`], "other.nowhere"],
    ["a builtin function's name", [`local a = ${call}(-> max)`], "max"],
    ["a standard function's name", [`local a = ${call}(-> print)`], "print"],
    ["END", [`local a = ${call}(-> END)`], "END"],
    ["DONE", [`local a = ${call}(-> DONE)`], "DONE"],
  ])("%s", (_, body, name) => {
    const text = scene(...body);
    expect(reported(text)).toEqual([[nameIn(text, name), missing(call, name)]]);
  });

  test("an arrow before a variable", () => {
    const text = scene("local x = -> start", `local a = ${call}(-> x)`);
    expect(reported(text)).toEqual([
      [nameIn(text, "x"), `\`x\` is a variable, so remove the \`->\` before it: \`${call}(x)\`.`],
    ]);
  });

  test.each([
    ["a builtin global", [`local a = ${call}(-> game)`]],
    ["a local named as a builtin global", ["local game = -> start", `local a = ${call}(-> game)`]],
  ])("an arrow before %s", (_, body) => {
    const text = scene(...body);
    const { program } = compileScript(text);
    expect(placedErrorsOf(program)).toEqual([
      [nameIn(text, "game"), `\`game\` is a variable, so remove the \`->\` before it: \`${call}(game)\`.`],
    ]);
    expect(warningsOf(program).filter(([, message]) => isCoded(message, "divert-by-builtin-global"))).toEqual([]);
  });

  test("each of two calls on one line", () => {
    const text = scene(`local a = ${call}(-> nowhere) + ${call}(-> gone)`);
    expect(reported(text)).toEqual([
      [nameIn(text, "nowhere"), missing(call, "nowhere")],
      [nameIn(text, "gone"), missing(call, "gone")],
    ]);
  });

  test("a mistake after END in the same scene", () => {
    const text = scene(`local a = ${call}(-> END) + ${call}(-> gone)`);
    expect(reported(text)).toEqual([
      [nameIn(text, "END"), missing(call, "END")],
      [nameIn(text, "gone"), missing(call, "gone")],
    ]);
  });

  test("a call of the script's own count", () => {
    const unknown = OWN_COUNT + scene(`local a = ${call}(-> nowhere)`);
    expect(reported(unknown)).toEqual([[nameIn(unknown, "nowhere"), "target not found: `-> nowhere`"]]);
    const variable = OWN_COUNT + scene("local x = -> start", `local a = ${call}(-> x)`);
    expect(reported(variable)).toEqual([
      [nameIn(variable, "x"), "Since `x` is a variable, it shouldn't be preceded by '->' here."],
    ]);
  });

  test("a target inside another expression that is the argument", () => {
    const text = scene(`local a = ${call}(same(-> nowhere))`);
    expect(reported(text)).toEqual([
      [nameIn(text, "nowhere"), "target not found: `-> nowhere`"],
      [
        placeOf(1, 12, call),
        `\`${call}\` takes the scene, branch or label to check, written with \`->\` before its name, as in \`${call}(-> my_scene)\`.`,
      ],
    ]);
  });

  test("the errors after an edit are a cold compile's", () => {
    const session = programSession(scene(`Got {${call}(-> other)}.`));
    const good = session.text;
    const steps: [string, string, number][] = [
      ["(-> other)", "(-> nowhere)", 1],
      ["(-> nowhere)", "(-> print)", 1],
      ["(-> print)", "(-> game)", 1],
      ["(-> game)", "(-> other)", 0],
      ["scene other", "scene gone", 1],
      ["scene gone", "scene other", 0],
      ["scene start\n", "scene start\n  local x = -> start\n", 0],
      ["(-> other)", "(-> x)", 1],
      ["  local x = -> start\n", "", 1],
      ["(-> x)", "(-> other)", 0],
      ["scene other", "scene gone", 1],
      ["scene start", `${OWN_COUNT}scene start`, 1],
      [OWN_COUNT, "", 1],
      ["scene gone", "scene other", 0],
    ];
    for (const [before, after, errors] of steps) {
      session.edit(before, after);
      const placed = placedErrorsOf(session.program);
      expect(placed, `${before} to ${after}`).toHaveLength(errors);
      expect(placed, `${before} to ${after}`).toEqual(reported(session.text));
    }
    expect(session.text).toBe(good);
  });
});

test("a wrong target in a call of the script's function is one error (#4498)", () => {
  const text = scene("local a = same(-> nowhere)");
  expect(reported(text)).toEqual([[nameIn(text, "nowhere"), "target not found: `-> nowhere`"]]);
});
