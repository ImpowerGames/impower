import { NEW_SOLVER_GUARD_REASON, portUpstreamFile } from "./portedCases";

portUpstreamFile("TypeInfer.aliases.test.cpp", [
  {
    name: "basic_alias",
    fixture: "Fixture",
    source: `
        type T = number
        local x: T = 1
    `,
    expect: [{ errors: 0 }, { type: "x", equals: "number" }],
  },
  {
    name: "cyclic_function_type_in_type_alias",
    fixture: "Fixture",
    ignoreMissingAnnotations: true,
    source: `
        type F = () -> F?
        local function f()
            return f
        end

        local g: F = f
    `,
    expect: [{ errors: 0 }, { type: "g", equals: "t1 where t1 = () -> t1?" }],
  },
  {
    name: "names_are_ascribed",
    fixture: "Fixture",
    source: `
        type T = { x: number }
        local x: T
    `,
    expect: [{ errors: 0 }, { type: "x", equals: "T" }],
  },
  {
    name: "cannot_steal_hoisted_type_alias",
    fixture: "Fixture",
    source: `
        local x: T = "foo"
        type T = number
    `,
    expect: [
      { errors: 1 },
      { error: 0, code: "TypeMismatch", location: [1, 21, 1, 26], moduleMatchesCheck: true },
      { diagnosticType: [0, "wantedType"], sameAs: { builtin: "number" } },
      { diagnosticType: [0, "givenType"], sameAs: { builtin: "string" } },
    ],
  },
  {
    name: "mismatched_generic_type_param",
    fixture: "Fixture",
    flags: { LuauStrictVisitInstantiatedType: true },
    source: `
        type T<A> = (A...) -> ()
    `,
    expect: [
      { errors: 1 },
      { error: 0, message: "Generic type 'A' is used as a variadic type parameter; consider changing 'A' to 'A...' in the generic argument list" },
      { error: 0, location: [1, 21, 1, 25] },
    ],
  },
  {
    name: "mismatched_generic_pack_type_param",
    fixture: "Fixture",
    source: `
        type T<A...> = (A) -> ()
    `,
    expect: [
      { errors: 1 },
      { error: 0, message: "Variadic type parameter 'A...' is used as a regular generic type; consider changing 'A...' to 'A' in the generic argument list" },
      { error: 0, location: [1, 24, 1, 25] },
    ],
  },
  {
    name: "default_type_parameter",
    fixture: "Fixture",
    source: `
        type T<A = number, B = string> = { a: A, b: B }
        local x: T<string> = { a = "foo", b = "bar" }
    `,
    expect: [{ errors: 0 }, { type: "x", equals: "T<string, string>" }],
  },
  {
    name: "default_pack_parameter",
    fixture: "Fixture",
    source: `
        type T<A... = (number, string)> = { fn: (A...) -> () }
        local x: T
    `,
    expect: [{ errors: 0 }, { type: "x", equals: "T<number, string>" }],
  },
  {
    name: "saturate_to_first_type_pack",
    fixture: "Fixture",
    source: `
        type T<A, B, C...> = { fn: (A, B) -> C... }
        local x: T<string, number, string, boolean>
        local f = x.fn
    `,
    expect: [
      { errors: 0 },
      { type: "x", equals: "T<string, number, string, boolean>" },
      { type: "f", equals: "(string, number) -> (string, boolean)" },
    ],
  },
  {
    name: "cyclic_types_of_named_table_fields_do_not_expand_when_stringified",
    fixture: "Fixture",
    source: `
        --!strict
        type Node = { Parent: Node?; }

        function f(node: Node)
            node.Parent = 1
        end
    `,
    expect: [
      { errors: 1 },
      { error: 0, code: "TypeMismatch" },
      { error: 0, fields: { wantedType: "Node?" } },
      { diagnosticType: [0, "givenType"], sameAs: { builtin: "number" } },
    ],
  },
  {
    name: "mutually_recursive_aliases",
    fixture: "Fixture",
    source: `
        --!strict
        type T = { f: number, g: U }
        type U = { h: number, i: T? }
        local x: T = { f = 37, g = { h = 5, i = nil } }
        x.g.i = x
        local y: T = { f = 3, g = { h = 5, i = nil } }
        y.g.i = y
    `,
    expect: [{ errors: 0 }],
  },
  {
    name: "generic_aliases",
    fixture: "Fixture",
    source: `
        type T<a> = { v: a }
        local x: T<number> = { v = 123 }
        local y: T<string> = { v = "foo" }
        local bad: T<number> = { v = "foo" }
    `,
    expect: [
      { errors: 1 },
      { error: 0, location: [4, 37, 4, 42] },
      { error: 0, message: "Expected this to be 'number', but got 'string'" },
    ],
  },
  {
    name: "dependent_generic_aliases",
    fixture: "Fixture",
    source: `
        type T<a> = { v: a }
        type U<a> = { t: T<a> }
        local x: U<number> = { t = { v = 123 } }
        local bad: U<number> = { t = { v = "foo" } }
    `,
    expect: [
      { errors: 1 },
      { error: 0, location: [4, 43, 4, 48] },
      { error: 0, message: "Expected this to be 'number', but got 'string'" },
    ],
  },
  {
    name: "mutually_recursive_generic_aliases",
    fixture: "Fixture",
    source: `
        --!strict
        type T<a> = { f: a, g: U<a> }
        type U<a> = { h: a, i: T<a>? }
        local x: T<number> = { f = 37, g = { h = 5, i = nil } }
        x.g.i = x
        local y: T<string> = { f = "hi", g = { h = "lo", i = nil } }
        y.g.i = y
    `,
    expect: [{ errors: 0 }],
  },
  {
    name: "mutually_recursive_types_errors",
    fixture: "Fixture",
    retainFullTypeGraphs: false,
    source: `
        --!strict
        type T<a> = { f: a, g: U<a> }
        type U<b> = { h: b, i: T<b>? }
        local x: T<number> = { f = 37, g = { h = 5, i = nil } }
        x.g.i = x
        local y: T<string> = { f = "hi", g = { h = 5, i = nil } }
        y.g.i = y
    `,
    expect: [{ errors: "some" }, { everyError: { messageExcludes: "VALUELESS" } }],
  },
  {
    name: "use_table_name_and_generic_params_in_errors",
    fixture: "Fixture",
    source: `
        type Pair<T, U> = {first: T, second: U}
        local a: Pair<string, number>
        local b: Pair<string, string>

        a = b
    `,
    expect: [
      { errors: 1 },
      { error: 0, code: "TypeMismatch" },
      { error: 0, fields: { wantedType: "Pair<string, number>" } },
      { error: 0, fields: { givenType: "Pair<string, string>" } },
    ],
  },
  {
    name: "dont_stop_typechecking_after_reporting_duplicate_type_definition",
    fixture: "Fixture",
    source: `
        type A = number
        type A = string -- Redefinition of type 'A', previously defined at line 1
        local foo: string = 1 -- "Type 'number' could not be converted into 'string'"
    `,
    expect: [{ errors: 2 }],
  },
  {
    name: "stringify_type_alias_of_recursive_template_table_type",
    fixture: "Fixture",
    source: `
        type Table<T> = { a: T }
        type Wrapped = Table<Wrapped>
        local l: Wrapped = 2
        `,
    expect: [
      { errors: 1 },
      { error: 0, code: "TypeMismatch" },
      { error: 0, fields: { wantedType: "Wrapped" } },
      { diagnosticType: [0, "givenType"], sameAs: { builtin: "number" } },
    ],
  },
  {
    name: "stringify_type_alias_of_recursive_template_table_type2",
    fixture: "Fixture",
    source: `
        type Table<T> = { a: T }
        type Wrapped = (Table<Wrapped>) -> string
        local l: Wrapped = 2
    `,
    expect: [
      { errors: 1 },
      { error: 0, code: "TypeMismatch" },
      { error: 0, fields: { wantedType: "t1 where t1 = ({ a: t1 }) -> string" } },
      { diagnosticType: [0, "givenType"], sameAs: { builtin: "number" } },
    ],
  },
  {
    name: "cli_38393_recursive_intersection_oom",
    fixture: "Fixture",
    source: `
        function _(l0:(t0)&((t0)&(((t0)&((t0)->()))->(typeof(_),typeof(# _)))),l39,...):any
        end
        type t0<t0> = ((typeof(_))&((t0)&(((typeof(_))&(t0))->typeof(_))),{n163:any,})->(any,typeof(_))
        _(_)
    `,
    expect: [],
  },
  {
    name: "type_alias_fwd_declaration_is_precise",
    fixture: "Fixture",
    source: `
        local foo: Id<number> = 1
        type Id<T> = T
    `,
    expect: [{ errors: 0 }],
  },
  {
    name: "corecursive_types_generic",
    fixture: "Fixture",
    ignoreMissingAnnotations: true,
    source: `
        type A<T> = {v:T, b:B<T>}
        type B<T> = {v:T, a:A<T>}

        function f(a: A<number>)
            return a
        end
    `,
    expect: [
      { decoratedSource: `
        type A<T> = {v:T, b:B<T>}
        type B<T> = {v:T, a:A<T>}

        function f(a: A<number>): A<number>
            return a
        end
    ` },
      { errors: 0 },
    ],
  },
  {
    name: "corecursive_function_types",
    fixture: "Fixture",
    source: `
        type A = () -> (number, B)
        type B = () -> (string, A)
    `,
    expect: [
      { errors: 0 },
      { alias: "A", equals: "t1 where t1 = () -> (number, () -> (string, t1))" },
      { alias: "B", equals: "t1 where t1 = () -> (string, () -> (number, t1))" },
    ],
  },
  {
    name: "generic_param_remap",
    fixture: "Fixture",
    source: `
        -- An example of a forwarded use of a type that has different type arguments than parameters
        type A<T,U> = {t:T, u:U, next:A<U,T>?}
        local aa:A<number,string> = { t = 5, u = 'hi', next = { t = 'lo', u = 8 } }
        local bb = aa
    `,
    expect: [
      { decoratedSource: `

        type A<T,U> = {t:T, u:U, next:A<U,T>?}
        local aa:A<number,string> = { t = 5, u = 'hi', next = { t = 'lo', u = 8 } }
        local bb:A<number,string>=aa
    ` },
      { errors: "some" },
    ],
  },
  {
    name: "export_type_and_type_alias_are_duplicates",
    fixture: "Fixture",
    source: `
        export type Foo = number
        type Foo = number
    `,
    expect: [
      { errors: 1 },
      { error: 0, code: "DuplicateTypeDefinition" },
      { error: 0, fields: { name: "Foo" } },
    ],
  },
  {
    name: "reported_location_is_correct_when_type_alias_are_duplicates",
    fixture: "Fixture",
    source: `
        type A = string
        type B = number
        type C = string
        type B = number
    `,
    expect: [
      { errors: 1 },
      { error: 0, code: "DuplicateTypeDefinition" },
      { error: 0, fields: { name: "B" } },
      { error: 0, fieldLocations: { previousLocation: { present: true, line: 2 } } },
    ],
  },
  {
    name: "stringify_optional_parameterized_alias",
    fixture: "Fixture",
    source: `
        type Node<T> = { value: T, child: Node<T>? }

        local function visitor<T>(node: Node<T>?)
            local a: Node<T>

            if node then
                a = node.child -- Observe the output of the error message.
            end
        end
    `,
    expect: [
      { errors: 1 },
      { error: 0, code: "TypeMismatch" },
      { error: 0, fields: { givenType: "Node<T>?" } },
      { error: 0, fields: { wantedType: "Node<T>" } },
    ],
  },
  {
    name: "general_require_multi_assign",
    fixture: "BuiltinsFixture",
    module: "workspace/C",
    moduleSources: {
      "workspace/A": `
        export type myvec2 = {x: number, y: number}
        return {}
    `,
      "workspace/B": `
        export type myvec3 = {x: number, y: number, z: number}
        return {}
    `,
    },
    source: `
        local Foo, Bar = require(workspace.A), require(workspace.B)

        local a: Foo.myvec2
        local b: Bar.myvec3
    `,
    expect: [
      { errors: 0 },
      { type: "a", module: "workspace/C", kind: "TableType", properties: 2 },
      { type: "b", module: "workspace/C", kind: "TableType", properties: 3 },
    ],
  },
  {
    name: "type_alias_import_mutation",
    fixture: "BuiltinsFixture",
    source: `type t10<x> = typeof(table)`,
    expect: [
      { errors: 0 },
      { global: "table", equals: "typeof(table)", kind: "TableType", instantiatedTypeParameters: 0 },
    ],
  },
  {
    name: "type_alias_local_mutation",
    fixture: "Fixture",
    skip: { newSolver: NEW_SOLVER_GUARD_REASON },
    source: `
        type Cool = { a: number, b: string }
        local c: Cool = { a = 1, b = "s" }
        type NotCool<x> = Cool
    `,
    expect: [],
  },
  {
    name: "type_alias_local_rename",
    fixture: "Fixture",
    skip: { newSolver: NEW_SOLVER_GUARD_REASON },
    source: `
type Cool = { a: number, b: string }
type NotCool = Cool
local c: Cool = { a = 1, b = "s" }
local d: NotCool = { a = 1, b = "s" }
`,
    expect: [],
  },
  {
    name: "type_alias_local_synthetic_mutation",
    fixture: "Fixture",
    source: `
local c = { a = 1, b = "s" }
type Cool = typeof(c)
`,
    expect: [
      { errors: 0 },
      { type: "c" },
      { type: "c", kind: "TableType" },
      { type: "c", name: "Cool" },
    ],
  },
  {
    name: "type_alias_of_an_imported_recursive_type",
    fixture: "BuiltinsFixture",
    shareFixture: true,
    checks: [
      {
        module: "game/A",
        source: `
export type X = { a: number, b: X? }
return {}
    `,
        expect: [{ errors: 0 }],
      },
      {
        source: `
local Import = require(game.A)
type X = Import.X
    `,
        expect: [
          { errors: 0 },
          { importedAlias: ["Import", "X"] },
          { alias: "X" },
          { importedAlias: ["Import", "X"], sameAs: { alias: "X" } },
        ],
      },
    ],
  },
  {
    name: "type_alias_of_an_imported_recursive_generic_type",
    fixture: "BuiltinsFixture",
    shareFixture: true,
    checks: [
      {
        module: "game/A",
        source: `
        export type X<T, U> = { a: T, b: U, C: X<T, U>? }
        return {}
    `,
        expect: [{ errors: 0 }],
      },
      {
        source: `
        local Import = require(game.A)
        type X<T, U> = Import.X<T, U>
    `,
        expect: [
          { errors: 0 },
          { importedAlias: ["Import", "X"] },
          { alias: "X" },
          { importedAlias: ["Import", "X"], printedSameAs: { alias: "X" }, options: { exhaustive: true } },
        ],
      },
      {
        source: `
        local Import = require(game.A)
        type X<T, U> = Import.X<U, T>
    `,
        expect: [
          { errors: 0 },
          { importedAlias: ["Import", "X"], equals: "t1 where t1 = { C: t1?, a: T, b: U }", options: { exhaustive: true } },
          { alias: "X", equals: "t1 where t1 = { C: t1?, a: U, b: T }", options: { exhaustive: true } },
        ],
      },
    ],
  },
  {
    name: "module_export_free_type_leak",
    fixture: "Fixture",
    ignoreMissingAnnotations: true,
    source: `
function get()
    return function(obj) return true end
end

export type f = typeof(get())
    `,
    expect: [{ errors: 0 }],
  },
  {
    name: "module_export_wrapped_free_type_leak",
    fixture: "Fixture",
    ignoreMissingAnnotations: true,
    source: `
function get()
    return {a = 1, b = function(obj) return true end}
end

export type f = typeof(get())
    `,
    expect: [{ errors: 0 }],
  },
  {
    name: "mutually_recursive_types_restriction_ok",
    fixture: "Fixture",
    source: `
        type Tree<T> = { data: T, children: Forest<T> }
        type Forest<T> = {Tree<T>}
    `,
    expect: [{ errors: 0 }],
  },
  {
    name: "mutually_recursive_types_restriction_not_ok_1",
    fixture: "Fixture",
    source: `
        -- OK because forwarded types are used with their parameters.
        type Tree<T> = { data: T, children: Forest<T> }
        type Forest<T> = {Tree<{T}>}
    `,
    expect: [{ errors: "some" }],
  },
  {
    name: "mutually_recursive_types_restriction_not_ok_2",
    fixture: "Fixture",
    source: `
        -- Not OK because forwarded types are used with different types than their parameters.
        type Forest<T> = {Tree<{T}>}
        type Tree<T> = { data: T, children: Forest<T> }
    `,
    expect: [{ errors: "some" }],
  },
  {
    name: "mutually_recursive_types_swapsies_ok",
    fixture: "Fixture",
    source: `
        type Tree1<T,U> = { data: T, children: {Tree2<U,T>} }
        type Tree2<U,T> = { data: U, children: {Tree1<T,U>} }
    `,
    expect: [{ errors: 0 }],
  },
  {
    name: "mutually_recursive_types_swapsies_not_ok",
    fixture: "Fixture",
    source: `
        type Tree1<T,U> = { data: T, children: {Tree2<U,T>} }
        type Tree2<T,U> = { data: U, children: {Tree1<T,U>} }
    `,
    expect: [{ errors: "some" }],
  },
  {
    name: "free_variables_from_typeof_in_aliases",
    fixture: "Fixture",
    ignoreMissingAnnotations: true,
    source: `
        function f(x) return x[1] end
        -- x has type X? for a free type variable X
        local x = f ({})
        type ContainsFree<a> = { this: a, that: typeof(x) }
        type ContainsContainsFree = { that: ContainsFree<number> }
    `,
    expect: [{ errors: 0 }],
  },
  {
    name: "non_recursive_aliases_that_reuse_a_generic_name",
    fixture: "Fixture",
    source: `
        type Array<T> = { [number]: T }
        type Tuple<T, V> = Array<T | V>

        local p: Tuple<number, string>
    `,
    expect: [
      { errors: 0 },
      { type: "p", equals: "{number | string}", options: { exhaustive: true } },
    ],
  },
  {
    name: "do_not_quantify_unresolved_aliases",
    fixture: "BuiltinsFixture",
    ignoreMissingAnnotations: true,
    source: `
        --!strict

        local KeyPool = {}

        local function newkey(pool: KeyPool, index)
            return {}
        end

        function newKeyPool()
            local pool = {
                available = {} :: {Key},
            }

            return setmetatable(pool, KeyPool)
        end

        export type KeyPool = typeof(newKeyPool())
        export type Key = typeof(newkey(newKeyPool(), 1))
    `,
    expect: [{ errors: 0 }],
  },
  {
    name: "generic_typevars_are_not_considered_to_escape_their_scope_if_they_are_reused_in_multiple_aliases",
    fixture: "Fixture",
    source: `
        type Array<T> = {T}
        type Exclude<T, V> = T
    `,
    expect: [{ errors: 0 }],
  },
  {
    name: "forward_declared_alias_is_not_clobbered_by_prior_unification_with_any",
    fixture: "Fixture",
    ignoreMissingAnnotations: true,
    source: `
        local function x()
            local y: FutureType = {}::any
            return 1
        end
        type FutureType = { foo: typeof(x()) }
        local d: FutureType = { smth = true } -- missing error, 'd' is resolved to 'any'
    `,
    expect: [
      { type: "d", equals: "{ foo: number }", options: { exhaustive: true } },
      { errors: 1 },
    ],
  },
  {
    name: "recursive_types_restriction_ok",
    fixture: "Fixture",
    source: `
        type Tree<T> = { data: T, children: {Tree<T>} }
    `,
    expect: [{ errors: 0 }],
  },
  {
    name: "recursive_types_restriction_not_ok",
    fixture: "Fixture",
    source: `
        -- this would be an infinite type if we allowed it
        type Tree<T> = { data: T, children: {Tree<{T}>} }
    `,
    expect: [{ errors: "some" }],
  },
  {
    name: "report_shadowed_aliases",
    fixture: "Fixture",
    skip: { newSolver: NEW_SOLVER_GUARD_REASON },
    source: `
        type MyString = string
        type string = number
    `,
    expect: [],
  },
  {
    name: "it_is_ok_to_shadow_user_defined_alias",
    fixture: "Fixture",
    source: `
        type T = number

        do
            type T = string
        end
    `,
    expect: [{ errors: 0 }],
  },
  {
    name: "cannot_create_cyclic_type_with_unknown_module",
    fixture: "Fixture",
    source: `
        type AAA = B.AAA
    `,
    expect: [{ errors: 1 }, { error: 0, message: "Unknown type 'B.AAA'" }],
  },
  {
    name: "type_alias_locations",
    fixture: "Fixture",
    source: `
        type T = number

        do
            type T = string
            type X = boolean
        end
    `,
    expect: [
      { scopes: { minimum: 1, aliases: [{ scope: 0, name: "T", location: [1, 13, 1, 14] }, { scopeAt: [4, 0], name: "T", location: [4, 17, 4, 18] }, { scopeAt: [4, 0], name: "X", location: [5, 17, 5, 18] }] } },
    ],
  },
  {
    name: "dont_lose_track_of_PendingExpansionTypes_after_substitution",
    fixture: "BuiltinsFixture",
    module: "game/React/React/ReactHooks",
    moduleSources: {
      "game/ReactCurrentDispatcher": `
        export type BasicStateAction<S> = ((S) -> S) | S
        export type Dispatch<A> = (A) -> ()

        export type Dispatcher = {
            useState: <S>(initialState: (() -> S) | S) -> (S, Dispatch<BasicStateAction<S>>),
        }

        return {}
    `,
    },
    source: `
        local RCD = require(script.Parent.Parent.Parent.ReactCurrentDispatcher)

        local function resolveDispatcher(): RCD.Dispatcher
            return (nil :: any) :: RCD.Dispatcher
        end

        function useState<S>(
            initialState: (() -> S) | S
        ): (S, RCD.Dispatch<RCD.BasicStateAction<S>>)
            local dispatcher = resolveDispatcher()
            return dispatcher.useState(initialState)
        end
    `,
    expect: [{ errors: 0 }],
  },
  {
    name: "another_thing_from_roact",
    fixture: "Fixture",
    source: `
        type Map<K, V> = { [K]: V }
        type Set<T> = { [T]: boolean }

        type FiberRoot = {
            pingCache: Map<Wakeable, (Set<any> | Map<Wakeable, Set<any>>)> | nil,
        }

        type Wakeable = {
            andThen: (self: Wakeable) -> nil | Wakeable,
        }

        local function attachPingListener(root: FiberRoot, wakeable: Wakeable, lanes: number)
            local pingCache: Map<Wakeable, (Set<any> | Map<Wakeable, Set<any>>)> | nil = root.pingCache
        end
    `,
    expect: [{ errors: 0 }],
  },
  {
    name: "alias_expands_to_bare_reference_to_imported_type",
    fixture: "BuiltinsFixture",
    module: "game/B",
    moduleSources: {
      "game/A": `
        --!strict
        export type Object = {[string]: any}
        return {}
    `,
    },
    source: `
        local A = require(script.Parent.A)

        type Object = A.Object
        type ReadOnly<T> = T

        local function f(): ReadOnly<Object>
            return nil :: any
        end
    `,
    expect: [{ errors: 0 }],
  },
  {
    name: "table_types_record_the_property_locations",
    fixture: "Fixture",
    source: `
        type Table = {
            create: () -> ()
        }

        local x: Table
    `,
    expect: [
      { errors: 0 },
      { alias: "Table", kind: "TableType", hasProperty: ["create"], propertyLocations: { create: { location: null, typeLocation: [2, 12, 2, 18] } } },
    ],
  },
  {
    name: "typeof_is_not_a_valid_alias_name",
    fixture: "Fixture",
    source: `
        type typeof = number
    `,
    expect: [
      { errors: 1 },
      { error: 0, message: "typeof cannot be used as an identifier for a type function or alias" },
    ],
  },
  {
    name: "fuzzer_bug_doesnt_crash",
    fixture: "Fixture",
    source: `
type t0 = (t0<t0...>)
`,
    expect: [{ errors: "some" }],
  },
  {
    name: "recursive_type_alias_warns",
    fixture: "Fixture",
    source: `
type Foo<T> = Foo<T>
`,
    expect: [{ errors: 1 }, { error: 0, code: "OccursCheckFailed" }],
  },
  {
    name: "recursive_type_alias_bad_pack_use_warns",
    fixture: "Fixture",
    flags: { LuauStrictVisitInstantiatedType: true },
    source: `
type Foo<T> = Foo<T...>
`,
    expect: [
      { errors: 4 },
      { anyError: "GenericError" },
      { error: 3, message: "Generic type 'Foo<T>' expects 1 type argument, but none are specified" },
      { error: 0, code: "OccursCheckFailed" },
      { error: 1, code: "SwappedGenericTypeParameter" },
      { error: 1, fields: { name: "T" } },
    ],
  },
  {
    name: "corecursive_aliases",
    fixture: "Fixture",
    source: `
type Foo<T> = Bar<T>
type Bar<T> = Foo<T>
`,
    expect: [{ errors: 1 }, { error: 0, code: "OccursCheckFailed" }],
  },
  {
    name: "should_also_occurs_check",
    fixture: "Fixture",
    source: `
type Foo<T> = Foo<T> | string
`,
    expect: [{ errors: 1 }, { error: 0, code: "OccursCheckFailed" }],
  },
  {
    name: "type_alias_adds_reduce_constraint_for_type_function",
    fixture: "BuiltinsFixture",
    source: `
    type plus<T> = add<number, T>

    local sum: plus<number> = 10
    `,
    expect: [{ errors: 0 }],
  },
  {
    name: "bound_type_in_alias_segfault",
    fixture: "Fixture",
    source: `
        --!nonstrict
        type Map<T, V> = {[K]: V}
        function foo:bar(): Config<any, any> end
        type Config<TSource, TContext> = Map<TSource, TContext> & { fields: FieldConfigMap<any, any>}
        export type FieldConfig<TSource, TContext, TArgs> = {[string]: any}
        export type FieldConfigMap<TSource, TContext> = Map<string, FieldConfig<TSource, TContext>>
    `,
    expect: [{ errors: 2 }],
  },
  {
    name: "gh1632_no_infinite_recursion_in_normalization",
    fixture: "BuiltinsFixture",
    source: `
        type Node<T> = {
            value: T,
            next: Node<T>?,
            -- remove \`prev\`, solves issue
            prev: Node<T>?,
        };

        type List<T> = {
            head: Node<T>?
        }

        local function IsFront(list: List<any>, nodeB: Node<any>)
            -- remove if statement below, solves issue
            if (list.head == nodeB) then
            end
        end
    `,
    expect: [{ errors: 0 }],
  },
  {
    name: "exported_alias_location_is_accessible_on_module",
    fixture: "Fixture",
    source: `
        export type Value = string
    `,
    expect: [{ errors: 0 }, { exportedAlias: "Value", definitionLocation: [1, 8, 1, 34] }],
  },
  {
    name: "exported_type_function_location_is_accessible_on_module",
    fixture: "Fixture",
    source: `
        export type function Apply()
        end
    `,
    expect: [{ errors: 0 }, { exportedAlias: "Apply", definitionLocation: [1, 8, 2, 11] }],
  },
  {
    name: "fuzzer_cursed_type_aliases",
    fixture: "Fixture",
    source: `
        export type t1<t0...> = t4<t0...>
        export type t4<t2, t0...> = t4<t0...>
    `,
    expect: [{ errors: "some" }],
  },
  {
    name: "type_alias_dont_crash_on_bad_name",
    fixture: "Fixture",
    source: `
        type typeof = typeof(nil :: any)
    `,
    expect: [{ errors: 1 }, { error: 0, code: "ReservedIdentifier" }],
  },
  {
    name: "type_alias_dont_crash_on_duplicate_with_typeof",
    fixture: "Fixture",
    source: `
        type A = typeof(nil :: any)
        type A = typeof(nil :: any)
    `,
    expect: [{ errors: 1 }, { error: 0, code: "DuplicateTypeDefinition" }],
  },
  {
    name: "fuzzer_more_cursed_aliases",
    fixture: "Fixture",
    source: `
export type t138 = t0<t138>
export type t0<t0,t10,t10,t109> = t0
    `,
    expect: [{ errors: "some" }],
  },
  {
    name: "evaluating_generic_default_type_shouldnt_ice",
    fixture: "Fixture",
    source: `
local A = {}
type B<T = typeof(A)> = unknown
`,
    expect: [{ errors: 0 }],
  },
  {
    name: "evaluating_generic_default_type_pack_shouldnt_ice",
    fixture: "Fixture",
    source: `
local A = {}
type B<T... = ...typeof(A)> = unknown
`,
    expect: [{ errors: 0 }],
  },
  {
    name: "evaluating_generic_default_type_for_symbol_before_definition_is_an_error",
    fixture: "Fixture",
    source: `
type B<T = typeof(A)> = unknown
local A = {}
`,
    expect: [{ errors: 1 }, { anyError: "UnknownSymbol" }],
  },
  {
    name: "evaluating_generic_default_type_pack_for_symbol_before_definition_is_an_error",
    fixture: "Fixture",
    source: `
type B<T... = ...typeof(A)> = unknown
local A = {}
`,
    expect: [{ errors: 1 }, { anyError: "UnknownSymbol" }],
  },
  {
    name: "dont_allow_redefining_builtin_types",
    fixture: "BuiltinsFixture",
    flags: { LuauDisallowRedefiningBuiltinTypes: true },
    source: `
        type number = string
    `,
    expect: [{ errors: 1 }, { anyError: "DuplicateTypeDefinition" }],
  },
  {
    name: "only_report_single_error_for_missing_generics_1",
    fixture: "Fixture",
    source: `
        type t0<A> = {[t0]: t0<A>}
    `,
    expect: [{ errors: 1 }, { error: 0, code: "IncorrectGenericParameterCount" }],
  },
  {
    name: "only_report_single_error_for_missing_generics_2",
    fixture: "Fixture",
    source: `
        type Tree<A> = { [string]: Tree }
    `,
    expect: [{ errors: 1 }, { error: 0, code: "IncorrectGenericParameterCount" }],
  },
  {
    name: "cyclic_type_alias_through_generic_does_not_assert",
    fixture: "Fixture",
    source: `
        type A = B
        type B = { x: C<any> }
        type C<T> = A
    `,
    expect: [{ errors: 1 }, { error: 0, code: "RecursiveRestraintViolation" }],
  },
  {
    name: "unpack_doesnt_emplace_typeof_type",
    fixture: "BuiltinsFixture",
    source: `
        local Obj = {}

        local function g(): number
            return 42
        end

        local val: typeof(Obj.Foo.Bar) = g()

        Obj.Foo = {}
        Obj.Foo.Bar = 42
    `,
    expect: [{ errors: 0 }],
  },
  {
    name: "unused_type_arguments",
    fixture: "BuiltinsFixture",
    flags: { LuauInstantiationCheckArguments: true },
    source: `
        type Foo<T> = {}
        export type Export<T> = {Foo<Foo<T>>}
    `,
    expect: [{ errors: 0 }],
  },
  {
    name: "type_argument_duplicate_pending_expansions",
    fixture: "BuiltinsFixture",
    flags: { LuauInstantiationCheckArguments: true, LuauInstantiationCheckArgumentsDedup: true },
    source: `
type Sym<Kind = string> = { text: Kind }
type Data<T, U> = { [number]: T, separators: { Sym<U> } }
type MT<T, U> = { __iter: (Data<T, U>) -> (({ [number]: T }, number?) -> (number?, T), { T }) }
type Combined<T, U> = setmetatable<Data<T, U>, MT<T, U>>

type Instantiate0 = { typeArguments: Combined<Pack1 | Pack2 | Pack3 | Pack4, ","> }
type Instantiate1 = { typeArguments: Combined<Pack1 | Pack2 | Pack3 | Pack4, ","> }
type Instantiate2 = { typeArguments: Combined<Pack1 | Pack2 | Pack3 | Pack4, ","> }
type Instantiate3 = { typeArguments: Combined<Pack1 | Pack2 | Pack3 | Pack4, ","> }
type Instantiate4 = { typeArguments: Combined<Pack1 | Pack2 | Pack3 | Pack4, ","> }
type Instantiate5 = { typeArguments: Combined<Pack1 | Pack2 | Pack3 | Pack4, ","> }
type Instantiate6 = { typeArguments: Combined<Pack1 | Pack2 | Pack3 | Pack4, ","> }
type Instantiate7 = { typeArguments: Combined<Pack1 | Pack2 | Pack3 | Pack4, ","> }
type Instantiate8 = { typeArguments: Combined<Pack1 | Pack2 | Pack3 | Pack4, ","> }
type Instantiate9 = { typeArguments: Combined<Pack1 | Pack2 | Pack3 | Pack4, ","> }

type Pack1a = { a: Sym<"a">, b: Sym<"b">, c: Sym<"c">, d: Sym<"d">, e: Sym<"e">, f: Sym<"e"> }
type Pack1b = { a: Sym<"a">, b: Sym<"b">, c: Sym<"c">, d: Sym<"d">, e: Sym<"e">, f: Sym<"e"> }
type Pack1c = { a: Sym<"a">, b: Sym<"b">, c: Sym<"c">, d: Sym<"d">, e: Sym<"e">, f: Sym<"e"> }
type Pack1d = { a: Sym<"a">, b: Sym<"b">, c: Sym<"c">, d: Sym<"d">, e: Sym<"e">, f: Sym<"e"> }
type Pack1e = { a: Sym<"a">, b: Sym<"b">, c: Sym<"c">, d: Sym<"d">, e: Sym<"e">, f: Sym<"e"> }
type Pack1 = Pack1a | Pack1b | Pack1c | Pack1d | Pack1e

type Pack2a = { a: Sym<"a">, b: Sym<"b">, c: Sym<"c">, d: Sym<"d">, e: Sym<"e">, f: Sym<"e"> }
type Pack2b = { a: Sym<"a">, b: Sym<"b">, c: Sym<"c">, d: Sym<"d">, e: Sym<"e">, f: Sym<"e"> }
type Pack2c = { a: Sym<"a">, b: Sym<"b">, c: Sym<"c">, d: Sym<"d">, e: Sym<"e">, f: Sym<"e"> }
type Pack2d = { a: Sym<"a">, b: Sym<"b">, c: Sym<"c">, d: Sym<"d">, e: Sym<"e">, f: Sym<"e"> }
type Pack2e = { a: Sym<"a">, b: Sym<"b">, c: Sym<"c">, d: Sym<"d">, e: Sym<"e">, f: Sym<"e"> }
type Pack2 = Pack2a | Pack2b | Pack2c | Pack2d | Pack2e

type Pack3a = { a: Sym<"a">, b: Sym<"b">, c: Sym<"c">, d: Sym<"d">, e: Sym<"e">, f: Sym<"e"> }
type Pack3b = { a: Sym<"a">, b: Sym<"b">, c: Sym<"c">, d: Sym<"d">, e: Sym<"e">, f: Sym<"e"> }
type Pack3c = { a: Sym<"a">, b: Sym<"b">, c: Sym<"c">, d: Sym<"d">, e: Sym<"e">, f: Sym<"e"> }
type Pack3d = { a: Sym<"a">, b: Sym<"b">, c: Sym<"c">, d: Sym<"d">, e: Sym<"e">, f: Sym<"e"> }
type Pack3e = { a: Sym<"a">, b: Sym<"b">, c: Sym<"c">, d: Sym<"d">, e: Sym<"e">, f: Sym<"e"> }
type Pack3 = Pack3a | Pack3b | Pack3c | Pack3d | Pack3e

type Pack4a = { a: Sym<"a">, b: Sym<"b">, c: Sym<"c">, d: Sym<"d">, e: Sym<"e">, f: Sym<"e"> }
type Pack4b = { a: Sym<"a">, b: Sym<"b">, c: Sym<"c">, d: Sym<"d">, e: Sym<"e">, f: Sym<"e"> }
type Pack4c = { a: Sym<"a">, b: Sym<"b">, c: Sym<"c">, d: Sym<"d">, e: Sym<"e">, f: Sym<"e"> }
type Pack4d = { a: Sym<"a">, b: Sym<"b">, c: Sym<"c">, d: Sym<"d">, e: Sym<"e">, f: Sym<"e"> }
type Pack4e = { a: Sym<"a">, b: Sym<"b">, c: Sym<"c">, d: Sym<"d">, e: Sym<"e">, f: Sym<"e"> }
type Pack4 = Pack4a | Pack4b | Pack4c | Pack4d | Pack4e
    `,
    expect: [{ errors: 0 }],
  },
  {
    name: "blocked_type_alias_do_not_leak_generic_arguments",
    fixture: "BuiltinsFixture",
    flags: { LuauBlockingTypeAliasExpansion: true },
    source: `
type Alias<Generic> = typeof(getmetatable(... :: Generic))

type Value = { x: number, y: number }
type Meta = setmetatable<Value, { __len : (Value) -> number }>

local foo: Alias<Meta>

local x: number = foo.__len({ x = 1, y = 2})

return foo
    `,
    expect: [{ errors: 0 }],
  },
]);
