import { NEW_SOLVER_GUARD_REASON, portUpstreamFile } from "./portedCases";

portUpstreamFile("TypeInfer.unionTypes.test.cpp", [
  {
    name: "fuzzer_union_with_one_part_assertion",
    fixture: "Fixture",
    source: `
local _ = {},nil
repeat

_,_ = if _.number == "" or _.number or _._ then
             _
      elseif _.__index == _._G then
            tostring
      elseif _ then
             _
      else
           \`\`,_._G

until _._
    `,
    expect: [],
  },
  {
    name: "return_types_can_be_disjoint",
    fixture: "Fixture",
    source: `
        local count = 0
        function most_of_the_natural_numbers(): number?
            if count < 10 then
                count = count + 1
                return count
            else
                return nil
            end
        end
    `,
    expect: [{ errors: 0 }, { type: "most_of_the_natural_numbers", kind: "FunctionType" }],
  },
  {
    name: "return_types_can_be_disjoint_using_compound_assignment",
    fixture: "Fixture",
    source: `
        local count = 0
        function most_of_the_natural_numbers(): number?
            if count < 10 then
                -- count = count + 1
                count += 1
                return count
            else
                return nil
            end
        end
    `,
    expect: [{ errors: 0 }, { type: "most_of_the_natural_numbers", kind: "FunctionType" }],
  },
  {
    name: "allow_specific_assign",
    fixture: "Fixture",
    source: `
        local a:number|string = 22
    `,
    expect: [{ errors: 0 }],
  },
  {
    name: "allow_more_specific_assign",
    fixture: "Fixture",
    source: `
        function f(a: number | string, b: (number | string)?)
            b = a
        end
    `,
    expect: [{ errors: 0 }],
  },
  {
    name: "disallow_less_specific_assign",
    fixture: "Fixture",
    source: `
        function f(a: number, b: number | string)
            a = b
        end
    `,
    expect: [{ errors: 1 }],
  },
  {
    name: "optional_arguments",
    fixture: "Fixture",
    source: `
        function f(a:string, b:string?)
        end
        f("s")
    `,
    expect: [{ errors: 0 }],
  },
  {
    name: "optional_arguments_table",
    fixture: "Fixture",
    source: `
        local a:{a:string, b:string?}
        a = {a="ok"}
    `,
    expect: [{ errors: 0 }],
  },
  {
    name: "optional_arguments_table2",
    fixture: "Fixture",
    source: `
        local a:{a:string, b:string}
        a = {a=""}
    `,
    expect: [{ errors: "some" }],
  },
  {
    name: "error_takes_optional_arguments",
    fixture: "BuiltinsFixture",
    source: `
        error("message")
        error("message", 2)
    `,
    expect: [{ errors: 0 }],
  },
  {
    name: "error_optional_argument_enforces_type",
    fixture: "Fixture",
    source: `
        error("message", "2")
    `,
    expect: [{ errors: 1 }],
  },
  {
    name: "index_on_a_union_type_with_property_guaranteed_to_exist",
    fixture: "Fixture",
    ignoreMissingAnnotations: true,
    source: `
        type A = {x: number}
        type B = {x: number}

        function f(t: A | B)
            return t.x
        end
    `,
    expect: [{ errors: 0 }, { type: "f", equals: "(A | B) -> number" }],
  },
  {
    name: "index_on_a_union_type_with_mixed_types",
    fixture: "Fixture",
    ignoreMissingAnnotations: true,
    source: `
        type A = {x: number}
        type B = {x: string}

        function f(t: A | B)
            return t.x
        end
    `,
    expect: [{ errors: 0 }, { type: "f", equals: "(A | B) -> number | string" }],
  },
  {
    name: "index_on_a_union_type_works_at_arbitrary_depth",
    fixture: "Fixture",
    ignoreMissingAnnotations: true,
    source: `
        type A = {x: {y: {z: {thing: number}}}}
        type B = {x: {y: {z: {thing: string}}}}

        function f(t: A | B)
            return t.x.y.z.thing
        end
    `,
    expect: [{ errors: 0 }, { type: "f", equals: "(A | B) -> number | string" }],
  },
  {
    name: "index_on_a_union_type_with_one_optional_property",
    fixture: "Fixture",
    ignoreMissingAnnotations: true,
    source: `
        type A = {x: number}
        type B = {x: number?}

        function f(t: A | B)
            return t.x
        end
    `,
    expect: [{ errors: 0 }, { type: "f", equals: "(A | B) -> number?" }],
  },
  {
    name: "index_on_a_union_type_with_missing_property",
    fixture: "Fixture",
    ignoreMissingAnnotations: true,
    source: `
        type A = {x: number}
        type B = {}

        function f(t: A | B)
            return t.x
        end
    `,
    expect: [
      { errors: 1 },
      { error: 0, code: "MissingUnionProperty", message: "Key 'x' is missing from 'B' in the type 'A | B'" },
      { type: "f", equals: "(A | B) -> number" },
    ],
  },
  {
    name: "index_on_a_union_type_with_one_property_of_type_any",
    fixture: "Fixture",
    ignoreMissingAnnotations: true,
    source: `
        type A = {x: number}
        type B = {x: any}

        function f(t: A | B)
            return t.x
        end
    `,
    expect: [{ errors: 0 }, { type: "f", equals: "(A | B) -> any" }],
  },
  {
    name: "union_equality_comparisons",
    fixture: "Fixture",
    source: `
        type A = number | string | nil
        type B = number | nil
        type C = number | boolean

        function f(a: A, b: B, c: C)
            local n = 1

            local x = a == b
            local y = a == n
            local z = a == c
        end
    `,
    expect: [{ errors: 0 }],
  },
  {
    name: "optional_union_members",
    fixture: "Fixture",
    ignoreMissingAnnotations: true,
    source: `
        local a = { a = { x = 1, y = 2 }, b = 3 }
        type A = typeof(a)
        function f(b: A?)
            return b.a.y
        end
    `,
    expect: [
      { errors: 1 },
      { error: 0, message: "Value of type 'A?' could be nil" },
      { type: "f", equals: "(A?) -> number" },
    ],
  },
  {
    name: "optional_union_functions",
    fixture: "Fixture",
    ignoreMissingAnnotations: true,
    source: `
        local a = {}
        function a.foo(x:number, y:number) return x + y end
        type A = typeof(a)
        function f(b: A?)
            return b.foo(1, 2)
        end
    `,
    expect: [
      { errors: 1 },
      { error: 0, message: "Value of type 'A?' could be nil" },
      { type: "f", equals: "(A?) -> number" },
    ],
  },
  {
    name: "optional_union_methods",
    fixture: "Fixture",
    ignoreMissingAnnotations: true,
    source: `
        local a = {}
        function a:foo(x:number, y:number) return x + y end
        type A = typeof(a)
        function f(b: A?)
            return b:foo(1, 2)
        end
    `,
    expect: [
      { errors: 1 },
      { error: 0, message: "Value of type 'A?' could be nil" },
      { type: "f", equals: "(A?) -> number" },
    ],
  },
  {
    name: "optional_union_follow",
    fixture: "Fixture",
    ignoreMissingAnnotations: true,
    source: `
        local y: number? = 2
        local x = y
        function f(a: number, b: number?, c: number?) return -a end
        return f()
    `,
    expect: [{ errors: 1 }, { error: 0, code: "CountMismatch", fields: { expected: 1, actual: 0, isVariadic: false } }],
  },
  {
    name: "optional_field_access_error",
    fixture: "Fixture",
    source: `
        type A = { x: number }
        function f(b: A?)
            local c = b.x
            local d = b.y
        end
    `,
    expect: [
      { errors: 3 },
      { error: 0, message: "Value of type 'A?' could be nil" },
      { error: 1, message: "Value of type 'A?' could be nil" },
      { error: 2, message: "Key 'y' not found in table 'A'" },
    ],
  },
  {
    name: "optional_index_error",
    fixture: "Fixture",
    source: `
        type A = {number}
        function f(a: A?)
            local b = a[1]
        end
    `,
    expect: [{ errors: 1 }, { error: 0, message: "Value of type 'A?' could be nil" }],
  },
  {
    name: "optional_call_error",
    fixture: "Fixture",
    source: `
        type A = (number) -> number
        function f(a: A?)
            local b = a(4)
        end
    `,
    expect: [{ errors: 1 }, { error: 0, message: "Value of type '((number) -> number)?' could be nil" }],
  },
  {
    name: "optional_assignment_errors",
    fixture: "Fixture",
    source: `
        type A = { x: number }
        function f(a: A?)
            a.x = 2
        end
    `,
    expect: [{ errors: 1 }, { error: 0, message: "Value of type 'A?' could be nil" }],
  },
  {
    name: "optional_assignment_errors_2",
    fixture: "Fixture",
    source: `
        type A = { x: number } & { y: number }
        function f(a: A?)
            a.x = 2
        end
    `,
    expect: [{ errors: 1 }, { error: 0, message: "Value of type '({ x: number } & { y: number })?' could be nil" }],
  },
  {
    name: "optional_length_error",
    fixture: "Fixture",
    flags: { DebugLuauForceOldSolver: false },
    source: `
        type A = {number}
        function f(a: A?)
            local b = #a
        end
    `,
    expect: [
      { errors: 2 },
      { error: 0, message: "Operator '#' could not be applied to operand of type A?; there is no corresponding overload for __len" },
      { error: 1, message: "Value of type 'A?' could be nil" },
    ],
  },
  {
    name: "optional_missing_key_error_details",
    fixture: "Fixture",
    source: `
        type A = { x: number, y: number }
        type B = { x: number, y: number }
        type C = { x: number }
        type D = { x: number }

        function f(a: A | B | C | D)
            local y = a.y
            local z = a.z
        end

        function g(c: A | B | C | D | nil)
            local d = c.y
        end
    `,
    expect: [
      { errors: 4 },
      { error: 0, message: "Key 'y' is missing from 'C', 'D' in the type 'A | B | C | D'" },
      { error: 1, message: "Type 'A | B | C | D' does not have key 'z'" },
      { error: 2, message: "Value of type '(A | B | C | D)?' could be nil" },
      { error: 3, message: "Key 'y' is missing from 'C', 'D' in the type 'A | B | C | D'" },
    ],
  },
  {
    name: "optional_iteration",
    fixture: "Fixture",
    source: `
function foo(values: {number}?)
    local s = 0
    for _, value in values do
        s += value
    end
end
    `,
    expect: [{ errors: 1 }, { error: 0, message: "Value of type '{number}?' could be nil" }],
  },
  {
    name: "unify_unsealed_table_union_check",
    fixture: "Fixture",
    skip: { newSolver: NEW_SOLVER_GUARD_REASON },
    checks: [
      {
        source: `
local x = { x = 3 }
type A = number?
type B = string?
local y: { x: number, y: A | B }
y = x
    `,
        expect: [],
      },
      {
        source: `
local x = { x = 3 }

local a: number? = 2
local y = {}
y.x = 2
y.y = a

y = x
    `,
        expect: [],
      },
    ],
  },
  {
    name: "unify_sealed_table_union_check",
    fixture: "Fixture",
    source: `
 -- the difference between this and unify_unsealed_table_union_check is the type annotation on x
local t = { x = 3, y = true }
local x: { x: number } = t
type A = number?
type B = string?
local y: { x: number, y: A | B }
-- Shouldn't typecheck!
y = x
-- If it does, we can convert any type to any other type
y.y = 5
local oh : boolean = t.y
    `,
    expect: [{ errors: "some" }],
  },
  {
    name: "error_detailed_union_part",
    fixture: "Fixture",
    source: `
type X = { x: number }
type Y = { y: number }
type Z = { z: number }

type XYZ = X | Y | Z

function f(a: XYZ)
    local b: { w: number } = a
end
    `,
    expect: [
      { errors: 1 },
      {
        error: 0,
        message: "Expected this to be '{ w: number }', but got 'X | Y | Z'; \nthis is because \n\t * `X` is not a subtype of `{ w: number }`\n\t * `Y` is not a subtype of `{ w: number }`\n\t * `Z` is not a subtype of `{ w: number }`",
      },
    ],
  },
  {
    name: "error_detailed_union_all",
    fixture: "Fixture",
    source: `
        type X = { x: number }
        type Y = { y: number }
        type Z = { z: number }

        type XYZ = X | Y | Z

        local a: XYZ = { w = 4 }
    `,
    expect: [{ errors: 1 }, { error: 0, message: "Expected this to be 'X | Y | Z', but got '{ w: number }'" }],
  },
  {
    name: "error_detailed_optional",
    fixture: "Fixture",
    source: `
type X = { x: number }

local a: X? = { w = 4 }
    `,
    expect: [
      { errors: 1 },
      { error: 0, message: "Table type '{ w: number }' not compatible with type 'X' because the former is missing field 'x'" },
    ],
  },
  {
    name: "dont_allow_cyclic_unions_to_be_inferred",
    fixture: "Fixture",
    ignoreMissingAnnotations: true,
    source: `
        --!strict

        function f(a, b)
            a:g(b or {})
            a:g(b)
        end
    `,
    expect: [{ errors: 0 }],
  },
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
  {
    name: "table_union_write_indirect",
    fixture: "BuiltinsFixture",
    skip: { newSolver: NEW_SOLVER_GUARD_REASON },
    source: `
        type A = { x: number, y: (number) -> string } | { z: number, y: (number) -> string }

        function f(a: A)
            function a.y(x)
                return tostring(x * 2)
            end

            function a.y(x: string): number
                return tonumber(x) or 0
            end
        end
    `,
    expect: [],
  },
  {
    name: "union_true_and_false",
    fixture: "Fixture",
    source: `
        function f(x : boolean)
            local y1 : (true | false) = x -- OK
            local y2 : (true | false | (string & number)) = x -- OK
            local y3 : (true | (string & number) | false) = x -- OK
            local y4 : (true | (boolean & true) | false) = x -- OK
        end
    `,
    expect: [{ errors: 0 }],
  },
  {
    name: "union_of_functions",
    fixture: "Fixture",
    source: `
        function f(x : (number) -> number?)
            local y : ((number?) -> number?) | ((number) -> number) = x -- OK
        end
     `,
    expect: [{ errors: 0 }],
  },
  {
    name: "union_of_generic_functions",
    fixture: "Fixture",
    source: `
        function f(x : <a>(a) -> a?)
            local y : (<a>(a?) -> a?) | (<b>(b) -> b) = x -- Not OK
        end
     `,
    expect: [{ errors: "some" }],
  },
  {
    name: "union_of_generic_typepack_functions",
    fixture: "Fixture",
    source: `
        function f(x : <a...>(number, a...) -> (number?, a...))
            local y : (<a...>(number?, a...) -> (number?, a...)) | (<b...>(number, b...) -> (number, b...)) = x -- Not OK
        end
     `,
    expect: [{ errors: "some" }],
  },
  {
    name: "union_of_functions_mentioning_generics",
    fixture: "Fixture",
    skip: { newSolver: NEW_SOLVER_GUARD_REASON },
    source: `
        function f<a,b>()
            function g(x : (a) -> a?)
                local y : ((a?) -> nil) | ((a) -> a) = x -- OK
                local z : ((b?) -> nil) | ((b) -> b) = x -- Not OK
            end
        end
    `,
    expect: [],
  },
  {
    name: "union_of_functions_mentioning_generic_typepacks",
    fixture: "Fixture",
    skip: { newSolver: NEW_SOLVER_GUARD_REASON },
    source: `
        function f<a...>()
            function g(x : (number, a...) -> (number?, a...))
                local y : ((number | string, a...) -> (number, a...)) | ((number?, a...) -> (nil, a...)) = x -- OK
                local z : ((number) -> number) | ((number?, a...) -> (number?, a...)) = x -- Not OK
            end
        end
    `,
    expect: [],
  },
  {
    name: "union_of_functions_with_mismatching_arg_arities",
    fixture: "Fixture",
    skip: { newSolver: NEW_SOLVER_GUARD_REASON },
    source: `
        function f(x : (number) -> number?)
            local y : ((number?) -> number) | ((number | string) -> nil) = x -- OK
            local z : ((number, string?) -> number) | ((number) -> nil) = x -- Not OK
        end
     `,
    expect: [],
  },
  {
    name: "union_of_functions_with_mismatching_result_arities",
    fixture: "Fixture",
    skip: { newSolver: NEW_SOLVER_GUARD_REASON },
    source: `
        function f(x : () -> (number | string))
            local y : (() -> number) | (() -> string) = x -- OK
            local z : (() -> number) | (() -> (string, string)) = x -- Not OK
        end
     `,
    expect: [],
  },
  {
    name: "union_of_functions_with_variadics",
    fixture: "Fixture",
    skip: { newSolver: NEW_SOLVER_GUARD_REASON },
    source: `
        function f(x : (...nil) -> (...number?))
            local y : ((...string?) -> (...number)) | ((...number?) -> nil) = x -- OK
            local z : ((...string?) -> (...number)) | ((...string?) -> nil) = x -- OK
        end
     `,
    expect: [],
  },
  {
    name: "union_of_functions_with_mismatching_arg_variadics",
    fixture: "Fixture",
    source: `
        function f(x : (number) -> ())
            local y : ((number?) -> ()) | ((...number) -> ()) = x -- OK
            local z : ((number?) -> ()) | ((...number?) -> ()) = x -- Not OK
        end
     `,
    expect: [
      { errors: 1 },
      { error: 0, message: "Expected this to be\n\t'((...number?) -> ()) | ((number?) -> ())'\nbut got\n\t'(number) -> ()'" },
    ],
  },
  {
    name: "union_of_functions_with_mismatching_result_variadics",
    fixture: "Fixture",
    skip: { newSolver: NEW_SOLVER_GUARD_REASON },
    source: `
        function f(x : () -> (number?, ...number))
            local y : (() -> (...number)) | (() -> nil) = x -- OK
            local z : (() -> (...number)) | (() -> number) = x -- OK
        end
     `,
    expect: [],
  },
  {
    name: "less_greedy_unification_with_union_types",
    fixture: "Fixture",
    flags: { LuauIterativeTypeSearcher: true },
    ignoreMissingAnnotations: true,
    source: `
        local function f(t): { x: number } | { x: string }
            local x = t.x
            return t
        end
    `,
    expect: [
      { errors: 0 },
      {
        type: "f",
        equals: "(({ read x: unknown } & { x: number }) | ({ read x: unknown } & { x: string })) -> { x: number } | { x: string }",
      },
    ],
  },
  {
    name: "less_greedy_unification_with_union_types_2",
    fixture: "Fixture",
    ignoreMissingAnnotations: true,
    source: `
        local function f(t: { x: number } | { x: string })
            return t.x
        end
    `,
    expect: [{ errors: 0 }, { type: "f", equals: "({ x: number } | { x: string }) -> number | string" }],
  },
  {
    name: "union_table_any_property",
    fixture: "Fixture",
    ignoreMissingAnnotations: true,
    source: `
        function f(x)
            -- x : X
            -- sup : { p : { q : X } }?
            local sup = if true then { p = { q = x } } else nil
            local sub : { p : any }
            sup = nil
            sup = sub
        end
    `,
    expect: [{ errors: 0 }],
  },
  {
    name: "union_function_any_args",
    fixture: "Fixture",
    skip: { newSolver: NEW_SOLVER_GUARD_REASON },
    source: `
        function f(sup : ((...any) -> (...any))?, sub : ((number) -> (...any)))
            sup = sub
        end
    `,
    expect: [],
  },
  {
    name: "optional_any",
    fixture: "Fixture",
    source: `
        function f(sup : any?, sub : number)
            sup = sub
        end
    `,
    expect: [{ errors: 0 }],
  },
  {
    name: "generic_function_with_optional_arg",
    fixture: "Fixture",
    skip: { newSolver: NEW_SOLVER_GUARD_REASON },
    source: `
        function f<T>(x : T?) : {T}
            local result = {}
            if x then
                result[1] = x
            end
            return result
        end
        local t : {string} = f(nil)
    `,
    expect: [],
  },
  {
    name: "lookup_prop_of_intersection_containing_unions",
    fixture: "Fixture",
    ignoreMissingAnnotations: true,
    source: `
        local function mergeOptions<T>(options: T & ({} | {}))
            return options.variables
        end
    `,
    expect: [{ errors: 1 }, { error: 0, code: "UnknownProperty", fields: { key: "variables" } }],
  },
  {
    name: "suppress_errors_for_prop_lookup_of_a_union_that_includes_error",
    fixture: "Fixture",
    flags: { DebugLuauForceOldSolver: false },
    hiddenTypes: true,
    source: `
        function f(a: err | Not<nil>)
            local b = a.foo
        end
    `,
    expect: [{ errors: 0 }],
  },
  {
    name: "handle_multiple_optionals",
    fixture: "BuiltinsFixture",
    source: `
        function f(a: string??)
            if a then
                print(a:sub(1,1))
            end
        end
    `,
    expect: [{ errors: 0 }],
  },
  {
    name: "bounds_propagate_into_free_union_bounds",
    fixture: "BuiltinsFixture",
    source: `
        local function unwrap<T>(a: T?): T
            if a == nil then
                error("Unexpected nil!")
            end
            return a
        end

        local b = unwrap(42)
        local c = unwrap(true)
    `,
    expect: [{ errors: 0 }, { type: "b", equals: "number" }, { type: "c", equals: "boolean" }],
  },
  {
    name: "oss_2134",
    fixture: "Fixture",
    ignoreMissingAnnotations: true,
    source: `
        local function addIndex <A, B, C> (op: ((value: A) -> B, array: {A}) -> {C})
            return function <K> (idxOp: (key: K, value: A) -> B, tbl: { [K]: A })
                return {} :: { [K]: C }
            end
        end

        local function filter <A, K> (predicate: (value: A) -> boolean, tbl: {[K]: A })
            return {} :: { A }
        end

        local function map <A, B, K> (mapper: (value: A) -> B, tbl: {[K]: A })
            return {} :: { B }
        end

        local function filterWithIndex(index: string, value: string): boolean
            return true :: boolean
        end

        local function mapWithIndex(index: string, value: string): string
            return "" :: string
        end

        local myArr = {first = "hi", second = "there", third = "what"}

        local filterTest = addIndex(filter)
        local filterResult = filterTest(filterWithIndex, myArr)

        local mapTest = addIndex(map)
        local mapResult = mapTest(mapWithIndex, myArr)
    `,
    expect: [{ errors: 0 }],
  },
  {
    name: "oss_2393",
    fixture: "Fixture",
    ignoreMissingAnnotations: true,
    source: `
        --!strict

        type Example<T> = {
            foo: () -> T,
            bar: (T?) -> ()
        }

        local ex = {} :: Example<string>

        local function process<T>(ref: Example<T>)
            return ref
        end

        process(ex)
    `,
    expect: [{ errors: 0 }],
  },
  {
    name: "oss_2025",
    fixture: "BuiltinsFixture",
    source: `
        type a = { property: string }

        local foo: {a} = {}
        local bar: any = {}

        local baz: a? = bar.test

        table.insert(foo, bar)
    `,
    expect: [{ errors: 0 }],
  },
]);
