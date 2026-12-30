import { describe, expect, test } from "vitest";
import { makeRuntimeStoryFromSource } from "../runtime/runtimeRecordingHarness";
import { dumpTree, stripAnsi } from "./grammarSnapshot";
import { Editor, expectParity, openRegistry } from "./incrementalParity";
import { LuauUnitCompile, NOT_SYNTAX_IN_STORY } from "./luauUnitCompile";
import { officialSyntaxErrors } from "./officialSyntax";
import { compareEnginesFull, formatDivergences } from "./scopeEquality";

const URI = "inmemory:///main.sd";

const ACCEPTED = [
  "{ [[x]] }",
  "{[[x]]}",
  "{[=[x]=]}",
  "{ [==[x]]=]]==] }",
  "{ 1, [[x]], 2 }",
  "{ [[x]]; }",
  "{ --[[c]] [[x]] }",
  "{ [[a]],\n    [[b]], }",
  "{\n[[a]],\n[=[b]=]\n}",
  "{ [[a\nb]] }",
  "{ [[ [x] ]] }",
  "{ [[]] }",
  "{ {[[x]]}, [[y]] }",
  "{ [[x]] .. 'a' }",
  "{ [[x]], a = [[y]], ['b'] = [[z]] }",
  "{ [[--]], [[|]], [[end]], [[}]], [[{x}]] }",
  "f{ [[x]] }",
  "{ a.b[[x]] }",
  "{ a.b[=[x]=] }",
  "{ a[1][[x]] }",
  "{ a:b[[x]] }",
  "{ a--[[c]][[x]] }",
  "{ [ [[x]] ] = 1 }",
  "{ [ [[x]]] = 1 }",
  "{ [\n[[x]] ] = 1 }",
  "{ [f[[x]]] = 1 }",
  '{ [""]=\n[[x]]}',
  "{ a =\n[[x]]}",
  "{ [1] =\n    [=[x]=], [[y]] }",
];

const REFUSED = ["{ [[[x]]] = 1 }", "{ [[x]] = 1 }", "{ [[x]] [[y]] }", "{ 'a' [[x]] }", "{ [[x]][1] }"];

const DECLARED = "function f(v)\n  return v\nend\nstore a = { 1 }\n";
const scene = (body: string) => `${DECLARED}scene start\n${body}\n  Hi.\nend\n`;

const SURFACES: [name: string, write: (table: string) => string, luauFile?: boolean][] = [
  ["a function's body", (table) => `${DECLARED}function g()\n  local t = ${table}\n  return t\nend\nscene start\n  Hi.\nend\n`],
  ["an `&` line", (table) => scene(`  & t = ${table}`)],
  ["a scene's declaration", (table) => scene(`  local t = ${table}`)],
  ["a `store`", (table) => `${DECLARED}store t = ${table}\nscene start\n  Hi.\nend\n`],
  ["an interpolation", (table) => scene(`  Got {(${table})[1]}.`)],
  ["a `.sdm` file", (table) => `local a, f = 1, 2\nlocal t = ${table}\n`, true],
  ["a `define` body", (table) => `${DECLARED}define ware {\n  items = nil\n}\ndefine ware.lamp {\n  items = ${table}\n}\nscene start\n  Hi.\nend\n`],
];

const NOT_READING = [...NOT_SYNTAX_IN_STORY, /^This starting value raised an error when it ran: /, /^unreadable-property-value$/];

const errorsOf = (text: string, luauFile = false) => new LuauUnitCompile(text, NOT_READING, luauFile).cold.map((report) => report.text);
const messages = (errors: string[]) => errors.map((error) => error.replace(/^\S+ /, "").replace(/ \(to close .*?\)/, ""));
const official = (table: string) => officialSyntaxErrors(`local a, f = 1, 2\nlocal t = ${table}\n`).map((error) => error.message);

