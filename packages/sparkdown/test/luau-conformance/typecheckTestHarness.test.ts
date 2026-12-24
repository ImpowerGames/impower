import { readdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, test, vi } from "vitest";
import { TYPECHECK_TEST_FILES } from "../../scripts/generateTypecheckCases.ts";
import { checkOfficialLuau } from "./officialCheck";
import {
  areaIsChecked,
  CHECKED_AREAS,
  checkersOf,
  loadManifest,
  NEW_SOLVER_GUARD_REASON,
  portProblems,
  runAssertions,
  runPortedCase,
  type Manifest,
  type PortedCase,
  type PortedCheck,
} from "./typecheck/portedCases";
import {
  checkLuau,
  describeDiagnostic,
  NotImplemented,
  type CheckedType,
  type LuauCheckResult,
  type LuauDiagnostic,
  type LuauMode,
} from "./typecheckTestHarness";

afterEach(() => {
  vi.unstubAllEnvs();
});

describe("syntax diagnostics", () => {
  test("a snippet Sparkdown reads as Luau has none", () => {
    expect(checkLuau("\n  local x: number = 1\n  local y = x\n").syntaxDiagnostics).toEqual([]);
  });

  test("a directive line is read as the comment it is", () => {
    expect(checkLuau("--!strict\nlocal x = 1").syntaxDiagnostics).toEqual([]);
  });

  test("a line Luau cannot read is reported where it starts, in the snippet's own lines and columns", () => {
    const [first] = checkLuau("local x = 1\n-> elsewhere\nlocal y = 2").syntaxDiagnostics;
    expect(first).toMatchObject({ line: 1, column: 0, code: "SyntaxError" });
    expect(first?.message).toBe("Expected identifier when parsing expression, got '->'");
  });

  test("a construct the grammar once could not finish is read whole", () => {
    expect(checkLuau("\n\n    repeat local x = 1 until x;\n").syntaxDiagnostics).toEqual([]);
  });

  test("Luau the grammar leaves unread is Luau's to report, and the function keeps its end", () => {
    const found = checkLuau("\n\n    local x = 1 )\n").syntaxDiagnostics;
    expect(found.map((d) => [d.line, d.column, d.message])).toEqual([
      [2, 16, "Expected identifier when parsing expression, got ')'"],
    ]);
  });

  test("a snippet that closes its function early is reported at what follows", () => {
    expect(checkLuau("local x = 1\nend\nlocal y = 2").syntaxDiagnostics).toEqual([
      { line: 1, column: 0, endLine: 1, endColumn: 3, message: "Expected <eof>, got 'end'", code: "SyntaxError" },
      {
        line: 2,
        column: 0,
        endLine: 2,
        endColumn: 11,
        message: `Sparkdown ended the snippet's function before "local y = 2"`,
        code: "SyntaxError",
      },
    ]);
  });

  test("the Luau inside a backtick string's braces is read like any other", () => {
    expect(checkLuau("local s = `a {x} b {y + 1}`").syntaxDiagnostics).toEqual([]);
    const [first] = checkLuau("local s = `a {-> elsewhere} b`").syntaxDiagnostics;
    expect(first).toMatchObject({ line: 0, column: 14, code: "SyntaxError", message: `Sparkdown read "->" as DivertMark, not Luau` });
  });

  test("braces Sparkdown reads as an expression in a string, where Luau does not, are reported", () => {
    const read = (source: string) =>
      checkLuau(source).syntaxDiagnostics.map((d) => [d.line, d.column, d.endLine, d.endColumn, d.code, d.message]);
    expect(read(`local s = "a {missing} b"`)).toEqual([
      [0, 13, 0, 22, "SyntaxError", `Sparkdown read "{missing}" as an interpolation, where Luau reads string text`],
    ]);
    expect(read(`local s = "a {{fmt(1, 2)}} b"`)).toEqual([
      [0, 13, 0, 26, "SyntaxError", `Sparkdown read "{{fmt(1, 2)}}" as a function call, where Luau reads string text`],
    ]);
    expect(read("local s = `Hi {{shout}}!`")).toEqual([
      [0, 14, 0, 23, "SyntaxError", `Sparkdown read "{{shout}}" as a function call, where Luau rejects double braces in an interpolated string`],
    ]);
    expect(read(`local s = 'a {missing} {{fmt}} b'`)).toEqual([]);
  });

  test("a validator diagnostic keeps Luau's wording", () => {
    const [first] = checkLuau('local s = "abc\nlocal t = 1').syntaxDiagnostics;
    expect(first).toEqual({
      line: 0,
      column: 10,
      endLine: 0,
      endColumn: 14,
      message: "Malformed string; did you forget to finish it?",
      code: "SyntaxError",
    });
  });
});

