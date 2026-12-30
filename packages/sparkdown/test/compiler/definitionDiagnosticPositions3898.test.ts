import { describe, expect, test } from "vitest";
import type { SparkProgram } from "../../src/compiler/types/programTypes";
import { MAIN_URI, programCompiler, programSession } from "../program/programHarness";
import { coded, reportText } from "../reportText";

const CALLEE = "function f(a)\n  return 4\nend\n";

const scene = (...lines: string[]) => `${CALLEE}scene start\n${lines.map((line) => `  ${line}\n`).join("")}end\n`;

const TOO_MANY = "Function call to `f` requires 1 argument, but got 2";
const TOO_FEW = "Function call to `f` requires 1 argument, but there weren't any passed to it";

const reported = (program: SparkProgram): string[] =>
  (program.diagnostics?.[MAIN_URI] ?? [])
    .filter(({ code }) => code !== "FunctionUnused")
    .map(({ code, data, range: { start, end }, message }) => {
      const text = reportText({ code, message, data });
      return `${start.line}:${start.character}-${end.line}:${end.character} ${text}`;
    });

const compiled = (text: string) => reported(programCompiler({ [MAIN_URI]: text }).compile().program);

describe("a call with the wrong number of arguments in a definition is reported on the called name", () => {
  test.each([
    ["a scene's local", scene("local t = f(2, 3)", "{t}"), [`4:12-4:13 ${TOO_MANY}`]],
    ["a table in a scene's local", scene("local t = { 1, f(2, 3) }", "{t[1]}"), [`4:17-4:18 ${TOO_MANY}`]],
    ["a scene's local over several lines", scene("local t = {", "  f(2, 3),", "}", "{t[1]}"), [`5:4-5:5 ${TOO_MANY}`]],
    ["a scene's local with two names", scene("local a, b = f(2, 3), 1", "{a}{b}"), [`4:15-4:16 ${TOO_MANY}`]],
    ["a call with too few arguments", scene("local t = f()", "{t}"), [`4:12-4:13 ${TOO_FEW}`]],
    ["an `&` local", scene("& local t = f(2, 3)", "{t}"), [`4:14-4:15 ${TOO_MANY}`]],
    ["a branch's local", scene("-> b", "branch b", "  local t = f(2, 3)", "  {t}", "end"), [`6:14-6:15 ${TOO_MANY}`]],
    ["a store", `${CALLEE}store t = f(2, 3)\nscene start\n  {t}\nend\n`, [`3:10-3:11 ${TOO_MANY}`]],
    ["a const", `${CALLEE}const t = f(2, 3)\nscene start\n  {t}\nend\n`, [`3:10-3:11 ${TOO_MANY}`]],
  ])("%s", (_name, text, expected) => {
    expect(compiled(text)).toEqual(expected);
  });
});

describe("a call with the wrong number of arguments in a loop's header is reported on the called name", () => {
  test.each([
    ["for", scene("for i = 1, f(2, 3) do", "  x", "end"), [`4:13-4:14 ${TOO_MANY}`]],
    ["for in", scene("for k, v in f(2, 3) do", "  x", "end"), [`4:14-4:15 ${TOO_MANY}`]],
    ["while", scene("while f(2, 3) do", "  x", "end"), [`4:8-4:9 ${TOO_MANY}`]],
    ["repeat", scene("repeat", "  x", "until f(2, 3)"), [`6:8-6:9 ${TOO_MANY}`]],
  ])("%s", (_name, text, expected) => {
    expect(compiled(text)).toEqual(expected);
  });
});

describe("a name nothing declares in a tag is reported on the name", () => {
  const unknown = coded("unresolved-variable", { name: "mood" });

  test.each([
    ["on a line of its own", "# a {mood} tag", [`1:7-1:11 ${unknown}`]],
    ["after a line's text", "Hello. # a {mood} tag", [`1:14-1:18 ${unknown}`]],
  ])("%s", (_name, line, expected) => {
    expect(compiled(`scene start\n  ${line}\nend\n`)).toEqual(expected);
  });
});

describe("an edit above it moves the diagnostic with its line", () => {
  test.each([
    ["a local", "local t = f(2, 3)"],
    ["a for loop", "for i = 1, f(2, 3) do\n    x\n  end"],
    ["a while loop", "while f(2, 3) do\n    x\n  end"],
    ["a tag", "# a {mood} tag"],
  ])("%s", (_name, statement) => {
    const session = programSession(scene("Hello.", statement));
    const before = reported(session.program);
    session.edit("  Hello.\n", "  Hello.\n  Again.\n");
    const after = reported(session.program);
    expect(before).toHaveLength(1);
    expect(after).toEqual(compiled(session.text));
    expect(after).not.toEqual(before);
  });
});
