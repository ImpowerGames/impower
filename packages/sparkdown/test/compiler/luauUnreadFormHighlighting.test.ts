import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, test } from "vitest";
import type { SyntaxNode } from "@lezer/common";
import { SparkdownCompiler } from "../../src/compiler/classes/SparkdownCompiler";
import { DiagnosticSeverity } from "../../src/compiler/types/SparkDiagnostic";
import { checkLuau, describeDiagnostic } from "../luau-conformance/typecheckTestHarness";
import { makeRuntimeStoryFromSource } from "../runtime/runtimeRecordingHarness";
import { parseSource } from "./grammarSnapshot";
import { tokenize } from "./vscodeGrammarSnapshot";

const URI = "inmemory:///main.sd";
const FORMS_DIR = join(dirname(fileURLToPath(import.meta.url)), "__snapshots__/grammar/luau-forms");

const OPEN = "punctuation.definition.template-expression.begin.sd";
const CLOSE = "punctuation.definition.template-expression.end.sd";
const TYPE = "entity.name.type.luau";
const PRIMITIVE = "support.type.primitive.luau";
const TYPE_OPERATOR = "keyword.operator.type.luau";
const VARARGS = "variable.parameter.function.varargs.luau";
const ATTRIBUTE_OPERATOR = "keyword.operator.attribute.luau";
const ATTRIBUTE = "storage.type.attribute.luau";
const COMMA = "keyword.operator.comma.luau";
const FUNCTION = "keyword.control.luau";
const FUNCTION_NAME = "entity.name.function.luau";
const PARAMETER = "variable.parameter.function.luau";
const VARIABLE = "variable.other.readwrite.luau";
const DEFINE_NAME = "entity.name.type.define.luau";
const WITH = "keyword.control.as.luau";
const WRITE_MARK = "keyword.action.mark.sd";
const WRITE_TARGET = "variable.other.property.write.target.sd";
const STORY_TEXT = "markup.raw.text.sd";

interface Form {
  fixture: string;
  scopes: [text: string, scope: string][];
  within?: [text: string, rule: string][];
  output?: string;
  control?: string;
}

