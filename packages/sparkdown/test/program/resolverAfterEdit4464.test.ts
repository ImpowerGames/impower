import { describe, expect, it } from "vitest";
import { CONFIG, coldSurface, posAt, quiet, surface } from "./incrementalOracleHarness";
import { MAIN_URI, programCompiler } from "./programHarness";
import { coded } from "../reportText";

const script = (...lines: string[]) => [...lines, ""].join("\n");

const compiled = (c: ReturnType<typeof programCompiler>) => {
  const program = c.compile().program;
  return { ...surface(program), tree: c.compiler.documents.tree(MAIN_URI)!.toString() };
};

function compiledAfterEdit(before: string, find: string, replace: string) {
  const start = before.indexOf(find);
  expect(start, `"${find}" is in the script`).toBeGreaterThanOrEqual(0);
  const end = start + find.length;
  const after = before.slice(0, start) + replace + before.slice(end);
  const c = programCompiler({ [MAIN_URI]: before }, CONFIG);
  const incremental = quiet(() => {
    c.compile();
    c.compiler.updateDocument({
      textDocument: { uri: MAIN_URI, version: 2 },
      contentChanges: [
        { range: { start: posAt(before, start), end: posAt(before, end) }, text: replace },
      ],
    });
    return compiled(c);
  });
  const cold = quiet(() => compiled(programCompiler({ [MAIN_URI]: after }, CONFIG)));
  expect(cold.diagnostics).toEqual(coldSurface(after).diagnostics);
  return { incremental, cold, resolver: c.compiler.programResolver! };
}

const saying = (diagnostics: string[], message: string) =>
  diagnostics.filter((d) => d.includes(message));

const UNKNOWN_TOTAL = coded("unresolved-variable", { name: "total" });
const UNREACHABLE = "Unreachable statement detected.";

describe("a name a function assigns that is or is not its parameter", () => {
  const broken = script(
    "scene A",
    "  local function f)   total = 0",
    "end",
    "scene B",
    "  local x = 1",
    "  T {total}",
    "end",
  );
  const sound = (parameters: string, body = "total = 0") =>
    script(
      `function f(${parameters})`,
      `  ${body}`,
      "end",
      "scene A",
      "  Start.",
      "end",
      "scene B",
      "  local x = 1",
      "  T {total}",
      "end",
    );

  it("is read again by a later scene when a broken header stops taking it", () => {
    const { incremental, cold } = compiledAfterEdit(broken, ")   ", "{total}");
    expect(saying(cold.diagnostics, UNKNOWN_TOTAL)).toEqual([]);
    expect(incremental).toEqual(cold);
  });

  it("is read again by a later scene when a broken header starts taking it", () => {
    const { incremental, cold } = compiledAfterEdit(
      broken.replace(")   ", "{total}"),
      "{total}total",
      ")   total",
    );
    expect(saying(cold.diagnostics, UNKNOWN_TOTAL)).toHaveLength(1);
    expect(incremental).toEqual(cold);
  });

  for (const [what, from, to] of [
    ["stops taking it", "total", ""],
    ["starts taking it", "", "total"],
  ] as const) {
    it(`is read again by a later scene when a sound header ${what}`, () => {
      const { incremental, cold } = compiledAfterEdit(
        sound(from),
        `function f(${from})`,
        `function f(${to})`,
      );
      expect(incremental).toEqual(cold);
    });
  }

  it("leaves a later scene resolved when the function does not assign the parameter", () => {
    const { incremental, cold, resolver } = compiledAfterEdit(
      sound("total", "return 1"),
      "function f(total)",
      "function f()",
    );
    expect(incremental).toEqual(cold);
    expect(resolver.changedNamesLastResolve).not.toContain("total");
  });
});

describe("a thread to a branch of a scene whose name a later scene shares", () => {
  const threaded = (second: string, ...branch: string[]) =>
    script(
      "scene F",
      "  -> FLOW_1.side ->",
      '  -> carry(1, "tunnel") ->',
      "  <- thread_part",
      '  <- forked(passes, "x", "y")',
      "  if passes < 3 then",
      "    -> t",
      "  Never shown.",
      "  done",
      "  branch forked",
      "end",
      `scene ${second}`,
      ...branch,
    );

  for (const [what, second, branch] of [
    ["a later scene of another name", "G", ["  branch after"]],
    ["a later scene of its name without the branch", "F", ["  branch after"]],
    ["a later scene of its name with a branch of the target's name", "F", ["  branch forked", "    Second."]],
  ] as const) {
    it(`reaches its own scene's branch beside ${what}`, () => {
      const { incremental, cold } = compiledAfterEdit(
        threaded(second, ...branch),
        "  Never",
        "x  Never",
      );
      expect(saying(cold.diagnostics, UNREACHABLE).length).toBeGreaterThan(0);
      expect(incremental).toEqual(cold);
    });
  }
});