describe("checkLuau", () => {
  test("real subtyping, module return and decoration coexist with existing type queries", () => {
    const result = checkLuau("local a: number = 1\nlocal b: string = 'b'");
    expect(result.typeOf("a")).toBe("number");
    expect(result.find({ type: "a" }).subtypeOf(result.find({ type: "b" }))).toBe(false);
    expect(result.find({ moduleReturn: true }).kind).toBe("TypePack");
    expect(result.decoratedSource()).toContain("local a: number = 1");
  });

  test("TypeStateFixture has the builtins and globals of its upstream parent", () => {
    const source = "local n: number = 1\nprint(n)\nlocal g = game\nlocal w = workspace\nlocal s = script";
    const parent = checkLuau(source, { fixture: "BuiltinsFixture" });
    const child = checkLuau(source, { fixture: "TypeStateFixture" });
    expect(child.checked).toBe(true);
    expect(child.diagnostics.map(describeDiagnostic)).toEqual(parent.diagnostics.map(describeDiagnostic));
    expect(child.diagnostics).toEqual([]);
    for (const name of ["n", "g", "w", "s"]) expect(child.typeOf(name)).toBe(parent.typeOf(name));
  });

  test("IsSubtypeFixture inherits Fixture's globals and reaches the subtype query", () => {
    const source = "local a: number = 1\nlocal b: string = 'b'\nprint(a)";
    const parent = checkLuau(source, { fixture: "Fixture" });
    const child = checkLuau(source, { fixture: "IsSubtypeFixture" });
    expect(child.checked).toBe(true);
    expect(child.diagnostics.map(describeDiagnostic)).toEqual(parent.diagnostics.map(describeDiagnostic));
    expect(child.diagnostics.map((d) => d.code)).toEqual(["UnknownSymbol"]);
    expect(child.typeOf("a")).toBe(parent.typeOf("a"));
    expect(child.find({ type: "a" }).subtypeOf(child.find({ type: "b" }))).toBe(false);
  });
  test("it checks the snippet in strict mode and reports what the checker finds in the snippet's own lines and columns", () => {
    const result = checkLuau("local x: number = 1\nlocal y: string = x");
    expect(result.checked).toBe(true);
    expect(result.syntaxDiagnostics).toEqual([]);
    expect(result.diagnostics.map(describeDiagnostic)).toEqual(["1:18-1:19 TypeMismatch: Expected this to be 'string', but got 'number'"]);
    expect(result.diagnostics[0]?.data).toMatchObject({ wantedType: "string", givenType: "number" });
  });

  test("a swapped generic parameter's kind has upstream's field name", () => {
    const swapped = checkLuau("local function f<T...>(x: T) end").diagnostics.find((d) => d.code === "SwappedGenericTypeParameter");
    expect(swapped?.data).toEqual({ name: "T", kind: "Type" });
    expect(swapped?.fields?.({})).toEqual({ name: "T", kind: "Type" });
  });

  test("a case's mode applies unless the snippet's own directive sets another", () => {
    const codes = (source: string, mode?: LuauMode) => checkLuau(source, { mode }).diagnostics.map((d) => d.code);
    expect(codes("local y: string = 1", "nonstrict")).toEqual([]);
    expect(codes("local y: string = 1", "nocheck")).toEqual([]);
    expect(codes("--!nocheck\nlocal y: string = 1")).toEqual([]);
    expect(codes("--!strict\nlocal y: string = 1", "nonstrict")).toEqual(["TypeMismatch"]);
  });

  test("Luau's parse errors are among the diagnostics, as they are among Luau's", () => {
    const result = checkLuau("local x = 1 )");
    expect(result.syntaxDiagnostics.length).toBeGreaterThan(0);
    expect(result.diagnostics.map(describeDiagnostic)).toEqual(["0:12-0:13 SyntaxError: Expected identifier when parsing expression, got ')'"]);
  });

  test("a type is found by binding, alias or position, and by a path into it", () => {
    const result = checkLuau(
      'type Pair<T> = { first: T, second: T }\nlocal p: Pair<number> = { first = 1, second = 2 }\nlocal function f(a: string): number return #a end\nlocal n = f("x")',
    );
    expect(result.typeOf("f")).toBe("(string) -> number");
    expect(result.find({ alias: "Pair" }).typeParameterCount).toBe(1);
    expect(result.find({ type: "p", path: [{ property: "first" }] }).print()).toBe("number");
    expect(result.find({ type: "f", path: [{ argument: 0 }] }).print()).toBe("string");
    expect(result.find({ typeAt: [3, 10] }).kind).toBe("FunctionType");
    expect(result.find({ type: "n" }).is(result.find({ type: "f", path: [{ result: 0 }] }))).toBe(true);
    expect(() => result.find({ type: "missing" })).toThrow(/no type for/);
  });

  test("the fixture decides the globals", () => {
    const codes = (source: string, fixture: string) => checkLuau(source, { fixture }).diagnostics.map((d) => d.code);
    expect(codes("print(1)", "Fixture")).toEqual(["UnknownSymbol"]);
    expect(codes("print(1)", "BuiltinsFixture")).toEqual([]);
    expect(codes("local x: Not<nil> = 1", "NegationFixture")).toEqual([]);
  });

  test("a fixture the harness does not build leaves the snippet unchecked, and a type query names the fixture", () => {
    const result = checkLuau("local x = 1", { fixture: "MissingFixture" });
    expect(result.checked).toBe(false);
    expect(result.diagnostics).toEqual(result.syntaxDiagnostics);
    expect(() => result.typeOf("x")).toThrow(/^not implemented: the globals of the fixture MissingFixture$/);
  });

  test("a diagnostic the compiler only logs is kept with the result, not printed", () => {
    const warn = vi.spyOn(console, "warn");
    try {
      const result = checkLuau("local s = foo.bar");
      expect(result.compilerMessages).toContain("Cannot find item or path named `foo.bar`");
      expect(warn).not.toHaveBeenCalled();
    } finally {
      warn.mockRestore();
    }
  });
});

