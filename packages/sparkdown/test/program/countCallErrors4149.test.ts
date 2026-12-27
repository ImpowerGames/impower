import { describe, expect, test } from "vitest";
import {
  compileScript,
  placedErrorsOf,
  placeOf,
  programSession,
  recordedScript,
  storyRun,
} from "./programHarness";

const scene = (...body: string[]) =>
  ["scene start", ...body.map((line) => `  ${line}`), "end", "scene other", "  Other.", "end", ""].join("\n");

const reported = (...body: string[]) => placedErrorsOf(compileScript(scene(...body)).program);

const CALLS = ["count.visits", "count.visited", "count.turns"] as const;

describe.each(CALLS)("the errors of a wrong %s call (#4149)", (call) => {
  const takes = `\`${call}\` takes the scene, branch or label to check, written with \`->\` before its name, as in \`${call}(-> my_scene)\`.`;

  test("arguments it does not take", () => {
    expect(reported(`local a = ${call}(5)`)).toEqual([[placeOf(1, 12, call), takes]]);
    expect(reported("One.", `Got {${call}("other")}.`)).toEqual([[placeOf(2, 7, call), takes]]);
    expect(reported(`local a = ${call}(-> start, -> other)`)).toEqual([[placeOf(1, 12, call), takes]]);
  });

  test("a target that does not exist", () => {
    expect(reported(`local a = ${call}(-> nowhere)`)).toEqual([
      [
        placeOf(1, 16 + call.length, "nowhere"),
        `\`${call}\` cannot find a scene, branch or label at \`-> nowhere\`.`,
      ],
    ]);
  });

  test("an arrow before a variable", () => {
    expect(reported("local x = -> start", `local a = ${call}(-> x)`)).toEqual([
      [
        placeOf(2, 16 + call.length, "x"),
        `\`x\` is a variable, so remove the \`->\` before it: \`${call}(x)\`.`,
      ],
    ]);
  });

  test("a scene's name with no arrow", () => {
    expect(reported(`local a = ${call}(other)`)).toEqual([
      [
        placeOf(1, 13 + call.length, "other"),
        `Should be \`${call}(-> other)\`. Only a variable that holds a scene, branch or label is written without \`->\`.`,
      ],
    ]);
  });

  test.for([
    ["a number", "1", "1. Did you pass a visit count ('my_scene') instead of the scene itself ('-> my_scene')?"],
    ["a string", '"other"', "the string 'other'."],
    ["nil", "nil", "nil."],
  ])("a variable that holds %s", ([, value, saw], context) => {
    const story = recordedScript(scene(`local x = ${value}`, `local a = ${call}(x)`, "Got {a}."), context);
    expect(storyRun(story, []).errors).toEqual([
      `1: '${call}' expected a scene, branch or label, but saw ${saw}`,
    ]);
  });
});

test("a colon call takes the dotted name, and a builtin's own name stays as written (#4149)", () => {
  const takes = (call: string) =>
    `\`${call}\` takes the scene, branch or label to check, written with \`->\` before its name, as in \`${call}(-> my_scene)\`.`;
  expect(reported("local a = count:visited(5)")).toEqual([
    [placeOf(1, 12, "count:visited"), takes("count.visited")],
  ]);
  expect(reported("local a = READ_COUNT(5)")).toEqual([
    [placeOf(1, 12, "READ_COUNT"), takes("READ_COUNT")],
  ]);
});

test("the error goes when the call is corrected (#4149)", () => {
  const session = programSession(scene("Got {count.visited(-> other)}."));
  session.edit("-> other", "other");
  expect(placedErrorsOf(session.program)).toEqual([
    [
      placeOf(1, 21, "other"),
      "Should be `count.visited(-> other)`. Only a variable that holds a scene, branch or label is written without `->`.",
    ],
  ]);
  session.edit("(other)", "(-> other)");
  expect(placedErrorsOf(session.program)).toEqual([]);
});

test.each(["count.visits", "count.visited"])("no arguments to %s (#4149)", (call) => {
  expect(reported(`local a = ${call}()`)).toEqual([
    [
      placeOf(1, 12, call),
      `\`${call}\` takes the scene, branch or label to check, written with \`->\` before its name, as in \`${call}(-> my_scene)\`.`,
    ],
  ]);
});

test("count.turns with arguments it does not take is the script's own to answer (#4149)", () => {
  const own = "store count = { turns = function(a, b) return a + b end }\n";
  expect(placedErrorsOf(compileScript(own + scene("Got {count.turns(1, 2)}.")).program)).toEqual([]);
  expect(reported("Got {count.turns()}.")).toEqual([]);
});
