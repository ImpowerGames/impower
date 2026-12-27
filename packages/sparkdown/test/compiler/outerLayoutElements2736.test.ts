import { expect, test } from "vitest";
import { errorsOf, MAIN_URI, programCompiler, warningsOf } from "../program/programHarness";

test("a line hides an element that only the outer layout of the open one holds, with no report (I-2736)", () => {
  const { program } = programCompiler({
    [MAIN_URI]: `layout menu {
  weather_overlay
  slot { home }
}

layout home {
  home_page
}

scene start
  [[open menu to home]] One.
  [[hide weather_overlay]] Two.
end
`,
  }).compile();
  expect([...errorsOf(program), ...warningsOf(program)]).toEqual([]);
});