const FILE = "TypeInfer.primitives.test.cpp";
const AREA_OFF_FILE = "Other.test.cpp";
const SYNTAX_ERROR: LuauDiagnostic = { line: 0, column: 0, endLine: 0, endColumn: 1, message: "bad", code: "SyntaxError" };

function stub(overrides: Partial<LuauCheckResult> = {}): LuauCheckResult {
  return {
    syntaxDiagnostics: [],
    checked: false,
    diagnostics: [],
    typeOf: () => {
      throw new NotImplemented("typeOf");
    },
    find: () => {
      throw new NotImplemented("find");
    },
    decoratedSource: () => { throw new NotImplemented("decoratedSource"); },
    compilerMessages: [],
    ...overrides,
  };
}

function run(c: PortedCase, result: LuauCheckResult | ((source: string) => LuauCheckResult), file = FILE) {
  const skip = vi.fn();
  runPortedCase(file, c, skip, (source) => (typeof result === "function" ? result(source) : result));
  return skip;
}

describe("running a ported case", () => {
  test("a snippet with a syntax diagnostic fails its case", () => {
    const c: PortedCase = { name: "a", source: "x", expect: [] };
    expect(() => run(c, stub({ syntaxDiagnostics: [SYNTAX_ERROR] }))).toThrow(/Sparkdown did not read the snippet as Luau/);
  });

  test("a snippet recorded as unparsed skips its case while it still fails to parse", () => {
    const c: PortedCase = { name: "a", source: "x", unparsed: { defect: 875 }, expect: [{ errors: 0 }] };
    expect(run(c, stub({ syntaxDiagnostics: [SYNTAX_ERROR] }))).toHaveBeenCalledOnce();
  });

  test("a snippet recorded as unparsed fails its case once it parses, so the record goes", () => {
    const c: PortedCase = { name: "a", source: "x", unparsed: { defect: 875 }, expect: [] };
    expect(() => run(c, stub())).toThrow(/the snippet now parses cleanly, so remove its record \{"defect":875\}/);
  });

  test("a snippet Luau rejects must be rejected here too, and its case is not skipped", () => {
    vi.stubEnv("LUAU_TYPECHECK_AREAS", "all");
    const c: PortedCase = { name: "a", source: "x", malformed: "no name after the dot", expect: [{ errors: 1 }] };
    expect(() => run(c, stub())).toThrow(/Luau rejects the snippet \(no name after the dot\), but Sparkdown reports nothing/);
    expect(() => run(c, stub({ syntaxDiagnostics: [SYNTAX_ERROR] }))).toThrow(NotImplemented);
  });

  test("a skipped case still checks that its snippets parse, then skips", () => {
    const c: PortedCase = { name: "a", skip: { notApplicable: "a reason" }, source: "x", expect: [{ errors: 0 }] };
    expect(() => run(c, stub({ syntaxDiagnostics: [SYNTAX_ERROR] }))).toThrow(/did not read the snippet as Luau/);
    expect(run(c, stub())).toHaveBeenCalledOnce();
  });

  test("with its area off, a case checks that its snippets parse, then skips", () => {
    vi.stubEnv("LUAU_TYPECHECK_AREAS", "");
    const c: PortedCase = { name: "a", source: "x", expect: [{ type: "x", equals: "number" }] };
    expect(() => run(c, stub({ checked: true, syntaxDiagnostics: [SYNTAX_ERROR] }), AREA_OFF_FILE)).toThrow(/did not read the snippet as Luau/);
    expect(run(c, stub({ checked: true }), AREA_OFF_FILE)).toHaveBeenCalledOnce();
  });

  test("with its area off, a case whose fixture the harness does not build still checks its parse, then skips", () => {
    vi.stubEnv("LUAU_TYPECHECK_AREAS", "");
    const c: PortedCase = { name: "a", fixture: "IsSubtypeFixture", source: "local x = 1", expect: [{ errors: 0 }] };
    const skip = vi.fn();
    runPortedCase(AREA_OFF_FILE, c, skip);
    expect(skip).toHaveBeenCalledOnce();
  });

  test("with its area on, a case runs its assertions against the checker", () => {
    vi.stubEnv("LUAU_TYPECHECK_AREAS", "Other.test.cpp");
    const holds: PortedCase = { name: "a", source: "local x: string = 1", expect: [{ errors: 1 }, { error: 0, code: "TypeMismatch" }] };
    const wrong: PortedCase = { name: "a", source: "local x = 1", expect: [{ errors: 1 }] };
    const skip = vi.fn();
    runPortedCase("Other.test.cpp", holds, skip);
    expect(skip).not.toHaveBeenCalled();
    expect(() => runPortedCase("Other.test.cpp", wrong, vi.fn())).toThrow(/expected 1 errors/);
  });

  test("with its area on, even a case upstream asserts nothing about runs the checker", () => {
    vi.stubEnv("LUAU_TYPECHECK_AREAS", "all");
    const c: PortedCase = { name: "a", source: "local x = 1", expect: [] };
    const skip = vi.fn();
    runPortedCase(FILE, c, skip, (source, options) => {
      const result = checkLuau(source, options);
      expect(result.checked).toBe(true);
      return result;
    });
    expect(skip).not.toHaveBeenCalled();
  });

  test("a check upstream runs on the old solver only is not asserted", () => {
    vi.stubEnv("LUAU_TYPECHECK_AREAS", "all");
    const c: PortedCase = {
      name: "a",
      checks: [
        { source: "x", expect: [{ errors: 0 }] },
        { source: "y", doesNotPassNewSolver: true, expect: [{ errors: 5 }] },
      ],
    };
    expect(() => run(c, stub({ checked: true }))).not.toThrow();
  });

  test("a check that cannot apply to Sparkdown still checks that its snippet parses, and its assertions do not run", () => {
    vi.stubEnv("LUAU_TYPECHECK_AREAS", "all");
    const c: PortedCase = {
      name: "a",
      checks: [
        { source: "x", expect: [{ errors: 0 }] },
        { source: "y", notApplicable: "uses an extern type", expect: [{ errors: 5 }] },
      ],
    };
    expect(() => run(c, stub({ checked: true }))).not.toThrow();
    expect(() => run(c, (source) => stub({ checked: true, syntaxDiagnostics: source === "y" ? [SYNTAX_ERROR] : [] }))).toThrow(
      /did not read the snippet as Luau/,
    );
  });

  test("a case that sets Luau limits checks that its snippets parse, then fails as not implemented once its area is on", () => {
    const c: PortedCase = { name: "a", limits: { LuauTableTypeMaximumStringifierLength: 40 }, source: "x", expect: [{ errors: 0 }] };
    vi.stubEnv("LUAU_TYPECHECK_AREAS", "");
    expect(() => run(c, stub({ syntaxDiagnostics: [SYNTAX_ERROR] }), AREA_OFF_FILE)).toThrow(/did not read the snippet as Luau/);
    expect(run(c, stub({ checked: true }), AREA_OFF_FILE)).toHaveBeenCalledOnce();
    vi.stubEnv("LUAU_TYPECHECK_AREAS", "all");
    expect(() => run(c, stub({ checked: true }))).toThrow(
      /^not implemented: setting LuauTableTypeMaximumStringifierLength to 40, as upstream's ScopedFastInt does$/,
    );
  });

  test("each check is compiled with its mode, and its own fixture or the case's", () => {
    const seen: unknown[] = [];
    const c: PortedCase = {
      name: "a",
      fixture: "BuiltinsFixture",
      checks: [
        { source: "x", mode: "nonstrict", expect: [] },
        { source: "y", fixture: "Fixture", expect: [] },
      ],
    };
    runPortedCase(FILE, c, vi.fn(), (source, options) => {
      seen.push([source, options]);
      return stub({ checked: true });
    });
    expect(seen).toEqual([
      ["x", { mode: "nonstrict", fixture: "BuiltinsFixture" }],
      ["y", { mode: undefined, fixture: "Fixture" }],
    ]);
  });
});

