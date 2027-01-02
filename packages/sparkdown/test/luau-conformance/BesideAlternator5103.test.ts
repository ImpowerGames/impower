import { describe, expect, test } from "vitest";
import { compileScript, placedErrorsOf, placeOf } from "../program/programHarness";
import { play, playPicking, quiet, textOf } from "./flowBodies";

const scene = (...lines: string[]) => [
  "store s = 5",
  "store alpha = nil",
  "scene start",
  ...lines.map((line) => `  ${line}`),
  "end",
];

const errorsIn = (line: string) => placedErrorsOf(quiet(() => compileScript(textOf(scene(line)))).program);

describe("what stands beside an alternator in the braces of a story line is read with it (I-5103)", () => {
  test.for([
    ["cycle | 1 | 2 end + 10", "11"],
    ["10 + cycle | 1 | 2 end", "11"],
    ["s + cycle | 1 | 2 end + 10", "16"],
    ["cycle | 1 | 2 end and s", "5"],
    ['cycle | 1 | 2 end .. "x"', "1x"],
    ["cycle | 1 | 2 end == 1", "true"],
    ["cycle | 1 | 2 end + cycle | 3 | 4 end", "4"],
    ["queue | 7 end \\ 2", "3"],
    ["match(s) | 5 => 1 | other => 2 end + 10", "11"],
    ["plural(s) | one => 1 | 2 end + 10", "12"],
  ] as const)("{%s} plays %s", ([value, shown], context) => {
    expect(play(scene(`A {${value}} b.`), context)).toEqual({ texts: [`A ${shown} b.`], errors: [] });
  });

  test("the operand is applied to each option in turn", (context) => {
    const story = scene("for n = 1, 2 do", "  A {cycle | 1 | 2 end + 10} b.", "end");
    expect(play(story, context)).toEqual({ texts: ["A 11 b.", "A 12 b."], errors: [] });
  });

  test("the operand is applied in a choice's text", (context) => {
    const story = scene("choose", "  + Go {cycle | 1 | 2 end + 10}", "    Done.", "end");
    expect(playPicking(story, [0], context)).toEqual({ texts: ["Go 11", "Done."], errors: [] });
  });

  test.for([
    ["s ", "cycle", " | 1 | 2 end"],
    ["alpha(1) ", "cycle", " | 1 | 2 end"],
    ["s ", "match", "(s) | 5 => 1 | other => 2 end"],
    ["cycle | 1 | 2 end ", "s", ""],
    ["cycle | 1 | 2 end", ",", " s"],
    ["match(s) | 5 => 1 | other => 2 end ", "s", ""],
    ["cycle | 1 | 2 end ", "queue", " | 3 | 4 end"],
    ["s ", "beta", ""],
  ] as const)("{%s%s%s} reports the second value", ([before, refused, after]) => {
    expect(errorsIn(`A {${before}${refused}${after}} b.`)).toEqual([
      [placeOf(3, "  A {".length + before.length, refused), `Expected the end of the expression, got '${refused}'`],
    ]);
  });

  test.for([
    "cycle | 1 | 2 end",
    " cycle | 1 | 2 end ",
    "--[[c]] cycle | 1 | 2 end",
    "cycle | 1 | 2 end --[[c]]",
    "cycle | 1 | 2",
  ])("{%s} plays the alternator alone", (value, context) => {
    expect(play(scene(`A {${value}} b.`), context)).toEqual({ texts: ["A 1 b."], errors: [] });
  });
});
