import { describe, expect, test } from "vitest";
import { ProgramStory } from "../../src/program/ProgramStory";
import type { SparkProgram } from "../../src/compiler/types/SparkProgram";
import { errorsOf, programCompiler } from "../program/programHarness";

const MAIN = "inmemory:///main.sd";

const compile = (text: string): SparkProgram =>
  programCompiler({ [MAIN]: text }, { seedBuiltinsIntoStory: true }).compile()
    .program;

const play = (program: SparkProgram) => {
  expect(program.chunks, JSON.stringify(errorsOf(program))).toBeDefined();
  const story = new ProgramStory(program.chunks!);
  const errors: string[] = [];
  story.onError = (message: string) => errors.push(message);
  return { output: story.ContinueMaximally(), errors };
};

const displayTypewriter = `define display as typewriter with
  letter_pause = 0.04
end

scene start
  @display: HELLO
  Plain line.
  fin
end
`;

describe("a typed define named after a builtin function", () => {
  test("`define display as typewriter` compiles without an error", () => {
    expect(errorsOf(compile(displayTypewriter))).toEqual([]);
  });

  test("the typewriter is registered under the kind's name", () => {
    const context = compile(displayTypewriter).context as any;
    expect(context?.typewriter?.display?.letter_pause).toBe(0.04);
  });

  test("display lines beside it still show their text", () => {
    const { output, errors } = play(compile(displayTypewriter));
    expect(errors).toEqual([]);
    expect(output).toContain("HELLO");
    expect(output).toContain("Plain line.");
  });

  test("a builtin called by name still calls the builtin", () => {
    const program = compile(`define tostring as typewriter with
  letter_pause = 0.04
end

scene start
  {tostring(12)}
  fin
end
`);
    expect(errorsOf(program)).toEqual([]);
    expect(play(program)).toEqual({ output: "12\n", errors: [] });
  });

  test("the bare name still reads the builtin, and the type reaches the define", () => {
    const program = compile(`define tostring as typewriter with
  letter_pause = 0.04
end

scene start
  {type(tostring)} {typewriter.tostring.letter_pause}
  fin
end
`);
    expect(errorsOf(program)).toEqual([]);
    expect(play(program)).toEqual({ output: "function 0.04\n", errors: [] });
  });
});

describe("other names of builtin functions stay refused", () => {
  test("a store named after a builtin", () => {
    expect(
      errorsOf(compile("store print = 1\n\nscene start\n  Hi.\n  fin\nend\n")).map(([, m]) => m),
    ).toContain("`print` cannot be used for the name of a var because it's a built in function");
  });

  test("a root define named after a builtin", () => {
    expect(
      errorsOf(
        compile("define display with\n  letter_pause = 0.04\nend\n\nscene start\n  Hi.\n  fin\nend\n"),
      ).map(([, m]) => m),
    ).toContain("`display` cannot be used for the name of a var because it's a built in function");
  });
});