function diagnostic(code: string, message = code, data?: Record<string, unknown>): LuauDiagnostic {
  return { line: 2, column: 4, endLine: 2, endColumn: 9, message, code, ...(data ? { data } : {}) };
}

function checkedType(printed: string, more: Partial<CheckedType> = {}): CheckedType {
  const self: CheckedType = {
    print: (options) => (options?.exhaustive ? `exhaustive ${printed}` : printed),
    kind: "PrimitiveType",
    is: (other) => other === self,
    subtypeOf: () => { throw new NotImplemented("subtypeOf"); },
    ...more,
  };
  return self;
}

function assertOn(result: Partial<LuauCheckResult>, expectations: PortedCheck["expect"], more: Partial<PortedCheck> = {}) {
  return () => runAssertions(stub({ checked: true, ...result }), { source: "", expect: expectations, ...more });
}

describe("assertions", () => {
  const two = { diagnostics: [diagnostic("TypeMismatch", "first", { wantedType: "number" }), diagnostic("UnknownSymbol", "second")] };

  test("subtyping compares both selectors in the requested direction, including false", () => {
    const b = checkedType("b");
    const subtypeOf = vi.fn((other: CheckedType) => other === b);
    const a = checkedType("a", { subtypeOf });
    const find: LuauCheckResult["find"] = (s) => "type" in s && s.type === "a" ? a : b;
    expect(assertOn({ find }, [{ type: "a", subtypeOf: { type: "b" }, isSubtype: true }])).not.toThrow();
    expect(subtypeOf).toHaveBeenCalledWith(b);
    expect(assertOn({ find }, [{ type: "a", subtypeOf: { type: "a" }, isSubtype: false }])).not.toThrow();
    expect(assertOn({ find }, [{ type: "a", subtypeOf: { type: "b" }, isSubtype: false }])).toThrow();
  });

  test("a module return pack can be printed or selected through its first result", () => {
    const selectors: unknown[] = [];
    const find: LuauCheckResult["find"] = (s) => {
      selectors.push(s);
      return checkedType(s.path ? "number" : "number, string");
    };
    expect(assertOn({ find }, [
      { moduleReturn: true, equals: "number, string" },
      { moduleReturn: true, path: [{ result: 0 }, { property: "a" }], equals: "number" },
    ])).not.toThrow();
    expect(selectors).toEqual([{ moduleReturn: true }, { moduleReturn: true, path: [{ result: 0 }, { property: "a" }] }]);
    expect(assertOn({ find }, [{ moduleReturn: true, equals: "string" }])).toThrow();
  });

  test("decorated source is compared exactly, including whitespace", () => {
    const decoratedSource = vi.fn(() => "\n local a:number=1\n");
    expect(assertOn({ decoratedSource }, [{ decoratedSource: "\n local a:number=1\n" }])).not.toThrow();
    expect(decoratedSource).toHaveBeenCalledOnce();
    expect(assertOn({ decoratedSource }, [{ decoratedSource: "local a:number=1" }])).toThrow();
  });

  test("every error's beginning line is checked without assuming an error count", () => {
    expect(assertOn(two, [{ everyError: { line: 2 } }])).not.toThrow();
    expect(assertOn({ diagnostics: [] }, [{ everyError: { line: 2 } }])).not.toThrow();
    expect(assertOn({ diagnostics: [...two.diagnostics, { ...diagnostic("TypeMismatch"), line: 3 }] }, [{ everyError: { line: 2 } }])).toThrow();
    expect(assertOn({ diagnostics: [{ ...diagnostic("TypeAnnotationRequired"), line: 3 }, ...two.diagnostics] }, [{ everyError: { line: 2 } }], { ignoreMissingAnnotations: true })).not.toThrow();
  });

  test("an error count, or some errors", () => {
    expect(assertOn(two, [{ errors: 2 }, { errors: "some" }])).not.toThrow();
    expect(assertOn(two, [{ errors: 1 }])).toThrow(/expected 1 errors/);
    expect(assertOn({ diagnostics: [] }, [{ errors: "some" }])).toThrow(/expected errors/);
  });

  test("an error's kind, message, location, line and fields", () => {
    expect(
      assertOn(two, [
        { error: 0, code: "TypeMismatch", message: "first", location: [2, 4, 2, 9], line: 2, fields: { wantedType: "number" } },
        { error: 1, message: { oneOf: ["other", "second"] } },
      ]),
    ).not.toThrow();
    expect(assertOn(two, [{ error: 0, code: "UnknownSymbol" }])).toThrow();
    expect(assertOn(two, [{ error: 0, message: "second" }])).toThrow();
    expect(assertOn(two, [{ error: 1, message: { oneOf: ["first"] } }])).toThrow();
    expect(assertOn(two, [{ error: 0, location: [2, 4, 2, 8] }])).toThrow();
    expect(assertOn(two, [{ error: 0, line: 3 }])).toThrow();
    expect(assertOn(two, [{ error: 0, fields: { wantedType: "string" } }])).toThrow();
    expect(assertOn(two, [{ error: 2 }])).toThrow(/expected an error at index 2/);
  });

  test("an error of a kind somewhere, or none", () => {
    expect(assertOn(two, [{ anyError: "UnknownSymbol" }, { noError: "SyntaxError" }])).not.toThrow();
    expect(assertOn(two, [{ anyError: "SyntaxError" }])).toThrow();
    expect(assertOn(two, [{ noError: "TypeMismatch" }])).toThrow();
  });

  test("missing-annotation errors are dropped before counting and indexing when upstream ignores them", () => {
    const result = { diagnostics: [diagnostic("TypeAnnotationRequired"), diagnostic("TypeMismatch")] };
    expect(assertOn(result, [{ errors: 1 }, { error: 0, code: "TypeMismatch" }], { ignoreMissingAnnotations: true })).not.toThrow();
    expect(assertOn(result, [{ errors: 1 }])).toThrow();
  });

  test("a type's printed text with its options, its class, its identity, its results, its type parameters and its properties", () => {
    const number = checkedType("number");
    const alias = checkedType("{ [number]: T }", { kind: "TableType", typeParameterCount: 1, propertyCount: 0 });
    const fn = checkedType("() -> number", { kind: "FunctionType", results: [number] });
    const selected: unknown[] = [];
    const find: LuauCheckResult["find"] = (selector) => {
      selected.push(selector);
      if ("alias" in selector) return alias;
      if ("typeAt" in selector) return number;
      return "type" in selector && selector.type === "f" ? fn : number;
    };
    expect(
      assertOn({ find }, [
        { type: "x", equals: "number", kind: "PrimitiveType" },
        { type: "x", options: { exhaustive: true }, equals: "exhaustive number" },
        { type: "x", sameAs: { typeAt: [1, 2] } },
        { type: "f", results: ["number"] },
        { alias: "Array", path: [{ indexer: "result" }], typeParameters: 1 },
        { alias: "Array", properties: 0 },
      ]),
    ).not.toThrow();
    expect(selected).toEqual([
      { type: "x" },
      { type: "x" },
      { type: "x" },
      { typeAt: [1, 2] },
      { type: "f" },
      { alias: "Array", path: [{ indexer: "result" }] },
      { alias: "Array" },
    ]);
    expect(assertOn({ find }, [{ type: "x", equals: "string" }])).toThrow();
    expect(assertOn({ find }, [{ type: "x", kind: "TableType" }])).toThrow();
    expect(assertOn({ find }, [{ type: "x", sameAs: { alias: "Array" } }])).toThrow(/same type as/);
    expect(assertOn({ find }, [{ type: "f", results: ["string"] }])).toThrow();
    expect(assertOn({ find }, [{ alias: "Array", typeParameters: 2 }])).toThrow();
    expect(assertOn({ find }, [{ alias: "Array", properties: 1 }])).toThrow();
  });
});

