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

describe("a type alias that refers to itself with other arguments for its type pack (I-4193)", () => {
  it.each([
    ["types for the pack", ["type T<A, P...> = { next: T<A, number> }"], "3:26"],
    ["the alias's own type for the pack", ["type T<A, P...> = { next: T<A, A> }"], "3:26"],
    ["types for an only pack", ["type T<P...> = { next: T<number> }"], "3:23"],
    ["in a function's result", ["type T<A, P...> = { run: (P...) -> T<A, number> }"], "3:35"],
    ["the pack's default, written as types", ["type T<A, P... = (number)> = { next: T<A, number> }"], "3:37"],
    ["a default that names a parameter", ["type T<A, P... = (A)> = { next: T<A> }"], "3:32"],
    ["a type default that wraps a parameter", ["type T<A, B = {A}> = { next: T<A>, value: B }"], "3:29"],
  ])(
    "is reported at the reference, beside the script's own errors: %s",
    async (_form, aliases, at) => {
      expect(await warningsOf(...aliases, ...MISTAKE)).toEqual([`${at} ${RECURSIVE}`, mistakeAt(4 + aliases.length)]);
    },
    LIMIT,
  );

  it(
    "is reported once for two aliases that refer to each other",
    async () => {
      const aliases = ["type T<A, P...> = { next: U<A, number> }", "type U<A, P...> = { next: T<A, number> }"];
      const found = await warningsOf(...aliases, ...MISTAKE);
      expect(found.map((warning) => warning.replace(/^[34]:26 /, ""))).toEqual([RECURSIVE, mistakeAt(6)]);
    },
    LIMIT,
  );

  it(
    "is reported in a scene, and the scene's own errors stay",
    async () => {
      expect(await warningsOf("scene start", "  type T<A, P...> = { next: T<A, number> }", '  local n: number = "x"', "end")).toEqual([
        `4:28 ${RECURSIVE}`,
        mistakeAt(5),
      ]);
    },
    LIMIT,
  );

  it(
    "keeps the types of the alias's other fields",
    async () => {
      const { checks, compiler } = start(
        "type T<A, P...> = { next: T<A, number>?, value: A }",
        "function f(list: T<string, boolean>)",
        "  local wrong: number = list.value",
        "  return wrong",
        "end",
      );
      expect(await warnings(checks, compiler)).toEqual([`3:26 ${RECURSIVE}`, "5:24 TypeMismatch: Expected this to be 'number', but got 'string'"]);
    },
    LIMIT,
  );

  it.each([
    ["the empty pack", "type T<A, P...> = { next: T<A, ()> }"],
    ["a default of any number of types, left out", "type T<A, P... = ...number> = { next: T<A> }"],
    ["the defaults of two packs, left out", "type T<A, P... = (number), Q... = (string)> = { next: T<A> }"],
    ["the default of an only pack, left out", "type T<P... = (number)> = { next: T }"],
    ["a type parameter's own default", "type T<A, B = number> = { next: T<A, number>, value: B }"],
  ])(
    "is no error when the arguments end the expansion: %s",
    async (_form, alias) => {
      expect(await warningsOf(alias, ...MISTAKE)).toEqual([mistakeAt(5)]);
    },
    LIMIT,
  );
});