const FORMS: Record<string, Form> = {
  "#921 an attribute list before a function": {
    fixture: "attribute-list-921",
    scopes: [
      ["@", ATTRIBUTE_OPERATOR],
      ["[", OPEN],
      ["deprecated", ATTRIBUTE],
      ["]", CLOSE],
      ["function", FUNCTION],
      ["f", FUNCTION_NAME],
      ["@", ATTRIBUTE_OPERATOR],
      ["[", OPEN],
      ["deprecated", ATTRIBUTE],
      ["{", OPEN],
      ["reason", VARIABLE],
      ["}", CLOSE],
      ["]", CLOSE],
      ["h", FUNCTION_NAME],
      ["@", ATTRIBUTE_OPERATOR],
      ["[", OPEN],
      ["native", ATTRIBUTE],
      [",", COMMA],
      ["deprecated", ATTRIBUTE],
      ["]", CLOSE],
      ["function", FUNCTION],
      ["k", FUNCTION_NAME],
    ],
    output: "Value 1.\n",
  },
  "#1329 an attribute list before a function value": {
    fixture: "attribute-list-value-1329",
    scopes: [
      ["@", ATTRIBUTE_OPERATOR],
      ["[", OPEN],
      ["native", ATTRIBUTE],
      ["]", CLOSE],
      ["function", FUNCTION],
      ["return", FUNCTION],
    ],
    output: "Value 7.\n",
  },
  "#921 an unspaced write stays a write": {
    fixture: "line-start-write-unspaced-921",
    scopes: [
      ["@", WRITE_MARK],
      ["hud", WRITE_TARGET],
    ],
    within: [["hud", "InlineWrite"]],
  },
  "#921 an unspaced write to a dotted target stays a write": {
    fixture: "line-start-write-dotted-921",
    scopes: [
      ["@", WRITE_MARK],
      ["hud.panel", WRITE_TARGET],
    ],
    within: [["hud.panel", "InlineWrite"]],
  },
  "#921 a spaced write stays a write": {
    fixture: "line-start-write-spaced-921",
    scopes: [
      ["@", WRITE_MARK],
      ["hud", WRITE_TARGET],
    ],
    within: [["hud", "InlineWrite"]],
  },
  "#921 a top-level line that begins with an attribute, its function on the line": {
    fixture: "line-start-attribute-921",
    scopes: [
      ["@", ATTRIBUTE_OPERATOR],
      ["native", ATTRIBUTE],
      ["function", FUNCTION],
      ["f", FUNCTION_NAME],
    ],
    within: [["return 7 end", "LuauFunctionAttributes"]],
    output: "Value 7.\n",
  },
  "#921 a top-level line that begins with a list, its function on the line": {
    fixture: "line-start-list-921",
    scopes: [
      ["@", ATTRIBUTE_OPERATOR],
      ["native", ATTRIBUTE],
      ["function", FUNCTION],
      ["f", FUNCTION_NAME],
    ],
    within: [["return 7 end", "LuauFunctionAttributes"]],
    output: "Value 7.\n",
  },
  "#921 a top-level line that begins with a list, its function after a comment on a later line": {
    fixture: "line-start-list-later-line-921",
    scopes: [
      ["@", ATTRIBUTE_OPERATOR],
      ["native", ATTRIBUTE],
      ["function", FUNCTION],
      ["f", FUNCTION_NAME],
    ],
    within: [["return 7 end", "LuauFunctionAttributes"]],
    output: "Value 7.\n",
  },
  "#921 a story line with `@` not glued to a name at its start": {
    fixture: "line-start-story-at-921",
    scopes: [
      ["Mail", STORY_TEXT],
      ["native", STORY_TEXT],
    ],
    output: "Mail me @ home, or @native later.\n",
  },
  "#1329 an attribute before a function at the top level": {
    fixture: "attribute-top-level-1329",
    scopes: [
      ["@", ATTRIBUTE_OPERATOR],
      ["native", ATTRIBUTE],
      ["function", FUNCTION],
      ["f", FUNCTION_NAME],
      ["@", ATTRIBUTE_OPERATOR],
      ["native", ATTRIBUTE],
      ["function", FUNCTION],
      ["k", FUNCTION_NAME],
      ["@", ATTRIBUTE_OPERATOR],
      ["native", ATTRIBUTE],
      ["function", FUNCTION],
      ["m", FUNCTION_NAME],
      ["@", ATTRIBUTE_OPERATOR],
      ["native", ATTRIBUTE],
      ["@", ATTRIBUTE_OPERATOR],
      ["checked", ATTRIBUTE],
      ["function", FUNCTION],
      ["n", FUNCTION_NAME],
      ["@", ATTRIBUTE_OPERATOR],
      ["deprecated", ATTRIBUTE],
      ["function", FUNCTION],
      ["q", FUNCTION_NAME],
      ["@", ATTRIBUTE_OPERATOR],
      ["native", ATTRIBUTE],
      ["function", FUNCTION],
      ["r", FUNCTION_NAME],
      ["@", ATTRIBUTE_OPERATOR],
      ["deprecated", ATTRIBUTE],
      ["function", FUNCTION],
      ["s", FUNCTION_NAME],
    ],
    output: "Value 7 1 2 3 4 5 6.\n",
  },
  "#1329 attributes that end their line before the function value they mark": {
    fixture: "attribute-line-break-1329",
    scopes: [
      ["@", ATTRIBUTE_OPERATOR],
      ["native", ATTRIBUTE],
      ["function", FUNCTION],
      ["@", ATTRIBUTE_OPERATOR],
      ["native", ATTRIBUTE],
      ["@", ATTRIBUTE_OPERATOR],
      ["checked", ATTRIBUTE],
      ["function", FUNCTION],
      ["@", ATTRIBUTE_OPERATOR],
      ["native", ATTRIBUTE],
      ["function", FUNCTION],
      ["@", ATTRIBUTE_OPERATOR],
      ["native", ATTRIBUTE],
      ["function", FUNCTION],
      ["@", ATTRIBUTE_OPERATOR],
      ["deprecated", ATTRIBUTE],
      ["native", ATTRIBUTE],
      ["function", FUNCTION],
      ["@", ATTRIBUTE_OPERATOR],
      ["deprecated", ATTRIBUTE],
      ["function", FUNCTION],
      ["@", ATTRIBUTE_OPERATOR],
      ["deprecated", ATTRIBUTE],
      ["function", FUNCTION],
      ["@", ATTRIBUTE_OPERATOR],
      ["native", ATTRIBUTE],
      ["function", FUNCTION],
      ["@", ATTRIBUTE_OPERATOR],
      ["native", ATTRIBUTE],
      ["@", ATTRIBUTE_OPERATOR],
      ["checked", ATTRIBUTE],
      ["function", FUNCTION],
    ],
    within: [
      ["@[native]\nfunction", "LuauVariableDefinition"],
      ["@checked\n    function", "LuauVariableDefinition"],
      ["@[native] --[[c]] function", "LuauVariableDefinition"],
      ["    native\n  ]\n  function", "LuauVariableDefinition"],
      ['"]" },\n    native\n  ]\n  function', "LuauVariableDefinition"],
      ["[=[x]]=] }]\n  function", "LuauVariableDefinition"],
      ["x\n]]}]\n  function", "LuauVariableDefinition"],
      ["@native\n    function", "LuauVariableDefinition"],
      ["@checked function", "LuauVariableDefinition"],
    ],
    output: "Value 9 3 4 5 6 10 11 15.\n",
  },
  "#921 attributes on their own line before a function statement, and a block comment after an attribute": {
    fixture: "attribute-statement-lines-921",
    scopes: [
      ["@", ATTRIBUTE_OPERATOR],
      ["[", OPEN],
      ["deprecated", ATTRIBUTE],
      ["]", CLOSE],
      ["function", FUNCTION],
      ["hello", FUNCTION_NAME],
      ["@", ATTRIBUTE_OPERATOR],
      ["native", ATTRIBUTE],
      ["function", FUNCTION],
    ],
    output: "Value 10.\n",
  },
  "#1329 an attribute before a stored function": {
    fixture: "attribute-store-1329",
    scopes: [
      ["@", ATTRIBUTE_OPERATOR],
      ["native", ATTRIBUTE],
      ["function", FUNCTION],
      ["return", FUNCTION],
    ],
    output: "Value 7.\n",
  },
  "#876 a variadic type written ...T, and a type pack inside << >>": {
    fixture: "variadic-type-pack-876",
    scopes: [
      ["...", VARARGS],
      ["number", PRIMITIVE],
      ["return", FUNCTION],
      ["(", OPEN],
      ["...", VARARGS],
      ["number", PRIMITIVE],
      [")", CLOSE],
      ["return", FUNCTION],
      ["->", TYPE_OPERATOR],
      ["...", VARARGS],
      ["number", PRIMITIVE],
      ["T...", VARARGS],
      ["<<", OPEN],
      ["number...", VARARGS],
      [">>", CLOSE],
      ["->", TYPE_OPERATOR],
      ["...", VARARGS],
      ["number", PRIMITIVE],
    ],
  },
  "#1370 a generic alias as an array element": {
    fixture: "generic-array-element-1370",
    scopes: [
      ["x", VARIABLE],
      ["{", OPEN],
      ["Box", TYPE],
      ["<", OPEN],
      ["number", PRIMITIVE],
      [">", CLOSE],
      ["}", CLOSE],
    ],
  },
  "#1376 union and intersection arguments inside << >>": {
    fixture: "instantiation-operators-1376",
    scopes: [
      ["f", FUNCTION_NAME],
      ["<<", OPEN],
      ["number", PRIMITIVE],
      ["|", TYPE_OPERATOR],
      ["string", PRIMITIVE],
      [">>", CLOSE],
      ["<<", OPEN],
      ["number", PRIMITIVE],
      ["&", TYPE_OPERATOR],
      ["string", PRIMITIVE],
      [">>", CLOSE],
      ["<<", OPEN],
      ["number", PRIMITIVE],
      ["|", TYPE_OPERATOR],
      ["string", PRIMITIVE],
      [">>", CLOSE],
    ],
  },
  "#1375 a generic function type returned by a function type": {
    fixture: "generic-function-return-1375",
    scopes: [
      ["F", TYPE],
      ["<", OPEN],
      ["a", TYPE],
      [">", CLOSE],
      ["->", TYPE_OPERATOR],
      ["<", OPEN],
      ["b", TYPE],
      [">", CLOSE],
      ["(", OPEN],
      ["a", TYPE],
      [",", COMMA],
      ["b", TYPE],
      [")", CLOSE],
      ["->", TYPE_OPERATOR],
      ["a", TYPE],
    ],
  },
  "#1378 a space before a function's generic list": {
    fixture: "spaced-generics-1378",
    scopes: [
      ["f", FUNCTION_NAME],
      ["<", OPEN],
      ["A", TYPE],
      [">", CLOSE],
      ["op", PARAMETER],
      [":", TYPE_OPERATOR],
      ["A", TYPE],
      ["->", TYPE_OPERATOR],
      ["A", TYPE],
    ],
  },
  "#1382 a line break inside typeof(...)": {
    fixture: "typeof-line-break-1382",
    scopes: [
      ["typeof", "support.function.luau"],
      ["(", OPEN],
      ["1", "constant.numeric.decimal.luau"],
      [")", CLOSE],
      ["typeof", "support.function.luau"],
      ["(", OPEN],
      ["1", "constant.numeric.decimal.luau"],
      [")", CLOSE],
    ],
  },
  "#1343 a block comment between a block keyword and its name": {
    fixture: "header-comment-blocks-1343",
    scopes: [
      ["banner", DEFINE_NAME],
      ["{", OPEN],
      ["color", "variable.other.property.define.sd"],
      ["red", "string.unquoted.identifier.sd"],
      ["hud", DEFINE_NAME],
      ["{", OPEN],
      ["text", "keyword.other.component.builtin.name.sd"],
      ["card", DEFINE_NAME],
      ["{", OPEN],
    ],
  },
  "#1343 a levelled block comment holding brackets between a keyword and its name": {
    fixture: "header-comment-levels-1343",
    scopes: [
      ["banner", DEFINE_NAME],
      ["{", OPEN],
      ["red", "string.unquoted.identifier.sd"],
      ["other", DEFINE_NAME],
      ["{", OPEN],
      ["blue", "string.unquoted.identifier.sd"],
      ["third", DEFINE_NAME],
      ["green", "string.unquoted.identifier.sd"],
      ["fourth", DEFINE_NAME],
      ["green", "string.unquoted.identifier.sd"],
      ["h", FUNCTION_NAME],
      ["x", PARAMETER],
    ],
  },
  "#1343 a block comment between the other header keywords and their names": {
    fixture: "header-comment-other-blocks-1343",
    control:
      'define Person {\n  name = "a"\n}\n' +
      "define animation.fade {\n  keyframes {\n    (from) { opacity = 0 }\n  }\n}\n" +
      "define theme.t {\n  colors { primary = \"red\" }\n}\n" +
      "define morph.m {\n  method = \"bend\"\n  keyframes {\n    { offset = 0, eyes { state = \"eyes.open\" } }\n    { offset = 0.4, eyes { state = \"eyes.closed\" } }\n  }\n}\n" +
      "screen hud {\n}\n" +
      "external message(x)\nscene start\n  Hi.\nend\n",
    scopes: [
      ["Person", DEFINE_NAME],
      ["with", WITH],
      ["fade", DEFINE_NAME],
      ["{", OPEN],
      ["t", DEFINE_NAME],
      ["{", OPEN],
      ["m", DEFINE_NAME],
      ["{", OPEN],
      ["method", "variable.other.property.define.sd"],
      ["hud", DEFINE_NAME],
      ["{", OPEN],
      ["message", FUNCTION_NAME],
      ["x", PARAMETER],
    ],
  },
  "#1343 a block comment between function and its name": {
    fixture: "header-comment-functions-1343",
    scopes: [
      ["f", FUNCTION_NAME],
      ["x", PARAMETER],
      ["g", FUNCTION_NAME],
      ["y", PARAMETER],
      ["Keys", TYPE],
      ["T", TYPE],
      ["t", PARAMETER],
      ["h", FUNCTION_NAME],
      ["z", PARAMETER],
      ["p", FUNCTION_NAME],
      ["w", PARAMETER],
    ],
  },
  "#1344 a loop condition on the line after for or while, in a function": {
    fixture: "loop-condition-next-line-in-function-1344",
    scopes: [
      ["i", VARIABLE],
      ["do", "keyword.control.do.luau"],
      ["x", VARIABLE],
      ["do", "keyword.control.do.luau"],
    ],
    within: [
      ["for\n    i", "LuauForCondition"],
      ["3\n  do", "LuauForLoop"],
      ["while\n    x", "LuauWhileCondition"],
      ["    x\n  do", "LuauWhileLoop"],
    ],
  },
  "#1647 a block comment before a multi-line if expression": {
    fixture: "if-expression-after-comment-1647",
    scopes: [
      ["if", "keyword.control.if.luau"],
      ["then", "keyword.control.then.luau"],
      ["else", "keyword.control.else.luau"],
      ["if", "keyword.control.if.luau"],
      ["then", "keyword.control.then.luau"],
      ["else", "keyword.control.else.luau"],
      [")", CLOSE],
      ["if", "keyword.control.if.luau"],
      ["then", "keyword.control.then.luau"],
      ["else", "keyword.control.else.luau"],
      ["if", "keyword.control.if.luau"],
      ["then", "keyword.control.then.luau"],
      ["else", "keyword.control.else.luau"],
    ],
  },
  "#1248 two calls on one line": {
    fixture: "calls-on-one-line-1248",
    scopes: [
      ["print", "support.function.luau"],
      ["print", "support.function.luau"],
      ["greet", FUNCTION_NAME],
      ["greet", FUNCTION_NAME],
    ],
  },
};