describe("the area switch", () => {
  test("an area is on when the environment names it, or names all", () => {
    expect(areaIsChecked("Nowhere.test.cpp", {})).toBe(false);
    expect(areaIsChecked("Nowhere.test.cpp", { LUAU_TYPECHECK_AREAS: "all" })).toBe(true);
    expect(areaIsChecked("Nowhere.test.cpp", { LUAU_TYPECHECK_AREAS: "A.test.cpp, Nowhere.test.cpp" })).toBe(true);
    expect(areaIsChecked("Nowhere.test.cpp", { LUAU_TYPECHECK_AREAS: "A.test.cpp" })).toBe(false);
  });

  test("an area runs on Luau's own checker, on the TypeScript checker, or on both", () => {
    const official = { check: checkOfficialLuau, label: "" };
    const typescript = { check: checkLuau, label: " (TypeScript checker)" };
    expect(checkersOf("Nowhere.test.cpp", {})).toEqual([{ check: checkLuau, label: "" }]);
    expect(checkersOf("Nowhere.test.cpp", { LUAU_OFFICIAL_AREAS: "Nowhere.test.cpp" })).toEqual([official]);
    expect(checkersOf("Nowhere.test.cpp", { LUAU_OFFICIAL_AREAS: "all", LUAU_TYPECHECK_AREAS: "all" })).toEqual([official, typescript]);
    expect(checkersOf(CHECKED_AREAS[0]!, { LUAU_OFFICIAL_AREAS: "all" })).toEqual([official, typescript]);
  });
});

