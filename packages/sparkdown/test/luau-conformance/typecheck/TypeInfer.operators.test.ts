import { NEW_SOLVER_GUARD_REASON, portUpstreamFile } from "./portedCases";

portUpstreamFile("TypeInfer.operators.test.cpp", [
  {
    name: "or_joins_types",
    fixture: "Fixture",
    source: `
        local s = "a" or 10
        local x:string|number = s
    `,
    expect: [
      { errors: 0 },
      { type: "s", equals: "(string & ~(false?)) | number" },
      { type: "x", equals: "number | string" },
    ],
  },
  {
    name: "or_joins_types_with_no_extras",
    fixture: "Fixture",
    source: `
        local s = "a" or 10
        local x:number|string = s
        local y = x or "s"
    `,
    expect: [
      { errors: 0 },
      { type: "s", equals: "(string & ~(false?)) | number" },
      { type: "y", equals: "number | string" },
    ],
  },
  {
    name: "or_joins_types_with_no_superfluous_union",
    fixture: "Fixture",
    source: `
        local s = "a" or "b"
        local x:string = s
    `,
    expect: [{ errors: 0 }, { type: "s", equals: "(string & ~(false?)) | string" }],
  },
  {
    name: "and_does_not_always_add_boolean",
    fixture: "Fixture",
    source: `
        local s = "a" and 10
        local x:boolean|number = s
    `,
    expect: [{ errors: 0 }, { type: "s", equals: "number" }],
  },
  {
    name: "and_adds_boolean_no_superfluous_union",
    fixture: "Fixture",
    source: `
        local s = "a" and true
        local x:boolean = s
    `,
    expect: [{ errors: 0 }, { type: "x", equals: "boolean" }],
  },
  {
    name: "and_or_ternary",
    fixture: "Fixture",
    source: `
        local s = (1/2) > 0.5 and "a" or 10
    `,
    expect: [{ errors: 0 }, { type: "s", equals: "number | string" }],
  },
  {
    name: "primitive_arith_no_metatable",
    fixture: "BuiltinsFixture",
    ignoreMissingAnnotations: true,
    source: `
        function add(a: number, b: string)
            return a + (tonumber(b) :: number), tostring(a) .. b
        end
        local n, s = add(2,"3")
    `,
    expect: [
      { errors: 0 },
      { type: "add", path: [{ result: 0 }], equals: "number" },
      { type: "n", equals: "number" },
      { type: "s", equals: "string" },
    ],
  },
  {
    name: "primitive_arith_no_metatable_with_follows",
    fixture: "Fixture",
    source: `
        local PI=3.1415926535897931
        local SOLAR_MASS=4*PI * PI
    `,
    expect: [{ errors: 0 }, { type: "SOLAR_MASS", sameAs: { builtin: "number" } }],
  },
  {
    name: "primitive_arith_possible_metatable",
    fixture: "Fixture",
    ignoreMissingAnnotations: true,
    source: `
        function add(a: number, b: any)
            return a + b
        end
        local t = add(1,2)
    `,
    expect: [{ errors: 0 }, { type: "t", equals: "any" }],
  },
  {
    name: "some_primitive_binary_ops",
    fixture: "Fixture",
    source: `
        local a = 4 + 8
        local b = a + 9
        local s = 'hotdogs'
        local t = s .. s
        local c = b - a
    `,
    expect: [
      { errors: 0 },
      { type: "a", equals: "number" },
      { type: "b", equals: "number" },
      { type: "s", equals: "string" },
      { type: "t", equals: "string" },
      { type: "c", equals: "number" },
    ],
  },
  {
    name: "floor_division_binary_op",
    fixture: "Fixture",
    source: `
        local a = 4 // 8
        local b = -4 // 9
        local c = 9
        c //= -6.5
    `,
    expect: [
      { errors: 0 },
      { type: "a", equals: "number" },
      { type: "b", equals: "number" },
      { type: "c", equals: "number" },
    ],
  },
  {
    name: "typecheck_overloaded_multiply_that_is_an_intersection",
    fixture: "BuiltinsFixture",
    ignoreMissingAnnotations: true,
    source: `
        --!strict
        local Vec3 = {}
        Vec3.__index = Vec3
        function Vec3.new()
            return setmetatable({x=0, y=0, z=0}, Vec3)
        end

        export type Vec3 = typeof(Vec3.new())

        local thefun: any = function(self, o) return self end

        local multiply: ((Vec3, Vec3) -> Vec3) & ((Vec3, number) -> Vec3) = thefun

        Vec3.__mul = multiply

        local a = Vec3.new()
        local b = Vec3.new()
        local c = a * b
        local d = a * 2
        local e = a * 'cabbage'
    `,
    expect: [
      { errors: 1 },
      { type: "a", equals: "Vec3" },
      { type: "b", equals: "Vec3" },
      { type: "c", equals: "Vec3" },
      { type: "d", equals: "Vec3" },
      { type: "e", equals: "mul<Vec3, string>" },
    ],
  },
  {
    name: "typecheck_overloaded_multiply_that_is_an_intersection_on_rhs",
    fixture: "BuiltinsFixture",
    ignoreMissingAnnotations: true,
    source: `
        --!strict
        local Vec3 = {}
        Vec3.__index = Vec3
        function Vec3.new()
            return setmetatable({x=0, y=0, z=0}, Vec3)
        end

        export type Vec3 = typeof(Vec3.new())

        local thefun: any = function(self, o) return self end

        local multiply: ((Vec3, Vec3) -> Vec3) & ((Vec3, number) -> Vec3) = thefun

        Vec3.__mul = multiply

        local a = Vec3.new()
        local b = Vec3.new()
        local c = b * a
        local d = 2 * a
        local e = 'cabbage' * a
    `,
    expect: [
      { errors: 1 },
      { type: "a", equals: "Vec3" },
      { type: "b", equals: "Vec3" },
      { type: "c", equals: "Vec3" },
      { type: "d", equals: "Vec3" },
      { type: "e", equals: "mul<string, Vec3>" },
    ],
  },
  {
    name: "compare_numbers",
    fixture: "Fixture",
    source: `
        local a = 441
        local b = 0
        local c = a < b
    `,
    expect: [{ errors: 0 }],
  },
  {
    name: "compare_strings",
    fixture: "Fixture",
    source: `
        local a = '441'
        local b = '0'
        local c = a < b
    `,
    expect: [{ errors: 0 }],
  },
  {
    name: "cannot_indirectly_compare_types_that_do_not_have_a_metatable",
    fixture: "Fixture",
    source: `
        local a = {}
        local b = {}
        local c = a < b
    `,
    expect: [{ errors: 1 }, { error: 0, code: "CannotCompareUnrelatedTypes" }],
  },
  {
    name: "cannot_indirectly_compare_types_that_do_not_offer_overloaded_ordering_operators",
    fixture: "BuiltinsFixture",
    ignoreMissingAnnotations: true,
    source: `
        local M = {}
        function M.new()
            return setmetatable({}, M)
        end
        type M = typeof(M.new())

        local a = M.new()
        local b = M.new()
        local c = a < b
    `,
    expect: [{ errors: 1 }, { error: 0, code: "CannotCompareUnrelatedTypes" }],
  },
  {
    name: "cannot_compare_tables_that_do_not_have_the_same_metatable",
    fixture: "BuiltinsFixture",
    ignoreMissingAnnotations: true,
    source: `
        --!strict
        local M = {}
        function M.new()
            return setmetatable({}, M)
        end
        function M.__lt(left, right) return true end

        local a = M.new()
        local b = {}
        local c = a < b -- line 10
        local d = b < a -- line 11
    `,
    expect: [{ errors: 2 }, { error: 0, location: [10, 18, 10, 23] }, { error: 1, location: [11, 18, 11, 23] }],
  },
  {
    name: "produce_the_correct_error_message_when_comparing_a_table_with_a_metatable_with_one_that_does_not",
    fixture: "BuiltinsFixture",
    ignoreMissingAnnotations: true,
    source: `
        --!strict
        local M = {}
        function M.new()
            return setmetatable({}, M)
        end
        function M.__lt(left, right) return true end
        type M = typeof(M.new())

        local a = M.new()
        local b = {}
        local c = a < b -- line 10
    `,
    expect: [
      { errors: 1 },
      {
        error: 0,
        code: "GenericError",
        fields: { message: "Types M and b cannot be compared with < because they do not have the same metatable" },
      },
    ],
  },
  {
    name: "in_nonstrict_mode_strip_nil_from_intersections_when_considering_relational_operators",
    fixture: "Fixture",
    source: `
        --!nonstrict

        function maybe_a_number(): number?
            return 50
        end

        local a = maybe_a_number() < maybe_a_number()
    `,
    expect: [{ errors: 0 }],
  },
  {
    name: "compound_assign_basic",
    fixture: "Fixture",
    source: `
        local s = 10
        s += 20
    `,
    expect: [{ errors: 0 }, { type: "s", equals: "number" }],
  },
  {
    name: "compound_assign_mismatch_op",
    fixture: "Fixture",
    flags: { LuauCompoundAssignSeedsAstTypes: true },
    source: `
        local s = 10
        s += true
    `,
    expect: [{ errors: 1 }, { error: 0, code: "UninhabitedTypeFunction", fields: { ty: "add<number, boolean>" } }],
  },
  {
    name: "compound_assign_reports_invalid_vector_arithmetic",
    fixture: "BuiltinsFixture",
    flags: { LuauCompoundAssignSeedsAstTypes: true },
    source: `
        local x = vector.zero
        x = x + 1

        local y = vector.zero
        y += 1
    `,
    expect: [
      { errors: 2 },
      { error: 0, code: "UninhabitedTypeFunction", fields: { ty: "add<vector, number>" } },
      { error: 1, code: "UninhabitedTypeFunction", fields: { ty: "add<vector, number>" } },
    ],
  },
  {
    name: "compound_assign_mismatch_result",
    fixture: "Fixture",
    flags: { LuauCompoundAssignSeedsAstTypes: true },
    source: `
        local s = 'hello'
        s += 10
    `,
    expect: [{ errors: 1 }, { error: 0, code: "UninhabitedTypeFunction", fields: { ty: "add<string, number>" } }],
  },
  {
    name: "compound_assign_metatable",
    fixture: "BuiltinsFixture",
    source: `
        --!strict
        type V2B = { x: number, y: number }
        local v2b: V2B = { x = 0, y = 0 }
        local VMT = {}

        VMT.__add = function(a: V2, b: V2): V2
            return setmetatable({ x = a.x + b.x, y = a.y + b.y }, VMT)
        end

        type V2 = typeof(setmetatable(v2b, VMT))

        local v1: V2 = setmetatable({ x = 1, y = 2 }, VMT)
        local v2: V2 = setmetatable({ x = 3, y = 4 }, VMT)
        v1 += v2
    `,
    expect: [{ errors: 0 }],
  },
  {
    name: "compound_assign_metatable_with_changing_return_type",
    fixture: "BuiltinsFixture",
    flags: { DebugLuauForceOldSolver: false },
    ignoreMissingAnnotations: true,
    source: `
        --!strict
        type T = { x: number }
        local MT = {}

        function MT:__add(other): number
            return 112
        end

        local t = setmetatable({x = 2}, MT)
        local u = t + 3
        t += 3
    `,
    expect: [{ errors: 1 }, { error: 0, code: "TypeMismatch", fields: { wantedType: "t", givenType: "number" } }],
  },
  {
    name: "compound_assign_result_must_be_compatible_with_var",
    fixture: "BuiltinsFixture",
    ignoreMissingAnnotations: true,
    source: `
        function __add(left, right)
            return 123
        end

        local mt = {
            __add = __add,
        }

        local x = setmetatable({}, mt)
        local v: number

        v += x -- okay: number + x -> number
        x += v -- not okay: x </: number
    `,
    expect: [
      { errors: 1 },
      { error: 0, location: [13, 8, 13, 14], code: "TypeMismatch", fields: { wantedType: "x", givenType: "number" } },
    ],
  },
  {
    name: "compound_assign_mismatch_metatable",
    fixture: "BuiltinsFixture",
    source: `
        --!strict
        type V2B = { x: number, y: number }
        local v2b: V2B = { x = 0, y = 0 }
        local VMT = {}
        type V2 = typeof(setmetatable(v2b, VMT))

        function VMT.__mod(a: V2, b: V2): number
            return a.x * b.x + a.y * b.y
        end

        local v1: V2 = setmetatable({ x = 1, y = 2 }, VMT)
        local v2: V2 = setmetatable({ x = 3, y = 4 }, VMT)
        v1 %= v2
    `,
    expect: [{ errors: 1 }, { error: 0, message: "Expected this to be 'V2', but got 'number'" }],
  },
  {
    name: "CallOrOfFunctions",
    fixture: "Fixture",
    ignoreMissingAnnotations: true,
    source: `
function f() return 1; end
function g() return 2; end
(f or g)()
`,
    expect: [{ errors: 0 }],
  },
  {
    name: "CallAndOrOfFunctions",
    fixture: "Fixture",
    ignoreMissingAnnotations: true,
    source: `
function f() return 1; end
function g() return 2; end
local x = false
(x and f or g)()
`,
    expect: [{ errors: 0 }],
  },
  {
    name: "typecheck_unary_minus",
    fixture: "BuiltinsFixture",
    source: `
        --!strict
        local foo
        local mt = {}

        mt.__unm = function(val): string
            return tostring(val.value) .. "test"
        end

        foo = setmetatable({
            value = 10
        }, mt)

        local a = -foo

        local b = 1+-1

        local bar = {
            value = 10
        }
        local c = -bar -- disallowed
    `,
    expect: [
      { type: "a", equals: "string" },
      { type: "b", equals: "number" },
      { errors: 2 },
      { error: 0, code: "UninhabitedTypeFunction", fields: { ty: "unm<bar>" } },
      { error: 1, code: "TypeMismatch", fields: { givenType: "bar", wantedType: "number" } },
    ],
  },
  {
    name: "typecheck_unary_minus_error",
    fixture: "BuiltinsFixture",
    source: `
        --!strict
        local mt = {}

        mt.__unm = function(val: boolean): string
            return "test"
        end

        local foo = setmetatable({
            value = 10
        }, mt)

        local a = -foo
    `,
    expect: [
      { errors: 2 },
      { type: "a", equals: "unm<foo>" },
      { error: 0, code: "UninhabitedTypeFunction" },
      { error: 1, code: "TypeMismatch", fields: { wantedType: "(foo) -> unm<foo>", givenType: "(boolean) -> string" } },
    ],
  },
  {
    name: "typecheck_unary_len_error",
    fixture: "BuiltinsFixture",
    skip: { newSolver: NEW_SOLVER_GUARD_REASON },
    source: `
        --!strict
        local mt = {}

        mt.__len = function(val): string
            return "test"
        end

        local foo = setmetatable({
            value = 10,
        }, mt)

        local a = #foo
    `,
    expect: [],
  },
  {
    name: "unary_not_is_boolean",
    fixture: "BuiltinsFixture",
    source: `
        local b = not "string"
        local c = not (math.random() > 0.5 and "string" or 7)
    `,
    expect: [{ errors: 0 }, { type: "b", equals: "boolean" }, { type: "c", equals: "boolean" }],
  },
  {
    name: "disallow_string_and_types_without_metatables_from_arithmetic_binary_ops",
    fixture: "BuiltinsFixture",
    source: `
        --!strict
        local a = "1.24" + 123 -- not allowed

        local foo = {
            value = 10
        }

        local b = foo + 1 -- not allowed

        local bar = {
            value = 1
        }

        local mt = {}

        setmetatable(bar, mt)

        mt.__add = function(a: typeof(bar), b: number): number
            return a.value + b
        end

        local c = bar + 1 -- allowed

        local d = bar + foo -- not allowed
    `,
    expect: [
      { errors: 3 },
      { error: 0, code: "UninhabitedTypeFunction", location: [2, 18, 2, 30] },
      { error: 1, code: "UninhabitedTypeFunction", location: [8, 18, 8, 25] },
      { error: 2, code: "UninhabitedTypeFunction", location: [24, 18, 24, 27] },
    ],
  },
  {
    name: "unknown_type_in_comparison",
    fixture: "Fixture",
    ignoreMissingAnnotations: true,
    source: `
        function merge(lower, greater)
            if lower.y == greater.y then
            end
        end
    `,
    expect: [{ errors: 0 }],
  },
  {
    name: "concat_op_on_free_lhs_and_string_rhs",
    fixture: "Fixture",
    ignoreMissingAnnotations: true,
    source: `
        local function f(x)
            return x .. "y"
        end
    `,
    expect: [{ errors: 0 }, { type: "f", equals: "<T>(T) -> concat<T, string>" }],
  },
  {
    name: "concat_op_on_string_lhs_and_free_rhs",
    fixture: "Fixture",
    ignoreMissingAnnotations: true,
    source: `
        local function f(x)
            return "foo" .. x
        end
    `,
    expect: [{ errors: 0 }, { type: "f", equals: "<T>(T) -> concat<string, T>" }],
  },
  {
    name: "strict_binary_op_where_lhs_unknown",
    fixture: "Fixture",
    ignoreMissingAnnotations: true,
    source: `function foo(a, b)\n${["+", "-", "*", "/", "%", "^", ".."].map((op) => `local _ = a ${op} b\n`).join("")}end`,
    expect: [
      { errors: 7 },
      {
        error: 0,
        message: "Operator '+' could not be applied to operands of types unknown and unknown; there is no corresponding overload for __add",
      },
      {
        error: 1,
        message: "Operator '-' could not be applied to operands of types unknown and unknown; there is no corresponding overload for __sub",
      },
    ],
  },
  {
    name: "and_binexps_dont_unify",
    fixture: "BuiltinsFixture",
    source: `
        --!strict
        local t = {}
        while true and t[1] do
            print(t[1].test)
        end
    `,
    expect: [{ errors: 0 }],
  },
  {
    name: "error_on_invalid_operand_types_to_relational_operators",
    fixture: "Fixture",
    source: `
        local a: boolean = true
        local b: boolean = false
        local foo = a < b
    `,
    expect: [
      { errors: 1 },
      {
        error: 0,
        code: "GenericError",
        fields: { message: "Types 'boolean' and 'boolean' cannot be compared with relational operator <" },
      },
    ],
  },
  {
    name: "error_on_invalid_operand_types_to_relational_operators2",
    fixture: "Fixture",
    source: `
        local a: number | string = ""
        local b: number | string = 1
        local foo = a < b
    `,
    expect: [
      { errors: 1 },
      {
        error: 0,
        code: "GenericError",
        fields: { message: "Types 'number | string' and 'number | string' cannot be compared with relational operator <" },
      },
    ],
  },
  {
    name: "cli_38355_recursive_union",
    fixture: "Fixture",
    skip: { newSolver: NEW_SOLVER_GUARD_REASON },
    source: `
        --!strict
        local _
        _ += _ and _ or _ and _ or _ and _
    `,
    expect: [],
  },
  {
    name: "UnknownGlobalCompoundAssign",
    fixture: "BuiltinsFixture",
    source: `
            --!strict
            a += 1
            print(a)
        `,
    expect: [{ errors: "some" }, { error: 0, message: "Unknown global 'a'; consider assigning to it first" }],
  },
  {
    name: "strip_nil_from_lhs_or_operator",
    fixture: "Fixture",
    source: `
--!strict
local a: number? = nil
local b: number = a or 1
    `,
    expect: [{ errors: 0 }],
  },
  {
    name: "strip_nil_from_lhs_or_operator2",
    fixture: "Fixture",
    source: `
--!nonstrict
local a: number? = nil
local b: number = a or 1
    `,
    expect: [{ errors: 0 }],
  },
  {
    name: "dont_strip_nil_from_rhs_or_operator",
    fixture: "Fixture",
    source: `
--!strict
local a: number? = nil
local b: number = 1 or a
    `,
    expect: [
      { errors: 1 },
      { error: 0, code: "TypeMismatch", fields: { givenType: "number?" } },
      { diagnosticType: [0, "wantedType"], sameAs: { builtin: "number" } },
    ],
  },
  {
    name: "operator_eq_verifies_types_do_intersect",
    fixture: "Fixture",
    source: `
        type Array<T> = { [number]: T }
        type Fiber = { id: number }
        type null = {}

        local fiberStack: Array<Fiber | null> = {}
        local index = 0

        local function f(fiber: Fiber)
            local a = fiber ~= fiberStack[index]
            local b = fiberStack[index] ~= fiber
        end

        return f
    `,
    expect: [{ errors: 0 }],
  },
  {
    name: "operator_eq_operands_are_not_subtypes_of_each_other_but_has_overlap",
    fixture: "Fixture",
    ignoreMissingAnnotations: true,
    source: `
        local function f(a: string | number, b: boolean | number)
            return a == b
        end
    `,
    expect: [{ errors: 0 }],
  },
  {
    name: "operator_eq_completely_incompatible",
    fixture: "Fixture",
    source: `
        local a: string | number = "hi"
        local b: {x: string}? = {x = "bye"}

        local r1 = a == b
        local r2 = b == a
    `,
    expect: [{ errors: 2 }],
  },
  {
    name: "refine_and_or",
    fixture: "Fixture",
    source: `
        local t: {x: number?}? = {x = nil}
        local u = t and t.x or 5
    `,
    expect: [{ errors: 0 }, { type: "u", equals: "number" }],
  },
  {
    name: "infer_any_in_all_modes_when_lhs_is_unknown",
    fixture: "Fixture",
    checks: [
      {
        mode: "strict",
        ignoreMissingAnnotations: true,
        source: `
        local function f(x, y)
            return x + y
        end
    `,
        expect: [{ errors: 0 }, { type: "f", equals: "<T, U>(T, U) -> add<T, U>" }],
      },
      {
        mode: "nonstrict",
        ignoreMissingAnnotations: true,
        source: `
        local function f(x, y)
            return x + y
        end
    `,
        expect: [{ errors: 0 }],
      },
    ],
  },
  {
    name: "infer_type_for_generic_subtraction",
    fixture: "Fixture",
    mode: "strict",
    ignoreMissingAnnotations: true,
    source: `
        local function f(x, y)
            return x - y
        end
    `,
    expect: [{ errors: 0 }, { type: "f", equals: "<T, U>(T, U) -> sub<T, U>" }],
  },
  {
    name: "infer_type_for_generic_multiplication",
    fixture: "Fixture",
    mode: "strict",
    ignoreMissingAnnotations: true,
    source: `
        local function f(x, y)
            return x * y
        end
    `,
    expect: [{ errors: 0 }, { type: "f", equals: "<T, U>(T, U) -> mul<T, U>" }],
  },
  {
    name: "infer_type_for_generic_division",
    fixture: "Fixture",
    mode: "strict",
    ignoreMissingAnnotations: true,
    source: `
        local function f(x, y)
            return x / y
        end
    `,
    expect: [{ errors: 0 }, { type: "f", equals: "<T, U>(T, U) -> div<T, U>" }],
  },
  {
    name: "infer_type_for_generic_floor_division",
    fixture: "Fixture",
    mode: "strict",
    ignoreMissingAnnotations: true,
    source: `
        local function f(x, y)
            return x // y
        end
    `,
    expect: [{ errors: 0 }, { type: "f", equals: "<T, U>(T, U) -> idiv<T, U>" }],
  },
  {
    name: "infer_type_for_generic_exponentiation",
    fixture: "Fixture",
    mode: "strict",
    ignoreMissingAnnotations: true,
    source: `
        local function f(x, y)
            return x ^ y
        end
    `,
    expect: [{ errors: 0 }, { type: "f", equals: "<T, U>(T, U) -> pow<T, U>" }],
  },
  {
    name: "infer_type_for_generic_modulo",
    fixture: "Fixture",
    mode: "strict",
    ignoreMissingAnnotations: true,
    source: `
        local function f(x, y)
            return x % y
        end
    `,
    expect: [{ errors: 0 }, { type: "f", equals: "<T, U>(T, U) -> mod<T, U>" }],
  },
  {
    name: "infer_type_for_generic_concat",
    fixture: "Fixture",
    mode: "strict",
    ignoreMissingAnnotations: true,
    source: `
        local function f(x, y)
            return x .. y
        end
    `,
    expect: [{ errors: 0 }, { type: "f", equals: "<T, U>(T, U) -> concat<T, U>" }],
  },
  {
    name: "equality_operations_succeed_if_any_union_branch_succeeds",
    fixture: "BuiltinsFixture",
    checks: [
      {
        source: `
        local mm = {}
        type Foo = typeof(setmetatable({}, mm))
        local x: Foo
        local y: Foo?

        local v1 = x == y
        local v2 = y == x
        local v3 = x ~= y
        local v4 = y ~= x
    `,
        expect: [{ errors: 0 }],
      },
      {
        source: `
        local mm1 = {
            x = "foo",
        }

        local mm2 = {
            y = "bar",
        }

        type Foo = typeof(setmetatable({}, mm1))
        type Bar = typeof(setmetatable({}, mm2))

        local x1: Foo
        local x2: Foo?
        local y1: Bar
        local y2: Bar?

        local v1 = x1 == y1
        local v2 = x2 == y2
    `,
        expect: [
          { errors: 1 },
          { error: 0, message: "Types Foo and Bar cannot be compared with == because they do not have the same metatable" },
        ],
      },
    ],
  },
  {
    name: "expected_types_through_binary_and",
    fixture: "BuiltinsFixture",
    source: `
        local x: "a" | "b" | boolean = math.random() > 0.5 and "a"
    `,
    expect: [{ errors: 0 }],
  },
  {
    name: "expected_types_through_binary_or",
    fixture: "BuiltinsFixture",
    source: `
        local x: "a" | "b" | boolean = math.random() > 0.5 or "b"
    `,
    expect: [{ errors: 0 }],
  },
  {
    name: "unrelated_extern_types_cannot_be_compared",
    fixture: "ExternTypeFixture",
    source: `
        local a = BaseClass.New()
        local b = UnrelatedClass.New()

        local c = a == b
    `,
    expect: [{ errors: 1 }],
  },
  {
    name: "unrelated_primitives_cannot_be_compared",
    fixture: "Fixture",
    flags: { DebugLuauForceOldSolver: false },
    source: `
        local c = 5 == true
    `,
    expect: [{ errors: 1 }, { anyError: "CannotCompareUnrelatedTypes" }],
  },
  {
    name: "mm_comparisons_must_return_a_boolean",
    fixture: "BuiltinsFixture",
    skip: { newSolver: "upstream compiles none of the case's body, which is in `#if 0`: CLI-115687" },
    source: `
        local mm1 = {
            __lt = function(self, other)
                return 123
            end,
        }

        local mm2 = {
            __lt = function(self, other)
                return
            end,
        }

        local o1 = setmetatable({}, mm1)
        local v1 = o1 < o1

        local o2 = setmetatable({}, mm2)
        local v2 = o2 < o2
    `,
    expect: [
      { errors: 4 },
      { type: "v1", sameAs: { builtin: "boolean" } },
      { type: "v2", sameAs: { builtin: "boolean" } },
      { error: 1, message: "Metamethod '__lt' must return a boolean" },
      { error: 3, message: "Metamethod '__lt' must return a boolean" },
    ],
  },
  {
    name: "reworked_and",
    fixture: "BuiltinsFixture",
    source: `
local a: number? = 5
local b: boolean = (a or 1) > 10
local c -- free

local x = a and 1
local y = 'a' and 1
local z = b and 1
local w = c and 1
    `,
    expect: [
      { type: "x", equals: "number?" },
      { type: "y", equals: "number" },
      { type: "z", equals: "false | number" },
      { type: "w", equals: "number?" },
    ],
  },
  {
    name: "reworked_or",
    fixture: "BuiltinsFixture",
    source: `
local a: number | false = 5
local b: number? = 6
local c: boolean = true
local d: true = true
local e: false = false
local f: nil = false

local a1 = a or 'a'
local b1 = b or 4
local c1 = c or 'c'
local d1 = d or 'd'
local e1 = e or 'e'
local f1 = f or 'f'
    `,
    expect: [
      { type: "a1", equals: "number | string" },
      { type: "b1", equals: "number" },
      { type: "c1", equals: "string | true" },
      { type: "d1", equals: "string | true" },
      { type: "e1", equals: "string" },
      { type: "f1", equals: "string" },
    ],
  },
  {
    name: "reducing_and",
    fixture: "BuiltinsFixture",
    source: `
type Foo = { name: string?, flag: boolean? }
local arr: {Foo} = {}

local function foo(arg: {name: string}?)
    local name = if arg and arg.name then arg.name else nil

    table.insert(arr, {
        name = name or "",
        flag = name ~= nil and name ~= "",
    })
end
    `,
    expect: [{ errors: 0 }],
  },
  {
    name: "luau_polyfill_is_array_simplified",
    fixture: "BuiltinsFixture",
    source: `
     --!strict
     return function(value: any) : boolean
        if typeof(value) ~= "number" then
           return false
        end
        if value % 1 ~= 0 or value < 1 then
           return false
        end
        return true
     end
    `,
    expect: [{ errors: 0 }],
  },
  {
    name: "luau_polyfill_is_array",
    fixture: "BuiltinsFixture",
    source: `
--!strict
return function(value: any): boolean
    if typeof(value) ~= "table" then
        return false
    end
    if next(value) == nil then
        -- an empty table is an empty array
        return true
    end

    local length = #value

    if length == 0 then
        return false
    end

    local count = 0
    local sum = 0
    for key in pairs(value) do
        if typeof(key) ~= "number" then
            return false
        end
        if key % 1 ~= 0 or key < 1 then
            return false
        end
        count += 1
        sum += key
    end

    return sum == (count * (count + 1) / 2)
end
    `,
    expect: [{ errors: 0 }],
  },
  {
    name: "luau-polyfill.String.slice",
    fixture: "BuiltinsFixture",
    source: `
--!strict
local function slice(str: string, startIndexStr: string | number, lastIndexStr: (string | number)?): string
	local strLen, invalidBytePosition = utf8.len(str)
	assert(strLen ~= nil, ("string \`%s\` has an invalid byte at position %s"):format(str, tostring(invalidBytePosition)))
    local startIndex = tonumber(startIndexStr)


	-- if no last index length set, go to str length + 1
	local lastIndex = strLen + 1

	assert(typeof(lastIndex) == "number", "lastIndexStr should convert to number")

	if lastIndex > strLen then
		lastIndex = strLen + 1
	end

	local startIndexByte = utf8.offset(str, startIndex)

	return string.sub(str, startIndexByte, startIndexByte)
end

return slice


    `,
    expect: [{ errors: 0 }],
  },
  {
    name: "luau-polyfill.Array.startswith",
    fixture: "BuiltinsFixture",
    source: `
--!strict
local function startsWith(value: string, substring: string, position: number?): boolean
	-- Luau FIXME: we have to use a tmp variable, as Luau doesn't understand the logic below narrow position to \`number\`
	local position_
	if position == nil or position < 1 then
		position_ = 1
	else
		position_ = position
	end

	return value:find(substring, position_, true) == position_
end

return startsWith

    `,
    expect: [{ errors: 0 }],
  },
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
        message: "Operator '+' could not be applied to operands of types string and string; there is no corresponding overload for __add",
      },
    ],
  },
  {
    name: "normalize_strings_comparison",
    fixture: "BuiltinsFixture",
    ignoreMissingAnnotations: true,
    source: `
local function sortKeysForPrinting(a: any, b)
	local typeofA = type(a)
	local typeofB = type(b)
	-- strings and numbers are sorted numerically/alphabetically
	if typeofA == typeofB and (typeofA == "number" or typeofA == "string") then
		return a < b
	end
	-- sort the rest by type name
	return typeofA < typeofB
end
`,
    expect: [{ errors: 0 }],
  },
  {
    name: "compare_singleton_string_to_string",
    fixture: "BuiltinsFixture",
    ignoreMissingAnnotations: true,
    source: `
        local function test(a: string, b: string)
            if a == "Pet" and b == "Pet" then
                return true
            elseif a ~= b then
                return a < b
            else
                return false
            end
        end
`,
    expect: [{ errors: 0 }],
  },
  {
    name: "no_infinite_expansion_of_free_type",
    fixture: "BuiltinsFixture",
    flags: { DebugLuauForceOldSolver: false },
    source: `
        local tooltip = {}

        function tooltip:Show()
            local playerGui = self.Player:FindFirstChild("PlayerGui")
            for _,c in ipairs(playerGui:GetChildren()) do
                if c:IsA("ScreenGui") and c.DisplayOrder > self.Gui.DisplayOrder then
                end
            end
        end
    `,
    expect: [],
  },
  {
    name: "compound_operator_on_upvalue",
    fixture: "BuiltinsFixture",
    source: `
        local byteCursor: number = 0

        local function advance(bytes: number)
            byteCursor += bytes
        end
    `,
    expect: [{ errors: 0 }],
  },
  {
    name: "metatable_operator_follow",
    fixture: "BuiltinsFixture",
    source: `
local t1 = {}
local t2 = {}
local mt = {}

mt.__eq = function(a, b)
    return false
end

setmetatable(t1, mt)
setmetatable(t2, mt)

if t1 == t2 then

end
    `,
    expect: [{ errors: 0 }],
  },
  {
    name: "overload_concat",
    fixture: "BuiltinsFixture",
    source: `
        type classData = {
            b:buffer;
            len:number;
        }
        local metatable = {
            __concat = function(self:cls,str:string):cls
                buffer.writestring(self.b,self.len,str)
                self.len+=#str
                return self
            end;
        }

        export type cls = typeof(setmetatable({}::classData, metatable))

        --returns a long string
        local new = function():cls
            return setmetatable({
                b = buffer.create(100_000::number);
                len = 0;
            }::classData,metatable)::cls
        end
        local class = new()

        class ..= "Hello"
    `,
    expect: [{ errors: 0 }],
  },
  {
    name: "negated_integer_literal_is_a_constant",
    fixture: "BuiltinsFixture",
    flags: { LuauIntegerType2: true },
    unparsed: { divergence: "Luau's native 64-bit integers are unsupported" },
    source: `
        --!strict
        local a = -4194626i
    `,
    expect: [{ errors: 0 }, { type: "a", equals: "integer" }],
  },
  {
    name: "negating_a_non_literal_integer_is_an_error",
    fixture: "BuiltinsFixture",
    flags: { LuauIntegerType2: true },
    unparsed: { divergence: "Luau's native 64-bit integers are unsupported" },
    source: `
        --!strict
        local b = 5i
        local c = -b
        local d = -(5i)
    `,
    expect: [{ errors: 4 }],
  },
]);
