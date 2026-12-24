import { NEW_SOLVER_GUARD_REASON, portUpstreamFile } from "./portedCases";

portUpstreamFile("TypeInfer.intersectionTypes.test.cpp", [
  {
    name: "select_correct_union_fn",
    fixture: "Fixture",
    ignoreMissingAnnotations: true,
    source: `
        type A = (number) -> (string)
        type B = (string) -> (number)

        local function foo(f: A & B)
            return f(10), f("a")
        end
    `,
    expect: [
      { errors: 0 },
      { type: "foo", equals: "(((number) -> string) & ((string) -> number)) -> (string, number)" },
    ],
  },
  {
    name: "table_combines",
    fixture: "Fixture",
    source: `
        type A={a:number}
        type B={b:string}

        local c:A & B = {a=10, b="s"}
    `,
    expect: [{ errors: 0 }],
  },
  {
    name: "table_combines_missing",
    fixture: "Fixture",
    source: `
        type A={a:number}
        type B={b:string}

        local c:A & B = {a=10}
    `,
    expect: [{ errors: 1 }],
  },
  {
    name: "impossible_type",
    fixture: "Fixture",
    source: `
        local c:number&string = 10
    `,
    expect: [{ errors: 1 }],
  },
  {
    name: "table_extra_ok",
    fixture: "Fixture",
    source: `
        type A={a:number}
        type B={b:string}

        local function f(t: A & B): A
            return t
        end
    `,
    expect: [{ errors: 0 }],
  },
  {
    name: "fx_intersection_as_argument",
    fixture: "Fixture",
    ignoreMissingAnnotations: true,
    source: `
        type A = (number) -> (string)
        type B = (string) -> (number)
        type C = (A) -> (number)

        local function foo(f: A & B, g: C)
            return g(f)
        end
    `,
    expect: [{ errors: 0 }],
  },
  {
    name: "fx_union_as_argument_fails",
    fixture: "Fixture",
    source: `
        type A = (number) -> (string)
        type B = (string) -> (number)
        type C = (A) -> (number)

        local function foo(f: A | B, g: C)
            return g(f)
        end
    `,
    expect: [{ errors: "some" }],
  },
  {
    name: "argument_is_intersection",
    fixture: "Fixture",
    source: `
        type A = (number | boolean) -> number

        local function foo(f: A)
            f(5)
            f(true)
        end
    `,
    expect: [{ errors: 0 }],
  },
  {
    name: "should_still_pick_an_overload_whose_arguments_are_unions",
    fixture: "Fixture",
    ignoreMissingAnnotations: true,
    source: `
        type A = (number) -> string
        type B = (string) -> number

        local function foo(f: A & B)
            return f(1), f("five")
        end
    `,
    expect: [
      { errors: 0 },
      { type: "foo", equals: "(((number) -> string) & ((string) -> number)) -> (string, number)" },
    ],
  },
  {
    name: "propagates_name",
    fixture: "Fixture",
    source: `
        type A={a:number}
        type B={b:string}

        local function f(t: A & B)
            return t
        end
    `,
    expect: [
      {
        decoratedSource: "\n        type A={a:number}\n        type B={b:string}\n\n        local function f(t: A & B): A&B\n            return t\n        end\n    ",
      },
    ],
  },
  {
    name: "index_on_an_intersection_type_with_property_guaranteed_to_exist",
    fixture: "Fixture",
    ignoreMissingAnnotations: true,
    source: `
        type A = {x: {y: number}}
        type B = {x: {y: number}}

        local function f(t: A & B)
            return t.x
        end
    `,
    expect: [{ errors: 0 }, { type: "f", equals: "(A & B) -> { y: number }" }],
  },
  {
    name: "index_on_an_intersection_type_works_at_arbitrary_depth",
    fixture: "Fixture",
    ignoreMissingAnnotations: true,
    source: `
        type A = {x: {y: {z: {thing: string}}}}
        type B = {x: {y: {z: {thing: string}}}}

        local function f(t: A & B)
            return t.x.y.z.thing
        end
    `,
    expect: [{ errors: 0 }, { type: "f", equals: "(A & B) -> string" }],
  },
  {
    name: "index_on_an_intersection_type_with_mixed_types",
    fixture: "Fixture",
    ignoreMissingAnnotations: true,
    source: `
        type A = {x: number}
        type B = {x: string}

        local function f(t: A & B)
            return t.x
        end
    `,
    expect: [{ errors: 0 }, { type: "f", equals: "(A & B) -> never" }],
  },
  {
    name: "index_on_an_intersection_type_with_one_part_missing_the_property",
    fixture: "Fixture",
    ignoreMissingAnnotations: true,
    source: `
        type A = {x: number}
        type B = {}

        local function f(t: A & B)
            return t.x
        end
    `,
    expect: [{ errors: 0 }, { type: "f", equals: "(A & B) -> number" }],
  },
  {
    name: "index_on_an_intersection_type_with_one_property_of_type_any",
    fixture: "Fixture",
    ignoreMissingAnnotations: true,
    source: `
        type A = {y: number}
        type B = {x: any}

        local function f(t: A & B)
            return t.x
        end
    `,
    expect: [{ errors: 0 }, { type: "f", equals: "(A & B) -> any" }],
  },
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
    expect: [{ errors: 1 }, { error: 0, code: "UnknownProperty", fields: { key: "x" } }],
  },
  {
    name: "table_intersection_write",
    fixture: "Fixture",
    checks: [
      {
        source: `
        type X = { x: number }
        type XY = X & { y: number }

        function f(t: XY)
            t.x = 10
        end
    `,
        expect: [{ errors: 0 }],
      },
      {
        source: `
        type X = {}
        type XY = X & { x: number, y: number }

        function f(t: XY)
            t.x = 10
        end
    `,
        expect: [{ errors: 0 }],
      },
      {
        source: `
        type X = { x: number }
        type Y = { y: number }
        type XY = X & Y

        function f(t: XY)
            t.x = 10
        end
    `,
        expect: [{ errors: 0 }],
      },
      {
        source: `
        type A = { x: {y: number} }
        type B = { x: {y: number} }

        function f(t: A & B)
            t.x = { y = 4 }
            t.x.y = 40
        end
    `,
        expect: [{ errors: 0 }],
      },
    ],
  },
  {
    name: "table_intersection_write_sealed",
    fixture: "Fixture",
    source: `
        type X = { x: number }
        type Y = { y: number }
        type XY = X & Y

        function f(t: XY)
            t.z = 10
        end
    `,
    expect: [{ errors: 1 }, { error: 0, message: "Cannot add property 'z' to table 'X & Y'" }],
  },
  {
    name: "table_intersection_write_sealed_indirect",
    fixture: "Fixture",
    flags: { LuauCheckFunctionStatementTypes: true },
    source: `
        type X = { x: (number) -> number }
        type Y = { y: (string) -> string }

        type XY = X & Y

        function f(t: XY)
            function t.z(a:number) return a * 10 end
            function t:y(a:number) return a * 10 end
            function t:w(a:number) return a * 10 end
        end
    `,
    expect: [
      { errors: 4 },
      { error: 0, message: "Cannot add property 'z' to table 'X & Y'" },
      { error: 1, code: "TypeMismatch", fields: { givenType: "number", wantedType: "string" } },
      { error: 2, code: "TypeMismatch", fields: { givenType: "(string, number) -> string", wantedType: "(string) -> string" } },
      { error: 3, message: "Cannot add property 'w' to table 'X & Y'" },
    ],
  },
  {
    name: "table_write_sealed_indirect",
    fixture: "Fixture",
    skip: { newSolver: NEW_SOLVER_GUARD_REASON },
    source: `
    type XY = { x: (number) -> number, y: (string) -> string }

    local xy : XY = {
        x = function(a: number) return -a end,
        y = function(a: string) return a .. "b" end
    }
    function xy.z(a:number) return a * 10 end
    function xy:y(a:number) return a * 10 end
    function xy:w(a:number) return a * 10 end
    `,
    expect: [],
  },
  {
    name: "table_intersection_setmetatable",
    fixture: "BuiltinsFixture",
    source: `
        function f(t: {} & {})
            setmetatable(t, {})
        end
    `,
    expect: [{ errors: 0 }],
  },
  {
    name: "error_detailed_intersection_part",
    fixture: "Fixture",
    source: `
type X = { x: number }
type Y = { y: number }
type Z = { z: number }
type XYZ = X & Y & Z
local a: XYZ = 3
    `,
    expect: [
      { errors: 1 },
      {
        error: 0,
        message: "Expected this to be 'X & Y & Z', but got 'number'; \nthis is because \n\t * `number` is not a subtype of `X`\n\t * `number` is not a subtype of `Y`\n\t * `number` is not a subtype of `Z`",
      },
    ],
  },
  {
    name: "error_detailed_intersection_all",
    fixture: "Fixture",
    source: `
type X = { x: number }
type Y = { y: number }
type Z = { z: number }
type XYZ = X & Y & Z

function f(a: XYZ): number
    return a
end
    `,
    expect: [
      { errors: 1 },
      {
        error: 0,
        message: "Expected this to be 'number', but got 'X & Y & Z'; \nthis is because \n\t * `X` is not a subtype of `number`\n\t * `Y` is not a subtype of `number`\n\t * `Z` is not a subtype of `number`",
      },
    ],
  },
  {
    name: "overload_is_not_a_function",
    fixture: "Fixture",
    source: `
--!nonstrict
function _(...):((typeof(not _))&(typeof(not _)))&((typeof(not _))&(typeof(not _)))
_(...)(setfenv,_,not _,"")[_] = nil
end
do end
_(...)(...,setfenv,_):_G()
`,
    expect: [],
  },
  {
    name: "no_stack_overflow_from_flattenintersection",
    fixture: "Fixture",
    source: `
        local l0,l0
        repeat
        type t0 = ((any)|((any)&((any)|((any)&((any)|(any))))))&(t0)
        function _(l0):(t0)&(t0)
            while nil do
            end
        end
        until _(_)(_)._
    `,
    expect: [{ errors: "some" }],
  },
  {
    name: "intersect_bool_and_false",
    fixture: "Fixture",
    source: `
        function f(x: boolean & false)
            local y : false = x -- OK
            local z : true = x  -- Not OK
        end
    `,
    expect: [
      { errors: 1 },
      {
        error: 0,
        message: "Expected this to be 'true', but got 'boolean & false'; \nthis is because \n\t * `boolean` is not a subtype of `true`\n\t * `false` is not a subtype of `true`",
      },
    ],
  },
  {
    name: "intersect_false_and_bool_and_false",
    fixture: "Fixture",
    source: `
        function f(x: false & (boolean & false))
            local y : false = x -- OK
            local z : true = x  -- Not OK
        end
    `,
    expect: [
      { errors: 1 },
      {
        error: 0,
        message: "Expected this to be 'true', but got 'boolean & false & false'; \nthis is because \n\t * `boolean` is not a subtype of `true`\n\t * `false` is not a subtype of `true`",
      },
    ],
  },
  {
    name: "intersect_saturate_overloaded_functions",
    fixture: "Fixture",
    source: `
        function foo(x: ((number?) -> number?) & ((string?) -> string?))
            local y : (nil) -> nil = x -- Not OK (fixed in DCR)
            local z : (number) -> number = x -- Not OK
        end
    `,
    expect: [
      {
        error: 0,
        message: "Expected this to be\n\t'(nil) -> nil'\nbut got\n\t'((number?) -> number?) & ((string?) -> string?)'; \nthis is because \n\t * Expected the return type to be `nil`, but got `number`\n\t * Expected the return type to be `nil`, but got `string`",
      },
      {
        error: 1,
        message: "Expected this to be\n\t'(number) -> number'\nbut got\n\t'((number?) -> number?) & ((string?) -> string?)'; \nthis is because \n\t * Expected the 1st parameter to be a supertype of `number`, but got `string?`\n\t * Expected the return type to be `number`, but got `nil`\n\t * Expected the return type to be `number`, but got `string`",
      },
    ],
  },
  {
    name: "union_saturate_overloaded_functions",
    fixture: "Fixture",
    skip: { newSolver: NEW_SOLVER_GUARD_REASON },
    source: `
        function f(x: ((number) -> number) & ((string) -> string))
            local y : ((number | string) -> (number | string)) = x -- OK
            local z : ((number | boolean) -> (number | boolean)) = x -- Not OK
        end
    `,
    expect: [],
  },
  {
    name: "intersection_of_tables",
    fixture: "Fixture",
    source: `
        function f(x: { p : number?, q : string? } & { p : number?, q : number?, r : number? })
            local y : { p : number?, q : nil, r : number? } = x -- OK
            local z : { p : nil } = x -- Not OK
        end
    `,
    expect: [
      { errors: 1 },
      {
        error: 0,
        message: "Expected this to be '{ p: nil }', but got '{ p: number?, q: number?, r: number? } & { p: number?, q: string? }'; \nExpected property `p` to be exactly `nil`, but got `number`",
      },
    ],
  },
  {
    name: "intersection_of_tables_with_top_properties",
    fixture: "Fixture",
    source: `
        function f(x : { p : number?, q : any } & { p : unknown, q : string? })
            local y : { p : number?, q : string? } = x -- OK
            local z : { p : string?, q : number? } = x -- Not OK
        end
    `,
    expect: [
      {
        error: 0,
        message: "Expected this to be\n\t'{ p: string?, q: number? }'\nbut got\n\t'{ p: number?, q: any } & { p: unknown, q: string? }'; \nthis is because \n\t * Expected property `p` to be exactly `string?`, but got `number`\n\t * Expected property `p` to be exactly `string?`, but got `unknown`\n\t * Expected property `p` to be exactly `string`, but got `number?`\n\t * Expected property `q` to be exactly `number?`, but got `any`\n\t * Expected property `q` to be exactly `number?`, but got `string`\n\t * Expected property `q` to be exactly `number`, but got `string?`",
      },
    ],
  },
  {
    name: "intersection_of_tables_with_never_properties",
    fixture: "Fixture",
    source: `
        function f(x : { p : number?, q : never } & { p : never, q : string? })
            local y : { p : never, q : never } = x -- OK
            local z : never = x -- OK
        end
    `,
    expect: [{ errors: 0 }],
  },
  {
    name: "overloaded_functions_returning_intersections",
    fixture: "Fixture",
    source: `
        function f(x : ((number?) -> ({ p : number } & { q : number })) & ((string?) -> ({ p : number } & { r : number })))
            local y : (nil) -> { p : number, q : number, r : number} = x -- OK
            local z : (number?) -> { p : number, q : number, r : number} = x -- Not OK
        end
    `,
    expect: [
      { errors: 2 },
      {
        error: 0,
        message: "Expected this to be\n\t'(nil) -> { p: number, q: number, r: number }'\nbut got\n\t'((number?) -> { p: number } & { q: number }) & ((string?) -> { p: number } & { r: number })'; \nthis is because \n\t * Expected the return type to be `{ p: number, q: number, r: number }`, but got `{ p: number }`\n\t * Expected the return type to be `{ p: number, q: number, r: number }`, but got `{ q: number }`\n\t * Expected the return type to be `{ p: number, q: number, r: number }`, but got `{ r: number }`",
      },
      {
        error: 1,
        message: "Expected this to be\n\t'(number?) -> { p: number, q: number, r: number }'\nbut got\n\t'((number?) -> { p: number } & { q: number }) & ((string?) -> { p: number } & { r: number })'; \nthis is because \n\t * Expected the 1st parameter to be a supertype of `number`, but got `string?`\n\t * Expected the return type to be `{ p: number, q: number, r: number }`, but got `{ p: number }`\n\t * Expected the return type to be `{ p: number, q: number, r: number }`, but got `{ q: number }`\n\t * Expected the return type to be `{ p: number, q: number, r: number }`, but got `{ r: number }`",
      },
    ],
  },
  {
    name: "overloaded_functions_mentioning_generic",
    fixture: "Fixture",
    source: `
        function f<a>()
            function g(x : ((number?) -> (a | number)) & ((string?) -> (a | string)))
                local y : (nil) -> a = x -- OK
                local z : (number?) -> a = x -- Not OK
            end
        end
    `,
    expect: [{ errors: 0 }],
  },
  {
    name: "overloaded_functions_mentioning_generics",
    fixture: "Fixture",
    source: `
        function f<a,b,c>()
            function g(x : ((a?) -> (a | b)) & ((c?) -> (b | c)))
                local y : (nil) -> ((a & c) | b) = x -- OK
                local z : (a?) -> ((a & c) | b) = x -- Not OK
            end
        end
    `,
    expect: [{ errors: 0 }],
  },
  {
    name: "overloaded_functions_mentioning_generic_packs",
    fixture: "Fixture",
    source: `
        function f<a...,b...>()
            function g(x : ((number?, a...) -> (number?, b...)) & ((string?, a...) -> (string?, b...)))
                local y : ((nil, a...) -> (nil, b...)) = x -- OK in the old solver, not OK in the new
                local z : ((nil, b...) -> (nil, a...)) = x -- Not OK
                local w : ((number?, a...) -> (number?, b...)) = x -- OK in both solvers
            end
        end
    `,
    expect: [
      { errors: 2 },
      {
        error: 0,
        code: "TypeMismatch",
        fields: { wantedType: "(nil, a...) -> (nil, b...)", givenType: "((number?, a...) -> (number?, b...)) & ((string?, a...) -> (string?, b...))" },
        message: "Expected this to be\n\t'(nil, a...) -> (nil, b...)'\nbut got\n\t'((number?, a...) -> (number?, b...)) & ((string?, a...) -> (string?, b...))'; \nthis is because \n\t * Expected the 1st return value to be `nil`, but got `number`\n\t * Expected the 1st return value to be `nil`, but got `string`",
      },
      {
        error: 1,
        code: "TypeMismatch",
        fields: { wantedType: "(nil, b...) -> (nil, a...)", givenType: "((number?, a...) -> (number?, b...)) & ((string?, a...) -> (string?, b...))" },
        message: "Expected this to be\n\t'(nil, b...) -> (nil, a...)'\nbut got\n\t'((number?, a...) -> (number?, b...)) & ((string?, a...) -> (string?, b...))'; \nthis is because \n\t * Expected the 1st return value to be `nil`, but got `number`\n\t * Expected the 1st return value to be `nil`, but got `string`\n\t * Expected the parameter type pack tail to be a supertype of `b...`, but got `a...`\n\t * Expected the return type pack tail to be `a...`, but got `b...`",
      },
    ],
  },
  {
    name: "overloadeded_functions_with_unknown_result",
    fixture: "Fixture",
    skip: { newSolver: NEW_SOLVER_GUARD_REASON },
    source: `
        function f<a...,b...>()
            function g(x : ((number) -> number) & ((nil) -> unknown))
                local y : (number?) -> unknown = x -- OK
                local z : (number?) -> number? = x -- Not OK
            end
        end
    `,
    expect: [],
  },
  {
    name: "overloadeded_functions_with_unknown_arguments",
    fixture: "Fixture",
    skip: { newSolver: NEW_SOLVER_GUARD_REASON },
    source: `
        function f<a...,b...>()
            function g(x : ((number) -> number?) & ((unknown) -> string?))
                local y : (number) -> nil = x -- OK
                local z : (number?) -> nil = x -- Not OK
            end
        end
    `,
    expect: [],
  },
  {
    name: "overloadeded_functions_with_never_result",
    fixture: "Fixture",
    source: `
    function f<a...,b...>()
        function g(x : ((number) -> number) & ((nil) -> never))
            local y : (number?) -> number = x -- OK
            local z : (number?) -> never = x -- Not OK
        end
    end
    `,
    expect: [
      {
        error: 0,
        message: "Expected this to be\n\t'(number?) -> number'\nbut got\n\t'((nil) -> never) & ((number) -> number)'; \nthis is because \n\t * Expected the 1st parameter to be a supertype of `nil`, but got `number`\n\t * Expected the 1st parameter to be a supertype of `number`, but got `nil`",
      },
      {
        error: 1,
        message: "Expected this to be\n\t'(number?) -> never'\nbut got\n\t'((nil) -> never) & ((number) -> number)'; \nthis is because \n\t * Expected the 1st parameter to be a supertype of `nil`, but got `number`\n\t * Expected the 1st parameter to be a supertype of `number`, but got `nil`\n\t * Expected the return type to be `never`, but got `number`",
      },
    ],
  },
  {
    name: "overloadeded_functions_with_never_arguments",
    fixture: "Fixture",
    source: `
        function f<a...,b...>()
            function g(x : ((number) -> number?) & ((never) -> string?))
                local y : (never) -> nil = x -- OK
                local z : (number?) -> nil = x -- Not OK
            end
        end
    `,
    expect: [
      {
        error: 0,
        message: "Expected this to be\n\t'(never) -> nil'\nbut got\n\t'((never) -> string?) & ((number) -> number?)'; \nthis is because \n\t * Expected the return type to be `nil`, but got `number`\n\t * Expected the return type to be `nil`, but got `string`",
      },
      {
        error: 1,
        message: "Expected this to be\n\t'(number?) -> nil'\nbut got\n\t'((never) -> string?) & ((number) -> number?)'; \nthis is because \n\t * Expected the 1st parameter to be a supertype of `nil`, but got `never`\n\t * Expected the 1st parameter to be a supertype of `nil`, but got `number`\n\t * Expected the 1st parameter to be a supertype of `number`, but got `never`\n\t * Expected the return type to be `nil`, but got `number`\n\t * Expected the return type to be `nil`, but got `string`",
      },
    ],
  },
  {
    name: "overloadeded_functions_with_overlapping_results_and_variadics",
    fixture: "Fixture",
    skip: { newSolver: NEW_SOLVER_GUARD_REASON },
    source: `
        function f(x : ((string?) -> (string | number)) & ((number?) -> ...number))
            local y : ((nil) -> (number, number?)) = x -- OK
            local z : ((string | number) -> (number, number?)) = x -- Not OK
        end
    `,
    expect: [],
  },
  {
    name: "overloadeded_functions_with_weird_typepacks_1",
    fixture: "Fixture",
    source: `
        function f<a...,b...>()
            function g(x : (() -> a...) & (() -> b...))
                local y : (() -> b...) & (() -> a...) = x -- OK
                local z : () -> () = x -- Not OK
            end
        end
    `,
    expect: [{ errors: 0 }],
  },
  {
    name: "overloadeded_functions_with_weird_typepacks_2",
    fixture: "Fixture",
    source: `
        function f<a...,b...>()
            function g(x : ((a...) -> ()) & ((b...) -> ()))
                local y : ((b...) -> ()) & ((a...) -> ()) = x -- OK
                local z : () -> () = x -- Not OK
            end
        end
    `,
    expect: [
      { errors: 1 },
      { error: 0, code: "TypeMismatch", fields: { wantedType: "() -> ()", givenType: "((a...) -> ()) & ((b...) -> ())" } },
    ],
  },
  {
    name: "overloadeded_functions_with_weird_typepacks_3",
    fixture: "Fixture",
    source: `
        function f<a...>()
            function g(x : (() -> a...) & (() -> (number?,a...)))
                local y : (() -> (number?,a...)) & (() -> a...) = x -- OK
                local z : () -> (number) = x -- Not OK
            end
        end
    `,
    expect: [
      { errors: 1 },
      { error: 0, code: "TypeMismatch", fields: { wantedType: "() -> number", givenType: "(() -> (a...)) & (() -> (number?, a...))" } },
    ],
  },
  {
    name: "overloadeded_functions_with_weird_typepacks_4",
    fixture: "Fixture",
    source: `
        function f<a...>()
            function g(x : ((a...) -> ()) & ((number,a...) -> number))
                local y : ((number,a...) -> number) & ((a...) -> ()) = x -- OK
                local z : (number?) -> () = x -- Not OK
            end
        end
    `,
    expect: [
      { errors: 1 },
      {
        error: 0,
        code: "TypeMismatch",
        fields: { wantedType: "(number?) -> ()", givenType: "((a...) -> ()) & ((number, a...) -> number)" },
        message: "Expected this to be\n\t'(number?) -> ()'\nbut got\n\t'((a...) -> ()) & ((number, a...) -> number)'; \nthis is because \n\t * Expected the 1st parameter to be a supertype of `nil`, but got `number`\n\t * Expected the return types to be `()`, but got `number`\n\t * the parameter type pack tail is `a...` and the parameter types are `number?`, and `a...` is not a supertype of `number?`\n\t * the parameter type pack tail is `a...` and the parameters from the 1st onward are `number?`, and `a...` is not a supertype of `number?`",
      },
    ],
  },
  {
    name: "intersect_metatables",
    fixture: "BuiltinsFixture",
    skip: { newSolver: "upstream returns before checking: CLI-117121 - Intersection of types are not compatible with the equivalent alias" },
    source: `
            function f(a: string?, b: string?)
                local x = setmetatable({}, { p = 5, q = a })
                local y = setmetatable({}, { q = b, r = "hi" })
                local z = setmetatable({}, { p = 5, q = nil, r = "hi" })

                type X = typeof(x)
                type Y = typeof(y)
                type Z = typeof(z)

                function g(xy: X&Y, yx: Y&X): (Z, Z)
                    return xy, yx
                end

                g(z, z)
            end
        `,
    expect: [{ errors: 0 }],
  },
  {
    name: "intersect_metatable_subtypes",
    fixture: "BuiltinsFixture",
    source: `
        local x = setmetatable({ a = 5 }, { p = 5 })
        local y = setmetatable({ b = "hi" }, { p = 5, q = "hi" })
        local z = setmetatable({ a = 5, b = "hi" }, { p = 5, q = "hi" })

        type X = typeof(x)
        type Y = typeof(y)
        type Z = typeof(z)

        function f(xy: X&Y, yx: Y&X): (Z, Z)
            return xy, yx
        end

        f(z, z)
    `,
    expect: [{ errors: 0 }],
  },
  {
    name: "intersect_metatables_with_properties",
    fixture: "BuiltinsFixture",
    source: `
        local x = setmetatable({ a = 5 }, { p = 5 })
        local y = setmetatable({ b = "hi" }, { q = "hi" })
        local z = setmetatable({ a = 5, b = "hi" }, { p = 5, q = "hi" })

        type X = typeof(x)
        type Y = typeof(y)
        type Z = typeof(z)

        function f(xy: X&Y): Z
            return xy
        end

        f(z)
    `,
    expect: [{ errors: 0 }],
  },
  {
    name: "intersect_metatable_with_table",
    fixture: "BuiltinsFixture",
    source: `
            local x = setmetatable({ a = 5 }, { p = 5 })
            local z = setmetatable({ a = 5, b = "hi" }, { p = 5 })

            type X = typeof(x)
            type Y = { b : string }
            type Z = typeof(z)

            function f(xy: X&Y, yx: Y&X): (Z, Z)
                return xy, yx
            end

            f(z, z)
        `,
    expect: [{ errors: 0 }],
  },
  {
    name: "CLI-44817",
    fixture: "Fixture",
    source: `
        type X = {x: number}
        type Y = {y: number}
        type Z = {z: number}

        type XY = {x: number, y: number}
        type XYZ = {x:number, y: number, z: number}

        function f(xy: XY, xyz: XYZ): (X&Y, X&Y&Z)
            return xy, xyz
        end

        local xNy, xNyNz = f({x = 0, y = 0}, {x = 0, y = 0, z = 0})

        local t1: XY = xNy -- Type 'X & Y' could not be converted into 'XY'
        local t2: XY = xNyNz -- Type 'X & Y & Z' could not be converted into 'XY'
        local t3: XYZ = xNyNz -- Type 'X & Y & Z' could not be converted into 'XYZ'
    `,
    expect: [{ errors: 0 }],
  },
  {
    name: "less_greedy_unification_with_intersection_types",
    fixture: "Fixture",
    ignoreMissingAnnotations: true,
    source: `
        local function f(t): { x: number } & { x: string }
            local x = t.x
            return t
        end
    `,
    expect: [{ errors: 3 }, { type: "f", equals: "(never) -> { x: number } & { x: string }" }],
  },
  {
    name: "less_greedy_unification_with_intersection_types_2",
    fixture: "Fixture",
    ignoreMissingAnnotations: true,
    source: `
        local function f(t: { x: number } & { x: string })
            return t.x
        end
    `,
    expect: [{ errors: 0 }, { type: "f", equals: "({ x: number } & { x: string }) -> never" }],
  },
  {
    name: "index_property_table_intersection_1",
    fixture: "BuiltinsFixture",
    ignoreMissingAnnotations: true,
    source: `
type Foo = {
	Bar: string,
} & { Baz: number }

function f(x: Foo)
    return x.Bar
end
    `,
    expect: [{ errors: 0 }],
  },
  {
    name: "index_property_table_intersection_2",
    fixture: "BuiltinsFixture",
    ignoreMissingAnnotations: true,
    source: `
        type Foo = {
            Bar: string,
        } & { Baz: number }

        function f(x: Foo)
            return x["Bar"]
        end
    `,
    expect: [{ errors: 0 }],
  },
  {
    name: "cli_80596_simplify_degenerate_intersections",
    fixture: "Fixture",
    flags: { DebugLuauForceOldSolver: false },
    source: `
        type A = {
            x: number?,
        }

        type B = {
            x: number?,
        }

        type C = A & B

        function f(obj: C): number
            return obj.x or 3
        end
    `,
    expect: [{ errors: 0 }],
  },
  {
    name: "cli_80596_simplify_more_realistic_intersections",
    fixture: "Fixture",
    flags: { DebugLuauForceOldSolver: false },
    source: `
        type A = {
            x: number?,
            y: string?,
        }

        type B = {
            x: number?,
            z: string?,
        }

        type C = A & B

        function f(obj: C): number
            return obj.x or 3
        end
    `,
    expect: [{ errors: 0 }],
  },
  {
    name: "narrow_intersection_nevers",
    fixture: "BuiltinsFixture",
    flags: { DebugLuauForceOldSolver: false },
    definitions: [`
        declare extern type Player with
            Character: unknown
        end
    `],
    source: `
        local function foo(player: Player?)
            if player and player.Character then
                print(player.Character)
            end
        end
    `,
    expect: [{ errors: 0 }, { typeAt: [3, 23], equals: "Player & { read Character: ~(false?) }" }],
  },
  {
    name: "bounds_propagate_into_free_intersection_bounds",
    fixture: "BuiltinsFixture",
    source: `
        local function f<T>(a: T & string): T
            return a
        end

        local b = f("hello")
        local c = f(("world" :: string))
    `,
    expect: [{ errors: 0 }, { type: "b", equals: "string" }, { type: "c", equals: "string" }],
  },
]);