const MANIFEST: Manifest = {
  pin: "0".repeat(40),
  errorKinds: ["TypeMismatch", "SyntaxError"],
  files: {
    "X.test.cpp": [
      { name: "a", fixture: "Fixture" },
      { name: "b", fixture: "BuiltinsFixture", doesNotPassNewSolver: true },
      { name: "c" },
      { name: "d", fixture: "Fixture", doesNotPassNewSolver: "partly" },
      { name: "e", fixture: "Fixture", disabledUpstream: "#if 0" },
    ],
    "Y.test.cpp": [{ name: "same" }, { name: "same" }],
  },
};

const FAITHFUL: PortedCase[] = [
  { name: "a", fixture: "Fixture", source: "local x = 1", expect: [{ errors: 0 }] },
  { name: "b", fixture: "BuiltinsFixture", skip: { newSolver: NEW_SOLVER_GUARD_REASON }, source: "local y = 2", expect: [] },
  { name: "c", checks: [{ fixture: "BuiltinsFixture", source: "local z = 3", expect: [] }] },
  {
    name: "d",
    fixture: "Fixture",
    checks: [
      { source: "local p = 1", expect: [] },
      { source: "local q = 2", doesNotPassNewSolver: true, expect: [] },
    ],
  },
  { name: "e", fixture: "Fixture", skip: { disabledUpstream: true }, source: "local r = 1", expect: [] },
];

function withCase(index: number, replacement: PortedCase): PortedCase[] {
  return FAITHFUL.map((c, i) => (i === index ? replacement : c));
}

