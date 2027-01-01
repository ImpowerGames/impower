import { describe, expect, it, vi } from "vitest";
import { ProgramStory } from "../../src/ts-vm/ProgramStory";
import { coded, reportText } from "../reportText";
import { expectCompilesAsCold } from "./coldParity";
import { compileScript, placedProblemsOf, placeOf, programSession, storyBeats } from "./programHarness";

const SCENE = ["scene start", "  Hello.", "  & undefinedThing()", "  {missing}", "end", ""].join("\n");

const compiled = (constants: string) => {
  const log = vi.spyOn(console, "error").mockImplementation(() => {});
  try {
    const text = `${constants}\n${SCENE}`;
    const { program } = compileScript(text);
    const scene = constants.split("\n").length;
    return {
      program,
      logged: log.mock.calls.map(([first]) => String(first)),
      problems: placedProblemsOf(program),
      sceneProblem: ["warning", placeOf(scene + 3, 3, "missing"), coded("unresolved-variable", { name: "missing" })],
    };
  } finally {
    log.mockRestore();
  }
};

const nameError = (line: number, code: string, name: string, at = "x") => ["error", placeOf(line, 6, at), coded(code, { name })];

const CYCLE = [nameError(0, "circular-const", "x")];

describe("a constant left out of the globals (I-4945)", () => {
  it.each<[string, string, unknown[]]>([
    ["reads itself", "const x = 1 + x", CYCLE],
    ["reads itself through a match", "const x = 1 + match(x) | a => 1 end", CYCLE],
    ["reads itself in the value and an arm of a match", "const x = match(x) | 1 => x | other => 2 end", CYCLE],
    ["reads itself through a plural", "const x = plural(x) | one => 1 | other => 2 end", CYCLE],
    ["reads itself through a queue", "const x = queue | x | 2 end", CYCLE],
    ["reads itself through a match in a table", "const x = { a = match(x) | 1 => 1 | other => 2 end }", CYCLE],
    ["reads itself through a match in a string", "const x = `a{match(x) | 1 => 1 | other => 2 end}`", CYCLE],
    ["reads itself beside a divert target", "const x = x == -> start", CYCLE],
    [
      "reads another that reads it through a match",
      "const x = match(y) | 1 => 1 | other => 2 end\nconst y = match(x) | 1 => 1 | other => 2 end",
      [
        ...CYCLE,
        nameError(0, "const-from-invalid-const", "y"),
        nameError(1, "const-from-invalid-const", "x", "y"),
      ],
    ],
    [
      "reads a circular one through a match, below other lines",
      "const a = 1\n\nconst c = a + c\nconst x = match(c) | 1 => 1 | other => 2 end",
      [nameError(2, "circular-const", "c", "c"), nameError(3, "const-from-invalid-const", "c")],
    ],
    [
      "reads a store through a match",
      "store s = 1\nconst x = match(s) | 1 => 1 | other => 2 end",
      [nameError(1, "const-from-other-value", "s")],
    ],
  ])("%s: its own mistake and the scene's are reported, and nothing is logged", (_, constants, expected) => {
    const { program, logged, problems, sceneProblem } = compiled(constants);
    expect(logged).toEqual([]);
    expect(problems).toEqual([...expected, sceneProblem]);
    expect(program.chunks).toBeDefined();
  });

  it("is declared again below: only the second declaration is an error", () => {
    const { program, logged, problems, sceneProblem } = compiled("const x = match(1) | 1 => 1 | other => 2 end\nconst x = 3");
    expect(logged).toEqual([]);
    expect(problems).toEqual([["error", placeOf(1, 6, "x"), expect.stringContaining("Duplicate identifier `x`")], sceneProblem]);
    expect(program.chunks).toBeDefined();
  });

  it("still reports the other mistakes in its value", () => {
    const { logged, problems } = compiled("const x = match(x) | 1 => f(1, 2) | other => 2 end\nfunction f(a)\n  return a\nend");
    expect(logged).toEqual([]);
    expect(problems.map(([, , message]) => message)).toContain("Function call to `f` requires 1 argument, but got 2");
  });

  it("compiles as a cold compile does when an edit makes the cycle, moves it and ends it", () => {
    const s = programSession(
      "const y = 1\nconst x = match(y) | 1 => 5 | other => 6 end\nscene start\n  Got {x}.\nend\n",
    );
    const circular = () =>
      Object.values(s.program.diagnostics ?? {}).flat().filter((d) => reportText(d) === coded("circular-const", { name: "y" }))
        .map((d) => d.range.start.line);
    const shown = () => storyBeats(new ProgramStory(s.program.chunks!), "start").beats.map(({ text }) => text.trim());
    const same = (label: string) => expectCompilesAsCold(s.compiler, s.program, s.text, label);
    expect(shown()).toEqual(["Got 5."]);
    s.edit("const y = 1", "const y = x");
    same("cycle made");
    expect(circular()).toEqual([0]);
    s.edit("const y", "\nconst y");
    same("cycle moved");
    expect(circular()).toEqual([1]);
    s.edit("const y = x", "const y = 2");
    same("cycle ended");
    expect(circular()).toEqual([]);
    expect(shown()).toEqual(["Got 6."]);
  });
});
