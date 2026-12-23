import { describe, expect, test } from "vitest";
import { packProgram } from "../../src/program/packProgram";
import { compileScript, errorsOf } from "../program/programHarness";
import { parseSource } from "./grammarSnapshot";
import { compareEngines } from "./scopeEquality";

const UNCLOSED = "function reckon()\n  for i = 1, 2 do\n  end\n= function() return later() end";
const UNCLOSED_WITH_TYPE = "function reckon()\n  for i = 1, 2 do\n  end\n: any = function() return later() end";
const COLUMN_ZERO = "function f()\n  local g\n= function() return 5 end\n  return g()\nend\n";
const TYPED = "function f()\n  local g\n: any = function() return 5 end\n  return g()\nend\nscene start\n  done\nend\n";

const LARGEST_PROGRAM = 4096;

const compiled = (text: string) => {
  const { program } = compileScript(text);
  return { errors: errorsOf(program), size: packProgram(program.chunks!).length };
};

describe("a function whose line follows an unclosed function is lowered once (I-3813)", () => {
  test("the unclosed function is reported and the program stays small", () => {
    const { errors, size } = compiled(UNCLOSED);
    expect(errors).toContainEqual([3, "Expected identifier when parsing expression, got '='"]);
    expect(errors).toContainEqual([
      3,
      "Expected 'end' (to close 'function' at line 1), got <eof>; did you forget to close 'do' at line 2?",
    ]);
    expect(size).toBeLessThan(LARGEST_PROGRAM);
  });

  test("a type annotation before the `=` does not re-enter the unclosed function", () => {
    const { errors, size } = compiled(UNCLOSED_WITH_TYPE);
    expect(errors.some(([, message]) => message.startsWith("Expected 'end' (to close 'function' at line 1)"))).toBe(true);
    expect(size).toBeLessThan(LARGEST_PROGRAM);
  });

  test("a function no line reads is reported and never lowered as the function around it", () => {
    const { errors, size } = compiled(TYPED);
    expect(errors).toEqual([[2, "This function cannot run here: its line is not read as a function."]]);
    expect(size).toBeLessThan(LARGEST_PROGRAM);
  });
});

describe("an assignment operator in column 0 is read with its value (I-3813)", () => {
  test("the value is a function of its own inside the function around it", () => {
    const at = COLUMN_ZERO.indexOf("function() return 5");
    const names: string[] = [];
    for (let node = parseSource(COLUMN_ZERO).resolveInner(at, 1); node.parent; node = node.parent) names.push(node.name);
    expect(names.filter((name) => name === "LuauFunctionDefinition")).toHaveLength(2);
    expect(names).toContain("LuauAssignmentOperation");
  });

  test.each([
    ["a function", COLUMN_ZERO],
    ["a compound operator", "function f()\n  local g = 2\n  g\n+= 3\n  return g\nend\n"],
    ["scene text", "scene start\n  & local g\n= Hello there.\n  done\nend\n"],
  ])("both grammar engines read %s alike", async (_name, source) => {
    expect(await compareEngines(source)).toEqual([]);
  });
});
