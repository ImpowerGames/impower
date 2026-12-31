import { describe, expect, test } from "vitest";
import { diagnose, diagnoseDetailed, diagnoseWithLints, lintMessagesInFunction } from "./diagnosticTestHarness";
import { getParser } from "../compiler/grammarSnapshot";
import { readLuauStatements } from "../../src/compiler/typecheck/bridge/readLuauAst";

const SAME_LINE = "A new statement is on the same line; add semi-colon on previous statement to silence";
const MULTI_LINE = "Statement spans multiple lines; use indentation to silence";

function layout(source: string) {
  return diagnoseDetailed(source).filter((d) => d.code === "SameLineStatement" || d.code === "MultiLineStatement");
}

describe("statement layout diagnostics", () => {
  test("parser helpers omit only unrelated rules while full lint helpers retain layout warnings", () => {
    const source = "function f()\n local x = 1 print(2)\nend\n";
    expect(diagnose(source)).toEqual([]);
    expect(diagnoseWithLints(source)).toContain(SAME_LINE);
    expect(lintMessagesInFunction("\n local x = 1 print(2)\n", "LocalUnused")).toEqual([
      "Variable 'x' is never used; prefix with '_' to silence",
    ]);
    expect(lintMessagesInFunction("\n local x = 1 print(2)\n")).toContain(SAME_LINE);
    expect(diagnose("function f()\n print(\nend\n")).not.toEqual([]);
  });

  test("same-line warnings use the upstream code and second statement's range, once per line", () => {
    expect(layout("function f()\n  print(1) print(2) print(3)\nend\n")).toEqual([{
      file: "main.sd", code: "SameLineStatement", severity: 2, message: SAME_LINE,
      range: { start: { line: 1, character: 11 }, end: { line: 1, character: 19 } },
    }]);
  });

  test("continuation warnings point to the first unindented expression, once per statement", () => {
    expect(layout("function f()\n  print(math.max(1,\n  2,\n  3))\nend\n")).toEqual([{
      file: "main.sd", code: "MultiLineStatement", severity: 2, message: MULTI_LINE,
      range: { start: { line: 2, character: 2 }, end: { line: 2, character: 3 } },
    }]);
  });

  test.each([
    "function f()\n  print(math.max(1,\n    2))\nend\n",
    "function f()\n  local _t = {\n  1,\n  2\n  }\nend\n",
    "function f()\n  repeat\n    print(1)\n  until math.max(1,\n  2) > 0\nend\n",
    "Narrative print(1) print(2)\nSecond narrative line\n",
    "function f()\n  print(1) print(\nend\n",
    "function f()\n  if true then\n    print(1) print(2)\nend\n",
  ])("does not report indentation, exemptions, narrative or incomplete syntax: %s", (source) => {
    expect(layout(source)).toEqual([]);
  });

  const branch = (header: string, body = "    {cups} cups.\n") =>
    `scene start\n  -> tea(2)\n  ${header}\n${body}  end\nend\n`;

  test.each([
    ["under `branch`", branch("branch tea(\n    cups\n  )")],
    ["left of `branch`", branch("branch tea(\n    cups\n)")],
    ["right of `branch`", branch("branch tea(\n    cups\n    )")],
    ["after several parameters", branch("branch tea(\n    cups,\n    milk\n  )")],
    ["after parameters under `branch`", branch("branch tea(\n  cups,\n  milk\n  )")],
    ["after typed and optional parameters", branch("branch tea(\n    cups: number,\n    milk: string?\n  )")],
    ["after `...` under `branch`", branch("branch tea(\n    cups\n  ,\n  ...\n  )")],
    ["of a branch in a scene that has parameters", "scene start\n  -> tea(2)\nend\n\nscene tea(\n  cups\n)\n  -> pour(1)\n  branch pour(\n    n\n  )\n    {n + cups}\n  end\nend\n"],
    ["of a branch inside a branch", "scene start\n  branch outer(n)\n    branch tea(\n      cups\n    )\n      {cups} cups.\n    end\n  end\nend\n"],
    ["of a branch inside a branch's `if`", "scene start\n  branch outer(n)\n    if n > 0 then\n      branch tea(\n        cups\n      )\n        {cups} cups.\n      end\n    end\n  end\nend\n"],
    ["under `scene`", "scene start\n  -> tea(2)\nend\n\nscene tea(\n  cups\n)\n  {cups} cups.\nend\n"],
    ["under an indented `scene`", "scene start\n  -> tea(2)\nend\n\n  scene tea(\n    cups\n  )\n    {cups} cups.\n  end\n"],
    ["under `local function`", "function pour(n)\n  local function tea(\n    cups\n  )\n    return cups\n  end\n  return tea(n)\nend\n"],
    ["under `function`", "function tea(\n  cups\n)\n  return cups\nend\n"],
  ])("does not report the closing bracket of a parameter list %s", (_, source) => {
    expect(layout(source)).toEqual([]);
  });

  test("still reports statements in the body of a branch whose header spans lines", () => {
    const report = (body: string) =>
      layout(branch("branch tea(\n    cups\n  )", body)).map((d) => [d.code, d.range?.start]);
    expect(report("  if math.max(cups,\n  2) > 1 then\n    Hot.\n  end\n")).toEqual([
      ["MultiLineStatement", { line: 6, character: 2 }],
    ]);
    expect(report("    & print(cups) print(2)\n")).toEqual([
      ["SameLineStatement", { line: 5, character: 18 }],
    ]);
  });

  test("same-line statements inside a table's function are still checked", () => {
    expect(layout("function f()\n local _t = {function() print(1) print(2) end}\nend\n").map((d) => d.code)).toEqual(["SameLineStatement"]);
  });

  test("separate function interpolations share the once-per-document-line limit", () => {
    expect(layout("Text {(function() print(1) print(2) end)()} {(function() print(3) print(4) end)()}\n").map((d) => d.code)).toEqual(["SameLineStatement"]);
  });

  test("separate explicit logic statements on narrative lines retain document positions", () => {
    expect(layout("Narrative\n& print(1); print(2)\nMore narrative\n& print(3) print(4)\n").map((d) => ({ code: d.code, line: d.range?.start.line }))).toEqual([
      { code: "SameLineStatement", line: 3 },
    ]);
  });

  test.each([
    "scene main\n  x = 0 & x = 2\nend\n",
    "scene main\n  local a = 0 & a = 2\nend\n",
    "scene main\n  & local d = false\n  & repeat print(1) until d & d = false\nend\n",
    "store b = 0 & b = 2\n",
    "scene main\n  & print(1) & print(2) & print(3)\nend\n",
    "scene main\n  & x = 0 & store y = 2\nend\n",
    "scene main\n  & do print(1) & print(2) end\nend\n",
    "scene main\n  & if x then x = 1 end & x = 2\nend\n",
  ])("does not report a statement after an `&` mark: %s", (source) => {
    expect(layout(source)).toEqual([]);
  });

  test("a store's own semicolon separates it from the next statement", () => {
    expect(layout("scene main\n  & store b = 0; b = 2\nend\n")).toEqual([]);
  });

  test("still reports an unmarked statement on a line that has an `&` mark", () => {
    expect(layout("scene main\n  & print(1) & print(2) print(3)\nend\n").map((d) => [d.code, d.range?.start])).toEqual([
      ["SameLineStatement", { line: 1, character: 24 }],
    ]);
    expect(layout("scene main\n  & print(1) print(2) & print(3)\nend\n").map((d) => [d.code, d.range?.start])).toEqual([
      ["SameLineStatement", { line: 1, character: 13 }],
    ]);
  });

  test.each([
    "& do print(1) print(2) end\n",
    "replace layout main {\n button @click={ print(1) print(2) }\n}\n",
  ])("checks statements in bounded islands and cached handler roots: %s", (source) => {
    expect(layout(source).map((d) => d.code)).toEqual(["SameLineStatement"]);
  });

  test("keeps malformed bounded syntax errors without layout warnings", () => {
    const source = "& do print(1) print( end\n";
    const diagnostics = diagnoseDetailed(source);
    expect(diagnostics.some((d) => d.severity === 1)).toBe(true);
    expect(layout(source)).toEqual([]);
  });

  test("leaves a malformed handler's converter error boundary alone", () => {
    const source = "replace layout main {\n button @click={ print(1) print( }\n}\n";
    const tree = getParser().parse(source);
    let errors = 0;
    tree.iterate({ enter(node) {
      if (node.name !== "LuauSparkleHandlerClosure") return;
      const content = node.node.getChild("LuauSparkleHandlerClosure_content");
      if (content) errors += readLuauStatements([content], source).errors.length;
    } });
    expect(errors).toBeGreaterThan(0);
    expect(layout(source)).toEqual([]);
  });
});
