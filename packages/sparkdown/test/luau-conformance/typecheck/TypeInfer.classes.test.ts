import { portUpstreamFile } from "./portedCases";

portUpstreamFile("TypeInfer.classes.test.cpp", [
  {
    name: "classes_arent_in_old_solver",
    fixture: "Fixture",
    flags: { DebugLuauUserDefinedClasses: true, DebugLuauForceOldSolver: true },
    skip: { newSolver: "sets DebugLuauForceOldSolver, so upstream runs it on the old solver only" },
    unparsed: { divergence: "No `class` declarations" },
    source: ` class Point end `,
    expect: [
      { errors: 1 },
      { error: 0, code: "GenericError" },
      { error: 0, code: "GenericError", fields: { message: "class keyword is illegal here" } },
    ],
  },
  {
    name: "export_class_isnt_in_old_solver",
    fixture: "Fixture",
    flags: { DebugLuauUserDefinedClasses: true, DebugLuauForceOldSolver: true },
    skip: { newSolver: "sets DebugLuauForceOldSolver, so upstream runs it on the old solver only" },
    unparsed: { divergence: "No `class` declarations" },
    source: ` export class Point end `,
    expect: [
      { errors: 1 },
      { error: 0, code: "GenericError" },
      { error: 0, code: "GenericError", fields: { message: "class keyword is illegal here" } },
    ],
  },
  {
    name: "empty_class",
    fixture: "ClassesFixture",
    unparsed: { divergence: "No `class` declarations" },
    source: ` class Point end `,
    expect: [{ errors: 0 }],
  },
  {
    name: "class_decl",
    fixture: "ClassesFixture",
    unparsed: { divergence: "No `class` declarations" },
    source: `
        class Point
            public x: number
            public y: number
        end

        local p = Point.new { x = 2, y = 3 }

        local x = p.x
        local y = p.y
    `,
    expect: [
      { errors: 0 },
      { alias: "Point", equals: "Point" },
      { alias: "Point", kind: "ExternType" },
      { type: "p", equals: "Point" },
      { type: "x", equals: "number" },
      { type: "y", equals: "number" },
    ],
  },
  {
    name: "point_class",
    fixture: "ClassesFixture",
    unparsed: { divergence: "No `class` declarations" },
    source: `
        class Point
            public x: number
            public y: number

            function length(self): number
                return 100
            end

            function __init(self, x: number, y: number)
                self.x = x
                self.y = y
            end
        end

        local p = Point.new(2, 3)
        local len = p:length()
    `,
    expect: [
      { errors: 0 },
      { type: "p", kind: "ExternType" },
      { type: "p", equals: "Point" },
      { type: "len", equals: "number" },
    ],
  },
  {
    name: "self_argument_has_self_type",
    fixture: "ClassesFixture",
    unparsed: { divergence: "No `class` declarations" },
    source: `
        class I
            function m(self): I
                return self
            end
        end

        local i = I.new{}
        local i2 = i:m()
    `,
    expect: [{ errors: 0 }, { type: "i2", equals: "I" }],
  },
  {
    name: "Point_tostring",
    fixture: "ClassesFixture",
    flags: { DebugLuauUserDefinedClasses: true },
    unparsed: { divergence: "No `class` declarations" },
    source: `
class Point
    public x
    public y
    function __tostring(self): string
        return \`Point(x={self.x}, y={self.y})\`
    end
end

local p = Point.new { x = 1, y = 2 }
local _ = tostring(p)
    `,
    expect: [{ errors: 0 }],
  },
  {
    name: "Point_eq_mm",
    fixture: "ClassesFixture",
    unparsed: { divergence: "No `class` declarations" },
    source: `
class Point
    public x
    public y

    function __eq(self, other: Point): boolean
        return self.x == other.x and self.y == other.y
    end
    function zero(): Point
        return Point.new { x = 0, y = 0 }
    end
end

local p1 = Point.new { x = 1, y = 2 }
local p2 = Point.new { x = 1, y = 2 }
local _ = p1 == p2
local _ = p1 ~= Point.zero()
`,
    expect: [{ errors: 0 }],
  },
  {
    name: "Box_Point_no_eq",
    fixture: "ClassesFixture",
    unparsed: { divergence: "No `class` declarations" },
    source: `
class Point
    public x
    public y
end


class Box
    public x
end

local p1 = Point.new { x = 1, y = 2 }
local p2 = Box.new { x = 1 }
local _ = p1 == p1
-- This one too
local _ = p1 ~= p2
local _ = Box == Box
-- This line should error...
local _ = Point ~= Box
`,
    expect: [
      { errors: 2 },
      { error: 0, code: "CannotCompareUnrelatedTypes" },
      { error: 1, code: "CannotCompareUnrelatedTypes" },
      { error: 0, line: 15 },
      { error: 1, line: 18 },
    ],
  },
  {
    name: "class_mm",
    fixture: "ClassesFixture",
    unparsed: { divergence: "No `class` declarations" },
    source: `
class Point
    function __add(self, other: unknown)
    end
end

local p = Point.new {}
p:__add()
`,
    expect: [{ errors: 0 }],
  },
  {
    name: "class_structure",
    fixture: "ClassesFixture",
    unparsed: { divergence: "No `class` declarations" },
    source: `
class Point
    public x
    public y

    function magnitude(self): number
        return sqrt(self.x * self.x + self.y * self.y)
    end

    function zero(): Point
        return Point.new { x = 0, y = 0 }
    end

    function __tostring(self): string
        return \`Point(x={self.x}, y={self.y})\`
    end

end

local p = Point
`,
    expect: [
      { errors: 0 },
      { type: "p", kind: "ExternType" },
      { type: "p", path: [{ parent: true }], sameAs: { builtin: "class" } },
      { type: "p", hasProperty: ["zero"] },
      { type: "p", hasProperty: ["new"] },
    ],
  },
  {
    name: "isinstance_refines_unknown_value",
    fixture: "ClassesFixture",
    flags: { LuauIntegerType2: true },
    unparsed: { divergence: "No `class` declarations" },
    source: `
class Point
    public x
end

local function f(v: unknown)
    if class.isinstance(v, Point) then
        local s = v
    else
        local s = v
    end
end
`,
    expect: [
      { errors: 0 },
      { typeAt: [7, 18], equals: "Point" },
      { typeAt: [9, 18], equals: "((userdata & ~Point) | boolean | buffer | function | integer | number | string | table | thread)?" },
    ],
  },
  {
    name: "isinstance_refines_union_value",
    fixture: "ClassesFixture",
    unparsed: { divergence: "No `class` declarations" },
    source: `
class Point
    public x
end

local function f(v: Point | string)
    if class.isinstance(v, Point) then
        local s = v
    else
        local s = v
    end
end
`,
    expect: [{ errors: 0 }, { typeAt: [7, 18], equals: "Point" }, { typeAt: [9, 18], equals: "string" }],
  },
  {
    name: "not_isinstance_refines_union",
    fixture: "ClassesFixture",
    unparsed: { divergence: "No `class` declarations" },
    source: `
class Point
    public x
end

local function f(v: Point | string)
    if not class.isinstance(v, Point) then
        local s = v
    else
        local s = v
    end
end
`,
    expect: [{ errors: 0 }, { typeAt: [7, 18], equals: "string" }, { typeAt: [9, 18], equals: "Point" }],
  },
  {
    name: "not_isinstance_refines_unknown",
    fixture: "ClassesFixture",
    unparsed: { divergence: "No `class` declarations" },
    source: `
class Point
    public x
end

local function f(v: unknown)
    if not class.isinstance(v, Point) then
        local s = v
    else
        local s = v
    end
end
`,
    expect: [{ errors: 0 }, { typeAt: [9, 18], equals: "Point" }],
  },
  {
    name: "isinstance_refines_optional_property",
    fixture: "ClassesFixture",
    unparsed: { divergence: "No `class` declarations" },
    source: `
class Point
    public x
end

local function f(t: { x: Point? })
    if t.x and class.isinstance(t.x, Point) then
        local s = t.x
    end
end
`,
    expect: [{ errors: 0 }, { typeAt: [7, 20], equals: "Point" }],
  },
  {
    name: "isinstance_refines_property_already_typed",
    fixture: "ClassesFixture",
    unparsed: { divergence: "No `class` declarations" },
    source: `
class Point
    public x
end

local function f(t: { x: Point })
    if class.isinstance(t.x, Point) then
        local s = t.x
    end
end
`,
    expect: [{ errors: 0 }, { typeAt: [7, 20], equals: "Point" }],
  },
  {
    name: "isinstance_refines_imported_class",
    fixture: "ClassesFixture",
    flags: { LuauExportValueSyntax: true, LuauExportValueTypecheck: true },
    module: "game/B",
    moduleSources: {
      "game/A": `
        export class Point
            public x: number
        end
    `,
    },
    unparsedModules: { "game/A": { divergence: "No `class` declarations" } },
    source: `
        local A = require(game.A)

        local x : unknown = (A.Point.new { x = 0 } ) :: any
        if class.isinstance(x, A.Point) then
            local y = x
        end
    `,
    expect: [{ errors: 0 }, { typeAt: [5, 22], module: "game/B", equals: "Point" }],
  },
  {
    name: "isinstance_refines_imported_class_but_not_a_class",
    fixture: "ClassesFixture",
    flags: { LuauExportValueSyntax: true, LuauExportValueTypecheck: true },
    shareFixture: true,
    checks: [
      {
        module: "game/A",
        unparsed: { divergence: "No `class` declarations" },
        source: `
        export class Point
            public x: number
        end

        export const notAPoint = nil
    `,
        expect: [],
      },
      {
        module: "game/B",
        source: `
        local A = require(game.A)

        local x : unknown = (A.Point.new { x = 0 } ) :: any
        if class.isinstance(x, A.notAPoint) then
            local y = x
        end
    `,
        expect: [
          { errors: 1 },
          { anyError: "TypeMismatch" },
          { error: 0, code: "TypeMismatch", fields: { wantedType: "class" } },
          { error: 0, code: "TypeMismatch", fields: { givenType: "nil" } },
        ],
      },
    ],
  },
  {
    name: "typed_self_parameter_after_class_declaration",
    fixture: "ClassesFixture",
    unparsed: { divergence: "No `class` declarations" },
    source: `
        class Q
            function f(self: number) end
        end
    `,
    expect: [
      { errors: 2 },
      { error: 0, code: "SyntaxError" },
      { error: 0, code: "SyntaxError", fields: { message: "The 'self' parameter cannot have a type annotation" } },
      { error: 1, code: "TypeMismatch" },
      { error: 1, code: "TypeMismatch", fields: { wantedType: "number" } },
      { error: 1, code: "TypeMismatch", fields: { givenType: "Q" } },
    ],
  },
  {
    name: "typeof_class_prop_ice",
    fixture: "ClassesFixture",
    unparsed: { divergence: "No `class` declarations" },
    source: `
        local x = 1
        class Foo
            public bar: typeof(x)
        end
    `,
    expect: [{ errors: 0 }],
  },
  {
    name: "typeof_indexing_ice_in_class_prop_typeof",
    fixture: "ClassesFixture",
    unparsed: { divergence: "No `class` declarations" },
    source: `
local A = ""
class B
    public C: { _: typeof(A.D) }
end
    `,
    expect: [
      { errors: 1 },
      { error: 0, code: "UnknownProperty" },
      { error: 0, code: "UnknownProperty", fields: { key: "D" } },
    ],
  },
  {
    name: "class_refers_to_later_type_alias",
    fixture: "ClassesFixture",
    ignoreMissingAnnotations: true,
    unparsed: { divergence: "No `class` declarations" },
    source: `
        class Foo
            public bar: BarType
        end

        type BarType = number | string

        local function getbar(f: Foo)
            return f.bar
        end
    `,
    expect: [{ errors: 0 }, { type: "getbar", equals: "(Foo) -> number | string" }],
  },
  {
    name: "accept_read_only_tables",
    fixture: "ClassesFixture",
    ignoreMissingAnnotations: true,
    unparsed: { divergence: "No `class` declarations" },
    source: `
        class Foo
            public bar: number | string
        end

        local function ofnumbertbl(tbl: { bar: number })
            return Foo.new(tbl)
        end

        local function inference(tbl)
            return Foo.new(tbl)
        end
    `,
    expect: [
      { errors: 0 },
      { type: "ofnumbertbl", equals: "({ bar: number }) -> Foo" },
      { type: "inference", equals: "({ read bar: number | string }) -> Foo" },
    ],
  },
  {
    name: "fuzzy_classes_crash",
    fixture: "ClassesFixture",
    unparsed: { divergence: "No `class` declarations" },
    source: `
        class sqrt extends sqrt
        end
    `,
    expect: [{ errors: 0 }],
  },
  {
    name: "constructors_must_accept_self",
    fixture: "ClassesFixture",
    unparsed: { divergence: "No `class` declarations" },
    source: `
        class Point2
            public x: number
            public y: number

            function __init(x: number, y: number) end
        end

        class Point3
            function __init() end
        end
    `,
    expect: [
      { errors: 2 },
      { error: 0, code: "SyntaxError" },
      { error: 0, code: "SyntaxError", fields: { message: "__init's first parameter must be named 'self'." } },
      { error: 1, code: "SyntaxError" },
      { error: 1, code: "SyntaxError", fields: { message: "__init must have at least one parameter." } },
    ],
  },
  {
    name: "refer_to_uninitialized_field",
    fixture: "ClassesFixture",
    unparsed: { divergence: "No `class` declarations" },
    source: `
        local something

        class Foo
            public x: number
            function __init(self)
                something = self.x
            end
        end
    `,
    expect: [
      { errors: 1 },
      { error: 0, code: "UninitializedFieldAccess" },
      { error: 0, code: "UninitializedFieldAccess", fieldLocations: { fieldName: { present: true } } },
      { error: 0, code: "UninitializedFieldAccess", fields: { fieldName: "x" } },
    ],
  },
  {
    name: "refer_to_uninitialized_field_index_string_expr",
    fixture: "ClassesFixture",
    unparsed: { divergence: "No `class` declarations" },
    source: `
        local something

        class Foo
            public x: number
            function __init(self)
                something = self["x"]
            end
        end
    `,
    expect: [
      { errors: 1 },
      { error: 0, code: "UninitializedFieldAccess" },
      { error: 0, code: "UninitializedFieldAccess", fieldLocations: { fieldName: { present: true } } },
      { error: 0, code: "UninitializedFieldAccess", fields: { fieldName: "x" } },
    ],
  },
  {
    name: "refer_to_uninitialized_field_index_computed_index",
    fixture: "ClassesFixture",
    unparsed: { divergence: "No `class` declarations" },
    source: `
        local something

        class Foo
            public xy: number
            function __init(self)
                something = self["x" .. "y"]
            end
        end
    `,
    expect: [
      { errors: 2 },
      { error: 0, code: "DynamicPropertyLookupOnExternTypesUnsafe" },
      { error: 0, code: "DynamicPropertyLookupOnExternTypesUnsafe", fields: { ty: "Foo" } },
      { error: 1, code: "UninitializedFieldAccess" },
      { error: 1, code: "UninitializedFieldAccess", fieldLocations: { fieldName: { present: false } } },
    ],
  },
  {
    name: "reference_to_shadowed_self_is_absurd_but_ok",
    fixture: "ClassesFixture",
    unparsed: { divergence: "No `class` declarations" },
    source: `
        local something

        class Foo
            function __init(self)
                local self = {}
                something = self
            end
        end
    `,
    expect: [{ errors: 0 }],
  },
  {
    name: "self_referential_assign",
    fixture: "ClassesFixture",
    unparsed: { divergence: "No `class` declarations" },
    source: `
        class Foo
            public x: number
            public y: number
            function __init(self)
                self.x, self.y = self.y, self.x
            end
        end
    `,
    expect: [
      { errors: 2 },
      { error: 0, code: "UninitializedFieldAccess" },
      { error: 0, code: "UninitializedFieldAccess", fieldLocations: { fieldName: { present: true } } },
      { error: 1, code: "UninitializedFieldAccess" },
      { error: 1, code: "UninitializedFieldAccess", fieldLocations: { fieldName: { present: true } } },
      { error: { at: [5, 33] }, fields: { fieldName: "y" } },
      { error: { at: [5, 41] }, fields: { fieldName: "x" } },
    ],
  },
  {
    name: "conditional_assignment_is_not_yet_allowed",
    fixture: "ClassesFixture",
    unparsed: { divergence: "No `class` declarations" },
    source: `
        class Foo
            public x: number
            public y: number
            function __init(self, b: boolean)
                if b then
                    self.x = 0
                else
                    self.x = 2
                end
                self.y = self.x
            end
        end
    `,
    expect: [
      { errors: 1 },
      { error: 0, code: "UninitializedFieldAccess" },
      { error: 0, code: "UninitializedFieldAccess", fieldLocations: { fieldName: { present: true } } },
      { error: 0, code: "UninitializedFieldAccess", fields: { fieldName: "x" } },
    ],
  },
  {
    name: "ok_conditional_assignment",
    fixture: "ClassesFixture",
    unparsed: { divergence: "No `class` declarations" },
    source: `
        class Foo
            public x: number
            public y: number
            function __init(self, b: boolean)
                self.x = if b then 0 else 2
                self.y = self.x
            end
        end
    `,
    expect: [{ errors: 0 }],
  },
  {
    name: "all_fields_initialized_before_use",
    fixture: "ClassesFixture",
    unparsed: { divergence: "No `class` declarations" },
    source: `
        local something

        class Foo
            public x: number
            function __init(self)
                self.x = 5
                something = self.x
            end
        end
    `,
    expect: [{ errors: 0 }],
  },
  {
    name: "pass_self_before_initialization",
    fixture: "ClassesFixture",
    unparsed: { divergence: "No `class` declarations" },
    source: `
        local function doSomething(x: unknown) end

        class Foo
            public x: number
            function __init(self)
                doSomething(self)
                self.x = 0
            end
        end
    `,
    expect: [
      { errors: 1 },
      { error: 0, code: "UninitializedFieldAccess" },
      { error: 0, code: "UninitializedFieldAccess", fieldLocations: { fieldName: { present: false } } },
    ],
  },
  {
    name: "pass_self_after_initialization",
    fixture: "ClassesFixture",
    unparsed: { divergence: "No `class` declarations" },
    source: `
        local function doSomething(x: unknown) end

        class Foo
            public x: number
            function __init(self)
                self.x = 0
                doSomething(self)
            end
        end
    `,
    expect: [{ errors: 0 }],
  },
  {
    name: "read_nested_field_of_uninitialized",
    fixture: "ClassesFixture",
    unparsed: { divergence: "No `class` declarations" },
    source: `
        local something

        class Foo
            public x: {y: number}
            function __init(self)
                something = self.x.y
            end
        end
    `,
    expect: [
      { errors: 1 },
      { error: 0, code: "UninitializedFieldAccess" },
      { error: 0, code: "UninitializedFieldAccess", fieldLocations: { fieldName: { present: true } } },
      { error: 0, code: "UninitializedFieldAccess", fields: { fieldName: "x" } },
    ],
  },
  {
    name: "partial_initialization_order",
    fixture: "ClassesFixture",
    unparsed: { divergence: "No `class` declarations" },
    source: `
        local something

        class Foo
            public x: number
            public y: number
            function __init(self)
                self.x = 0
                something = self.x
                something = self.y
                self.y = 1
            end
        end
    `,
    expect: [
      { errors: 1 },
      { error: 0, code: "UninitializedFieldAccess" },
      { error: 0, code: "UninitializedFieldAccess", fieldLocations: { fieldName: { present: true } } },
      { error: 0, code: "UninitializedFieldAccess", fields: { fieldName: "y" } },
    ],
  },
  {
    name: "field_read_inside_closure",
    fixture: "ClassesFixture",
    unparsed: { divergence: "No `class` declarations" },
    source: `
        class Foo
            public x: number
            function __init(self)
                local f = function() return self.x end
                self.x = 0
            end
        end
    `,
    expect: [
      { errors: 1 },
      { error: 0, code: "UninitializedFieldAccess" },
      { error: 0, code: "UninitializedFieldAccess", fieldLocations: { fieldName: { present: true } } },
      { error: 0, code: "UninitializedFieldAccess", fields: { fieldName: "x" } },
    ],
  },
  {
    name: "shadowing_self_via_closure",
    fixture: "ClassesFixture",
    unparsed: { divergence: "No `class` declarations" },
    source: `
        class Foo
            public x: number
            function __init(self)
                local f = function(self) return self.x end
                self.x = 0
            end
        end
    `,
    expect: [{ errors: 0 }],
  },
  {
    name: "no_fields_no_errors",
    fixture: "ClassesFixture",
    unparsed: { divergence: "No `class` declarations" },
    source: `
        local function doSomething(x: any) end

        class Foo
            function __init(self)
                doSomething(self)
            end
        end
    `,
    expect: [{ errors: 0 }],
  },
  {
    name: "nilable_fields_dont_need_initialization",
    fixture: "ClassesFixture",
    unparsed: { divergence: "No `class` declarations" },
    source: `
        local function doSomething(...: any) end

        class Foo
            public x: number
            public y: number?
            public z: any
            public w: unknown
            function __init(self)
                doSomething(self.x, self.y, self.z, self.w)
            end
        end
    `,
    expect: [
      { errors: 1 },
      { error: 0, code: "UninitializedFieldAccess" },
      { error: 0, code: "UninitializedFieldAccess", fieldLocations: { fieldName: { present: true } } },
      { error: 0, code: "UninitializedFieldAccess", fields: { fieldName: "x" } },
    ],
  },
  {
    name: "unannotated_field_doesnt_need_initialization",
    fixture: "ClassesFixture",
    unparsed: { divergence: "No `class` declarations" },
    source: `
        class Foo
            public x
            public y: number
            function __init(self)
                self.y = 0
            end
        end
    `,
    expect: [{ errors: 0 }],
  },
  {
    name: "pass_self_with_nilable_fields_unassigned",
    fixture: "ClassesFixture",
    unparsed: { divergence: "No `class` declarations" },
    source: `
        local function doSomething(x: unknown) end

        class Foo
            public x: number
            public y: string?
            function __init(self)
                self.x = 0
                doSomething(self)
            end
        end
    `,
    expect: [{ errors: 0 }],
  },
  {
    name: "read_nilable_field_before_assign",
    fixture: "ClassesFixture",
    unparsed: { divergence: "No `class` declarations" },
    source: `
        local something

        class Foo
            public x: number?
            function __init(self)
                something = self.x
            end
        end
    `,
    expect: [{ errors: 0 }],
  },
  {
    name: "read_error_suppressing_field_before_assign",
    fixture: "ClassesFixture",
    unparsed: { divergence: "No `class` declarations" },
    source: `
        local something

        class Foo
            public x: string & any
            function __init(self)
                something = self.x
            end
        end
    `,
    expect: [{ errors: "some" }],
  },
  {
    name: "type_assertion_loophole",
    fixture: "ClassesFixture",
    unparsed: { divergence: "No `class` declarations" },
    source: `
        local something: any

        class Foo
            public x: number
            function __init(self)
                something = self :: Foo
                something = (self :: Foo).x
            end
        end
    `,
    expect: [{ errors: 0 }],
  },
  {
    name: "method_calls_require_full_initialization",
    fixture: "ClassesFixture",
    unparsed: { divergence: "No `class` declarations" },
    source: `
        class Foo
            public x: number
            function __init(self)
                self:increment()
            end

            function increment(self)
                self.x += 1
            end
        end
    `,
    expect: [
      { errors: 1 },
      { error: 0, code: "UninitializedFieldAccess" },
      { error: 0, code: "UninitializedFieldAccess", fieldLocations: { fieldName: { present: false } } },
    ],
  },
  {
    name: "method_calls_on_fully_initialized_instances_are_ok",
    fixture: "ClassesFixture",
    unparsed: { divergence: "No `class` declarations" },
    source: `
        class Foo
            public x: number
            function __init(self)
                self.x = 0
                self:increment()
            end

            function increment(self)
                self.x += 1
            end
        end
    `,
    expect: [{ errors: 0 }],
  },
  {
    name: "variadic_constructor",
    fixture: "ClassesFixture",
    unparsed: { divergence: "No `class` declarations" },
    source: `
        class Foo
            public values: {number}
            function __init(self, ...: number)
                self.values = {...}
            end
        end

        local f = Foo.new(3, 4, 5) -- OK
        local g = Foo.new(3, 4, 5, "six") -- Error
    `,
    expect: [{ errors: 1 }, { error: 0, line: 9 }],
  },
  {
    name: "variadic_constructor_with_leading_positional_arguments",
    fixture: "ClassesFixture",
    unparsed: { divergence: "No `class` declarations" },
    source: `
        class Foo
            public x: number
            public y: string
            public values: {number}
            function __init(self, x: number, y: string, ...: number)
                self.x = x
                self.y = y
                self.values = {...}
            end
        end

        local f = Foo.new(3, "four", 5) -- OK
        local g = Foo.new(3, "four", 5, "six") -- Error
    `,
    expect: [{ errors: 1 }, { error: 0, line: 13 }],
  },
  {
    name: "class_methods_should_be_annotated_except_for_self",
    fixture: "ClassesFixture",
    unparsed: { divergence: "No `class` declarations" },
    source: `
        class Foo
            public x: number

            function __init(self, x)
                self.x = x
            end

            function double(this)
                return Foo.new(this.x * 2)
            end

            function double2(self): Foo
                return Foo.new(self.x * 2)
            end
        end
    `,
    expect: [
      { errors: 3 },
      { error: 0, code: "TypeAnnotationRequired" },
      { error: 1, code: "UninhabitedTypeFunction" },
      { error: 2, code: "TypeAnnotationRequired" },
      { error: 0, line: 4 },
      { error: 1, line: 9 },
      { error: 2, line: 8 },
    ],
  },
  {
    name: "fuzzer_duplicate_class_definition",
    fixture: "ClassesFixture",
    unparsed: { divergence: "No `class` declarations" },
    source: `
        class l0
        end
        class l0
        end
    `,
    expect: [
      { errors: 1 },
      { error: 0, code: "SyntaxError" },
      { error: 0, code: "SyntaxError", fields: { message: "A class named 'l0' has already been declared in this module" } },
    ],
  },
  {
    name: "repeat_props",
    fixture: "ClassesFixture",
    unparsed: { divergence: "No `class` declarations" },
    source: `
class l0
    public foo
    public foo
end
`,
    expect: [
      { errors: 1 },
      { error: 0, code: "SyntaxError" },
      { error: 0, code: "SyntaxError", fields: { message: "Duplicate class member 'foo'" } },
    ],
  },
  {
    name: "repeat_class_methods",
    fixture: "ClassesFixture",
    unparsed: { divergence: "No `class` declarations" },
    source: `
class l0
    function foo()
    end
    function foo()
    end
end
`,
    expect: [
      { errors: 1 },
      { error: 0, code: "SyntaxError" },
      { error: 0, code: "SyntaxError", fields: { message: "Duplicate class member 'foo'" } },
    ],
  },
  {
    name: "repeat_nameless_class_methods",
    fixture: "ClassesFixture",
    unparsed: { divergence: "No `class` declarations" },
    source: `
class l0
    function  ()
    end
    function ()
    end
end
`,
    expect: [
      { errors: 3 },
      { error: 0, code: "SyntaxError" },
      { error: 0, code: "SyntaxError", fields: { message: "Expected identifier when parsing method name, got '('" } },
      { error: 1, code: "SyntaxError" },
      { error: 1, code: "SyntaxError", fields: { message: "Expected identifier when parsing method name, got '('" } },
      { error: 2, code: "SyntaxError" },
      { error: 2, code: "SyntaxError", fields: { message: "Duplicate class member '%error-id%'" } },
    ],
  },
  {
    name: "fuzzer_self_referential_class_definition",
    fixture: "ClassesFixture",
    unparsed: { divergence: "No `class` declarations" },
    source: `
        class l0
            public _:typeof(l0)
        end
    `,
    expect: [{ errors: 0 }, { type: "l0", kind: "ExternType" }],
  },
  {
    name: "instantiate_duplicate_class",
    fixture: "ClassesFixture",
    unparsed: { divergence: "No `class` declarations" },
    source: `
class l0
end
class l0
end
_ = l0 {  }
`,
    expect: [
      { errors: 3 },
      { error: 0, code: "SyntaxError" },
      { error: 0, code: "SyntaxError", fields: { message: "A class named 'l0' has already been declared in this module" } },
      { error: 1, code: "UnknownSymbol" },
      { error: 2, code: "CannotCallNonFunction" },
    ],
  },
  {
    name: "prop_with_typeof_reassigned_class",
    fixture: "ClassesFixture",
    flags: { LuauExportValueSyntax: true },
    unparsed: { divergence: "No `class` declarations" },
    source: `
class Animal end
Animal = nil
class l0
public _:typeof(Animal)
end
`,
    expect: [
      { errors: 1 },
      { error: 0, code: "SyntaxError" },
      {
        error: 0,
        code: "SyntaxError",
        fields: { message: "'Animal' refers to a class and cannot be used as a variable name (defined on line 2)" },
      },
    ],
  },
  {
    name: "class_that_shadows_a_type_alias",
    fixture: "ClassesFixture",
    unparsed: { divergence: "No `class` declarations" },
    source: `
        type AAA = { x: number }
        class AAA end
    `,
    expect: [
      { errors: 1 },
      { error: 0, code: "DuplicateTypeDefinition" },
      { error: 0, code: "DuplicateTypeDefinition", fields: { name: "AAA" } },
      { error: 0, code: "DuplicateTypeDefinition", fieldLocations: { previousLocation: { present: true } } },
    ],
  },
  {
    name: "typecheck_class_method_field_access",
    fixture: "BuiltinsFixture",
    flags: { DebugLuauForceOldSolver: false, DebugLuauUserDefinedClasses: true },
    unparsed: { divergence: "No `class` declarations" },
    source: `
        class Point
            public x: number?
            public y: number?
            function magnitude(self): number
                return math.sqrt(self.x * self.x + self.y * self.y)
            end
        end
    `,
    expect: [
      { errors: 4 },
      { error: 0, code: "UninhabitedTypeFunction" },
      { error: 0, code: "UninhabitedTypeFunction", fields: { ty: "mul<number?, number?>" } },
      { error: 1, code: "UninhabitedTypeFunction" },
      { error: 1, code: "UninhabitedTypeFunction", fields: { ty: "mul<number?, number?>" } },
      { error: 2, code: "UninhabitedTypeFunction" },
      { error: 2, code: "UninhabitedTypeFunction", fields: { ty: "mul<number?, number?>" } },
      { error: 3, code: "UninhabitedTypeFunction" },
      { error: 3, code: "UninhabitedTypeFunction", fields: { ty: "mul<number?, number?>" } },
    ],
  },
  {
    name: "typecheck_class_annotations",
    fixture: "BuiltinsFixture",
    flags: { DebugLuauForceOldSolver: false, DebugLuauUserDefinedClasses: true },
    unparsed: { divergence: "No `class` declarations" },
    source: `
        class Point
            public x: number
            public y: number
            public name: string
            function magnitude(self): string
                -- self.name is not a number
                self.name = self.x

                -- This function is declared to return string.
                return math.sqrt(self.x * self.x + self.y * self.y)
            end
        end
    `,
    expect: [{ errors: 2 }, { anyError: "TypeMismatch" }, { anyError: "TypePackMismatch" }],
  },
  {
    name: "read_unknown_property_from_class_object_or_instance",
    fixture: "ClassesFixture",
    unparsed: { divergence: "No `class` declarations" },
    source: `
        class Point
            public x: number
            public y: number

            function zero(): Point
                return Point.new {x=0, y=0}
            end
        end

        local p = Point.zero()
        local a = p.z
        local b = Point.z
    `,
    expect: [
      { errors: 2 },
      { error: 0, code: "UnknownProperty" },
      { error: 0, code: "UnknownProperty", fields: { key: "z" } },
      { error: 1, code: "UnknownProperty" },
      { error: 1, code: "UnknownProperty", fields: { key: "z" } },
    ],
  },
  {
    name: "writes_to_class_object_properties_are_forbidden",
    fixture: "ClassesFixture",
    unparsed: { divergence: "No `class` declarations" },
    source: `
        class Point
            public x: number
            public y: number

            function zero(): Point
                return Point.new {x=0, y=0}
            end

            function magnitude(self): number
                return 5 -- stochastic approximation for performance
            end
        end

        Point.magnitude = function(p: Point) return 3 end
        Point.zero = function() return Point.new { x = 1, y = 1 } end
        Point.one = function() return Point.new { x = 1, y = 1 } end
    `,
    expect: [
      { errors: 3 },
      { error: 0, code: "PropertyAccessViolation" },
      { error: 0, code: "PropertyAccessViolation", fields: { key: "magnitude" } },
      { error: 0, code: "PropertyAccessViolation", fields: { context: "CannotWrite" } },
      { error: 1, code: "PropertyAccessViolation" },
      { error: 1, code: "PropertyAccessViolation", fields: { key: "zero" } },
      { error: 1, code: "PropertyAccessViolation", fields: { context: "CannotWrite" } },
      { error: 2, code: "PropertyAccessViolation" },
      { error: 2, code: "PropertyAccessViolation", fields: { key: "one" } },
      { error: 2, code: "PropertyAccessViolation", fields: { context: "CannotWrite" } },
    ],
  },
  {
    name: "writes_to_unknown_class_instance_properties_are_forbidden",
    fixture: "ClassesFixture",
    unparsed: { divergence: "No `class` declarations" },
    source: `
        class Point
            public x: number
            public y: number

            function zero(): Point
                return Point.new {x=0, y=0}
            end

            function magnitude(self): number
                return 5 -- stochastic approximation for performance
            end
        end

        local p = Point.zero()

        p.magnitude = function(p: Point) return 3 end
        p.zero = function() return Point.new { x = 1, y = 1 } end
        p.one = function() return Point.new { x = 1, y = 1 } end

        p.__index = {}
    `,
    expect: [
      { errors: 4 },
      { error: 0, code: "PropertyAccessViolation" },
      { error: 0, code: "PropertyAccessViolation", fields: { key: "magnitude" } },
      { error: 0, code: "PropertyAccessViolation", fields: { context: "CannotWrite" } },
      { error: 1, code: "PropertyAccessViolation" },
      { error: 1, code: "PropertyAccessViolation", fields: { key: "zero" } },
      { error: 1, code: "PropertyAccessViolation", fields: { context: "CannotWrite" } },
      { error: 2, code: "PropertyAccessViolation" },
      { error: 2, code: "PropertyAccessViolation", fields: { key: "one" } },
      { error: 2, code: "PropertyAccessViolation", fields: { context: "CannotWrite" } },
      { error: 3, code: "PropertyAccessViolation" },
      { error: 3, code: "PropertyAccessViolation", fields: { key: "__index" } },
      { error: 3, code: "PropertyAccessViolation", fields: { context: "CannotWrite" } },
    ],
  },
]);
