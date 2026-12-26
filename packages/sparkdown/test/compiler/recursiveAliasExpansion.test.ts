import { describe, expect, test } from "vitest";
import { SparkdownCompiler } from "../../src/compiler/SparkdownCompiler";
import { DiagnosticSeverity } from "../../src/compiler/types/diagnosticTypes";
import { PortedTypeChecks } from "../typecheck/compiledTypes";

const MAIN = "inmemory:///main.sd";
const STORY = ["", "scene start", "  & run()", "end", ""];
const FRONT_MATTER = ["---", "typecheck: strict", "---"];

function reports(lines: readonly string[]): string[] {
  const text = [...lines, ...STORY].join("\n");
  const compiler = new SparkdownCompiler();
  compiler.configure({ files: [{ uri: MAIN, type: "script", name: "main", ext: "sd", text, version: 1, languageId: "sparkdown" }] });
  const { program } = compiler.compile({ textDocument: { uri: MAIN } });
  const types = new PortedTypeChecks().check(compiler, program)[MAIN] ?? [];
  return [...(program.diagnostics?.[MAIN] ?? []), ...types]
    .filter((d) => d.severity === DiagnosticSeverity.Error || d.severity === DiagnosticSeverity.Warning)
    .map((d) => `${d.range.start.line + 1}:${d.range.start.character + 1} ${typeof d.message === "string" ? d.message : d.message.value}`);
}

function strictReports(...body: string[]): string[] {
  return reports([...FRONT_MATTER, "function run()", ...body, "end"]);
}

describe("aliases that refer to each other", () => {
  test("an unfinished alias reports Luau's syntax error", () => {
    const lines = [
      "function run(...)",
      "type WorkerImpl<T..., R...> = {",
      "    destroy: (self: Worker<T..., R...>) -> boolean,",
      "}",
      "type WorkerProps = { id: number }",
      "export type Worker<T..., R...> = typeof(setmetatable({} :: WorkerProps, {} :: WorkerImpl<T...",
      "end",
    ];
    expect(reports(lines)).toEqual(["7:1 Expected '>' (to close '<' at line 6), got 'end'"]);
  });

  test("one pack of two given inside a typeof checks to an end", () => {
    expect(
      strictReports(
        "type Impl<T..., R...> = { destroy: (self: Worker<T..., R...>) -> boolean }",
        "type Worker<T..., R...> = typeof(setmetatable({} :: { id: number }, {} :: Impl<T...>))",
      ),
    ).toEqual([]);
  });

  test("a missing pack is empty at every depth, and the types under it are known", () => {
    expect(
      strictReports(
        "type Impl<T..., R...> = { w: Worker<T..., R...> }",
        "type Worker<T..., R...> = { impl: Impl<T...>, n: number }",
        "local x: Worker<(number), (string)> = nil :: any",
        "local s: string = x.impl.w.impl.w.n",
        "print(s)",
      ),
    ).toEqual(["8:19 Expected this to be 'string', but got 'number'"]);
  });

  test("three aliases in a ring, one pack short, check to an end", () => {
    expect(
      strictReports(
        "type A<T..., R...> = { b: B<T..., R...> }",
        "type B<T..., R...> = { c: C<T..., R...> }",
        "type C<T..., R...> = { a: A<T...> }",
      ),
    ).toEqual([]);
  });

  test("a pack left to its default has it at every depth", () => {
    expect(
      strictReports(
        "type Impl<T..., R... = (number)> = { w: Worker<T..., R...> }",
        "type Worker<T..., R... = (number)> = { impl: Impl<T...>, fn: (R...) -> () }",
        "local x: Worker<(string)> = nil :: any",
        "local f: string = x.impl.w.impl.w.fn",
        "print(f)",
      ),
    ).toEqual(["8:19 Expected this to be 'string', but got '(number) -> ()'"]);
  });

  test("extra types that become a pack are different parameters", () => {
    expect(
      strictReports(
        "type Impl<A, T...> = { w: Worker<A, T...> }",
        "type Worker<A, T...> = { impl: Impl<A, number> }",
      ),
    ).toEqual(["5:22 Recursive type being used with different parameters."]);
  });
});

describe("an alias that refers to itself", () => {
  test("without its pack is the same type at every depth", () => {
    expect(
      strictReports(
        "type T<A, E...> = { m: () -> T<A>, n: () -> T<A> }",
        "local x: T<number> = (nil :: any)",
        "local y: string = x.m().n()",
        "print(y)",
      ),
    ).toEqual(["7:19 Expected this to be 'string', but got 'T<number>'"]);
  });

  test("with extra types that become its pack is used with different parameters", () => {
    expect(strictReports("type T<A, E...> = { m: () -> T<A, number> }")).toEqual([
      "5:30 Recursive type being used with different parameters.",
    ]);
  });

  test("with a parameter's default, written or left out, is the same type", () => {
    expect(strictReports("type B<T = number> = { B<number> }")).toEqual([]);
    expect(
      strictReports(
        "type T<A, B = A> = { x: T<A>, b: B }",
        "local v: T<number> = (nil :: any)",
        "local n: number = v.x.b",
        "print(n)",
      ),
    ).toEqual([]);
  });

  test.each([
    ["(number)", "(number) -> ()"],
    ["...number", "(...number) -> ()"],
    ["()", "() -> ()"],
  ])("without a pack whose default is %s has that pack at every depth", (pack, printed) => {
    expect(
      strictReports(
        `type T<A, P... = ${pack}> = { next: T<A>, fn: (P...) -> () }`,
        "local x: T<string> = nil :: any",
        "local f: string = x.next.next.fn",
        "print(f)",
      ),
    ).toEqual([`7:19 Expected this to be 'string', but got '${printed}'`]);
  });

  test("without a pack whose default is another pack has that pack at every depth", () => {
    expect(
      strictReports(
        "type T<A..., P... = A...> = { next: T<A...>, fn: (P...) -> () }",
        "local x: T<(string)> = nil :: any",
        "local f: string = x.next.next.fn",
        "print(f)",
      ),
    ).toEqual(["7:19 Expected this to be 'string', but got '(string) -> ()'"]);
  });

  test("with a default built from a parameter is used with different parameters", () => {
    expect(strictReports("type T<A, B = {A}> = { next: T<A>, b: B }")).toEqual([
      "5:30 Recursive type being used with different parameters.",
    ]);
    expect(strictReports("type T<A, P... = (A)> = { next: T<A>, fn: (P...) -> () }")).toEqual([
      "5:33 Recursive type being used with different parameters.",
    ]);
  });

  test("without two of its packs reports only the packs it lacks", () => {
    expect(strictReports("type T<A..., B..., C...> = { next: T<A...> }")).toEqual([
      "5:36 Generic type 'T<A..., B..., C...>' expects 3 type pack arguments, but only 1 is specified",
    ]);
  });

  test("with a type other than a parameter's default is used with different parameters", () => {
    expect(strictReports("type T<A, B = A> = { x: T<A, number>, b: B }")).toEqual([
      "5:25 Recursive type being used with different parameters.",
    ]);
  });
});