describe("checking a port against the manifest", () => {
  test("new assertion shapes and the subtype selector are validated", () => {
    const problems = (expectations: PortedCheck["expect"]) => portProblems("X.test.cpp", withCase(0, { ...FAITHFUL[0]!, expect: expectations } as PortedCase), MANIFEST);
    expect(problems([
      { type: "a", subtypeOf: { type: "b" }, isSubtype: false },
      { moduleReturn: true, equals: "number" },
      { decoratedSource: "" },
      { everyError: { line: 0 } },
    ])).toEqual([]);
    const malformed = [
      { type: "a", subtypeOf: { type: "b" } },
      { type: "a", isSubtype: false },
      { moduleReturn: false, equals: "number" },
      { decoratedSource: 42 },
      { everyError: { line: -1 } },
      { everyError: { line: 1, column: 2 } },
      { type: "a", subtypeOf: { type: "b", alias: "B" }, isSubtype: true },
      { type: "a", subtypeOf: null, isSubtype: true },
      { type: "a", subtypeOf: { type: "b", equals: "number" }, isSubtype: true },
    ] as unknown as PortedCheck["expect"];
    expect(problems(malformed)).toHaveLength(9);
  });
  test("the fields for native state are validated", () => {
    const problems = (fields: object) => portProblems("X.test.cpp", withCase(0, { ...FAITHFUL[0]!, ...fields } as PortedCase), MANIFEST);
    for (const good of [
      { setup: ["cyclicUnion", "readWriteExternTypes"] },
      { module: "game/A", moduleSources: { "game/B": "return 1" }, sourceTypes: { "game/A": "script", "game/B": "module" } },
      { flags: { LuauSomeFlag: true }, frontendFirst: true },
      { expect: [{ error: { at: [0, 6] }, code: "TypeMismatch" }] },
      { expect: [{ globalAlias: "BadCyclicUnion", kind: "UnionType" }] },
    ])
      expect(problems(good)).toEqual([]);
    for (const [bad, problem] of [
      [{ setup: ["cyclicUnions"] }, /setup must list .*, cyclicUnion, /],
      [{ setup: [] }, /setup must list/],
      [{ setup: "cyclicUnion" }, /setup must list/],
      [{ sourceTypes: { "game/Other": "script" } }, /sourceTypes must give the check's modules one of/],
      [{ sourceTypes: { MainModule: "text" } }, /sourceTypes must give the check's modules one of/],
      [
        { moduleSources: Object.defineProperty({}, "game/B", { value: "return 1" }), sourceTypes: { "game/B": "module" } },
        /sourceTypes must give the check's modules one of/,
      ],
      [{ frontendFirst: true }, /frontendFirst must be true and needs flags or limits/],
      [{ expect: [{ error: { at: [0] }, code: "TypeMismatch" }] }, /assertion 0/],
      [{ expect: [{ globalAlias: "", kind: "UnionType" }] }, /globalAlias must be a nonempty string/],
    ] as const)
      expect(problems(bad)).toEqual([expect.stringMatching(problem)]);
  });

  test("a module that only resolves when another check shares its fixture is named", () => {
    const checks = [
      { module: "game/A", source: "return 1", expect: [] },
      { module: "game/B", source: "local a = require(game.A)", expect: [{ errors: 0 }] },
    ];
    const problems = (fields: object) => portProblems("X.test.cpp", withCase(0, { name: "a", fixture: "Fixture", checks, ...fields } as PortedCase), MANIFEST);
    expect(problems({})).toHaveLength(1);
    expect(problems({ shareFixture: true })).toEqual([]);
  });

  test("a faithful port has no problems", () => {
    expect(portProblems("X.test.cpp", FAITHFUL, MANIFEST)).toEqual([]);
  });

  test("an upstream file the manifest does not list is named", () => {
    expect(portProblems("Z.test.cpp", [], MANIFEST)).toEqual(["Z.test.cpp is not in upstream/typecheck-cases.json"]);
  });

  test("a missing case, a case upstream lacks, and cases out of order are each named", () => {
    expect(portProblems("X.test.cpp", FAITHFUL.slice(1), MANIFEST)).toContain("missing upstream cases: a");
    expect(portProblems("X.test.cpp", [...FAITHFUL, { name: "f", source: "", expect: [] }], MANIFEST)).toContain(
      "cases not in X.test.cpp upstream: f",
    );
    expect(portProblems("X.test.cpp", [FAITHFUL[1]!, FAITHFUL[0]!, ...FAITHFUL.slice(2)], MANIFEST)).toContain(
      "the cases are not in upstream order, or a repeated name is ported a different number of times",
    );
  });

  test("a name upstream repeats must be ported as many times", () => {
    const once: PortedCase[] = [{ name: "same", source: "", expect: [] }];
    expect(portProblems("Y.test.cpp", once, MANIFEST)).toEqual([
      "the cases are not in upstream order, or a repeated name is ported a different number of times",
    ]);
    expect(portProblems("Y.test.cpp", [...once, ...once], MANIFEST)).toEqual([]);
  });

  test("a fixture that differs from upstream is named", () => {
    expect(portProblems("X.test.cpp", withCase(0, { ...FAITHFUL[0]!, fixture: "BuiltinsFixture" } as PortedCase), MANIFEST)).toEqual([
      "case a has fixture BuiltinsFixture, upstream Fixture",
    ]);
  });

  test("the new-solver guard must match upstream, both ways", () => {
    expect(portProblems("X.test.cpp", withCase(1, { name: "b", fixture: "BuiltinsFixture", source: "", expect: [] }), MANIFEST)).toEqual([
      "case b is under DOES_NOT_PASS_NEW_SOLVER_GUARD upstream; skip it with { newSolver: NEW_SOLVER_GUARD_REASON }",
    ]);
    expect(
      portProblems("X.test.cpp", withCase(0, { ...FAITHFUL[0]!, skip: { newSolver: NEW_SOLVER_GUARD_REASON } } as PortedCase), MANIFEST),
    ).toEqual(["case a is skipped with the new-solver guard's reason, but upstream has no guard over the whole case"]);
  });

  test("a case upstream guards in part must mark those checks, both ways", () => {
    expect(
      portProblems("X.test.cpp", withCase(3, { name: "d", fixture: "Fixture", source: "", expect: [] }), MANIFEST),
    ).toEqual(["case d guards some of its checks upstream; mark those checks doesNotPassNewSolver"]);
    expect(
      portProblems("X.test.cpp", withCase(0, { ...FAITHFUL[0]!, doesNotPassNewSolver: true } as PortedCase), MANIFEST),
    ).toEqual(["case a marks a check doesNotPassNewSolver, but upstream guards no block within the case"]);
  });

  test("a case disabled upstream must be skipped as such, both ways", () => {
    expect(portProblems("X.test.cpp", withCase(4, { name: "e", fixture: "Fixture", source: "", expect: [] }), MANIFEST)).toEqual([
      "case e is disabled upstream (#if 0); skip it with { disabledUpstream: true }",
    ]);
    expect(
      portProblems("X.test.cpp", withCase(0, { ...FAITHFUL[0]!, skip: { disabledUpstream: true } } as PortedCase), MANIFEST),
    ).toEqual(["case a is skipped as disabled upstream, but upstream compiles it"]);
  });

  test("a case needs a check or a skip, and a skip needs its reason", () => {
    expect(portProblems("X.test.cpp", withCase(0, { name: "a", fixture: "Fixture", checks: [] }), MANIFEST)).toEqual([
      "case a has no checks and no skip",
    ]);
    expect(
      portProblems("X.test.cpp", withCase(0, { ...FAITHFUL[0]!, skip: { notApplicable: "" } } as PortedCase), MANIFEST),
    ).toEqual(["case a has an empty not-applicable reason"]);
    expect(
      portProblems("X.test.cpp", withCase(0, { ...FAITHFUL[0]!, limits: { LuauRecursionLimit: 1.5 } } as PortedCase), MANIFEST),
    ).toEqual(["case a sets the limit LuauRecursionLimit to 1.5, which is not an integer"]);
  });

  test("each assertion is checked for its shape and for the names it uses", () => {
    const assertions = [
      { errors: 0, line: 1 },
      { error: 0, code: "TypeMissmatch" },
      { anyError: "Nope" },
      { noError: "Nope" },
      { type: "x", kind: "FunctionTyp" },
      { type: "x", alias: "y" },
      { type: "x", path: [{ field: "a" }] },
      { type: "x", options: { exhaustiv: true }, equals: "number" },
      { type: "x", options: { exhaustive: true } },
      { type: "x", sameAs: {} },
    ] as unknown as PortedCheck["expect"];
    expect(portProblems("X.test.cpp", withCase(0, { name: "a", fixture: "Fixture", source: "", expect: assertions }), MANIFEST)).toEqual([
      "case a assertion 0 has keys line that a errors assertion does not take",
      "case a assertion 1 names TypeMissmatch, which is not a Luau error kind",
      "case a assertion 2 names Nope, which is not a Luau error kind",
      "case a assertion 3 names Nope, which is not a Luau error kind",
      "case a assertion 4 names FunctionTyp, which is not a Luau type class",
      "case a assertion 5 names 2 of type, alias, typeAt and moduleReturn; it needs exactly one",
      'case a assertion 6 has a path step {"field":"a"} that is not one of property, argument, result, indexer, typeParameter, generic, genericPack, instantiatedTypeParameter, instantiatedTypePackParameter, parent, metatable, table',
      "case a assertion 7 has toString options exhaustiv that Luau does not have",
      "case a assertion 8 has toString options but nothing printed to compare",
      "case a assertion 9 sameAs names 0 of type, alias, typeAt and moduleReturn; it needs exactly one",
    ]);
  });

  test("each check is checked for how its parse is recorded", () => {
    const checks = [
      { source: "", unparsed: { defect: 0 }, expect: [] },
      { source: "", unparsed: { divergence: "Not a section" }, expect: [] },
      { source: "", unparsed: { divergence: "A malformed type annotation is reported only where its type cannot begin" }, expect: [] },
      { source: "", unparsed: { divergence: "`\"...\"` interpolates; `'...'` does not" }, expect: [] },
      { source: "", module: "", expect: [] },
      { source: "", malformed: "", expect: [] },
      { source: "", malformed: "a reason", unparsed: { defect: 875 }, expect: [] },
      { source: "", malformed: "a reason", expect: [] },
      { source: "", notApplicable: "", expect: [] },
    ] as PortedCheck[];
    expect(portProblems("X.test.cpp", withCase(0, { name: "a", fixture: "Fixture", checks }), MANIFEST)).toEqual([
      "case a check 0 records an unparsed defect that is not an issue number",
      'case a check 1 names a divergence "Not a section" that is not a heading in DIVERGENCES.md',
      "case a check 4 has an empty module name",
      "case a check 5 has an empty malformed reason",
      "case a check 6 is recorded as both malformed and unparsed",
      "case a check 8 has an empty not-applicable reason",
    ]);
  });
});

describe("the manifest and the ported files", () => {
  const manifest = loadManifest();

  test("the manifest pins a commit and lists every type-checker file, each with its cases", () => {
    expect(manifest.pin).toMatch(/^[0-9a-f]{40}$/);
    expect(Object.keys(manifest.files)).toEqual(TYPECHECK_TEST_FILES);
    for (const cases of Object.values(manifest.files)) {
      expect(cases.length).toBeGreaterThan(0);
      for (const c of cases) expect(c.name).toMatch(/\S/);
    }
    expect(manifest.errorKinds).toEqual(expect.arrayContaining(["SyntaxError", "TypeMismatch", "TypeAnnotationRequired"]));
  });

  test("every ported file is named after an upstream file in the manifest", () => {
    const here = join(dirname(fileURLToPath(import.meta.url)), "typecheck");
    const ports = readdirSync(here).filter((f) => f.endsWith(".test.ts"));
    expect(ports.length).toBeGreaterThan(0);
    for (const port of ports) expect(Object.keys(manifest.files)).toContain(port.replace(/\.ts$/, ".cpp"));
  });
});
