import { portUpstreamFile } from "./portedCases";

portUpstreamFile("TypeInfer.definitions.test.cpp", [
  {
    name: "definition_file_simple",
    fixture: "Fixture",
    shareFixture: true,
    checks: [
      {
        load: `
        declare foo: number
        declare function bar(x: number): string
        declare foo2: typeof(foo)
    `,
        expect: [
          { loaded: true },
          { global: "foo", equals: "number" },
          { global: "bar", equals: "(number) -> string" },
          { global: "foo2", equals: "number" },
        ],
      },
      {
        source: `
        local x: number = foo - 1
        local y: string = bar(x)
        local z: number | string = x
        z = y
    `,
        expect: [{ errors: 0 }],
      },
    ],
  },
  {
    name: "definition_file_loading",
    fixture: "Fixture",
    shareFixture: true,
    checks: [
      {
        load: `
        declare foo: number
        export type Asdf = number | string
        declare function bar(x: number): string
        declare foo2: typeof(foo)
        declare function var(...: any): string
    `,
        expect: [
          { loaded: true },
          { global: "foo", equals: "number" },
          { globalAlias: "Asdf" },
          { globalAlias: "Asdf", equals: "number | string" },
          { global: "bar", equals: "(number) -> string" },
          { global: "foo2", equals: "number" },
          { global: "var", equals: "(...any) -> string" },
        ],
      },
      {
        source: `
        local x: number = foo + 1
        local y: string = bar(x)
        local z: Asdf = x
        z = y
    `,
        expect: [{ errors: 0 }],
      },
    ],
  },
  {
    name: "load_definition_file_errors_do_not_pollute_global_scope",
    fixture: "Fixture",
    shareFixture: true,
    checks: [
      {
        load: `
        declare foo
    `,
        expect: [{ loaded: false, parseErrors: 1 }, { global: "foo", absent: true }],
      },
      {
        load: `
        local foo: string = 123
        declare bar: typeof(foo)
    `,
        expect: [{ loaded: false }, { global: "bar", absent: true }],
      },
    ],
  },
  {
    name: "definition_file_extern_types",
    fixture: "Fixture",
    definitions: [`
        declare extern type Foo with
            X: number

            function inheritance(self): number
        end

        declare extern type Bar extends Foo with
            Y: number

            function foo(self, x: number): number
            function foo(self, x: string): string

            function __add(self, other: Bar): Bar
        end
    `],
    source: `
        local x: Bar
        local prop: number = x.Y
        local inheritedProp: number = x.X
        local method: number = x:foo(1)
        local method2: string = x:foo("string")
        local metamethod: Bar = x + x
        local inheritedMethod: number = x:inheritance()
    `,
    expect: [
      { errors: 0 },
      { type: "prop", equals: "number" },
      { type: "inheritedProp", equals: "number" },
      { type: "method", equals: "number" },
      { type: "method2", equals: "string" },
      { type: "metamethod", equals: "Bar" },
      { type: "inheritedMethod", equals: "number" },
    ],
  },
  {
    name: "class_definitions_cannot_overload_non_function",
    fixture: "Fixture",
    load: `
        declare extern type A with
            X: number
            X: string
        end
    `,
    expect: [
      { loaded: false, parseErrors: 0 },
      { errors: 2 },
      { error: 0, code: "GenericError" },
      { error: 0, code: "GenericError", fields: { message: "Cannot overload read type of non-function extern type member 'X'" } },
      { error: 1, code: "GenericError" },
      { error: 1, code: "GenericError", fields: { message: "Cannot overload write type of non-function extern type member 'X'" } },
    ],
  },
  {
    name: "class_definitions_cannot_extend_non_class",
    fixture: "Fixture",
    load: `
        type NotAClass = {}

        declare extern type Foo extends NotAClass with
        end
    `,
    expect: [
      { loaded: false, parseErrors: 0 },
      { errors: 1 },
      { error: 0, code: "GenericError" },
      { error: 0, code: "GenericError", fields: { message: "Cannot use non-class type 'NotAClass' as a superclass of class 'Foo'" } },
    ],
  },
  {
    name: "no_cyclic_defined_extern_types",
    fixture: "Fixture",
    load: `
        declare extern type Foo extends Bar with
        end

        declare extern type Bar extends Foo with
        end
    `,
    expect: [{ loaded: false }],
  },
  {
    name: "declaring_generic_functions",
    fixture: "Fixture",
    definitions: [`
        declare function f<a, b>(a: a, b: b): string
        declare function g<a..., b...>(...: a...): b...
        declare function h<a, b>(a: a, b: b): (b, a)
    `],
    source: `
        local x = f(1, true)
        local y: number, z: string = g("foo", 123)
        local w, u = h(1, true)

        local f = f
        local g = g
        local h = h
    `,
    expect: [
      { errors: 0 },
      { type: "x", equals: "string" },
      { type: "w", equals: "boolean" },
      { type: "u", equals: "number" },
      { type: "f", equals: "<a, b>(a, b) -> string" },
      { type: "g", equals: "<a..., b...>(a...) -> (b...)" },
      { type: "h", equals: "<a, b>(a, b) -> (b, a)" },
    ],
  },
  {
    name: "class_definition_function_prop",
    fixture: "Fixture",
    definitions: [`
        declare extern type Foo with
            X: (number) -> string
        end

        declare Foo: {
            new: () -> Foo
        }
    `],
    source: `
        local x: Foo = Foo.new()
        local prop = x.X
    `,
    expect: [{ errors: 0 }, { type: "prop", equals: "(number) -> string" }],
  },
  {
    name: "definition_file_class_function_args",
    fixture: "Fixture",
    definitions: [`
        declare extern type Foo with
            function foo1(self, x: number): number
            function foo2(self, x: number, y: string): number

            y: (a: number, b: string) -> string
        end

        declare Foo: {
            new: () -> Foo
        }
    `],
    source: `
        local x: Foo = Foo.new()
        local methodRef1 = x.foo1
        local methodRef2 = x.foo2
        local prop = x.y
    `,
    expect: [
      { errors: 0 },
      { type: "methodRef1", equals: "(self: Foo, x: number) -> number", options: { functionTypeArguments: true } },
      { type: "methodRef2", equals: "(self: Foo, x: number, y: string) -> number", options: { functionTypeArguments: true } },
      { type: "prop", equals: "(a: number, b: string) -> string", options: { functionTypeArguments: true } },
    ],
  },
  {
    name: "definitions_documentation_symbols",
    fixture: "Fixture",
    load: `
        declare x: string

        export type Foo = string | number

        declare extern type Bar with
            prop: string
        end

        declare y: {
            x: number,
        }
    `,
    expect: [
      { loaded: true },
      { global: "x" },
      { global: "x", bindingDocumentation: "@test/global/x" },
      { globalAlias: "Foo" },
      { globalAlias: "Foo", documentation: "@test/globaltype/Foo" },
      { globalAlias: "Bar" },
      { globalAlias: "Bar", documentation: "@test/globaltype/Bar" },
      { globalAlias: "Bar", kind: "ExternType" },
      { globalAlias: "Bar", hasProperty: ["prop"] },
      { globalAlias: "Bar", propertyDocumentation: { prop: "@test/globaltype/Bar.prop" } },
      { global: "y" },
      { global: "y", bindingDocumentation: "@test/global/y" },
      { global: "y", kind: "TableType" },
      { global: "y", hasProperty: ["x"] },
      { global: "y", propertyDocumentation: { x: "@test/global/y.x" } },
    ],
  },
  {
    name: "definitions_symbols_are_generated_for_recursively_referenced_types",
    fixture: "Fixture",
    load: `
        declare extern type MyClass with
            function myMethod(self)
        end

        declare function myFunc(): MyClass
    `,
    expect: [
      { loaded: true },
      { globalAlias: "MyClass" },
      { globalAlias: "MyClass", documentation: "@test/globaltype/MyClass" },
      { globalAlias: "MyClass", kind: "ExternType" },
      { globalAlias: "MyClass", hasProperty: ["myMethod"] },
      { globalAlias: "MyClass", propertyDocumentation: { myMethod: "@test/globaltype/MyClass.myMethod" } },
      { globalAlias: "MyClass", path: [{ property: "myMethod" }] },
      { globalAlias: "MyClass", path: [{ property: "myMethod" }], kind: "FunctionType" },
      {
        globalAlias: "MyClass",
        path: [{ property: "myMethod" }],
        definition: { module: "@test", location: [2, 12, 2, 35], varargLocation: null, nameLocation: [2, 21, 2, 29] },
      },
    ],
  },
  {
    name: "documentation_symbols_dont_attach_to_persistent_types",
    fixture: "Fixture",
    load: `
        export type Evil = string
    `,
    expect: [{ loaded: true }, { globalAlias: "Evil" }, { globalAlias: "Evil", documentation: null }],
  },
  {
    name: "single_class_type_identity_in_global_types",
    fixture: "Fixture",
    definitions: [`
declare extern type Cls with
end

declare GetCls: () -> (Cls)
    `],
    source: `
local s : Cls = GetCls()
    `,
    expect: [{ errors: 0 }],
  },
  {
    name: "class_definition_overload_metamethods",
    fixture: "Fixture",
    definitions: [`
        declare extern type Vector3 with
        end

        declare extern type CFrame with
            function __mul(self, other: CFrame): CFrame
            function __mul(self, other: Vector3): Vector3
        end

        declare function newVector3(): Vector3
        declare function newCFrame(): CFrame
    `],
    source: `
        local base = newCFrame()
        local shouldBeCFrame = base * newCFrame()
        local shouldBeVector = base * newVector3()
    `,
    expect: [
      { errors: 0 },
      { type: "shouldBeCFrame", equals: "CFrame" },
      { type: "shouldBeVector", equals: "Vector3" },
    ],
  },
  {
    name: "class_definition_string_props",
    fixture: "Fixture",
    definitions: [`
        declare extern type Foo with
            ["a property"]: string
        end
    `],
    source: `
        local x: Foo
        local y = x["a property"]
    `,
    expect: [{ errors: 0 }, { type: "y", equals: "string" }],
  },
  {
    name: "class_definition_malformed_string",
    fixture: "Fixture",
    load: `
        declare extern type Foo with
            ["a\\0property"]: string
        end
    `,
    expect: [{ loaded: false, parseErrors: ["String literal contains malformed escape sequence or \\0"] }],
  },
  {
    name: "class_definition_indexer",
    fixture: "Fixture",
    definitions: [`
        declare extern type Foo with
            [number]: string
        end
    `],
    source: `
        local x: Foo
        local y = x[1]
    `,
    expect: [
      { errors: 0 },
      { type: "x", kind: "ExternType" },
      { type: "x", path: [{ indexer: "result" }] },
      { type: "x", path: [{ indexer: "key" }], equals: "number" },
      { type: "x", path: [{ indexer: "result" }], equals: "string" },
      { type: "y", equals: "string" },
    ],
  },
  {
    name: "class_definitions_reference_other_extern_types",
    fixture: "Fixture",
    definitions: [`
        declare extern type Channel with
            Messages: { Message }
            OnMessage: (message: Message) -> ()
        end

        declare extern type Message with
            Text: string
            Channel: Channel
        end
    `],
    source: `
        local a: Channel
        local b = a.Messages[1]
        local c = b.Channel
    `,
    expect: [
      { errors: 0 },
      { type: "a", equals: "Channel" },
      { type: "b", equals: "Message" },
      { type: "c", equals: "Channel" },
    ],
  },
  {
    name: "definition_file_has_source_module_name_set",
    fixture: "Fixture",
    load: `
        declare extern type Foo with
        end
    `,
    expect: [
      { loaded: true, sourceModule: { name: "@test", humanReadableName: "@test" } },
      { globalAlias: "Foo" },
      { globalAlias: "Foo", kind: "ExternType" },
      { globalAlias: "Foo", definition: { module: "@test" } },
    ],
  },
  {
    name: "recursive_redefinition_reduces_rightfully",
    fixture: "Fixture",
    source: `
        local t: {[string]: string} = {}

        local function f()
            t = t
        end

        t = t
    `,
    expect: [{ errors: 0 }],
  },
  {
    name: "cli_142285_reduce_minted_union_func",
    fixture: "BuiltinsFixture",
    flags: { DebugLuauForceOldSolver: false },
    source: `
        local function middle(a: number, b: number): number
            return math.ceil((a + b) / 2 - 0.5)
        end

        local function find<T>(array: {T}, item: T): number?
            local l, m, r = 1, middle(1, #array), #array
            while l <= r do
                if item <= array[m] then
                    if item == array[m] then return m end
                    m, r = middle(l, m-1), m-1
                else
                    l, m = middle(m+1, r), m+1
                end
            end
        return nil
        end
    `,
    expect: [
      { errors: 1 },
      { error: 0, code: "CannotInferBinaryOperation" },
      { error: 0, code: "CannotInferBinaryOperation", fields: { suggestedToAnnotate: "item" } },
      { error: 0, code: "CannotInferBinaryOperation", fields: { op: "CompareLe" } },
    ],
  },
  {
    name: "vector3_overflow",
    fixture: "Fixture",
    limits: { LuauTypeInferRecursionLimit: 0 },
    definitions: [`
        declare extern type Vector3 with
            function __add(self, other: Vector3): Vector3
        end
    `],
    source: `
--!strict
local function graphPoint(t : number, points : { Vector3 }) : Vector3
    local n : number = #points - 1
    local p : Vector3 = (nil :: any)
    for i = 0, n do
        local x = points[i + 1]
        p = p and p + x or x
    end
    return p
end
    `,
    expect: [{ errors: 0 }],
  },
  {
    name: "vector_readonly",
    fixture: "Fixture",
    flags: { DebugLuauForceOldSolver: false },
    definitions: [`
        declare extern type vector with
            read x: number
        end
    `],
    source: `
--!strict
local function read(n: number | boolean)
end

local function foo(vec: vector)
    read(vec.x)
    read(vec.x > 42)
    vec.x = 15
    vec.x -= 15
end
    `,
    expect: [
      { errors: 2 },
      { error: 0, code: "PropertyAccessViolation" },
      { error: 1, code: "PropertyAccessViolation" },
      { error: 0, line: 8 },
      { error: 1, line: 9 },
    ],
  },
  {
    name: "extern_writeonly_props",
    fixture: "Fixture",
    flags: { DebugLuauForceOldSolver: false },
    definitions: [`
        declare extern type noread with
            write value: number
        end
    `],
    source: `
--!strict
local function read(v: buffer | boolean)
end

local function foo(bar: noread)
    bar.value = 42
    bar.value += -15
    read(bar.value)
    read(bar.value > 15)
end
    `,
    expect: [
      { errors: 3 },
      { error: 0, code: "PropertyAccessViolation" },
      { error: 1, code: "PropertyAccessViolation" },
      { error: 2, code: "PropertyAccessViolation" },
      { error: 0, line: 7 },
      { error: 1, line: 8 },
      { error: 2, line: 9 },
    ],
  },
  {
    name: "extern_read_write_dual_attribute",
    fixture: "Fixture",
    flags: { DebugLuauForceOldSolver: false },
    definitions: [`
        declare extern type dual_attribute with
            read value: boolean
            write value: number
        end
    `],
    source: `
--!strict
local da: dual_attribute
local x: boolean = da.value
local y: number = da.value
da.value = 5
da.value = false
    `,
    expect: [
      { errors: 2 },
      { error: 0, code: "TypeMismatch" },
      { error: 1, code: "TypeMismatch" },
      { error: 0, line: 4 },
      { error: 1, line: 6 },
    ],
  },
]);
