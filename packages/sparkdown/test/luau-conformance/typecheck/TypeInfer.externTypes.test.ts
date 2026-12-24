import { NEW_SOLVER_GUARD_REASON, portUpstreamFile } from "./portedCases";

portUpstreamFile("TypeInfer.externTypes.test.cpp", [
  {
    name: "Luau.Analyze.CLI_crashes_on_this_test",
    fixture: "ExternTypeFixture",
    source: `
        local CircularQueue = {}
CircularQueue.__index = CircularQueue

function CircularQueue:new()
	local newCircularQueue = {
		head = nil,
	}
	setmetatable(newCircularQueue, CircularQueue)

	return newCircularQueue
end

function CircularQueue:push()
	local newListNode

	if self.head then
		newListNode = {
			prevNode = self.head.prevNode,
			nextNode = self.head,
		}
		newListNode.prevNode.nextNode = newListNode
		newListNode.nextNode.prevNode = newListNode
	end
end

return CircularQueue

    `,
    expect: [],
  },
  {
    name: "call_method_of_a_class",
    fixture: "ExternTypeFixture",
    source: `
        local m = BaseClass.StaticMethod()
    `,
    expect: [{ errors: 0 }, { type: "m", equals: "number" }],
  },
  {
    name: "call_method_of_a_child_class",
    fixture: "ExternTypeFixture",
    source: `
        local m = ChildClass.StaticMethod()
    `,
    expect: [{ errors: 0 }, { type: "m", equals: "number" }],
  },
  {
    name: "call_instance_method",
    fixture: "ExternTypeFixture",
    source: `
        local i = ChildClass.New()
        local result = i:Method()
    `,
    expect: [{ errors: 0 }, { type: "result", equals: "string" }],
  },
  {
    name: "call_base_method",
    fixture: "ExternTypeFixture",
    source: `
        local i = ChildClass.New()
        i:BaseMethod(41)
    `,
    expect: [{ errors: 0 }],
  },
  {
    name: "cannot_call_unknown_method_of_a_class",
    fixture: "ExternTypeFixture",
    source: `
        local m = BaseClass.Nope()
    `,
    expect: [{ errors: 1 }],
  },
  {
    name: "cannot_call_method_of_child_on_base_instance",
    fixture: "ExternTypeFixture",
    source: `
        local i = BaseClass.New()
        i:Method()
    `,
    expect: [{ errors: 1 }],
  },
  {
    name: "we_can_infer_that_a_parameter_must_be_a_particular_class",
    fixture: "ExternTypeFixture",
    source: `
        function makeClone(o)
            return BaseClass.Clone(o)
        end

        local a = makeClone(ChildClass.New())
    `,
    expect: [{ type: "a", equals: "BaseClass" }],
  },
  {
    name: "we_can_report_when_someone_is_trying_to_use_a_table_rather_than_a_class",
    fixture: "ExternTypeFixture",
    ignoreMissingAnnotations: true,
    source: `
        function makeClone(o)
            return BaseClass.Clone(o)
        end

        type Oopsies = { BaseMethod: (Oopsies, number) -> ()}

        local oopsies: Oopsies = {
            BaseMethod = function (self: Oopsies, i: number)
                print('gadzooks!')
            end
        }

        makeClone(oopsies)
    `,
    expect: [
      { errors: 1 },
      { error: 0, code: "TypeMismatch" },
      { error: 0, code: "TypeMismatch", fields: { givenType: "Oopsies" } },
      { error: 0, code: "TypeMismatch", fields: { wantedType: "BaseClass" } },
    ],
  },
  {
    name: "we_can_report_when_someone_is_trying_to_use_a_table_rather_than_a_class_using_new_solver",
    fixture: "ExternTypeFixture",
    flags: { DebugLuauForceOldSolver: false },
    ignoreMissingAnnotations: true,
    source: `
        function makeClone(o)
            return BaseClass.Clone(o)
        end

        type Oopsies = { read BaseMethod: (Oopsies, number) -> ()}

        local oopsies: Oopsies = {
            BaseMethod = function (self: Oopsies, i: number)
                print('gadzooks!')
            end
        }

        makeClone(oopsies)
    `,
    expect: [
      { errors: 1 },
      { error: 0, code: "TypeMismatch" },
      { error: 0, code: "TypeMismatch", fields: { givenType: "Oopsies" } },
      { error: 0, code: "TypeMismatch", fields: { wantedType: "BaseClass" } },
    ],
  },
  {
    name: "assign_to_prop_of_class",
    fixture: "ExternTypeFixture",
    source: `
        local v = Vector2.New(0, 5)
        v.X = 55
    `,
    expect: [{ errors: 0 }],
  },
  {
    name: "can_read_prop_of_base_class",
    fixture: "ExternTypeFixture",
    source: `
        local c = ChildClass.New()
        local x = 1 + c.BaseField
    `,
    expect: [{ errors: 0 }],
  },
  {
    name: "can_assign_to_prop_of_base_class",
    fixture: "ExternTypeFixture",
    source: `
        local c = ChildClass.New()
        c.BaseField = 444
    `,
    expect: [{ errors: 0 }],
  },
  {
    name: "can_read_prop_of_base_class_using_string",
    fixture: "ExternTypeFixture",
    source: `
        local c = ChildClass.New()
        local x = 1 + c["BaseField"]
    `,
    expect: [{ errors: 0 }],
  },
  {
    name: "can_assign_to_prop_of_base_class_using_string",
    fixture: "ExternTypeFixture",
    source: `
        local c = ChildClass.New()
        c["BaseField"] = 444
    `,
    expect: [{ errors: 0 }],
  },
  {
    name: "cannot_unify_class_instance_with_primitive",
    fixture: "ExternTypeFixture",
    skip: { newSolver: NEW_SOLVER_GUARD_REASON },
    source: `
        local v = Vector2.New(0, 5)
        v = 444
    `,
    expect: [],
  },
  {
    name: "warn_when_prop_almost_matches",
    fixture: "ExternTypeFixture",
    source: `
        Vector2.new(0, 0)
    `,
    expect: [
      { errors: 1 },
      { error: 0, code: "UnknownPropButFoundLikeProp" },
      { error: 0, code: "UnknownPropButFoundLikeProp", fields: { candidates: ["New"] } },
    ],
  },
  {
    name: "extern_types_can_have_overloaded_operators",
    fixture: "ExternTypeFixture",
    source: `
        local a = Vector2.New(1, 2)
        local b = Vector2.New(3, 4)
        local c = a + b
    `,
    expect: [{ errors: 0 }, { type: "c", equals: "Vector2" }],
  },
  {
    name: "extern_types_without_overloaded_operators_cannot_be_added",
    fixture: "ExternTypeFixture",
    source: `
        local a = BaseClass.New()
        local b = BaseClass.New()
        local c = a + b
    `,
    expect: [{ errors: 1 }],
  },
  {
    name: "function_arguments_are_covariant",
    fixture: "ExternTypeFixture",
    source: `
        function f(b: BaseClass) end

        f(ChildClass.New())
    `,
    expect: [{ errors: 0 }],
  },
  {
    name: "higher_order_function_arguments_are_contravariant",
    fixture: "ExternTypeFixture",
    source: `
        function apply(f: (BaseClass) -> ())
            f(ChildClass.New()) -- 2
        end

        apply(function (c: ChildClass) end) -- 5
    `,
    expect: [{ errors: 1 }],
  },
  {
    name: "higher_order_function_return_values_are_covariant",
    fixture: "ExternTypeFixture",
    ignoreMissingAnnotations: true,
    source: `
        function apply(f: () -> BaseClass)
            return f()
        end

        apply(function ()
            return ChildClass.New()
        end)
    `,
    expect: [{ errors: 0 }],
  },
  {
    name: "higher_order_function_return_type_is_not_contravariant",
    fixture: "ExternTypeFixture",
    ignoreMissingAnnotations: true,
    source: `
        function apply(f: () -> BaseClass)
            return f()
        end

        apply(function ()
            return ChildClass.New()
        end)
    `,
    expect: [{ errors: 0 }],
  },
  {
    name: "table_properties_are_invariant",
    fixture: "ExternTypeFixture",
    source: `
        function f(a: {foo: BaseClass})
            a.foo = AnotherChild.New()
        end

        local t: {foo: ChildClass}
        f(t) -- line 6.  Breaks soundness.

        function g(t: {foo: ChildClass})
        end

        local t2: {foo: BaseClass} = {foo=BaseClass.New()}
        t2.foo = AnotherChild.New()
        g(t2) -- line 13.  Breaks soundness
    `,
    expect: [{ errors: 2 }, { error: 0, line: 6 }, { error: 1, line: 13 }],
  },
  {
    name: "table_indexers_are_invariant",
    fixture: "ExternTypeFixture",
    source: `
        function f(a: {[number]: BaseClass})
            a[1] = AnotherChild.New()
        end

        local t: {[number]: ChildClass}
        f(t) -- line 6.  Breaks soundness.

        function g(t: {[number]: ChildClass})
        end

        local t2: {[number]: BaseClass} = {BaseClass.New()}
        t2[1] = AnotherChild.New()
        g(t2) -- line 13.  Breaks soundness
    `,
    expect: [{ errors: 2 }, { error: 0, line: 6 }, { error: 1, line: 13 }],
  },
  {
    name: "table_class_unification_reports_sane_errors_for_missing_properties",
    fixture: "ExternTypeFixture",
    ignoreMissingAnnotations: true,
    source: `
        function foo(bar)
            bar.Y = 1 -- valid
            bar.x = 2 -- invalid, wanted 'X'
            bar.w = 2 -- invalid
        end

        local a: Vector2
        foo(a)
    `,
    expect: [
      { errors: 1 },
      { error: 0, message: "Expected this to be '{ Y: number, w: number, x: number }', but got 'Vector2'" },
    ],
  },
  {
    name: "class_unification_type_mismatch_is_correct_order",
    fixture: "ExternTypeFixture",
    source: `
        local p: BaseClass
        local foo: number = p
        local foo2: BaseClass = 1
    `,
    expect: [
      { errors: 2 },
      { error: 0, message: "Expected this to be 'number', but got 'BaseClass'" },
      { error: 1, message: "Expected this to be 'BaseClass', but got 'number'" },
    ],
  },
  {
    name: "optional_class_field_access_error",
    fixture: "ExternTypeFixture",
    source: `
local b: Vector2? = nil
local a = b.X + b.Z

b.X = 2 -- real Vector2.X is also read-only
    `,
    expect: [
      { errors: 4 },
      { error: 0, message: "Value of type 'Vector2?' could be nil" },
      { error: 1, message: "Value of type 'Vector2?' could be nil" },
      { error: 2, message: "Key 'Z' not found in external type 'Vector2'" },
      { error: 3, message: "Value of type 'Vector2?' could be nil" },
    ],
  },
  {
    name: "detailed_class_unification_error",
    fixture: "ExternTypeFixture",
    ignoreMissingAnnotations: true,
    source: `
local function foo(v)
    return v.X :: number + string.len(v.Y)
end

local a: Vector2
local b = foo
b(a)
    `,
    expect: [
      { errors: 1 },
      {
        error: 0,
        message: "Expected this to be '{ read X: unknown, read Y: string }', but got 'Vector2'; \nExpected property `Y` to be `string`, but got `number`",
      },
    ],
  },
  {
    name: "class_type_mismatch_with_name_conflict",
    fixture: "ExternTypeFixture",
    source: `
local i = ChildClass.New()
type ChildClass = { x: number }
local a: ChildClass = i
    `,
    expect: [
      { errors: 1 },
      { error: 0, message: "Expected this to be 'ChildClass' from 'MainModule', but got 'ChildClass' from 'Test'" },
    ],
  },
  {
    name: "intersections_of_unions_of_extern_types",
    fixture: "ExternTypeFixture",
    source: `
        local x : (BaseClass | Vector2) & (ChildClass | AnotherChild)
        local y : (ChildClass | AnotherChild)
        x = y
        y = x
    `,
    expect: [{ errors: 0 }],
  },
  {
    name: "unions_of_intersections_of_extern_types",
    fixture: "ExternTypeFixture",
    source: `
        local x : (BaseClass & ChildClass) | (BaseClass & AnotherChild) | (BaseClass & Vector2)
        local y : (ChildClass | AnotherChild)
        x = y
        y = x
    `,
    expect: [{ errors: 0 }],
  },
  {
    name: "index_instance_property",
    fixture: "ExternTypeFixture",
    source: `
        local function execute(object: BaseClass, name: string)
            print(object[name])
        end
    `,
    expect: [
      { errors: 1 },
      { error: 0, message: "Attempting a dynamic property access on type 'BaseClass' is unsafe and may cause exceptions at runtime" },
    ],
  },
  {
    name: "index_instance_property_nonstrict",
    fixture: "ExternTypeFixture",
    source: `
        --!nonstrict

        local function execute(object: BaseClass, name: string)
            print(object[name])
        end
    `,
    expect: [{ errors: 0 }],
  },
  {
    name: "type_mismatch_invariance_required_for_error",
    fixture: "ExternTypeFixture",
    source: `
type A = { x: ChildClass }
type B = { x: BaseClass }

local a: A = { x = ChildClass.New() }
local b: B = a
    `,
    expect: [
      { errors: "some" },
      {
        error: 0,
        message: "Expected this to be 'B', but got 'A'; \nExpected property `x` to be exactly `BaseClass`, but got `ChildClass`",
      },
    ],
  },
  {
    name: "optional_class_casts_work_in_new_solver",
    fixture: "ExternTypeFixture",
    flags: { DebugLuauForceOldSolver: false },
    source: `
        type A = { x: ChildClass }
        type B = { x: BaseClass }

        local a = { x = ChildClass.New() } :: A
        local opt_a = a :: A?
        local b = { x = BaseClass.New() } :: B
        local opt_b = b :: B?
        local b_from_a = a :: B
        local b_from_opt_a = opt_a :: B
        local opt_b_from_a = a :: B?
        local opt_b_from_opt_a = opt_a :: B?
        local a_from_b = b :: A
        local a_from_opt_b = opt_b :: A
        local opt_a_from_b = b :: A?
        local opt_a_from_opt_b = opt_b :: A?
    `,
    expect: [{ errors: 0 }],
  },
  {
    name: "callable_extern_types",
    fixture: "ExternTypeFixture",
    source: `
        local x : CallableClass
        local y = x("testing")
    `,
    expect: [{ errors: 0 }, { type: "y", equals: "number" }],
  },
  {
    name: "indexable_extern_types",
    fixture: "ExternTypeFixture",
    checks: [
      {
        source: `
            local x : IndexableClass
            local y = x.stringKey
        `,
        expect: [{ errors: 0 }],
      },
      {
        source: `
            local x : IndexableClass
            local y = x["stringKey"]
        `,
        expect: [{ errors: 0 }],
      },
      {
        source: `
            local x : IndexableClass
            local str : string
            local y = x[str]            -- Index with a non-const string
        `,
        expect: [{ errors: 0 }],
      },
      {
        source: `
            local x : IndexableClass
            local y = x[7]              -- Index with a numeric key
        `,
        expect: [{ errors: 0 }],
      },
      {
        source: `
            local x : IndexableClass
            x.stringKey = 42
        `,
        expect: [{ errors: 0 }],
      },
      {
        source: `
            local x : IndexableClass
            x["stringKey"] = 42
        `,
        expect: [{ errors: 0 }],
      },
      {
        source: `
            local x : IndexableClass
            local str : string
            x[str] = 42                 -- Index with a non-const string
        `,
        expect: [{ errors: 0 }],
      },
      {
        source: `
            local x : IndexableClass
            x[1] = 42                   -- Index with a numeric key
        `,
        expect: [{ errors: 0 }],
      },
      {
        source: `
            local x : IndexableClass
            local y = x[true]
        `,
        expect: [{ error: 0, message: "Expected this to be 'number | string', but got 'boolean'" }],
      },
      {
        source: `
            local x : IndexableClass
            x[true] = 42
        `,
        expect: [{ error: 0, message: "Expected this to be 'number | string', but got 'boolean'" }],
      },
      {
        source: `
            local x : IndexableClass
            x.key = "string value"
        `,
        expect: [],
      },
      {
        source: `
            local x : IndexableClass
            local str : string = x.key
        `,
        expect: [{ error: 0, message: "Expected this to be 'string', but got 'number'" }],
      },
      {
        source: `
            local x : IndexableNumericKeyClass
            x.key = 1
        `,
        expect: [{ error: 0, message: "Key 'key' not found in external type 'IndexableNumericKeyClass'" }],
      },
      {
        source: `
            local x : IndexableNumericKeyClass
            x["key"] = 1
        `,
        expect: [{ error: 0, message: "Key 'key' not found in external type 'IndexableNumericKeyClass'" }],
      },
      {
        source: `
            local x : IndexableNumericKeyClass
            local str : string
            x[str] = 1                  -- Index with a non-const string
        `,
        expect: [{ error: 0, message: "Expected this to be 'number', but got 'string'" }],
      },
      {
        source: `
            local x : IndexableNumericKeyClass
            local y = x.key
        `,
        expect: [{ error: 0, message: "Key 'key' not found in external type 'IndexableNumericKeyClass'" }],
      },
      {
        source: `
            local x : IndexableNumericKeyClass
            local y = x["key"]
        `,
        expect: [{ error: 0, message: "Key 'key' not found in external type 'IndexableNumericKeyClass'" }],
      },
      {
        source: `
            local x : IndexableNumericKeyClass
            local str : string
            local y = x[str]            -- Index with a non-const string
        `,
        expect: [{ error: 0, message: "Expected this to be 'number', but got 'string'" }],
      },
    ],
  },
  {
    name: "read_write_class_properties",
    fixture: "Fixture",
    flags: { DebugLuauForceOldSolver: false },
    setup: ["readWriteExternTypes"],
    source: `
        script.Parent.Part.BrickColor = 0xFFFFFF
        script.Parent.Part.Parent = script
    `,
    expect: [
      { errors: 1 },
      { error: 0, location: [1, 40, 1, 48] },
      { error: 0, code: "TypeMismatch" },
      { diagnosticType: [0, "wantedType"], sameAs: { builtin: "string" } },
      { error: 0, code: "TypeMismatch" },
      { diagnosticType: [0, "givenType"], sameAs: { builtin: "number" } },
      { error: 0, code: "TypeMismatch" },
    ],
  },
  {
    name: "cannot_index_a_class_with_no_indexer",
    fixture: "ExternTypeFixture",
    source: `
        local a = BaseClass.New()

        local c = a[1]
    `,
    expect: [
      { errors: 1 },
      { error: 0, code: "DynamicPropertyLookupOnExternTypesUnsafe" },
      { type: "c", sameAs: { builtin: "error" } },
    ],
  },
  {
    name: "cyclic_tables_are_assumed_to_be_compatible_with_extern_types",
    fixture: "ExternTypeFixture",
    ignoreMissingAnnotations: true,
    source: `
        local c = BaseClass.New()

        function requiresNothing() end

        function onTouch(other)
            requiresNothing(other:BaseMethod(0))
            print(other.BaseField)
        end

        c.Touched:Connect(onTouch)
    `,
    expect: [{ errors: 0 }],
  },
  {
    name: "ice_while_checking_script_due_to_scopes_not_being_solver_agnostic",
    fixture: "ExternTypeFixture",
    flags: { DebugLuauForceOldSolver: true },
    setup: ["newSolver"],
    source: `
local function ExitSeat(player, character, seat, weld)
    --Find vehicle model
    local model
    local newParent = seat
    repeat
        model = newParent
        newParent = model.Parent
    until newParent.ClassName ~= "Model"
    local part, _ = Raycast(seat.Position, dir, dist, {character, model})
end
`,
    expect: [{ errors: "some" }],
  },
  {
    name: "extern_type_check_missing_key",
    fixture: "Fixture",
    flags: { DebugLuauForceOldSolver: false },
    definitions: [`
        declare extern type Foobar with
            Enabled: boolean
            function Disable(self): ()
        end
    `],
    source: `
        local isUsingGamepad = false
        local isModalVisible = false

        local function updateGamepadCursor(foo: Foobar)
            local shouldEnableCursor = isUsingGamepad and isModalVisible

            if foo.IsEnabled == shouldEnableCursor then
                return
            end

            if not shouldEnableCursor then
                foo:Disable()
            end
        end
    `,
    expect: [{ errors: 1 }, { error: 0, code: "UnknownProperty", fields: { key: "IsEnabled" } }],
  },
  {
    name: "extern_type_check_present_key_in_superclass",
    fixture: "Fixture",
    flags: { DebugLuauForceOldSolver: false },
    definitions: [`
        declare extern type FoobarParent with
            IsEnabled: boolean
        end
        declare extern type Foobar extends FoobarParent with
            function Disable(self): ()
        end
    `],
    source: `
        local isUsingGamepad = false
        local isModalVisible = false

        local function updateGamepadCursor(foo: Foobar)
            local shouldEnableCursor = isUsingGamepad and isModalVisible

            if foo.IsEnabled == shouldEnableCursor then
                return
            end

            if not shouldEnableCursor then
                foo:Disable()
            end
        end
    `,
    expect: [{ errors: 0 }],
  },
  {
    name: "extern_type_check_key_becomes_never",
    fixture: "BuiltinsFixture",
    flags: { DebugLuauForceOldSolver: false },
    definitions: [`
        declare extern type Foobar with
            IsEnabled: string
        end

        declare extern type Bing with
            IsEnabled: number
        end
    `],
    ignoreMissingAnnotations: true,
    source: `
        local function update(foo: Foobar | Bing)
            assert(type(foo.IsEnabled) == "number")
            return foo
        end
    `,
    expect: [{ errors: 0 }, { type: "update", equals: "(Bing | Foobar) -> Bing" }],
  },
  {
    name: "extern_type_check_key_becomes_intersection",
    fixture: "BuiltinsFixture",
    flags: { DebugLuauForceOldSolver: false },
    definitions: [`
        declare extern type Foobar with
            IsEnabled: string | boolean
        end
    `],
    ignoreMissingAnnotations: true,
    source: `
        local function update(foo: Foobar)
            assert(type(foo.IsEnabled) == "string")
            return foo
        end
    `,
    expect: [{ errors: 0 }, { type: "update", equals: "(Foobar) -> Foobar & { read IsEnabled: string }" }],
  },
  {
    name: "extern_type_check_key_superset",
    fixture: "BuiltinsFixture",
    flags: { DebugLuauForceOldSolver: false },
    definitions: [`
        declare extern type Foobar with
            IsEnabled: string
        end
    `],
    ignoreMissingAnnotations: true,
    source: `
        local function update(foo: Foobar)
            assert(type(foo.IsEnabled) == "string" or type(foo.IsEnabled) == "number")
            return foo
        end
    `,
    expect: [{ errors: 0 }, { type: "update", equals: "(Foobar) -> Foobar" }],
  },
  {
    name: "extern_type_check_key_idempotent",
    fixture: "BuiltinsFixture",
    flags: { DebugLuauForceOldSolver: false },
    definitions: [`
        declare extern type Foobar with
            IsEnabled: string
        end
    `],
    ignoreMissingAnnotations: true,
    source: `
        local function update(foo: Foobar)
            assert(type(foo.IsEnabled) == "string")
            return foo
        end
    `,
    expect: [{ errors: 0 }, { type: "update", equals: "(Foobar) -> Foobar" }],
  },
  {
    name: "extern_type_intersect_with_table_indexer",
    fixture: "BuiltinsFixture",
    flags: { DebugLuauForceOldSolver: false },
    source: `
        local function f(obj: { [any]: any }, functionName: string)
            if typeof(obj) == "userdata" then
                local _ = obj[functionName]
            end
        end
    `,
    expect: [{ errors: 0 }, { typeAt: [3, 28], equals: "userdata & { [any]: any }" }],
  },
  {
    name: "extern_type_with_indexer_intersect_table",
    fixture: "BuiltinsFixture",
    flags: { DebugLuauForceOldSolver: false },
    definitions: [`
        declare extern type Foobar with
            [string]: unknown
        end
    `],
    ignoreMissingAnnotations: true,
    source: `
        local function update(obj: Foobar)
            assert(typeof(obj.Baz) == "number")
            return obj
        end
    `,
    expect: [{ errors: 0 }, { type: "update", equals: "(Foobar) -> Foobar & { read Baz: number }" }],
  },
  {
    name: "extern_type_is_not_subtype_of_table",
    fixture: "BuiltinsFixture",
    definitions: [`
        declare extern type Color3 with
        end
    `],
    source: `
        local function f(c: Color3): { Color3 }
            return c
        end
    `,
    expect: [
      { errors: 1 },
      { error: 0, code: "TypeMismatch", fields: { givenType: "Color3" } },
      { error: 0, code: "TypeMismatch", fields: { wantedType: "{Color3}" } },
    ],
  },
  {
    name: "extern_type_overload",
    fixture: "BuiltinsFixture",
    definitions: [`
        declare extern type Color3 with
        end
    `],
    source: `
        local f : ((Color3) -> ()) & (({Color3}) -> ())
        local c: Color3
        f(c)
    `,
    expect: [{ errors: 0 }],
  },
  {
    name: "extern_type_indexer_interactions",
    fixture: "BuiltinsFixture",
    flags: { DebugLuauForceOldSolver: false },
    definitions: [`
        declare extern type Container with
            [string | number]: boolean | string
        end

        declare extern type Point with
            X: number
            Y: number
        end
    `],
    source: `
        local c: Container
        local p: Point
        local _: { [ string | number ]: boolean | string } = c -- OK
        local _: { [string]: boolean | string } = c -- not OK
        local _: { [ string | number ]: boolean } = c -- not OK
        local _: { [string]: number } = p -- not OK
    `,
    expect: [
      { errors: 3 },
      { error: 0, code: "TypeMismatch" },
      { error: 1, code: "TypeMismatch" },
      { error: 2, code: "TypeMismatch" },
    ],
  },
  {
    name: "extern_type_intersection_with_table_type_1",
    fixture: "BuiltinsFixture",
    flags: { DebugLuauForceOldSolver: false },
    definitions: [`
        declare extern type Instance with
            name: string
        end

        declare extern type WithBrushes extends Instance with
            brushes: Instance
        end
    `],
    source: `
        function take(thing: WithBrushes & { brushes: Instance })
            print(thing)
            print(thing.brushes.name)
        end
    `,
    expect: [{ errors: 0 }, { typeAt: [2, 18], equals: "WithBrushes & { brushes: Instance }" }],
  },
  {
    name: "extern_type_intersection_with_table_type_2",
    fixture: "BuiltinsFixture",
    flags: { DebugLuauForceOldSolver: false },
    definitions: [`
        declare extern type Instance with
            name: string
        end

        declare extern type WithBrushes extends Instance with
            brushes: Instance
        end
    `],
    source: `
        function take(thing: Instance & { brushes: Instance })
            print(thing)
            print(thing.brushes.name)
        end
    `,
    expect: [{ errors: 0 }, { typeAt: [2, 18], equals: "Instance & { brushes: Instance }" }],
  },
  {
    name: "table_intersected_against_extern_type_1",
    fixture: "BuiltinsFixture",
    flags: { LuauAllowIntersectionOfOneTableWithExtern: true },
    definitions: [`
        declare extern type Frame with
        end
    `],
    source: `
        type BIG_FRAME = {something: Frame} & Frame
        type context<O> = {_object: O}

        local big_context: context<BIG_FRAME>

        local function fn<O>(p: context<O>)
        end

        fn(big_context)
    `,
    expect: [{ errors: 0 }],
  },
  {
    name: "table_intersected_against_extern_type_2",
    fixture: "BuiltinsFixture",
    flags: { LuauAllowIntersectionOfOneTableWithExtern: true },
    definitions: [`
        declare extern type Folder with
        end
    `],
    ignoreMissingAnnotations: true,
    source: `
        local World : { [number]: { PlayerData: { Settings: { Audio: {} & Folder } } } }

        local function Spread(Id: number)
            local Ownership = World[Id]
            assert(Ownership)
            return Ownership
        end
    `,
    expect: [
      { errors: 0 },
      { type: "Spread", equals: "(number) -> { PlayerData: { Settings: { Audio: Folder & {  } } } }" },
    ],
  },
]);