function compile(source: string) {
  const text = /^scene start\b/m.test(source) ? source : `scene start\nend\n${source}`;
  const compiler = new SparkdownCompiler();
  compiler.configure({
    files: [{ uri: URI, type: "script", name: "main", ext: "sd", text, version: 1, languageId: "sparkdown" }],
  } as never);
  const program = compiler.compile({ textDocument: { uri: URI } } as never).program as any;
  return (program.diagnostics?.[URI] ?? [])
    .filter((d: any) => d.severity === DiagnosticSeverity.Error)
    .map((d: any) => (typeof d.message === "string" ? d.message : d.message.value));
}

function unreadOrUnfinished(source: string): string[] {
  const found: string[] = [];
  const cursor = parseSource(source).topNode.cursor();
  do {
    if (cursor.type.isError || cursor.name === "LuauUnreadName" || cursor.name === "LuauUnreadCharacter") {
      found.push(`${cursor.name} at ${cursor.from}: ${JSON.stringify(source.slice(cursor.from, cursor.from + 12))}`);
    }
  } while (cursor.next());
  return found;
}

async function scopesOf(source: string, expected: [string, string][]): Promise<[string, string][]> {
  const tokens = (await tokenize(source)).flatMap((line) => line.tokens);
  const found: [string, string][] = [];
  let at = 0;
  for (const [text] of expected) {
    const index = tokens.findIndex((token, i) => i >= at && token.text === text);
    if (index < 0) {
      found.push([text, "(no such token)"]);
      continue;
    }
    found.push([text, tokens[index]!.scopes.at(-1)!]);
    at = index + 1;
  }
  return found;
}

