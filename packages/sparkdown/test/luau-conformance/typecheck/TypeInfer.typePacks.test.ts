import { NEW_SOLVER_GUARD_REASON, portUpstreamFile } from "./portedCases";

portUpstreamFile("TypeInfer.typePacks.test.cpp", [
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
      { type: "take_two", kind: "FunctionType", flattenedReturns: { length: 2, tail: false } },
      { type: "take_two", path: [{ result: 0 }], sameAs: { builtin: "number" } },
      { type: "take_two", path: [{ result: 1 }], sameAs: { builtin: "number" } },
    ],
  },
  {
    name: "empty_varargs_should_return_nil_when_not_in_tail_position",
    fixture: "Fixture",
    source: `
        local a, b = ..., 1
    `,
    expect: [{ errors: 0 }],
  },
  {
    name: "self_and_varargs_should_work",
    fixture: "Fixture",
    ignoreMissingAnnotations: true,
    source: `
        local t = {}
        function t:f(...) end
        t:f(1)
    `,
    expect: [{ errors: 0 }],
  },
  {
    name: "last_element_of_return_statement_can_itself_be_a_pack",
    fixture: "Fixture",
    ignoreMissingAnnotations: true,
    source: `
        function take_two()
            return 2, 2
        end

        function take_three()
            return 1, take_two()
        end
    `,
    expect: [
      { errors: 0 },
      { type: "take_three", kind: "FunctionType", flattenedReturns: { length: 3, tail: false } },
      { type: "take_three", path: [{ result: 0 }], sameAs: { builtin: "number" } },
      { type: "take_three", path: [{ result: 1 }], sameAs: { builtin: "number" } },
      { type: "take_three", path: [{ result: 2 }], sameAs: { builtin: "number" } },
    ],
  },
  {
    name: "higher_order_function",
    fixture: "Fixture",
    ignoreMissingAnnotations: true,
    source: `
        function apply(f, g, x)
            return f(g(x))
        end
    `,
    expect: [{ errors: 0 }, { type: "apply", equals: "<T, U..., V...>((V...) -> (U...), (T) -> (V...), T) -> (U...)" }],
  },
  {
    name: "return_type_should_be_empty_if_nothing_is_returned",
    fixture: "Fixture",
    source: `
        function f() end
        function g() return end
    `,
    expect: [
      { errors: 0 },
      { type: "f", kind: "FunctionType", flattenedReturns: { length: 0 } },
      { type: "g", kind: "FunctionType", flattenedReturns: { length: 0 } },
    ],
  },
  {
    name: "no_return_size_should_be_zero",
    fixture: "Fixture",
    ignoreMissingAnnotations: true,
    source: `
        function f(a:any) return a end
        function g() return end
        function h() end

        g(h())
        f(g(),h())
    `,
    expect: [
      { errors: 0 },
      { type: "f", kind: "FunctionType", flattenedReturns: { length: 1 } },
      { type: "g", kind: "FunctionType", flattenedReturns: { length: 0 } },
      { type: "h", kind: "FunctionType", flattenedReturns: { length: 0 } },
    ],
  },
  {
    name: "varargs_inference_through_multiple_scopes",
    fixture: "Fixture",
    ignoreMissingAnnotations: true,
    source: `
        local function f(...)
            do
                local a: string = ...
                local b: number = ...
            end
        end

        f("foo")
    `,
    expect: [{ errors: 0 }],
  },
  {
    name: "multiple_varargs_inference_are_not_confused",
    fixture: "Fixture",
    ignoreMissingAnnotations: true,
    source: `
        local function f(...)
            local a: string = ...

            return function(...)
                local b: number = ...
            end
        end

        f("foo", "bar")(1, 2)
    `,
    expect: [{ errors: 0 }],
  },
  {
    name: "parenthesized_varargs_returns_any",
    fixture: "Fixture",
    ignoreMissingAnnotations: true,
    source: `
        --!strict
        local value

        local function f(...)
            value = ...
        end
    `,
    expect: [{ errors: 0 }, { type: "value", equals: "any" }],
  },
  {
    name: "variadic_packs",
    fixture: "Fixture",
    globals: { foo: "(...number) -> number", bar: "(number, ...string) -> number" },
    source: `
        --!strict

        foo(1, 2, 3, "foo")
        bar(1, "foo", "bar", 3)
    `,
    expect: [
      { errors: 2 },
      { error: 0, code: "TypeMismatch", location: [3, 21, 3, 26] },
      { diagnosticType: [0, "wantedType"], sameAs: { builtin: "number" } },
      { diagnosticType: [0, "givenType"], sameAs: { builtin: "string" } },
      { error: 1, code: "TypeMismatch", location: [4, 29, 4, 30] },
      { diagnosticType: [1, "wantedType"], sameAs: { builtin: "string" } },
      { diagnosticType: [1, "givenType"], sameAs: { builtin: "number" } },
    ],
  },
  {
    name: "variadic_pack_syntax",
    fixture: "Fixture",
    source: `
        --!strict

        local function foo(...: number)
        end

        foo(1, 2, 3, 4, 5, 6)
    `,
    expect: [{ errors: 0 }, { type: "foo", equals: "(...number) -> ()" }],
  },
  {
    name: "type_pack_hidden_free_tail_infinite_growth",
    fixture: "Fixture",
    source: `
--!nonstrict
if _ then
    _[function(l0)end],l0 = _
elseif _ then
    return l0(nil)
elseif 1 / l0(nil) then
elseif _ then
    return #_,l0()
end
    `,
    expect: [{ errors: "some" }],
  },
  {
    name: "variadic_argument_tail",
    fixture: "Fixture",
    source: `
local _ = function():((...any)->(...any),()->())
    return function() end, function() end
end
for y in _() do
end
    `,
    expect: [{ errors: 0 }],
  },
  {
    name: "type_alias_type_packs",
    fixture: "Fixture",
    checks: [
      {
        source: `
type Packed<T...> = (T...) -> T...
local a: Packed<>
local b: Packed<number>
local c: Packed<string, number>
    `,
        expect: [
          { errors: 0 },
          { alias: "Packed", equals: "(T...) -> (T...)" },
          { type: "a", equals: "() -> ()" },
          { type: "b", equals: "(number) -> number" },
          { type: "c", equals: "(string, number) -> (string, number)" },
        ],
      },
      {
        source: `
-- (U..., T) cannot be parsed right now
type Packed<T, U...> = { f: (a: T, U...) -> (T, U...) }
local a: Packed<number>
local b: Packed<string, number>
local c: Packed<string, number, boolean>
    `,
        expect: [
          { errors: 0 },
          { alias: "Packed", equals: "Packed<T, U...>" },
          { alias: "Packed", equals: "{ f: (T, U...) -> (T, U...) }", options: { exhaustive: true } },
          { type: "a", kind: "TableType" },
          { type: "a", equals: "Packed<number>" },
          { type: "a", equals: "{ f: (number) -> number }", options: { exhaustive: true } },
          { type: "a", instantiatedTypeParameters: 1, instantiatedTypePackParameters: 1 },
          { type: "a", path: [{ instantiatedTypeParameter: 0 }], equals: "number", options: { exhaustive: true } },
          { type: "a", path: [{ instantiatedTypePackParameter: 0 }], equals: "()", options: { exhaustive: true } },
          { type: "b", kind: "TableType" },
          { type: "b", equals: "Packed<string, number>" },
          { type: "b", equals: "{ f: (string, number) -> (string, number) }", options: { exhaustive: true } },
          { type: "b", instantiatedTypeParameters: 1, instantiatedTypePackParameters: 1 },
          { type: "b", path: [{ instantiatedTypeParameter: 0 }], equals: "string", options: { exhaustive: true } },
          { type: "b", path: [{ instantiatedTypePackParameter: 0 }], equals: "number", options: { exhaustive: true } },
          { type: "c", kind: "TableType" },
          { type: "c", equals: "Packed<string, number, boolean>" },
          {
            type: "c",
            equals: "{ f: (string, number, boolean) -> (string, number, boolean) }",
            options: { exhaustive: true },
          },
          { type: "c", instantiatedTypeParameters: 1, instantiatedTypePackParameters: 1 },
          { type: "c", path: [{ instantiatedTypeParameter: 0 }], equals: "string", options: { exhaustive: true } },
          {
            type: "c",
            path: [{ instantiatedTypePackParameter: 0 }],
            equals: "number, boolean",
            options: { exhaustive: true },
          },
        ],
      },
    ],
  },
  {
    name: "type_alias_type_packs_import",
    fixture: "BuiltinsFixture",
    checks: [
      {
        module: "game/A",
        source: `
export type Packed<T, U...> = { a: T, b: (U...) -> () }
return {}
    `,
        expect: [{ errors: 0 }],
      },
      {
        source: `
local Import = require(game.A)
local a: Import.Packed<number>
local b: Import.Packed<string, number>
local c: Import.Packed<string, number, boolean>
local d: { a: typeof(c) }
    `,
        moduleSources: {
          "game/A": `
export type Packed<T, U...> = { a: T, b: (U...) -> () }
return {}
    `,
        },
        expect: [
          { errors: 0 },
          { importedAlias: ["Import", "Packed"], equals: "Packed<T, U...>" },
          { importedAlias: ["Import", "Packed"], equals: "{ a: T, b: (U...) -> () }", options: { exhaustive: true } },
          { type: "a", equals: "{ a: number, b: () -> () }", options: { exhaustive: true } },
          { type: "b", equals: "{ a: string, b: (number) -> () }", options: { exhaustive: true } },
          { type: "c", equals: "{ a: string, b: (number, boolean) -> () }", options: { exhaustive: true } },
          { type: "d", equals: "{ a: Packed<string, number, boolean> }" },
        ],
      },
    ],
  },
  {
    name: "type_pack_type_parameters",
    fixture: "BuiltinsFixture",
    source: `
local Import = require(game.A)
type Alias<S, T, R...> = Import.Packed<S, (T, R...)>
local a: Alias<string, number, boolean>

type B<X...> = Import.Packed<string, X...>
type C<X...> = Import.Packed<string, (number, X...)>
    `,
    moduleSources: {
      "game/A": `
export type Packed<T, U...> = { a: T, b: (U...) -> () }
return {}
    `,
    },
    expect: [
      { errors: 0 },
      { alias: "Alias", equals: "Alias<S, T, R...>" },
      { alias: "Alias", equals: "{ a: S, b: (T, R...) -> () }", options: { exhaustive: true } },
      { type: "a", equals: "{ a: string, b: (number, boolean) -> () }", options: { exhaustive: true } },
      { alias: "B", equals: "B<X...>" },
      { alias: "B", equals: "{ a: string, b: (X...) -> () }", options: { exhaustive: true } },
      { alias: "C", equals: "C<X...>" },
      { alias: "C", equals: "{ a: string, b: (number, X...) -> () }", options: { exhaustive: true } },
    ],
  },
  {
    name: "type_alias_type_packs_nested",
    fixture: "Fixture",
    source: `
type Packed1<T...> = (T...) -> (T...)
type Packed2<T...> = (Packed1<T...>, T...) -> (Packed1<T...>, T...)
type Packed3<T...> = (Packed2<T...>, T...) -> (Packed2<T...>, T...)
type Packed4<T...> = (Packed3<T...>, T...) -> (Packed3<T...>, T...)
    `,
    expect: [
      { errors: 0 },
      {
        alias: "Packed4",
        equals: "((((T...) -> (T...), T...) -> ((T...) -> (T...), T...), T...) -> (((T...) -> (T...), T...) -> ((T...) -> (T...), T...), T...), T...) -> ((((T...) -> (T...), T...) -> ((T...) -> (T...), T...), T...) -> (((T...) -> (T...), T...) -> ((T...) -> (T...), T...), T...), T...)",
      },
    ],
  },
  {
    name: "type_alias_type_pack_variadic",
    fixture: "Fixture",
    source: `
type X<T...> = (T...) -> (string, T...)

type D = X<...number>
type E = X<(number, ...string)>
    `,
    expect: [
      { errors: 0 },
      { alias: "D", equals: "(...number) -> (string, ...number)" },
      { alias: "E", equals: "(number, ...string) -> (string, number, ...string)" },
    ],
  },
  {
    name: "type_alias_type_pack_multi",
    fixture: "Fixture",
    source: `
type Y<T..., U...> = (T...) -> (U...)
type A<S...> = Y<S..., S...>
type B<S...> = Y<(number, ...string), S...>

type Z<T, U...> = (T) -> (U...)
type E<S...> = Z<number, S...>
type F<S...> = Z<number, (string, S...)>

type W<T, U..., V...> = (T, U...) -> (T, V...)
type H<S..., R...> = W<number, S..., R...>
type I<S..., R...> = W<number, (string, S...), R...>
    `,
    expect: [
      { errors: 0 },
      { alias: "A", equals: "(S...) -> (S...)" },
      { alias: "B", equals: "(number, ...string) -> (S...)" },
      { alias: "E", equals: "(number) -> (S...)" },
      { alias: "F", equals: "(number) -> (string, S...)" },
      { alias: "H", equals: "(number, S...) -> (number, R...)" },
      { alias: "I", equals: "(number, string, S...) -> (number, R...)" },
    ],
  },
  {
    name: "type_alias_type_pack_explicit",
    fixture: "Fixture",
    source: `
type X<T...> = (T...) -> (T...)

type A<S...> = X<(S...)>
type B = X<()>
type C = X<(number)>
type D = X<(number, string)>
type E = X<(...number)>
type F = X<(string, ...number)>
    `,
    expect: [
      { errors: 0 },
      { alias: "A", equals: "(S...) -> (S...)" },
      { alias: "B", equals: "() -> ()" },
      { alias: "C", equals: "(number) -> number" },
      { alias: "D", equals: "(number, string) -> (number, string)" },
      { alias: "E", equals: "(...number) -> (...number)" },
      { alias: "F", equals: "(string, ...number) -> (string, ...number)" },
    ],
  },
  {
    name: "type_alias_type_pack_explicit_multi",
    fixture: "Fixture",
    source: `
type Y<T..., U...> = (T...) -> (U...)

type A = Y<(number, string), (boolean)>
type B = Y<(), ()>
type C<S...> = Y<...string, (number, S...)>
type D<X...> = Y<X..., (number, string, X...)>
    `,
    expect: [
      { errors: 0 },
      { alias: "A", equals: "(number, string) -> boolean" },
      { alias: "B", equals: "() -> ()" },
      { alias: "C", equals: "(...string) -> (number, S...)" },
      { alias: "D", equals: "(X...) -> (number, string, X...)" },
    ],
  },
  {
    name: "type_alias_type_pack_explicit_multi_tostring",
    fixture: "Fixture",
    source: `
type Y<T..., U...> = { f: (T...) -> (U...) }

local a: Y<(number, string), (boolean)>
local b: Y<(), ()>
    `,
    expect: [
      { errors: 0 },
      { type: "a", equals: "Y<(number, string), (boolean)>" },
      { type: "b", equals: "Y<(), ()>" },
    ],
  },
  {
    name: "type_alias_backwards_compatible",
    fixture: "Fixture",
    source: `
        type X<T> = () -> T
        type Y<T, U> = (T) -> U

        type A = X<(number)>
        type B = Y<(number), (boolean)>
        type C = Y<(number), boolean>
    `,
    expect: [
      { errors: 0 },
      { alias: "A", equals: "() -> number" },
      { alias: "B", equals: "(number) -> boolean" },
      { alias: "C", equals: "(number) -> boolean" },
    ],
  },
  {
    name: "type_alias_type_packs_errors",
    fixture: "Fixture",
    checks: [
      {
        source: `
type Packed<T, U, V...> = (T, U) -> (V...)
local b: Packed<number>
    `,
        expect: [
          { errors: 1 },
          {
            error: 0,
            message: "Generic type 'Packed<T, U, V...>' expects at least 2 type arguments, but only 1 is specified",
          },
        ],
      },
      {
        source: `
type Packed<T, U> = (T, U) -> ()
type B<X...> = Packed<number, string, X...>
    `,
        expect: [
          { errors: 1 },
          { error: 0, message: "Generic type 'Packed<T, U>' expects 0 type pack arguments, but 1 is specified" },
        ],
      },
      {
        source: `
type Packed<T..., U...> = (T...) -> (U...)
type Other<S...> = Packed<S..., string>
    `,
        expect: [{ errors: 1 }, { error: 0, message: "Type parameters must come before type pack parameters" }],
      },
      {
        source: `
type Packed<T, U> = (T) -> U
type Other<S...> = Packed<number, S...>
    `,
        expect: [
          { errors: 1 },
          { error: 0, message: "Generic type 'Packed<T, U>' expects 2 type arguments, but only 1 is specified" },
        ],
      },
      {
        source: `
type Packed<T..., U...> = (T...) -> (U...)
type Other = Packed<>
    `,
        expect: [
          { errors: 1 },
          {
            error: 0,
            message: "Generic type 'Packed<T..., U...>' expects 2 type pack arguments, but none are specified",
          },
        ],
      },
      {
        source: `
type Packed<T..., U...> = (T...) -> (U...)
type Other = Packed<number, string>
    `,
        expect: [
          { errors: 1 },
          {
            error: 0,
            message: "Generic type 'Packed<T..., U...>' expects 2 type pack arguments, but only 1 is specified",
          },
        ],
      },
    ],
  },
  {
    name: "type_alias_instantiated_but_missing_parameter_list",
    fixture: "Fixture",
    source: `
type Packed<T...> = (T...) -> T...
local a: Packed
    `,
    expect: [
      { errors: 1 },
      { error: 0, message: "Generic type 'Packed<T...>' expects 1 type pack argument, but none are specified" },
    ],
  },
  {
    name: "type_alias_default_type_explicit",
    fixture: "Fixture",
    checks: [
      {
        source: `
type Y<T, U = string> = { a: T, b: U }

local a: Y<number, number> = { a = 2, b = 3 }
local b: Y<number> = { a = 2, b = "s" }
    `,
        expect: [{ errors: 0 }, { type: "a", equals: "Y<number, number>" }, { type: "b", equals: "Y<number, string>" }],
      },
      {
        source: `
type Y<T = string> = { a: T }

local a: Y<number> = { a = 2 }
local b: Y<> = { a = "s" }
local c: Y = { a = "s" }
    `,
        expect: [
          { errors: 0 },
          { type: "a", equals: "Y<number>" },
          { type: "b", equals: "Y<string>" },
          { type: "c", equals: "Y<string>" },
        ],
      },
    ],
  },
  {
    name: "type_alias_default_type_self",
    fixture: "Fixture",
    checks: [
      {
        source: `
type Y<T, U = T> = { a: T, b: U }

local a: Y<number> = { a = 2, b = 3 }
local b: Y<string> = { a = "h", b = "s" }
    `,
        expect: [{ errors: 0 }, { type: "a", equals: "Y<number, number>" }, { type: "b", equals: "Y<string, string>" }],
      },
      {
        source: `
type Y<T, U = (T, T) -> string> = { a: T, b: U }

local a: Y<number>
    `,
        expect: [{ errors: 0 }, { type: "a", equals: "Y<number, (number, number) -> string>" }],
      },
    ],
  },
  {
    name: "type_alias_default_type_chained",
    fixture: "Fixture",
    source: `
type Y<T, U = T, V = U> = { a: T, b: U, c: V }

local a: Y<number>
local b: Y<number, string>
    `,
    expect: [
      { errors: 0 },
      { type: "a", equals: "Y<number, number, number>" },
      { type: "b", equals: "Y<number, string, string>" },
    ],
  },
  {
    name: "type_alias_default_type_pack_explicit",
    fixture: "Fixture",
    source: `
type Y<T... = (string, number)> = { a: (T...) -> () }
local a: Y<>
    `,
    expect: [{ errors: 0 }, { type: "a", equals: "Y<string, number>" }],
  },
  {
    name: "type_alias_default_type_pack_self_ty",
    fixture: "Fixture",
    source: `
type Y<T, U... = ...T> = { a: T, b: (U...) -> T }

local a: Y<number>
    `,
    expect: [{ errors: 0 }, { type: "a", equals: "Y<number, ...number>" }],
  },
  {
    name: "type_alias_default_type_pack_self_tp",
    fixture: "Fixture",
    source: `
type Y<T..., U... = T...> = { a: (T...) -> U... }
local a: Y<number, string>
    `,
    expect: [{ errors: 0 }, { type: "a", equals: "Y<(number, string), (number, string)>" }],
  },
  {
    name: "type_alias_default_type_pack_self_chained_tp",
    fixture: "Fixture",
    source: `
type Y<T..., U... = T..., V... = U...> = { a: (T...) -> U..., b: (T...) -> V... }
local a: Y<number, string>
    `,
    expect: [{ errors: 0 }, { type: "a", equals: "Y<(number, string), (number, string), (number, string)>" }],
  },
  {
    name: "type_alias_default_mixed_self",
    fixture: "Fixture",
    source: `
type Y<T, U = T, V... = ...number, W... = (T, U, V...)> = { a: (T, U, V...) -> W... }
local a: Y<number>
local b: Y<number, string>
local c: Y<number, string, ...boolean>
local d: Y<number, string, ...boolean, ...() -> ()>
    `,
    expect: [
      { errors: 0 },
      { type: "a", equals: "Y<number, number, ...number, (number, number, ...number)>" },
      { type: "b", equals: "Y<number, string, ...number, (number, string, ...number)>" },
      { type: "c", equals: "Y<number, string, ...boolean, (number, string, ...boolean)>" },
      { type: "d", equals: "Y<number, string, ...boolean, ...() -> ()>" },
    ],
  },
  {
    name: "type_alias_default_type_errors",
    fixture: "Fixture",
    flags: { LuauStrictVisitInstantiatedType: true },
    checks: [
      {
        mode: "strict",
        source: `
            type Y<T = T> = { a: T }
            local a: Y = { a = 2 }
        `,
        expect: [{ errors: 1 }, { error: 0, message: "Unknown type 'T'" }],
      },
      {
        mode: "nonstrict",
        source: `
            type Y<T = T> = { a: T }
            local a: Y = { a = 2 }
        `,
        expect: [{ errors: 1 }, { error: 0, message: "Unknown type 'T'" }],
      },
    ],
  },
  {
    name: "type_alias_default_type_errors2",
    fixture: "Fixture",
    flags: { LuauStrictVisitInstantiatedType: true },
    checks: [
      {
        mode: "strict",
        source: `
            type Y<T... = T...> = { a: (T...) -> () }
            local a: Y<>
        `,
        expect: [{ errors: 1 }, { error: 0, message: "Unknown type 'T'" }],
      },
      {
        mode: "nonstrict",
        source: `
            type Y<T... = T...> = { a: (T...) -> () }
            local a: Y<>
        `,
        expect: [{ errors: 1 }, { error: 0, message: "Unknown type 'T'" }],
      },
    ],
  },
  {
    name: "type_alias_default_type_errors3",
    fixture: "Fixture",
    source: `
        type Y<T = string, U... = ...string> = { a: (T) -> U... }
        local a: Y<...number>
    `,
    expect: [{ errors: 1 }, { error: 0, message: "Type parameters must come before type pack parameters" }],
  },
  {
    name: "type_alias_default_type_errors4",
    fixture: "Fixture",
    source: `
        type Packed<T> = (T) -> T
        local a: Packed
    `,
    expect: [
      { errors: 1 },
      { error: 0, message: "Generic type 'Packed<T>' expects 1 type argument, but none are specified" },
    ],
  },
  {
    name: "type_alias_default_type_errors5",
    fixture: "Fixture",
    malformed: "the type parameter `V` has no default, after one that has",
    source: `
        type Y<T, U = T, V> = { a: T }
        local a: Y<number>
    `,
    expect: [{ errors: "some" }],
  },
  {
    name: "type_alias_default_type_errors6",
    fixture: "Fixture",
    malformed: "the type pack `V...` has no default, after one that has",
    source: `
        type Y<T..., U... = T..., V...> = { a: T }
        local a: Y<...number>
    `,
    expect: [{ errors: "some" }],
  },
  {
    name: "type_alias_default_export",
    fixture: "BuiltinsFixture",
    checks: [
      {
        module: "Module/Types",
        source: `
export type A<T, U = string> = { a: T, b: U }
export type B<T, U = T> = { a: T, b: U }
export type C<T, U = (T, T) -> string> = { a: T, b: U }
export type D<T, U = T, V = U> = { a: T, b: U, c: V }
export type E<T... = (string, number)> = { a: (T...) -> () }
export type F<T, U... = ...T> = { a: T, b: (U...) -> T }
export type G<T..., U... = ()> = { b: (U...) -> T... }
export type H<T... = ()> = { b: (T...) -> T... }
return {}
    `,
        expect: [{ errors: 0 }],
      },
      {
        module: "Module/Users",
        source: `
local Types = require(script.Parent.Types)

local a: Types.A<number>
local b: Types.B<number>
local c: Types.C<number>
local d: Types.D<number>
local e: Types.E<>
local eVoid: Types.E<()>
local f: Types.F<number>
local g: Types.G<...number>
local h: Types.H<>
    `,
        moduleSources: {
          "Module/Types": `
export type A<T, U = string> = { a: T, b: U }
export type B<T, U = T> = { a: T, b: U }
export type C<T, U = (T, T) -> string> = { a: T, b: U }
export type D<T, U = T, V = U> = { a: T, b: U, c: V }
export type E<T... = (string, number)> = { a: (T...) -> () }
export type F<T, U... = ...T> = { a: T, b: (U...) -> T }
export type G<T..., U... = ()> = { b: (U...) -> T... }
export type H<T... = ()> = { b: (T...) -> T... }
return {}
    `,
        },
        expect: [
          { errors: 0 },
          { type: "a", equals: "A<number, string>" },
          { type: "b", equals: "B<number, number>" },
          { type: "c", equals: "C<number, (number, number) -> string>" },
          { type: "d", equals: "D<number, number, number>" },
          { type: "e", equals: "E<string, number>" },
          { type: "eVoid", equals: "E<>" },
          { type: "f", equals: "F<number, ...number>" },
          { type: "g", equals: "G<...number, ()>" },
          { type: "h", equals: "H<>" },
        ],
      },
    ],
  },
  {
    name: "type_alias_default_type_skip_brackets",
    fixture: "Fixture",
    source: `
type Y<T... = ...string> = (T...) -> number
local a: Y
    `,
    expect: [{ errors: 0 }, { type: "a", equals: "(...string) -> number" }],
  },
  {
    name: "type_alias_defaults_confusing_types",
    fixture: "Fixture",
    source: `
type A<T, U = T, V... = ...any, W... = V...> = (T, V...) -> (U, W...)
type B = A<string, (number)>
type C = A<string, (number), (boolean)>
    `,
    expect: [
      { errors: 0 },
      { alias: "B", equals: "(string, ...any) -> (number, ...any)", options: { exhaustive: true } },
      { alias: "C", equals: "(string, boolean) -> (number, boolean)", options: { exhaustive: true } },
    ],
  },
  {
    name: "type_alias_defaults_recursive_type",
    fixture: "Fixture",
    source: `
type F<K = string, V = (K) -> ()> = (K) -> V
type R = { m: F<R> }
    `,
    expect: [
      { errors: 0 },
      { alias: "R", equals: "t1 where t1 = { m: (t1) -> (t1) -> () }", options: { exhaustive: true } },
    ],
  },
  {
    name: "pack_tail_unification_check",
    fixture: "Fixture",
    source: `
local a: () -> (number, ...string)
local b: () -> (number, ...boolean)
a = b
    `,
    expect: [
      { errors: 1 },
      {
        error: 0,
        message: "Expected this to be\n\t'() -> (number, ...string)'\nbut got\n\t'() -> (number, ...boolean)'; \nExpected the variadic return value to be `string`, but got `boolean`",
      },
    ],
  },
  {
    name: "function_return_count_mismatch_reports_expected_return_pack",
    fixture: "Fixture",
    source: `
local x: () -> number
local y: () -> (string, boolean) = x
    `,
    expect: [
      { errors: 1 },
      {
        error: 0,
        message: "Expected this to be\n\t'() -> (string, boolean)'\nbut got\n\t'() -> number'; \nExpected to return `(string, boolean)`, but got `number`",
      },
    ],
  },
  {
    name: "function_return_count_mismatch_through_union_reports_expected_return_pack",
    fixture: "Fixture",
    flags: { DebugLuauForceOldSolver: false, LuauNewTypePathErrorMessages: true },
    source: `
local x: ((number) -> number) | ((number) -> string)
local y: ((number) -> (boolean, boolean)) | ((number) -> (boolean, string)) = x
    `,
    expect: [
      { errors: 1 },
      { error: 0, messageExcludes: "Expected to return", messageContains: "is not a subtype of" },
    ],
  },
  {
    name: "function_return_count_mismatch_through_intersection_reports_expected_return_pack",
    fixture: "Fixture",
    flags: { DebugLuauForceOldSolver: false, LuauNewTypePathErrorMessages: true },
    source: `
local x: ((number) -> number) & ((number) -> string)
local y: ((number) -> (boolean, boolean)) & ((number) -> (boolean, string)) = x
    `,
    expect: [{ errors: 1 }, { error: 0, messageContains: "Expected to return" }],
  },
  {
    name: "nested_function_return_count_mismatch_preserves_the_function_context",
    fixture: "Fixture",
    source: `
local x: () -> (() -> number)
local y: () -> (() -> (string, boolean)) = x
    `,
    expect: [
      { errors: 1 },
      {
        error: 0,
        message: "Expected this to be\n\t'() -> () -> (string, boolean)'\nbut got\n\t'() -> () -> number'; \nExpected the 1st return value of the function returned by this function to be `string`, but the return type of the function returned by this function is `number`",
      },
    ],
  },
  {
    name: "unifying_vararg_pack_with_fixed_length_pack_produces_fixed_length_pack",
    fixture: "Fixture",
    skip: { disabledUpstream: true },
    source: `
        function a(x) return 1 end
        a(...)
    `,
    expect: [{ errors: 0 }],
  },
  {
    name: "dont_ice_if_a_TypePack_is_an_error",
    fixture: "Fixture",
    source: `
        --!strict
        function f(s)
            print(s)
            return f
        end

        f("foo")("bar")
    `,
    expect: [],
  },
  {
    name: "cyclic_type_packs",
    fixture: "Fixture",
    checks: [
      {
        source: `
--!nonstrict
_ += _(_,...)
repeat
_ += _(...)
until ... + _
`,
        expect: [],
      },
      {
        source: `
--!nonstrict
_ += _(_(...,...),_(...))
repeat
until _
`,
        expect: [],
      },
    ],
  },
  {
    name: "detect_cyclic_typepacks",
    fixture: "BuiltinsFixture",
    source: `
        type ( ... ) ( ) ;
        ( ... ) ( - - ... ) ( - ... )
        type = ( ... ) ;
        ( ... ) (  ) ( ... ) ;
        ( ... ) ""
    `,
    expect: [{ errors: "some" }],
  },
  {
    name: "detect_cyclic_typepacks2",
    fixture: "BuiltinsFixture",
    ignoreMissingAnnotations: true,
    source: `
        function _(l0:((typeof((pcall)))|((((t0)->())|(typeof(-67108864)))|(any)))|(any),...):(((typeof(0))|(any))|(any),typeof(-67108864),any)
            xpcall(_,_,_)
            _(_,_,_)
        end
    `,
    expect: [
      { errors: 2 },
      { error: 0, message: "Unknown type 't0'" },
      { error: 1, code: "FunctionExitsWithoutReturning" },
    ],
  },
  {
    name: "unify_variadic_tails_in_arguments",
    fixture: "Fixture",
    skip: { newSolver: NEW_SOLVER_GUARD_REASON },
    source: `
        function foo(...: string): number
            return 1
        end

        function bar(...: number): number
            return foo(...)
        end
    `,
    expect: [],
  },
  {
    name: "unify_variadic_tails_in_arguments_free",
    fixture: "Fixture",
    source: `
        function foo<T...>(...: T...): T...
            return ...
        end

        function bar(...: number): boolean
            return foo(...)
        end
    `,
    expect: [
      { errors: 1 },
      {
        error: 0,
        message: "Expected this to be 'boolean', but got '...number'; \nthe type pack's tail is `...number`, which is not a subtype of `boolean`",
      },
    ],
  },
  {
    name: "type_packs_with_tails_in_vararg_adjustment",
    fixture: "BuiltinsFixture",
    flags: { LuauInstantiateInSubtyping: true },
    source: `
        local function wrapReject<TArg, TResult>(fn: (self: any, ...TArg) -> ...TResult): (self: any, ...TArg) -> ...TResult
            return function(self, ...)
                local arguments = { ... }
                local ok, result = pcall(function()
                    return fn(self, table.unpack(arguments))
                end)
                return result
            end
        end
    `,
    expect: [{ errors: 0 }],
  },
  {
    name: "generalize_expectedTypes_with_proper_scope",
    fixture: "BuiltinsFixture",
    flags: { DebugLuauForceOldSolver: false, LuauInstantiateInSubtyping: true },
    source: `
        local function f<TResult>(fn: () -> ...TResult): () -> ...TResult
            return function()
            end
        end
    `,
    expect: [{ errors: 0 }],
  },
  {
    name: "fuzz_typepack_iter_follow",
    fixture: "Fixture",
    source: `
local _
local _ = _,_(),_(_)
    `,
    expect: [{ errors: "some" }],
  },
  {
    name: "fuzz_typepack_iter_follow_2",
    fixture: "BuiltinsFixture",
    ignoreMissingAnnotations: true,
    source: `
function test(name, searchTerm)
    local found = string.find(name:lower(), searchTerm:lower())
end
    `,
    expect: [{ errors: 0 }],
  },
  {
    name: "type_param_overflow",
    fixture: "Fixture",
    source: `
        type Two<T,U> = { a: T, b: U }
        local x: Two<number, string, number> = { a = 1, b = 'c' }
    `,
    expect: [{ errors: 1 }],
  },
]);
