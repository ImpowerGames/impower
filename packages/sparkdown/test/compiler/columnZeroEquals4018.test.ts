import { describe, expect, test } from "vitest";
import type { RecordingContext } from "../corpus/recordedTests";
import { testCompiler } from "../engineUnderTest";
import { reportText } from "../reportText";
import { makeRuntimeStoryFromSource } from "../runtime/runtimeRecordingHarness";
import { parseSource } from "./grammarSnapshot";
import { Editor, expectParity, openRegistry } from "./incrementalParity";
import { statementExtentProblems } from "./luauStatementExtents";
import { parseOfficialSyntax } from "./officialSyntax";
import { compareEnginesFull, formatDivergences } from "./scopeEquality";

const URI = "inmemory:///main.sd";

const EQUALS = ["=", "=  ", "=\t", "= -- why", "=-- why", "= --[[ why ]]", "= --[[ why\nmore\n]]", "=\n", "=\n  -- why"];

const IF_VALUES = [
  "if a\n    then b\n    else c",
  "if a then b else c",
  "if not a\n    then 9\n    elseif a\n    then b\n    else c",
];
const VALUES = [...IF_VALUES, "(function() return b end)()", "({ b, c })[1]", "math.max(b, 0)"];

type Form = (value: string) => string;

const LOOPS: Form[] = ["for i", "for i: number"].map((names) => (value) => `  local s = 0\n  ${names}\n${value}, 3 do\n    s += i\n  end\n  return s`);
const ASSIGNMENTS: Form[] = [
  (value) => `  local x\n${value}\n  return x`,
  (value) => `  local x: number, y\n${value}, 5\n  return x`,
  (value) => `  local x = 0\n  x\n${value}\n  return x`,
  (value) => `  local x, y = 0, 0\n  x, y\n${value}, 5\n  return x`,
  (value) => `  local t = {}\n  t["k"]\n${value}\n  return t.k`,
  (value) => `  local t = {}\n  do\n    t.k\n${value}\n  end\n  return t.k`,
  (value) => `  local t = {\n    k\n${value},\n    j = 2,\n  }\n  return t.k`,
  (value) => `  local t = {\n    ["k"]\n${value},\n    j = 2,\n  }\n  return t.k`,
];

const functions = (bodies: readonly string[]) => bodies.map((body, i) => `function f${i}(a: any, b: any, c: any)\n${body}\nend\n`).join("");
const story = (bodies: readonly string[]) => `${functions(bodies)}scene start\n${bodies.map((_, i) => `  Value {f${i}(true, 1, 2)}.`).join("\n")}\nend\n`;

function extentProblems(body: string): string[] {
  const luau = functions([body]);
  const { root, diagnostics } = parseOfficialSyntax(luau);
  expect(diagnostics.map((error) => error.message)).toEqual([]);
  const text = story([body]);
  return statementExtentProblems(parseSource(text), text, { luau, root, from: 0, to: luau.length, documentOffset: (at) => at });
}

function play(text: string, context: RecordingContext) {
  const { story: played, errorMessages } = makeRuntimeStoryFromSource(text, context);
  return { errors: errorMessages, output: played.ContinueMaximally().split("\n").slice(0, -1) };
}

function errorsOf(text: string): string[] {
  const compiler = testCompiler();
  compiler.configure({ files: [{ uri: URI, type: "script", name: "main", ext: "sd", text, version: 1, languageId: "sparkdown" }] });
  const { program } = compiler.compile({ textDocument: { uri: URI } });
  return Object.values(program.diagnostics ?? {})
    .flat()
    .filter((diagnostic) => diagnostic.severity === 1)
    .map(reportText);
}

const shown = (bodies: readonly string[], value: number) => ({ errors: [], output: bodies.map(() => `Value ${value}.`) });

describe.each([
  ["a loop's header", LOOPS, 6],
  ["a declaration, an assignment or a table's field", ASSIGNMENTS, 1],
] as const)("an `=` in column 0 of %s takes the value on the next line (I-4018)", (_, forms, result) => {
  test("each statement ends where Luau ends it", () => {
    const bodies = forms.flatMap((form) => VALUES.flatMap((value) => EQUALS.flatMap((equals) => [form(`${equals}\n    ${value}`), form(`${equals}\n${value}`)])));
    expect(bodies.filter((body) => extentProblems(body).length > 0)).toEqual([]);
  });

  test("the value is the one the line gives", (context) => {
    const bodies = forms.flatMap((form) => [IF_VALUES[0]!, "math.max(b, 0)"].map((value) => form(`=\n    ${value}`)));
    expect(play(story(bodies), context)).toEqual(shown(bodies, result));
  });
});