function holders(source: string, expected: [string, string][]): [string, string][] {
  const tree = parseSource(source);
  return expected.map(([text, rule]) => {
    const offset = source.indexOf(text) + text.length - 1;
    for (let node: SyntaxNode | null = tree.resolveInner(offset, 1); node; node = node.parent) {
      if (node.name === rule) return [text, rule];
    }
    return [text, `(not in ${rule})`];
  });
}

describe("valid Luau forms the grammar reads with their usual scopes (#1924)", () => {
  for (const [name, form] of Object.entries(FORMS)) {
    const source = readFileSync(join(FORMS_DIR, `${form.fixture}.sd`), "utf8");
    describe(name, () => {
      test("leaves no unread or unfinished node", () => {
        expect(unreadOrUnfinished(source)).toEqual([]);
      });
      test("gives each token its usual scope", async () => {
        expect(await scopesOf(source, form.scopes)).toEqual(form.scopes);
      });
      if (form.within) {
        test("holds each token in its construct", () => {
          expect(holders(source, form.within!)).toEqual(form.within);
        });
      }
      test(form.control ? "compiles as its control does" : "compiles with no error", () => {
        expect(compile(source)).toEqual(form.control ? compile(form.control) : []);
      });
      if (form.output !== undefined) {
        test("shows its value", (context) => {
          const ctx = makeRuntimeStoryFromSource(source, context);
          expect(ctx.errorMessages).toEqual([]);
          expect(ctx.story.ContinueMaximally()).toBe(form.output);
        });
      }
    });
  }
});

