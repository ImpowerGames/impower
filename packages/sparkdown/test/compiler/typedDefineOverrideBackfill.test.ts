import { describe, expect, test } from "vitest";
import { ProgramStory } from "../../src/ts-vm/ProgramStory";
import type { SparkProgram } from "../../src/compiler/types/programTypes";
import { errorsOf, programCompiler, recordedScript, warningsOf } from "../program/programHarness";
import { coded } from "../reportText";

const MAIN = "inmemory:///main.sd";

function compileWith(text: string, seedBuiltinsIntoStory: boolean): SparkProgram {
  return programCompiler({ [MAIN]: text }, { seedBuiltinsIntoStory }).compile()
    .program;
}

interface PlayedStory {
  onError: ((message: string, type: number) => void) | null;
  ContinueMaximally(): string;
}

function play(
  program: SparkProgram,
  makeStory: () => PlayedStory = () => new ProgramStory(program.chunks!),
): { output: string; errors: string[] } {
  expect(program.chunks, JSON.stringify(errorsOf(program))).toBeDefined();
  const story = makeStory();
  const errors: string[] = [];
  story.onError = (message: string) => errors.push(message);
  return { output: story.ContinueMaximally(), errors };
}

describe("a typed define overriding a builtin instance", () => {
  test.each([true, false])(
    "an authored computed key wins over the builtin's value (seeded: %s)",
    (seeded) => {
      const program = compileWith(
        `store k = "layouts_element_name"

define config.ui {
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
      expect(warningsOf(program)).toEqual([[2, coded("redefined-builtin", { definition: "config `ui`", form: "override config.ui { … }" })]]);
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
      `define config.ui {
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
    expect(warningsOf(program)).toEqual([
      [0, coded("redefined-builtin", { definition: "config `ui`", form: "override config.ui { … }" })],
    ]);
    expect(program.context?.["config"]?.["ui"]?.["breakpoints"]?.["sm"]).toBe(
      960,
    );
    expect(play(program)).toEqual({ output: "[1] [960]\n", errors: [] });
  });

  test("the unseeded compile of a restated nested table plays the authored key", (context) => {
    const source = `define config.ui {
  breakpoints = { xs = 1 }
}

scene start
  [{config.ui.breakpoints.xs}]
  fin

end
`;
    const program = compileWith(source, false);
    expect(errorsOf(program)).toEqual([]);
    expect(warningsOf(program)).toEqual([[0, coded("redefined-builtin", { definition: "config `ui`", form: "override config.ui { … }" })]]);
    expect(play(program, () => recordedScript(source, context))).toEqual({ output: "[1]\n", errors: [] });
  });
});
