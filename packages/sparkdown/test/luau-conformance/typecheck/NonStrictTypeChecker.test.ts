import { portUpstreamFile } from "./portedCases";

portUpstreamFile("NonStrictTypeChecker.test.cpp", [
  {
    name: "interesting_checked_functions",
    fixture: "NonStrictTypeCheckerFixture",
    source: `
onlyNums(1,1,1)
onlyNums(1, "a")

mixedArgs("a", 1, 2)
mixedArgs(1, 1, 1)
mixedArgs("a", true)

optionalArg(nil)
optionalArg("a")
optionalArg(3)
`,
    expect: [
      { errors: 4 },
      { error: { at: [2, 12] }, code: "CheckedFunctionCallError", fields: { checkedFunctionName: "onlyNums" } },
      { error: { at: [5, 10] }, code: "CheckedFunctionCallError", fields: { checkedFunctionName: "mixedArgs" } },
      { error: { at: [6, 15] }, code: "CheckedFunctionCallError", fields: { checkedFunctionName: "mixedArgs" } },
      { error: { at: [10, 12] }, code: "CheckedFunctionCallError", fields: { checkedFunctionName: "optionalArg" } },
    ],
  },
  {
    name: "simple_negation_caching_example",
    fixture: "NonStrictTypeCheckerFixture",
    shareFixture: true,
    checks: [
      {
        source: `
local x = 3
abs(x)
abs(x)
`,
        expect: [{ errors: 0 }],
      },
      {
        source: `
local x = 3
contrived(x)
contrived(x)
			      `,
        expect: [
          { errors: 2 },
          { error: { at: [2, 10] }, code: "CheckedFunctionCallError", fields: { checkedFunctionName: "contrived" } },
          { error: { at: [3, 10] }, code: "CheckedFunctionCallError", fields: { checkedFunctionName: "contrived" } },
        ],
      },
    ],
  },
  {
    name: "simple_non_strict_failure",
    fixture: "NonStrictTypeCheckerFixture",
    source: `
abs("hi")
`,
    expect: [
      { errors: 1 },
      { error: { at: [1, 4] }, code: "CheckedFunctionCallError", fields: { checkedFunctionName: "abs" } },
    ],
  },
  {
    name: "nested_function_calls_constant",
    fixture: "NonStrictTypeCheckerFixture",
    source: `
local x
abs(lower(x))
`,
    expect: [
      { errors: 2 },
      { error: { at: [2, 4] }, code: "CheckedFunctionCallError", fields: { checkedFunctionName: "abs" } },
      { error: { at: [2, 10] }, code: "CheckedFunctionCallError", fields: { checkedFunctionName: "lower" } },
    ],
  },
  {
    name: "if_then_else_does_not_warn_with_never_local",
    fixture: "NonStrictTypeCheckerFixture",
    source: `
local x : never
if cond() then
    abs(x)
else
    lower(x)
end
`,
    expect: [{ errors: 0 }],
  },
  {
    name: "if_then_else_warns_nil_branches",
    fixture: "NonStrictTypeCheckerFixture",
    source: `
local x
if cond() then
    abs(x)
else
    lower(x)
end
`,
    expect: [
      { errors: 2 },
      { error: { at: [3, 8] }, code: "CheckedFunctionCallError", fields: { checkedFunctionName: "abs" } },
      { error: { at: [5, 10] }, code: "CheckedFunctionCallError", fields: { checkedFunctionName: "lower" } },
    ],
  },
  {
    name: "if_then_else_doesnt_warn_else_branch",
    fixture: "NonStrictTypeCheckerFixture",
    source: `
local x : string = "hi"
if cond() then
    abs(x)
else
    lower(x)
end
`,
    expect: [
      { errors: 1 },
      { error: { at: [3, 8] }, code: "CheckedFunctionCallError", fields: { checkedFunctionName: "abs" } },
    ],
  },
  {
    name: "if_then_no_else",
    fixture: "NonStrictTypeCheckerFixture",
    source: `
local x : string
if cond() then
    abs(x)
end
`,
    expect: [
      { errors: 1 },
      { error: { at: [3, 8] }, code: "CheckedFunctionCallError", fields: { checkedFunctionName: "abs" } },
    ],
  },
  {
    name: "if_then_no_else_err_in_cond",
    fixture: "NonStrictTypeCheckerFixture",
    source: `
local x : string = ""
if abs(x) then
    lower(x)
end
`,
    expect: [
      { errors: 1 },
      { error: { at: [2, 7] }, code: "CheckedFunctionCallError", fields: { checkedFunctionName: "abs" } },
    ],
  },
  {
    name: "if_then_else_expr_should_warn",
    fixture: "NonStrictTypeCheckerFixture",
    source: `
local x = 42
local y = if cond() then abs(x) else lower(x)
`,
    expect: [
      { errors: 1 },
      { error: { at: [2, 43] }, code: "CheckedFunctionCallError", fields: { checkedFunctionName: "lower" } },
    ],
  },
  {
    name: "if_then_else_expr_should_not_warn_for_never",
    fixture: "NonStrictTypeCheckerFixture",
    source: `
local x : never
local y = if cond() then abs(x) else lower(x)
`,
    expect: [{ errors: 0 }],
  },
  {
    name: "if_then_else_expr_doesnt_warn_else_branch",
    fixture: "NonStrictTypeCheckerFixture",
    source: `
local x : string = "hi"
local y = if cond() then abs(x) else lower(x)
`,
    expect: [
      { errors: 1 },
      { error: { at: [2, 29] }, code: "CheckedFunctionCallError", fields: { checkedFunctionName: "abs" } },
    ],
  },
  {
    name: "sequencing_if_checked_call",
    fixture: "NonStrictTypeCheckerFixture",
    source: `
local x
if cond() then
  x = 5
else
  x = nil
end
lower(x)
`,
    expect: [
      { errors: 1 },
      { error: { at: [7, 6] }, code: "CheckedFunctionCallError", fields: { checkedFunctionName: "lower" } },
    ],
  },
  {
    name: "function_def_unrelated_checked_calls",
    fixture: "NonStrictTypeCheckerFixture",
    source: `
function h(x, y)
    abs(x)
    lower(y)
end
`,
    expect: [{ errors: 0 }],
  },
  {
    name: "function_def_basic_no_errors",
    fixture: "NonStrictTypeCheckerFixture",
    source: `
function f(x)
    abs(x)
end
`,
    expect: [{ errors: 0 }],
  },
  {
    name: "function_def_basic_errors",
    fixture: "NonStrictTypeCheckerFixture",
    source: `
function f(x : string)
    abs(x)
end
`,
    expect: [
      { errors: 1 },
      { error: { at: [2, 8] }, code: "CheckedFunctionCallError", fields: { checkedFunctionName: "abs" } },
    ],
  },
  {
    name: "function_def_failure",
    fixture: "NonStrictTypeCheckerFixture",
    source: `
function f(x)
    abs(lower(x))
end
`,
    expect: [
      { errors: 1 },
      { error: { at: [2, 8] }, code: "CheckedFunctionCallError", fields: { checkedFunctionName: "abs" } },
    ],
  },
  {
    name: "function_def_sequencing_errors",
    fixture: "NonStrictTypeCheckerFixture",
    source: `
function f(x)
    abs(x)
    lower(x)
end
`,
    expect: [
      { errors: 1 },
      { error: { at: [1, 11] }, code: "NonStrictFunctionDefinitionError", fields: { argument: "x" } },
    ],
  },
  {
    name: "function_def_sequencing_errors_2",
    fixture: "NonStrictTypeCheckerFixture",
    source: `
local t = {function(x)
    abs(x)
    lower(x)
end}
`,
    expect: [{ errors: 1 }, { error: 0, message: "the argument 'x' is used in a way that will error at runtime" }],
  },
  {
    name: "local_fn_produces_error",
    fixture: "NonStrictTypeCheckerFixture",
    source: `
local x = 5
local function y() lower(x) end
`,
    expect: [
      { errors: 1 },
      { error: { at: [2, 25] }, code: "CheckedFunctionCallError", fields: { checkedFunctionName: "lower" } },
    ],
  },
  {
    name: "fn_expr_produces_error",
    fixture: "NonStrictTypeCheckerFixture",
    source: `
local x = 5
local y = function() lower(x) end
`,
    expect: [
      { errors: 1 },
      { error: { at: [2, 27] }, code: "CheckedFunctionCallError", fields: { checkedFunctionName: "lower" } },
    ],
  },
  {
    name: "function_def_if_warns_never",
    fixture: "NonStrictTypeCheckerFixture",
    source: `
function f(x: never)
    if cond() then
        abs(x)
    else
        lower(x)
    end
end
`,
    expect: [{ errors: 0 }],
  },
  {
    name: "function_def_if_no_else",
    fixture: "NonStrictTypeCheckerFixture",
    source: `
function f(x)
    if cond() then
        abs(x)
    end
end
`,
    expect: [{ errors: 0 }],
  },
  {
    name: "function_def_if_assignment_errors",
    fixture: "NonStrictTypeCheckerFixture",
    source: `
function f(x)
    if cond() then
        x = 5
    else
        x = nil
    end
    lower(x)
end
`,
    expect: [
      { errors: 1 },
      { error: { at: [7, 10] }, code: "CheckedFunctionCallError", fields: { checkedFunctionName: "lower" } },
    ],
  },
  {
    name: "generic_type_instantiation",
    fixture: "NonStrictTypeCheckerFixture",
    source: `
        function array<T>(): {T}
            return {}
        end

        local foo = array<<number>>()
        local bar = array<<string>>()
    `,
    expect: [{ errors: 0 }, { type: "foo", equals: "{number}" }, { type: "bar", equals: "{string}" }],
  },
  {
    name: "function_def_if_assignment_no_errors",
    fixture: "NonStrictTypeCheckerFixture",
    source: `
function f(x : string | number)
    if cond() then
        x = 5
    else
        x = "hi"
    end
    abs(x)
end
`,
    expect: [{ errors: 0 }],
  },
  {
    name: "local_only_one_warning",
    fixture: "NonStrictTypeCheckerFixture",
    source: `
local x = 5
lower(x)
`,
    expect: [
      { errors: 1 },
      { error: { at: [2, 6] }, code: "CheckedFunctionCallError", fields: { checkedFunctionName: "lower" } },
    ],
  },
  {
    name: "phi_node_assignment",
    fixture: "NonStrictTypeCheckerFixture",
    source: `
local x = "a" -- x1
if cond() then
    x = 3 -- x2
end
lower(x) -- phi {x1, x2}
`,
    expect: [{ errors: 0 }],
  },
  {
    name: "phi_node_assignment_err",
    fixture: "NonStrictTypeCheckerFixture",
    source: `
local x = nil
if cond() then
    if cond() then
        x = 5
    end
    abs(x)
else
    lower(x)
end
`,
    expect: [
      { errors: 1 },
      { error: { at: [8, 10] }, code: "CheckedFunctionCallError", fields: { checkedFunctionName: "lower" } },
    ],
  },
  {
    name: "tblprop_is_checked",
    fixture: "NonStrictTypeCheckerFixture",
    source: `
foo.bar("hi")
`,
    expect: [
      { errors: 1 },
      { error: { at: [1, 8] }, code: "CheckedFunctionCallError", fields: { checkedFunctionName: "foo.bar" } },
    ],
  },
  {
    name: "exprgroup_is_checked",
    fixture: "NonStrictTypeCheckerFixture",
    source: `
        local foo = (abs("foo"))
    `,
    expect: [
      { errors: 1 },
      { error: 0, code: "CheckedFunctionCallError" },
      { error: 0, code: "CheckedFunctionCallError", fields: { checkedFunctionName: "abs" } },
      { error: 0, code: "CheckedFunctionCallError", fields: { expected: "number" } },
      { error: 0, code: "CheckedFunctionCallError", fields: { passed: "string" } },
    ],
  },
  {
    name: "binop_is_checked",
    fixture: "NonStrictTypeCheckerFixture",
    source: `
        local foo = 4 + abs("foo")
    `,
    expect: [
      { errors: 1 },
      { error: 0, code: "CheckedFunctionCallError" },
      { error: 0, code: "CheckedFunctionCallError", fields: { checkedFunctionName: "abs" } },
      { error: 0, code: "CheckedFunctionCallError", fields: { expected: "number" } },
      { error: 0, code: "CheckedFunctionCallError", fields: { passed: "string" } },
    ],
  },
  {
    name: "incorrect_arg_count",
    fixture: "NonStrictTypeCheckerFixture",
    source: `
foo.bar(1,2,3)
abs(3, "hi");
`,
    expect: [
      { errors: 2 },
      { error: 0, code: "CheckedFunctionIncorrectArgs" },
      { error: 1, code: "CheckedFunctionIncorrectArgs" },
      { error: 0, code: "CheckedFunctionIncorrectArgs", fields: { functionName: "abs" } },
      { error: 1, code: "CheckedFunctionIncorrectArgs", fields: { functionName: "foo.bar" } },
    ],
  },
  {
    name: "optionals_in_checked_function_can_be_omitted",
    fixture: "NonStrictTypeCheckerFixture",
    source: `
optionalArgsAtTheEnd1("a")
optionalArgsAtTheEnd1("a", 3)
optionalArgsAtTheEnd1("a", nil, 3)
`,
    expect: [{ errors: 0 }],
  },
  {
    name: "generic_type_packs_in_non_strict",
    fixture: "NonStrictTypeCheckerFixture",
    source: `
        --!nonstrict
        local test: <T...>(T...) -> () -- TypeError: Unknown type 'T'
    `,
    expect: [{ errors: 0 }],
  },
  {
    name: "optionals_in_checked_function_in_middle_cannot_be_omitted",
    fixture: "NonStrictTypeCheckerFixture",
    source: `
optionalArgsAtTheEnd2("a", "a") -- error
optionalArgsAtTheEnd2("a", nil, "b")
optionalArgsAtTheEnd2("a", 3, "b")
optionalArgsAtTheEnd2("a", "b", "c") -- error
`,
    expect: [
      { errors: 3 },
      { error: { at: [1, 27] }, code: "CheckedFunctionCallError", fields: { checkedFunctionName: "optionalArgsAtTheEnd2" } },
      { error: { at: [4, 27] }, code: "CheckedFunctionCallError", fields: { checkedFunctionName: "optionalArgsAtTheEnd2" } },
      { error: 2, code: "CheckedFunctionIncorrectArgs" },
      { error: 2, code: "CheckedFunctionIncorrectArgs", fields: { expected: 3 } },
      { error: 2, code: "CheckedFunctionIncorrectArgs", fields: { actual: 2 } },
    ],
  },
  {
    name: "non_testable_type_throws_ice",
    fixture: "NonStrictTypeCheckerFixture",
    internalError: "attempting to negate a non-testable type",
    source: `
os.time({year = 0, month = 0, day = 0, min = 0, isdst = nil})
`,
    expect: [],
  },
  {
    name: "non_strict_shouldnt_warn_on_require_module",
    fixture: "NonStrictTypeCheckerFixture",
    module: "Modules/B",
    moduleSources: {
      "Modules/A": `
--!strict
type t = {x : number}
local e : t = {x = 3}
return e
`,
    },
    sourceTypes: { "Modules/A": "module" },
    source: `
--!nonstrict
local E = require(script.Parent.A)
`,
    expect: [{ errors: 0 }],
  },
  {
    name: "nonstrict_shouldnt_warn_on_valid_buffer_use",
    fixture: "NonStrictTypeCheckerFixture",
    definitions: [`
declare buffer: {
    create: @checked (size: number) -> buffer,
    readi8: @checked (b: buffer, offset: number) -> number,
    writef64: @checked (b: buffer, offset: number, value: number) -> (),
}
`],
    source: `
local b = buffer.create(100)
buffer.writef64(b, 0, 5)
buffer.readi8(b, 0)
`,
    expect: [{ errors: 0 }],
  },
  {
    name: "nonstrict_method_calls",
    fixture: "NonStrictTypeCheckerFixture",
    setup: ["nonStrictBuiltins"],
    source: `
        local test = "test"
        test:lower()
    `,
    expect: [{ errors: 0 }],
  },
  {
    name: "unknown_globals_in_non_strict_1",
    fixture: "Fixture",
    mode: "nonstrict",
    source: `
        foo = 5
        local wrong1 = foob

        local x = 12
        local wrong2 = x + foblm
    `,
    expect: [{ errors: 2 }],
  },
  {
    name: "unknown_types_in_non_strict",
    fixture: "BuiltinsFixture",
    mode: "nonstrict",
    source: `
        --!nonstrict
        local foo: Foo = 1
    `,
    expect: [
      { errors: 1 },
      { error: 0, code: "UnknownSymbol", fields: { name: "Foo" } },
      { error: 0, code: "UnknownSymbol", fields: { context: "Type" } },
    ],
  },
  {
    name: "unknown_types_in_non_strict_2",
    fixture: "BuiltinsFixture",
    mode: "nonstrict",
    source: `
        --!nonstrict
        local foo = 1 :: Foo
    `,
    expect: [
      { errors: 1 },
      { error: 0, code: "UnknownSymbol", fields: { name: "Foo" } },
      { error: 0, code: "UnknownSymbol", fields: { context: "Type" } },
    ],
  },
  {
    name: "buffer_is_not_unknown",
    fixture: "BuiltinsFixture",
    mode: "nonstrict",
    source: `
local function wrap(b: buffer, i: number, v: number)
    buffer.writeu32(b, i * 4, v)
end
    `,
    expect: [{ errors: 0 }],
  },
  {
    name: "incomplete_function_annotation",
    fixture: "Fixture",
    mode: "nonstrict",
    malformed: "a function type with no return type",
    source: `
        local x: () ->
    `,
    expect: [{ errors: "some" }],
  },
  {
    name: "unknown_globals_in_function_calls",
    fixture: "Fixture",
    mode: "nonstrict",
    source: `
        local function foo() : ()
            bar()
        end
    `,
    expect: [
      { errors: 1 },
      { error: 0, code: "UnknownSymbol", fields: { name: "bar" } },
      { error: 0, code: "UnknownSymbol", fields: { context: "Binding" } },
    ],
  },
  {
    name: "unknown_globals_in_one_sided_conditionals",
    fixture: "Fixture",
    mode: "nonstrict",
    source: `
        local function foo(cond) : ()
            if cond then
                bar()
            end
        end
    `,
    expect: [
      { errors: 1 },
      { error: 0, code: "UnknownSymbol", fields: { name: "bar" } },
      { error: 0, code: "UnknownSymbol", fields: { context: "Binding" } },
    ],
  },
  {
    name: "new_non_strict_should_suppress_dynamic_require_errors",
    fixture: "BuiltinsFixture",
    flags: { DebugLuauForceOldSolver: false },
    shareFixture: true,
    checks: [
      {
        mode: "nonstrict",
        ignoreMissingAnnotations: true,
        source: `
function passThrough(module)
    require(module)
end
    `,
        expect: [{ errors: 0 }],
      },
      {
        mode: "strict",
        ignoreMissingAnnotations: true,
        source: `
function passThrough(module)
    require(module)
end
`,
        expect: [{ errors: 1 }, { error: 0, code: "UnknownRequire" }],
      },
    ],
  },
  {
    name: "new_non_strict_should_suppress_unknown_require_errors",
    fixture: "BuiltinsFixture",
    flags: { DebugLuauForceOldSolver: false },
    shareFixture: true,
    checks: [
      {
        mode: "nonstrict",
        source: `
require(script.NonExistent)
require("@self/NonExistent")
    `,
        expect: [{ errors: 0 }],
      },
      {
        mode: "strict",
        source: `
require(script.NonExistent)
require("@self/NonExistent")
`,
        expect: [{ errors: 2 }, { error: 0, code: "UnknownRequire" }, { error: 1, code: "UnknownRequire" }],
      },
    ],
  },
  {
    name: "new_non_strict_stringifies_checked_function_errors_as_one_indexed",
    fixture: "NonStrictTypeCheckerFixture",
    source: `
getAllTheArgsWrong(3, true, "what")
`,
    expect: [
      { errors: 3 },
      { error: 0, code: "CheckedFunctionCallError" },
      { error: 1, code: "CheckedFunctionCallError" },
      { error: 2, code: "CheckedFunctionCallError" },
      { error: 0, message: "the function 'getAllTheArgsWrong' expects to get a string as its 1st argument, but is being given a number" },
      { error: 1, message: "the function 'getAllTheArgsWrong' expects to get a number as its 2nd argument, but is being given a boolean" },
      { error: 2, message: "the function 'getAllTheArgsWrong' expects to get a boolean as its 3rd argument, but is being given a string" },
    ],
  },
  {
    name: "new_non_strict_skips_warnings_on_unreduced_typefunctions",
    fixture: "NonStrictTypeCheckerFixture",
    source: `
function foo(x)
    local y = x + 1
    return abs(y)
end
`,
    expect: [{ errors: 0 }],
  },
  {
    name: "nonstrict_check_block_recursion_limit",
    fixture: "NonStrictTypeCheckerFixture",
    flags: { LuauAddRecursionCounterToNonStrictTypeChecker: true },
    limits: { LuauNonStrictTypeCheckerRecursionLimit: 150, LuauConstraintGeneratorRecursionLimit: 750, LuauCheckRecursionLimit: 750 },
    source: "do ".repeat(250) + "local a = 1" + " end".repeat(250),
    expect: [{ errors: 0 }],
  },
  {
    name: "nonstrict_check_expr_recursion_limit",
    fixture: "NonStrictTypeCheckerFixture",
    flags: { LuauAddRecursionCounterToNonStrictTypeChecker: true },
    limits: { LuauNonStrictTypeCheckerRecursionLimit: 150, LuauConstraintGeneratorRecursionLimit: 750, LuauCheckRecursionLimit: 750 },
    skip: { disabledUpstream: true },
    source: '("foo")' + ":lower()".repeat(250),
    expect: [{ errors: 0 }],
  },
  {
    name: "typecheck_class_method_bodies",
    fixture: "NonStrictTypeCheckerFixture",
    flags: { DebugLuauForceOldSolver: false, DebugLuauUserDefinedClasses: true },
    unparsed: { divergence: "No `class` declarations" },
    source: `
        --!nonstrict
        class Student
            public name: number
            function greet(self)
                return \`Hello, {lower(self.name)}!\`
            end
        end
    `,
    expect: [{ errors: 1 }, { anyError: "CheckedFunctionCallError" }],
  },
]);