test("an invalid attribute list before a top-level function reports Luau's error (#1924)", () => {
  expect(compile("@[native; deprecated] function first()\n  return 7\nend\nscene start\n  Value: {first()}.\nend\n")).toContain(
    "Expected ']' (to close '[' at column 2), got ';'",
  );
});

const LEXICAL_LINES = [
  '@[deprecated{reason = "] function"}] function f() return 7 end',
  '@[deprecated{reason = "\\"] function"}] function f() return 7 end',
  "@[deprecated{reason = [=[x]]=]}] --[=[ ]] function ]=]\nfunction f() return 7 end",
  "@[native] -- ] function\nfunction f() return 7 end",
  "@native --[=[x]]=] function f() return 7 end",
  "@[deprecated{reason = [====[a]=====]b]====]}]\n  function f() return 7 end",
  "@[deprecated{reason = [========[a]=========]b]========]}] function f() return 7 end",
];
test.for(LEXICAL_LINES)("an attribute line's arguments and comments leave it with its function (#1924): %j", (lines, context) => {
  const ctx = makeRuntimeStoryFromSource(`${lines}\nscene start\n  The answer is {f()}.\nend\n`, context);
  expect(ctx.errorMessages).toEqual([]);
  expect(ctx.story.ContinueMaximally()).toBe("The answer is 7.\n");
});

