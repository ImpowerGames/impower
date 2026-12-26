import { describe, expect, test } from "vitest";
import {
  compileScript,
  errorsOf,
  programSession,
  recordedScript,
  storyRun,
} from "./programHarness";

const scene = (...body: string[]) =>
  ["scene start", ...body.map((line) => `  ${line}`), "end", "scene other", "  Other.", "end", ""].join("\n");

const reported = (...body: string[]) => errorsOf(compileScript(scene(...body)).program);

const messagesOf = (...body: string[]) => reported(...body).map(([, message]) => message);

const CALLS = ["count.visits", "count.visited", "count.turns"] as const;

const INTERNAL = /READ_COUNT|TURNS_SINCE|FunctionCall|knot|stitch|gather/i;

describe.each(CALLS)("the errors of a wrong %s call (#4149)", (call) => {
  const takes = `\`${call}\` takes the scene, branch or label to check, written with \`->\` before its name, as in \`${call}(-> my_scene)\`.`;

  test("arguments it does not take", () => {
    expect(reported(`local a = ${call}(5)`)).toEqual([[1, takes]]);
    expect(reported("One.", `Got {${call}("other")}.`)).toEqual([[2, takes]]);
    expect(messagesOf(`local a = ${call}(-> start, -> other)`)).toEqual([takes]);
  });

  test("a target that does not exist", () => {
    const messages = messagesOf(`local a = ${call}(-> nowhere)`);
    expect(messages).toContain(`\`${call}\` cannot find a scene, branch or label at \`-> nowhere\`.`);
    expect(messages.filter((message) => INTERNAL.test(message))).toEqual([]);
  });

  test("an arrow before a variable", () => {
    const messages = messagesOf("local x = -> start", `local a = ${call}(-> x)`);
    expect(messages).toContain(`\`x\` is a variable, so remove the \`->\` before it: \`${call}(x)\`.`);
    expect(messages.filter((message) => INTERNAL.test(message))).toEqual([]);
  });

  test("a scene's name with no arrow", () => {
    expect(reported(`local a = ${call}(other)`)).toEqual([
      [
        1,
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
  expect(messagesOf("local a = count:visited(5)")).toEqual([takes("count.visited")]);
  expect(messagesOf("local a = READ_COUNT(5)")).toEqual([takes("READ_COUNT")]);
});

test("the error goes when the call is corrected (#4149)", () => {
  const session = programSession(scene("Got {count.visited(-> other)}."));
  session.edit("-> other", "other");
  expect(errorsOf(session.program)).toHaveLength(1);
  session.edit("(other)", "(-> other)");
  expect(errorsOf(session.program)).toEqual([]);
});

test.each(["count.visits", "count.visited"])("no arguments to %s (#4149)", (call) => {
  expect(messagesOf(`local a = ${call}()`)).toEqual([
    `\`${call}\` takes the scene, branch or label to check, written with \`->\` before its name, as in \`${call}(-> my_scene)\`.`,
  ]);
});

test("count.turns with arguments it does not take is the script's own to answer (#4149)", () => {
  const own = "store count = { turns = function(a, b) return a + b end }\n";
  expect(errorsOf(compileScript(own + scene("Got {count.turns(1, 2)}.")).program)).toEqual([]);
  expect(messagesOf("Got {count.turns()}.")).toEqual([]);
});
