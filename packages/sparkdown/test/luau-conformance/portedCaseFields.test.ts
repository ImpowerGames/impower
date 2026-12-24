import { afterEach, describe, expect, test, vi } from "vitest";
import { OFFICIAL_CASES } from "./officialCases";
import {
  checkOfficialLuau,
  checkWithOfficialLuau,
  closeOfficialSession,
  type OfficialType,
} from "./officialCheck";
import {
  caseProblems,
  loadManifest,
  needsOfficial,
  runPortedCase,
  type Assertion,
  type PortedCase,
} from "./typecheck/portedCases";
import {
  checkLuau,
  NotImplemented,
  type CheckLuauOptions,
} from "./typecheckTestHarness";

afterEach(() => {
  closeOfficialSession();
  vi.unstubAllEnvs();
});

const FILE = "synthetic";
const upstream = (name: string): PortedCase =>
  Object.values(OFFICIAL_CASES)
    .flat()
    .find((c) => c.name === name)!;
const having = (c: PortedCase, fields: object): PortedCase =>
  ({ ...c, ...fields }) as PortedCase;
const expecting = (name: string, ...expect: Assertion[]) =>
  having(upstream(name), { expect });
const checking = (source: string, ...expect: Assertion[]): PortedCase => ({
  name: "check",
  fixture: "Fixture",
  source,
  expect,
});
const loading = (load: string, ...expect: Assertion[]): PortedCase => ({
  name: "load",
  fixture: "Fixture",
  load,
  expect,
});
const problems = (c: PortedCase) => caseProblems(c, loadManifest());

function run(c: PortedCase, check: typeof checkLuau = checkOfficialLuau) {
  vi.stubEnv(
    check === checkOfficialLuau ? "LUAU_OFFICIAL_AREAS" : "LUAU_TYPECHECK_AREAS",
    FILE,
  );
  const skip = vi.fn();
  runPortedCase(FILE, c, skip, check);
  return skip;
}

const EXTERN_TYPES = `
    declare extern type Animal with
        name: string
    end
    declare extern type Dog extends Animal with
        read tag: string
    end
    declare foo: number
    declare box: { [string]: number }
`;
const METATABLE = `
    local mt = { __index = { a = 1 } }
    local t = setmetatable({ b = 2 }, mt)
`;
const TWO_UPPER_BOUNDS = `
    local function f(a)
        if math.random() > 0.5 then
            math.abs(a)
        else
            string.len(a)
        end
    end
`;
const NESTED_FUNCTIONS = `local f = ${"function() return ".repeat(60)}1${" end".repeat(60)}`;
const ANNOTATED = `
    type alias = typeof("hello")
    local f = function(a: alias) end
`;

