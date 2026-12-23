import { NEW_SOLVER_GUARD_REASON, portUpstreamFile } from "./portedCases";

portUpstreamFile("TypeInfer.loops.test.cpp", [
  {
    name: "for_loop",
    fixture: "Fixture",
    source: `
        local q
        for i=0, 50, 2 do
            q = i
        end
    `,
    expect: [{ errors: 0 }, { type: "q", equals: "number?" }],
  },
  {
    name: "iteration_no_table_passed",
    fixture: "BuiltinsFixture",
    flags: { DebugLuauForceOldSolver: false },
    source: `

type Iterable = typeof(setmetatable(
    {},
    {}::{
        __iter: (self: Iterable) -> (any, number) -> (number, string)
    }
))

local t: Iterable

for a, b in t do end
`,
    expect: [
      { errors: 1 },
      { error: 0, code: "GenericError", fields: { message: "__iter metamethod must return (next[, table[, state]])" } },
    ],
  },
  {
    name: "iteration_regression_issue_69967",
    fixture: "BuiltinsFixture",
    source: `
        type Iterable = typeof(setmetatable(
            {},
            {}::{
                __iter: (self: Iterable) -> () -> (number, string)
            }
        ))

        local t: Iterable

        for a, b in t do end
    `,
    expect: [{ errors: 0 }],
  },
  {
    name: "iteration_regression_issue_69967_alt",
    fixture: "BuiltinsFixture",
    source: `
        type Iterable = typeof(setmetatable(
            {},
            {}::{
                __iter: (self: Iterable) -> () -> (number, string)
            }
        ))

        local t: Iterable
        local x, y

        for a, b in t do
            x = a
            y = b
        end
    `,
    expect: [{ errors: 0 }, { type: "x", equals: "number?" }, { type: "y", equals: "string?" }],
  },
  {
    name: "for_in_loop",
    fixture: "BuiltinsFixture",
    source: `
        local n
        local s
        for i, v in pairs({ "foo" }) do
            n = i
            s = v
            print(i, v)
        end
    `,
    expect: [
      { errors: 0 },
      { type: "n", equals: "number?" },
      { type: "s", equals: "string?" },
      { typeAt: [6, 18], equals: "number" },
      { typeAt: [6, 21], equals: "string" },
    ],
  },
  {
    name: "for_in_loop_with_next",
    fixture: "BuiltinsFixture",
    source: `
        local n
        local s
        for i, v in next, { "foo" } do
            n = i
            s = v
            print(i, v)
        end
    `,
    expect: [
      { errors: 0 },
      { type: "n", equals: "number?" },
      { type: "s", equals: "string?" },
      { typeAt: [6, 18], equals: "number" },
      { typeAt: [6, 21], equals: "string" },
    ],
  },
  {
    name: "for_in_loop_with_next_and_multiple_elements",
    fixture: "BuiltinsFixture",
    source: `
        local n
        local s
        for i, v in next, { "foo", "bar" } do
            n = i
            s = v
            print(i, v)
        end
    `,
    expect: [
      { errors: 0 },
      { type: "n", equals: "number?" },
      { type: "s", equals: "string?" },
      { typeAt: [6, 18], equals: "number" },
      { typeAt: [6, 21], equals: "string" },
    ],
  },
  {
    name: "for_in_with_an_iterator_of_type_any",
    fixture: "Fixture",
    source: `
        local it: any
        local a, b
        for i, v in it do
            a, b = i, v
        end
    `,
    expect: [{ errors: 0 }],
  },
  {
    name: "for_in_loop_should_fail_with_non_function_iterator",
    fixture: "Fixture",
    source: `
        local foo = "bar"
        for i, v in foo do
        end
    `,
    expect: [{ errors: 1 }, { error: 0, message: "Cannot call a value of type string" }],
  },
  {
    name: "for_in_with_just_one_iterator_is_ok",
    fixture: "BuiltinsFixture",
    ignoreMissingAnnotations: true,
    source: `
        local function keys(dictionary)
            local new = {}
            local index = 1

            for key in pairs(dictionary) do
                new[index] = key
                index = index + 1
            end

            return new
        end
    `,
    expect: [{ errors: 0 }],
  },
  {
    name: "for_in_loop_with_zero_iterators_dcr",
    fixture: "BuiltinsFixture",
    flags: { DebugLuauForceOldSolver: false },
    source: `
        function no_iter() end
        for key in no_iter() do end
    `,
    expect: [
      { errors: 1 },
      { error: 0, code: "GenericError", fields: { message: "for..in loops require at least one value to iterate over.  Got zero" } },
    ],
  },
  {
    name: "for_in_with_a_custom_iterator_should_type_check",
    fixture: "BuiltinsFixture",
    ignoreMissingAnnotations: true,
    source: `
        local function range(l, h): () -> number
            return function()
                return l
            end
        end

        for n: string in range(1, 10) do
            print(n)
        end
    `,
    expect: [{ errors: 1 }],
  },
  {
    name: "for_in_loop_on_error",
    fixture: "Fixture",
    ignoreMissingAnnotations: true,
    source: `
        function f(x)
            gobble.prop = x.otherprop
        end

        local p
        for _, part in i_am_not_defined do
            p = part
            f(part)
            part.thirdprop = false
        end
    `,
    expect: [{ errors: 2 }, { type: "p", equals: "*error-type*?" }],
  },
  {
    name: "for_in_loop_on_non_function",
    fixture: "Fixture",
    source: `
        local bad_iter = 5

        for a in bad_iter() do
        end
    `,
    expect: [{ errors: 1 }, { error: 0, code: "CannotCallNonFunction" }],
  },
  {
    name: "for_in_loop_error_on_factory_not_returning_the_right_amount_of_values",
    fixture: "BuiltinsFixture",
    skip: { newSolver: NEW_SOLVER_GUARD_REASON },
    source: `
        local function hasDivisors(value: number, table)
            return false
        end

        function prime_iter(state, index)
            while hasDivisors(index, state) do
                index += 1
            end

            state[index] = true
            return index
        end

        function primes1()
            return prime_iter, {}
        end

        function primes2()
            return prime_iter, {}, ""
        end

        function primes3()
            return prime_iter, {}, 2
        end

        for p in primes1() do print(p) end -- mismatch in argument count

        for p in primes2() do print(p) end -- mismatch in argument types, prime_iter takes {}, number, we are given {}, string

        for p in primes3() do print(p) end -- no error
    `,
    expect: [],
  },
  {
    name: "for_in_loop_error_on_iterator_requiring_args_but_none_given",
    fixture: "BuiltinsFixture",
    skip: { newSolver: NEW_SOLVER_GUARD_REASON },
    source: `
        function prime_iter(state, index)
            return 1
        end

        for p in prime_iter do print(p) end
    `,
    expect: [],
  },
  {
    name: "for_in_loop_with_incompatible_args_to_iterator",
    fixture: "Fixture",
    flags: { DebugLuauForceOldSolver: false },
    ignoreMissingAnnotations: true,
    source: `
        function my_iter(state: string, index: number)
            return state, index
        end

        local my_state = {}
        local first_index = "first"

        -- Type errors here.  my_state and first_index cannot be passed to my_iter
        for a, b in my_iter, my_state, first_index do
        end
    `,
    expect: [{ errors: 1 }, { error: 0, code: "TypeMismatch", location: [9, 20, 9, 27] }],
  },
  {
    name: "for_in_loop_with_custom_iterator",
    fixture: "Fixture",
    ignoreMissingAnnotations: true,
    source: `
        function primes()
            return function (state: number) end,  2
        end

        for p, q in primes do
            q = ""
        end
    `,
    expect: [
      { errors: 1 },
      { error: 0, code: "TypeMismatch" },
      { diagnosticType: [0, "wantedType"], sameAs: { builtin: "number" } },
      { diagnosticType: [0, "givenType"], sameAs: { builtin: "string" } },
    ],
  },
  {
    name: "while_loop",
    fixture: "Fixture",
    source: `
        local i
        while true do
            i = 8
        end
    `,
    expect: [{ errors: 0 }, { type: "i", equals: "number?" }],
  },
  {
    name: "repeat_loop",
    fixture: "Fixture",
    source: `
        local i
        repeat
            i = 'hi'
        until true
    `,
    expect: [{ errors: 0 }, { type: "i", equals: "string?" }],
  },
  {
    name: "repeat_loop_condition_binds_to_its_block",
    fixture: "Fixture",
    source: `
        repeat
            local x = true
        until x
    `,
    expect: [{ errors: 0 }],
  },
  {
    name: "symbols_in_repeat_block_should_not_be_visible_beyond_until_condition",
    fixture: "BuiltinsFixture",
    source: `
        repeat
            local x = true
        until x

        print(x)
    `,
    expect: [{ errors: 1 }],
  },
  {
    name: "varlist_declared_by_for_in_loop_should_be_free",
    fixture: "BuiltinsFixture",
    ignoreMissingAnnotations: true,
    source: `
        local T = {}

        function T.f(p)
            for i, v in pairs(p) do
                T.f(v)
            end
        end
    `,
    expect: [{ errors: 1 }, { error: 0, code: "TypeMismatch" }],
  },
  {
    name: "iter_constraint_before_loop_body",
    fixture: "BuiltinsFixture",
    source: `
        local T = {
    	    fields = {},
        }

        function f()
            for u, v in pairs(T.fields) do
                T.fields[u] = nil
            end
        end
    `,
    expect: [{ errors: 0 }],
  },
  {
    name: "rbxl_place_file_crash_for_wrong_constraints",
    fixture: "BuiltinsFixture",
    source: `
local VehicleParameters = {
    -- These are default values in the case the package structure is broken
	StrutSpringStiffnessFront = 28000,
}

local function updateFromConfiguration()
	for property, value in pairs(VehicleParameters) do
        VehicleParameters[property] = value
	end
end
`,
    expect: [{ errors: 0 }],
  },
  {
    name: "properly_infer_iteratee_is_a_free_table",
    fixture: "BuiltinsFixture",
    source: `
        for iter in pairs({}) do
            iter:g().p = true
        end
    `,
    expect: [{ errors: 1 }, { error: 0, code: "UnknownProperty", location: [2, 12, 2, 18] }],
  },
  {
    name: "correctly_scope_locals_while",
    fixture: "BuiltinsFixture",
    source: `
        while true do
            local a = 1
        end

        print(a) -- oops!
    `,
    expect: [{ errors: 1 }, { error: 0, code: "UnknownSymbol", fields: { name: "a" } }],
  },
  {
    name: "trivial_ipairs_usage",
    fixture: "BuiltinsFixture",
    source: `
        local next, t, s = ipairs({1, 2, 3})
    `,
    expect: [
      { errors: 0 },
      { type: "next", equals: "({number}, number) -> (number?, number)" },
      { type: "t", equals: "{number}" },
      { type: "s", equals: "number" },
    ],
  },
  {
    name: "ipairs_produces_integral_indices",
    fixture: "BuiltinsFixture",
    source: `
        local key
        for i, e in ipairs({}) do key = i end
    `,
    expect: [{ errors: 0 }, { type: "key", equals: "number?" }],
  },
  {
    name: "for_in_loop_where_iteratee_is_free",
    fixture: "Fixture",
    source: `
        --!nonstrict
        function _:_(...)
        end

        repeat
            if _ then
            else
                _ = ...
            end
        until _

        for _ in _() do
        end
    `,
    expect: [],
  },
  {
    name: "unreachable_code_after_infinite_loop",
    fixture: "BuiltinsFixture",
    shareFixture: true,
    checks: [
      {
        ignoreMissingAnnotations: true,
        source: `
            function unreachablecodepath(a): number
                while true do
                    if a then return 10 end
                end
                -- unreachable
            end
            unreachablecodepath(4)
        `,
        expect: [{ errors: 0 }],
      },
      {
        ignoreMissingAnnotations: true,
        source: `
            function reachablecodepath(a): number
                while true do
                    if a then break end
                    return 10
                end

                print("x") -- correct error
            end
            reachablecodepath(4)
        `,
        expect: [{ errors: "some" }, { error: 0, code: "FunctionExitsWithoutReturning" }],
      },
      {
        ignoreMissingAnnotations: true,
        source: `
            function unreachablecodepath(a): number
                repeat
                    if a then return 10 end
                until false

                -- unreachable
            end
            unreachablecodepath(4)
        `,
        expect: [{ errors: 0 }],
      },
      {
        ignoreMissingAnnotations: true,
        source: `
            function reachablecodepath(a, b): number
                repeat
                    if a then break end

                    if b then return 10 end
                until false

                print("x") -- correct error
            end
            reachablecodepath(4)
        `,
        expect: [{ errors: "some" }, { error: 0, code: "FunctionExitsWithoutReturning" }],
      },
      {
        ignoreMissingAnnotations: true,
        source: `
            function unreachablecodepath(a: number?): number
                repeat
                    return 10
                until a ~= nil

                -- unreachable
            end
            unreachablecodepath(4)
        `,
        expect: [{ errors: 0 }],
      },
    ],
  },
  {
    name: "loop_typecheck_crash_on_empty_optional",
    fixture: "BuiltinsFixture",
    skip: { newSolver: "upstream returns before checking: CLI-116498 Sometimes you can iterate over tables with no indexers." },
    source: `
        local t = {}
        for _ in t do
            for _ in assert(missing()) do
            end
        end
    `,
    expect: [],
  },
  {
    name: "fuzz_fail_missing_instantitation_follow",
    fixture: "Fixture",
    source: `
        --!nonstrict
        function _(l0:number)
        return _
        end
        for _ in _(8) do
        end
    `,
    expect: [],
  },
  {
    name: "for_in_with_generic_next",
    fixture: "BuiltinsFixture",
    source: `
        for k: number, v: number in next, {1, 2, 3} do
        end
    `,
    expect: [{ errors: 0 }],
  },
  {
    name: "loop_iter_basic",
    fixture: "Fixture",
    source: `
        local t: {string} = {}
        local key
        for k: number in t do
        end
        for k: number, v: string in t do
        end
        for k, v in t do
            key = k
        end
    `,
    expect: [{ errors: 0 }, { type: "key", equals: "number?" }],
  },
  {
    name: "loop_iter_trailing_nil",
    fixture: "Fixture",
    skip: { newSolver: NEW_SOLVER_GUARD_REASON },
    source: `
        local t: {string} = {}
        local extra
        for k, v, e in t do
            extra = e
        end
    `,
    expect: [],
  },
  {
    name: "loop_iter_no_indexer_strict",
    fixture: "Fixture",
    skip: { newSolver: NEW_SOLVER_GUARD_REASON },
    source: `
        local t = {}
        for k, v in t do
        end
    `,
    expect: [],
  },
  {
    name: "loop_iter_no_indexer_nonstrict",
    fixture: "Fixture",
    mode: "nonstrict",
    source: `
        local t = {}
        for k, v in t do
        end
    `,
    expect: [{ errors: 0 }],
  },
  {
    name: "loop_iter_metamethod_nil",
    fixture: "BuiltinsFixture",
    skip: { newSolver: "upstream compiles none of the case's body, which is in `#if 0`: CLI-116499 Free types persisting until typechecking time" },
    source: `
        local t = setmetatable({}, { __iter = function(o) return next, nil end, })
        for k: number, v: string in t do
        end
    `,
    expect: [
      { errors: 1 },
      { error: 0, message: "Type 'nil' could not be converted into '{- [a]: b -}'" },
    ],
  },
  {
    name: "loop_iter_metamethod_not_enough_returns",
    fixture: "BuiltinsFixture",
    skip: { newSolver: "upstream compiles none of the case's body, which is in `#if 0`: CLI-116500" },
    source: `
        local t = setmetatable({}, { __iter = function(o) end })
        for k: number, v: string in t do
        end
    `,
    expect: [
      { errors: 1 },
      { error: 0, code: "GenericError", location: [2, 36, 2, 37], fields: { message: "__iter must return at least one value" } },
    ],
  },
  {
    name: "loop_iter_metamethod_ok",
    fixture: "BuiltinsFixture",
    skip: { newSolver: "upstream compiles none of the case's body, which is in `#if 0`: CLI-116500" },
    source: `
        local t = setmetatable({
            children = {"foo"}
        }, { __iter = function(o) return next, o.children end })
        for k: number, v: string in t do
        end
    `,
    expect: [{ errors: 0 }],
  },
  {
    name: "loop_iter_metamethod_ok_with_inference",
    fixture: "BuiltinsFixture",
    skip: { newSolver: "upstream compiles none of the case's body, which is in `#if 0`: CLI-116500" },
    source: `
        local t = setmetatable({
            children = {"foo"}
        }, { __iter = function(o) return next, o.children end })

        local a, b
        for k, v in t do
            a = k
            b = v
        end
    `,
    expect: [{ errors: 0 }, { type: "a", equals: "number" }, { type: "b", equals: "string" }],
  },
  {
    name: "for_loop_lower_bound_is_string",
    fixture: "Fixture",
    source: `
        for i: unknown = 1, 10 do end
    `,
    expect: [{ errors: 0 }],
  },
  {
    name: "for_loop_lower_bound_is_string_2",
    fixture: "Fixture",
    source: `
        for i: never = 1, 10 do end
    `,
    expect: [
      { errors: 1 },
      { error: 0, message: "Expected this to be unreachable, but got 'number'" },
    ],
  },
  {
    name: "for_loop_lower_bound_is_string_3",
    fixture: "Fixture",
    source: `
        for i: number | string = 1, 10 do end
    `,
    expect: [{ errors: 0 }],
  },
  {
    name: "cli_68448_iterators_need_not_accept_nil",
    fixture: "BuiltinsFixture",
    skip: { newSolver: "upstream returns before checking: CLI-116500" },
    source: `
        local function makeEnum(members)
            local enum = {}
            for _, memberName in ipairs(members) do
                enum[memberName] = memberName
            end
            return enum
        end
    `,
    expect: [],
  },
  {
    name: "iterate_over_free_table",
    fixture: "Fixture",
    ignoreMissingAnnotations: true,
    source: `
        function print(x) end

        function dump(tbl)
            print(tbl.whatever)
            for k, v in tbl do
                print(k)
                print(v)
            end
        end
    `,
    expect: [{ errors: 0 }],
  },
  {
    name: "dcr_iteration_explore_raycast_minimization",
    fixture: "BuiltinsFixture",
    source: `
        local testResults = {}
        for _, testData in pairs(testResults) do
        end

        table.insert(testResults, {})
    `,
    expect: [{ errors: 0 }],
  },
  {
    name: "dcr_iteration_minimized_fragmented_keys_1",
    fixture: "BuiltinsFixture",
    ignoreMissingAnnotations: true,
    source: `
        local function rawpairs(t)
            return next, t, nil
        end

        local function getFragmentedKeys(tbl)
            local _ = rawget(tbl, 0)
            for _ in rawpairs(tbl) do
            end
        end
    `,
    expect: [{ errors: 0 }],
  },
  {
    name: "dcr_iteration_minimized_fragmented_keys_2",
    fixture: "BuiltinsFixture",
    ignoreMissingAnnotations: true,
    source: `
        local function getFragmentedKeys(tbl)
            local _ = rawget(tbl, 0)
            for _ in next, tbl, nil do
            end
        end
    `,
    expect: [{ errors: 0 }],
  },
  {
    name: "dcr_iteration_minimized_fragmented_keys_3",
    fixture: "BuiltinsFixture",
    ignoreMissingAnnotations: true,
    source: `
        local function getFragmentedKeys(tbl)
            local _ = rawget(tbl, 0)
            for _ in pairs(tbl) do
            end
        end
    `,
    expect: [{ errors: 0 }],
  },
  {
    name: "dcr_iteration_fragmented_keys",
    fixture: "BuiltinsFixture",
    ignoreMissingAnnotations: true,
    source: `
        local function isIndexKey(k, contiguousLength)
            return true
        end

        local function getTableLength(tbl)
            local length = 1
            local value = rawget(tbl, length)
            while value ~= nil do
                length += 1
                value = rawget(tbl, length)
            end
            return length - 1
        end

        local function rawpairs(t)
            return next, t, nil
        end

        local function getFragmentedKeys(tbl)
            local keys = {}
            local keysLength = 0
            local tableLength = getTableLength(tbl)
            for key, _ in rawpairs(tbl) do
                if not isIndexKey(key, tableLength) then
                    keysLength = keysLength + 1
                    keys[keysLength] = key
                end
            end
            return keys, keysLength, tableLength
        end
    `,
    expect: [{ errors: 0 }],
  },
  {
    name: "dcr_xpath_candidates",
    fixture: "BuiltinsFixture",
    skip: { newSolver: "upstream returns before checking: CLI-116500" },
    source: `
        type Instance = {}
        local function findCandidates(instances: { Instance },  path: { string })
            for _, name in ipairs(path) do
            end
            return {}
        end

        local canditates = findCandidates({}, {})
        for _, canditate in ipairs(canditates) do end
    `,
    expect: [],
  },
  {
    name: "dcr_iteration_on_never_gives_never",
    fixture: "BuiltinsFixture",
    source: `
        local iter: never
        local ans
        for xs in iter do
            ans = xs
        end
    `,
    expect: [{ errors: 0 }, { type: "ans", equals: "nil" }],
  },
  {
    name: "iterate_over_properties",
    fixture: "BuiltinsFixture",
    skip: { newSolver: NEW_SOLVER_GUARD_REASON },
    source: `
        local function f()
            local t = { p = 5, q = "hello" }
            for k, v in t do
                return k, v
            end

            error("")
        end

        local k, v = f()
    `,
    expect: [],
  },
  {
    name: "iterate_over_properties_nonstrict",
    fixture: "BuiltinsFixture",
    source: `
        --!nonstrict
        local function f()
            local t = { p = 5, q = "hello" }
            for k, v in t do
                return k, v
            end

            error("")
        end

        local k, v = f()
    `,
    expect: [{ errors: 0 }],
  },
  {
    name: "pairs_should_not_retroactively_add_an_indexer",
    fixture: "BuiltinsFixture",
    source: `
        --!strict
        local prices = {
            hat = 1,
            bat = 2,
        }
        print(prices.wwwww)
        for _, _ in pairs(prices) do
        end
        print(prices.wwwww)
    `,
    expect: [{ errors: 0 }],
  },
  {
    name: "lti_fuzzer_uninitialized_loop_crash",
    fixture: "BuiltinsFixture",
    source: `
        for l0=_,_ do
            return _()
        end
    `,
    expect: [{ errors: 3 }],
  },
  {
    name: "iterate_array_of_singletons",
    fixture: "BuiltinsFixture",
    source: `
        --!strict
        type Direction = "Left" | "Right" | "Up" | "Down"
        local Instructions: { Direction } = { "Left", "Down" }

        for _, step in Instructions do
            local dir: Direction = step
            print(dir)
        end
    `,
    expect: [{ errors: 0 }],
  },
  {
    name: "iter_mm_results_are_lvalue",
    fixture: "BuiltinsFixture",
    source: `
        local foo = setmetatable({}, {
            __iter = function()
                return pairs({1, 2, 3})
            end,
        })

        for k, v in foo do
        end
    `,
    expect: [{ errors: 0 }],
  },
  {
    name: "forin_metatable_no_iter_mm",
    fixture: "BuiltinsFixture",
    flags: { DebugLuauForceOldSolver: false },
    source: `
        local t = setmetatable({1, 2, 3}, {})

        for i, v in t do
            print(i, v)
        end
    `,
    expect: [
      { errors: 0 },
      { typeAt: [4, 18], equals: "number" },
      { typeAt: [4, 21], equals: "number" },
    ],
  },
  {
    name: "forin_metatable_iter_mm",
    fixture: "BuiltinsFixture",
    flags: { DebugLuauForceOldSolver: false },
    source: `
        type Iterable<T...> = typeof(setmetatable({}, {} :: {
            __iter: (Iterable<T...>) -> () -> T...
        }))

        for i, v in {} :: Iterable<...number> do
            print(i, v)
        end
    `,
    expect: [
      { errors: 0 },
      { typeAt: [6, 18], equals: "number" },
      { typeAt: [6, 21], equals: "number" },
    ],
  },
  {
    name: "iteration_preserves_error_suppression",
    fixture: "BuiltinsFixture",
    flags: { DebugLuauForceOldSolver: false },
    source: `
        function first(x: any)
            for k, v in pairs(x) do
                print(k, v)
            end
        end
    `,
    expect: [
      { errors: 0 },
      { typeAt: [3, 22], equals: "*error-type* | ~nil" },
      { typeAt: [3, 25], equals: "any" },
    ],
  },
  {
    name: "tryDispatchIterableFunction_under_constrained_loop_should_not_assert",
    fixture: "BuiltinsFixture",
    source: `
local function foo(Instance)
    for _, Child in next, Instance:GetChildren() do
    end
end
    `,
    expect: [],
  },
  {
    name: "for_in_surprising_iterator",
    fixture: "BuiltinsFixture",
    source: `
function broken(): (...() -> ())
    return function() end, function() end
end

for p in broken() do print(p) end
    `,
    expect: [{ errors: "some" }],
  },
  {
    name: "for_in_require",
    fixture: "BuiltinsFixture",
    flags: { DebugLuauForceOldSolver: false },
    source: `
        for _ in require do
        end
    `,
    expect: [{ errors: 0 }],
  },
  {
    name: "oss_1480",
    fixture: "Fixture",
    source: `
        type Part = { Parent: Part? }
        type Instance = Part

        local part = {} :: Part

        local currentParent: Instance? = part.Parent
        while currentParent ~= nil do
            currentParent = currentParent.Parent
        end
    `,
    expect: [{ errors: 0 }],
  },
  {
    name: "oss_1413",
    fixture: "BuiltinsFixture",
    shareFixture: true,
    checks: [
      {
        source: `
        local function KahanSum(values: {number}): number
            local sum: number = 0
            local compensator: number = 0
            for _, value in values do
                local y = value - compensator
                local t = sum + y
                compensator = (t - sum) - y
                sum = t
            end
            return sum
        end
    `,
        expect: [{ errors: 0 }],
      },
      {
        source: `
        local function HistogramString(values: {number})
            local histogram = {}
            values = table.clone(values)
            table.sort(values)

            local count = #values
            local range = (count - 1)

            local digitIndex = range // 2 + 1
            while digitIndex < count and values[digitIndex] == 0 do
                digitIndex = count - ((count - digitIndex) // 2)
            end
        end
    `,
        expect: [{ errors: 0 }],
      },
      {
        source: `
        local function fun1()
            local foo = 1
            local bar = foo - foo + foo
            while false do
                foo = bar
            end
        end
        local function fun2()
            local foo = 1
            while false do
                local bar = foo - foo + foo
                foo = bar
            end
        end
    `,
        expect: [{ errors: 0 }],
      },
    ],
  },
  {
    name: "while_loop_error_in_body",
    fixture: "BuiltinsFixture",
    ignoreMissingAnnotations: true,
    source: `
        local function foo()
            local x = ""
            while math.random () > 0.5 do
                x = nil
                error("why did you make x nil tho")
            end
            return x
        end
    `,
    expect: [{ errors: 0 }, { type: "foo", equals: "() -> string" }],
  },
  {
    name: "while_loop_assign_different_type",
    fixture: "BuiltinsFixture",
    flags: { DebugLuauForceOldSolver: false },
    ignoreMissingAnnotations: true,
    source: `
        local function takesString(_: string) end
        local function takesNil(_: nil) end
        local function foo()
            local x = ""
            takesString(x)
            while math.random () > 0.5 do
                x = nil
                takesNil(x)
            end
            return x
        end
    `,
    expect: [{ errors: 0 }, { type: "foo", equals: "() -> string?" }],
  },
  {
    name: "repeat_loop_assignment",
    fixture: "BuiltinsFixture",
    source: `
        local x = nil
        repeat
            x = 42
        until math.random() > 0.5
        local y = x
    `,
    expect: [{ errors: 0 }, { type: "y", equals: "number" }],
  },
  {
    name: "repeat_loop_assignment_with_break",
    fixture: "BuiltinsFixture",
    source: `
        local x = nil
        repeat
            x = 42
        until math.random() > 0.5
        local y = x
    `,
    expect: [{ errors: 0 }, { type: "y", equals: "number" }],
  },
  {
    name: "repeat_unconditionally_fires_error",
    fixture: "BuiltinsFixture",
    source: `
        local x = nil
        repeat
            x = 42
        until true
        -- \`x\` should unconditionally be \`number\` here as the assignment
        -- above will _always_ run.
        local y = x
    `,
    expect: [{ errors: 0 }, { type: "y", equals: "number" }],
  },
  {
    name: "repeat_is_linearish",
    fixture: "BuiltinsFixture",
    source: `
        local x = nil
        if math.random () > 0.5 then
            x = ""
            repeat
                error("spooky scary error")
            until true
        end
        -- The repeat in the above branch unconditionally fires the error, so
        -- this should _always_ be \`nil\`
        local y = x
    `,
    expect: [{ errors: 0 }, { type: "y", equals: "nil" }],
  },
  {
    name: "ensure_local_in_loop_does_not_escape",
    fixture: "Fixture",
    source: `
        local x = 42
        repeat
            local x = ""
        until true
        -- The local inside the loop should have no effect on the local
        -- outside the loop.
        local y = x
    `,
    expect: [{ errors: 0 }, { type: "y", equals: "number" }],
  },
  {
    name: "oss_1851_union_of_many_strings",
    fixture: "Fixture",
    source: `
--!strict
type union = "1" | "2" | "3" | "4" | "5" | "6" | "7" | "8" | "9"

local example: { [union]: number } = {}

for key in example do
end
    `,
    expect: [{ errors: 0 }],
  },
  {
    name: "any_type_in_for_loop_should_propagate",
    fixture: "BuiltinsFixture",
    source: `
        --!strict
        function my_iter(): any
            return {}
        end

        for index: number, value: string in my_iter() do
            print(index, value)
        end
    `,
    expect: [
      { errors: 0 },
      { typeAt: [7, 18], equals: "number" },
      { typeAt: [7, 25], equals: "string" },
    ],
  },
  {
    name: "explicit_types_in_for_loop_should_propagate",
    fixture: "BuiltinsFixture",
    source: `
        --!strict
        function my_iter(): {[number]: string}
            return {}
        end

        for index: number, value: string in my_iter() do
            print(index, value)
        end
    `,
    expect: [
      { errors: 0 },
      { typeAt: [7, 18], equals: "number" },
      { typeAt: [7, 25], equals: "string" },
    ],
  },
  {
    name: "incorrect_type_annotation_types_in_loop_should_propagate_with_errors",
    fixture: "BuiltinsFixture",
    source: `
        --!strict
        function my_iter(): any
            return {}
        end
        for index: number, value: string in my_iter() do
            index = ""
            print(index)
        end
    `,
    expect: [
      { errors: 1 },
      { error: 0, code: "TypeMismatch", fields: { wantedType: "number", givenType: "string" } },
    ],
  },
  {
    name: "for_in_loop_annotations_apply_to_function_expressions",
    fixture: "BuiltinsFixture",
    source: `
        --!strict
        function my_iter(): any
            return {}
        end

        local function takesString(s: string) end

        for index: number in my_iter() do
            takesString(index)
        end
    `,
    expect: [
      { errors: 1 },
      { error: 0, code: "TypeMismatch", fields: { wantedType: "string", givenType: "number" } },
    ],
  },
  {
    name: "for_in_loop_annotations_apply_inside_lambdas",
    fixture: "BuiltinsFixture",
    source: `
        --!strict
        function my_iter(): any
            return {}
        end

        for index: number in my_iter() do
            local fn = function()
                index = ""
            end
            fn()
        end
    `,
    expect: [
      { errors: 1 },
      { error: 0, code: "TypeMismatch", fields: { wantedType: "number", givenType: "string" } },
    ],
  },
]);
