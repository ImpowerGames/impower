import { describe, expect, it } from "vitest";
import { luauCompletions, sparkdownCompletions, without } from "./luauCompletions";

const LIMIT = 240_000;

interface UpstreamCase {
  group: string;
  name: string;
  source: string;
  offers: Record<string, Record<string, object>>;
}

const CASES: UpstreamCase[] = [
  {
    group: "type names",
    name: "type_scoping_easy",
    source: `
type Table = { a: number, b: number }
do
    type Table = { x: string, y: string }
    local a: T@1
end
    `,
    offers: { 1: { Table: { kind: "type", type: "Table" } } },
  },
  {
    group: "expected types",
    name: "autocomplete_first_function_arg_expected_type",
    source: `
local function foo1() return 1 end
local function foo2() return "1" end

local function bar0() return "got" .. a end
local function bar1(a: number) return "got " .. a end
local function bar2(a: number, b: string) return "got " .. a .. b end

local t = {}
function t:bar1(a: number) return "got " .. a end

local r1 = bar0(@1)
local r2 = bar1(@2)
local r3 = bar2(@3)
local r4 = t:bar1(@4)
    `,
    offers: {
      1: { foo1: { typeCorrect: "none" }, foo2: { typeCorrect: "none" } },
      2: { foo1: { typeCorrect: "correctFunctionResult" }, foo2: { typeCorrect: "none" } },
      3: { foo1: { typeCorrect: "correctFunctionResult" }, foo2: { typeCorrect: "none" } },
      4: { foo1: { typeCorrect: "correctFunctionResult" }, foo2: { typeCorrect: "none" } },
    },
  },
  {
    group: "members",
    name: "table_union",
    source: `
        type t1 = { a1 : string, b2 : number }
        type t2 = { b2 : string, c3 : string }
        function func(abc : t1 | t2)
            abc.  @1
        end
    `,
    offers: { 1: { b2: { kind: "property" } } },
  },
  {
    group: "string singletons",
    name: "autocomplete_string_singletons",
    source: `
        type tag = "cat" | "dog"
        local function f(a: tag) end
        f("@1")
        f(@2)
        local x: tag = "@3"
    `,
    offers: {
      1: { cat: { kind: "string" }, dog: { kind: "string" } },
      2: { '"cat"': { kind: "string" }, '"dog"': { kind: "string" } },
      3: { cat: { kind: "string" }, dog: { kind: "string" } },
    },
  },
  {
    group: "table keys",
    name: "suggest_table_keys",
    source: `
type Test = { first: number, second: number }
local t: Test = { f@1 }
    `,
    offers: { 1: { first: { kind: "property" }, second: { kind: "property" } } },
  },
  {
    group: "parentheses",
    name: "function_in_assignment_has_parentheses",
    source: `
local function bar(a: number) return -a end
local abc = b@1
    `,
    offers: { 1: { bar: { parens: "cursorInside" } } },
  },
  {
    group: "generated functions",
    name: "anonymous_autofilled_named_args",
    source: `
local function foo(a: (foo: number, bar: string) -> (string, number))
    a()
end

foo(@1)
    `,
    offers: {
      1: { "function (anonymous autofilled)": { insertText: "function(foo: number, bar: string): (string, number)  end" } },
    },
  },
  {
    group: "generated functions",
    name: "anonymous_autofilled_generic_on_argument_type_pack_vararg",
    source: `
        local function foo(a: <T...>(...: T...) -> number)
            return a(4, 5, 6)
        end

        foo(@1)
    `,
    offers: {
      1: { "function (anonymous autofilled)": { kind: "generatedFunction", typeCorrect: "correct", insertText: "function(...: number): number  end" } },
    },
  },
];

const markedAt = (source: string, marker: string) =>
  source.replace(`@${marker}`, "¦").replace(/@\d/g, "");

const PLACES: [string, string, (text: string) => string][] = [
  ["a function of a script", "inmemory:///main.sd", (text) => `function run()\n${text}\nend\n`],
  ["a .luau file", "inmemory:///main.luau", (text) => text],
];

describe.each(PLACES)("the completions of upstream's snippets in %s (I-4050)", (_place, uri, written) => {
  it.each(CASES)("$group: $name has Luau's entries", async ({ source, offers }) => {
    for (const [marker, expected] of Object.entries(offers)) {
      const text = written(markedAt(source, marker));
      const found = await sparkdownCompletions(text, uri);
      expect(without(found, "StoryText")).toEqual(await luauCompletions(text));
      expect(found.entries).toMatchObject(expected);
    }
  }, LIMIT);
});