test.each([...LEXICAL_LINES, "@[deprecated{reason = `] function`}] function f() return 7 end"])(
  "an attribute line holds its function in one statement (#1924): %j",
  (lines) => {
    expect(holders(`${lines}\n`, [["return 7 end", "LuauFunctionAttributes"]])).toEqual([["return 7 end", "LuauFunctionAttributes"]]);
  },
);

test.for<[string]>([
  ["@native function a() return 1 end @native function b() return 2 end\nscene start\n  Values {a()} {b()}.\nend\n"],
  ["@native --[[c]] function a() return 1 end\n@native --[[c]] @checked function b() return 2 end\nscene start\n  Values {a()} {b()}.\nend\n"],
  ["@native -- a note that ends with end\nfunction a() return 1 end\n@native function b() return 2 end\nscene start\n  Values {a()} {b()}.\nend\n"],
  ['@native function a() local s = "--" return 1 end\n@native function b() return 2 end\nscene start\n  Values {a()} {b()}.\nend\n'],
  ["@native --[[ -- note ]] function a() return 1 end\n@native function b() return 2 end\nscene start\n  Values {a()} {b()}.\nend\n"],
  ['store a = @native function() local s = "--" return 1 end\n@native function b() return 2 end\nscene start\n  Values {a()} {b()}.\nend\n'],
])("attributed functions in a row are each their own statement (#1924): %j", ([source], context) => {
  expect(holders(source, [["return 2 end", "LuauFunctionAttributes"]])).toEqual([["return 2 end", "LuauFunctionAttributes"]]);
  const ctx = makeRuntimeStoryFromSource(source, context);
  expect(ctx.errorMessages).toEqual([]);
  expect(ctx.story.ContinueMaximally()).toBe("Values 1 2.\n");
});

test.for<[string, string]>([
  ["@native\n---@param x number\nfunction f(x) return x end\nscene start\n  Value {f(3)}.\nend\n", "Value 3.\n"],
  ["function m()\n  local f = @native\n    ---@param x number\n    function(x) return x end\n  return f(4)\nend\nscene start\n  Value {m()}.\nend\n", "Value 4.\n"],
  ["@native --- doc ending with end\nfunction f(x) return x end\nscene start\n  Value {f(5)}.\nend\n", "Value 5.\n"],
])("a documentation comment between attributes and their function (#1924): %j", async ([source, output], context) => {
  const doc: [string, string][] = [["---", "comment.luau"]];
  if (source.includes("@param")) doc.push(["@param", "storage.type.class.luadoc.luau"]);
  expect(await scopesOf(source, doc)).toEqual(doc);
  const ctx = makeRuntimeStoryFromSource(source, context);
  expect(ctx.errorMessages).toEqual([]);
  expect(ctx.story.ContinueMaximally()).toBe(output);
});

test.each([
  ['@[deprecated{reason="--"}] function greet() return "Hello" end\n@hud: text\nThe story continues.\n', "hud"],
  ["@native --[[ -- note ]] function greet() return \"Hello\" end\n@hud.panel: text\nThe story continues.\n", "hud.panel"],
  ["@native -- note\n@hud: text\n", "hud"],
])("a write after an attribute line stays a write (#1924): %j", (source, target) => {
  expect(holders(source, [[`@${target}:`, "InlineWrite"]])).toEqual([[`@${target}:`, "InlineWrite"]]);
  expect(compile(source).filter((message: string) => message.includes(`'@${target.split(".")[0]}'`))).toEqual([]);
});

