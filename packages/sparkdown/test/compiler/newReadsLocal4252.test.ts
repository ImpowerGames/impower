import { describe, expect, test } from "vitest";
import type { SparkDiagnostic } from "../../src/compiler/types/diagnosticTypes";
import type { RecordingContext } from "../corpus/recordedStory";
import { testCompiler } from "../engineUnderTest";
import { recordedScript, storyBeats } from "../program/programHarness";
import { coded, reportText } from "../reportText";

const uri = "inmemory:///main.sd";

const DEFINITIONS = `define item {
  sharpness = 1
}

define tool {
  sharpness = 5
}

define tool.saw {
  sharpness = 7
}

define box {
  inner = 0
}

`;
const FIRST_LINE = DEFINITIONS.split("\n").length - 1;

const indented = (body: string) => body.replace(/^/gm, "  ");
const scene = (body: string) => `scene start\n${indented(body)}\nend\n`;
const inFunction = (body: string) => `function f()\n${indented(body)}\nend\n\n${scene("Got {f().sharpness}.")}`;

const shown = ({ data, range, code, message }: SparkDiagnostic) =>
  `${range.start.line - FIRST_LINE}:${range.start.character}-${range.end.character} ${code}: ${reportText({ code, message, data })}`;

const compiled = (script: string) => {
  const compiler = testCompiler();
  compiler.configure({ files: [{ uri, type: "script", name: "main", ext: "sd", text: DEFINITIONS + script, version: 1, languageId: "sparkdown" }] });
  return { compiler, program: compiler.compile({ textDocument: { uri } }).program };
};

const diagnosticsOf = ({ diagnostics }: ReturnType<typeof compiled>["program"]) =>
  Object.values(diagnostics ?? {})
    .flat()
    .map(shown);

const outcome = (script: string, context: RecordingContext) => {
  const { beats, errors } = storyBeats(recordedScript(DEFINITIONS + script, context));
  return { diagnostics: diagnosticsOf(compiled(script).program), texts: beats.map(({ text }) => text.trim()), errors };
};

const makes = (sharpness: number, ...diagnostics: string[]) => ({ diagnostics, texts: [`Got ${sharpness}.`], errors: [] });

describe("the name after `new` reads the local of that name", () => {
  const USES = ["new T()", "new T", "new T { weight = 2 }"];

  test.for(USES)("%s in the local's own function", (use, context) => {
    expect(outcome(inFunction(`local T = item\nreturn ${use}`), context)).toEqual(makes(1));
  });

  test.for(USES)("%s in a nested function", (use, context) => {
    expect(outcome(inFunction(`local T = item\nlocal function g() return ${use} end\nreturn g()`), context)).toEqual(makes(1));
  });

  test.for([
    ["a function value", inFunction("local T = item\nlocal g = function() return new T() end\nreturn g()")],
    ["a const", inFunction("const T = item\nlocal function g() return new T() end\nreturn g()")],
    ["a parameter", `function make(T)\n  local function g() return new T() end\n  return g()\nend\n\n${scene("Got {make(item).sharpness}.")}`],
    ["a function two levels in", inFunction("local T = item\nlocal function g()\n  local function h() return new T() end\n  return h()\nend\nreturn g()")],
    ["a local assigned before the read", inFunction("local T\nT = item\nlocal function g() return new T() end\nreturn g()")],
    ["a loop", inFunction("local T = item\nlocal r = nil\nfor i = 1, 2 do\n  r = new T()\nend\nreturn r")],
    ["a local named like a definition", inFunction("local tool = item\nlocal function g() return new tool() end\nreturn g()")],
    ["a scene's local", scene("& local T = item\n& local g = function() return new T() end\nGot {g().sharpness}.")],
    ["a branch's local", "scene start\n  -> one\n  branch one\n    & local T = item\n    & local g = function() return new T() end\n    Got {g().sharpness}.\n  end\nend\n"],
    ["a definition's property", inFunction("local T = item\ndefine box.b {\n  inner = new T()\n}\nreturn box.b.inner")],
    ["a definition's method", inFunction("local T = item\ndefine box.b {\n  declare make = function(self)\n    return new T()\n  end\n}\nreturn box.b:make()")],
    ["an arm of an alternator", inFunction("local T = item\nlocal function g()\n  local r = queue | new T | T end\n  return r\nend\nreturn g(), T")],
  ] as const)("%s", ([, script], context) => {
    expect(outcome(script, context)).toEqual(makes(1));
  });

  test("a local that holds a kind, as the first name of a dotted one", (context) => {
    expect(outcome(inFunction("local K = tool\nlocal function g() return new K.saw() end\nreturn g()"), context)).toEqual(makes(7));
  });

  test("a local named like the second name of a dotted one is not read", (context) => {
    expect(outcome(inFunction("local saw = item\nreturn new tool.saw()"), context)).toEqual(
      makes(7, "1:8-11 LocalUnused: Variable 'saw' is never used; prefix with '_' to silence"),
    );
  });

  test("a local with no value is reported where `new` reads it", () => {
    expect(diagnosticsOf(compiled(inFunction("local T\nreturn new T()")).program)).toEqual([
      `2:13-14 UninitializedLocal: Variable 'T' defined at line ${FIRST_LINE + 2} is never initialized or assigned; initialize with 'nil' to silence`,
    ]);
  });
});

describe("`new` on a definition's name", () => {
  test.for([
    ["in a function", inFunction("return new item()")],
    ["in a function nested in another", inFunction("local function g() return new item() end\nreturn g()")],
    ["after a local of the name is out of scope", scene("do\n  local item = tool\n  tool.sharpness = item.sharpness\nend\n& local g = function() return new item() end\nGot {g().sharpness}.")],
  ] as const)("%s", ([, script], context) => {
    expect(outcome(script, context)).toEqual(makes(1));
  });

  test("before a local of the name is declared", (context) => {
    const script = inFunction("local function g() return new item() end\nlocal item = tool\nreturn g(), item");
    expect(outcome(script, context)).toEqual(
      makes(1, `2:8-12 LocalShadow: Variable 'item' shadows a global variable used at line ${FIRST_LINE + 2}`),
    );
  });

  test("beside a local that nothing reads", (context) => {
    expect(outcome(inFunction("local T = item\nreturn new item()"), context)).toEqual(
      makes(1, "1:8-9 LocalUnused: Variable 'T' is never used; prefix with '_' to silence"),
    );
  });
});

test("renaming the local and naming it back reports what a fresh compile reports", () => {
  const script = scene("& local T = item\n& local g = function() return new T() end\nGot {g().sharpness}.");
  const { compiler, program } = compiled(script);
  expect(diagnosticsOf(program)).toEqual([]);
  const at = { line: FIRST_LINE + 1, character: 10 };
  const rename = (text: string, version: number) => {
    compiler.updateDocument({ textDocument: { uri, version }, contentChanges: [{ range: { start: at, end: { ...at, character: 11 } }, text }] });
    return diagnosticsOf(compiler.compile({ textDocument: { uri } }).program);
  };
  const renamed = [`2:36-37 unresolved-variable: ${coded("unresolved-variable", { name: "T" })}`];
  expect(diagnosticsOf(compiled(script.replace("local T", "local U")).program)).toEqual(renamed);
  expect(rename("U", 2)).toEqual(renamed);
  expect(rename("T", 3)).toEqual([]);
});
