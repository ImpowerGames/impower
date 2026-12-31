import { describe, expect, test } from "vitest";
import { ProgramStory } from "../../src/ts-vm/ProgramStory";
import type { SparkProgram } from "../../src/compiler/types/programTypes";
import { errorsOf, programCompiler, warningsOf } from "../program/programHarness";

const MAIN = "inmemory:///main.sd";

function compileWith(text: string, seedBuiltinsIntoStory: boolean): SparkProgram {
  return programCompiler({ [MAIN]: text }, { seedBuiltinsIntoStory }).compile()
    .program;
}

function play(program: SparkProgram): { output: string; errors: string[] } {
  expect(program.chunks, JSON.stringify(errorsOf(program))).toBeDefined();
  const story = new ProgramStory(program.chunks!);
  const errors: string[] = [];
  story.onError = (message: string) => errors.push(message);
  return { output: story.ContinueMaximally(), errors };
}

describe("a typed define overriding a builtin instance", () => {
  test.each([true])(
    "an authored computed key wins over the builtin's value (seeded: %s)",
    (seeded) => {
      const program = compileWith(
        `store k = "layouts_element_name"

override config.ui {
  [k] = "mine"
}

scene start
  {config.ui.layouts_element_name}
  fin

end
`,
        seeded,
      );
      expect(errorsOf(program)).toEqual([]);
      expect(warningsOf(program)).toEqual([]);
      expect(play(program)).toEqual({ output: "mine\n", errors: [] });
    },
  );

  test.each([true, false])(
    "a computed key reaches the runtime table of a define no builtin names (seeded: %s)",
    (seeded) => {
      const program = compileWith(
        `store k = "z"

define thing {
}

define thing.foo {
  [k .. "1"] = "mine"
}

scene start
  {thing.foo.z1}
  fin

end
`,
        seeded,
      );
      expect(errorsOf(program)).toEqual([]);
      expect(play(program)).toEqual({ output: "mine\n", errors: [] });
    },
  );

  test("a restated nested table keeps the builtin's other nested keys, as the context does", () => {
    const program = compileWith(
      `override config.ui {
  breakpoints = { xs = 1 }
}

scene start
  [{config.ui.breakpoints.xs}] [{config.ui.breakpoints.sm}]
  fin

end
`,
      true,
    );
    expect(errorsOf(program)).toEqual([]);
    expect(warningsOf(program)).toEqual([]);
    expect(program.context?.["config"]?.["ui"]?.["breakpoints"]?.["sm"]).toBe(
      960,
    );
    expect(play(program)).toEqual({ output: "[1] [960]\n", errors: [] });
  });
});
