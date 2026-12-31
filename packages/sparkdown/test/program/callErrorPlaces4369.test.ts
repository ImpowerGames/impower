import { describe, expect, test, vi } from "vitest";
import type { SparkProgram } from "../../src/compiler/types/programTypes";
import { compileScript, programSession } from "./programHarness";
import { coded } from "../reportText";

const DECLARATIONS = [
  "function own()",
  "  return 1",
  "end",
  "function need(a, b)",
  "  return a",
  "end",
  "store list = { 1, 2 }",
  "store dest = -> start",
];
const START = ["scene other(p)", "  Hello.", "end", "scene start", "  A.", "end", ""];

const layout = (...lines: string[]) => ["layout form {", ...lines.map((line) => `  ${line}`), "}"];

const PLACES: [place: string, script: (call: string) => string[]][] = [
  ["a layout's handler", (call) => layout(`button "Go" @click=${call}`)],
  ["a layout's handler in braces", (call) => layout(`button "Go" @click={ ${call} }`)],
  ["a layout's text", (call) => layout(`text "{${call}}"`)],
  ["a component's text", (call) => ["component tile(x) {", `  text "a {${call}}"`, "}"]],
  ["a layout's condition", (call) => layout(`if ${call} then`, '  text "a"', "end")],
  ["a layout's loop", (call) => layout(`for it in ${call} do`, '  text "a"', "end")],
  ["the body of a layout's loop", (call) => layout("for it in list do", `  text "{${call}}"`, "end")],
  ["an element's property", (call) => layout(`text "x" #color={ ${call} }`)],
  ["a component's argument", (call) => ["component tile(x) {", '  text "{x}"', "}", ...layout(`tile(${call})`)]],
  ["a divert's argument", (call) => ["scene s", `  -> other(${call})`, "end"]],
  ["a scene's statement", (call) => ["scene s", `  & ${call}`, "end"]],
  ["a scene's text", (call) => ["scene s", `  Text {${call}}.`, "end"]],
  ["a function", (call) => ["function g()", `  ${call}`, "end"]],
  ["a definition's method", (call) => ["define thing {", "  function go()", `    ${call}`, "  end", "}"]],
];

const placed = (program: SparkProgram): string[] =>
  Object.values(program.diagnostics ?? {})
    .flat()
    .filter(({ severity, message }) => severity! <= 2 && !/never used/.test(typeof message === "string" ? message : message.value))
    .map(({ range: { start, end }, message }) => {
      const text = typeof message === "string" ? message : message.value;
      return `${start.line}:${start.character}-${end.line}:${end.character} ${text}`;
    });

const reported = (lines: readonly string[]): { reports: string[]; hidden: string[] } => {
  const hidden: string[] = [];
  const warn = vi.spyOn(console, "warn").mockImplementation((...args) => {
    if (args[0] === "HIDDEN") hidden.push(String(args[1]));
  });
  try {
    return { reports: placed(compileScript(lines.join("\n")).program), hidden };
  } finally {
    warn.mockRestore();
  }
};

const at = (lines: readonly string[], call: string, name: string, message: string): string => {
  const line = lines.findLastIndex((text) => text.includes(call));
  const start = lines[line]!.indexOf(call) + call.lastIndexOf(name);
  return `${line}:${start}-${line}:${start + name.length} ${message}`;
};

const target = (call: string) =>
  `\`${call}\` takes the scene, branch or label to check, written with \`->\` before its name, as in \`${call}(-> my_scene)\`.`;

const WRONG_CALLS: [call: string, name: string, message: string][] = [
  ["own(1)", "own", "Function call to `own` requires 0 arguments, but got 1"],
  ["need(1)", "need", "Function call to `need` requires 2 arguments, but only got 1"],
  ["need()", "need", "Function call to `need` requires 2 arguments, but there weren't any passed to it"],
  ["tostring(own(1))", "own", "Function call to `own` requires 0 arguments, but got 1"],
  ["math.abs()", "math.abs", "math.abs should take 1 parameter, got 0"],
  ["count.visits(1)", "count.visits", target("count.visits")],
];

describe.each(PLACES)("a wrong call in %s is reported on the name that is wrong (I-4369)", (_place, script) => {
  test.each(WRONG_CALLS)("%s", (call, name, message) => {
    const lines = [...DECLARATIONS, ...script(call), ...START];
    expect(reported(lines)).toEqual({ reports: [at(lines, call, name, message)], hidden: [] });
  });

  test.each([
    ["count.visits(-> nowhere)", "nowhere", "`count.visits` cannot find a scene, branch or label at `-> nowhere`."],
    ["count.visits(-> dest)", "dest", "`dest` is a variable, so remove the `->` before it: `count.visits(dest)`."],
  ])("%s", (call, name, message) => {
    const lines = [...DECLARATIONS, ...script(call), ...START];
    const { reports, hidden } = reported(lines);
    expect(reports).toContain(at(lines, call, name, message));
    expect(hidden).toEqual([]);
  });

  test("a LIST call, whatever its number of arguments, is told that the type is not supported", () => {
    const { reports, hidden } = reported([...DECLARATIONS, ...script("LIST_RANGE(1)"), ...START]);
    expect(reports.map((report) => report.replace(/^\S+ /, ""))).toEqual([coded("unsupported-list-type")]);
    expect(hidden).toEqual([]);
  });
});

test.each(PLACES.filter(([place]) => place !== "a definition's method"))(
  "a counted scene written without its arrow in %s is reported on the scene's name (I-4369)",
  (_place, script) => {
    const call = "count.visits(start)";
    const lines = [...DECLARATIONS, ...script(call), ...START];
    const message = "Should be `count.visits(-> start)`. Only a variable that holds a scene, branch or label is written without `->`.";
    expect(reported(lines)).toEqual({ reports: [at(lines, call, "start", message)], hidden: [] });
  },
);

test("two wrong calls on one line are each reported on their own name (I-4369)", () => {
  const lines = [...DECLARATIONS, ...layout('text "{own(own(1))}"'), ...START];
  const message = "Function call to `own` requires 0 arguments, but got 1";
  expect(reported(lines).reports).toEqual([at(lines, "{own", "own", message), at(lines, "(own", "own", message)]);
});

test("the report follows its call when lines are added above it, and goes when the call is corrected (I-4369)", () => {
  const lines = [
    ...DECLARATIONS,
    ...layout('button "Go" @click=own(1)', 'text "{math.abs()} {tostring(math.floor())}"'),
    "scene s",
    "  & need(math.abs(), 1)",
    "end",
    ...START,
  ];
  const session = programSession(lines.join("\n"));
  session.edit("store list", "store added = 1\n\nstore list");
  const moved = placed(session.program);
  expect(moved).toHaveLength(4);
  expect(moved).toEqual(placed(compileScript(session.text).program));
  session.edit("own(1)", "own()");
  expect(placed(session.program)).toEqual(moved.filter((report) => !report.includes("`own`")));
});
