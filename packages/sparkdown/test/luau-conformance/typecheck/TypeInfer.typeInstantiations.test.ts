import { portUpstreamFile } from "./portedCases";

portUpstreamFile("TypeInfer.typeInstantiations.test.cpp", [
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
  {
    name: "as_expression_incorrect",
    fixture: "Fixture",
    source: `
        --!strict
        local function f<T>(): T
            return nil :: any
        end

        local incorrect = f<<string>>() + 5
        `,
    expect: [
      { errors: 1 },
      { error: 0, message: "Operator '+' could not be applied to operands of types string and number; there is no corresponding overload for __add" },
    ],
  },
  {
    name: "as_stmt_correct",
    fixture: "Fixture",
    ignoreMissingAnnotations: true,
    source: `
        --!strict
        local function f<T>(a: T, b: T)
            return nil :: any
        end

        f<<number | string>>(1, "a")
        `,
    expect: [{ errors: 0 }],
  },
  {
    name: "as_stmt_incorrect",
    fixture: "Fixture",
    ignoreMissingAnnotations: true,
    source: `
        --!strict
        local function f<T>(a: T, b: T)
            return nil :: any
        end

        f<<number | boolean>>(1, "a")
        `,
    expect: [
      { errors: 1 },
      { error: 0, message: "Expected this to be 'boolean | number', but got 'string'" },
    ],
  },
  {
    name: "multiple_calls",
    fixture: "Fixture",
    source: `
        --!strict
        local function f<T>(): T
            return nil :: any
        end

        local a: number = f<<number>>()
        local b: string = f<<string>>()
        `,
    expect: [{ errors: 0 }],
  },
  {
    name: "anonymous_type_inferred",
    fixture: "Fixture",
    source: `
        --!strict
        local function f<T, U>(): { a: T, b: U }
            return nil :: any
        end

        local correct: { a: number, b: string } = f<<number>>()
        local incorrect: { a: number, b: string } = f<<string>>()
        `,
    expect: [{ errors: 1 }, { error: 0, line: 7 }, { anyError: "TypeMismatch" }],
  },
  {
    name: "type_packs",
    fixture: "Fixture",
    skip: { newSolver: "sets DebugLuauForceOldSolver, so upstream runs it on the old solver only" },
    flags: { DebugLuauForceOldSolver: true },
    source: `
    --!strict
    local function f<T..., U...>(...: T...): U... end

    local a: number, b: string = f<<(boolean, {}), (number, string)>>(true, {})
    `,
    expect: [{ errors: 0 }],
  },
  {
    name: "type_packs_method",
    fixture: "Fixture",
    skip: { newSolver: "sets DebugLuauForceOldSolver, so upstream runs it on the old solver only" },
    flags: { DebugLuauForceOldSolver: true },
    source: `
    --!strict
    local t: {
        f: <T..., U...>(self: any, T...) -> U...,
    } = nil :: any

    local a: number, b: string = t:f<<(boolean, {}), (number, string)>>(true, {})
    `,
    expect: [{ errors: 0 }],
  },
  {
    name: "type_packs_incorrect",
    fixture: "Fixture",
    skip: { newSolver: "sets DebugLuauForceOldSolver, so upstream runs it on the old solver only" },
    flags: { DebugLuauForceOldSolver: true },
    source: `
    --!strict
    local function f<T..., U...>(...: T...): U... end

    local a: number, b: string = f<<(boolean, {}), (number, string)>>(true, "uh oh")
    `,
    expect: [{ anyError: "TypeMismatch" }],
  },
  {
    name: "type_packs_incorrect_method",
    fixture: "Fixture",
    skip: { newSolver: "sets DebugLuauForceOldSolver, so upstream runs it on the old solver only" },
    flags: { DebugLuauForceOldSolver: true },
    source: `
    --!strict
    local t: {
        f: <T..., U...>(self: any, T...) -> U...,
    } = nil :: any

    local a: number, b: string = t:f<<(boolean, {}), (number, string)>>(true, "uh oh")
    `,
    expect: [{ anyError: "TypeMismatch" }],
  },
  {
    name: "dot_index_call",
    fixture: "Fixture",
    source: `
        --!strict
        local t = {
            f = function<T>(): T
                return nil :: any
            end,
        }

        local correct: number = t.f<<number>>()
        local incorrect: number = t.f<<string>>()
        `,
    expect: [{ errors: 1 }, { error: 0, line: 9 }],
  },
  {
    name: "method_index_call",
    fixture: "Fixture",
    source: `
        --!strict
        local t = {
            f = function<T>(self: any): T
                return nil :: any
            end,
        }

        local correct: number = t:f<<number>>()
        local incorrect: number = t:f<<string>>()
        `,
    expect: [{ errors: 1 }, { anyError: "TypeMismatch" }, { error: 0, line: 9 }],
  },
  {
    name: "stored_as_variable",
    fixture: "Fixture",
    source: `
        --!strict
        local function f<T>(): T
            return nil :: any
        end

        local fNumber = f<<number>>

        local correct: number = fNumber()
        local incorrect: string = fNumber()
        `,
    expect: [{ errors: 1 }, { anyError: "TypeMismatch" }, { error: 0, line: 9 }],
  },
  {
    name: "not_a_function",
    fixture: "Fixture",
    source: `
        --!strict
        local oops = 3
        local stub = oops<<number>>
        `,
    expect: [
      { errors: 1 },
      { anyError: "InstantiateGenericsOnNonFunction" },
      { error: 0, message: "Cannot instantiate type parameters on something without type parameters." },
    ],
  },
  {
    name: "metatable_call",
    fixture: "BuiltinsFixture",
    source: `
        --!strict
        local t = setmetatable({}, {
            __call = function<T>(self): T
                return nil :: any
            end,
        })

        t<<number>>()
        `,
    expect: [
      { errors: 1 },
      { anyError: "InstantiateGenericsOnNonFunction" },
      { error: 0, message: "Luau does not currently support explicitly instantiating a table with a `__call` metamethod.                 You may be able to work around this by creating a function that calls the table, and using that instead." },
    ],
  },
  {
    name: "method_call_incomplete",
    fixture: "Fixture",
    source: `
        --!strict
        local t = {
            f = function<T, U>(self: any): T | U
                return nil :: any
            end,
        }

        local correct: number | string = t:f<<number>>()
        local incorrect: number | string = t:f<<boolean>>()
        `,
    expect: [{ errors: 1 }, { anyError: "TypeMismatch" }, { error: 0, line: 9 }],
  },
  {
    name: "too_many_provided",
    fixture: "Fixture",
    source: `
        --!strict
        local function f<T>() end

        f<<number, string>>()
        `,
    expect: [
      { errors: 1 },
      { anyError: "TypeInstantiationCountMismatch" },
      { error: 0, message: "Too many type parameters passed to 'f', which is typed as <T>(...any) -> (). Expected at most 1 type parameter, but 2 provided." },
    ],
  },
  {
    name: "too_many_provided_type_packs",
    fixture: "Fixture",
    source: `
        --!strict
        local function f<T...>(): (T...) end

        f<<(string, number), (true, false)>>()
        `,
    expect: [
      { errors: 1 },
      { anyError: "TypeInstantiationCountMismatch" },
      { error: 0, message: "Too many type parameters passed to 'f', which is typed as <T...>(...any) -> (T...). Expected at most 1 type pack, but 2 provided." },
    ],
  },
  {
    name: "too_many_provided_method",
    fixture: "Fixture",
    source: `
        --!strict
        local t = {
            f = function<T>(self: any) end,
        }

        t:f<<number, string>>()
        `,
    expect: [
      { errors: 1 },
      { anyError: "TypeInstantiationCountMismatch" },
      { error: 0, line: 6 },
      { error: 0, message: "Too many type parameters passed to function typed as <T>(any) -> (). Expected at most 1 type parameter, but 2 provided." },
    ],
  },
  {
    name: "too_many_type_packs_provided_method",
    fixture: "Fixture",
    source: `
        --!strict
        local t = {
            f = function<T...>(self: any): (T...) end,
        }

        t:f<<(number, string), (true, false)>>()
        `,
    expect: [
      { errors: 1 },
      { anyError: "TypeInstantiationCountMismatch" },
      { error: 0, line: 6 },
      { error: 0, message: "Too many type parameters passed to function typed as <T...>(any) -> (T...). Expected at most 1 type pack, but 2 provided." },
    ],
  },
  {
    name: "function_intersections",
    fixture: "Fixture",
    source: `
        --!strict
        local f: (<T>(T) -> T) & (<T>(T?) -> T) = nil :: any
        f<<number>>()
        `,
    expect: [
      { errors: 1 },
      { anyError: "InstantiateGenericsOnNonFunction" },
      { error: 0, line: 3 },
      { error: 0, message: "Luau does not currently support explicitly instantiating an overloaded function type." },
    ],
  },
  {
    name: "incomplete_type_packs",
    fixture: "Fixture",
    source: `
            local f: <A, T...>() -> (A, T...) = nil :: any
            local correct: string, b: number, c: boolean = f<<string>>()
            local incorrect: number, b: number, c: boolean = f<<string>>()
        `,
    expect: [{ errors: 1 }, { anyError: "TypeMismatch" }, { error: 0, line: 3 }],
  },
  {
    name: "replacing_generic_with_generic",
    fixture: "Fixture",
    ignoreMissingAnnotations: true,
    source: `
        local foo: <A, B>() -> (A, B) = nil :: any

        local function bar<T>()
            return foo<<T, number>>()
        end

        local baz, quxx = bar<<string>>()
    `,
    expect: [{ errors: 0 }, { type: "baz", equals: "string" }, { type: "quxx", equals: "number" }],
  },
  {
    name: "unknown_type_in_explicit_type_instantiation",
    fixture: "Fixture",
    flags: { LuauStrictVisitInstantiatedType: true },
    source: `
        local function f<T>() end
        f<<Typo>>()
    `,
    expect: [{ errors: 1 }, { error: 0, message: "Unknown type 'Typo'" }],
  },
  {
    name: "unknown_type_pack_in_explicit_type_instantiation",
    fixture: "Fixture",
    flags: { LuauStrictVisitInstantiatedType: true },
    source: `
        local function f<T...>() end
        f<<(Typo)>>()
    `,
    expect: [{ errors: 1 }, { error: 0, message: "Unknown type 'Typo'" }],
  },
  {
    name: "typeof_in_method_call_type_args_no_crash",
    fixture: "Fixture",
    source: `
        local t = {}
        function t:f<T, U>() end

        local x = 5
        globl = 42

        t:f<<typeof(x), string>>()
        t:f<<number, typeof(x)>>()
        t:f<<typeof(globl), unknown>>()
        t:f<<typeof(t.f), unknown>>()
    `,
    expect: [{ errors: 1 }, { error: 0, code: "UnknownSymbol" }],
  },
  {
    name: "typeof_local_in_type_pack_no_crash",
    fixture: "Fixture",
    source: `
        local t = {}
        function t:f<T...>() end

        local x = 5

        t:f<<(string, typeof(x))>>()
    `,
    expect: [{ errors: 0 }],
  },
]);
