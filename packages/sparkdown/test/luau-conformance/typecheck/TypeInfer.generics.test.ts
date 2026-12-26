import { NEW_SOLVER_GUARD_REASON, portUpstreamFile } from "./portedCases";

portUpstreamFile("TypeInfer.generics.test.cpp", [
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
  {
    name: "check_generic_local_function",
    fixture: "Fixture",
    source: `
        local function id<a>(x:a): a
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
  {
    name: "check_generic_local_function2",
    fixture: "Fixture",
    source: `
        local function id<a>(x:a): a
            return x
        end
        local x = id("hi")
        local y = id(37)
    `,
    expect: [
      { errors: 0 },
      { type: "x", sameAs: { builtin: "string" } },
      { type: "y", sameAs: { builtin: "number" } },
    ],
  },
  {
    name: "unions_and_generics",
    fixture: "Fixture",
    source: `
        type foo = <T>(T | {T}) -> T
        local foo = (nil :: any) :: foo

        type Test = number | {number}
        local res = foo(1 :: Test)
    `,
    expect: [{ errors: 0 }, { type: "res", equals: "number" }],
  },
  {
    name: "check_generic_typepack_function",
    fixture: "Fixture",
    source: `
        function id<a...>(...: a...): (a...) return ... end
        local x: string, y: boolean = id("hi", true)
        local z: number = id(37)
        id()
    `,
    expect: [{ errors: 0 }],
  },
  {
    name: "types_before_typepacks",
    fixture: "Fixture",
    source: `
        function f<a,b...>() end
    `,
    expect: [{ errors: 0 }],
  },
  {
    name: "local_vars_can_be_polytypes",
    fixture: "Fixture",
    source: `
        local function id<a>(x:a):a return x end
        local f: <a>(a)->a = id
        local x: string = f("hi")
        local y: number = f(37)
    `,
    expect: [{ errors: 0 }],
  },
  {
    name: "inferred_local_vars_can_be_polytypes",
    fixture: "BuiltinsFixture",
    ignoreMissingAnnotations: true,
    source: `
        local function id(x) return x end
        print("This is bogus") -- TODO: CLI-39916
        local f = id
        local x: string = f("hi")
        local y: number = f(37)
    `,
    expect: [{ errors: 0 }],
  },
  {
    name: "local_vars_can_be_instantiated_polytypes",
    fixture: "BuiltinsFixture",
    ignoreMissingAnnotations: true,
    source: `
        local function id(x) return x end
        print("This is bogus") -- TODO: CLI-39916
        local f: (number)->number = id
        local g: (string)->string = id
    `,
    expect: [{ errors: 0 }],
  },
  {
    name: "properties_can_be_polytypes",
    fixture: "Fixture",
    source: `
        local t = {}
        t.m = function<a>(x: a):a return x end
        local x: string = t.m("hi")
        local y: number = t.m(37)
    `,
    expect: [{ errors: 0 }],
  },
  {
    name: "properties_can_be_instantiated_polytypes",
    fixture: "Fixture",
    source: `
        local t: { m: (number)->number } = { m = function(x:number) return x+1 end }
        local function id<a>(x:a):a return x end
        t.m = id
    `,
    expect: [{ errors: 0 }],
  },
  {
    name: "check_nested_generic_function",
    fixture: "Fixture",
    source: `
        local function f()
            local function id<a>(x:a): a
                return x
            end
            local x: string = id("hi")
            local y: number = id(37)
        end
    `,
    expect: [{ errors: 0 }],
  },
  {
    name: "check_recursive_generic_function",
    fixture: "Fixture",
    source: `
        local function id<a>(x:a):a
            local y: string = id("hi")
            local z: number = id(37)
            return x
        end
    `,
    expect: [{ errors: 0 }],
  },
  {
    name: "check_mutual_generic_functions",
    fixture: "Fixture",
    source: `
        function id1<a>(x:a):a
            local y: string = id2("hi")
            local z: number = id2(37)
            return x
        end

        function id2<a>(x:a):a
            local y: string = id1("hi")
            local z: number = id1(37)
            return x
        end
    `,
    expect: [{ errors: 0 }],
  },
  {
    name: "check_mutual_generic_functions_unannotated",
    fixture: "Fixture",
    ignoreMissingAnnotations: true,
    source: `
        function id1(x)
            local y: string = id2("hi")
            local z: number = id2(37)
            return x
        end

        function id2(x)
            local y: string = id1("hi")
            local z: number = id1(37)
            return x
        end
    `,
    expect: [{ errors: 0 }],
  },
  {
    name: "check_mutual_generic_functions_errors",
    fixture: "Fixture",
    ignoreMissingAnnotations: true,
    source: `
        function id1(x)
            local y: string = id2(37) -- odd
            local z: number = id2("hi") -- even
            return x
        end

        function id2(x)
            local y: string = id1(37) -- odd
            local z: number = id1("hi") -- even
            return x
        end
    `,
    expect: [
      { errors: 4 },
      { error: 0, code: "TypeMismatch", fields: { wantedType: "string", givenType: "number" } },
      { error: 1, code: "TypeMismatch", fields: { wantedType: "number", givenType: "string" } },
      { error: 2, code: "TypeMismatch", fields: { wantedType: "string", givenType: "number" } },
      { error: 3, code: "TypeMismatch", fields: { wantedType: "number", givenType: "string" } },
    ],
  },
  {
    name: "generic_functions_in_types",
    fixture: "Fixture",
    source: `
        type T = { id: <a>(a) -> a }
        local x: T = { id = function<a>(x:a):a return x end }
        local y: string = x.id("hi")
        local z: number = x.id(37)
    `,
    expect: [{ errors: 0 }],
  },
  {
    name: "generic_factories",
    fixture: "Fixture",
    skip: { newSolver: NEW_SOLVER_GUARD_REASON },
    source: `
        type T<a> = { id: (a) -> a }
        type Factory = { build: <a>() -> T<a> }

        local f: Factory = {
            build = function<a>(): T<a>
                return {
                    id = function(x:a):a
                        return x
                    end
                }
            end
        }
        local y: string = f.build().id("hi")
        local z: number = f.build().id(37)
    `,
    expect: [],
  },
  {
    name: "factories_of_generics",
    fixture: "Fixture",
    source: `
        type T = { id: <a>(a) -> a }
        type Factory = { build: () -> T }

        local f: Factory = {
            build = function(): T
                return {
                    id = function<a>(x:a):a
                        return x
                    end
                }
            end
        }
        local x: T = f.build()
        local y: string = x.id("hi")
        local z: number = x.id(37)
    `,
    expect: [{ errors: 0 }],
  },
  {
    name: "infer_generic_function",
    fixture: "Fixture",
    ignoreMissingAnnotations: true,
    source: `
        function id(x)
            return x
        end
        local x: string = id("hi")
        local y: number = id(37)
    `,
    expect: [
      { errors: 0 },
      { type: "id", kind: "FunctionType", generics: 1, genericPacks: 0 },
      { type: "id", path: [{ argument: 0 }], sameAs: { type: "id", path: [{ generic: 0 }] } },
      { type: "id", path: [{ result: 0 }], sameAs: { type: "id", path: [{ generic: 0 }] } },
    ],
  },
  {
    name: "infer_generic_local_function",
    fixture: "Fixture",
    ignoreMissingAnnotations: true,
    source: `
        local function id(x)
            return x
        end
        local x: string = id("hi")
        local y: number = id(37)
    `,
    expect: [
      { errors: 0 },
      { type: "id", kind: "FunctionType", generics: 1, genericPacks: 0 },
      { type: "id", path: [{ argument: 0 }], sameAs: { type: "id", path: [{ generic: 0 }] } },
      { type: "id", path: [{ result: 0 }], sameAs: { type: "id", path: [{ generic: 0 }] } },
    ],
  },
  {
    name: "infer_nested_generic_function",
    fixture: "Fixture",
    source: `
        local function f()
            local function id(x)
                return x
            end
            local x: string = id("hi")
            local y: number = id(37)
        end
    `,
    expect: [{ errors: 0 }],
  },
  {
    name: "calling_self_generic_methods",
    fixture: "Fixture",
    source: `
        local x = {}
        function x:id(x) return x end
        function x:f()
            local x: string = self:id("hi")
            local y: number = self:id(37)
        end
    `,
    expect: [{ errors: "some" }],
  },
  {
    name: "infer_generic_property",
    fixture: "Fixture",
    source: `
        local t = {}
        t.m = function(x) return x end
        local x: string = t.m("hi")
        local y: number = t.m(37)
    `,
    expect: [{ errors: 0 }],
  },
  {
    name: "function_arguments_can_be_polytypes",
    fixture: "Fixture",
    source: `
        local function f(g: <a>(a)->a)
            local x: number = g(37)
            local y: string = g("hi")
        end
    `,
    expect: [{ errors: 0 }],
  },
  {
    name: "function_results_can_be_polytypes",
    fixture: "Fixture",
    source: `
        local function f() : <a>(a)->a
            local function id<a>(x:a):a return x end
            return id
        end
    `,
    expect: [{ errors: 0 }],
  },
  {
    name: "type_parameters_can_be_polytypes",
    fixture: "Fixture",
    source: `
        local function id<a>(x:a):a return x end
        local f: <a>(a)->a = id(id)
    `,
    expect: [{ errors: 0 }],
  },
  {
    name: "dont_leak_generic_types",
    fixture: "Fixture",
    ignoreMissingAnnotations: true,
    source: `
        local function f(y)
            -- this will only typecheck if we infer z: any
            -- so f: (any)->(any)
            local z = y
            local function id(x)
                z = x -- this assignment is what forces z: any
                return x
            end
            local x: string = id("hi")
            local y: number = id(37)
            return z
        end
        -- so this assignment should fail
        local b: boolean = f(true)
    `,
    expect: [{ errors: 0 }],
  },
  {
    name: "dont_leak_inferred_generic_types",
    fixture: "Fixture",
    ignoreMissingAnnotations: true,
    source: `
        local function f(y)
            local z = y
            local function id(x)
                z = x
                return x
            end
            local x: string = id("hi")
            local y: number = id(37)
        end
    `,
    expect: [{ errors: 0 }],
  },
  {
    name: "dont_substitute_bound_types",
    fixture: "Fixture",
    source: `
        type T = { m: <a>(a) -> T }
        function f(t : T)
            local x: T = t.m(37)
        end
    `,
    expect: [{ errors: 0 }],
  },
  {
    name: "dont_unify_bound_types",
    fixture: "Fixture",
    source: `
        type F = <a>() -> <b>(a, b) -> a
        type G = <b>(b, b) -> b
        local f: F = function<a>()
          local x
          return function<b>(y: a, z: b): a
            if not(x) then x = y end
            return x
          end
        end
        -- This assignment shouldn't typecheck
        -- If it does, it means we instantiated
        -- f as () -> <b>(X, b) -> X, then unified X to be b
        local g: G = f()
        -- Oh dear, if that works then the type system is unsound
        local a : string = g("not a number", "hi")
        local b : number = g(5, 37)
    `,
    expect: [{ errors: "some" }],
  },
  {
    name: "mutable_state_polymorphism",
    fixture: "Fixture",
    source: `
        --!strict
        -- Our old friend the polymorphic identity function
        local function id(x) return x end
        local a: string = id("hi")
        local b: number = id(37)

        -- This allows <a>(a)->a to be expressed without generic function syntax
        type Id = typeof(id)

        -- This function should have type
        -- <a>() -> (a) -> a
        -- not type
        -- () -> <a>(a) -> a
        local function ohDear(): Id
          local y
          function oh(x)
            -- Returns the same x every time it's called
            if not(y) then y = x end
            return y
          end
          return oh
        end

        -- oh dear, f claims to polymorphic which it shouldn't be
        local f: Id = ohDear()

        -- the first call sets y
        local a: string = f("not a number")
        -- so b has value "not a number" at run time
        local b: number = f(37)
    `,
    expect: [{ errors: "some" }],
  },
  {
    name: "rank_N_types_via_typeof",
    fixture: "Fixture",
    ignoreMissingAnnotations: true,
    source: `
        --!strict
        local function id(x) return x end
        local x: string = id("hi")
        local y: number = id(37)
        -- This allows <a>(a)->a to be expressed without generic function syntax
        type Id = typeof(id)
        -- The rank 1 restriction causes this not to typecheck, since it's
        -- declared as returning a polytype.
        local function returnsId(): Id
          return id
        end
        -- So this won't typecheck
        local f: Id = returnsId()
        local a: string = f("hi")
        local b: number = f(37)
    `,
    expect: [{ errors: 0 }],
  },
  {
    name: "duplicate_generic_types",
    fixture: "Fixture",
    source: `
        function f<a,a>(x:a):a return x end
    `,
    expect: [{ errors: 1 }],
  },
  {
    name: "duplicate_generic_type_packs",
    fixture: "Fixture",
    source: `
        function f<a...,a...>() end
    `,
    expect: [{ errors: 1 }],
  },
  {
    name: "typepacks_before_types",
    malformed: "the generic type pack `a...` comes before the generic type `b`",
    fixture: "Fixture",
    source: `
        function f<a...,b>() end
    `,
    expect: [{ errors: 1 }],
  },
  {
    name: "variadic_generics",
    fixture: "Fixture",
    source: `
        function f<a>(...: a) end

        type F<a> = (...a) -> ...a
    `,
    expect: [{ errors: 0 }],
  },
  {
    name: "generic_type_pack_syntax",
    fixture: "Fixture",
    source: `
        function f<a...>(...: a...): (a...) return ... end
    `,
    expect: [{ errors: 0 }, { type: "f", equals: "<a...>(a...) -> (a...)" }],
  },
  {
    name: "generic_type_pack_parentheses",
    fixture: "Fixture",
    source: `
        function f<a...>(...: a...): any return (...) end
    `,
    expect: [{ errors: 0 }],
  },
  {
    name: "better_mismatch_error_messages",
    fixture: "Fixture",
    flags: { LuauStrictVisitInstantiatedType: true },
    ignoreMissingAnnotations: true,
    source: `
        function f<T>(...: T...)
            return ...
        end

        function g<T...>(a: T)
            return a
        end
    `,
    expect: [
      { errors: 2 },
      { error: 0, code: "SwappedGenericTypeParameter" },
      { error: 1, code: "SwappedGenericTypeParameter" },
      { error: 0, fields: { name: "T" } },
      { error: 0, fields: { kind: "Pack" } },
      { error: 1, fields: { name: "T" } },
      { error: 1, fields: { kind: "Type" } },
    ],
  },
  {
    name: "reject_clashing_generic_and_pack_names",
    fixture: "Fixture",
    source: `
        function f<a, a...>() end
    `,
    expect: [
      { errors: 1 },
      { error: 0, code: "DuplicateGenericParameter" },
      { error: 0, fields: { parameterName: "a" } },
    ],
  },
  {
    name: "instantiation_sharing_types",
    fixture: "Fixture",
    ignoreMissingAnnotations: true,
    source: `
        function f(z)
          local o = {}
          o.x = o
          o.y = {5}
          o.z = z
          return o
        end
        local o1 = f(true)
        local x1, y1, z1 = o1.x, o1.y, o1.z
        local o2 = f("hi")
        local x2, y2, z2 = o2.x, o2.y, o2.z
    `,
    expect: [
      { errors: 0 },
      { type: "x1", notSameAs: { type: "x2" } },
      { type: "y1", sameAs: { type: "y2" } },
      { type: "z1", notSameAs: { type: "z2" } },
    ],
  },
  {
    name: "quantification_sharing_types",
    fixture: "Fixture",
    ignoreMissingAnnotations: true,
    source: `
        function f(x) return {5} end
        function g(x, y) return f(x) end
        local z1 = f(5)
        local z2 = g(true, "hi")
    `,
    expect: [{ errors: 0 }, { type: "z1", sameAs: { type: "z2" } }],
  },
  {
    name: "typefuns_sharing_types",
    fixture: "Fixture",
    source: `
        type T<a> = { x: {a}, y: {number} }
        local o1: T<boolean> = { x = {true}, y = {5} }
        local x1, y1 = o1.x, o1.y
        local o2: T<string> = { x = {"hi"}, y = {37} }
        local x2, y2 = o2.x, o2.y
    `,
    expect: [
      { errors: 0 },
      { type: "x1", notSameAs: { type: "x2" } },
      { type: "y1", sameAs: { type: "y2" } },
    ],
  },
  {
    name: "bound_tables_do_not_clone_original_fields",
    fixture: "BuiltinsFixture",
    source: `
local exports = {}
local nested = {}

nested.name = function(t, k)
    local a = t.x.y
    return rawget(t, k)
end

exports.nested = nested
return exports
    `,
    expect: [{ errors: 0 }],
  },
  {
    name: "instantiated_function_argument_names_old_solver",
    fixture: "Fixture",
    skip: { newSolver: NEW_SOLVER_GUARD_REASON },
    source: `
        local function f<T, U...>(a: T, ...: U...) end

        f(1, 2, 3)
    `,
    expect: [],
  },
  {
    name: "error_detailed_function_mismatch_generic_types",
    fixture: "Fixture",
    source: `
type C = () -> ()
type D = <T>() -> ()

local c: C
local d: D = c
    `,
    expect: [
      { errors: 2 },
      { error: 0, code: "GenericTypeCountMismatch" },
      { error: 0, fields: { subTyGenericCount: 1 } },
      { error: 0, fields: { superTyGenericCount: 0 } },
      { error: 1, code: "TypeMismatch" },
      { error: 1, fields: { givenType: "() -> ()" } },
      { error: 1, fields: { wantedType: "<T>() -> ()" } },
    ],
  },
  {
    name: "generic_function_mismatch_with_argument",
    fixture: "Fixture",
    source: `
type C = (number) -> ()
type D = <T>(number) -> ()

local c: C
local d: D = c
    `,
    expect: [
      { errors: 2 },
      { error: 0, code: "GenericTypeCountMismatch" },
      { error: 0, fields: { subTyGenericCount: 1 } },
      { error: 0, fields: { superTyGenericCount: 0 } },
      { error: 1, code: "TypeMismatch" },
      { error: 1, fields: { givenType: "(number) -> ()" } },
      { error: 1, fields: { wantedType: "<T>(number) -> ()" } },
    ],
  },
  {
    name: "error_detailed_function_mismatch_generic_pack",
    fixture: "Fixture",
    source: `
type C = () -> ()
type D = <T...>() -> ()

local c: C
local d: D = c
    `,
    expect: [
      { errors: 2 },
      { error: 0, code: "GenericTypePackCountMismatch" },
      { error: 0, fields: { subTyGenericPackCount: 1 } },
      { error: 0, fields: { superTyGenericPackCount: 0 } },
      { error: 1, code: "TypeMismatch" },
      { error: 1, fields: { givenType: "() -> ()" } },
      { error: 1, fields: { wantedType: "<T...>() -> ()" } },
    ],
  },
  {
    name: "generic_functions_dont_cache_type_parameters",
    fixture: "BuiltinsFixture",
    source: `
-- See https://github.com/luau-lang/luau/issues/332
-- This function has a type parameter with the same name as clones,
-- so if we cache type parameter names for functions these get confused.
-- function id<Z>(x : Z) : Z
function id<X>(x : X) : X
  return x
end

function clone<X, Y>(dict: {[X]:Y}): {[X]:Y}
  local copy = {}
  for k, v in pairs(dict) do
    copy[k] = v
  end
  return copy
end
    `,
    expect: [{ errors: 0 }],
  },
  {
    name: "generic_functions_should_be_memory_safe",
    fixture: "Fixture",
    source: `
--!strict
-- At one point this produced a UAF
type T<a> = { a: U<a>, b: a }
type U<a> = { c: T<a>?, d : a }
local x: T<number> = { a = { c = nil, d = 5 }, b = 37 }
x.a.c = x
local y: T<string> = { a = { c = nil, d = 5 }, b = 37 }
y.a.c = y
    `,
    expect: [
      { errors: 2 },
      { error: 0, code: "TypeMismatch" },
      { error: 1, code: "TypeMismatch" },
      { error: 0, location: [7, 42, 7, 43] },
      { error: 0, fields: { givenType: "number" } },
      { error: 0, fields: { wantedType: "string" } },
      { error: 1, location: [7, 51, 7, 53] },
      { error: 1, fields: { givenType: "number" } },
      { error: 1, fields: { wantedType: "string" } },
    ],
  },
  {
    name: "generic_type_pack_unification1",
    fixture: "Fixture",
    source: `
--!strict
type Dispatcher = {
	useMemo: <T...>(create: () -> T...) -> T...
}

local TheDispatcher: Dispatcher = {
	useMemo = function<U...>(create: () -> U...): U...
		return create()
	end
}
    `,
    expect: [{ errors: 0 }],
  },
  {
    name: "generic_type_pack_unification2",
    fixture: "Fixture",
    source: `
--!strict
type Dispatcher = {
	useMemo: <T...>(create: () -> T...) -> T...
}

local TheDispatcher: Dispatcher = {
	useMemo = function(create)
		return create()
	end
}
    `,
    expect: [{ errors: 0 }],
  },
  {
    name: "generic_type_pack_unification3",
    fixture: "Fixture",
    source: `
--!strict
type Dispatcher = {
	useMemo: <S,T...>(arg: S, create: (S) -> T...) -> T...
}

local TheDispatcher: Dispatcher = {
	useMemo = function<T,U...>(arg: T, create: (T) -> U...): U...
		return create(arg)
	end
}
    `,
    expect: [{ errors: 0 }],
  },
  {
    name: "generic_argument_count_too_few",
    fixture: "Fixture",
    ignoreMissingAnnotations: true,
    source: `
function test(a: number)
    return 1
end

function wrapper<A...>(f: (A...) -> number, ...: A...)
end

wrapper(test)
    `,
    expect: [
      { errors: 1 },
      { error: 0, code: "CountMismatch" },
      { error: 0, fields: { expected: 2 } },
      { error: 0, fields: { actual: 1 } },
      { error: 0, fields: { context: "Arg" } },
    ],
  },
  {
    name: "generic_argument_count_too_many",
    fixture: "Fixture",
    ignoreMissingAnnotations: true,
    source: `
function test2(a: number, b: string)
    return 1
end

function wrapper<A...>(f: (A...) -> number, ...: A...)
end

wrapper(test2, 1, "", 3)
    `,
    expect: [
      { errors: 1 },
      { error: 0, code: "CountMismatch" },
      { error: 0, fields: { expected: 3 } },
      { error: 0, fields: { actual: 4 } },
      { error: 0, fields: { context: "Arg" } },
    ],
  },
  {
    name: "generic_argument_count_just_right",
    fixture: "Fixture",
    ignoreMissingAnnotations: true,
    source: `
function test2(a: number, b: string)
    return 1
end

function wrapper<A...>(f: (A...) -> number, ...: A...)
end

wrapper(test2, 1, "")
    `,
    expect: [{ errors: 0 }],
  },
  {
    name: "generic_argument_pack_type_inferred_from_return",
    fixture: "Fixture",
    ignoreMissingAnnotations: true,
    source: `
        function test2(a: number)
            return "hello"
        end

        function wrapper<A...>(f: (number) -> A..., ...: A...)
        end

        wrapper(test2, 1)
    `,
    expect: [
      { errors: 1 },
      { error: 0, code: "TypeMismatch" },
      { error: 0, fields: { wantedType: "string" } },
      { error: 0, fields: { givenType: "number" } },
    ],
  },
  {
    name: "generic_argument_pack_type_inferred_from_return_no_error",
    fixture: "Fixture",
    ignoreMissingAnnotations: true,
    source: `
function test2(a: number)
    return "hello"
end

function wrapper<A...>(f: (number) -> A..., ...: A...)
end

wrapper(test2, "hello")
    `,
    expect: [{ errors: 0 }],
  },
  {
    name: "nested_generic_argument_type_packs",
    fixture: "Fixture",
    ignoreMissingAnnotations: true,
    source: `
function test2(a: number)
    return 3
end

function foo<B...>(f: (B...) -> number, ...: B...)
    return f(...)
end

-- want A... to contain a generic type pack too

function wrapper<A...>(f: (A...) -> number, ...: A...)
end

-- A... = ((B...) -> number, B...))
-- B... = (number)
-- A... = ((number) -> number, number)
wrapper(foo, test2, 3) -- ok
wrapper(foo, test2, 3, 3) -- not ok (too many args)
wrapper(foo, test2) -- not ok (not enough args)
wrapper(foo, test2, "3") -- not ok (type mismatch, string instead of number)
    `,
    expect: [
      { errors: 3 },
      { error: 0, location: [18, 0, 18, 7] },
      { error: 0, code: "CountMismatch" },
      { error: 0, fields: { expected: 3 } },
      { error: 0, fields: { actual: 4 } },
      { error: 0, fields: { context: "Arg" } },
      { error: 1, location: [19, 0, 19, 7] },
      { error: 1, code: "CountMismatch" },
      { error: 1, fields: { expected: 3 } },
      { error: 1, fields: { actual: 2 } },
      { error: 1, fields: { context: "Arg" } },
      { error: 2, location: [20, 20, 20, 23] },
      { error: 2, code: "TypeMismatch" },
      { error: 2, fields: { wantedType: "number" } },
      { error: 2, fields: { givenType: "string" } },
    ],
  },
  {
    name: "generic_function",
    fixture: "Fixture",
    ignoreMissingAnnotations: true,
    source: `
        function id(x) return x end
        local a = id(55)
        local b = id(nil)
    `,
    expect: [
      { errors: 0 },
      { type: "id", equals: "<T>(T) -> T" },
      { type: "a", equals: "number" },
      { type: "b", equals: "nil" },
    ],
  },
  {
    name: "generic_table_method",
    fixture: "Fixture",
    ignoreMissingAnnotations: true,
    source: `
        local T = {}

        function T:bar(i)
            return i
        end
    `,
    expect: [
      { errors: 0 },
      { type: "T", kind: "TableType", hasProperty: ["bar"] },
      { type: "T", path: [{ property: "bar" }], kind: "FunctionType" },
      { type: "T", path: [{ property: "bar" }, { argument: 1 }], kind: "GenericType" },
    ],
  },
  {
    name: "correctly_instantiate_polymorphic_member_functions",
    fixture: "Fixture",
    flags: { DebugLuauAssertOnForcedConstraint: true },
    ignoreMissingAnnotations: true,
    source: `
        local T = {}

        function T:foo()
            return T:bar(5)
        end

        function T:bar(i)
            return i
        end
    `,
    expect: [
      { errors: 0 },
      { type: "T", kind: "TableType", hasProperty: ["foo"] },
      { type: "T", path: [{ property: "foo" }], kind: "FunctionType" },
      { type: "T", path: [{ property: "foo" }, { result: 0 }], equals: "number", kind: "PrimitiveType" },
    ],
  },
  {
    name: "instantiate_cyclic_generic_function",
    fixture: "Fixture",
    source: `
        function f(o)
            o:method()
        end

        function g(o)
            f(o)
        end
    `,
    expect: [
      { type: "g", kind: "FunctionType" },
      { type: "g", path: [{ argument: 0 }], kind: "TableType", hasProperty: ["method"] },
      { type: "g", path: [{ argument: 0 }, { property: "method" }], kind: "FunctionType" },
      { type: "g", path: [{ argument: 0 }, { property: "method" }, { argument: 0 }], sameAs: { type: "g", path: [{ argument: 0 }] } },
    ],
  },
  {
    name: "instantiate_generic_function_in_assignments",
    fixture: "Fixture",
    ignoreMissingAnnotations: true,
    source: `
        function foo(a, b)
            return a(b)
        end

        function bar()
            local c: ((number)->number, number)->number = foo -- no error
            c = foo -- no error
            local d: ((number)->number, string)->number = foo -- error from arg 2 (string) not being convertible to number from the call a(b)
        end
    `,
    expect: [
      { errors: 1 },
      { error: 0, code: "TypeMismatch" },
      { error: 0, fields: { wantedType: "((number) -> number, string) -> number" } },
      { error: 0, fields: { givenType: "<T, U...>((T) -> (U...), T) -> (U...)" } },
    ],
  },
  {
    name: "instantiate_generic_function_in_assignments2",
    fixture: "Fixture",
    ignoreMissingAnnotations: true,
    source: `
        function foo(a, b)
            return a(b)
        end

        function bar()
            local _: (string, string)->number = foo -- string cannot be converted to (string)->number
        end
    `,
    expect: [
      { errors: 1 },
      { error: 0, code: "TypeMismatch" },
      { error: 0, fields: { wantedType: "(string, string) -> number" } },
      { error: 0, fields: { givenType: "<T, U...>((T) -> (U...), T) -> (U...)" } },
    ],
  },
  {
    name: "self_recursive_instantiated_param",
    fixture: "Fixture",
    source: `
type Table = { a: number }
type Self<T> = T
local a: Self<Table>
    `,
    expect: [{ errors: 0 }, { type: "a", equals: "Table<Table>" }],
  },
  {
    name: "no_stack_overflow_from_quantifying",
    fixture: "Fixture",
    source: `
        function _(l0:t0): (any, ()->())
        end

        type t0 = t0 | {}
    `,
    expect: [
      { errors: "some" },
      { alias: "t0" },
      { alias: "t0", equals: "any" },
      { anyError: "OccursCheckFailed" },
    ],
  },
  {
    name: "infer_generic_function_function_argument",
    fixture: "BuiltinsFixture",
    ignoreMissingAnnotations: true,
    source: `
            local function sum<a>(x: a, y: a, f: (a, a) -> add<a>)
                return f(x, y)
            end
            return sum(2, 3, function<T>(a: T, b: T): add<T> return a + b end)
        `,
    expect: [{ errors: 0 }],
  },
  {
    name: "infer_generic_function_function_argument_2",
    fixture: "BuiltinsFixture",
    source: `
        local function map<a, b>(arr: {a}, f: (a) -> b): {b}
            local r = {}
            for i,v in ipairs(arr) do
                table.insert(r, f(v))
            end
            return r
        end
        local a = {1, 2, 3}
        local r = map(a, function(a: number) return a + a > 100 end)
    `,
    expect: [{ errors: 0 }, { type: "r", equals: "{boolean}" }],
  },
  {
    name: "infer_generic_function_function_argument_3",
    fixture: "BuiltinsFixture",
    ignoreMissingAnnotations: true,
    source: `
        local function foldl<a, b>(arr: {a}, init: b, f: (b, a) -> b)
            local r = init
            for i,v in ipairs(arr) do
                r = f(r, v)
            end
            return r
        end
        local a = {1, 2, 3}
        local r = foldl(a, {s=0,c=0}, function(a: {s: number, c: number}, b: number) return {s = a.s + b, c = a.c + 1} end)
    `,
    expect: [
      { errors: 0 },
      { type: "r", equals: "{ c: number, s: number } | { c: number, s: number }" },
    ],
  },
  {
    name: "infer_generic_function_function_argument_overloaded_pt_1",
    fixture: "Fixture",
    source: `
        local g12: (<T>(T, (T) -> T) -> T) & (<T>(T, T, (T, T) -> T) -> T)

        local a = g12(1, function(x) return x + x end)
        local b = g12(1, 2, function(x, y) return x + y end)
    `,
    expect: [
      { errors: 1 },
      { type: "a", equals: "number | number" },
      { type: "b", equals: "add<unknown, unknown> | number" },
    ],
  },
  {
    name: "infer_generic_function_function_overloaded_pt_2",
    fixture: "Fixture",
    source: `
        local g12: (<T>(T, (T) -> T) -> T) & (<T>(T, T, (T, T) -> T) -> T)

        local a = g12({x=1}, function(x) return {x=-x.x} end)
        local b = g12({x=1}, {x=2}, function(x, y) return {x=x.x + y.x} end)
    `,
    expect: [
      { errors: 2 },
      { type: "a", equals: "{ x: number } | { x: unm<unknown> }" },
      { type: "b", equals: "{ x: add<unknown, unknown> } | { x: number } | { x: number }" },
    ],
  },
  {
    name: "do_not_infer_generic_functions",
    fixture: "BuiltinsFixture",
    flags: { LuauRemovePrimitiveTypeConstraintAndSubtypingUnifier: true },
    ignoreMissingAnnotations: true,
    source: `
            local function sum<T>(x: T, y: T, z: (T, T) -> T) return z(x, y) end

            local function sumrec(f: typeof(sum))
                return sum(2, 3, function<X>(g: X, h: X): add<X, X> return g + h end)
            end

            local b = sumrec(sum) -- ok
            local c = sumrec(
                function(d, e, f)
                    return f(d, e)
                end
            ) -- type binders are not inferred
        `,
    expect: [
      { type: "b", equals: "number | number" },
      { type: "sum", equals: "<T>(T, T, (T, T) -> T) -> T" },
      { typeAt: [7, 29], equals: "<T>(T, T, (T, T) -> T) -> T" },
      { errors: 0 },
    ],
  },
  {
    name: "do_not_infer_generic_functions_2",
    fixture: "BuiltinsFixture",
    source: `
        type t = <a>(a, a, (a, a) -> a) -> a
        type u = (number, number, <X>(X, X) -> X) -> number

        local foo = (nil :: any) :: t
        local bar : u = foo
        `,
    expect: [{ errors: 0 }],
  },
  {
    name: "substitution_with_bound_table",
    fixture: "Fixture",
    source: `
        type A = { x: number }
        local a: A = { x = 1 }
        local b = a
        type B = typeof(b)
        type X<T> = T
        local c: X<B>
    `,
    expect: [{ errors: 0 }],
  },
  {
    name: "apply_type_function_nested_generics1",
    fixture: "Fixture",
    source: `
        --!strict
        type MyObject = {
            getReturnValue: <V>(cb: () -> V) -> V
        }
        local object: MyObject = {
            getReturnValue = function<U>(cb: () -> U): U
                return cb()
            end,
        }

        type ComplexObject<T> = {
            id: T,
            nested: MyObject
        }

        local complex: ComplexObject<string> = {
            id = "Foo",
            nested = object,
        }
    `,
    expect: [{ errors: 0 }],
  },
  {
    name: "apply_type_function_nested_generics2",
    fixture: "Fixture",
    source: `
--!strict
type MyObject = {
	getReturnValue: <V>(cb: () -> V) -> V
}
type ComplexObject<T> = {
	id: T,
	nested: MyObject
}

function f(complex: ComplexObject<string>)
    local x = complex.nested.getReturnValue(function(): string
        return ""
    end)

    local y = complex.nested.getReturnValue(function()
        return 3
    end)
end
    `,
    expect: [{ errors: 0 }],
  },
  {
    name: "apply_type_function_nested_generics3",
    fixture: "Fixture",
    source: `
        local getReturnValue: <V>(cb: () -> V) -> V = nil :: any

        local y = getReturnValue(function() return nil :: any end)
    `,
    expect: [{ errors: 0 }],
  },
  {
    name: "quantify_functions_with_no_generics",
    fixture: "Fixture",
    source: `
        function foo(f, x)
            return f(x)
        end
    `,
    expect: [{ type: "foo", equals: "<T, U...>((T) -> (U...), T) -> (U...)" }],
  },
  {
    name: "quantify_functions_even_if_they_have_an_explicit_generic",
    fixture: "Fixture",
    source: `
        function foo<X>(f, x: X)
            return f(x)
        end
    `,
    expect: [{ type: "foo", equals: "<X, T...>((X) -> (T...), X) -> (T...)" }],
  },
  {
    name: "no_extra_quantification_for_generic_functions",
    fixture: "Fixture",
    source: `
        function foo<X, Y>(f : (X) -> Y, x: X)
            return f(x)
        end
    `,
    expect: [{ type: "foo", equals: "<X, Y>((X) -> Y, X) -> Y" }],
  },
  {
    name: "do_not_always_instantiate_generic_intersection_types",
    fixture: "Fixture",
    skip: { newSolver: NEW_SOLVER_GUARD_REASON },
    source: `
        --!strict
        type Array<T> = { [number]: T }

        type Array_Statics = {
            new: <T>() -> Array<T>,
        }

        local _Arr : Array<any> & Array_Statics = {} :: Array_Statics
    `,
    expect: [],
  },
  {
    name: "hof_subtype_instantiation_regression",
    fixture: "BuiltinsFixture",
    ignoreMissingAnnotations: true,
    source: `
--!strict

local function defaultSort<T>(a: T, b: T)
    return true
end
type A = any
return function<T>(array: {T}): {T}
    table.sort(array, defaultSort)
    return array
end
    `,
    expect: [{ errors: 0 }],
  },
  {
    name: "higher_rank_polymorphism_should_not_accept_instantiated_arguments",
    fixture: "BuiltinsFixture",
    skip: { newSolver: NEW_SOLVER_GUARD_REASON },
    flags: { LuauInstantiateInSubtyping: true },
    source: `
--!strict

local function instantiate(f: <a>(a) -> a): (number) -> number
    return f
end

instantiate(function(x: string) return "foo" end)
    `,
    expect: [],
  },
  {
    name: "bidirectional_checking_and_generalization_play_nice",
    fixture: "Fixture",
    source: `
        local foo = function(a)
            return a()
        end

        local a = foo(function() return 1 end)
        local b = foo(function() return "bar" end)
    `,
    expect: [{ errors: 0 }, { type: "a", equals: "number" }, { type: "b", equals: "string" }],
  },
  {
    name: "generalization_no_cyclic_intersections",
    fixture: "BuiltinsFixture",
    source: `
        local f, t, n = pairs({"foo"})
        local k, v = f(t)
    `,
    expect: [
      { type: "f", equals: "({string}, number?) -> (number?, string)" },
      { type: "t", equals: "{string}" },
      { type: "k", equals: "number?" },
      { type: "v", equals: "string" },
    ],
  },
  {
    name: "missing_generic_type_parameter",
    fixture: "Fixture",
    source: `
        function f(x: T): T return x end
    `,
    expect: [
      { errors: 2 },
      { error: 0, code: "UnknownSymbol" },
      { error: 1, code: "UnknownSymbol" },
    ],
  },
  {
    name: "generic_implicit_explicit_name_clash",
    fixture: "Fixture",
    source: `
        function apply<a>(func, argument: a)
            return func(argument)
        end
    `,
    expect: [{ type: "apply", equals: "<a, T...>((a) -> (T...), a) -> (T...)" }],
  },
  {
    name: "generic_type_functions_work_in_subtyping",
    fixture: "BuiltinsFixture",
    skip: { newSolver: NEW_SOLVER_GUARD_REASON },
    source: `
        local function addOne<T>(x: T): add<T, number> return x + 1 end

        local function six(): number
            return addOne(5)
        end
    `,
    expect: [],
  },
  {
    name: "generic_type_subtyping_nested_bounds_with_new_mappings",
    fixture: "Fixture",
    source: `
type Dispatch<A> = (A) -> ()
type BasicStateAction<S> = ((S) -> S) | S

function updateReducer<S, I, A>(reducer: (S, A) -> S, initialArg: I, init: ((I) -> S)?): (S, Dispatch<A>)
    return 1 :: any, 2 :: any
end

function basicStateReducer<S>(state: S, action: BasicStateAction<S>): S
    return action
end

function updateState<S>(initialState: (() -> S) | S): (S, Dispatch<BasicStateAction<S>>)
    return updateReducer(basicStateReducer, initialState)
end
    `,
    expect: [{ errors: 0 }],
  },
  {
    name: "generic_type_packs_shouldnt_be_bound_to_themselves",
    fixture: "Fixture",
    source: `
export type t1<T...> = {
    foo: (self: t1<T...>, bar: (T...) -> ()) -> ()
}

export type t2<T...> = {
    baz: (self: t2<T...>) -> t1<T...>,
}

export type t3<T...> = {
    f: (self: t3<T...>, T...)->  (),
    g: t1<T...>,
    h: t1<(Player, T...)>
}

local t2 = {}

function t2.new<T...>(): t2<T...>
end

local function create_t3<T...>(): t3<T...>
    local t2_1 = t2.new()
    local t2_2 = t2.new()
    local my_t3 = {
        f = function(_self: t3<T...>, ...: T...) end,
        g = t2_1:baz(),
        h = t2_2:baz()
    }
    return my_t3
end
    `,
    expect: [{ errors: 2 }],
  },
  {
    name: "follow_bound_type_packs_in_generic_type_visitor",
    malformed: "the fuzzer's source opens with a `function` statement that has no name",
    fixture: "BuiltinsFixture",
    source: `
function (_(_,_,nil))
(if l0 then typeof else \`{_:_()}\`,typeof).n0<A...,A...>(l0)
function _:_():typeof<A...>()
end
function _:_().typeof<A...>()
end
end
    `,
    expect: [],
  },
  {
    name: "generic_packs_in_contravariant_position",
    fixture: "BuiltinsFixture",
    source: `
function f<A>(foo: (A) -> ()): () end
function g<B...>(...: B...): () end
f(g)
    `,
    expect: [{ errors: 0 }],
  },
  {
    name: "generic_packs_in_contravariant_position_2",
    fixture: "BuiltinsFixture",
    source: `
function f(foo: (number) -> (number)): () end
type T = <A...>(A...) -> A...
local t: T
f(t)
    `,
    expect: [{ errors: 0 }],
  },
  {
    name: "generic_packs_in_contravariant_position_3",
    fixture: "BuiltinsFixture",
    source: `
function f(foo: <B...>(B...) -> B...): () end
type T = <A...>(A...) -> A...
local t: T
f(t)
    `,
    expect: [{ errors: 0 }],
  },
  {
    name: "generic_packs_in_contravariant_position_4",
    fixture: "BuiltinsFixture",
    source: `
function f(foo: <A...>(A...) -> A...): () end
type T = <B..., C...>(B...) -> C...
local t: T
f(t)
    `,
    expect: [{ errors: 0 }],
  },
  {
    name: "generic_packs_in_contravariant_position_5",
    fixture: "BuiltinsFixture",
    source: `
function f(foo: (number) -> number): () end
type T = <A...>(A...) -> number
local t: T
f(t)
    `,
    expect: [{ errors: 0 }],
  },
  {
    name: "generic_packs_in_contravariant_position_6",
    fixture: "BuiltinsFixture",
    source: `
function f(foo: (...number) -> number): () end
type T = <A...>(A...) -> number
local t: T
f(t)
    `,
    expect: [{ errors: 0 }],
  },
  {
    name: "generic_packs_in_contravariant_position_7",
    fixture: "BuiltinsFixture",
    source: `
function f(foo: () -> ()): () end
type T = <A...>() -> A...
local t: T
f(t)
    `,
    expect: [{ errors: 0 }],
  },
  {
    name: "generic_packs_in_contravariant_position_8",
    fixture: "BuiltinsFixture",
    source: `
function f(foo: () -> ()): () end
type T = <A...>(A...) -> A...
local t: T
f(t)
    `,
    expect: [{ errors: 0 }],
  },
  {
    name: "nested_generic_packs",
    fixture: "BuiltinsFixture",
    source: `
type T = <A...>(A...) -> (<A...>(A...) -> ())
type U = (string) -> ((number) -> ())
local t: T
local u: U = t
    `,
    expect: [{ errors: 0 }],
  },
  {
    name: "ensure_that_invalid_generic_instantiations_error",
    fixture: "Fixture",
    source: `
        local func: <T>(T, (T) -> ()) -> () = nil :: any
        local foobar: (number) -> () = nil :: any
        func({}, foobar)
    `,
    expect: [{ errors: 1 }, { error: 0, code: "TypeMismatch" }],
  },
  {
    name: "ensure_that_invalid_generic_instantiations_error_1",
    fixture: "Fixture",
    ignoreMissingAnnotations: true,
    source: `
        --!strict

        function insert<T>(arr: {T}, value: T)
            return arr
        end

        local a: {number} = {}

        local b = insert(a, "five")
    `,
    expect: [{ errors: 1 }, { error: 0, code: "TypeMismatch" }],
  },
  {
    name: "xpcall_should_work_with_generics",
    fixture: "BuiltinsFixture",
    source: `
--!strict
local v: (number) -> (number) = nil :: any

local x = 3

xpcall(v, print, x)
    `,
    expect: [{ errors: 0 }],
  },
  {
    name: "gh1985_array_of_union_for_generic",
    fixture: "BuiltinsFixture",
    source: `
        local function clear<T>(arr: { T }) table.clear(arr) end
        local a: { true | false }
        -- This obviously shouldn't error, '{ true | false }' should fit '{ T }'
        -- TypeError: The generic type parameter Twas found to have invalid bounds. Its lower bounds were [true, false], and its upper bounds were [true].
        clear(a)
    `,
    expect: [{ errors: 0 }],
  },
  {
    name: "gh1985_array_of_union_for_generic_2",
    fixture: "BuiltinsFixture",
    source: `
        local function id<T>(arr: { T }): { T } return arr end
        local a: { true | false }
        local b = id(a)
    `,
    expect: [{ errors: 0 }],
  },
  {
    name: "table_isfrozen_and_clear_work_on_any_table",
    fixture: "BuiltinsFixture",
    source: `
        type Array<T> = { [number]: T }
        type Object = { [string]: any }

        return function(t: Object | Array<any>)
            if not table.isfrozen(t) then
                table.clear(t)
            end
        end
    `,
    expect: [{ errors: 0 }],
  },
  {
    name: "cli_179086_dont_ignore_explicit_variadics",
    fixture: "Fixture",
    source: `
        --!strict

        type Example<T...> = { Method: (T...) -> () }

        local function CreateExample<T...>(Method: (T...) -> ()): Example<T...>
            local self = {}
            self.Method = Method
            return self
        end

        local Object: Example<string> = CreateExample(function(a: string) end)

        Object.Method("Hello World!")
    `,
    expect: [{ errors: 0 }],
  },
  {
    name: "oss_2075_generic_packs_should_not_be_dropped",
    fixture: "BuiltinsFixture",
    source: `
        local function f<Return...>(callback: () -> Return...) end

        f(function()
            return 3
        end)

        local function g<Rest...>(callback: (x: string, Rest...) -> any) end
        g(error)

        type X<T...> = {
            value: () -> T...,
        }

        local function foo<T...>(x: X<T...>) end

        local function bar(x: X<string, number>)
            foo(x)
        end
    `,
    expect: [{ errors: 0 }],
  },
  {
    name: "variadic_generics_dont_leak",
    fixture: "Fixture",
    source: `
        local function makeApplier<A..., R...>(f: (A...) -> (R...))
            return function (... : A...): R...
                f(...)
            end
        end
        local function add(x: number, y: number): number return x + y end
        local f = makeApplier(add)
    `,
    expect: [{ type: "f", equals: "(number, number) -> number" }],
  },
  {
    name: "id_function_do_not_leak_generic",
    fixture: "Fixture",
    ignoreMissingAnnotations: true,
    source: `
        local function id<T>(t: T) return t end
        local function foo(x)
            id(x)
        end
    `,
    expect: [{ errors: 0 }, { type: "foo", equals: "(unknown) -> ()" }],
  },
  {
    name: "cli_185450_instantiate_generics_prior_to_pushing",
    fixture: "BuiltinsFixture",
    ignoreMissingAnnotations: true,
    source: `
        export type Parent = {
            Func1:<P...> (self: Parent, value: boolean, P...) -> (Parent?),
            Func2: (self: Parent, value: boolean) -> (Parent?),
        }

        export type Child = {
            Parent: Parent,
            Func: (self: Child) -> (Child?),
        }

        local Parent = {} :: Parent
        local Child = {} :: Child

        function Parent:Func1(value, ...)
            if value then return self else return nil end
        end

        function Parent:Func2(value)
            if value then return self else return nil end
        end

        function Child:Func()
            if math.random() > 0.5 then return self else return nil end
        end
    `,
    expect: [{ errors: 0 }],
  },
]);