test("a define's method and code in a line of text take the value too", (context) => {
  const text = `define thing {
  function go()
    local x
=
      if true
      then 5
      else 6
    return x
  end
}
scene start
  Value {thing.go()}.
  Value {(function() local x
=
  if true then 5 else 2
  return x end)()}.
end
`;
  expect(play(text, context)).toEqual({ errors: [], output: ["Value 5.", "Value 5."] });
});

test.each([
  ["an `if` value with no `else`", "  local x\n=\nif a then\n  1\n  return x", ["Expected 'else' when parsing if then else expression, got 'return'"]],
  ["an `if` value with an `end`", "  local x\n=\nif a then\n  1\nelse\n  2\n  end\n  return x", ["top-level-statement", "Expected <eof>, got 'end'"]],
  ["no value", "  local x\n=\n  return x", ["Expected identifier when parsing expression, got 'return'"]],
  ["a loop's `if` value with no `else`", "  for i\n=\n    if a\n    then 1, 3 do\n    b += i\n  end", ["Expected 'else' when parsing if then else expression, got ','"]],
  ["a loop with no `do`", "  for i\n=\n    if a\n    then b\n    else c, 3\n    b += i\n  end", ["Expected 'do' when parsing for loop, got 'b'"]],
])("%s after an `=` in column 0 is reported as after an indented one", (_, body, errors) => {
  expect(errorsOf(story([body]))).toEqual(errors);
  expect(errorsOf(story([body.replace("\n=", "\n  =")]))).toEqual(errors);
});

test("an operator that ends in `=` keeps its value and its reading", () => {
  const bodies = ["==", "~=", "<=", ">=", "+=", "-=", "*=", "/=", "%=", "^=", "..="].flatMap((operator) => {
    const compares = /^[=~<>]/.test(operator);
    return VALUES.map((value) => `  ${compares ? "local x = b" : "b"}\n${operator}\n    ${value}\n  return 1`);
  });
  expect(bodies.flatMap(extentProblems)).toEqual([]);
});

test("an `=` in column 0 of a string or a comment begins no value", () => {
  const block = "  if a then\n    return 1\n  end\n  return 0";
  const texts = ["[[\n= ]]", "[[\n=\n]]", "[=[\n=]=]", "`\\\n=`", '"\\\n="', '"\\z\n="', "1 --[[\n= ]]", "1 --[=[\n=]=]", "1\n--=", "1\n-- ="];
  expect(texts.flatMap((text) => extentProblems(`  local x = ${text}\n${block}`))).toEqual([]);
});

test("an `=` alone on a scene's line stays text", (context) => {
  const text = "store x = true\nscene start\n  Hello.\n=\n  if x then\n    Bye.\n  end\nend\n";
  expect(play(text, context)).toEqual({ errors: [], output: ["Hello.", "=", "Bye."] });
});

describe("the editors", () => {
  test("read the same scopes", async () => {
    for (const form of [...LOOPS, ...ASSIGNMENTS]) {
      for (const body of IF_VALUES.flatMap((value) => EQUALS.map((equals) => form(`${equals}\n    ${value}`)))) {
        const result = await compareEnginesFull(story([body]));
        expect(result.divergences, formatDivergences(result.source, result.divergences)).toEqual([]);
      }
    }
  });

  test.each([LOOPS[0]!, ASSIGNMENTS[0]!, ASSIGNMENTS[2]!, ASSIGNMENTS[6]!].map((form) => [form("=\n    if a\n    then b\n    else c")]))("read an edited `=` as a new parse does: %j", (body) => {
    const text = story([body]);
    const at = text.indexOf("\n=\n") + 1;
    const editor = new Editor(openRegistry(URI, text), URI, text);
    const edit = (from: number, to: number, insert: string) => {
      editor.replace(from, to, insert);
      expectParity(editor.registry, URI, editor.text, JSON.stringify([from - at, to - at, insert]));
    };
    edit(at, at + 1, "");
    edit(at, at, "=");
    edit(at, at, "  ");
    edit(at, at + 2, "");
    edit(at + 1, at + 1, "=");
    edit(at + 1, at + 2, "");
    edit(at + 1, at + 1, " -- c =");
    edit(at - 1, at, " ");
    edit(at - 1, at, "\n");
  });
});
