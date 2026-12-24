import { portUpstreamFile } from "./portedCases";

portUpstreamFile("TypeInfer.modules.test.cpp", [
  {
    name: "dcr_require_basic",
    fixture: "BuiltinsFixture",
    shareFixture: true,
    checks: [
      {
        module: "game/A",
        source: `
        --!strict
        return {
            a = 1,
        }
    `,
        expect: [{ errors: 0 }],
      },
      {
        module: "game/B",
        source: `
        --!strict
        local A = require(game.A)

        local b = A.a
    `,
        expect: [{ errors: 0 }, { type: "b", module: "game/B" }, { type: "b", module: "game/B", equals: "number" }],
      },
    ],
  },
  {
    name: "require",
    fixture: "BuiltinsFixture",
    shareFixture: true,
    checks: [
      {
        module: "game/A",
        source: `
        local function hooty(x: number): string
            return "Hi there!"
        end

        return {hooty=hooty}
    `,
        expect: [{ errors: 0 }],
      },
      {
        module: "game/B",
        source: `
            local Hooty = require(game.A)

            local h = 4
            local i = Hooty.hooty(h)
        `,
        expect: [
          { errors: 0 },
          { type: "i", module: "game/B", equals: "string" },
          { type: "h", module: "game/B", equals: "number" },
        ],
      },
    ],
  },
  {
    name: "require_types",
    fixture: "BuiltinsFixture",
    module: "workspace/B",
    moduleSources: {
      "workspace/A": `
        export type Point = {x: number, y: number}

        return {}
    `,
    },
    source: `
        local Hooty = require(workspace.A)

        local h: Hooty.Point
    `,
    expect: [{ errors: 0 }, { type: "h", module: "workspace/B", kind: "TableType" }],
  },
  {
    name: "require_a_variadic_function",
    fixture: "BuiltinsFixture",
    module: "game/B",
    moduleSources: {
      "game/A": `
        local T = {}
        function T.f(...) end
        return T
    `,
    },
    source: `
        local A = require(game.A)
        local f = A.f
    `,
    expect: [
      { type: "f", module: "game/B", kind: "FunctionType" },
      { type: "f", module: "game/B", flattenedArguments: { length: 0, tail: true, tailKind: "VariadicTypePack" } },
    ],
  },
  {
    name: "cross_module_table_freeze",
    fixture: "BuiltinsFixture",
    shareFixture: true,
    checks: [
      {
        module: "game/A",
        source: `
        --!strict
        return {
            a = 1,
        }
    `,
        expect: [{ errors: 0 }],
      },
      {
        module: "game/B",
        source: `
        --!strict
        return table.freeze(require(game.A))
    `,
        expect: [
          { errors: 0 },
          { moduleReturn: true, module: "game/A", equals: "{ a: number }" },
          { moduleReturn: true, module: "game/B", equals: "{ read a: number }" },
        ],
      },
    ],
  },
  {
    name: "type_error_of_unknown_qualified_type",
    fixture: "Fixture",
    source: `
        local p: SomeModule.DoesNotExist
    `,
    expect: [
      { errors: 1 },
      { error: 0, code: "UnknownSymbol", location: [1, 17, 1, 40], fields: { name: "SomeModule.DoesNotExist" } },
    ],
  },
  {
    name: "require_module_that_does_not_export",
    fixture: "BuiltinsFixture",
    shareFixture: true,
    checks: [
      {
        module: "game/Workspace/A",
        source: `
    `,
        expect: [{ errors: 0 }],
      },
      {
        module: "game/Workspace/B",
        source: `
        local Hooty = require(script.Parent.A)
    `,
        expect: [
          { errors: 1 },
          { error: 0, code: "IllegalRequire" },
          { type: "Hooty", module: "game/Workspace/B", equals: "*error-type*" },
        ],
      },
    ],
  },
  {
    name: "warn_if_you_try_to_require_a_non_modulescript",
    fixture: "BuiltinsFixture",
    module: "Modules/B",
    moduleSources: {
      "Modules/A": ``,
    },
    sourceTypes: { "Modules/A": "script" },
    source: `
        local M = require(script.Parent.A)
    `,
    expect: [{ errors: 1 }, { error: 0, code: "IllegalRequire" }],
  },
  {
    name: "general_require_call_expression",
    fixture: "BuiltinsFixture",
    module: "game/B",
    moduleSources: {
      "game/A": `
--!strict
return { def = 4 }
    `,
    },
    source: `
--!strict
local tbl = { abc = require(game.A) }
local a : string = ""
a = tbl.abc.def
    `,
    expect: [{ errors: 1 }, { error: 0, message: "Expected this to be 'string', but got 'number'" }],
  },
  {
    name: "general_require_type_mismatch",
    fixture: "BuiltinsFixture",
    module: "game/B",
    moduleSources: {
      "game/A": `
return { def = 4 }
    `,
    },
    source: `
local tbl: string = require(game.A)
    `,
    expect: [{ errors: 1 }, { error: 0, message: "Expected this to be 'string', but got '{ def: number }'" }],
  },
  {
    name: "bound_free_table_export_is_ok",
    fixture: "Fixture",
    ignoreMissingAnnotations: true,
    source: `
local n = {}
function n:Clone() end

local m = {}

function m.a(x)
    x:Clone()
end

function m.b()
    m.a(n)
end

return m
`,
    expect: [{ errors: 0 }],
  },
  {
    name: "custom_require_global",
    fixture: "BuiltinsFixture",
    source: `
--!nonstrict
require = function(a) end

local crash = require(game.A)
    `,
    expect: [{ errors: 0 }],
  },
  {
    name: "require_failed_module",
    fixture: "BuiltinsFixture",
    shareFixture: true,
    checks: [
      {
        module: "game/A",
        source: `
return unfortunately()
    `,
        expect: [{ errors: "some" }],
      },
      {
        source: `
local ModuleA = require(game.A)
    `,
        expect: [{ errors: 0 }, { type: "ModuleA", equals: "*error-type*" }],
      },
    ],
  },
  {
    name: "do_not_modify_imported_types",
    fixture: "BuiltinsFixture",
    module: "game/B",
    moduleSources: {
      "game/A": `
export type Type = { unrelated: boolean }
return {}
    `,
    },
    source: `
local types = require(game.A)
type Type = types.Type
local x: Type = {}
function x:Destroy(): () end
    `,
    expect: [{ errors: 2 }],
  },
  {
    name: "do_not_modify_imported_types_2",
    fixture: "BuiltinsFixture",
    module: "game/B",
    moduleSources: {
      "game/A": `
export type Type = { x: { a: number } }
return {}
    `,
    },
    source: `
local types = require(game.A)
type Type = types.Type
local x: Type = { x = { a = 2 } }
type Rename = typeof(x.x)
    `,
    expect: [{ errors: 0 }],
  },
  {
    name: "do_not_modify_imported_types_3",
    fixture: "BuiltinsFixture",
    module: "game/B",
    moduleSources: {
      "game/A": `
local y = setmetatable({}, {})
export type Type = { x: typeof(y) }
return { x = y }
    `,
    },
    source: `
local types = require(game.A)
type Type = types.Type
local x: Type = types
type Rename = typeof(x.x)
    `,
    expect: [{ errors: 0 }],
  },
  {
    name: "do_not_modify_imported_types_4",
    fixture: "BuiltinsFixture",
    moduleSources: {
      "game/A": `
export type Array<T> = {T}
local arrayops = {}
function arrayops.foo(x: Array<any>) end
return arrayops
    `,
    },
    source: `
local arrayops = require(game.A)

local tbl = {}
tbl.a = 2
function tbl:foo(b: number, c: number)
    -- introduce BoundType to imported type
    arrayops.foo(self._regions)
end
-- this alias decreases function type level and causes a demotion of its type
type Table = typeof(tbl)
`,
    expect: [{ errors: 0 }],
  },
  {
    name: "do_not_modify_imported_types_5",
    fixture: "BuiltinsFixture",
    moduleSources: {
      "game/A": `
export type Type = {x: number, y: number}
local arrayops = {}
function arrayops.foo(x: Type) end
return arrayops
    `,
    },
    source: `
local arrayops = require(game.A)

local tbl = {}
tbl.a = 2
function tbl:foo(b: number, c: number)
    -- introduce boundTo TableType to imported type
    self.x.a = 2
    arrayops.foo(self.x)
end
-- this alias decreases function type level and causes a demotion of its type
type Table = typeof(tbl)
`,
    expect: [{ errors: 0 }],
  },
  {
    name: "module_type_conflict",
    fixture: "BuiltinsFixture",
    module: "game/C",
    moduleSources: {
      "game/A": `
export type T = { x: number }
return {}
    `,
      "game/B": `
export type T = { x: string }
return {}
    `,
    },
    source: `
local A = require(game.A)
local B = require(game.B)
local a: A.T = { x = 2 }
local b: B.T = a
    `,
    expect: [
      { errors: 1 },
      {
        error: 0,
        message: "Expected this to be 'T' from 'game/B', but got 'T' from 'game/A'; \nExpected property `x` to be exactly `string`, but got `number`",
      },
    ],
  },
  {
    name: "module_type_conflict_instantiated",
    fixture: "BuiltinsFixture",
    module: "game/D",
    moduleSources: {
      "game/A": `
export type Wrap<T> = { x: T }
return {}
    `,
      "game/B": `
local A = require(game.A)
export type T = A.Wrap<number>
return {}
    `,
      "game/C": `
local A = require(game.A)
export type T = A.Wrap<string>
return {}
    `,
    },
    source: `
local A = require(game.B)
local B = require(game.C)
local a: A.T = { x = 2 }
local b: B.T = a
    `,
    expect: [
      { errors: 1 },
      {
        error: 0,
        message: "Expected this to be 'T' from 'game/C', but got 'T' from 'game/B'; \nExpected property `x` to be exactly `string`, but got `number`",
      },
    ],
  },
  {
    name: "constrained_anyification_clone_immutable_types",
    fixture: "BuiltinsFixture",
    module: "game/B",
    moduleSources: {
      "game/A": `
return function(...) end
    `,
    },
    source: `
local l0 = require(game.A)
return l0
    `,
    expect: [{ errors: 0 }],
  },
  {
    name: "fuzz_anyify_variadic_return_must_follow",
    fixture: "BuiltinsFixture",
    source: `
return unpack(l0[_])
    `,
    expect: [{ errors: "some" }],
  },
  {
    name: "check_imported_module_names",
    fixture: "BuiltinsFixture",
    moduleSources: {
      "game/A": `
return function(...) end
    `,
      "game/B": `
local l0 = require(game.A)
return l0
    `,
    },
    source: `
local l0 = require(game.B)
if true then
    local l1 = require(game.A)
end
return l0
    `,
    expect: [
      { errors: 0 },
      { scopes: { count: 4, importedModules: [{ scope: 0, name: "l0", module: "game/B" }, { scope: 3, name: "l1", module: "game/A" }] } },
    ],
  },
  {
    name: "ensure_scope_is_nullptr_after_shallow_copy",
    fixture: "BuiltinsFixture",
    flags: { DebugLuauForceOldSolver: false },
    retainFullTypeGraphs: false,
    moduleSources: {
      "game/A": `
-- Roughly taken from ReactTypes.lua
type CoreBinding<T> = {}
type BindingMap = {}
export type Binding<T> = CoreBinding<T> & BindingMap

return {}
    `,
    },
    source: `
local Types = require(game.A)
type Binding<T> = Types.Binding<T>
    `,
    expect: [{ errors: 0 }],
  },
  {
    name: "ensure_free_variables_are_generialized_across_function_boundaries",
    fixture: "BuiltinsFixture",
    flags: { DebugLuauForceOldSolver: false },
    moduleSources: {
      "game/A": `
-- Roughly taken from react-shallow-renderer
function createUpdater(renderer)
    local updater = {
        _renderer = renderer,
    }

    function updater.enqueueForceUpdate(publicInstance, callback, _callerName)
        updater._renderer.render(
            updater._renderer,
            updater._renderer._element,
            updater._renderer._context
        )
    end

    function updater.enqueueReplaceState(
        publicInstance,
        completeState,
        callback,
        _callerName
    )
        updater._renderer.render(
            updater._renderer,
            updater._renderer._element,
            updater._renderer._context
        )
    end

    function updater.enqueueSetState(publicInstance, partialState, callback, _callerName)
        local currentState = updater._renderer._newState or publicInstance.state
        updater._renderer.render(
            updater._renderer,
            updater._renderer._element,
            updater._renderer._context
        )
    end

    return updater
end

local ReactShallowRenderer = {}

function ReactShallowRenderer:_reset()
    self._updater = createUpdater(self)
end

return ReactShallowRenderer
    `,
    },
    ignoreMissingAnnotations: true,
    source: `
local ReactShallowRenderer = require(game.A);
    `,
    expect: [{ errors: 0 }],
  },
  {
    name: "untitled_segfault_number_13",
    fixture: "BuiltinsFixture",
    flags: { DebugLuauForceOldSolver: false },
    moduleSources: {
      "game/A": `
        -- minimized from roblox-requests/http/src/response.lua
        local Response = {}
        Response.__index = Response
        function Response.new(content_type)
            -- creates response object from original request and roblox http response
            local self = setmetatable({}, Response)
            self.content_type = content_type
            return self
        end

        function Response:xml(ignore_content_type)
            if ignore_content_type or self.content_type:find("+xml") or self.content_type:find("/xml") then
            else
            end
        end

        ---------------

        return Response
    `,
    },
    ignoreMissingAnnotations: true,
    source: `
        local _ = require(game.A);
    `,
    expect: [{ errors: 0 }],
  },
  {
    name: "spooky_blocked_type_laundered_by_bound_type",
    fixture: "BuiltinsFixture",
    flags: { DebugLuauForceOldSolver: false },
    moduleSources: {
      "game/A": `
        local Cache = {}

        Cache.settings = {}

        Cache.data = {}

        function Cache.should_cache(url)
            url = url:split("?")[1]

            for key, _ in pairs(Cache.settings) do
                if url:match('') then
                    return key
                end
            end

            return ""
        end

        function Cache.is_cached(url, req_id)
            -- check local server cache first

            local setting_key = Cache.should_cache(url)
            local settings = Cache.settings[setting_key]

            if not setting_key then
                return false
            end

            if Cache.data[req_id] ~= nil then
                return true
            end

            if Cache.settings[setting_key].cache_globally then
                return false
            else
                return true
            end
        end

        function Cache.get_expire(url)
            local setting_key = Cache.should_cache(url)
            return Cache.settings[setting_key].expires or math.huge
        end

        return Cache
    `,
    },
    ignoreMissingAnnotations: true,
    source: `
        local _ = require(game.A);
    `,
    expect: [{ errors: 0 }],
  },
  {
    name: "leaky_generics",
    fixture: "BuiltinsFixture",
    flags: { DebugLuauForceOldSolver: false },
    ignoreMissingAnnotations: true,
    source: `
        local Cache = {}

        Cache.settings = {}

        function Cache.should_cache(url)
            for key, _ in pairs(Cache.settings) do
                return key
            end

            return ""
        end

        function Cache.is_cached(url)
            local setting_key = Cache.should_cache(url)
            local settings = Cache.settings[setting_key]

            return settings
        end

        return Cache
    `,
    expect: [{ errors: 0 }, { typeAt: [13, 23], equals: "(unknown) -> unknown" }],
  },
  {
    name: "cycles_dont_make_everything_any",
    fixture: "BuiltinsFixture",
    module: "game/A",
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
    expect: [{ moduleReturn: true, module: "game/B", equals: "module" }],
  },
  {
    name: "cross_module_function_mutation",
    fixture: "BuiltinsFixture",
    flags: { DebugLuauForceOldSolver: false },
    module: "game/B",
    moduleSources: {
      "game/A": `
function test2(a: number, b: string)
    return 1
end

return test2
    `,
    },
    ignoreMissingAnnotations: true,
    source: `
function wrapper<A...>(f: (A...) -> number, ...: A...)
end

local test2 = require(game.A)

return wrapper(test2, 1, "")
    `,
    expect: [{ errors: 0 }],
  },
  {
    name: "internal_types_are_scrubbed_from_module",
    fixture: "BuiltinsFixture",
    flags: { DebugLuauForceOldSolver: false, DebugLuauMagicTypes: true },
    module: "game/A",
    source: `
return function(): _luau_blocked_type return nil :: any end
    `,
    expect: [
      { errors: 2 },
      { error: 0, code: "ConstraintSolvingIncompleteError" },
      { error: 1, code: "InternalError" },
      { moduleReturn: true, module: "game/A", equals: "(...any) -> *error-type*" },
    ],
  },
  {
    name: "internal_type_errors_are_only_reported_once",
    fixture: "BuiltinsFixture",
    flags: { DebugLuauForceOldSolver: false, DebugLuauMagicTypes: true, LuauRemovePrimitiveTypeConstraintAndSubtypingUnifier: true },
    module: "game/A",
    source: `
return function(): { X: _luau_blocked_type, Y: _luau_blocked_type } return nil :: any end
    `,
    expect: [
      { errors: 2 },
      { error: 0, code: "ConstraintSolvingIncompleteError" },
      { error: 1, code: "InternalError" },
      { moduleReturn: true, module: "game/A", equals: "(...any) -> { X: *error-type*, Y: *error-type* }" },
    ],
  },
  {
    name: "scrub_unsealed_tables",
    fixture: "BuiltinsFixture",
    flags: { DebugLuauForceOldSolver: false, LuauRemovePrimitiveTypeConstraintAndSubtypingUnifier: true },
    limits: { LuauSolverConstraintLimit: 5 },
    module: "game/B",
    moduleSources: {
      "game/A": `
        type Array<T> = {T}
        type Hello = Array<Array<Array<Array<Array<Array<Array<Array<Array<Array<number>>>>>>>>>>
        local X = {}
        X.foo = 42
        X.bar = ""
        return X
    `,
    },
    source: `
        local x = require(game.A)
        x.lmao = 42
        return {}
    `,
    expect: [
      { anyError: "CodeTooComplex" },
      { anyError: "ConstraintSolvingIncompleteError" },
      { anyError: "CannotExtendTable" },
    ],
  },
  {
    name: "invalid_local_alias_shouldnt_shadow_imported_type",
    fixture: "BuiltinsFixture",
    module: "game/B",
    moduleSources: {
      "game/A": `
        export type bad<T> = {T}
        return {}
    `,
    },
    source: `
        local a_mod = require(game.A)
        type bad<T> = {bad<{T}>}
        type fine<T> = a_mod.bad<T>
        local f: fine<number>
    `,
    expect: [
      { errors: 1 },
      { error: 0, code: "RecursiveRestraintViolation" },
      { type: "f", module: "game/B" },
      { type: "f", module: "game/B", equals: "fine<number>" },
    ],
  },
  {
    name: "invalid_alias_should_export_as_error_type",
    fixture: "BuiltinsFixture",
    module: "game/B",
    moduleSources: {
      "game/A": `
        export type bad<T> = {bad<{T}>}
        return {}
    `,
    },
    source: `
        local a_mod = require(game.A)
        local f: a_mod.bad<number>
    `,
    expect: [
      { errors: 1 },
      { error: 0, code: "RecursiveRestraintViolation" },
      { type: "f", module: "game/B" },
      { type: "f", module: "game/B", equals: "bad<number>" },
    ],
  },
  {
    name: "cli_194463_modify_bounds_of_visited_generic_regression",
    fixture: "BuiltinsFixture",
    flags: { LuauRemovePrimitiveTypeConstraintAndSubtypingUnifier: true },
    module: "game/Main",
    moduleSources: {
      "game/Container": `
        local Container = {}

        export type Container<K, V> = {[K]: V} & typeof(Container)

        Container.__index = function<K, V>(self: Container<K, V>, index: any)
            if rawget(Container, index) then
            end
            error(("Invalid index %q."):format(tostring(index)), 2)
        end


        function Container.new<K, V>(initialValues: {[K]: V}?): Container<K, V>
            local self: Container<K, V> = setmetatable({}, Container) :: any
            if initialValues then
                for key, value in initialValues do
                    rawset(self, key, value)
                end
            end
            return self :: any
        end

        function Container.Set<K, V>(self: Container<K, V>, key: K, value: V)
            rawset(self, key, value)
        end

        return Container
    `,
    },
    source: `
        local Container = require(game.Container)
        local states: Container.Container<any, any> = Container.new(nil :: any)
        return {}
    `,
    expect: [{ errors: 0 }],
  },
  {
    name: "exported_module_basic",
    fixture: "BuiltinsFixture",
    flags: { LuauExportValueSyntax: true, DebugLuauForceOldSolver: false, LuauExportValueTypecheck: true },
    shareFixture: true,
    checks: [
      {
        module: "game/A",
        unparsed: { divergence: "No `export local`, `export const` or `export function`" },
        source: `
        --!strict
        export local version = "1.0.0"
        export const name = "test module"
        export local count = 41

        count += 1
    `,
        expect: [{ errors: 0 }],
      },
      {
        module: "game/B",
        source: `
        --!strict
        local A = require(game.A)

        local version = A.version
        local name = A.name
        local count = A.count
    `,
        expect: [
          { errors: 0 },
          { type: "count", module: "game/B", equals: "number" },
          { type: "version", module: "game/B", equals: "string" },
          { type: "name", module: "game/B", equals: "string" },
        ],
      },
    ],
  },
  {
    name: "exported_module_initializer_type_packs",
    fixture: "BuiltinsFixture",
    flags: { LuauExportValueSyntax: true, DebugLuauForceOldSolver: false, LuauExportValueTypecheck: true, LuauExportTypecheckTypepacks: true },
    module: "game/A",
    unparsed: { divergence: "No `export local`, `export const` or `export function`" },
    source: `
        --!strict

        local function makeValues(): ({ value: number }, string)
            return {value = 42}, "unused"
        end

        export const constDirect = makeValues()
        export local localDirect = makeValues()
        local indirect = makeValues()
        export const constAlias = indirect
        export local localAlias = indirect
    `,
    expect: [
      { errors: 0 },
      { type: "constDirect", module: "game/A", equals: "{ value: number }" },
      { type: "localDirect", module: "game/A", equals: "{ value: number }" },
      { moduleReturn: true, module: "game/A", path: [{ result: 0 }] },
      {
        moduleReturn: true,
        module: "game/A",
        path: [{ result: 0 }],
        equals: "{ read constAlias: { value: number }, read constDirect: { value: number }, read localAlias: { value: number }, read localDirect: { value: number } }",
      },
    ],
  },
  {
    name: "exported_module_initializer_type_packs_multi",
    fixture: "BuiltinsFixture",
    flags: { LuauExportValueSyntax: true, DebugLuauForceOldSolver: false, LuauExportValueTypecheck: true, LuauExportTypecheckTypepacks: true },
    module: "game/A",
    unparsed: { divergence: "No `export local`, `export const` or `export function`" },
    source: `
        --!strict

        local function makeValues(): ({ value: number }, string)
            return {value = 42}, "unused"
        end

        export const const1, const2, const3 = makeValues(), makeValues(), makeValues()
    `,
    expect: [
      { errors: 0 },
      { type: "const1", module: "game/A", equals: "{ value: number }" },
      { type: "const2", module: "game/A", equals: "{ value: number }" },
      { type: "const3", module: "game/A", equals: "{ value: number }" },
      { moduleReturn: true, module: "game/A", path: [{ result: 0 }] },
      {
        moduleReturn: true,
        module: "game/A",
        path: [{ result: 0 }],
        equals: "{ read const1: { value: number }, read const2: { value: number }, read const3: { value: number } }",
      },
    ],
  },
  {
    name: "exported_module_mutual_recursive_functions",
    fixture: "BuiltinsFixture",
    flags: { LuauExportValueSyntax: true, DebugLuauForceOldSolver: false, LuauExportValueTypecheck: true },
    shareFixture: true,
    checks: [
      {
        module: "game/A",
        ignoreMissingAnnotations: true,
        unparsed: { divergence: "No `export local`, `export const` or `export function`" },
        source: `
        --!strict
        export local a, b

        function a()
            return b() + 1
        end

        function b()
            return 42
        end
    `,
        expect: [{ errors: 0 }],
      },
      {
        module: "game/B",
        ignoreMissingAnnotations: true,
        source: `
        --!strict
        local A = require(game.A)

        local a = A.a
        local b = A.b
    `,
        expect: [
          { errors: 0 },
          { type: "a", module: "game/B", equals: "(...any) -> number" },
          { type: "b", module: "game/B", equals: "(...any) -> number" },
        ],
      },
    ],
  },
  {
    name: "exported_module_unassigned_local_stays_nil",
    fixture: "BuiltinsFixture",
    flags: { LuauExportValueSyntax: true, DebugLuauForceOldSolver: false, LuauExportValueTypecheck: true },
    shareFixture: true,
    checks: [
      {
        module: "game/A",
        unparsed: { divergence: "No `export local`, `export const` or `export function`" },
        source: `
        --!strict
        export local a
        export local b = function() return 1 end
        b = nil
    `,
        expect: [{ errors: 0 }],
      },
      {
        module: "game/B",
        source: `
        --!strict
        local A = require(game.A)

        local a = A.a
        local b = A.b
    `,
        expect: [
          { errors: 0 },
          { type: "a", module: "game/B", equals: "nil" },
          { type: "b", module: "game/B", equals: "nil" },
        ],
      },
    ],
  },
  {
    name: "returned_module_unassigned_local_stays_nil",
    fixture: "BuiltinsFixture",
    flags: { LuauExportValueSyntax: true, DebugLuauForceOldSolver: false, LuauExportValueTypecheck: true },
    shareFixture: true,
    checks: [
      {
        module: "game/A",
        source: `
        --!strict
        local a = nil
        local b = function() return 1 end
        b = nil
        return {a = a, b = b}
    `,
        expect: [{ errors: 0 }],
      },
      {
        module: "game/B",
        source: `
        --!strict
        local A = require(game.A)

        local a = A.a
        local b = A.b
    `,
        expect: [
          { errors: 0 },
          { type: "a", module: "game/B", equals: "nil" },
          { type: "b", module: "game/B", equals: "nil" },
        ],
      },
    ],
  },
  {
    name: "exported_module_function",
    fixture: "BuiltinsFixture",
    flags: { LuauExportValueSyntax: true, DebugLuauForceOldSolver: false, LuauExportValueTypecheck: true },
    shareFixture: true,
    checks: [
      {
        module: "game/A",
        unparsed: { divergence: "No `export local`, `export const` or `export function`" },
        source: `
        --!strict
        export function add(a: number, b: number): number
            return a + b
        end

        export function greet(name: string): string
            return "Hello, " .. name
        end

        export function noop()
            -- do nothing
        end
    `,
        expect: [{ errors: 0 }],
      },
      {
        module: "game/B",
        source: `
        --!strict
        local A = require(game.A)

        local add = A.add
        local greet = A.greet
        local noop = A.noop
    `,
        expect: [
          { errors: 0 },
          { type: "add", module: "game/B", equals: "(number, number) -> number" },
          { type: "greet", module: "game/B", equals: "(string) -> string" },
          { type: "noop", module: "game/B", equals: "(...any) -> ()" },
        ],
      },
    ],
  },
  {
    name: "exported_multret",
    fixture: "BuiltinsFixture",
    flags: { LuauExportValueSyntax: true, DebugLuauForceOldSolver: false, LuauExportValueTypecheck: true },
    shareFixture: true,
    checks: [
      {
        module: "game/A",
        ignoreMissingAnnotations: true,
        unparsed: { divergence: "No `export local`, `export const` or `export function`" },
        source: `
        --!strict
        local function huh()
            return 42, "huh", false
        end

        export local a, b, c = huh()
    `,
        expect: [{ errors: 0 }],
      },
      {
        module: "game/B",
        ignoreMissingAnnotations: true,
        source: `
        --!strict
        local A = require(game.A)

        local a = A.a
        local b = A.b
        local c = A.c
    `,
        expect: [
          { errors: 0 },
          { type: "a", module: "game/B", equals: "number" },
          { type: "b", module: "game/B", equals: "string" },
          { type: "c", module: "game/B", equals: "boolean" },
        ],
      },
    ],
  },
  {
    name: "exported_partial_multret",
    fixture: "BuiltinsFixture",
    flags: { LuauExportValueSyntax: true, DebugLuauForceOldSolver: false, LuauExportValueTypecheck: true },
    shareFixture: true,
    checks: [
      {
        module: "game/A",
        ignoreMissingAnnotations: true,
        unparsed: { divergence: "No `export local`, `export const` or `export function`" },
        source: `
        --!strict
        local function huh(): (string, boolean)
            return "huh", false
        end

        export local a, b, c = 42, huh()
    `,
        expect: [{ errors: 0 }],
      },
      {
        module: "game/B",
        ignoreMissingAnnotations: true,
        source: `
        --!strict
        local A = require(game.A)

        local a = A.a
        local b = A.b
        local c = A.c
    `,
        expect: [
          { errors: 0 },
          { type: "a", module: "game/B", equals: "number" },
          { type: "b", module: "game/B", equals: "string" },
          { type: "c", module: "game/B", equals: "boolean" },
        ],
      },
    ],
  },
  {
    name: "export_class",
    fixture: "BuiltinsFixture",
    flags: { LuauExportValueSyntax: true, LuauExportValueTypecheck: true, DebugLuauForceOldSolver: false, DebugLuauUserDefinedClasses: true },
    module: "game/B",
    moduleSources: {
      "game/A": `
        export class Point
            public x: number
            public y: number

            function __tostring(self): string
                return \`Point x={self.x} y={self.y}\`
            end
        end
    `,
    },
    unparsedModules: { "game/A": { divergence: "No `class` declarations" } },
    source: `
        local A = require(game.A)

        local a: A.Point = A.Point.new { x=2, y=3 }

        local x, y = a.x, a.y
    `,
    expect: [
      { errors: 0 },
      { type: "x", module: "game/B", equals: "number" },
      { type: "y", module: "game/B", equals: "number" },
    ],
  },
  {
    name: "non_exported_class",
    fixture: "BuiltinsFixture",
    flags: { DebugLuauForceOldSolver: false, DebugLuauUserDefinedClasses: true },
    module: "game/B",
    moduleSources: {
      "game/A": `
        class Point
            public x: number
            public y: number

            function __tostring(self): string
                return \`Point x={self.x} y={self.y}\`
            end
        end

        return {Point=Point}
    `,
    },
    unparsedModules: { "game/A": { divergence: "No `class` declarations" } },
    source: `
        local A = require(game.A)

        local a: A.Point = A.Point.new { x=2, y=3 }
    `,
    expect: [
      { errors: 1 },
      { error: 0, code: "UnknownSymbol" },
      { error: 0, code: "UnknownSymbol", fields: { name: "A.Point" } },
      { error: 0, code: "UnknownSymbol", fields: { context: "Type" } },
    ],
  },
  {
    name: "exported_module_annotation_uses_binding_type",
    fixture: "BuiltinsFixture",
    flags: { DebugLuauForceOldSolver: false, LuauExportValueSyntax: true, LuauExportValueTypecheck: true, LuauExportAnnotationBinding: true },
    shareFixture: true,
    checks: [
      {
        module: "game/A",
        unparsed: { divergence: "No `export local`, `export const` or `export function`" },
        source: `
        --!strict
        export local x: number = 5
        export local y: string = "hello"
        export local z: {name: string} = {name = "test"}
    `,
        expect: [{ errors: 0 }],
      },
      {
        module: "game/B",
        source: `
        --!strict
        local A = require(game.A)

        local x = A.x
        local y = A.y
        local z = A.z
    `,
        expect: [
          { errors: 0 },
          { type: "x", module: "game/B", equals: "number" },
          { type: "y", module: "game/B", equals: "string" },
          { type: "z", module: "game/B", equals: "{ name: string }" },
          { moduleReturn: true, module: "game/A", path: [{ result: 0 }] },
          {
            moduleReturn: true,
            module: "game/A",
            path: [{ result: 0 }],
            equals: "{ read x: number, read y: string, read z: { name: string } }",
          },
        ],
      },
    ],
  },
  {
    name: "exported_module_annotation_preferred_over_initializer",
    fixture: "BuiltinsFixture",
    flags: { DebugLuauForceOldSolver: false, LuauExportValueSyntax: true, LuauExportValueTypecheck: true, LuauExportAnnotationBinding: true },
    shareFixture: true,
    checks: [
      {
        module: "game/A",
        unparsed: { divergence: "No `export local`, `export const` or `export function`" },
        source: `
        --!strict
        type Callback = (number) -> string
        export local handler: Callback = function(n) return tostring(n) end
    `,
        expect: [{ errors: 0 }],
      },
      {
        module: "game/B",
        source: `
        --!strict
        local A = require(game.A)

        local h = A.handler
    `,
        expect: [{ errors: 0 }, { type: "h", module: "game/B", equals: "(number) -> string" }],
      },
    ],
  },
  {
    name: "exported_module_binding_is_readonly",
    fixture: "BuiltinsFixture",
    flags: { LuauExportValueSyntax: true, DebugLuauForceOldSolver: false, LuauExportValueTypecheck: true, LuauExportAnnotationBinding: true },
    shareFixture: true,
    checks: [
      {
        module: "game/A",
        unparsed: { divergence: "No `export local`, `export const` or `export function`" },
        source: `
        --!strict
        export local Value = 42
    `,
        expect: [{ errors: 0 }],
      },
      {
        module: "game/B",
        source: `
        --!strict
        local A = require(game.A)
        A.Value = 13
    `,
        expect: [{ errors: 1 }, { error: 0, code: "PropertyAccessViolation" }],
      },
    ],
  },
  {
    name: "exported_module_annotation_mismatch_errors",
    fixture: "BuiltinsFixture",
    flags: { LuauExportValueSyntax: true, DebugLuauForceOldSolver: false, LuauExportValueTypecheck: true, LuauExportAnnotationBinding: true },
    module: "game/A",
    unparsed: { divergence: "No `export local`, `export const` or `export function`" },
    source: `
        --!strict
        export local x: number = "RUH ROH"
    `,
    expect: [{ errors: 1 }, { error: 0, code: "TypeMismatch" }],
  },
]);
