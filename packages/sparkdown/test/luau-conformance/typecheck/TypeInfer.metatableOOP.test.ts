import { portUpstreamFile } from "./portedCases";

portUpstreamFile("TypeInfer.metatableOOP.test.cpp", [
  {
    name: "dont_suggest_using_colon_rather_than_dot_if_not_defined_with_colon",
    fixture: "Fixture",
    ignoreMissingAnnotations: true,
    source: `
        local someTable = {}

        local function abs(x: number)
            if x < 0 then
                return -x
            else
                return x
            end
        end

        someTable.Function1 = function(Arg1)
            abs(Arg1)
        end

        someTable.Function1() -- Argument count mismatch
    `,
    expect: [{ errors: 1 }, { error: 0, code: "CountMismatch" }],
  },
  {
    name: "dont_suggest_using_colon_rather_than_dot_if_it_wont_help_2",
    fixture: "Fixture",
    ignoreMissingAnnotations: true,
    source: `
        local someTable = {}

        local function abs(x: number)
            if x < 0 then
                return -x
            else
                return x
            end
        end

        someTable.Function2 = function(Arg1, Arg2)
            abs(Arg1)
            abs(Arg2)
        end

        someTable.Function2() -- Argument count mismatch
    `,
    expect: [{ errors: 1 }, { error: 0, code: "CountMismatch" }],
  },
  {
    name: "dont_suggest_using_colon_rather_than_dot_if_another_overload_works",
    fixture: "Fixture",
    source: `
        type T = {method: ((T, number) -> number) & ((number) -> number)}
        local T: T

        T.method(4)
    `,
    expect: [{ errors: 0 }],
  },
  {
    name: "method_depends_on_table",
    fixture: "Fixture",
    source: `
        -- This catches a bug where x:m didn't count as a use of x
        -- so toposort would happily reorder a definition of
        -- function x:m before the definition of x.
        function g() f() end
        local x = {}
        function x:m() end
        function f() x:m() end
    `,
    expect: [{ errors: 0 }],
  },
  {
    name: "methods_are_topologically_sorted",
    fixture: "Fixture",
    ignoreMissingAnnotations: true,
    source: `
        local T = {}

        function T:foo()
            return T:bar(999), T:bar("hi")
        end

        function T:bar(i)
            return i
        end

        local a, b = T:foo()
    `,
    expect: [
      { errors: 0 },
      { type: "a", kind: "PrimitiveType", sameAs: { builtin: "number" } },
      { type: "b", kind: "PrimitiveType", sameAs: { builtin: "string" } },
    ],
  },
  {
    name: "quantify_methods_defined_using_dot_syntax_and_explicit_self_parameter",
    fixture: "Fixture",
    source: `
        local T = {}

        function T.method(self)
            self:method()
        end

        function T.method2(self)
            self:method()
        end

        T:method2()
    `,
    expect: [],
  },
  {
    name: "inferring_hundreds_of_self_calls_should_not_suffocate_memory",
    fixture: "Fixture",
    source: `
        ("foo")
            :lower()
            :lower()
            :lower()
            :lower()
            :lower()
            :lower()
            :lower()
            :lower()
            :lower()
            :lower()
            :lower()
            :lower()
            :lower()
            :lower()
            :lower()
            :lower()
            :lower()
            :lower()
    `,
    expect: [{ internalTypes: { atMost: 80 } }],
  },
  {
    name: "pass_too_many_arguments",
    fixture: "Fixture",
    flags: { DebugLuauForceOldSolver: false },
    source: `
        type T = {
            method: (T, number) -> number
        }

        function makeT(): T
            return {
                method=function(self, number)
                    return number * 2
                end
            }
        end

        local a = makeT()
        a:method(5, 7)
    `,
    expect: [
      { errors: 1 },
      { error: 0, code: "CountMismatch" },
      { error: 0, code: "CountMismatch", fields: { expected: 2 } },
      { error: 0, code: "CountMismatch", fields: { actual: 3 } },
    ],
  },
  {
    name: "object_constructor_can_refer_to_method_of_self",
    fixture: "BuiltinsFixture",
    ignoreMissingAnnotations: true,
    source: `
        --!strict

        type Foo = {
            fooConn: () -> () | nil
        }

        local Foo = {}
        Foo.__index = Foo

        function Foo.new()
            local self: Foo = {
                fooConn = nil,
            }
            setmetatable(self, Foo)

            self.fooConn = function()
                self:method() -- Key 'method' not found in table self
            end

            return self
        end

        function Foo:method()
            print("foo")
        end

        local foo = Foo.new()

        -- TODO This is the best our current refinement support can offer :(
        local bar = foo.fooConn
        if bar then bar() end

        -- foo.fooConn()
    `,
    expect: [{ errors: 0 }],
  },
  {
    name: "CheckMethodsOfSealed",
    fixture: "Fixture",
    source: `
local x: {prop: number} = {prop=9999}
function x:y(z: number)
    local s: string = z
end
`,
    expect: [{ errors: 2 }],
  },
  {
    name: "nonstrict_self_mismatch_tail",
    fixture: "Fixture",
    source: `
        --!nonstrict
        local f = {}
        function f:foo(a: number, b: number) end

        function bar(...)
            f.foo(f, 1, ...)
        end

        bar(2)
    `,
    expect: [{ errors: 0 }],
  },
  {
    name: "inferred_methods_of_free_tables_have_the_same_level_as_the_enclosing_table",
    fixture: "Fixture",
    malformed: "the statement `(reader:Byte() % 128)` is neither an assignment nor a call",
    source: `
        function Base64FileReader(data)
            local reader = {}
            local index: number = 0

            function reader:PeekByte()
                return data:byte(index)
            end

            function reader:Byte()
                return data:byte(index - 1)
            end

            return reader
        end

        Base64FileReader()

        function ReadMidiEvents(data)

            local reader = Base64FileReader(data)

            while reader:HasMore() do
                (reader:Byte() % 128)
            end
        end
    `,
    expect: [],
  },
  {
    name: "table_oop",
    fixture: "BuiltinsFixture",
    ignoreMissingAnnotations: true,
    source: `
   --!strict
local Class = {}
Class.__index = Class

type Class = typeof(setmetatable({} :: { x: number }, Class))

function Class.new(x: number): Class
    return setmetatable({x = x}, Class)
end

function Class.getx(self: Class)
    return self.x
end

function test()
    local c = Class.new(42)
    local n = c:getx()
    local nn = c.x

    print(string.format("%d %d", n, nn))
end
`,
    expect: [{ errors: 0 }],
  },
  {
    name: "set_prop_of_intersection_containing_metatable",
    fixture: "BuiltinsFixture",
    source: `
        export type Set<T> = typeof(setmetatable(
            {} :: {
                add: (self: Set<T>, T) -> Set<T>,
            },
            {}
        ))

        local Set = {} :: Set<any> & {}

        function Set:add(t)
            return self
        end
    `,
    expect: [],
  },
  {
    name: "dont_bind_free_tables_to_themselves",
    fixture: "Fixture",
    source: `
        local T = {}
        local b: any

        function T:m()
            local a = b[i]
            if a then
                self:n()
                if self:p(a) then
                    self:n()
                end
            end
        end
    `,
    expect: [],
  },
  {
    name: "flag_when_index_metamethod_returns_0_values",
    fixture: "BuiltinsFixture",
    source: `
        local T = {}
        function T.__index()
        end

        local a = setmetatable({}, T)
        local p = a.prop
    `,
    expect: [{ errors: 0 }, { type: "p", equals: "nil" }],
  },
  {
    name: "augmenting_an_unsealed_table_with_a_metatable",
    fixture: "BuiltinsFixture",
    source: `
        local A = {number = 8}

        local B = setmetatable({}, A)

        function B:method()
            return "hello!!"
        end
    `,
    expect: [
      { type: "B", equals: "setmetatable<{ method: (unknown) -> string }, { number: number }>", options: { exhaustive: true } },
    ],
  },
  {
    name: "react_style_oo",
    fixture: "BuiltinsFixture",
    ignoreMissingAnnotations: true,
    source: `
        local Prototype = {}

        local ClassMetatable = {
            __index = Prototype
        }

        local BaseClass = (setmetatable({}, ClassMetatable))

        function BaseClass:extend(name)
            local class = {
                name=name
            }

            class.__index = class

            function class.ctor(props)
                return setmetatable({props=props}, class)
            end

            return setmetatable(class, getmetatable(self))
        end

        local C = BaseClass:extend('C')
        local i = C.ctor({hello='world'})

        local iName = i.name
        local cName = C.name
        local hello = i.props.hello
    `,
    expect: [
      { errors: 0 },
      { type: "iName", equals: "string" },
      { type: "cName", equals: "string" },
      { type: "hello", equals: "string" },
    ],
  },
  {
    name: "cycle_between_object_constructor_and_alias",
    fixture: "BuiltinsFixture",
    source: `
        local T = {}
        T.__index = T

        function T.new(): T
            return setmetatable({}, T)
        end

        export type T = typeof(T.new())

        return T
    `,
    expect: [{ errors: 0 }, { exportedAlias: "T" }, { exportedAlias: "T", kind: "MetatableType" }],
  },
  {
    name: "promise_type_error_too_complex",
    fixture: "BuiltinsFixture",
    retainFullTypeGraphs: false,
    source: `
        --!strict

        local Promise = {}
        Promise.prototype = {}
        Promise.__index = Promise.prototype

        function Promise._new(traceback, callback, parent)
            if parent ~= nil and not Promise.is(parent)then
            end

            local self = {
                _parent = parent,
            }

            parent._consumers[self] = true
            setmetatable(self, Promise)
            self:_reject()

            return self
        end

        function Promise.resolve(...)
            return Promise._new(debug.traceback(nil, 2), function(resolve)
            end)
        end

        function Promise.reject(...)
            return Promise._new(debug.traceback(nil, 2), function(_, reject)
            end)
        end

        function Promise._try(traceback, callback, ...)
            return Promise._new(traceback, function(resolve)
            end)
        end

        function Promise.try(callback, ...)
            return Promise._try(debug.traceback(nil, 2), callback, ...)
        end

        function Promise._all(traceback, promises, amount)
            if #promises == 0 or amount == 0 then
                return Promise.resolve({})
            end
            return Promise._new(traceback, function(resolve, reject, onCancel)
            end)
        end

        function Promise.all(promises)
            return Promise._all(debug.traceback(nil, 2), promises)
        end

        function Promise.allSettled(promises)
            return Promise.resolve({})
        end

        function Promise.race(promises)
            return Promise._new(debug.traceback(nil, 2), function(resolve, reject, onCancel)
            end)
        end

        function Promise.each(list, predicate)
            return Promise._new(debug.traceback(nil, 2), function(resolve, reject, onCancel)
                local predicatePromise = Promise.resolve(predicate(value, index))
                local success, result = predicatePromise:await()
            end)
        end

        function Promise.is(object)
        end

        function Promise.prototype:_reject(...)
            self:_finalize()
        end
    `,
    expect: [{ errors: "some" }],
  },
  {
    name: "method_should_not_create_cyclic_type",
    fixture: "Fixture",
    flags: { DebugLuauForceOldSolver: false },
    ignoreMissingAnnotations: true,
    source: `
        local Component = {}

        function Component:__resolveUpdate(incomingState)
            local oldState = self.state
            incomingState = oldState
            self.state = incomingState
        end
    `,
    expect: [{ errors: 0 }],
  },
  {
    name: "cross_module_metatable",
    fixture: "BuiltinsFixture",
    module: "game/B",
    moduleSources: {
      "game/A": `
        --!strict
        local cls = {}
        cls.__index = cls
        function cls:abc() return 4 end
        return cls
    `,
    },
    ignoreMissingAnnotations: true,
    source: `
        --!strict
        local cls = require(game.A)
        local tbl = {}
        setmetatable(tbl, cls)
    `,
    expect: [
      { errors: 0 },
      { type: "tbl", module: "game/B" },
      { type: "tbl", module: "game/B", equals: "setmetatable<tbl, cls>" },
    ],
  },
  {
    name: "textbook_class_pattern",
    fixture: "BuiltinsFixture",
    ignoreMissingAnnotations: true,
    source: `
        local Account = {}
        Account.__index = Account

        type AccountData = {
            name: string,
            balance: number,
        }

        export type Account = setmetatable<AccountData, typeof(Account)>

        function Account.new(name, balance): Account
            local self = {}
            self.name = name
            self.balance = balance

            return setmetatable(self, Account)
        end
    `,
    expect: [{ errors: 0 }],
  },
  {
    name: "textbook_class_pattern_2",
    fixture: "BuiltinsFixture",
    ignoreMissingAnnotations: true,
    source: `
        local Account = {}
        Account.__index = Account

        type AccountData = {
            name: string,
            balance: number,
        }

        export type Account = setmetatable<AccountData, typeof(Account)>

        function Account.new(name, balance): Account
            local self = {}
            self.name = name
            self.balance = balance

            return setmetatable(self, Account)
        end

        function Account.deposit(self: Account, credit: number)
            self.balance += credit
        end

        function Account.withdraw(self: Account, debit: number)
            self.balance -= debit
        end

        function Account.hasBalance(self: Account, amount: number): boolean
            return self.balance >= amount
        end

        local account = Account.new("Hina", 500)

        if account:hasBalance(123) then -- TypeError: Value of type 'unknown' could be nil
        end
    `,
    expect: [{ errors: 0 }],
  },
  {
    name: "oop_invoke_with_inferred_self_type",
    fixture: "BuiltinsFixture",
    ignoreMissingAnnotations: true,
    source: `
        local ItemContainer = {}
        ItemContainer.__index = ItemContainer

        function ItemContainer.new()
            local self = {}
            setmetatable(self, ItemContainer)
            return self
        end

        function ItemContainer:removeItem(itemId, itemType)
            self:getItem(itemId, itemType)
        end

        function ItemContainer:getItem(itemId, itemType): ()
        end

        local container = ItemContainer.new()

        container:removeItem(0, "magic")
    `,
    expect: [{ errors: 0 }],
  },
  {
    name: "oop_invoke_with_inferred_self_and_property",
    fixture: "BuiltinsFixture",
    ignoreMissingAnnotations: true,
    source: `
        local ItemContainer = {}
        ItemContainer.__index = ItemContainer

        function ItemContainer.new(name)
            local self = {name = name}
            setmetatable(self, ItemContainer)
            return self
        end

        function ItemContainer:removeItem(itemId, itemType)
            print(self.name)
            self:getItem(itemId, itemType)
        end

        function ItemContainer:getItem(itemId, itemType): ()
        end

        local container = ItemContainer.new("library")

        container:removeItem(0, "magic")
    `,
    expect: [{ errors: 0 }],
  },
  {
    name: "metatable_field_allows_upcast",
    fixture: "BuiltinsFixture",
    flags: { DebugLuauForceOldSolver: false },
    source: `
        local Foobar = {}
        Foobar.__index = Foobar
        Foobar.const = 42

        local foobar = setmetatable({}, Foobar)

        local _: { read const: number } = foobar
    `,
    expect: [{ errors: 0 }],
  },
  {
    name: "metatable_field_disallows_invalid_upcast",
    fixture: "BuiltinsFixture",
    flags: { DebugLuauForceOldSolver: false },
    source: `
        local Foobar = {}
        Foobar.__index = Foobar
        Foobar.const = 42

        local foobar = setmetatable({}, Foobar)

        local _: { const: number } = foobar
    `,
    expect: [
      { errors: 1 },
      { error: 0, code: "TypeMismatch" },
      { error: 0, code: "TypeMismatch", fields: { wantedType: "{ const: number }" } },
      {
        error: 0,
        code: "TypeMismatch",
        fields: { givenType: "setmetatable<{  }, t1> where t1 = { __index: t1, const: number }" },
        fieldOptions: { givenType: { exhaustive: true } },
      },
    ],
  },
  {
    name: "metatable_field_precedence_for_subtyping",
    fixture: "BuiltinsFixture",
    flags: { DebugLuauForceOldSolver: false },
    source: `
        local function foobar1(_: { read foo: number }) end
        local function foobar2(_: { read bar: boolean }) end
        local function foobar3(_: { read foo: string }) end

        local t = { foo = 4 }
        setmetatable(t, { __index = { foo = "heh", bar = true }})
        foobar1(t)
        foobar2(t)
        foobar3(t)
    `,
    expect: [
      { errors: 1 },
      { error: 0, code: "TypeMismatch" },
      {
        error: 0,
        code: "TypeMismatch",
        fields: { wantedType: "{ read foo: string }" },
        fieldOptions: { wantedType: { exhaustive: true } },
      },
      {
        error: 0,
        code: "TypeMismatch",
        fields: { givenType: "setmetatable<{ foo: number }, { __index: { bar: boolean, foo: string } }>" },
        fieldOptions: { givenType: { exhaustive: true } },
      },
    ],
  },
  {
    name: "assign_to_prop_of_intersection_of_metatables",
    fixture: "BuiltinsFixture",
    source: `
        --!strict

        local Base = {}
        Base.__index = Base

        type BaseStructure = { BaseString: string }

        export type Base = setmetatable<BaseStructure, typeof(Base)>

        function Base.new() : Base
            return nil :: any
        end

        local Sub = {}
        Sub.__index = Sub

        type SubStructure = { SubString: string }

        type Sub = setmetatable<SubStructure, typeof(Sub)> & Base

        function Sub.new() : Sub
            local self: Sub = setmetatable(Base.new(), Sub) :: any

            self.SubString = 5 -- Line 24
            self.BaseString = 5 -- Line 25

            return self
        end
    `,
    expect: [
      { errors: 2 },
      { error: 0, code: "TypeMismatch" },
      { error: 0, line: 24 },
      { error: 1, code: "TypeMismatch" },
      { error: 1, line: 25 },
    ],
  },
  {
    name: "subclass_property_access",
    fixture: "BuiltinsFixture",
    flags: { LuauSetmetatableOverrides: true },
    source: `
        type Instance = { Name: string }

        const Base = {}
        Base.__index = {}

        export type Class = setmetatable<{ read instance: Instance }, typeof(Base)>

        function Base.new(instance: Instance): Class
            return setmetatable({ instance = instance, }, Base)
        end

        function Base.ChangeName(self: Class, name: string): ()
            error("Override required.")
        end

        const Derived = setmetatable({}, Base)
        Derived.__index = Derived

        export type Subclass = setmetatable<Class & { --[[ new members here ]] }, typeof(Derived)>

        function Derived.new(instance: Instance): Subclass
            return table.freeze(setmetatable(Base.new(instance), Derived))
        end

        function Derived.ChangeName(self: Subclass, name: string): ()
            self.instance.Name = name -- TypeError: Type 'Class' does not have key 'instance'
        end

        return Derived
    `,
    expect: [{ errors: 0 }],
  },
  {
    name: "setmetatable_uses_expected_type_for_fresh_table_arguments",
    fixture: "BuiltinsFixture",
    flags: { LuauBidirectionalInferenceSetMetatable: true },
    source: `
        type DateTime = { date: number }
        type A = setmetatable<{ value: DateTime? }, { test: DateTime? }>

        local x: A = setmetatable({ value = nil }, { test = nil })
    `,
    expect: [{ errors: 0 }],
  },
  {
    name: "setmetatable_uses_expected_type_in_call_and_return_contexts",
    fixture: "BuiltinsFixture",
    flags: { LuauBidirectionalInferenceSetMetatable: true },
    source: `
        type DateTime = { date: number }
        type A = setmetatable<{}, { test: DateTime? }>

        local function consume(_: A) end
        consume(setmetatable({}, { test = nil }))

        local assigned: A
        assigned = setmetatable({}, { test = nil })

        local function make(): A
            return setmetatable({}, { test = nil })
        end
    `,
    expect: [{ errors: 0 }],
  },
  {
    name: "setmetatable_expected_type_does_not_widen_aliased_tables",
    fixture: "BuiltinsFixture",
    flags: { LuauBidirectionalInferenceSetMetatable: true },
    source: `
        type DateTime = { date: number }
        type A = setmetatable<{}, { test: DateTime? }>

        local mt = { test = nil }
        local x: A = setmetatable({}, mt)
    `,
    expect: [{ errors: 1 }, { error: 0, code: "TypeMismatch" }],
  },
  {
    name: "setmetatable_expected_type_rejects_invalid_fresh_table_values",
    fixture: "BuiltinsFixture",
    flags: { LuauBidirectionalInferenceSetMetatable: true },
    source: `
        type DateTime = { date: number }
        type A = setmetatable<{}, { test: DateTime? }>

        local x: A = setmetatable({}, { test = 42 })
    `,
    expect: [{ errors: 1 }, { error: 0, code: "TypeMismatch" }, { error: 0, location: [4, 47, 4, 49] }],
  },
  {
    name: "setmetatable_expected_type_is_pushed_into_nested_lambdas",
    fixture: "BuiltinsFixture",
    flags: { LuauBidirectionalInferenceSetMetatable: true },
    source: `
        type DateTime = { date: number }
        type A = setmetatable<{}, { callback: (DateTime) -> () }>

        local x: A = setmetatable({}, {
            callback = function(value)
                print(value.date)
            end,
        })
    `,
    expect: [{ errors: 0 }, { expectedTypeAt: [5, 23] }, { expectedTypeAt: [5, 23], equals: "(DateTime) -> ()" }],
  },
  {
    name: "setmetatable_expected_type_is_unchanged_when_flag_is_disabled",
    fixture: "BuiltinsFixture",
    flags: { LuauBidirectionalInferenceSetMetatable: false },
    source: `
        type DateTime = { date: number }
        type A = setmetatable<{}, { test: DateTime? }>

        local x: A = setmetatable({}, { test = nil })
    `,
    expect: [{ errors: 1 }, { error: 0, code: "TypeMismatch" }],
  },
  {
    name: "setmetatable_overrides_1",
    fixture: "BuiltinsFixture",
    flags: { LuauSetmetatableOverrides: true },
    source: `
        local root = {}
        local mt1 = { __index = { propA = 42 } }
        local mt2 = { __index = { propB = "hmm" } }

        setmetatable(root, mt1)

        local getpropA = root.propA

        setmetatable(root, mt2)

        local getpropB = root.propB
        local ohno = root.propA
    `,
    expect: [
      { errors: 1 },
      { type: "getpropA", equals: "number", options: { exhaustive: true } },
      { type: "getpropB", equals: "string", options: { exhaustive: true } },
      { type: "ohno", equals: "number", options: { exhaustive: true } },
      { error: 0, code: "UnknownProperty" },
      { error: 0, code: "UnknownProperty", fields: { key: "propA" } },
      { error: 0, code: "UnknownProperty", fields: { table: "setmetatable<root, mt2>" } },
    ],
  },
  {
    name: "setmetatable_overrides_2",
    fixture: "BuiltinsFixture",
    flags: { LuauSetmetatableOverrides: true },
    source: `
        type MT1 = { __index: { propA: number } }
        type MT2 = { __index: { propB: string } }

        local root: setmetatable<setmetatable<{ Name: string }, MT1>, MT2>

        local getpropB = root.propB
        local ohno = root.propA
    `,
    expect: [
      { errors: 1 },
      { type: "getpropB", equals: "string", options: { exhaustive: true } },
      { type: "ohno", equals: "any", options: { exhaustive: true } },
      { error: 0, code: "UnknownProperty" },
      { error: 0, code: "UnknownProperty", fields: { key: "propA" } },
      { error: 0, code: "UnknownProperty", fields: { table: "setmetatable<{ Name: string }, MT2>" } },
    ],
  },
  {
    name: "fuzzer_setmetatable_invalid_types",
    fixture: "BuiltinsFixture",
    checks: [
      {
        source: `
        return setmetatable(_ < _,setmetatable(setmetatable(_,_),{"",},math.abs))
    `,
        expect: [{ errors: "some" }],
      },
      {
        source: `
        return setmetatable(if _ then setmetatable(_,_) else {""}, {""}, _)
    `,
        expect: [{ errors: "some" }],
      },
    ],
  },
]);
