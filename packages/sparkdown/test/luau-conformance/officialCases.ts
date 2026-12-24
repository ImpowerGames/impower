import type { PortedCase } from "./typecheck/portedCases";
import type { LocationTuple } from "./typecheckTestHarness";

export const OFFICIAL_CASES: Record<string, PortedCase[]> = {
  "TypeInfer.functions.test.cpp": [
    {
      name: "check_function_bodies",
      fixture: "Fixture",
      source: `
        function myFunction(): number
            local a = 0
            a = true
            return a
        end
    `,
      expect: [
        { errors: 1 },
        {
          error: 0,
          code: "TypeMismatch",
          fields: { wantedType: "number", givenType: "boolean" },
        },
      ],
    },
    {
      name: "function_decl_non_self_sealed_overwrite",
      fixture: "BuiltinsFixture",
      shareFixture: true,
      checks: [
        {
          source: `
        function string.len(): number
            return 1
        end

        local s = string
    `,
          expect: [{ errors: 0 }],
        },
        {
          clearModules: true,
          source: `
        print(string.len('hello'))
    `,
          expect: [{ errors: 0 }],
        },
      ],
    },
    {
      name: "oss_2623_double_negate_string",
      fixture: "BuiltinsFixture",
      flags: { LuauRefactorStringSemanticSubtyping: true },
      ignoreMissingAnnotations: true,
      source: `
        type function negate(ty)
            return types.negationof(ty)
        end

        type Foo = { tag: negate<negate<"str">> }

        local node: Foo = { tag = "str" }
    `,
      expect: [{ errors: 0 }],
    },
  ],
  "TypeInfer.typeInstantiations.test.cpp": [
    {
      name: "as_expression_correct",
      fixture: "Fixture",
      source: `
        --!strict
        local function f<T>(): T
            return nil :: any
        end

        local correct = f<<number>>() + 5
        `,
      expect: [{ errors: 0 }],
    },
  ],
  "TypeInfer.metatableOOP.test.cpp": [
    {
      name: "flag_when_index_metamethod_returns_0_values",
      fixture: "BuiltinsFixture",
      source: `
        local T = {}
        function T.__index()
        end

        local a = setmetatable({}, T)
        local p = a.prop
    `,
      expect: [{ errors: 0 }, { type: "p", equals: "nil" }],
    },
    {
      name: "inferring_hundreds_of_self_calls_should_not_suffocate_memory",
      fixture: "Fixture",
      source: `
        ("foo")${"\n            :lower()".repeat(18)}
    `,
      expect: [{ internalTypes: { atMost: 80 } }],
    },
  ],
  "TypeInfer.definitions.test.cpp": [
    {
      name: "definition_file_loading",
      fixture: "Fixture",
      definitions: [
        `
        declare foo: number
        export type Asdf = number | string
        declare function bar(x: number): string
        declare foo2: typeof(foo)
        declare function var(...: any): string
    `,
      ],
      source: `
        local x: number = foo + 1
        local y: string = bar(x)
        local z: Asdf = x
        z = y
    `,
      expect: [
        { global: "foo", equals: "number" },
        { globalAlias: "Asdf", equals: "number | string" },
        { global: "bar", equals: "(number) -> string" },
        { global: "foo2", equals: "number" },
        { global: "var", equals: "(...any) -> string" },
        { errors: 0 },
      ],
    },
    {
      name: "load_definition_file_errors_do_not_pollute_global_scope",
      fixture: "Fixture",
      shareFixture: true,
      checks: [
        {
          load: `
        declare foo
    `,
          expect: [
            { loaded: false, parseErrors: 2 },
            { global: "foo", absent: true },
          ],
        },
        {
          load: `
        local foo: string = 123
        declare bar: typeof(foo)
    `,
          expect: [{ loaded: false }, { global: "bar", absent: true }],
        },
      ],
    },
    {
      name: "class_definitions_cannot_overload_non_function",
      fixture: "Fixture",
      load: `
        declare extern type A with
            X: number
            X: string
        end
    `,
      expect: [
        { loaded: false, parseErrors: 0 },
        { errors: 2 },
        {
          error: 0,
          code: "GenericError",
          fields: {
            message:
              "Cannot overload read type of non-function extern type member 'X'",
          },
        },
        {
          error: 1,
          code: "GenericError",
          fields: {
            message:
              "Cannot overload write type of non-function extern type member 'X'",
          },
        },
      ],
    },
    {
      name: "class_definitions_cannot_extend_non_class",
      fixture: "Fixture",
      load: `
        type NotAClass = {}

        declare extern type Foo extends NotAClass with
        end
    `,
      expect: [
        { loaded: false, parseErrors: 0 },
        { errors: 1 },
        {
          error: 0,
          code: "GenericError",
          fields: {
            message:
              "Cannot use non-class type 'NotAClass' as a superclass of class 'Foo'",
          },
        },
      ],
    },
    {
      name: "no_cyclic_defined_extern_types",
      fixture: "Fixture",
      load: `
        declare extern type Foo extends Bar with
        end

        declare extern type Bar extends Foo with
        end
    `,
      expect: [{ loaded: false }],
    },
    {
      name: "definitions_documentation_symbols",
      fixture: "Fixture",
      load: `
        declare x: string

        export type Foo = string | number

        declare extern type Bar with
            prop: string
        end

        declare y: {
            x: number,
        }
    `,
      expect: [
        { loaded: true },
        { global: "x", bindingDocumentation: "@test/global/x" },
        { globalAlias: "Foo", documentation: "@test/globaltype/Foo" },
        {
          globalAlias: "Bar",
          kind: "ExternType",
          documentation: "@test/globaltype/Bar",
          propertyDocumentation: { prop: "@test/globaltype/Bar.prop" },
        },
        {
          global: "y",
          kind: "TableType",
          bindingDocumentation: "@test/global/y",
          propertyDocumentation: { x: "@test/global/y.x" },
        },
      ],
    },
    {
      name: "definitions_symbols_are_generated_for_recursively_referenced_types",
      fixture: "Fixture",
      load: `
        declare extern type MyClass with
            function myMethod(self)
        end

        declare function myFunc(): MyClass
    `,
      expect: [
        { loaded: true },
        {
          globalAlias: "MyClass",
          kind: "ExternType",
          documentation: "@test/globaltype/MyClass",
          propertyDocumentation: {
            myMethod: "@test/globaltype/MyClass.myMethod",
          },
        },
        {
          globalAlias: "MyClass",
          path: [{ property: "myMethod" }],
          kind: "FunctionType",
          definition: {
            module: "@test",
            location: [2, 12, 2, 35],
            varargLocation: null,
            nameLocation: [2, 21, 2, 29],
          },
        },
      ],
    },
    {
      name: "documentation_symbols_dont_attach_to_persistent_types",
      fixture: "Fixture",
      load: `
        export type Evil = string
    `,
      expect: [{ loaded: true }, { globalAlias: "Evil", documentation: null }],
    },
    {
      name: "class_definition_malformed_string",
      fixture: "Fixture",
      load: `
        declare extern type Foo with
            ["a\\0property"]: string
        end
    `,
      expect: [
        {
          loaded: false,
          parseErrors: [
            "String literal contains malformed escape sequence or \\0",
          ],
        },
      ],
    },
    {
      name: "definition_file_has_source_module_name_set",
      fixture: "Fixture",
      load: `
        declare extern type Foo with
        end
    `,
      expect: [
        {
          loaded: true,
          sourceModule: { name: "@test", humanReadableName: "@test" },
        },
        {
          globalAlias: "Foo",
          kind: "ExternType",
          definition: { module: "@test" },
        },
      ],
    },
  ],
  "TypeInfer.typePacks.test.cpp": [
    {
      name: "infer_multi_return",
      fixture: "Fixture",
      ignoreMissingAnnotations: true,
      source: `
        function take_two()
            return 2, 2
        end
    `,
      expect: [
        { errors: 0 },
        {
          type: "take_two",
          kind: "FunctionType",
          flattenedReturns: { length: 2, tail: false },
        },
        {
          type: "take_two",
          path: [{ result: 0 }],
          sameAs: { builtin: "number" },
        },
        {
          type: "take_two",
          path: [{ result: 1 }],
          sameAs: { builtin: "number" },
        },
      ],
    },
    {
      name: "variadic_packs",
      fixture: "Fixture",
      setup: ["variadicFunctions"],
      source: `
        --!strict

        foo(1, 2, 3, "foo")
        bar(1, "foo", "bar", 3)
    `,
      expect: [
        { errors: 2 },
        {
          error: 0,
          code: "TypeMismatch",
          location: [3, 21, 3, 26],
          fields: { wantedType: "number", givenType: "string" },
        },
        {
          diagnosticType: [0, "wantedType"],
          sameAs: { builtin: "number" },
        },
        { diagnosticType: [0, "givenType"], sameAs: { builtin: "string" } },
        {
          error: 1,
          code: "TypeMismatch",
          location: [4, 29, 4, 30],
          fields: { wantedType: "string", givenType: "number" },
        },
        {
          diagnosticType: [1, "wantedType"],
          sameAs: { builtin: "string" },
        },
        { diagnosticType: [1, "givenType"], sameAs: { builtin: "number" } },
      ],
    },
  ],
  "TypeInfer.generics.test.cpp": [
    {
      name: "check_generic_function",
      fixture: "Fixture",
      source: `
        function id<a>(x:a): a
            return x
        end
        local x: string = id("hi")
        local y: number = id(37)
    `,
      expect: [
        { errors: 0 },
        { type: "x", sameAs: { builtin: "string" } },
        { type: "y", sameAs: { builtin: "number" } },
      ],
    },
  ],
  "TypeInfer.aliases.test.cpp": [
    {
      name: "dependent_generic_aliases",
      fixture: "Fixture",
      flags: { DebugLuauForceOldSolver: false },
      source: `
        type T<a> = { v: a }
        type U<a> = { t: T<a> }
        local x: U<number> = { t = { v = 123 } }
        local bad: U<number> = { t = { v = "foo" } }
    `,
      expect: [
        { errors: 1 },
        {
          error: 0,
          location: [4, 43, 4, 48],
          message: "Expected this to be 'number', but got 'string'",
        },
      ],
    },
  ],
  "TypeInfer.operators.test.cpp": [
    {
      name: "add_type_function_works",
      fixture: "Fixture",
      ignoreMissingAnnotations: true,
      source: `
        local function add(x, y)
            return x + y
        end

        local a = add(1, 2)
        local b = add("foo", "bar")
    `,
      expect: [
        { errors: 1 },
        { type: "a", equals: "number" },
        { type: "b", equals: "add<string, string>" },
        {
          error: 0,
          message:
            "Operator '+' could not be applied to operands of types string and string; there is no corresponding overload for __add",
        },
      ],
    },
  ],
  "TypeInfer.unionTypes.test.cpp": [
    {
      name: "indexing_into_a_cyclic_union_doesnt_crash",
      fixture: "Fixture",
      setup: ["cyclicUnion"],
      ignoreMissingAnnotations: true,
      source: `
        function f(x: BadCyclicUnion)
            return x[0]
        end
    `,
      expect: [{ errors: 0 }],
    },
  ],
  "TypeInfer.intersectionTypes.test.cpp": [
    {
      name: "index_on_an_intersection_type_with_all_parts_missing_the_property",
      fixture: "Fixture",
      source: `
        type A = {}
        type B = {}

        local function f(t: A & B)
            local x = t.x
        end
    `,
      expect: [
        { errors: 1 },
        { error: 0, code: "UnknownProperty", fields: { key: "x" } },
      ],
    },
  ],
  "TypeInfer.externTypes.test.cpp": [
    {
      name: "assign_to_prop_of_class",
      fixture: "ExternTypeFixture",
      source: `
        local v = Vector2.New(0, 5)
        v.X = 55
    `,
      expect: [{ errors: 0 }],
    },
    {
      name: "read_write_class_properties",
      fixture: "Fixture",
      flags: { DebugLuauForceOldSolver: false },
      setup: ["readWriteExternTypes"],
      source: `
        script.Parent.Part.BrickColor = 0xFFFFFF
        script.Parent.Part.Parent = script
    `,
      expect: [
        { errors: 1 },
        { error: 0, code: "TypeMismatch", location: [1, 40, 1, 48] },
        { builtin: "string", sameAs: { diagnosticType: [0, "wantedType"] } },
        { builtin: "number", sameAs: { diagnosticType: [0, "givenType"] } },
      ],
    },
    {
      name: "ice_while_checking_script_due_to_scopes_not_being_solver_agnostic",
      fixture: "ExternTypeFixture",
      flags: { DebugLuauForceOldSolver: true },
      setup: ["newSolver"],
      source: `
local function ExitSeat(player, character, seat, weld)
    --Find vehicle model
    local model
    local newParent = seat
    repeat
        model = newParent
        newParent = model.Parent
    until newParent.ClassName ~= "Model"
    local part, _ = Raycast(seat.Position, dir, dist, {character, model})
end
`,
      expect: [{ errors: "some" }],
    },
  ],
  "TypeInfer.classes.test.cpp": [
    {
      name: "isinstance_refines_imported_class",
      fixture: "ClassesFixture",
      flags: { LuauExportValueSyntax: true, LuauExportValueTypecheck: true },
      module: "game/B",
      source: `
        local A = require(game.A)

        local x : unknown = (A.Point.new { x = 0 } ) :: any
        if class.isinstance(x, A.Point) then
            local y = x
        end
    `,
      moduleSources: {
        "game/A": `
        export class Point
            public x: number
        end
    `,
      },
      unparsedModules: {
        "game/A": { divergence: "No `class` declarations" },
      },
      expect: [{ errors: 0 }, { typeAt: [5, 22], equals: "Point" }],
    },
  ],
  "TypeInfer.modules.test.cpp": [
    {
      name: "cycles_dont_make_everything_any",
      fixture: "BuiltinsFixture",
      module: "game/A",
      source: `
        --!strict
        local module = {}

        function module.foo()
            return 2
        end

        function module.bar()
            local m = require(game.B)
            return m.foo() + 1
        end

        return module
    `,
      moduleSources: {
        "game/B": `
        --!strict
        local module = {}

        function module.foo()
            return 2
        end

        function module.bar()
            local m = require(game.A)
            return m.foo() + 1
        end

        return module
    `,
      },
      expect: [{ moduleReturn: true, module: "game/B", equals: "module" }],
    },
    {
      name: "export_class",
      fixture: "BuiltinsFixture",
      flags: {
        LuauExportValueSyntax: true,
        LuauExportValueTypecheck: true,
        DebugLuauForceOldSolver: false,
        DebugLuauUserDefinedClasses: true,
      },
      module: "game/B",
      source: `
        local A = require(game.A)

        local a: A.Point = A.Point.new { x=2, y=3 }

        local x, y = a.x, a.y
    `,
      moduleSources: {
        "game/A": `
        export class Point
            public x: number
            public y: number

            function __tostring(self): string
                return \`Point x={self.x} y={self.y}\`
            end
        end
    `,
      },
      unparsedModules: {
        "game/A": { divergence: "No `class` declarations" },
      },
      expect: [
        { errors: 0 },
        { type: "x", equals: "number" },
        { type: "y", equals: "number" },
      ],
    },
  ],
  "TypeInfer.builtins.test.cpp": [
    {
      name: "string_lib_self_noself",
      fixture: "BuiltinsFixture",
      source: `
        --!nonstrict
        local a1 = string.byte("abcdef", 2)
        local a2 = string.find("abcdef", "def")
        local a3 = string.gmatch("ab ab", "%a+")
        local a4 = string.gsub("abab", "ab", "cd")
        local a5 = string.len("abc")
        local a6 = string.match("12 ab", "%d+ %a+")
        local a7 = string.rep("a", 10)
        local a8 = string.sub("abcd", 1, 2)
        local a9 = string.split("a,b,c", ",")
        local a0 = string.packsize("ff")
    `,
      expect: [{ errors: 0 }],
    },
    {
      name: "builtin_tables_sealed",
      fixture: "BuiltinsFixture",
      source: `
        local b = bit32
    `,
      expect: [{ type: "b", kind: "TableType", tableState: "Sealed" }],
    },
    {
      name: "string_format_report_all_type_errors_at_correct_positions",
      fixture: "BuiltinsFixture",
      source: `
        ("%s%d%s"):format(1, "hello", true)
        string.format("%s%d%s", 1, "hello", true)
    `,
      expect: [
        { errors: 6 },
        ...(
          [
            [[1, 26, 1, 27], "string", "number"],
            [[1, 29, 1, 36], "number", "string"],
            [[1, 38, 1, 42], "string", "boolean"],
            [[2, 32, 2, 33], "string", "number"],
            [[2, 35, 2, 42], "number", "string"],
            [[2, 44, 2, 48], "string", "boolean"],
          ] as [
            LocationTuple,
            "string" | "number",
            "string" | "number" | "boolean",
          ][]
        ).map(([location, wanted, given], error) => ({
          error,
          code: "TypeMismatch",
          location,
          mismatch: { wanted: { builtin: wanted }, given: { builtin: given } },
        })),
      ],
    },
    {
      name: "table_clone_should_support_variadic_any_in_old_solver",
      fixture: "BuiltinsFixture",
      module: "game/B",
      source: `
        local A = require(game.A)
        local _ = table.clone(A())
    `,
      moduleSources: {
        "game/A": `
        --!nonstrict
        return function()
            return {}
        end
    `,
      },
      expect: [{ errors: 0 }],
    },
    {
      name: "no_persistent_typelevel_change",
      fixture: "BuiltinsFixture",
      source: "local a = math.frexp",
      expect: [
        { global: "math", kind: "TableType" },
        { errors: 0 },
        {
          global: "math",
          path: [{ property: "frexp" }],
          kind: "FunctionType",
          levelUnchanged: true,
        },
      ],
    },
  ],
  "TypeInfer.primitives.test.cpp": [
    {
      name: "singleton_types",
      checks: [
        {
          fixture: "BuiltinsFixture",
          setup: ["secondBuiltinsFixture"],
          source: "local s: string = 'hello' local t = s:lower()",
          expect: [{ errors: 0 }],
        },
      ],
    },
  ],
  "NonStrictTypeChecker.test.cpp": [
    {
      name: "interesting_checked_functions",
      fixture: "NonStrictTypeCheckerFixture",
      source: `
onlyNums(1,1,1)
onlyNums(1, "a")

mixedArgs("a", 1, 2)
mixedArgs(1, 1, 1)
mixedArgs("a", true)

optionalArg(nil)
optionalArg("a")
optionalArg(3)
`,
      expect: [
        { errors: 4 },
        ...(
          [
            [2, 12, "onlyNums"],
            [5, 10, "mixedArgs"],
            [6, 15, "mixedArgs"],
            [10, 12, "optionalArg"],
          ] as const
        ).map(([line, column, checkedFunctionName]) => ({
          error: { at: [line, column] as [number, number] },
          code: "CheckedFunctionCallError",
          fields: { checkedFunctionName },
        })),
      ],
    },
    {
      name: "nonstrict_check_block_recursion_limit",
      fixture: "NonStrictTypeCheckerFixture",
      flags: { LuauAddRecursionCounterToNonStrictTypeChecker: true },
      limits: {
        LuauNonStrictTypeCheckerRecursionLimit: 150,
        LuauConstraintGeneratorRecursionLimit: 750,
        LuauCheckRecursionLimit: 750,
      },
      source: "do ".repeat(250) + "local a = 1" + " end".repeat(250),
      expect: [{ errors: 0 }],
    },
    {
      name: "nonstrict_method_calls",
      fixture: "NonStrictTypeCheckerFixture",
      setup: ["nonStrictBuiltins"],
      source: `
        local test = "test"
        test:lower()
    `,
      expect: [{ errors: 0 }],
    },
    {
      name: "simple_negation_caching_example",
      fixture: "NonStrictTypeCheckerFixture",
      shareFixture: true,
      checks: [
        {
          source: `
local x = 3
abs(x)
abs(x)
`,
          expect: [{ errors: 0 }],
        },
        {
          source: `
local x = 3
contrived(x)
contrived(x)
			      `,
          expect: [
            { errors: 2 },
            {
              error: { at: [2, 10] },
              code: "CheckedFunctionCallError",
              fields: { checkedFunctionName: "contrived" },
            },
            {
              error: { at: [3, 10] },
              code: "CheckedFunctionCallError",
              fields: { checkedFunctionName: "contrived" },
            },
          ],
        },
      ],
    },
    {
      name: "non_testable_type_throws_ice",
      fixture: "NonStrictTypeCheckerFixture",
      source: `
os.time({year = 0, month = 0, day = 0, min = 0, isdst = nil})
`,
      internalError: "attempting to negate a non-testable type",
      expect: [],
    },
    {
      name: "non_strict_shouldnt_warn_on_require_module",
      fixture: "NonStrictTypeCheckerFixture",
      module: "Modules/B",
      source: `
--!nonstrict
local E = require(script.Parent.A)
`,
      moduleSources: {
        "Modules/A": `
--!strict
type t = {x : number}
local e : t = {x = 3}
return e
`,
      },
      sourceTypes: { "Modules/A": "module" },
      expect: [{ errors: 0 }],
    },
    {
      name: "nonstrict_shouldnt_warn_on_valid_buffer_use",
      fixture: "NonStrictTypeCheckerFixture",
      definitions: [
        `
declare buffer: {
    create: @checked (size: number) -> buffer,
    readi8: @checked (b: buffer, offset: number) -> number,
    writef64: @checked (b: buffer, offset: number, value: number) -> (),
}
`,
      ],
      source: `
local b = buffer.create(100)
buffer.writef64(b, 0, 5)
buffer.readi8(b, 0)
`,
      expect: [{ errors: 0 }],
    },
    {
      name: "new_non_strict_should_suppress_dynamic_require_errors",
      fixture: "BuiltinsFixture",
      flags: { DebugLuauForceOldSolver: false },
      shareFixture: true,
      checks: [
        {
          mode: "nonstrict",
          ignoreMissingAnnotations: true,
          source: `
function passThrough(module)
    require(module)
end
    `,
          expect: [{ errors: 0 }],
        },
        {
          mode: "strict",
          ignoreMissingAnnotations: true,
          source: `
function passThrough(module)
    require(module)
end
`,
          expect: [{ errors: 1 }, { error: 0, code: "UnknownRequire" }],
        },
      ],
    },
    {
      name: "new_non_strict_should_suppress_unknown_require_errors",
      fixture: "BuiltinsFixture",
      flags: { DebugLuauForceOldSolver: false },
      shareFixture: true,
      checks: [
        {
          mode: "nonstrict",
          source: `
require(script.NonExistent)
require("@self/NonExistent")
    `,
          expect: [{ errors: 0 }],
        },
        {
          mode: "strict",
          source: `
require(script.NonExistent)
require("@self/NonExistent")
`,
          expect: [
            { errors: 2 },
            { error: 0, code: "UnknownRequire" },
            { error: 1, code: "UnknownRequire" },
          ],
        },
      ],
    },
  ],
  "NonstrictMode.test.cpp": [
    {
      name: "return_annotation_is_still_checked",
      fixture: "Fixture",
      ignoreMissingAnnotations: true,
      source: `
        function foo(x): number return 'hello' end
    `,
      expect: [{ errors: 1 }, { type: "foo", notEquals: "any" }],
    },
    {
      name: "standalone_constraint_solving_incomplete_is_hidden_nonstrict",
      fixture: "Fixture",
      flags: {
        DebugLuauForceOldSolver: false,
        DebugLuauMagicTypes: true,
        DebugLuauAlwaysShowConstraintSolvingIncomplete: false,
      },
      source: `
        --!nonstrict
        local function _f(_x: _luau_force_constraint_solving_incomplete) end
    `,
      expect: [{ errors: 0 }],
    },
    {
      name: "non_standalone_constraint_solving_incomplete_is_hidden_nonstrict",
      fixture: "BuiltinsFixture",
      flags: { DebugLuauForceOldSolver: false, DebugLuauMagicTypes: true },
      source: `
        --!nonstrict
        local function _f(_x: _luau_force_constraint_solving_incomplete) end
        math.abs("pls")
    `,
      expect: [
        { errors: 2 },
        { error: 0, code: "CheckedFunctionCallError" },
        { error: 1, code: "ConstraintSolvingIncompleteError" },
      ],
    },
  ],
  "TypeInfer.refinements.test.cpp": [
    {
      name: "type_guard_narrowed_into_nothingness",
      fixture: "BuiltinsFixture",
      ignoreMissingAnnotations: true,
      source: `
        local function f(t: {x: number})
            if type(t) ~= "table" then
                local foo = t
                error(("Expected a table, got %s"):format(type(t)))
            end

            return t.x + 1
        end
    `,
      expect: [
        { errors: 0 },
        { typeAt: [3, 28], equals: "{ x: number } & ~table" },
      ],
    },
  ],
  "TypeInfer.annotations.test.cpp": [
    {
      name: "luau_print_incomplete",
      fixture: "Fixture",
      flags: { DebugLuauMagicTypes: true },
      source: `
        local a: _luau_print
    `,
      expect: [
        { errors: 1 },
        {
          error: 0,
          message: "_luau_print requires one generic parameter",
        },
      ],
    },
  ],
};
