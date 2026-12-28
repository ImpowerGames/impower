import { type SparkProgram } from "@impower/sparkdown/src/compiler/types";
import { beforeAll, describe, expect, test } from "vitest";
import { compileProject, complete } from "./completionHarness";

const DEFS = `define character.raffles {
  name = "RAFFLES"
}

define character.bunny {
  name = "BUNNY"
}
`;

const inScene = (lines: string[]) => `${DEFS}
scene start
  local ready = true
${lines.map((line) => `  ${line}`).join("\n")}
end
`;

const choose = (option: string) => ["choose", `  ${option}`, "end"];

const PLACES: Record<string, (option: string) => string[]> = {
  "at a scene's top level": choose,
  "in an `if`": (option) => ["if ready then", ...choose(option), "end"],
  "in a `while`": (option) => ["while ready do", ...choose(option), "end"],
  "in a `repeat`": (option) => ["repeat", ...choose(option), "until ready"],
};

const AFTER_VALUE = [
  "Pick {ready @1}",
  "Pick {{ready @1}}",
  "Pick .. plural(ready @1) | a | b ..",
  "Pick {ready @1",
  "Pick {ready  @1",
  "Pick {{ready @1",
  "Pick {{ready(ready @1",
  "Pick {{ready(ready) @1",
  "Pick .. plural(ready @1",
  "Pick .. match(ready @1",
  "Pick .. plural(ready) | a {ready @1",
  "BUNNY: Pick {ready @1",
  "Pick [Wait {ready @1",
  "Pick [Wait] {ready @1",
  "Pick {ready @1 -> start",
  "Pick {{ready @1 -> start",
  "Pick .. plural(ready @1 -> start",
  "BUNNY: Pick {ready @1 -> start",
  "Pick {ready @1 // note",
];

const BEFORE_VALUE = [
  "Pick {@1}",
  "Pick { @1",
  "Pick {not @1",
  "Pick {ready or @1",
  "Pick {{ @1",
  "Pick {{ready(ready, @1",
  "Pick .. plural( @1",
  "Pick .. plural(ready or @1",
  "BUNNY: Pick {ready or @1",
  "Pick {ready or @1 -> start",
];

const NO_CODE = [
  "Pick {ready} @1",
  "Pick {ready} @1 -> start",
  "Pick @1 -> start",
  "Pick {ready -- note @1",
  "Pick {{ready}} @1",
  "Pick .. plural(ready) @1",
  "Pick (ready @1",
  "Pick <wait=ready @1",
  'Pick {"ready @1',
];

const SAME_AS_DISPLAY = [
  "Pick {shuffle | a @1",
  "Pick {plural(ready) | a @1",
  "Pick {shuffle | a | b end @1",
  "Pick {{ready(shuffle | a | b end @1",
  "Pick {if ready @1",
  "Pick {if ready then 1 @1",
  "Pick {ready == {1} @1",
  "Pick {ready .. `a {ready @1",
  "Pick {function() return ready @1",
  "Pick <wait={ready @1",
];

describe("completion in the code of a choice option (I-3374)", () => {
  let program: SparkProgram;

  beforeAll(() => {
    program = compileProject(inScene(choose("* Pick")));
  }, 60_000);

  const labels = (lines: string[]) => complete(inScene(lines), { program }).labels;

  describe.each(Object.entries(PLACES))("%s", (_place, around) => {
    test.each(AFTER_VALUE)("`* %s` offers only `and` and `or`", (text) => {
      expect(labels(around(`* ${text}`))).toEqual(["and", "or"]);
    });

    test.each(BEFORE_VALUE)("`* %s` offers the names in scope and what starts a value", (text) => {
      const offered = labels(around(`* ${text}`));
      expect(offered).toEqual(expect.arrayContaining(["ready", "not", "true"]));
      for (const other of ["and", "then", "end", "break", "local", "RAFFLES"]) expect(offered).not.toContain(other);
    });

    test.each(NO_CODE)("`* %s` offers nothing", (text) => {
      expect(labels(around(`* ${text}`))).toEqual([]);
    });
  });

  test.each([...AFTER_VALUE, ...BEFORE_VALUE, ...SAME_AS_DISPLAY])("`* %s` offers what the same text offers on a display line", (text) => {
    expect(labels(choose(`* ${text}`))).toEqual(labels([text]));
  });
});
