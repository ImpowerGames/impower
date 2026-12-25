import { NEW_SOLVER_GUARD_REASON, portUpstreamFile } from "./portedCases";

portUpstreamFile("TypeInfer.functions.test.cpp", [
  {
    name: "general_case_table_literal_blocks",
    fixture: "Fixture",
    ignoreMissingAnnotations: true,
    source: `
--!strict
function f(x : {[any]: number})
   return x
end

local Foo = {bar = "$$$"}

f({[Foo.bar] = 0})
`,
    expect: [{ errors: 0 }],
  },
  {
    name: "overload_resolution",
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
      { type: "foo", kind: "FunctionType" },
      { type: "foo", equals: "(((number) -> string) & ((string) -> number)) -> (string, number)" },
    ],
  },
  {
    name: "tc_function",
    fixture: "Fixture",
    ignoreMissingAnnotations: true,
    source: "function five() return 5 end",
    expect: [{ errors: 0 }, { type: "five", kind: "FunctionType" }],
  },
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
    expect: [{ errors: 1 }, { error: 0, code: "TypeMismatch", fields: { wantedType: "number", givenType: "boolean" } }],
  },
  {
    name: "cannot_hoist_interior_defns_into_signature",
    fixture: "Fixture",
    source: `
        local function f(x: T)
            type T = number
        end
    `,
    expect: [
      { errors: 1 },
      { error: 0, code: "UnknownSymbol", location: [1, 28, 1, 29], fields: { name: "T", context: "Type" } },
    ],
  },
  {
    name: "infer_return_type",
    fixture: "Fixture",
    ignoreMissingAnnotations: true,
    source: "function take_five() return 5 end",
    expect: [
      { errors: 0 },
      { type: "take_five", kind: "FunctionType" },
      { type: "take_five", path: [{ result: 0 }], equals: "number" },
    ],
  },
  {
    name: "infer_from_function_return_type",
    fixture: "Fixture",
    ignoreMissingAnnotations: true,
    source: "function take_five() return 5 end    local five = take_five()",
    expect: [{ errors: 0 }, { type: "five", equals: "number" }],
  },
  {
    name: "infer_that_function_does_not_return_a_table",
    fixture: "Fixture",
    ignoreMissingAnnotations: true,
    source: `
        function take_five()
            return 5
        end

        take_five().prop = 888
    `,
    expect: [
      { errors: 1 },
      { error: 0, code: "NotATable", location: [5, 8, 5, 24] },
      { diagnosticType: [0, "ty"], sameAs: { builtin: "number" } },
    ],
  },
  {
    name: "generalize_table_property",
    fixture: "Fixture",
    source: `
        local T = {}

        T.foo = function(x)
            return x
        end
    `,
    expect: [
      { errors: 0 },
      { type: "T", kind: "TableType" },
      { type: "T", path: [{ property: "foo" }], equals: "<T>(T) -> T" },
    ],
  },
  {
    name: "vararg_functions_should_allow_calls_of_any_types_and_size",
    fixture: "Fixture",
    ignoreMissingAnnotations: true,
    source: `
        function f(...) end

        f(1)
        f("foo", 2)
    `,
    expect: [{ errors: 0 }],
  },
  {
    name: "vararg_function_is_quantified",
    fixture: "BuiltinsFixture",
    ignoreMissingAnnotations: true,
    source: `
        local T = {}
        function T.f(...)
            local result = {}

            for i = 1, select("#", ...) do
                local dictionary = select(i, ...)
                for key, value in pairs(dictionary) do
                    result[key] = value
                end
            end

            return result
        end

        return T
    `,
    expect: [
      { errors: 0 },
      { moduleReturn: true, path: [{ result: 0 }], kind: "TableType", hasProperty: ["f"] },
      { moduleReturn: true, path: [{ result: 0 }, { property: "f" }] },
    ],
  },
  {
    name: "list_only_alternative_overloads_that_match_argument_count",
    fixture: "Fixture",
    source: `
        local multiply: ((number)->number) & ((number)->string) & ((number, number)->number)
        multiply("")
    `,
    expect: [
      { errors: 2 },
      { error: 0, code: "MultipleNonviableOverloads", fields: { attemptedArgCount: 1 } },
      {
        error: 1,
        code: "ExtraInformation",
        fields: { message: "Available overloads: (number) -> number; and (number) -> string" },
      },
    ],
  },
  {
    name: "list_all_overloads_if_no_overload_takes_given_argument_count",
    fixture: "Fixture",
    source: `
        local multiply: ((number)->number) & ((number)->string) & ((number, number)->number)
        multiply()
    `,
    expect: [
      { errors: 2 },
      { error: 0, code: "GenericError", fields: { message: "No overload for function accepts 0 arguments." } },
      {
        error: 1,
        code: "ExtraInformation",
        fields: {
          message: "Available overloads: (number) -> number; (number) -> string; and (number, number) -> number",
        },
      },
    ],
  },
  {
    name: "dont_give_other_overloads_message_if_only_one_argument_matching_overload_exists",
    fixture: "Fixture",
    source: `
        local multiply: ((number)->number) & ((number)->string) & ((number, number)->number)
        multiply(1, "")
    `,
    expect: [
      { errors: 1 },
      { error: 0, code: "TypeMismatch" },
      { diagnosticType: [0, "wantedType"], sameAs: { builtin: "number" } },
      { diagnosticType: [0, "givenType"], sameAs: { builtin: "string" } },
    ],
  },
  {
    name: "infer_return_type_from_selected_overload",
    fixture: "Fixture",
    source: `
        type T = {method: ((T, number) -> number) & ((number) -> string)}
        local T: T

        local a = T.method(T, 4)
        local b = T.method(5)
    `,
    expect: [{ errors: 0 }, { type: "a", equals: "number" }, { type: "b", equals: "string" }],
  },
  {
    name: "too_many_arguments",
    fixture: "Fixture",
    skip: { newSolver: NEW_SOLVER_GUARD_REASON },
    source: `
        --!nonstrict

        function g(a: number) end

        g()

    `,
    expect: [],
  },
  {
    name: "too_many_arguments_error_location",
    fixture: "Fixture",
    ignoreMissingAnnotations: true,
    source: `
        --!strict

        function myfunction(a: number, b:number) end
        myfunction(1)

        function getmyfunction()
            return myfunction
        end
        getmyfunction()()
    `,
    expect: [
      { errors: 2 },
      { error: 0, location: [4, 8, 4, 18], code: "CountMismatch", fields: { expected: 2, actual: 1 } },
      { error: 1, location: [9, 8, 9, 23], code: "CountMismatch", fields: { expected: 2, actual: 0 } },
    ],
  },
  {
    name: "recursive_function",
    fixture: "Fixture",
    ignoreMissingAnnotations: true,
    source: `
        function count(n: number)
            if n == 0 then
                return 0
            else
                return count(n - 1)
            end
        end
    `,
    expect: [{ errors: 0 }],
  },
  {
    name: "lambda_form_of_local_function_cannot_be_recursive",
    fixture: "Fixture",
    source: `
        local f = function() return f() end
    `,
    expect: [{ errors: 1 }],
  },
  {
    name: "recursive_local_function",
    fixture: "Fixture",
    ignoreMissingAnnotations: true,
    source: `
        local function count(n: number)
            if n == 0 then
                return 0
            else
                return count(n - 1)
            end
        end
    `,
    expect: [{ errors: 0 }],
  },
  {
    name: "another_recursive_local_function",
    fixture: "Fixture",
    ignoreMissingAnnotations: true,
    source: `
        local count
        function count(n: number)
            if n == 0 then
                return 0
            else
                return count(n - 1)
            end
        end
    `,
    expect: [{ errors: 0 }],
  },
  {
    name: "recursive_calls_must_refer_to_the_ungeneralized_type",
    fixture: "BuiltinsFixture",
    source: `
        function foo()
            string.format('%s: %s', "51", foo())
        end
    `,
    expect: [],
  },
  {
    name: "cyclic_function_type_in_rets",
    fixture: "Fixture",
    ignoreMissingAnnotations: true,
    source: `
        function f()
            return f
        end
    `,
    expect: [{ errors: 0 }, { type: "f", equals: "t1 where t1 = () -> t1" }],
  },
  {
    name: "another_higher_order_function",
    fixture: "Fixture",
    ignoreMissingAnnotations: true,
    source: `
        local Get_des
        function Get_des(func)
            Get_des(func)
        end

        local function f(d)
            d:IsA("BasePart")
            d.Parent:FindFirstChild("Humanoid")
            d:IsA("Decal")
        end
        Get_des(f)

    `,
    expect: [{ errors: 0 }],
  },
  {
    name: "another_other_higher_order_function",
    fixture: "Fixture",
    ignoreMissingAnnotations: true,
    source: `
            local function f(d)
                d:foo()
                d:foo()
            end
        `,
    expect: [{ errors: 0 }],
  },
  {
    name: "local_function",
    fixture: "Fixture",
    ignoreMissingAnnotations: true,
    source: `
        function f()
            return 8
        end

        function g()
            local function f()
                return 'hello'
            end
            return f
        end

        local h = g()
    `,
    expect: [
      { errors: 0 },
      { type: "h", kind: "FunctionType" },
      { type: "h", path: [{ result: 0 }], equals: "string", kind: "PrimitiveType" },
    ],
  },
  {
    name: "func_expr_doesnt_leak_free",
    fixture: "Fixture",
    source: `
        local p = function(x) return x end
    `,
    expect: [
      { errors: 0 },
      { type: "p", kind: "FunctionType" },
      { type: "p", path: [{ result: 0 }], kind: "GenericType" },
    ],
  },
  {
    name: "first_argument_can_be_optional",
    fixture: "Fixture",
    ignoreMissingAnnotations: true,
    source: `
        local T = {}
        function T.new(a: number?, b: number?, c: number?) return 5 end
        local m = T.new()
    `,
    expect: [{ errors: 0 }],
  },
  {
    name: "it_is_ok_not_to_supply_enough_retvals",
    fixture: "Fixture",
    ignoreMissingAnnotations: true,
    source: `
        function get_two() return 5, 6 end

        local a = get_two()
    `,
    expect: [{ errors: 0 }],
  },
  {
    name: "duplicate_functions2",
    fixture: "Fixture",
    source: `
        function foo() end

        function bar()
            local function foo() end
        end
    `,
    expect: [{ errors: 0 }],
  },
  {
    name: "duplicate_functions_allowed_in_nonstrict",
    fixture: "Fixture",
    source: `
        --!nonstrict
        function foo() end

        function foo() end

        function bar()
            local function foo() end
        end
    `,
    expect: [{ errors: 0 }],
  },
  {
    name: "duplicate_functions_with_different_signatures_not_allowed_in_nonstrict",
    fixture: "Fixture",
    skip: { newSolver: NEW_SOLVER_GUARD_REASON },
    source: `
        --!nonstrict
        function foo(): number
            return 1
        end
        foo()

        function foo(n: number): number
            return 2
        end
        foo()
    `,
    expect: [],
  },
  {
    name: "complicated_return_types_require_an_explicit_annotation",
    fixture: "Fixture",
    source: `
        local i = 0
        function most_of_the_natural_numbers(): number?
            if i < 10 then
                i += 1
                return i
            else
                return nil
            end
        end
    `,
    expect: [
      { errors: 0 },
      { type: "most_of_the_natural_numbers", kind: "FunctionType" },
      { type: "most_of_the_natural_numbers", path: [{ result: 0 }], kind: "UnionType" },
    ],
  },
  {
    name: "infer_higher_order_function",
    fixture: "Fixture",
    ignoreMissingAnnotations: true,
    source: `
        function apply(f, x)
            return f(x)
        end
    `,
    expect: [
      { errors: 0 },
      { type: "apply", kind: "FunctionType", flattenedArguments: { length: 2 } },
      { type: "apply", path: [{ argument: 0 }], kind: "FunctionType", flattenedArguments: { length: 1 } },
      { type: "apply", path: [{ argument: 1 }], sameAs: { type: "apply", path: [{ argument: 0 }, { argument: 0 }] } },
    ],
  },
  {
    name: "higher_order_function_2",
    fixture: "Fixture",
    ignoreMissingAnnotations: true,
    source: `
        function bottomupmerge(comp, a, b, left, mid, right)
            local i, j = left, mid
            for k = left, right do
                if i < mid and (j > right or not comp(a[j], a[i])) then
                    b[k] = a[i]
                    i = i + 1
                else
                    b[k] = a[j]
                    j = j + 1
                end
            end
        end
    `,
    expect: [
      { errors: 0 },
      { type: "bottomupmerge", kind: "FunctionType", flattenedArguments: { length: 6 } },
      { type: "bottomupmerge", path: [{ argument: 0 }], kind: "FunctionType" },
    ],
  },
  {
    name: "higher_order_function_3",
    fixture: "Fixture",
    flags: { DebugLuauForceOldSolver: false },
    ignoreMissingAnnotations: true,
    source: `
        function swap(p)
            local t = p[0]
            p[0] = p[1]
            p[1] = t
            return nil
        end

        function swapTwice(p)
            swap(p)
            swap(p)
            return p
        end

        function swapTwiceOn(t: { number })
            swapTwice(t)
        end
    `,
    expect: [{ errors: 0 }, { type: "swapTwice", equals: "<T, U>({T} & {U}) -> {T} & {U}" }],
  },
  {
    name: "higher_order_function_4",
    fixture: "BuiltinsFixture",
    ignoreMissingAnnotations: true,
    source: `
        function bottomupmerge(comp, a, b, left, mid, right)
            local i, j = left, mid
            for k = left, right do
                if i < mid and (j > right or not comp(a[j], a[i])) then
                    b[k] = a[i]
                    i = i + 1
                else
                    b[k] = a[j]
                    j = j + 1
                end
            end
        end

        function mergesort<T>(arr: {T}, comp: (T, T) -> boolean)
            local work = {}
            for i = 1, #arr do
                work[i] = arr[i]
            end
            local width = 1
            while width < #arr do
                for i = 1, #arr, 2*width do
                    bottomupmerge(comp, arr, work, i, math.min(i+width, #arr), math.min(i+2*width-1, #arr))
                end
                local temp = work
                work = arr
                arr = temp
                width = width * 2
            end
            return arr
        end
    `,
    expect: [
      { errors: 0 },
      { type: "mergesort", kind: "FunctionType", flattenedArguments: { length: 2 } },
      { type: "mergesort", path: [{ argument: 0 }], kind: "TableType" },
      { type: "mergesort", path: [{ argument: 1 }], kind: "FunctionType", flattenedArguments: { length: 2 } },
      {
        type: "mergesort",
        path: [{ argument: 0 }, { indexer: "result" }],
        sameAs: { type: "mergesort", path: [{ argument: 1 }, { argument: 0 }] },
      },
      {
        type: "mergesort",
        path: [{ argument: 0 }, { indexer: "result" }],
        sameAs: { type: "mergesort", path: [{ argument: 1 }, { argument: 1 }] },
      },
    ],
  },
  {
    name: "mutual_recursion",
    fixture: "BuiltinsFixture",
    source: `
        --!strict

        function newPlayerCharacter()
            startGui() -- Unknown symbol 'startGui'
        end

        local characterAddedConnection: any
        function startGui()
            characterAddedConnection = game:GetService("Players").LocalPlayer.CharacterAdded:connect(newPlayerCharacter)
        end
    `,
    expect: [{ errors: 0 }],
  },
  {
    name: "toposort_doesnt_break_mutual_recursion",
    fixture: "BuiltinsFixture",
    source: `
        --!strict
        local x = nil
        function f() g() end
        -- make sure print(x) doesn't get toposorted here, breaking the mutual block
        function g() x = f end
        print(x)
    `,
    expect: [{ errors: 0 }],
  },
  {
    name: "check_function_before_lambda_that_uses_it",
    fixture: "Fixture",
    source: `
        --!nonstrict

        function f()
            return 114
        end

        return function()
            return f():andThen()
        end
    `,
    expect: [{ errors: 0 }],
  },
  {
    name: "it_is_ok_to_oversaturate_a_higher_order_function_argument",
    fixture: "BuiltinsFixture",
    source: `
        function onerror() end
        function foo() end
        xpcall(foo, onerror)
    `,
    expect: [{ errors: 0 }],
  },
  {
    name: "another_indirect_function_case_where_it_is_ok_to_provide_too_many_arguments",
    fixture: "Fixture",
    source: `
        local mycb: (number, number) -> ()

        function f() end

        mycb = f
    `,
    expect: [{ errors: 0 }],
  },
  {
    name: "report_exiting_without_return_nonstrict",
    fixture: "Fixture",
    skip: { newSolver: NEW_SOLVER_GUARD_REASON },
    source: `
        --!nonstrict

        local function f1(v): number?
            if v then
                return 1
            end
        end

        local function f2(v)
            if v then
                return 1
            end
        end

        local function f3(v): ()
            if v then
                return
            end
        end

        local function f4(v)
            if v then
                return
            end
        end
    `,
    expect: [],
  },
  {
    name: "report_exiting_without_return_strict",
    fixture: "Fixture",
    ignoreMissingAnnotations: true,
    source: `
        --!strict

        local function f1(v): number?
            if v then
                return 1
            end
        end

        local function f2(v)
            if v then
                return 1
            end
        end

        local function f3(v): ()
            if v then
                return
            end
        end

        local function f4(v)
            if v then
                return
            end
        end
    `,
    expect: [
      { errors: 2 },
      { error: 0, code: "FunctionExitsWithoutReturning" },
      { error: 1, code: "FunctionExitsWithoutReturning" },
    ],
  },
  {
    name: "calling_function_with_incorrect_argument_type_yields_errors_spanning_argument",
    fixture: "Fixture",
    source: `
        function foo(a: number, b: string) end

        foo("Test", 123)
    `,
    expect: [
      { errors: 2 },
      { error: 0, code: "TypeMismatch", location: [3, 12, 3, 18] },
      { diagnosticType: [0, "wantedType"], sameAs: { builtin: "number" } },
      { diagnosticType: [0, "givenType"], sameAs: { builtin: "string" } },
      { error: 1, code: "TypeMismatch", location: [3, 20, 3, 23] },
      { diagnosticType: [1, "wantedType"], sameAs: { builtin: "string" } },
      { diagnosticType: [1, "givenType"], sameAs: { builtin: "number" } },
    ],
  },
  {
    name: "calling_function_with_anytypepack_doesnt_leak_free_types",
    fixture: "BuiltinsFixture",
    source: `
        --!nonstrict

        function Test(a)
            return 1, ""
        end


        local tab = {}
        table.insert(tab, Test(1));
    `,
    expect: [{ errors: 0 }, { type: "tab", equals: "{string}", options: { exhaustive: true, maxTableLength: 0 } }],
  },
  {
    name: "too_many_return_values",
    fixture: "Fixture",
    ignoreMissingAnnotations: true,
    source: `
        --!strict

        function f()
            return 55
        end

        local a, b = f()
    `,
    expect: [
      { errors: 1 },
      { error: 0, code: "CountMismatch", fields: { context: "FunctionResult", expected: 1, actual: 2 } },
    ],
  },
  {
    name: "too_many_return_values_in_parentheses",
    fixture: "Fixture",
    skip: { newSolver: NEW_SOLVER_GUARD_REASON },
    source: `
        --!strict

        function f()
            return 55
        end

        local a, b = (f())
    `,
    expect: [],
  },
  {
    name: "too_many_return_values_no_function",
    fixture: "Fixture",
    skip: { newSolver: NEW_SOLVER_GUARD_REASON },
    source: `
        --!strict

        local a, b = 55
    `,
    expect: [],
  },
  {
    name: "ignored_return_values",
    fixture: "Fixture",
    ignoreMissingAnnotations: true,
    source: `
        --!strict

        function f()
            return 55, ""
        end

        local a = f()
    `,
    expect: [{ errors: 0 }],
  },
  {
    name: "function_does_not_return_enough_values",
    fixture: "Fixture",
    source: `
        --!strict

        function f(): (number, string)
            return 55
        end
    `,
    expect: [
      { errors: 1 },
      { error: 0, code: "TypePackMismatch", fields: { wantedTp: "number, string", givenTp: "number" } },
    ],
  },
  {
    name: "function_cast_error_uses_correct_language",
    fixture: "Fixture",
    ignoreMissingAnnotations: true,
    source: `
        function foo(a, b): number
            return 0
        end

        local a: (string)->number = foo
        local b: (number, number)->(number, number) = foo

        local c: (string, number)->number = foo -- no error
    `,
    expect: [
      { errors: 2 },
      {
        error: 0,
        code: "TypeMismatch",
        fields: { wantedType: "(string) -> number", givenType: "(unknown, unknown) -> number" },
      },
      { error: 1, code: "TypeMismatch", fields: { wantedType: "(number, number) -> (number, number)" } },
      { error: 0, fields: { givenType: "(unknown, unknown) -> number" } },
    ],
  },
  {
    name: "no_lossy_function_type",
    fixture: "Fixture",
    ignoreMissingAnnotations: true,
    source: `
        --!strict
        local tbl = {}
        function tbl:abc(a: number, b: number)
            return a
        end
        tbl:abc(1, 2) -- Line 6
        --   | Column 14
    `,
    expect: [
      { errors: 0 },
      { typeAt: [6, 14], equals: "(unknown, number, number) -> number" },
      { typeAt: [6, 14], kind: "FunctionType", hasSelf: true },
    ],
  },
  {
    name: "record_matching_overload",
    fixture: "Fixture",
    source: `
        type Overload = ((string) -> string) & ((number) -> number)
        local abc: Overload
        abc(1)
    `,
    expect: [{ errors: 0 }, { overloadAt: [3, 10], equals: "(number) -> number" }],
  },
  {
    name: "return_type_by_overload",
    fixture: "Fixture",
    source: `
        type Overload = ((string) -> string) & ((number, number) -> number)
        local abc: Overload
        local x = abc(true)
        local y = abc(true,true)
        local z = abc(true,true,true)
    `,
    expect: [
      { errors: "some" },
      { type: "x", equals: "string" },
      { type: "y", equals: "number" },
      { type: "z", equals: "*error-type*" },
    ],
  },
  {
    name: "infer_anonymous_function_arguments",
    fixture: "BuiltinsFixture",
    skip: { newSolver: NEW_SOLVER_GUARD_REASON },
    checks: [
      {
        source: `
type Table = { x: number, y: number }
local function f(a: (Table) -> number) return a({x = 1, y = 2}) end
f(function(a) return a.x + a.y end)
    `,
        expect: [],
      },
      {
        source: `
type Table = { x: number, y: number }
local function f(a: ((Table) -> number)?) if a then return a({x = 1, y = 2}) else return 0 end end
f(function(a) return a.x + a.y end)
    `,
        expect: [],
      },
      {
        source: `
type Table = { x: number, y: number }
local x = {}
x.b = {x = 1, y = 2}
function x:f(a: (Table) -> number) return a(self.b) end
x:f(function(a) return a.x + a.y end)
    `,
        expect: [],
      },
      {
        source: `
function f(a: (a: number, b: number, c: boolean) -> number) return a(1, 2, true) end
f(function(a: number, b, c) return c and a + b or b - a end)
    `,
        expect: [],
      },
      {
        source: `
type Table = { x: number, y: number }
local function f(a: (Table) -> number) return a({x = 1, y = 2}) end
f(function(...) return select(1, ...).z end)
    `,
        expect: [],
      },
      {
        source: `
function f(a: (a: number, b: number) -> number) return a(1, 2) end
f(function(a, b, c, ...) return a + b end)
    `,
        expect: [],
      },
      {
        source: `
function f(a: (...number) -> number) return a(1, 2) end
f(function(a, b) return a + b end)
    `,
        expect: [],
      },
      {
        source: `
type Table = { x: number, y: number }
function f(a: (...Table) -> number) return a({x = 1, y = 2}, {x = 3, y = 4}) end
f(function(a, ...) local b = ... return b.z end)
    `,
        expect: [],
      },
      {
        source: `
type Table = { x: number, y: number }
function f(a: (number) -> Table) return a(4) end
f(function(x) return x * 2 end)
    `,
        expect: [],
      },
      {
        source: `
        function f(a: (number) -> nil) return a(4) end
        f(function(x) print(x) end)
    `,
        expect: [],
      },
    ],
  },
  {
    name: "infer_generic_function_function_argument",
    fixture: "BuiltinsFixture",
    skip: { newSolver: NEW_SOLVER_GUARD_REASON },
    checks: [
      {
        source: `
local function sum<a>(x: a, y: a, f: (a, a) -> a) return f(x, y) end
return sum(2, 3, function(a, b) return a + b end)
    `,
        expect: [],
      },
      {
        source: `
local function map<a, b>(arr: {a}, f: (a) -> b) local r = {} for i,v in ipairs(arr) do table.insert(r, f(v)) end return r end
local a = {1, 2, 3}
local r = map(a, function(a) return a + a > 100 end)
    `,
        expect: [],
      },
      {
        source: `
local function foldl<a, b>(arr: {a}, init: b, f: (b, a) -> b) local r = init for i,v in ipairs(arr) do r = f(r, v) end return r end
local a = {1, 2, 3}
local r = foldl(a, {s=0,c=0}, function(a, b) return {s = a.s + b, c = a.c + 1} end)
    `,
        expect: [],
      },
    ],
  },
  {
    name: "infer_generic_function_function_argument_overloaded",
    fixture: "Fixture",
    skip: { newSolver: NEW_SOLVER_GUARD_REASON },
    checks: [
      {
        source: `
local function g1<T>(a: T, f: (T) -> T) return f(a) end
local function g2<T>(a: T, b: T, f: (T, T) -> T) return f(a, b) end

local g12: typeof(g1) & typeof(g2)

g12(1, function(x) return x + x end)
g12(1, 2, function(x, y) return x + y end)
    `,
        expect: [],
      },
      {
        source: `
local function g1<T>(a: T, f: (T) -> T) return f(a) end
local function g2<T>(a: T, b: T, f: (T, T) -> T) return f(a, b) end

local g12: typeof(g1) & typeof(g2)

g12({x=1}, function(x) return {x=-x.x} end)
g12({x=1}, {x=2}, function(x, y) return {x=x.x + y.x} end)
    `,
        expect: [],
      },
    ],
  },
  {
    name: "infer_generic_lib_function_function_argument",
    fixture: "BuiltinsFixture",
    flags: { LuauRemovePrimitiveTypeConstraintAndSubtypingUnifier: true },
    source: `
        local a = {{x=4}, {x=7}, {x=1}}
        table.sort(a, function(x, y) return x.x < y.x end)
    `,
    expect: [{ errors: 1 }, { error: 0, code: "GenericError" }],
  },
  {
    name: "variadic_any_is_compatible_with_a_generic_TypePack",
    fixture: "Fixture",
    ignoreMissingAnnotations: true,
    source: `
        --!strict
        local function f(...) return ... end
        local g = function(...) return f(...) end
    `,
    expect: [{ errors: 0 }],
  },
  {
    name: "variadic_any_is_compatible_with_a_generic_TypePack_2",
    fixture: "BuiltinsFixture",
    source: `
        local function somethingThatsAny(...: any)
            print(...)
        end

        local function x<T...>(...: T...)
            somethingThatsAny(...) -- Failed to unify variadic type packs
        end
    `,
    expect: [{ errors: 0 }],
  },
  {
    name: "infer_anonymous_function_arguments_outside_call",
    fixture: "Fixture",
    source: `
type Table = { x: number, y: number }
local f: (Table) -> number = function(t) return t.x + t.y end

type TableWithFunc = { x: number, y: number, f: (number, number) -> number }
local a: TableWithFunc = { x = 3, y = 4, f = function(a, b) return a + b end }
    `,
    expect: [{ errors: 0 }],
  },
  {
    name: "infer_return_value_type",
    fixture: "Fixture",
    source: `
local function f(): {string|number}
    return {1, "b", 3}
end

local function g(): (number, {string|number})
    return 4, {1, "b", 3}
end

local function h(): ...{string|number}
    return {4}, {1, "b", 3}, {"s"}
end

local function i(): ...{string|number}
    return {1, "b", 3}, h()
end
    `,
    expect: [{ errors: 0 }],
  },
  {
    name: "error_detailed_function_mismatch_arg_count",
    fixture: "Fixture",
    skip: { newSolver: NEW_SOLVER_GUARD_REASON },
    source: `
type A = (number, number) -> string
type B = (number) -> string

local a: A
local b: B = a
    `,
    expect: [],
  },
  {
    name: "error_detailed_function_mismatch_arg",
    fixture: "Fixture",
    skip: { newSolver: NEW_SOLVER_GUARD_REASON },
    source: `
type A = (number, number) -> string
type B = (number, string) -> string

local a: A
local b: B = a
    `,
    expect: [],
  },
  {
    name: "error_detailed_function_mismatch_ret_count",
    fixture: "Fixture",
    skip: { newSolver: NEW_SOLVER_GUARD_REASON },
    source: `
type A = (number, number) -> (number)
type B = (number, number) -> (number, boolean)

local a: A
local b: B = a
    `,
    expect: [],
  },
  {
    name: "error_detailed_function_mismatch_ret",
    fixture: "Fixture",
    skip: { newSolver: NEW_SOLVER_GUARD_REASON },
    source: `
type A = (number, number) -> string
type B = (number, number) -> number

local a: A
local b: B = a
    `,
    expect: [],
  },
  {
    name: "error_detailed_function_mismatch_ret_mult",
    fixture: "Fixture",
    skip: { newSolver: NEW_SOLVER_GUARD_REASON },
    source: `
type A = (number, number) -> (number, string)
type B = (number, number) -> (number, boolean)

local a: A
local b: B = a
    `,
    expect: [],
  },
  {
    name: "function_decl_quantify_right_type",
    fixture: "BuiltinsFixture",
    source: `
--!nonstrict
local MagicMock = {}
MagicMock.is = require(game.isAMagicMock)

function MagicMock.is(value)
    return false
end
    `,
    moduleSources: {
      "game/isAMagicMock": `
--!nonstrict
return function(value)
    return false
end
    `,
    },
    expect: [{ errors: 0 }],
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
    name: "function_decl_non_self_sealed_overwrite_2",
    fixture: "BuiltinsFixture",
    ignoreMissingAnnotations: true,
    source: `
local t: { f: ((x: number) -> number)? } = {}

function t.f(x)
    print(x + 5)
    return x .. "asd" -- 1st error: we know that return type is a number, not a string
end

t.f = function(x)
    print(x + 5)
    return x .. "asd" -- 2nd error: we know that return type is a number, not a string
end
    `,
    expect: [{ errors: 2 }, { anyError: "WhereClauseNeeded" }],
  },
  {
    name: "inferred_higher_order_functions_are_quantified_at_the_right_time2",
    fixture: "Fixture",
    ignoreMissingAnnotations: true,
    source: `
        --!strict

        local function resolveDispatcher()
            return (nil :: any) :: {useContext: (number?) -> any}
        end

        local useContext
        useContext = function(unstable_observedBits: number?)
            resolveDispatcher().useContext(unstable_observedBits)
        end
    `,
    expect: [{ errors: 0 }],
  },
  {
    name: "inferred_higher_order_functions_are_quantified_at_the_right_time3",
    fixture: "Fixture",
    skip: { newSolver: NEW_SOLVER_GUARD_REASON },
    source: `
        local foo

        foo():bar(function()
            return foo()
        end)
    `,
    expect: [],
  },
  {
    name: "function_decl_non_self_unsealed_overwrite",
    fixture: "BuiltinsFixture",
    flags: { LuauCheckFunctionStatementTypes: true },
    source: `
local t = { f = nil :: ((x: number) -> number)? }

function t.f(x: string): string -- 1st error: new function value type is incompatible
    return x .. "asd"
end

t.f = function(x)
    print(x + 5)
    return x .. "asd" -- 2nd error: we know that return type is a number, not a string
end
    `,
    expect: [{ errors: 2 }, { anyError: "WhereClauseNeeded" }],
  },
  {
    name: "strict_mode_ok_with_missing_arguments",
    fixture: "Fixture",
    source: `
        local function f(x: any) end
        f()
    `,
    expect: [{ errors: 0 }],
  },
  {
    name: "function_statement_sealed_table_assignment_through_indexer",
    fixture: "Fixture",
    skip: { newSolver: NEW_SOLVER_GUARD_REASON },
    source: `
local t: {[string]: () -> number} = {}

function t.a() return 1 end -- OK
function t:b() return 2 end -- not OK
    `,
    expect: [],
  },
  {
    name: "too_few_arguments_variadic",
    fixture: "Fixture",
    ignoreMissingAnnotations: true,
    source: `
    function test(a: number, b: string, ...)
    end

    test(1)
    `,
    expect: [
      { errors: 1 },
      { error: 0, code: "CountMismatch", fields: { expected: 2, actual: 1, context: "Arg", isVariadic: true } },
    ],
  },
  {
    name: "too_few_arguments_variadic_generic",
    fixture: "Fixture",
    skip: { newSolver: NEW_SOLVER_GUARD_REASON },
    source: `
function test(a: number, b: string, ...)
    return 1
end

function wrapper<A...>(f: (A...) -> number, ...: A...)
end

wrapper(test)
    `,
    expect: [],
  },
  {
    name: "too_few_arguments_variadic_generic2",
    fixture: "BuiltinsFixture",
    skip: { newSolver: NEW_SOLVER_GUARD_REASON },
    source: `
function test(a: number, b: string, ...)
    return 1
end

function wrapper<A...>(f: (A...) -> number, ...: A...)
end

pcall(wrapper, test)
    `,
    expect: [],
  },
  {
    name: "occurs_check_failure_in_function_return_type",
    fixture: "Fixture",
    ignoreMissingAnnotations: true,
    source: `
        function f()
            return 5, f()
        end
    `,
    expect: [{ errors: 1 }, { error: 0, code: "OccursCheckFailed" }],
  },
  {
    name: "free_is_not_bound_to_unknown",
    fixture: "Fixture",
    skip: {
      newSolver: "upstream returns before checking on the new solver, as the test only makes sense for the old one",
    },
    source: `
        local function foo(f: (unknown) -> (), x)
            f(x)
        end
    `,
    expect: [],
  },
  {
    name: "dont_infer_parameter_types_for_functions_from_their_call_site",
    fixture: "Fixture",
    ignoreMissingAnnotations: true,
    source: `
        local t = {}

        function t.f(x)
            return x
        end

        t.__index = t

        function g(s)
            local q = s.p and s.p.q or nil
            return q and t.f(q) or nil
        end

        local f = t.f
    `,
    expect: [{ type: "f", equals: "<T>(T) -> T" }, { errors: 0 }],
  },
  {
    name: "dont_mutate_the_underlying_head_of_typepack_when_calling_with_self",
    fixture: "Fixture",
    ignoreMissingAnnotations: true,
    source: `
        local t = {}
        function t:m(x) end
        function f(): never return 5 :: never end
        t:m(f())
        t:m(f())
    `,
    expect: [{ errors: 0 }],
  },
  {
    name: "improved_function_arg_mismatch_errors",
    fixture: "BuiltinsFixture",
    ignoreMissingAnnotations: true,
    source: `
local function foo1(a: number) end
foo1()

local function foo2(a: number, b: string?) end
foo2()

local function foo3(a: number, b: string?, c: any) end -- any is optional
foo3()

string.find()

local t = {}
function t.foo(x: number, y: string?, ...: any) return 1 end
function t:bar(x: number, y: string?) end
t.foo()

t:bar()

local u = { a = t, b = function() return t end }
u.a.foo()
local x = (u.a).foo()

u.b().foo()
    `,
    expect: [
      { errors: 9 },
      { error: 0, message: "Argument count mismatch. Function expects 1 argument, but none are specified" },
      { error: 1, message: "Argument count mismatch. Function expects 1 to 2 arguments, but none are specified" },
      { error: 2, message: "Argument count mismatch. Function expects 1 to 3 arguments, but none are specified" },
      { error: 3, message: "Argument count mismatch. Function expects 2 to 4 arguments, but none are specified" },
      { error: 4, message: "Argument count mismatch. Function expects at least 1 argument, but none are specified" },
      { error: 5, message: "Argument count mismatch. Function expects 2 to 3 arguments, but only 1 is specified" },
      { error: 6, message: "Argument count mismatch. Function expects at least 1 argument, but none are specified" },
      { error: 7, message: "Argument count mismatch. Function expects at least 1 argument, but none are specified" },
      { error: 8, message: "Argument count mismatch. Function expects at least 1 argument, but none are specified" },
    ],
  },
  {
    name: "improved_function_arg_mismatch_error_nonstrict",
    fixture: "BuiltinsFixture",
    skip: { newSolver: NEW_SOLVER_GUARD_REASON },
    source: `
        --!nonstrict
        local function foo(a, b) end
        foo(string.find("hello", "e"))
    `,
    expect: [],
  },
  {
    name: "luau_subtyping_is_np_hard",
    fixture: "Fixture",
    skip: { newSolver: NEW_SOLVER_GUARD_REASON },
    source: `
--!strict

-- An example of coding up graph coloring in the Luau type system.
-- This codes a three-node, two color problem.
-- A three-node triangle is uncolorable,
-- but a three-node line is colorable.

type Red = "red"
type Blue = "blue"
type Color = Red | Blue
type Coloring = (Color) -> (Color) -> (Color) -> boolean
type Uncolorable = (Color) -> (Color) -> (Color) -> false

type Line = Coloring
  & ((Red) -> (Red) -> (Color) -> false)
  & ((Blue) -> (Blue) -> (Color) -> false)
  & ((Color) -> (Red) -> (Red) -> false)
  & ((Color) -> (Blue) -> (Blue) -> false)

type Triangle = Line
  & ((Red) -> (Color) -> (Red) -> false)
  & ((Blue) -> (Color) -> (Blue) -> false)

local x : Triangle
local y : Line
local z : Uncolorable
z = x -- OK, so the triangle is uncolorable
z = y -- Not OK, so the line is colorable
    `,
    expect: [],
  },
  {
    name: "function_is_supertype_of_concrete_functions",
    fixture: "Fixture",
    hiddenTypes: true,
    ignoreMissingAnnotations: true,
    source: `
        function foo(f: fun) end

        function a() end
        function id(x) return x end

        foo(a)
        foo(id)
        foo(foo)
    `,
    expect: [{ errors: 0 }],
  },
  {
    name: "concrete_functions_are_not_supertypes_of_function",
    fixture: "Fixture",
    hiddenTypes: true,
    source: `
        local a: fun = function() end

        function one(arg: () -> ()) end
        function two(arg: <T>(T) -> T) end

        one(a)
        two(a)
    `,
    expect: [
      { errors: 2 },
      { error: 0, line: 6, code: "TypeMismatch", fields: { wantedType: "() -> ()", givenType: "function" } },
      { error: 1, line: 7, code: "TypeMismatch", fields: { wantedType: "<T>(T) -> T", givenType: "function" } },
    ],
  },
  {
    name: "other_things_are_not_related_to_function",
    fixture: "Fixture",
    hiddenTypes: true,
    source: `
        local a: fun = function() end
        local b: {} = a
        local c: boolean = a
        local d: fun = true
        local e: fun = {}
    `,
    expect: [{ errors: 4 }, { error: 0, line: 2 }, { error: 1, line: 3 }, { error: 2, line: 4 }, { error: 3, line: 5 }],
  },
  {
    name: "fuzz_must_follow_in_overload_resolution",
    fixture: "BuiltinsFixture",
    source: `
for _ in function<t0>():(t0)&((()->())&(()->()))
end do
_(_(_,_,_),_)
end
    `,
    expect: [{ errors: "some" }],
  },
  {
    name: "dont_assert_when_the_tarjan_limit_is_exceeded_during_generalization",
    fixture: "Fixture",
    flags: { DebugLuauForceOldSolver: false },
    limits: { LuauTarjanChildLimit: 1 },
    source: `
        function f(t)
            t.x.y.z = 441
        end
    `,
    expect: [{ anyError: "UnificationTooComplex" }],
  },
  {
    name: "instantiated_type_packs_must_have_a_non_null_scope",
    fixture: "Fixture",
    ignoreMissingAnnotations: true,
    source: `
        function pcall<A..., R...>(...: (A...) -> R...): (boolean, R...)
            return nil :: any
        end

        type Dispatch<A> = (A) -> ()

        function mountReducer()
            dispatchAction()
            return nil :: any
        end

        function dispatchAction()
        end

        function useReducer(): Dispatch<any>
            local result, setResult = pcall(mountReducer)
            return setResult
        end
    `,
    expect: [{ errors: 0 }],
  },
  {
    name: "inner_frees_become_generic_in_dcr",
    fixture: "Fixture",
    ignoreMissingAnnotations: true,
    source: `
        function f(x)
            local z = x
            return x
        end
    `,
    expect: [{ errors: 0 }, { typeAt: [3, 19], kind: "GenericType" }],
  },
  {
    name: "function_exprs_are_generalized_at_signature_scope_not_enclosing",
    fixture: "Fixture",
    source: `
        local foo
        local bar

        -- foo being a function expression is deliberate: the bug we're testing
        -- only existed for function expressions, not for function statements.
        foo = function(a)
            return bar
        end
    `,
    expect: [{ errors: 0 }, { type: "foo", equals: "((unknown) -> nil)?" }],
  },
  {
    name: "param_1_and_2_both_takes_the_same_generic_but_their_arguments_are_incompatible",
    fixture: "BuiltinsFixture",
    ignoreMissingAnnotations: true,
    source: `
        local function foo<a>(x: a, y: a?)
            return x
        end
        local vec2 = { x = 5, y = 7 }
        local ret: number = foo(vec2, { x = 5 })
    `,
    expect: [
      { errors: 1 },
      {
        error: 0,
        code: "TypeMismatch",
        fields: { wantedType: "number", givenType: "{ x: number } | { x: number, y: number }" },
        fieldOptions: { givenType: { exhaustive: true } },
      },
    ],
  },
  {
    name: "param_1_and_2_both_takes_the_same_generic_but_their_arguments_are_incompatible_2",
    fixture: "BuiltinsFixture",
    source: `
        local function f<a>(x: a, y: a): a
            return if math.random() > 0.5 then x else y
        end

        local z: boolean = f(5, "five")
    `,
    expect: [
      { errors: 1 },
      { error: 0, code: "TypeMismatch", fields: { wantedType: "boolean", givenType: "number | string" } },
    ],
  },
  {
    name: "attempt_to_call_an_intersection_of_tables",
    fixture: "Fixture",
    source: `
        local function f(t: { x: number } & { y: string })
            t()
        end
    `,
    expect: [{ errors: 1 }, { error: 0, message: "Cannot call a value of type { x: number } & { y: string }" }],
  },
  {
    name: "attempt_to_call_an_intersection_of_tables_with_call_metamethod",
    fixture: "BuiltinsFixture",
    source: `
        type Callable = typeof(setmetatable({}, {
            __call = function(self, ...) return ... end
        }))

        local function f(t: Callable & { x: number })
            t()
        end
    `,
    expect: [{ errors: 0 }],
  },
  {
    name: "call_metamethod_checks_argument_types",
    fixture: "BuiltinsFixture",
    flags: { LuauFixCallMetamethodErrorReporting: true },
    source: `
        type Callable = typeof(setmetatable({}, {} :: { __call: (Callable, number) -> string }))
        local f = (nil :: any) :: Callable

        local ok: string = f(1)
        local bad: string = f("wrong")
    `,
    expect: [{ errors: 1 }, { error: 0, code: "TypeMismatch" }],
  },
  {
    name: "call_metamethod_checks_variadic_argument_types",
    fixture: "BuiltinsFixture",
    flags: { LuauFixCallMetamethodErrorReporting: true },
    source: `
        type Callable = typeof(setmetatable({}, {} :: { __call: (Callable, ...number) -> () }))
        local f = (nil :: any) :: Callable

        f(1, 2, 3)
        f(1, "wrong")
    `,
    expect: [{ errors: 1 }],
  },
  {
    name: "call_metamethod_variadic_blames_the_offending_argument",
    fixture: "BuiltinsFixture",
    flags: { LuauFixCallMetamethodErrorReporting: true },
    source: `
        type Callable = typeof(setmetatable({}, {} :: { __call: (Callable, ...number) -> () }))
        local f = (nil :: any) :: Callable

        f(1, "wrong", 3)
    `,
    expect: [{ errors: 1 }, { error: 0, code: "TypeMismatch", location: [4, 13, 4, 20] }],
  },
  {
    name: "call_metamethod_variadic_blames_each_offending_argument",
    fixture: "BuiltinsFixture",
    flags: { LuauFixCallMetamethodErrorReporting: true },
    source: `
        type Callable = typeof(setmetatable({}, {} :: { __call: (Callable, ...number) -> () }))
        local f = (nil :: any) :: Callable

        f("a", 2, "b")
    `,
    expect: [
      { errors: 2 },
      { error: { at: [4, 10] }, code: "TypeMismatch", location: [4, 10, 4, 13] },
      { error: { at: [4, 18] }, code: "TypeMismatch", location: [4, 18, 4, 21] },
    ],
  },
  {
    name: "generic_packs_are_not_variadic",
    fixture: "Fixture",
    flags: { DebugLuauForceOldSolver: false },
    ignoreMissingAnnotations: true,
    source: `
        local function apply<a, b..., c...>(f: (a, b...) -> c..., x: a)
            return f(x)
        end

        local function add(x: number, y: number)
            return x + y
        end

        local function addToSix(x: number)
            return x + 6
        end

        apply(addToSix, 7)
        apply(add, 5)
    `,
    expect: [
      { errors: 1 },
      { error: 0, code: "TypePackMismatch", location: [2, 21, 2, 22], fields: { givenTp: "a", wantedTp: "b..." } },
    ],
  },
  {
    name: "num_is_solved_before_num_or_str",
    fixture: "BuiltinsFixture",
    ignoreMissingAnnotations: true,
    source: `
        function num()
            return 5
        end

        local function num_or_str()
            if math.random() > 0.5 then
                return num()
            else
                return "some string"
            end
        end
    `,
    expect: [
      { errors: 1 },
      { error: 0, message: "Expected this to be 'number', but got 'string'" },
      { type: "num_or_str", equals: "() -> number" },
    ],
  },
  {
    name: "num_is_solved_after_num_or_str",
    fixture: "BuiltinsFixture",
    ignoreMissingAnnotations: true,
    source: `
        local function num_or_str()
            if math.random() > 0.5 then
                return num()
            else
                return "some string"
            end
        end

        function num()
            return 5
        end
    `,
    expect: [
      { errors: 1 },
      { error: 0, message: "Expected this to be 'number', but got 'string'" },
      { type: "num_or_str", equals: "() -> number" },
    ],
  },
  {
    name: "apply_of_lambda_with_inferred_and_explicit_types",
    fixture: "BuiltinsFixture",
    ignoreMissingAnnotations: true,
    source: `
        local function apply(f, x) return f(x) end
        local x = apply(function(x: string): number return 5 end, "hello!")

        local function apply_explicit<A, B...>(f: (A) -> B..., x: A): B... return f(x) end
        local x = apply_explicit(function(x: string): number return 5 end, "hello!")
    `,
    expect: [{ errors: 0 }],
  },
  {
    name: "regex_benchmark_string_format_minimization",
    fixture: "BuiltinsFixture",
    source: `
        (nil :: any)(function(n)
            if tonumber(n) then
                n = tonumber(n)
            elseif n ~= nil then
                string.format("invalid argument #4 to 'sub': number expected, got %s", typeof(n))
            end
        end);
    `,
    expect: [{ errors: 0 }],
  },
  {
    name: "subgeneric_type_function_super_monomorphic",
    fixture: "BuiltinsFixture",
    source: `
local a: (number, number) -> number = function(a, b) return a - b end

a = function(a, b) return a + b end
`,
    expect: [{ errors: 0 }],
  },
  {
    name: "simple_unannotated_mutual_recursion",
    fixture: "BuiltinsFixture",
    skip: {
      newSolver: "upstream returns before checking on the new solver, as its assertions there are unstable (CLI-117118)",
    },
    source: `
function even(n)
    if n == 0 then
        return true
    else
        return odd(n - 1)
    end
end

function odd(n)
    if n == 0 then
        return false
    elseif n == 1 then
        return true
    else
        return even(n - 1)
    end
end
`,
    expect: [],
  },
  {
    name: "simple_lightly_annotated_mutual_recursion",
    fixture: "BuiltinsFixture",
    ignoreMissingAnnotations: true,
    source: `
function even(n: number)
    if n == 0 then
        return true
    else
        return odd(n - 1)
    end
end

function odd(n: number)
    if n == 0 then
        return false
    elseif n == 1 then
        return true
    else
        return even(n - 1)
    end
end
`,
    expect: [
      { errors: 0 },
      { type: "even", equals: "(number) -> boolean" },
      { type: "odd", equals: "(number) -> boolean" },
    ],
  },
  {
    name: "tf_suggest_return_type",
    fixture: "BuiltinsFixture",
    flags: { DebugLuauForceOldSolver: false },
    ignoreMissingAnnotations: true,
    source: `
        function fib(n)
            return n < 2 and 1 or fib(n-1) + fib(n-2)
        end
    `,
    expect: [
      { errors: 1 },
      { error: 0, code: "ExplicitFunctionAnnotationRecommended", fields: { recommendedReturn: "false | number" } },
    ],
  },
  {
    name: "tf_suggest_arg_type",
    fixture: "BuiltinsFixture",
    skip: { disabledUpstream: true },
    source: `
        function fib(n, u)
            return (n or u) and (n < u and n + fib(n,u))
        end
    `,
    expect: [
      { errors: 2 },
      { error: 0, code: "CannotInferBinaryOperation" },
      { error: 1, code: "ExplicitFunctionAnnotationRecommended", fields: { recommendedReturn: "number" } },
      { diagnosticType: [1, "recommendedArgs:0"], equals: "number" },
      { diagnosticType: [1, "recommendedArgs:1"], equals: "number" },
    ],
  },
  {
    name: "tf_suggest_arg_type_2",
    fixture: "BuiltinsFixture",
    retainFullTypeGraphs: false,
    source: `
        local function escape_fslash(pre)
            return (#pre % 2 == 0 and '\\\\' or '') .. pre .. '.'
        end
    `,
    expect: [{ anyError: "NotATable" }],
  },
  {
    name: "local_function_fwd_decl_doesnt_crash",
    fixture: "Fixture",
    source: `
        local foo

        local function bar()
            foo()
        end

        function foo()
        end

        bar()
    `,
    expect: [{ errors: 0 }],
  },
  {
    name: "bidirectional_checking_of_callback_property",
    fixture: "Fixture",
    source: `
        function print(x: number) end

        type Point = {x: number, y: number}
        local T : {callback: ((Point) -> ())?} = {}

        T.callback = function(p) -- No error here
            print(p.z)           -- error here.  Point has no property z
        end
    `,
    expect: [
      { errors: 1 },
      {
        error: 0,
        code: "TypeMismatch",
        fields: { wantedType: "((Point) -> ())?", givenType: "({ read z: number }) -> ()" },
        line: 6,
        endLine: 8,
      },
    ],
  },
  {
    name: "bidirectional_inference_of_class_methods",
    fixture: "ExternTypeFixture",
    source: `
        local c = ChildClass.New()

        -- Instead of reporting that the lambda is the wrong type, report that we are using its argument improperly.
        c.Touched:Connect(function(other)
            print(other.ThisDoesNotExist)
        end)
    `,
    expect: [
      { errors: 1 },
      { error: 0, code: "UnknownProperty", fields: { key: "ThisDoesNotExist", table: "BaseClass" } },
    ],
  },
  {
    name: "pass_table_literal_to_function_expecting_optional_prop",
    fixture: "Fixture",
    source: `
        type T = {prop: number?}

        function f(t: T) end

        f({prop=5})
        f({})
    `,
    expect: [{ errors: 0 }],
  },
  {
    name: "function_inference_notes_generic_return",
    fixture: "Fixture",
    flags: { LuauIterativeTypeSearcher: true },
    ignoreMissingAnnotations: true,
    source: `
        local function get(model)
            model:Find("leg")
        end

        type T = { read Find: (T, string) -> number }

        type U = { read Find: (U, string) -> boolean }

        local t: T
        local u: U

        get(t)
        get(u)
    `,
    expect: [
      { errors: 0 },
      { type: "get", equals: "<T...>(t1) -> () where t1 = { read Find: (t1, string) -> (T...) }" },
    ],
  },
  {
    name: "dont_infer_overloaded_functions",
    fixture: "Fixture",
    flags: { LuauIterativeTypeSearcher: true },
    ignoreMissingAnnotations: true,
    source: `
        function getR6Attachments(model)
            model:FindFirstChild("Right Leg")
            model:FindFirstChild("Left Leg")
            model:FindFirstChild("Torso")
            model:FindFirstChild("Torso")
            model:FindFirstChild("Head")
            model:FindFirstChild("Left Arm")
            model:FindFirstChild("Right Arm")
        end
    `,
    expect: [
      { errors: 0 },
      {
        type: "getR6Attachments",
        equals: "<T...>(t1) -> () where t1 = { read FindFirstChild: (t1, string) -> (T...) }",
      },
    ],
  },
  {
    name: "param_y_is_bounded_by_x_of_type_string",
    fixture: "Fixture",
    ignoreMissingAnnotations: true,
    source: `
        local function f(x: string, y)
            x = y
        end
    `,
    expect: [{ errors: 0 }, { type: "f", equals: "(string, string) -> ()" }],
  },
  {
    name: "function_that_could_return_anything_is_compatible_with_function_that_is_expected_to_return_nothing",
    fixture: "BuiltinsFixture",
    ignoreMissingAnnotations: true,
    source: `
        -- We infer foo : (g: (number) -> (...unknown)) -> ()
        function foo(g)
            g(0)
        end

        -- a requires a function that returns no values
        function a(f: ((number) -> ()) -> ())
        end

        -- "Returns an unknown number of values" is close enough to "returns no values."
        a(foo)
    `,
    expect: [{ errors: 0 }],
  },
  {
    name: "self_application_does_not_segfault",
    fixture: "Fixture",
    source: `
        function f(a)
            f(f)
            return f(), a
        end
    `,
    expect: [],
  },
  {
    name: "function_definition_in_a_do_block",
    fixture: "Fixture",
    source: `
        local f
        do
            function f()
            end
        end
        f()
    `,
    expect: [{ errors: 0 }],
  },
  {
    name: "function_definition_in_a_do_block_with_global",
    fixture: "BuiltinsFixture",
    source: `
        function f() print("a") end
        do
            function f()
                print("b")
            end
        end
        f()
    `,
    expect: [{ errors: 0 }],
  },
  {
    name: "fuzzer_alias_global_function_doesnt_hit_nil_assert",
    fixture: "Fixture",
    source: `
function _()
end
local function l0()
    function _()
    end
end
_ = _
`,
    expect: [{ errors: 0 }],
  },
  {
    name: "fuzzer_bug_missing_follow_causes_assertion",
    fixture: "Fixture",
    malformed: "`if _ then \"\"` has no else",
    source: `
local _ = ({_=function()
return _
end,}),true,_[_()]
for l0=_[_[_[\`{function(l0)
end}\`]]],_[_.n6[_[_.n6]]],_[_[_.n6[_[_.n6]]]] do
_ += if _ then ""
end
return _
`,
    expect: [],
  },
  {
    name: "cannot_call_union_of_functions",
    fixture: "Fixture",
    source: `
         local f: (() -> ()) | (() -> () -> ()) = nil :: any
         f()
     `,
    expect: [{ errors: 0 }],
  },
  {
    name: "fuzzer_missing_follow_in_ast_stat_fun",
    fixture: "Fixture",
    source: `
        local _ = function<t0...>()
        end ~= _

        while (_) do
            _,_,_,_,_,_,_,_,_,_._,_ = nil
            function _(...):<t0...>()->()
            end
            function _<t0...>(...):any
                _ ..= ...
            end
            _,_,_,_,_,_,_,_,_,_,_ = nil
        end
    `,
    expect: [],
  },
  {
    name: "unifier_should_not_bind_free_types",
    fixture: "Fixture",
    flags: { LuauRemovePrimitiveTypeConstraintAndSubtypingUnifier: true, LuauIterativeTypeSearcher: true },
    ignoreMissingAnnotations: true,
    source: `
        function foo(player)
            local success,result = player:thing()
            if(success) then
                return "Successfully posted message.";
            elseif(not result) then
                return false;
            else
                return result;
            end
        end
    `,
    expect: [{ errors: 1 }, { error: 0, code: "TypeMismatch", fields: { wantedType: "string", givenType: "boolean" } }],
  },
  {
    name: "captured_local_is_assigned_a_function",
    fixture: "Fixture",
    source: `
        local f

        local function g()
            f()
        end

        function f()
        end
    `,
    expect: [{ errors: 0 }],
  },
  {
    name: "error_suppression_propagates_through_function_calls",
    fixture: "BuiltinsFixture",
    ignoreMissingAnnotations: true,
    source: `
        function first(x: any)
            return pairs(x)(x)
        end
    `,
    expect: [{ errors: 0 }, { type: "first", equals: "(any) -> (any?, any)" }],
  },
  {
    name: "fuzzer_normalizer_out_of_resources",
    fixture: "BuiltinsFixture",
    malformed: "the fuzzer's `Module 'l0':` header is not Luau, and `if _ then _ elseif _ then _` has no else",
    source: `
 Module 'l0':
local _ = true,...,_
if ... then
while _:_(_._G) do
do end
_ = _ and _
_ = 0 and {# _,}
local _ = "CCCCCCCCCCCCCCCCCCCCCCCCCCC"
local l0 = require(module0)
end
local function l0()
end
elseif _ then
l0 = _
end
do end
while _ do
_ = if _ then _ elseif _ then _,if _ then _ else _
_ = _()
do end
do end
if _ then
end
end
_ = _,{}

    `,
    expect: [],
  },
  {
    name: "overload_resolution_crash_when_argExprs_is_smaller_than_type_args",
    fixture: "BuiltinsFixture",
    source: `
--!strict
local parseError
type Set<T> = {[T]: any}
local function captureDependencies(
	saveToSet: Set<PubTypes.Dependency>,
	callback: (...any) -> any,
	...
)
	local data = table.pack(xpcall(callback, parseError, ...))
    end
`,
    expect: [],
  },
  {
    name: "unpack_depends_on_rhs_pack_to_be_fully_resolved",
    fixture: "Fixture",
    ignoreMissingAnnotations: true,
    source: `
--!strict
local function id(x)
    return x
end
local u,v = id(3), id(id(44))
`,
    expect: [{ type: "v", sameAs: { builtin: "number" } }, { errors: 0 }],
  },
  {
    name: "hidden_variadics_should_not_break_subtyping",
    fixture: "Fixture",
    source: `
        --!strict
        type FooType = {
            SetValue: (Value: number) -> ()
        }

        local Foo: FooType = {
            SetValue = function(Value: number)

            end
        }
    `,
    expect: [{ errors: 0 }],
  },
  {
    name: "coroutine_wrap_result_call",
    fixture: "BuiltinsFixture",
    source: `
        function foo(a, b)
            coroutine.wrap(a)(b)
        end
    `,
    expect: [],
  },
  {
    name: "recursive_function_calls_should_not_use_the_generalized_type",
    fixture: "Fixture",
    flags: { DebugLuauAssertOnForcedConstraint: true },
    ignoreMissingAnnotations: true,
    source: `
        --!strict

        function random()
            return true -- chosen by fair coin toss
        end

        local f
        f = 5
        function f()
            if random() then f() end
        end
    `,
    expect: [{ errors: 0 }],
  },
  {
    name: "recursive_function_calls_should_not_use_the_generalized_type_2",
    fixture: "Fixture",
    flags: { DebugLuauAssertOnForcedConstraint: true },
    ignoreMissingAnnotations: true,
    source: `
        --!strict

        function random()
            return true -- chosen by fair coin toss
        end

        local function f()
            if random() then f() end
        end
    `,
    expect: [{ errors: 0 }],
  },
  {
    name: "fuzz_unwind_mutually_recursive_union_type_func",
    fixture: "Fixture",
    flags: { DebugLuauForceOldSolver: false },
    source: `
        local _ = ...
        function _()
            _ = _
        end
        _[function(...) repeat until _(_[l100]) _ = _ end] += _
    `,
    expect: [{ errors: "some" }],
  },
  {
    name: "string_format_pack",
    fixture: "BuiltinsFixture",
    source: `
        local function foo(): (string, string, string)
            return "", "", ""
        end
        print(string.format("%s %s %s", foo()))
    `,
    expect: [{ errors: 0 }],
  },
  {
    name: "string_format_pack_variadic",
    fixture: "BuiltinsFixture",
    source: `
        local foo : () -> (...string) = (nil :: any)
        print(string.format("%s %s %s", foo()))
    `,
    expect: [{ errors: 0 }],
  },
  {
    name: "table_annotated_explicit_self",
    fixture: "Fixture",
    flags: { DebugLuauForceOldSolver: false },
    ignoreMissingAnnotations: true,
    source: `
        type MyObject = {
            fn: (self: MyObject) -> number,
            field: number
        }

        local Foo = {} :: MyObject

        function Foo:fn()
            local _ = self
        end
    `,
    expect: [{ errors: 1 }, { anyError: "FunctionExitsWithoutReturning" }, { typeAt: [9, 24], equals: "MyObject" }],
  },
  {
    name: "oss_1871",
    fixture: "Fixture",
    flags: { DebugLuauForceOldSolver: false },
    ignoreMissingAnnotations: true,
    source: `
        export type Test = {
            [string]: (string) -> ()
        }

        local TestTbl: Test = {}

        function TestTbl.Hello(Param)
            local _ = Param
        end
    `,
    expect: [{ errors: 0 }, { typeAt: [8, 25], equals: "string" }],
  },
  {
    name: "io_manager_oop_ish",
    fixture: "BuiltinsFixture",
    flags: { DebugLuauForceOldSolver: false },
    ignoreMissingAnnotations: true,
    source: `
        type IIOManager = {
            __index: IIOManager,
            write: (self: IOManager, text: string, label: string?) -> number,
        }

        export type IOManager = setmetatable<{
            buffer: {string},
            memory: { [string]: number }
        }, IIOManager>;

        local IO = {} :: IIOManager
        IO.__index = IO

        function IO:write(text, label)
            local _ = self
            local _ = text
            local _ = label
            return 42
        end

        return IO
    `,
    expect: [
      { errors: 0 },
      { typeAt: [15, 25], equals: "IOManager" },
      { typeAt: [16, 25], equals: "string" },
      { typeAt: [17, 25], equals: "string?" },
    ],
  },
  {
    name: "generic_function_statement",
    fixture: "BuiltinsFixture",
    flags: { DebugLuauForceOldSolver: false },
    ignoreMissingAnnotations: true,
    source: `
        type Object = {
            foobar: <T>(number, string, T) -> T
        }

        local Obj = {} :: Object
        function Obj.foobar(bing, quxx, dunno)
            local _ = bing
            local _ = quxx
            return dunno
        end
    `,
    expect: [
      { errors: 0 },
      { typeAt: [7, 24], equals: "number" },
      { typeAt: [8, 24], equals: "string" },
      { typeAt: [9, 21], equals: "T" },
    ],
  },
  {
    name: "function_calls_should_not_crash",
    fixture: "BuiltinsFixture",
    flags: { DebugLuauForceOldSolver: false },
    malformed: "statements follow the `return` that ends its block",
    source: `
        return {
            StartAPI = function()
                local pointers = {}
                local API = {}
                local function getRealEnvResult(PointerOrPath)
                    if pointers[PointerOrPath] then
                        return pointers[PointerOrPath]
                    end
                end
                API.OnInvoke = function()
                    local realEnvResult, isResultPointer = getRealEnvResult(FunctionInEnvToRunPath)
                    return realEnvResult(table.unpack(args, 2, args.n))
                    if TableInEnvPath and type(TableInEnvPath) == 'string' then
                        local realEnvResult, isResultPointer = getRealEnvResult(TableInEnvPath)
                        return getmetatable(realEnvResult)
                    end
                    local realEnvResult, isResultPointer = getRealEnvResult(TableInEnvPath)
                    local metaTableInEnv = getmetatable(realEnvResult)
                    local result = metaTableInEnv[FuncToRun](realEnvResult,table.unpack(args, 3, args.n))
                end
            end
        }
    `,
    expect: [],
  },
  {
    name: "unnecessary_nil_in_lower_bound_of_generic",
    fixture: "BuiltinsFixture",
    mode: "nonstrict",
    source: `
        function isAnArray(value)
            if type(value) == "table" then
                for index, _ in next, value do
                    -- assert index is not nil
                    math.max(0, index)
                end
                return true
            else
                return false
            end
        end
`,
    expect: [{ errors: 0 }],
  },
  {
    name: "call_function_with_nothing_but_nil",
    fixture: "Fixture",
    ignoreMissingAnnotations: true,
    source: `
        local function f(n: number, x: string?, y: string?, z: string?) end

        local function g(n)
            f(n)
        end
    `,
    expect: [{ errors: 0 }],
  },
  {
    name: "oss_1640",
    fixture: "BuiltinsFixture",
    source: `
        --!strict
        table.create(1) -- top function call

        local function f(): string
            if true then
                table.create(1) -- middle function call
            end

            return table.concat({})
        end
    `,
    expect: [{ errors: 0 }],
  },
  {
    name: "oss_1854",
    fixture: "BuiltinsFixture",
    source: `
        --!strict
        local function bug()
            local counter = 1
            local work = buffer.create(64)
            local function get_block()
                buffer.writeu32(work, 48, counter)
                counter = (counter + 1) % 0x100000000
                return work
            end
        end
    `,
    expect: [{ errors: 0 }],
  },
  {
    name: "cli_119545_pass_lambda_inside_table",
    fixture: "Fixture",
    flags: { DebugLuauForceOldSolver: false },
    source: `
        --!strict
        type foo1 = { foo: (number) -> () }
        type foo2 = { read foo: (number) -> () }
        local function bar1(foo: foo1) end
        local function bar2(foo: foo2) end

        local baz = { foo = function(number: number) end, }
        bar1(baz)
        bar2(baz)
    `,
    expect: [{ errors: 0 }],
  },
  {
    name: "oss_2065_bidirectional_inference_function_call",
    fixture: "Fixture",
    flags: { DebugLuauForceOldSolver: false, DebugLuauAssertOnForcedConstraint: true },
    source: `
        local function foo(callback: () -> (() -> ())?)
        end

        local someCondition: boolean = true

        foo(function()
            if someCondition then
                return nil
            end
            return function() end
        end)
    `,
    expect: [{ errors: 0 }],
  },
  {
    name: "bidirectionally_infer_lambda_with_partially_resolved_generic",
    fixture: "Fixture",
    flags: { DebugLuauForceOldSolver: false, DebugLuauAssertOnForcedConstraint: true },
    ignoreMissingAnnotations: true,
    source: `
        local function foo<T>(value: T)
            return function<R>(callback: (T) -> R)
            end
        end

        foo(3)(function (data)
            local _ = data
            return 42
        end)
    `,
    expect: [{ errors: 0 }, { typeAt: [7, 23], equals: "number" }],
  },
  {
    name: "bidirectional_inference_goes_through_ifelse",
    fixture: "Fixture",
    flags: { DebugLuauForceOldSolver: false, DebugLuauAssertOnForcedConstraint: true },
    source: `
        type Input = "1" | "2" | "3" | "4" | "5" | "6" | "7" | "8" | "9"
        local function getInputs(isDragonPunch: boolean): { Input }
            return if isDragonPunch then { "6", "8", "7" } else { "8", "7", "6" }
        end
    `,
    expect: [{ errors: 0 }],
  },
  {
    name: "overload_one_ok_one_potential",
    fixture: "Fixture",
    flags: { DebugLuauForceOldSolver: false },
    source: `
        local f: ((number) -> "one") & ((string) -> "two")

        local g = f(42)
        local h = f("huh")
    `,
    expect: [{ errors: 0 }, { type: "g", equals: "\"one\"" }, { type: "h", equals: "\"two\"" }],
  },
  {
    name: "overload_selection_ambiguous_call",
    fixture: "Fixture",
    flags: { DebugLuauForceOldSolver: false },
    source: `
        local f: ((number | string) -> "one") & ((number | boolean) -> "two")
        local g = f(42)
    `,
    expect: [
      { errors: 1 },
      {
        error: 0,
        code: "AmbiguousFunctionCall",
        fields: { arguments: "number", function: "((boolean | number) -> \"two\") & ((number | string) -> \"one\")" },
      },
      { type: "g", equals: "*error-type*" },
    ],
  },
  {
    name: "overload_selection_pick_better_arity",
    fixture: "Fixture",
    flags: { DebugLuauForceOldSolver: false },
    source: `
        local f: ((number) -> "one") & ((number, number) -> "two")
        -- Casting here so that we always hit the case in overload selection
        -- where one part has the correct arity but incorrect argument types,
        -- and the other has the incorrect arity.
        local g = f("s" :: string)
    `,
    expect: [
      { errors: 1 },
      { error: 0, code: "TypeMismatch", fields: { wantedType: "number", givenType: "string" } },
      { type: "g", equals: "\"one\"" },
    ],
  },
  {
    name: "overload_selection_no_compatible_option",
    fixture: "Fixture",
    flags: { DebugLuauForceOldSolver: false },
    source: `
        local f: ((number) -> "one") & ((boolean) -> "two")
        local g = f("s" :: string)
    `,
    expect: [{ errors: 2 }, { type: "g", equals: "*error-type*" }],
  },
  {
    name: "overload_selection_bad_arity",
    fixture: "Fixture",
    flags: { DebugLuauForceOldSolver: false },
    source: `
        local function foo<T>(f: ((number, number) -> "one") & T)
            local huh = f(42)
            local _ = huh
        end
    `,
    expect: [{ errors: 1 }, { typeAt: [3, 23], equals: "*error-type*" }],
  },
  {
    name: "overload_selection_union_of_functions",
    fixture: "Fixture",
    flags: { DebugLuauForceOldSolver: false },
    ignoreMissingAnnotations: true,
    source: `
        local function foo(f: (() -> (number)) | (() -> (string)))
            return f()
        end

        local g = foo(nil :: any)
    `,
    expect: [{ errors: 0 }, { type: "g", equals: "number" }],
  },
  {
    name: "overload_selection_needs_to_retry",
    fixture: "Fixture",
    flags: { DebugLuauForceOldSolver: false },
    ignoreMissingAnnotations: true,
    source: `
        type RGB = { r: number, b: number, g: number }
        local BrickColor: ((number) -> RGB) & ((number, number, number) -> RGB) & ((string) -> RGB)
        function Lightning(li, Color)
            li.BrickColor = BrickColor(Color)
        end
    `,
    expect: [{ errors: 0 }, { type: "Lightning", equals: "({ BrickColor: RGB }, number) -> ()" }],
  },
  {
    name: "overload_selection_unambiguous_with_constraint",
    fixture: "Fixture",
    flags: { DebugLuauForceOldSolver: false },
    ignoreMissingAnnotations: true,
    source: `
        local f: ((string, number) -> string) & ((number, boolean) -> number)
        local function g(x)
            -- When selecting an overload at this point, we'll reject the
            -- second overload, and claim that this is the only possible
            -- overload with a constraint of \`x <: string\`.
            f(x, 42)
        end
    `,
    expect: [{ errors: 0 }, { type: "g", equals: "(string) -> ()" }],
  },
  {
    name: "oss_2118",
    fixture: "Fixture",
    source: `
        local foo: <P>(constructor: (P) -> any) -> (P) -> any = (nil :: any)
        local fn = foo(function (value: { test: true })
            return value.test
        end)
    `,
    expect: [{ errors: 0 }, { type: "fn", equals: "({ test: true }) -> any" }],
  },
  {
    name: "oss_2125",
    fixture: "BuiltinsFixture",
    flags: { DebugLuauForceOldSolver: false },
    source: `
        export type function CombineTableAndSetIndexer(a: type, b: type, c: type)
            local t = {}

            for key, value in a:properties() do
                t[key] = value.read
            end

            if b.tag == "table" then
                for key, value in b:properties() do
                    t[key] = value.read
                end
            end

            return types.newtable(t :: any, { index = types.number, readresult = c, writeresult = c })
        end

        type SpecialProperties = {
            test: string?,
        }

        local function component<Properties>(
            constructor: (props: Properties) -> ()
        ): (
            CombineTableAndSetIndexer<SpecialProperties, Properties, any>
        ) -> ()
            return function(props: Properties) end
        end

        local mrrp = component(function(thing: {
            meow: number,
        }) end)

        mrrp({
            meow = 5,
        })
    `,
    expect: [{ errors: 0 }],
  },
  {
    name: "function_argument_error_suppression",
    fixture: "Fixture",
    flags: { DebugLuauForceOldSolver: false },
    source: `
        local functions: {[any]: (any) -> ()} = {}
        functions.func1 = function(value: string) end
        functions.func2 = function(value: boolean) end
        functions.func3 = function(value: number) end
        functions.func4 = function(value: any) end
    `,
    expect: [{ errors: 0 }],
  },
  {
    name: "bidirectional_lambda_inference_applies_nilable_functions",
    fixture: "BuiltinsFixture",
    flags: { DebugLuauForceOldSolver: false, DebugLuauAssertOnForcedConstraint: true },
    source: `
        local listdir: (string, ((string) -> boolean)?) -> { string } = nil :: any
        listdir("my_directory", function (path)
            print(path)
            return true
        end)
    `,
    expect: [{ errors: 0 }, { typeAt: [3, 19], equals: "string" }],
  },
  {
    name: "function_statement_with_incorrect_function_type",
    fixture: "Fixture",
    flags: { LuauCheckFunctionStatementTypes: true },
    source: `
        local Library: { isnan: (number) -> number } = {} :: any

        function Library.isnan(s: string): boolean
            return s == "NaN"
        end
    `,
    expect: [
      { errors: 1 },
      {
        error: 0,
        code: "TypeMismatch",
        fields: { wantedType: "(number) -> number", givenType: "(string) -> boolean" },
      },
    ],
  },
  {
    name: "bidirectional_inference_allow_internal_generics",
    fixture: "Fixture",
    flags: { DebugLuauForceOldSolver: false, DebugLuauAssertOnForcedConstraint: true },
    source: `
        type testsuite = { case: (self: testsuite, <T>(T) -> T) -> () }

        local test1: { suite: (string, (testsuite) -> ()) -> () } = nil :: any

        test1.suite("LuteTestCommand", function(suite)
            suite:case(42)
        end)
    `,
    expect: [
      { errors: 1 },
      { error: 0, fields: { wantedType: "<T>(T) -> T", givenType: "number" }, code: "TypeMismatch" },
    ],
  },
  {
    name: "oss_2143",
    fixture: "Fixture",
    ignoreMissingAnnotations: true,
    source: `
        local function call<A..., R...>(c: (A...) -> R..., ...: A...): R...
            return c(...)
        end

        local function fn(a: number): { number }
            return nil :: any
        end

        local function fn2<T>(b: { T }, x: (T) -> ())
            return b
        end

        local values = call(fn, 2)

        fn2(values, function(x: number)
        end)

        local a = values[1]
    `,
    expect: [{ errors: 0 }],
  },
  {
    name: "apply_example_from_oss",
    fixture: "Fixture",
    source: `
        type something = { Something: number }
        type example = { Example: number }
        local function test(a: something): example
            return nil :: any
        end
        local function apply<T..., U...>(func: (T...) -> U..., ...: T...): (boolean, U...)
            return nil :: any
        end
        local b, result = apply(test, {
            Something = 1
        })
    `,
    expect: [{ errors: 0 }, { type: "result", equals: "{ Example: number }", options: { exhaustive: true } }],
  },
  {
    name: "oss_2109",
    fixture: "BuiltinsFixture",
    source: `
        local function Retry<T..., K...>(
            MaxRetries: number,
            RetryInterval: number,
            Function: (T...) -> (K...),
            ...: T...
        ): K...
            local Results
            local CurrentRetry = 0

            repeat
                Results = {pcall(Function, ...)}

                if not Results[1] then
                    CurrentRetry += 1
                end
            until Results[1] or CurrentRetry == MaxRetries

            return unpack(Results :: any, 2)
        end

        local function Test(a: number, b: number): number
            return a + b
        end

        local a = Retry(5, 1, Test, 5, 10)
    `,
    expect: [{ errors: 0 }, { type: "a", equals: "number" }],
  },
  {
    name: "pcall_example",
    fixture: "BuiltinsFixture",
    source: `
        local function makestr(n: number): string
            return tostring(n)
        end

        -- \`s\` now has type \`string\` and not \`unknown\`
        local success, s = pcall(makestr, 42)
    `,
    expect: [{ errors: 0 }, { type: "s", equals: "string" }],
  },
  {
    name: "bidirectional_function_statement_inference_with_extern",
    fixture: "ExternTypeFixture",
    ignoreMissingAnnotations: true,
    source: `
        type HasClass = { f: (ClassWithGenericMethod) -> () }
        local t = {} :: HasClass
        function t.f(cls)
            local _ = cls
            local foobar = cls.identity(42)
            local _ = foobar
        end
    `,
    expect: [
      { errors: 0 },
      { typeAt: [4, 23], equals: "ClassWithGenericMethod" },
      { typeAt: [6, 23], equals: "number" },
    ],
  },
  {
    name: "table_containing_factorial_standalone",
    fixture: "Fixture",
    flags: { DebugLuauAssertOnForcedConstraint: true },
    ignoreMissingAnnotations: true,
    source: `
        local coolmath = {}
        function coolmath.factorial(n: number)
            if n <= 1 then
                return 1
            end
            return coolmath.factorial(n - 1) * n
        end
    `,
    expect: [{ errors: 0 }],
  },
  {
    name: "table_containing_factorial_assign_later",
    fixture: "Fixture",
    flags: { DebugLuauForceOldSolver: false, DebugLuauAssertOnForcedConstraint: true },
    ignoreMissingAnnotations: true,
    source: `
        local coolmath = {}
        function coolmath.factorial(n: number)
            if n <= 1 then
                return 1
            end
            return coolmath.factorial(n - 1) * n
        end

        coolmath.factorial = function (s: string) end
    `,
    expect: [
      { errors: 1 },
      { error: 0, fields: { wantedType: "(number) -> number", givenType: "(string) -> ()" }, code: "TypeMismatch" },
    ],
  },
  {
    name: "table_containing_factorial_assign_with_correct_typing",
    fixture: "Fixture",
    flags: { DebugLuauAssertOnForcedConstraint: true },
    ignoreMissingAnnotations: true,
    source: `
        local coolmath = {}
        function coolmath.factorial(n: number)
            if n <= 1 then
                return 1
            end
            return coolmath.factorial(n - 1) * n
        end

        coolmath.factorial = function (n: number) return n end
        coolmath.factorial = "not a function"
    `,
    expect: [
      { errors: 1 },
      { error: 0, code: "TypeMismatch", fields: { wantedType: "(number) -> number", givenType: "string" } },
    ],
  },
  {
    name: "recursive_static_method_must_refer_to_the_ungeneralized_type",
    fixture: "BuiltinsFixture",
    ignoreMissingAnnotations: true,
    source: `
        local lexer = {}
        local subContent: string = ""
        function lexer.scan(s: string)
            for innerToken, innerContent in lexer.scan(subContent) do
                table.insert(innerToken, innerContent)
            end
            return {}, nil, nil
        end
    `,
    expect: [{ errors: 0 }],
  },
  {
    name: "oss_2216_recursive_global_function_works_as_expected",
    fixture: "BuiltinsFixture",
    flags: { DebugLuauAssertOnForcedConstraint: true },
    source: `
        type tb_any = {[any]:any}
        function flatten(... : tb_any) : tb_any
            local out = {}
            local par = {...}
            for i = 1,#par do
                if par[i] and typeof(par[i]) == "table" then
                    for n,v in par[i] do
                        if typeof(n) == "number" then
                            for m,u in flatten(v) do
                                out[m] = u -- type error
                            end
                        else
                            out[n] = v
                        end
                    end
                end
            end
            return out
        end
    `,
    expect: [{ errors: 0 }],
  },
  {
    name: "cli_187542_recursive_call_in_loop",
    fixture: "BuiltinsFixture",
    flags: {
      DebugLuauForceOldSolver: false,
      DebugLuauAssertOnForcedConstraint: true,
      LuauRemovePrimitiveTypeConstraintAndSubtypingUnifier: true,
    },
    ignoreMissingAnnotations: true,
    source: `
        function a(b)
            if true then return b end
            while false do
                b = a(b)
            end

            if true then return b end
        end
    `,
    expect: [{ errors: 1 }, { noError: "ConstraintSolvingIncompleteError" }],
  },
  {
    name: "global_function_redefinition",
    fixture: "Fixture",
    flags: { DebugLuauAssertOnForcedConstraint: true },
    ignoreMissingAnnotations: true,
    source: `
        function fact(n: number)
            return if n < 1 then 1 else n * fact(n - 1)
        end

        fact = "huh"
    `,
    expect: [
      { errors: 1 },
      { error: 0, fields: { wantedType: "(number) -> number", givenType: "string" }, code: "TypeMismatch" },
    ],
  },
  {
    name: "oss_2061_modify_visited_generic_ice",
    fixture: "Fixture",
    flags: { DebugLuauForceOldSolver: false },
    source: `
type actions<T=unknown, A...=...unknown> = { [string]: (state: T, A...) -> (T) }
type disconnect = () -> ()

type producer<state, actions = actions> = {
	get:
		& (() -> state)
		& (<T>(selector: (state) -> T) -> T),
} & actions

type interface = {
	create: <state>(default: state) -> <actions>(actions: actions) -> producer<state, actions>,
}

local a: interface
a.create()
    `,
    expect: [{ errors: 1 }, { error: 0, code: "CountMismatch" }],
  },
  {
    name: "unify_type_pack_stack_overflow",
    fixture: "Fixture",
    flags: { DebugLuauForceOldSolver: false },
    source: `
        local function a(): ...string
            return "hello", "world"
        end

        local function g<T...>()
            local function f(... : T...)
            end
            f("what", "is", "going", a())
        end
    `,
    expect: [
      { errors: 1 },
      {
        error: 0,
        code: "TypePackMismatch",
        fields: { wantedTp: "T...", givenTp: "string, string, string, ...string" },
      },
    ],
  },
  {
    name: "global_function_blocked",
    fixture: "Fixture",
    flags: { DebugLuauForceOldSolver: false, DebugLuauAssertOnForcedConstraint: true },
    ignoreMissingAnnotations: true,
    source: `
        --!strict
        local addInstanceToState: any = nil
        local inst: any = nil

        function ingestAllInstances(...): ()
            local id: number = addInstanceToState()
            local child: any = nil
            ingestAllInstances(child)
        end

        function handleDmQuery()
            ingestAllInstances()
        end

        return {}

    `,
    expect: [{ errors: 0 }],
  },
  {
    name: "generic_polarity_of_annotated_code",
    fixture: "Fixture",
    flags: { DebugLuauForceOldSolver: false },
    source: `
        local f: <T>(T) -> T = nil :: any
    `,
    expect: [
      { type: "f", kind: "FunctionType" },
      { type: "f", path: [{ generic: 0 }], kind: "GenericType", polarity: "Mixed" },
    ],
  },
  {
    name: "lute_tasklib_createtask",
    fixture: "BuiltinsFixture",
    flags: { DebugLuauForceOldSolver: false },
    ignoreMissingAnnotations: true,
    source: `
        local function createtask(f, ...)
            local data = {}

            data.co = coroutine.create(function(...)
                local success, result = pcall(f, ...)

                data.success = success
                data.result = result
            end)

            coroutine.resume(data.co, ...)
            return data
        end
    `,
    expect: [
      { errors: 0 },
      {
        type: "createtask",
        equals: "((...any) -> (unknown, ...unknown), ...any) -> { co: thread, result: unknown, success: boolean }",
      },
    ],
  },
  {
    name: "global_emplacing_steals_type_from_elsewhere",
    fixture: "Fixture",
    flags: { DebugLuauForceOldSolver: false },
    source: `
        local function f()
            return 42
        end
        local a = f()
        b = a
        local c = b
        function b()
        end
    `,
    expect: [{ type: "a", equals: "number" }, { type: "b", equals: "() -> ()" }, { type: "c", equals: "number" }],
  },
  {
    name: "are_we_in_the_new_solver",
    fixture: "BuiltinsFixture",
    flags: { DebugLuauForceOldSolver: false },
    ignoreMissingAnnotations: true,
    source: `
        -- This file should fail the old solver
        function add(a, b)
            return a + b
        end
        local vec2 = {}
        function vec2.new(x, y)
            return setmetatable({ x = x or 0, y = y or 0 }, {
                __add = function(v1, v2)
                    return { x = v1.x + v2.x, y = v1.y + v2.y }
                end,
            })
        end
        local a = add(1, 1)
        local b = add(vec2.new(0, 0), vec2.new(1, 1))
    `,
    expect: [{ errors: 0 }, { type: "a", equals: "number" }, { type: "b", equals: "{ x: number, y: number }" }],
  },
  {
    name: "dont_leak_generics_keyof",
    fixture: "BuiltinsFixture",
    flags: { DebugLuauForceOldSolver: false },
    ignoreMissingAnnotations: true,
    source: `
        local function makeOtherThing(template)
            return {
                Stuff = template
            }
        end

        local function makeThing(tbl)
            local returnThis = { Input = makeOtherThing(tbl) }

            function returnThis.Test(key: keyof<typeof(returnThis.Input.Stuff)>) end

            return returnThis
        end

        local thing = makeThing({a=1})
        thing.Test("a")

        local otherthing = makeThing({b = 42, c = 13})
        otherthing.Test("b")
        otherthing.Test("c")
    `,
    expect: [
      { errors: 0 },
      { type: "thing", equals: "{ Input: { Stuff: { a: number } }, Test: (\"a\") -> () }" },
      { type: "otherthing", equals: "{ Input: { Stuff: { b: number, c: number } }, Test: (\"b\" | \"c\") -> () }" },
    ],
  },
  {
    name: "bidi_inference_functions_complete_ex",
    fixture: "Fixture",
    source: `
        --!strict
        type Player = {}

        export type RemoteEventWrapper<T...> = {
            connect:( self: RemoteEventWrapper<T...>, callback: ((T...) -> ()) | ((player: Player, T...) -> ()) ) -> () -> (),
        }

        local function useRemoteEvent<T...>(remoteEventName: string, isUnreliable: boolean?): RemoteEventWrapper<T...>
            return nil :: any
        end

        type Payload = {
            name: string,
            time: number,
            data: { [string]: any },
        }

        local payload = useRemoteEvent<<(Payload)>>("initial-payload")

        -- We expect bidirectional inference to kick in here and ensure that
        -- player and payload have non-unknown types.
        payload:connect(function(player, payload)
            local _ = player
            local _ = payload
        end)

        return useRemoteEvent
    `,
    expect: [{ errors: 0 }, { typeAt: [23, 23], equals: "Player" }, { typeAt: [24, 23], equals: "Payload" }],
  },
  {
    name: "bidi_inference_union_of_functions_1",
    fixture: "Fixture",
    source: `
        local function f(_: ((string) -> ()) | ((number, number) -> ()))
        end

        f(function (one, two)
            local _ = one
            local _ = two
        end)
    `,
    expect: [{ errors: 0 }, { typeAt: [5, 23], equals: "number" }, { typeAt: [6, 23], equals: "number" }],
  },
  {
    name: "bidi_inference_union_of_functions_2",
    fixture: "Fixture",
    source: `
        local function f(_: ((string) -> ()) | ((number, number) -> ()))
        end

        f(function (one)
            local _ = one
        end)
    `,
    expect: [{ errors: 0 }, { typeAt: [5, 23], equals: "string" }],
  },
  {
    name: "bidi_inference_union_of_functions_3",
    fixture: "Fixture",
    source: `
        local function f(_: ((string) -> ()) | ((number) -> ()))
        end

        f(function (one)
            local _ = one
        end)
    `,
    expect: [{ errors: 0 }, { typeAt: [5, 23], equals: "string" }],
  },
  {
    name: "bidi_inference_union_of_functions_4",
    fixture: "Fixture",
    source: `
        local function f(_: ((string) -> ())?)
        end

        f(function (one)
            local _ = one
        end)
    `,
    expect: [{ errors: 0 }, { typeAt: [5, 23], equals: "string" }],
  },
  {
    name: "bidi_inference_variadic_inner_lambda",
    fixture: "BuiltinsFixture",
    source: `
        local f: ({ (number, ...string) -> () }) -> () = nil :: any
        f(
            {
                function (alpha, beta, gamma)
                    print(alpha, beta, gamma)
                end
            }
        )
    `,
    expect: [
      { errors: 0 },
      { typeAt: [5, 27], equals: "number" },
      { typeAt: [5, 34], equals: "string" },
      { typeAt: [5, 40], equals: "string" },
    ],
  },
  {
    name: "bidi_inference_variadic_top_level",
    fixture: "BuiltinsFixture",
    source: `
        local Context = {}
        Context.__index = Context
        type ContextData = {}
        type Context = setmetatable<ContextData, typeof(Context)>
        function Context.text(self: Context, text: string): string
            return text
        end
        type Handler = (Context) -> string
        local function post(path: string, first: Handler, ...: Handler)
        end
        post(
            "/validate",
            function(c)
                return c:text("ok")
            end,
            function(c)
                return c:text(\`not ok\`)
            end
        )
    `,
    expect: [{ errors: 0 }],
  },
  {
    name: "bidirectional_inference_variadic_type_pack_read_only_prop",
    fixture: "BuiltinsFixture",
    source: `
        local foo: { read bar: (...string) -> () } = {
            bar = function (foobar)
                print(foobar)
            end
        }
    `,
    expect: [{ errors: 0 }, { typeAt: [3, 24], equals: "string" }],
  },
  {
    name: "bidi_inference_union_of_functions_distinguished_by_return_type",
    fixture: "Fixture",
    flags: { DebugLuauForceOldSolver: false, LuauBidirectionalInferenceBetterLambdaHandling: true },
    source: `
        local function useEffect(callback: (() -> ()) | (() -> () -> ()), deps: {any}?): ()
        end

        useEffect(function()
            return function()
            end
        end)
    `,
    expect: [{ errors: 0 }],
  },
  {
    name: "pass_generic_function_to_pcall",
    fixture: "BuiltinsFixture",
    flags: { LuauHigherOrderGenericInference: true },
    ignoreMissingAnnotations: true,
    source: `
        local function identity<T>(t: T)
            return t
        end

        local ok, result = pcall(identity, 42)
    `,
    expect: [{ errors: 0 }, { type: "result", equals: "number" }],
  },
  {
    name: "call_with_any_arg_and_optional_return_arg",
    fixture: "Fixture",
    flags: { LuauCallErrorReportingRecoversArgumentLocationsForPacks: true },
    source: `
        --!strict
        local hrp : any = true
        local boo : () -> number? = (nil ::any)
        local bad : (x : number, y : number) -> () = (nil :: any)
        bad(hrp, boo())
    `,
    expect: [
      { errors: 1 },
      {
        error: 0,
        code: "TypeMismatch",
        fields: { wantedType: "number", givenType: "number?" },
        location: [5, 17, 5, 22],
      },
    ],
  },
  {
    name: "methods_of_exported_tables_require_annotations",
    fixture: "Fixture",
    flags: {
      DebugLuauForceOldSolver: false,
      LuauExportValueSyntax: true,
      DebugLuauWarnOnUnannotatedTopLevelFunctions: true,
    },
    skip: {
      notApplicable: "uses `export local`, which is off by default in Luau, behind the LuauExportValueSyntax flag",
    },
    unparsed: { divergence: "No `export local`, `export const` or `export function`" },
    source: `
        function abs(a: number): number
            return if a < 0 then -a else a
        end

        export local T = {}

        function T.foo(argumentOne)
            return function(y) -- No warning here
                return abs(argumentOne), abs(y)
            end
        end
    `,
    expect: [{ errors: 1 }, { error: 0, code: "TypeAnnotationRequired", location: [7, 17, 7, 35] }],
  },
  {
    name: "indicate_an_inferred_generic",
    fixture: "Fixture",
    flags: {
      DebugLuauForceOldSolver: false,
      LuauExportValueSyntax: true,
      DebugLuauWarnOnUnannotatedTopLevelFunctions: true,
    },
    skip: {
      notApplicable: "uses `export function`, which is off by default in Luau, behind the LuauExportValueSyntax flag",
    },
    unparsed: { divergence: "No `export local`, `export const` or `export function`" },
    source: `
        export function id(x)
            return x
        end
    `,
    expect: [{ errors: 1 }, { error: 0, message: "Type annotation required here.  Consider <T>(x: T) -> T" }],
  },
  {
    name: "inner_functions_dont_require_annotations",
    fixture: "Fixture",
    flags: {
      DebugLuauForceOldSolver: false,
      LuauExportValueSyntax: true,
      DebugLuauWarnOnUnannotatedTopLevelFunctions: true,
    },
    skip: {
      notApplicable: "uses `export function`, which is off by default in Luau, behind the LuauExportValueSyntax flag",
    },
    unparsed: { divergence: "No `export local`, `export const` or `export function`" },
    source: `
        function abs(a: number): number
            return if a < 0 then -a else a
        end

        export function foo(argumentOne): (number) -> (number, number)
            return function(y) -- No warning here
                return abs(argumentOne), abs(y)
            end
        end

        function inner() -- no warning here
        end
    `,
    expect: [
      { errors: 1 },
      {
        error: 0,
        location: [5, 24, 5, 70],
        message: "Type annotation required here.  Consider (argumentOne: number) -> (number) -> (number, number)",
      },
    ],
  },
  {
    name: "function_return_types_might_require_annotations",
    fixture: "Fixture",
    flags: {
      DebugLuauForceOldSolver: false,
      LuauExportValueSyntax: true,
      DebugLuauWarnOnUnannotatedTopLevelFunctions: true,
    },
    skip: {
      notApplicable: "uses `export function`, which is off by default in Luau, behind the LuauExportValueSyntax flag",
    },
    unparsed: { divergence: "No `export local`, `export const` or `export function`" },
    source: `
        function abs(a: number)
            return if a < 0 then -a else a
        end

        export function foo(argumentOne)
            return function(y) -- No warning here
                return abs(argumentOne), abs(y)
            end
        end

        function take_five()
            return 5
        end
    `,
    expect: [
      { errors: 3 },
      { error: 0, location: [1, 17, 1, 31] },
      { error: 1, location: [5, 24, 5, 40] },
      { error: 2, location: [11, 17, 11, 28] },
    ],
  },
  {
    name: "non_exported_functions_might_also_require_annotations",
    fixture: "Fixture",
    flags: {
      DebugLuauForceOldSolver: false,
      LuauExportValueSyntax: true,
      DebugLuauWarnOnUnannotatedTopLevelFunctions: true,
    },
    skip: {
      notApplicable: "uses `export function`, which is off by default in Luau, behind the LuauExportValueSyntax flag",
    },
    unparsed: { divergence: "No `export local`, `export const` or `export function`" },
    source: `
        function abs(a: number): number
            return if a < 0 then -a else a
        end

        export function foo(argumentOne): (number) -> (number, number)
            return function(y)
                return abs(argumentOne), abs(y)
            end
        end

        function inner(_x)
        end
    `,
    expect: [
      { errors: 2 },
      { error: 0, code: "TypeAnnotationRequired", location: [5, 24, 5, 70] },
      { error: 1, code: "TypeAnnotationRequired", location: [11, 17, 11, 26] },
    ],
  },
  {
    name: "vararg_needs_annotation",
    fixture: "Fixture",
    flags: {
      DebugLuauForceOldSolver: false,
      LuauExportValueSyntax: true,
      DebugLuauWarnOnUnannotatedTopLevelFunctions: true,
    },
    skip: {
      notApplicable: "uses `export function`, which is off by default in Luau, behind the LuauExportValueSyntax flag",
    },
    unparsed: { divergence: "No `export local`, `export const` or `export function`" },
    source: `
        export function sum(a, ...): number
            if a == nil then
                return 0
            else
                return a + sum(...)
            end
        end

        export function sum2(a: number?, ...: number): number
            if a == nil then
                return 0
            else
                return a + sum(...)
            end
        end
    `,
    expect: [
      { errors: 2 },
      { error: 0, code: "UninhabitedTypeFunction", location: [5, 23, 5, 35] },
      { error: 1, code: "TypeAnnotationRequired", location: [1, 24, 1, 43] },
    ],
  },
  {
    name: "vararg_specified_but_inferred_empty",
    fixture: "Fixture",
    flags: {
      DebugLuauForceOldSolver: false,
      LuauExportValueSyntax: true,
      DebugLuauWarnOnUnannotatedTopLevelFunctions: true,
    },
    skip: {
      notApplicable: "uses `export function`, which is off by default in Luau, behind the LuauExportValueSyntax flag",
    },
    unparsed: { divergence: "No `export local`, `export const` or `export function`" },
    source: `
        local abs: (number) -> number = function(a: number)
            return if a < 0 then -a else a
        end

        export function abs2(a: number, ...)
            return abs(a, ...)
        end
    `,
    expect: [{ errors: 1 }, { error: 0, code: "TypeAnnotationRequired", location: [5, 24, 5, 44] }],
  },
  {
    name: "semantic_subtyping_not_working",
    fixture: "Fixture",
    flags: { LuauRefactorStringSemanticSubtyping: true },
    ignoreMissingAnnotations: true,
    source: `
        --!strict
        local function s(x: string | boolean | nil) end
        local function f(a) return a end
        local function g(a) s(f(a)) end
    `,
    expect: [{ errors: 0 }],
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
  {
    name: "oss_2670_generic_leaking_indexer_1",
    fixture: "Fixture",
    flags: { LuauDoNotLeakGenericsInIndexer: true },
    source: `
        local function setDefault<K, V>(t: { [K]: V? }): V
            return nil :: any
        end

        local t = {hello = "world"}
        setDefault(t, "green", "42")

        local x = t["h"]

    `,
    expect: [
      { errors: 0 },
      { type: "t", equals: "{ [unknown]: unknown?, hello: string }", options: { exhaustive: true } },
      { type: "x", equals: "any", options: { exhaustive: true } },
    ],
  },
  {
    name: "oss_2670_generic_leaking_indexer_2",
    fixture: "BuiltinsFixture",
    flags: { LuauDoNotLeakGenericsInIndexer: true },
    source: `
        local set: <K, V>({ [K | number]: V | string }) -> V

        local t = {hello = "world"}
        set(t)

        local k, v = next(t)

    `,
    expect: [
      { errors: 0 },
      { type: "k", equals: "number?", options: { exhaustive: true } },
      { type: "v", equals: "string", options: { exhaustive: true } },
    ],
  },
  {
    name: "bidirectional_inference_callback_in_array",
    fixture: "Fixture",
    source: `
        type Callback = (string) -> ()

        local t: { Callback } = {
            function (s)
                s.uper("hello")
            end
        }
    `,
    expect: [{ errors: 1 }, { anyError: "UnknownProperty" }],
  },
  {
    name: "let_generalization_direct",
    fixture: "BuiltinsFixture",
    flags: { LuauThreadGeneralizeThroughConstraintGeneration: true },
    source: `
        local Func = function(x, y)
            return x * y
        end
        local result1 = Func(42, 13)
        local result2 = Func(42, vector.create(1, 2, 3))
    `,
    expect: [
      { errors: 0 },
      { type: "result1", equals: "number", options: { exhaustive: true } },
      { type: "result2", equals: "vector", options: { exhaustive: true } },
    ],
  },
  {
    name: "let_generalization_direct_one_level",
    fixture: "BuiltinsFixture",
    flags: { LuauThreadGeneralizeThroughConstraintGeneration: true },
    source: `
        local tbl = {
            Func = function(x, y)
                return x * y
            end
        }
        local result1 = tbl.Func(42, 13)
        local result2 = tbl.Func(42, vector.create(1, 2, 3))
    `,
    expect: [
      { errors: 0 },
      { type: "result1", equals: "number", options: { exhaustive: true } },
      { type: "result2", equals: "vector", options: { exhaustive: true } },
    ],
  },
  {
    name: "let_generalization_return_not_generalized",
    fixture: "Fixture",
    flags: { LuauThreadGeneralizeThroughConstraintGeneration: true },
    source: `
        local f = function()
            return function(x) return x end
        end
        local g = f()
        local r1 = g(42)
        local r2 = g("hello")
    `,
    expect: [
      { errors: 0 },
      { type: "r1", equals: "number", options: { exhaustive: true } },
      { type: "r2", equals: "string", options: { exhaustive: true } },
    ],
  },
  {
    name: "let_generalization_forin_iterator",
    fixture: "Fixture",
    flags: { LuauThreadGeneralizeThroughConstraintGeneration: true },
    source: `
        local makeIter = function(arr)
            local i = 0
            return function()
                i = i + 1
                return arr[i]
            end
        end
        local nums = makeIter({1, 2, 3})
        local strs = makeIter({"a", "b", "c"})
    `,
    expect: [
      { errors: 0 },
      { type: "nums", equals: "(...any) -> number", options: { exhaustive: true } },
      { type: "strs", equals: "(...any) -> string", options: { exhaustive: true } },
    ],
  },
  {
    name: "let_generalization_assign_statement",
    fixture: "BuiltinsFixture",
    flags: { LuauThreadGeneralizeThroughConstraintGeneration: true },
    source: `
        local Func
        Func = function(x, y)
            return x * y
        end
        local result1 = Func(42, 13)
        local result2 = Func(42, vector.create(1, 2, 3))
    `,
    expect: [
      { errors: 0 },
      { type: "result1", equals: "number", options: { exhaustive: true } },
      { type: "result2", equals: "vector", options: { exhaustive: true } },
    ],
  },
  {
    name: "let_generalization_multiple_values",
    fixture: "Fixture",
    flags: { LuauThreadGeneralizeThroughConstraintGeneration: true },
    source: `
        local a, b = function(x) return x end, function(y) return y end
        local r1 = a(42)
        local r2 = a("hello")
        local r3 = b(3.14)
        local r4 = b("world")
    `,
    expect: [
      { errors: 0 },
      { type: "r1", equals: "number", options: { exhaustive: true } },
      { type: "r2", equals: "string", options: { exhaustive: true } },
      { type: "r3", equals: "number", options: { exhaustive: true } },
      { type: "r4", equals: "string", options: { exhaustive: true } },
    ],
  },
  {
    name: "let_generalization_second_layer",
    fixture: "Fixture",
    ignoreMissingAnnotations: true,
    source: `
        --!strict
        local function id(x)
          return x
        end

        local f = id(function (x)
          return x
        end)

        local g = f(42)
        local h = f("hmmm")
    `,
    expect: [
      { errors: 0 },
      { type: "g", equals: "number", options: { exhaustive: true } },
      { type: "h", equals: "string", options: { exhaustive: true } },
    ],
  },
  {
    name: "setmetatable_lambda_generalizes_across_calls",
    fixture: "BuiltinsFixture",
    flags: { LuauTraverseScopeToFunction: true },
    source: `
        local a = setmetatable({}, {
            __call = function(self, x) return x end,
        })
        local r1 = a(42)
        local r2 = a("hello")
    `,
    expect: [
      { errors: 0 },
      { type: "r1", equals: "number", options: { exhaustive: true } },
      { type: "r2", equals: "string", options: { exhaustive: true } },
    ],
  },
  {
    name: "weakoptional_reduces_over_generic",
    fixture: "Fixture",
    ignoreMissingAnnotations: true,
    source: `
        local function id(x)
            return x
        end

        local function f(g)
            local x = id(g())
            local r = if x then x else nil
            return r
        end
    `,
    expect: [{ errors: 0 }, { type: "f", equals: "(() -> (unknown)) -> ~(false?)?", options: { exhaustive: true } }],
  },
  {
    name: "generalize_type_in_if_body_scope",
    fixture: "Fixture",
    flags: { LuauTraverseScopeToFunction: true },
    ignoreMissingAnnotations: true,
    source: `
        local function f(cond)
            if cond then
                local g = function(x) return x end
                local r1 = g(42)
                local r2 = g("hello")
            end
        end
    `,
    expect: [{ errors: 0 }],
  },
  {
    name: "extend_typepack_bound_indirection_preserves_references",
    fixture: "Fixture",
    flags: { LuauRemovePrimitiveTypeConstraintAndSubtypingUnifier: true, LuauTraverseScopeToFunction: true },
    ignoreMissingAnnotations: true,
    source: `
        local function f(g)
            local a, b = g()
            local c, d = g()
            local n: number? = g()
        end
    `,
    expect: [{ errors: 0 }],
  },
]);