describe("a long bracket in a table is a string, never the start of a key (I-4500)", () => {
  test.each(SURFACES)("in %s, every table Luau accepts compiles", (_, write, luauFile) => {
    for (const table of ACCEPTED) {
      expect(official(table), table).toEqual([]);
      expect(errorsOf(write(table), luauFile), table).toEqual([]);
    }
  });

  test("a table Luau refuses gets Luau's messages", () => {
    const [, inFunction] = SURFACES[0]!;
    const [, inFile] = SURFACES[5]!;
    for (const table of REFUSED) {
      const expected = messages(official(table).map((message) => `0:0 ${message}`));
      expect(expected, table).not.toEqual([]);
      expect(messages(errorsOf(inFunction(table))), table).toEqual(expected);
      expect(messages(errorsOf(inFile(table), true)), table).toEqual(expected);
    }
  });

  test("a long bracket of any level opens no key", () => {
    for (let level = 0; level < 5; level++) {
      const signs = "=".repeat(level);
      const tree = stripAnsi(dumpTree(`function g()\n  return { [${signs}[x]${signs}], [ [${signs}[y]${signs}] ] = 1 }\nend\n`));
      expect(tree.match(/LuauMultilineString \[/g), signs).toHaveLength(2);
      expect(tree.match(/LuauTableIndexDeclaration \[/g), signs).toHaveLength(1);
    }
  });
});

const VALUES: [value: string, shown: string][] = [
  ["({ [[one]], [[two]] })[1]", "one"],
  ["({ [[one]], [=[two]=] })[2]", "two"],
  ["({ 1, [[one]]; [[two]] })[3]", "two"],
  ["#{ [[one]], [[two]], }", "2"],
  ["({ 1, --[[c]] [[one]] })[2]", "one"],
  ["({ [[a [x] b]] })[1]", "a [x] b"],
  ["({ [[a]] .. 'b' })[1]", "ab"],
  ["({ [ [[k]] ] = 3 }).k", "3"],
  ["({ [[one]], [ [[k]] ] = [[two]] }).k", "two"],
  ["({ [''] =\n    [[one]] })['']", "one"],
  ["({ { [[one]] } })[1][1]", "one"],
  ["({ a.b[[one]] })[1]", "one!"],
  ["({ a[1][=[one]=] })[1]", "one!"],
  ["({ a:c[[one]] })[1]", "one?"],
  ["({ up--[[c]][[one]] })[1]", "one!"],
  ["first{ [[one]], [[two]] }", "one"],
];

describe("a long string stands for a quoted one in a table (I-4500)", () => {
  test("the script of the ticket plays", (context) => {
    const text = "function f()\n  local t = { [[one]], [[two]] }\n  return t[1]\nend\nscene start\n  Got {f()}.\nend\n";
    const { story, errorMessages } = makeRuntimeStoryFromSource(text, context);
    expect({ errors: errorMessages, output: story.ContinueMaximally() }).toEqual({ errors: [], output: "Got one.\n" });
  });

  test("each entry has the value Luau gives it", (context) => {
    const locals = "  local a = { up, b = up, c = function(self, v) return v .. '?' end }\n";
    const text = `function up(v)\n  return v .. '!'\nend\nfunction first(t)\n  return t[1]\nend\n${VALUES.map(([value], i) => `function f${i}()\n${locals}  return ${value}\nend\n`).join("")}scene start\n${VALUES.map((_, i) => `  Value ${i} is {f${i}()}.`).join("\n")}\nend\n`;
    const { story, errorMessages } = makeRuntimeStoryFromSource(text, context);
    expect({ errors: errorMessages, output: story.ContinueMaximally() }).toEqual({ errors: [], output: VALUES.map(([, shown], i) => `Value ${i} is ${shown}.\n`).join("") });
  });

  test("a table outside a function keeps its long strings", (context) => {
    const text = "store t = { [[one]], [=[two]=] }\nscene start\n  & local u = { [[three]] }\n  Got {t[1]} {t[2]} {u[1]} {({ [[four]] })[1]}.\nend\n";
    const { story, errorMessages } = makeRuntimeStoryFromSource(text, context);
    expect({ errors: errorMessages, output: story.ContinueMaximally() }).toEqual({ errors: [], output: "Got one two three four.\n" });
  });
});

describe("the editors read a long string in a table as a new parse does (I-4500)", () => {
  test.each(["[[x]]", "[=[x]=]", "[ [[x]] ] = 1", "a.b[[x]]"])("typing `%s`", (typed) => {
    const [head, tail] = ["function g()\n  local t = { 1, ", " }\n  return t\nend\nscene start\n  Hi.\nend\n"];
    const editor = new Editor(openRegistry(URI, head + tail), URI, head + tail);
    [...typed].forEach((char, i) => {
      editor.replace(head.length + i, head.length + i, char);
      expectParity(editor.registry, URI, editor.text, `typed ${typed.slice(0, i + 1)}`);
    });
    expect(editor.text).toBe(head + typed + tail);
    editor.replace(head.length, head.length + 1, "");
    expectParity(editor.registry, URI, editor.text, "first character removed");
  });

  test("both engines give the tables the same scopes", async () => {
    const result = await compareEnginesFull(`function g()\n${ACCEPTED.map((table) => `  t = ${table}`).join("\n")}\nend\nstore t = { [[x]], [=[y]=] }\n`);
    expect(result.divergences, formatDivergences(result.source, result.divergences)).toEqual([]);
  });
});
