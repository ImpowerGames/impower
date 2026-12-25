import { afterEach, describe, expect, it } from "vitest";
import { createNodeAnalysisBackend } from "../../src/analysis-backend/node-loader";
import type { SparkdownCompiler } from "../../src/compiler/SparkdownCompiler";
import { ProgramTypeChecks } from "../../src/typecheck/ProgramTypeChecks";
import { newCompiler, URI } from "../analysis-backend/analysisSession";

const LIMIT = 240_000;
const live: ProgramTypeChecks[] = [];

afterEach(async () => {
  await Promise.all(live.splice(0).map((checks) => checks.dispose()));
});

function start(...lines: string[]) {
  const checks = new ProgramTypeChecks(createNodeAnalysisBackend(), { checkDeadlineMs: 60_000, queryWaitMs: 60_000 });
  live.push(checks);
  const compiler = newCompiler({ [URI]: ["---", "typecheck: strict", "---", ...lines, ""].join("\n") });
  return { checks, compiler };
}

async function warnings(checks: ProgramTypeChecks, compiler: SparkdownCompiler): Promise<string[]> {
  const { program } = compiler.compile({ textDocument: { uri: URI } });
  const outcome = await checks.check(compiler.validation.typeCheckRequest(program)!);
  if (outcome.status === "superseded") return [outcome.status];
  return Object.values(outcome.diagnostics).flatMap((list) =>
    list.map(({ range, code, message }) => `${range.start.line}:${range.start.character} ${code}: ${message}`),
  );
}

async function warningsOf(...lines: string[]): Promise<string[]> {
  const { checks, compiler } = start(...lines);
  return warnings(checks, compiler);
}

async function typeAt(checks: ProgramTypeChecks, line: number, character: number) {
  const found = await checks.typeAt({ program: URI, textDocument: { uri: URI, version: 1 }, position: { line, character } });
  return found.status === "ok" ? found.type : found.status;
}

const MISTAKE = ["function f()", '  local n: number = "x"', "  return n", "end"];
const mistakeAt = (line: number) => `${line}:20 TypeMismatch: Expected this to be 'number', but got 'string'`;

const RECURSIVE = "RecursiveRestraintViolation: Recursive type being used with different parameters.";

describe("a type alias that refers to itself without its type pack (I-4122)", () => {
  it.each([
    ["one pack", ["type T<A, P...> = { next: T<A> }"]],
    ["only a pack", ["type T<P...> = { next: T<> }"]],
    ["the last of two packs", ["type T<A, P..., Q...> = { next: T<A, P...> }"]],
    ["through another alias", ["type T<A, P...> = { next: U<A> }", "type U<A, P...> = { next: T<A> }"]],
    ["in a function's result", ["type T<A, P...> = { run: (P...) -> T<A> }"]],
  ])(
    "is no error, and the script's own errors are reported: %s",
    async (_form, aliases) => {
      expect(await warningsOf(...aliases, ...MISTAKE)).toEqual([mistakeAt(4 + aliases.length)]);
    },
    LIMIT,
  );

  it(
    "is no error inside a function",
    async () => {
      expect(await warningsOf("function f()", "  type T<A, P...> = { next: T<A> }", '  local n: number = "x"', "  return n", "end")).toEqual([
        mistakeAt(5),
      ]);
    },
    LIMIT,
  );

  it(
    "gives what it refers to its type, so a mistake through it is reported",
    async () => {
      const { checks, compiler } = start(
        "type T<A, P...> = { next: T<A>, value: A, call: (P...) -> () }",
        "function f(list: T<number, string>)",
        "  local first = list.next",
        "  local second = first.next.value",
        "  local wrong: string = first.next.value",
        '  list.call("x")',
        '  first.call("x")',
        "  return second, wrong",
        "end",
      );
      expect(await warnings(checks, compiler)).toEqual([
        "7:24 TypeMismatch: Expected this to be 'string', but got 'number'",
        "9:2 CountMismatch: Argument count mismatch. Function expects 0 arguments, but 1 is specified",
      ]);
      expect(await typeAt(checks, 5, 8)).toBe("{ call: () -> (), next: T<number>, value: number }");
      expect(await typeAt(checks, 6, 8)).toBe("number");
    },
    LIMIT,
  );

  it.each([
    ["its pack in full", "type T<A, P...> = { next: T<A, P...> }", []],
    ["two packs in full", "type T<A, P..., Q...> = { next: T<A, P..., Q...> }", []],
    ["a default for the pack", "type T<A, P... = (number)> = { next: T<A> }", []],
    ["an empty default for the pack", "type T<A, P... = ()> = { next: T<A> }", []],
    ["another type", "type T<A, P...> = { next: T<{A}, P...> }", [RECURSIVE]],
    [
      "neither of two packs",
      "type T<A, P..., Q...> = { next: T<A> }",
      ["IncorrectGenericParameterCount: Generic type 'T<A, P..., Q...>' expects 2 type pack arguments, but none are specified"],
    ],
    [
      "no type arguments",
      "type T<P...> = { next: T }",
      ["IncorrectGenericParameterCount: Generic type 'T<P...>' expects 1 type pack argument, but none are specified"],
    ],
  ])(
    "leaves the other forms as they were: %s",
    async (_form, alias, reported) => {
      const found = await warningsOf(alias, ...MISTAKE);
      expect(found.map((warning) => warning.replace(/^3:\d+ /, ""))).toEqual([...reported, mistakeAt(5)]);
    },
    LIMIT,
  );
});