describe("a field reads what Luau answers, so a wrong expectation fails", () => {
  const DOCUMENTED = "definitions_documentation_symbols";
  const RECURSIVE =
    "definitions_symbols_are_generated_for_recursively_referenced_types";
  const method = (definition: object): Assertion => ({
    globalAlias: "MyClass",
    path: [{ property: "myMethod" }],
    definition,
  });
  const loaded: Assertion = { loaded: true };
  const refused: Assertion = { loaded: false };

  test.each<[string, PortedCase, RegExp]>([
    [
      "a binding's documentation",
      expecting(DOCUMENTED, loaded, {
        global: "x",
        bindingDocumentation: "@test/global/y",
      }),
      /the binding's documentation symbol/,
    ],
    [
      "a type's documentation",
      expecting(DOCUMENTED, loaded, {
        globalAlias: "Foo",
        documentation: "@test/globaltype/Bar",
      }),
      /the type's documentation symbol/,
    ],
    [
      "documentation where there should be none",
      expecting(DOCUMENTED, loaded, { globalAlias: "Foo", documentation: null }),
      /the type's documentation symbol/,
    ],
    [
      "documentation on a persistent type",
      expecting("documentation_symbols_dont_attach_to_persistent_types", loaded, {
        globalAlias: "Evil",
        documentation: "@test/globaltype/Evil",
      }),
      /the type's documentation symbol/,
    ],
    [
      "a property's documentation",
      expecting(DOCUMENTED, loaded, {
        globalAlias: "Bar",
        propertyDocumentation: { prop: "@test/globaltype/Bar" },
      }),
      /the documentation symbol of property prop/,
    ],
    [
      "the documentation of a property the type lacks",
      expecting(DOCUMENTED, loaded, {
        globalAlias: "Bar",
        propertyDocumentation: { nope: null },
      }),
      /nope/,
    ],
    [
      "a function's location",
      expecting(RECURSIVE, loaded, method({ location: [2, 12, 2, 34] })),
      /where the type is defined/,
    ],
    [
      "a function's name location",
      expecting(RECURSIVE, loaded, method({ nameLocation: [2, 12, 2, 29] })),
      /where the type is defined/,
    ],
    [
      "a vararg the function lacks",
      expecting(RECURSIVE, loaded, method({ varargLocation: [2, 12, 2, 29] })),
      /where the type is defined/,
    ],
    [
      "a function's module",
      expecting(RECURSIVE, loaded, method({ module: "@other" })),
      /where the type is defined/,
    ],
    [
      "an extern type's module",
      expecting("definition_file_has_source_module_name_set", loaded, {
        globalAlias: "Foo",
        definition: { module: "@other" },
      }),
      /where the type is defined/,
    ],
    [
      "a source module's name",
      expecting("definition_file_has_source_module_name_set", {
        loaded: true,
        sourceModule: { name: "@other" },
      }),
      /@other/,
    ],
    [
      "a load that fails",
      expecting("no_cyclic_defined_extern_types", loaded),
      /definitions loaded/,
    ],
    [
      "a load that succeeds",
      loading("declare foo: number", refused),
      /definitions loaded/,
    ],
    [
      "a load refused only because it did not parse",
      loading("declare foo", refused, { global: "foo", absent: true }),
      /the definitions' parse errors/,
    ],
    [
      "a parse error's message",
      expecting("class_definition_malformed_string", {
        loaded: false,
        parseErrors: ["String literal contains malformed escape sequence"],
      }),
      /the definitions' parse errors/,
    ],
    [
      "a check error taken for a parse error",
      expecting("class_definitions_cannot_extend_non_class", {
        loaded: false,
        parseErrors: 1,
      }),
      /the definitions' parse errors/,
    ],
    [
      "a check error's kind",
      expecting("class_definitions_cannot_extend_non_class", refused, {
        error: 0,
        code: "TypeMismatch",
      }),
      /GenericError/,
    ],
    [
      "check errors of definitions that did not parse",
      loading("declare foo", { ...refused, parseErrors: 1 }, { errors: 0 }),
      /did not parse, so Luau never checked them/,
    ],
    [
      "a global that is there",
      loading("declare foo: number", loaded, { global: "foo", absent: true }),
      /expected no type for {"global":"foo"}/,
    ],
    [
      "a property that is there",
      checking("local t = { a = 1 }", {
        type: "t",
        path: [{ property: "a" }],
        absent: true,
      }),
      /expected no type for/,
    ],
    [
      "a property that is there only to write",
      loading("declare box: { write a: number }", loaded, {
        global: "box",
        path: [{ property: "a" }],
        absent: true,
      }),
      /expected no type for .*writeProperty/,
    ],
    [
      "no documentation on a type pack",
      checking("return 1", { moduleReturn: true, documentation: null }),
      /a type pack has no documentation/,
    ],
    [
      "a missing module",
      checking("local n = 1", { type: "n", module: "game/Nope", absent: true }),
      /no checked module game\/Nope/,
    ],
    [
      "an error of the same kind at another position",
      expecting("interesting_checked_functions", {
        error: { at: [2, 12] },
        code: "CheckedFunctionCallError",
        fields: { checkedFunctionName: "mixedArgs" },
      }),
      /to match object/,
    ],
    [
      "an error where none begins",
      expecting("interesting_checked_functions", {
        error: { at: [2, 13] },
        code: "CheckedFunctionCallError",
      }),
      /expected an error at 2:13/,
    ],
    [
      "an indexer that is there",
      checking("local t: { [string]: string } = {}", {
        type: "t",
        path: [{ indexer: "key" }],
        absent: true,
      }),
      /expected no type for/,
    ],
    [
      "a property absent from a type that has none",
      checking("local a, n = 1, 2", {
        type: "n",
        path: [{ property: "a" }],
        absent: true,
      }),
      /absent only from a table or an extern type/,
    ],
    [
      "a property absent from a binding that is not there",
      checking("local a = 1", {
        type: "missing",
        path: [{ property: "a" }],
        absent: true,
      }),
      /no type for {"type":"missing"/,
    ],
    [
      "a bound the module's arena exceeds",
      having(
        upstream("inferring_hundreds_of_self_calls_should_not_suffocate_memory"),
        { source: `("foo")${":lower()".repeat(60)}` },
      ),
      /types in the module's arena/,
    ],
    [
      "a bound the module's interface arena exceeds",
      checking("return { a = { b = 1 } }", { interfaceTypes: { atMost: 1 } }),
      /types in the module's interface arena/,
    ],
    [
      "a bound on an interface that holds nothing",
      checking("local n = 1", { interfaceTypes: { atMost: 13 } }),
      /the module kept no interface types/,
    ],
    [
      "the interface arena of a type only the module sees",
      checking("local t = { a = 1 }", { type: "t", arena: "interface" }),
      /the arena that holds the type/,
    ],
    [
      "the interface arena of a builtin type",
      checking("local n = 1", { type: "n", arena: "interface" }),
      /the arena that holds the type/,
    ],
    [
      "the interface arena of another module",
      having(
        checking("return require(game.A)", {
          moduleReturn: true,
          path: [{ result: 0 }],
          arena: "interface",
        }),
        {
          fixture: "BuiltinsFixture",
          module: "game/B",
          moduleSources: { "game/A": "return { a = 1 }" },
        },
      ),
      /the arena that holds the type/,
    ],
    [
      "another number of upper bound contributors",
      having(
        checking(TWO_UPPER_BOUNDS, {
          type: "f",
          path: [{ argument: 0 }],
          upperBoundContributors: 1,
        }),
        { fixture: "BuiltinsFixture" },
      ),
      /the contributors to the type's upper bound/,
    ],
    [
      "the upper bound contributors of a type Luau recorded none for",
      checking("local n = 1", { type: "n", upperBoundContributors: 1 }),
      /recorded no upper bound contributors for this type/,
    ],
    [
      "the upper bound contributors of a type pack",
      checking("return 1", { moduleReturn: true, upperBoundContributors: 1 }),
      /a type is needed here, not a type pack/,
    ],
    [
      "another number of calls of the print hook",
      having(checking("local a: _luau_print<number>", { printCalls: 2 }), {
        flags: { DebugLuauMagicTypes: true },
      }),
      /calls of Luau's print hook during the check/,
    ],
    [
      "a call of the print hook in a check that makes none",
      checking("local n = 1", { printCalls: 1 }),
      /calls of Luau's print hook during the check/,
    ],
    [
      "another type for an argument's annotation",
      checking(ANNOTATED, {
        argumentAnnotationAt: [2, 14],
        sameAs: { builtin: "number" },
      }),
      /same type as {"builtin":"number"}/,
    ],
    [
      "the argument's annotation where no function is",
      checking(ANNOTATED, {
        argumentAnnotationAt: [1, 16],
        kind: "PrimitiveType",
      }),
      /the node at this position is not a function/,
    ],
    [
      "the argument's annotation of a function with two",
      checking("local f = function(a: number, b: number) end", {
        argumentAnnotationAt: [0, 12],
        kind: "PrimitiveType",
      }),
      /has 2 arguments, not one/,
    ],
    [
      "the annotation of an argument without one",
      checking("local f = function(a) end", {
        argumentAnnotationAt: [0, 12],
        kind: "PrimitiveType",
      }),
      /the function's argument has no annotation/,
    ],
    [
      "the arena of a type pack",
      checking("return 1", { moduleReturn: true, arena: "interface" }),
      /a type pack has no arena/,
    ],
    [
      "a table's state",
      expecting("builtin_tables_sealed", { type: "b", tableState: "Unsealed" }),
      /the table's state/,
    ],
    [
      "the state of a type that is no table",
      checking("local n = 1", { type: "n", tableState: "Sealed" }),
      /the table's state/,
    ],
    [
      "a mismatch the wrong way round",
      expecting("string_format_report_all_type_errors_at_correct_positions", {
        error: 0,
        mismatch: {
          wanted: { builtin: "number" },
          given: { builtin: "string" },
        },
      }),
      /is the mismatch/,
    ],
    [
      "an error that is no mismatch",
      checking("local x = missing", {
        error: 0,
        mismatch: {
          wanted: { builtin: "number" },
          given: { builtin: "string" },
        },
      }),
      /is the mismatch/,
    ],
    [
      "the level of a type that has none",
      having(checking("local x = foo", { global: "foo", levelUnchanged: true }), {
        definitions: ["declare foo: number"],
      }),
      /no level before the check/,
    ],
    [
      "an internal error that does not happen",
      having(upstream("non_testable_type_throws_ice"), {
        source: "os.time()",
      }),
      /finished the check instead of stopping/,
    ],
    [
      "another internal error",
      having(upstream("non_testable_type_throws_ice"), {
        internalError: "_luau_ice encountered",
      }),
      /to be 'internal-error: _luau_ice encountered'/,
    ],
    [
      "another number of calls of the internal-error handler",
      having(upstream("non_testable_type_throws_ice"), {
        internalErrorCalls: 2,
      }),
      /calls of the frontend's internal-error handler: expected 1 to be 2/,
    ],
    [
      "a call of the handler for an internal error Luau throws past it",
      having(checking(NESTED_FUNCTIONS), {
        limits: { LuauVisitRecursionLimit: 12 },
        internalError:
          "Internal recursion counter limit exceeded in ReferenceCountInitializer",
        internalErrorCalls: 1,
      }),
      /calls of the frontend's internal-error handler: expected [+]0 to be 1/,
    ],
    [
      "an extern type's parent",
      loading(EXTERN_TYPES, loaded, {
        globalAlias: "Dog",
        path: [{ parent: true }],
        sameAs: { globalAlias: "Dog" },
      }),
      /same type as {"globalAlias":"Dog"}/,
    ],
    [
      "a metatable",
      having(
        checking(METATABLE, {
          type: "t",
          path: [{ metatable: true }],
          sameAs: { type: "t" },
        }),
        { fixture: "BuiltinsFixture" },
      ),
      /same type as {"type":"t"}/,
    ],
  ])("%s", (_what, c, message) => {
    expect(problems(c)).toEqual([]);
    expect(() => run(c)).toThrow(message);
  });

  test("a level that changed during the check", () => {
    const c = upstream("no_persistent_typelevel_change");
    const withLevel =
      (level?: [number, number]) =>
      (source: string, options?: CheckLuauOptions) => {
        const result = checkWithOfficialLuau(source, options);
        const before = result.selectedBefore as OfficialType[];
        return {
          ...result,
          selectedBefore: before.map((type) => ({
            ...type,
            official: { ...type.official, ...(level ? { level } : {}) },
            refresh: () => type.refresh(),
          })),
        };
      };
    run(c, withLevel());
    expect(() => run(c, withLevel([9, 9]))).toThrow(
      /the level the same type had before the check/,
    );
  });
});

test("an arena is the one of the module the selector names", () => {
  const inA = (selector: object): PortedCase =>
    having(
      checking("return require(game.A)", {
        module: "game/A",
        arena: "interface",
        ...selector,
      } as Assertion),
      {
        fixture: "BuiltinsFixture",
        module: "game/B",
        moduleSources: { "game/A": "local t = { a = 1 } return t" },
      },
    );
  expect(run(inA({ moduleReturn: true, path: [{ result: 0 }] }))).not.toHaveBeenCalled();
  expect(() => run(inA({ type: "t" }))).toThrow(/the arena that holds the type/);
});

test("the first of several errors at a position is taken", () => {
  const twice =
    (source: string, options?: CheckLuauOptions) => {
      const result = checkWithOfficialLuau(source, options);
      const [first] = result.diagnostics;
      return {
        ...result,
        diagnostics: [first!, { ...first!, code: "TypeMismatch" }],
      };
    };
  const at = (code: string) =>
    checking("local x = missing", { error: { at: [0, 10] }, code });
  run(at("UnknownSymbol"), twice);
  expect(() => run(at("TypeMismatch"), twice)).toThrow(/UnknownSymbol/);
});

describe("path steps only Luau's own checker takes", () => {
  test("parent, metatable and table", () => {
    run(
      loading(
        EXTERN_TYPES,
        { loaded: true },
        {
          globalAlias: "Dog",
          path: [{ parent: true }],
          kind: "ExternType",
          sameAs: { globalAlias: "Animal" },
        },
        { builtin: "class", kind: "ExternType", equals: "class" },
        { globalAlias: "Dog", path: [{ property: "box" }], absent: true },
        { global: "box", path: [{ property: "" }], absent: true },
      ),
    );
    run(
      having(
        checking(
          METATABLE,
          { type: "t", path: [{ metatable: true }], sameAs: { type: "mt" } },
          {
            type: "t",
            path: [{ table: true }],
            kind: "TableType",
            hasProperty: ["b"],
          },
        ),
        { fixture: "BuiltinsFixture" },
      ),
    );
  });
});

describe("an absent type of an error, in a case that ignores missing annotations", () => {
  const ignoring = (property: string): PortedCase =>
    having(
      checking(
        `
        function f(x)
            return x
        end
        local t = { a = 1 }
        local y = t.missing
    `,
        { errors: 1 },
        { error: 0, code: "UnknownProperty" },
        { diagnosticType: [0, "table"], path: [{ property }], absent: true },
      ),
      {
        flags: { DebugLuauWarnOnUnannotatedTopLevelFunctions: true },
        ignoreMissingAnnotations: true,
      },
    );

  test("is read from the error the case lists at that index", () => {
    expect(problems(ignoring("missing"))).toEqual([]);
    run(ignoring("missing"));
    expect(() => run(ignoring("a"))).toThrow(/expected no type for/);
  });
});

describe("definition loads between checks", () => {
  const sequence: PortedCase = {
    name: "sequence",
    fixture: "Fixture",
    shareFixture: true,
    checks: [
      {
        load: "declare foo: number",
        expect: [{ loaded: true }, { global: "foo", equals: "number" }],
      },
      {
        source: "local x = foo",
        expect: [{ errors: 0 }, { type: "x", equals: "number" }],
      },
      {
        load: "declare bar: typeof(missing)",
        expect: [{ loaded: false }, { global: "bar", absent: true }],
      },
      {
        load: "declare baz: typeof(foo)",
        expect: [
          { loaded: true },
          { global: "foo", equals: "number" },
          { global: "bar", absent: true },
          { global: "baz", equals: "number" },
        ],
      },
      {
        source: "local y: string = baz",
        expect: [{ errors: 1 }, { error: 0, code: "TypeMismatch" }],
      },
    ],
  };

  test("each step sees the ones before it, and no other case sees any", () => {
    expect(problems(sequence)).toEqual([]);
    expect(run(sequence)).not.toHaveBeenCalled();
    run(checking("local x = foo", { errors: 1 }, { error: 0, code: "UnknownSymbol" }));
    run(loading("declare qux: number", { loaded: true }, { global: "foo", absent: true }));
  });

  test("with its area off, a load is parsed only, and its parse is still compared", () => {
    const off = (c: PortedCase) => {
      const skip = vi.fn();
      runPortedCase(FILE, c, skip, checkLuau);
      return skip;
    };
    const malformed = upstream("class_definition_malformed_string");
    expect(off(malformed)).toHaveBeenCalledOnce();
    expect(
      off(loading("declare foo: Missing", { loaded: false })),
    ).toHaveBeenCalledOnce();
    expect(() => off(loading("declare foo", { loaded: false }))).toThrow(
      "expected 0 parse errors",
    );
    expect(() => off(having(malformed, { expect: [{ loaded: true }] }))).toThrow(
      "expected 0 parse errors",
    );
    expect(() =>
      off(
        having(malformed, {
          expect: [{ loaded: false, parseErrors: ["another"] }],
        }),
      ),
    ).toThrow("the definitions' parse errors");
  });
});

describe("a dependency Sparkdown does not read", () => {
  const imported = upstream("isinstance_refines_imported_class");
  const plain = { "game/A": "return {}" };

  const off = (c: PortedCase) => {
    const skip = vi.fn();
    const check = vi.fn(checkLuau);
    runPortedCase(FILE, c, skip, check);
    for (const { value } of check.mock.results)
      expect(value.checked).toBe(false);
    return skip;
  };

  test("skips its case while it still fails to parse", () => {
    expect(run(imported)).toHaveBeenCalledOnce();
  });

  test.each(["ClassesFixture", "BuiltinsFixture"])(
    "is read with its area off too, in a %s",
    (fixture) => {
      const c = having(imported, { fixture });
      expect(off(c)).toHaveBeenCalledOnce();
      expect(() => off(having(c, { moduleSources: plain }))).toThrow(
        /the module game\/A now parses cleanly/,
      );
      expect(() => off(having(c, { unparsedModules: undefined }))).toThrow(
        /setup source did not parse/,
      );
      expect(() =>
        off(having(c, { definitions: ["declare class"] })),
      ).toThrow(/setup source did not parse/);
    },
  );

  test.each<[string, object, RegExp]>([
    [
      "its record goes once it parses",
      { moduleSources: plain },
      /the module game\/A now parses cleanly/,
    ],
    [
      "without a record it fails the case",
      { unparsedModules: undefined },
      /setup source did not parse/,
    ],
    [
      "a record does not cover another dependency",
      {
        moduleSources: {
          "game/A": "export class Point end",
          "game/C": "class C end",
        },
      },
      /setup source did not parse/,
    ],
    [
      "a record does not cover the module that is checked",
      { source: "class B end" },
      /did not read the snippet as Luau/,
    ],
  ])("%s", (_what, fields, message) => {
    const c = having(imported, fields);
    expect(problems(c)).toEqual([]);
    expect(() => run(c)).toThrow(message);
  });
});

test("a case the TypeScript checker cannot answer runs on Luau's own checker only", () => {
  const cases: PortedCase[] = [
    loading("declare foo: number", { loaded: true }),
    having(checking("local x = 1"), { internalError: "a message" }),
    checking("local x = 1", { internalTypes: { atMost: 80 } }),
    checking("return {}", { interfaceTypes: { atMost: 80 } }),
    checking("local x = {}", { type: "x", arena: "interface" }),
    checking("local x = 1", { printCalls: 1 }),
    checking("local x = 1", { type: "x", upperBoundContributors: 1 }),
    checking("local x = function(a: number) end", {
      argumentAnnotationAt: [0, 12],
      kind: "PrimitiveType",
    }),
    checking("local x = 1", { type: "y", absent: true }),
    checking("local x = 1", { type: "x", documentation: null }),
    checking("local x = 1", { type: "x", bindingDocumentation: null }),
    checking("local x = {}", { type: "x", propertyDocumentation: { a: null } }),
    checking("local x = 1", { type: "x", definition: { module: "@test" } }),
    checking("local x = {}", { type: "x", tableState: "Sealed" }),
    checking("local x = {}", { type: "x", path: [{ metatable: true }] }),
    checking("local x = 1", { builtin: "class", kind: "ExternType" }),
    checking("local x = game", { global: "game", levelUnchanged: true }),
    checking("local x: number = 's'", {
      error: 0,
      mismatch: { wanted: { builtin: "number" }, given: { builtin: "string" } },
    }),
  ];
  for (const c of cases) {
    expect(() => run(c, checkLuau), JSON.stringify(c)).toThrow(NotImplemented);
    expect(needsOfficial(c), JSON.stringify(c)).toBe(true);
  }
});

test("Luau's debug types and a part only its checker answers keep a case off the TypeScript checker", () => {
  const plain = checking("local x = {}", { errors: 0 }, { type: "x", path: [] });
  expect(needsOfficial(plain)).toBe(false);
  expect(needsOfficial(having(plain, { flags: { DebugLuauMagicTypes: false } }))).toBe(false);
  expect(needsOfficial(having(plain, { flags: { DebugLuauMagicTypes: true } }))).toBe(true);
  for (const last of [
    { type: "x", sameAs: { type: "x", path: [{ table: true }] } },
    { type: "x", sameAs: { builtin: "class" } },
    { type: "x", sameAs: { argumentAnnotationAt: [0, 12] } },
  ] as Assertion[])
    expect(
      needsOfficial(checking("local x = {}", { errors: 0 }, last)),
      JSON.stringify(last),
    ).toBe(true);
});

describe("a case that combines the fields wrongly is refused", () => {
  const load = (fields: object) =>
    having(loading("", { loaded: true }), fields);
  const check = (fields: object) => having(checking(""), fields);
  const asserting = (...expect: object[]) => check({ expect });
  const module = { moduleSources: { "game/A": "return 1" } };

  test.each<[PortedCase, RegExp]>([
    [load({ expect: [] }), /its first assertion must be loaded/],
    [
      load({ expect: [{ global: "a" }, { errors: 0 }] }),
      /its first assertion must be loaded/,
    ],
    [
      load({ expect: [{ loaded: true }, { loaded: true }] }),
      /states loaded a second time/,
    ],
    [load({ mode: "strict" }), /loads definitions, which takes no mode/],
    [
      load({ flags: { DebugLuauForceOldSolver: true } }),
      /which would run Luau's old solver/,
    ],
    ...[{ global: "x" }, { globalAlias: "x" }, { builtin: "number" }].map(
      (subject): [PortedCase, RegExp] => [
        check({
          source: "local x",
          expect: [{ type: "x", sameAs: { ...subject, module: "game/Nope" } }],
        }),
        /sameAs takes no module; global, globalAlias, builtin belong to the fixture/,
      ],
    ),
    [
      check({
        source: "local x",
        expect: [{ global: "x", module: "game/Nope", absent: true }],
      }),
      /takes no module/,
    ],
    [load({ expect: [{ loaded: "yes" }] }), /loaded must be boolean/],
    [
      load({ expect: [{ loaded: true, parseErrors: 1 }] }),
      /says definitions with parse errors loaded/,
    ],
    [
      load({ expect: [{ loaded: false, parseErrors: -1 }] }),
      /parseErrors must be a count or the messages/,
    ],
    [
      load({ expect: [{ loaded: true, sourceModule: { title: "x" } }] }),
      /sourceModule must give a name or humanReadableName/,
    ],
    [
      load({ expect: [{ loaded: true }, { type: "x", kind: "TableType" }] }),
      /selects from a checked module/,
    ],
    [
      load({
        expect: [{ loaded: true }, { global: "x", sameAs: { type: "y" } }],
      }),
      /selects from a checked module/,
    ],
    [
      load({ expect: [{ loaded: true }, { internalTypes: { atMost: 1 } }] }),
      /asks a definition load for internalTypes/,
    ],
    [
      load({ expect: [{ loaded: true }, { interfaceTypes: { atMost: 1 } }] }),
      /asks a definition load for interfaceTypes/,
    ],
    [
      load({ expect: [{ loaded: true }, { global: "x", arena: "interface" }] }),
      /arena needs a check/,
    ],
    [
      load({ expect: [{ loaded: true }, { printCalls: 1 }] }),
      /asks a definition load for printCalls/,
    ],
    [
      load({
        expect: [{ loaded: true }, { global: "x", upperBoundContributors: 1 }],
      }),
      /upperBoundContributors needs a check/,
    ],
    [
      load({ expect: [{ loaded: true }, { global: "x", levelUnchanged: true }] }),
      /levelUnchanged needs a check/,
    ],
    [
      load({
        expect: [
          { loaded: true },
          { global: "x", subtypeOf: { builtin: "number" }, isSubtype: true },
        ],
      }),
      /subtypeOf needs a check/,
    ],
    [
      {
        name: "steps",
        fixture: "Fixture",
        checks: [
          { load: "", expect: [{ loaded: true }] },
          { source: "", expect: [] },
        ],
      },
      /only see them with shareFixture/,
    ],
    [asserting({ loaded: true }), /states loaded without a load/],
    [
      check({
        source: "local x",
        expect: [{ type: "x", absent: true, kind: "TableType" }],
      }),
      /says the type is absent and also states kind/,
    ],
    [
      check({ source: "local y", expect: [{ type: "z", absent: true }] }),
      /says z is absent, but no source names it/,
    ],
    ...[
      { source: "local x = 1", expect: [{ type: "y", path: [], absent: true }] },
      { source: "local foobar = 1", expect: [{ type: "foo", absent: true }] },
      { source: "local x = 1", expect: [{ type: "local", absent: true }] },
      { mode: "strict", expect: [{ type: "strict", absent: true }] },
      { expect: [{ global: "Fixture", absent: true }] },
      { expect: [{ type: "source", absent: true }] },
      { ...module, expect: [{ global: "game", absent: true }] },
      {
        source: "local t = { name = 1 }",
        expect: [{ type: "t", path: [{ property: "nmae" }], absent: true }],
      },
    ].map((fields): [PortedCase, RegExp] => [
      check(fields),
      /is absent, but no source names it/,
    ]),
    [
      load({ expect: [{ loaded: true }, { global: "load", absent: true }] }),
      /says load is absent, but no source names it/,
    ],
    ...[
      { documentation: null },
      { propertyDocumentation: { a: null } },
      { definition: { module: "@test" } },
      { tableState: "Sealed" },
      { arena: "interface" },
      { upperBoundContributors: 1 },
    ].map((fact): [PortedCase, RegExp] => [
      asserting({ type: "x", normalized: true, ...fact }),
      /normalized selects a new type, which does not keep/,
    ]),
    [
      asserting({ global: "x", normalized: true, bindingDocumentation: null }),
      /does not keep bindingDocumentation/,
    ],
    [
      asserting({ global: "x", normalized: true, levelUnchanged: true }),
      /does not keep levelUnchanged/,
    ],
    ...["sameAs", "notSameAs", "printedSameAs"].map(
      (key): [PortedCase, RegExp] => [
        asserting({ type: "x", [key]: { type: "y", equals: "number" } }),
        new RegExp(`${key} has non-selector keys equals`),
      ],
    ),
    [
      check({ source: "local x", expect: [{ type: "x", absent: false }] }),
      /absent must be true/,
    ],
    [
      asserting({ typeAt: [0, 0], absent: true }),
      /absent takes one of type, global, globalAlias, alias, exportedAlias/,
    ],
    [
      asserting({ type: "x", path: [{ result: 0 }], absent: true }),
      /or a path that ends in a property or an indexer/,
    ],
    [asserting({ type: "x", documentation: "" }), /documentation must be/],
    [
      asserting({ alias: "x", bindingDocumentation: "a" }),
      /bindingDocumentation takes a type or global without a path/,
    ],
    [
      asserting({ type: "x", propertyDocumentation: {} }),
      /propertyDocumentation must map properties/,
    ],
    [
      asserting({ type: "x", definition: { location: null } }),
      /definition must give a module, location/,
    ],
    [
      asserting({ type: "x", tableState: "Open" }),
      /tableState must be one of Sealed, Unsealed, Free, Generic/,
    ],
    [
      asserting({ type: "x", levelUnchanged: true }),
      /levelUnchanged must be true, on a global/,
    ],
    [
      asserting({ type: "x", path: [{ metatable: 0 }] }),
      /path step metatable has an invalid value/,
    ],
    [
      asserting({ error: 0, mismatch: { wanted: { type: "x" } } }),
      /mismatch must select a wanted and a given type/,
    ],
    [
      asserting({
        error: 0,
        mismatch: {
          wanted: { type: "x", equals: "number" },
          given: { type: "x" },
        },
      }),
      /mismatch wanted has non-selector keys equals/,
    ],
    [
      asserting({ internalTypes: { atMost: 0 } }),
      /internalTypes must give a positive atMost/,
    ],
    [
      asserting({ interfaceTypes: { atMost: 0 } }),
      /interfaceTypes must give a positive atMost/,
    ],
    [
      asserting({ interfaceTypes: 13 }),
      /interfaceTypes must give a positive atMost/,
    ],
    [
      asserting({ internalTypes: { atMost: 1 }, interfaceTypes: { atMost: 1 } }),
      /has keys interfaceTypes that a internalTypes assertion does not take/,
    ],
    [
      asserting({ type: "x", arena: "internal" }),
      /arena must be "interface"/,
    ],
    [asserting({ printCalls: 0 }), /printCalls must be a positive count/],
    [
      asserting({ type: "x", upperBoundContributors: 0 }),
      /upperBoundContributors must be a positive count/,
    ],
    [
      asserting({ argumentAnnotationAt: [2], kind: "PrimitiveType" }),
      /argumentAnnotationAt must be a nonnegative position/,
    ],
    [
      check({
        retainFullTypeGraphs: false,
        expect: [{ diagnosticType: [0, "wantedType"], arena: "interface" }],
      }),
      /states an arena, but retainFullTypeGraphs false copies/,
    ],
    [
      check({
        retainFullTypeGraphs: false,
        expect: [{ internalTypes: { atMost: 1 } }],
      }),
      /counts internalTypes, which retainFullTypeGraphs false discards/,
    ],
    [check({ internalError: "" }), /internalError must be the message/],
    [
      check({ internalError: "a message", expect: [{ errors: 0 }] }),
      /expects an internal error, which leaves no result to assert on/,
    ],
    [
      check({ internalErrorCalls: 1 }),
      /internalErrorCalls must be a positive count and needs internalError/,
    ],
    [
      check({ internalError: "a message", internalErrorCalls: 0 }),
      /internalErrorCalls must be a positive count and needs internalError/,
    ],
    [
      check({ unparsedModules: { "game/A": { defect: 1 } } }),
      /unparsedModules must name modules of its moduleSources/,
    ],
    [
      check({ ...module, unparsedModules: {} }),
      /unparsedModules must name modules of its moduleSources/,
    ],
    [
      check({
        ...module,
        unparsedModules: { "game/A": { divergence: "Not a section" } },
      }),
      /module game\/A names a divergence "Not a section"/,
    ],
  ])("%j", (c, message) => {
    expect(problems(c)).toEqual([expect.stringMatching(message)]);
  });

  test("and one that is malformed is described, not thrown on", () => {
    for (const path of [[null], ["property"], "property"])
      expect(problems(asserting({ type: "x", path, absent: true }))).toEqual(
        expect.arrayContaining([expect.stringMatching(/path/)]),
      );
    expect(
      problems(
        check({ definitions: 5, expect: [{ type: "x", absent: true }] }),
      ),
    ).toContainEqual(expect.stringMatching(/definitions must be source strings/));
  });
});