test("attributes before a local declaration report the missing function (#1924)", () => {
  expect(compile("scene start\n  @native\n  local answer = 42\n  The story continues.\nend\n")).toContain(
    "Expected 'function' after local declaration with attribute, but got 'answer' instead",
  );
});

test("an attribute line with no function reports Luau's error (#1924)", () => {
  const missing = "Expected 'function', 'local function', 'const function', 'declare function' or a function type declaration after attribute, but got <eof> instead";
  expect(compile(readFileSync(join(FORMS_DIR, "line-start-attribute-alone-921.sd"), "utf8"))).toContain(missing);
  expect(compile('@[deprecated{reason = "] function"}]\nscene start\n  Hello.\nend\n')).toContain(missing);
});

test.for<[string]>([
  ["@[deprecated{reason = [====[a]=====]b]====]}] function first() return 7 end\nscene start\n  The answer is {first()}.\nend\n"],
  ["@[deprecated{reason = [=======[a]=====]b]=======]}] function first() return 7 end\nscene start\n  The answer is {first()}.\nend\n"],
  ["@[deprecated{reason = [========[a]=========]b]========]}] function first() return 7 end\nscene start\n  The answer is {first()}.\nend\n"],
  ["@[deprecated{reason = [=[a]]=]}] function first() return 7 end\nscene start\n  The answer is {first()}.\nend\n"],
])("a long string holding a close of another level keeps its function (#1924): %j", ([source], context) => {
  const ctx = makeRuntimeStoryFromSource(source, context);
  expect(ctx.errorMessages).toEqual([]);
  expect(ctx.story.ContinueMaximally()).toBe("The answer is 7.\n");
});

test.each([
  ["@[native deprecated] function first() return 7 end\nscene start\n  The answer is {first()}.\nend\n", "Expected ']' (to close '[' at column 2), got 'deprecated'"],
  ["store f = @[nativ] function() return 7 end\nscene start\n  The answer is {f()}.\nend\n", "Invalid attribute '@nativ'"],
  ["store missing = @[native]\n() return 7 end\nscene start\n  Prose.\nend\n", "Expected 'function' declaration after attribute, but got <eof> instead"],
])("an attribute list's error is reported (#1924): %j", (source, message) => {
  expect(compile(source)).toContain(message);
});

test("a line of many attribute lists parses at once (#1924)", () => {
  const source = "@[native] ".repeat(28) + "\n";
  const start = performance.now();
  parseSource(source);
  expect(performance.now() - start).toBeLessThan(2000);
});

test("an attribute argument that is not a literal reports Luau's errors (#1924)", () => {
  const source = 'function main()\n  local reason = "why"\n  @[deprecated{reason=reason}]\n  function f() end\nend\nscene start\n  Hello.\nend\n';
  const expected = ["Only literals can be passed as arguments for attributes", "Only constant string allowed as value for 'reason'"];
  expect(compile(source)).toEqual(expected);
  expect(checkLuau('local reason = "why"\n@[deprecated{reason=reason}]\nfunction f() end\n').syntaxDiagnostics.map((d) => d.message)).toEqual(expected);
});

test("a header keyword inside a body line's comment declares no name (#1924)", () => {
  const source = "define style.banner {\n  --[[style --[[note]] \"accidental\"\n}\nHello.\n";
  const names: string[] = [];
  parseSource(source).iterate({
    enter: (node) => {
      if (node.name === "LuauDefineName") names.push(source.slice(node.from, node.to));
    },
  });
  expect(names).toEqual(["banner"]);
});

describe("tree-shape residues read to their end (#1924)", () => {
  test.each([
    ["#1373 a statement after a repeat-until call condition", "local x = 1\nlocal function p() return true end\nrepeat until p() x = x\n"],
    ["#924 an if expression returned before its block's end", "local function foo(a) return if a then 2 else 3 end\n"],
    ["#924 an if expression before an until", "local x = 1\nrepeat x = if x then 2 else 3 until x\n"],
  ])("%s", (_name, source) => {
    expect(checkLuau(source).syntaxDiagnostics.map(describeDiagnostic)).toEqual([]);
  });
});
