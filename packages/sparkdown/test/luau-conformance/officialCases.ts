import type { PortedCase } from "./typecheck/portedCases";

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
