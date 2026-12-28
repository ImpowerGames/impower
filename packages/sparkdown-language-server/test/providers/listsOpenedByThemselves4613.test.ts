import { DEFAULT_OPTIONAL_DEFINITIONS } from "@impower/spark-engine/src/game/modules/DEFAULT_OPTIONAL_DEFINITIONS";
import { DEFAULT_SCHEMA_DEFINITIONS } from "@impower/spark-engine/src/game/modules/DEFAULT_SCHEMA_DEFINITIONS";
import { SparkdownDocumentRegistry } from "@impower/sparkdown/src/compiler/documents";
import { type SparkProgram } from "@impower/sparkdown/src/compiler/types";
import { beforeAll, describe, expect, test } from "vitest";
import { getCompletions } from "../../src/utils/providers/getCompletions";
import { compileProject, complete, labelsAt } from "./completionHarness";
import { inFunction, inLuauFile } from "./typedCompletionHarness";

const STARTS_A_STATEMENT = ["local", "function", "if", "for", "while"];

const typedBefore = (source: string) => source[source.indexOf("@1") - 1]!;

const inScript = (source: string, trigger?: string) => labelsAt(source, { trigger });

const inLuau = (source: string, trigger?: string): string[] => {
  const uri = "file:///proj/helpers.luau";
  const documents = new SparkdownDocumentRegistry(["characters", "declarations", "references"]);
  documents.set({ textDocument: { uri, text: source.replace("@1", ""), version: 1, languageId: "luau" } });
  const document = documents.get(uri)!;
  const tree = documents.tree(uri);
  const read = (from: number, to: number) => document.read(from, to);
  const items = getCompletions(
    document,
    tree,
    new Map([[uri, { annotations: documents.annotations(uri), tree, read }]]),
    undefined,
    undefined,
    document.positionAt(source.indexOf("@1")),
    trigger === undefined ? undefined : { triggerKind: 2, triggerCharacter: trigger },
  );
  return (items ?? []).map(({ label }) => label);
};

const inBody = (line: string) => `function g()\n  ${line}\nend\n`;

describe.each([
  ["a script", inScript],
  ["a Luau file", inLuau],
])("a list that opens by itself in the Luau code of %s (I-4613)", (_place, list) => {
  const own = (source: string) => list(source, typedBefore(source));

  test.each([
    ["a function's header", "function blah()@1"],
    ["a local function's header", inBody("local function f()@1")],
    ["a call", inBody("f()@1")],
    ["a value in parentheses", inBody("local x = (a + b)@1")],
    ["a table", inBody("local t = {}@1")],
    ["a string", inBody('local s = "abc"@1')],
    ["an index", inBody("t[1]@1")],
  ])("stays closed after the closing character of %s (I-4546)", (_name, source) => {
    expect(own(source)).toEqual([]);
  });

  test.each([
    ["a function's header", "function blah() @1", []],
    ["a header with a return type", "function blah(): number @1\nend\n", []],
    ["a call", inBody("f() @1"), []],
    ["an index", inBody("t[1] @1"), []],
    ["`end`", inBody("do end @1"), []],
    ["`then`", inBody("if x then @1"), []],
    ["`break`", inBody("while x do break @1 end"), []],
    ["the space before a statement", inBody("f()\n  @1"), []],
    ["a value in parentheses", inBody("local x = (a + b) @1"), ["and", "or"]],
    ["a table", inBody("local t = {} @1"), ["and", "or"]],
    ["a string", inBody('local s = "abc" @1'), ["and", "or"]],
    ["a `return`'s value", inBody("if x then return y @1"), ["and", "or"]],
    ["a finished `if` expression", inBody("local a = if x then 1 else 2 @1"), ["and", "or"]],
    ["an `if`'s condition", inBody("if x @1"), ["and", "or", "then"]],
    ["a `while`'s condition", inBody("while x @1"), ["and", "do", "or"]],
    ["a `for`'s names", inBody("for k, v @1"), ["in"]],
    ["a `for`'s bounds", inBody("for i = 1, 2 @1"), ["do"]],
  ])("offers after a space only the words that continue %s (I-4546)", (_name, source, expected) => {
    expect(own(source).sort()).toEqual(expected);
  });

  test.each([
    ["at the top of the script", "function blah()\n@1"],
    ["after a statement", inBody("f()\n@1")],
    ["after a block's `end`", inBody("do\n  end\n@1")],
    ["in a nested block", inBody("if x then\n@1\n  end")],
    ["in a table", inBody("local t = {\n@1\n  }")],
    ["in a call", inBody("f(\n@1\n  )")],
    ["after `return`", inBody("return\n@1")],
    ["below a comment", inBody("-- note\n@1")],
  ])("stays closed on a new line %s (I-4610)", (_name, source) => {
    expect(own(source)).toEqual([]);
    expect(list(source)).not.toEqual([]);
  });

  test.each([
    ["after a header", "function blah()@1"],
    ["after a header and a space", "function blah() @1"],
    ["after a call and a space", inBody("f() @1")],
    ["after a value and a space", inBody("local x = (a + b) @1")],
    ["on a new line", inBody("f()\n@1")],
    ["after a typed letter", inBody("f()\n  l@1")],
  ])("offers the start of a statement when asked %s", (_name, source) => {
    expect(list(source)).toEqual(expect.arrayContaining(STARTS_A_STATEMENT));
  });

  test("offers `end` when asked after an open function's header", () => {
    expect(list("local function f()@1")).toContain("end");
  });

  test.each([
    ["`=`", inBody("local a =@1")],
    ["`= `", inBody("local a = @1")],
    ["`(`", inBody("f(@1)")],
    ["`,`", inBody("f(1,@1)")],
    ["`, `", inBody("f(1, @1)")],
    ["`{`", inBody("local t = {@1}")],
    ["`return `", inBody("return @1")],
    ["`if `", inBody("if @1")],
    ["`.`", inBody("math.@1")],
  ])("offers after %s what an asked list offers", (_name, source) => {
    expect(own(source)).toEqual(list(source));
    expect(own(source)).not.toEqual([]);
  });
});

test("a new line after a function's `end` in a Luau file opens no list by itself (I-4610)", () => {
  const source = "function f()\n  local a = 1\nend\n@1";
  expect(inLuau(source, "\n")).toEqual([]);
  expect(inLuau(source)).toEqual(expect.arrayContaining(["f", ...STARTS_A_STATEMENT]));
});

test.each([
  ["a method in a define", "define card {\n  function new()@1\n  end\n}\n"],
  ["a method's body after a space", "define card {\n  function new()\n    f() @1\n  end\n}\n"],
  ["a method's body on a new line", "define card {\n  function new()\n@1\n  end\n}\n"],
  ["a marked statement after a space", "scene a\n  & f() @1\nend\n"],
  ["a layout's handler after a space", 'layout hud {\n  button "a" @click={ f() @1}\n}\n'],
  ["a layout's handler on a new line", 'layout hud {\n  button "a" @click={\n@1\n  }\n}\n'],
  ["a stored table on a new line", "store y = {\n@1\n}\n"],
])("the Luau code of %s opens no list by itself (I-4613)", (_place, source) => {
  expect(complete(source, { at: "1", trigger: typedBefore(source) }).labels).toEqual([]);
  expect(complete(source, { at: "1" }).labels).not.toEqual([]);
});

describe("a list that opens by itself outside Luau code keeps its entries (I-4613)", () => {
  const definitions = { optionals: DEFAULT_OPTIONAL_DEFINITIONS, schemas: DEFAULT_SCHEMA_DEFINITIONS };
  let program: SparkProgram;

  beforeAll(() => {
    program = compileProject("scene shop\nend\n", [], definitions);
  }, 300_000);

  test.each([
    ["a picture command after its verb", "scene a\n  [[show @1]]\nend\n", "backdrop"],
    ["a picture command after its channel", "scene a\n  [[show backdrop @1]]\nend\n", "with"],
    ["a picture command after a quoted picture", 'scene a\n  [[show backdrop "black" @1]]\nend\n', "with"],
    ["a sound command after its verb", "scene a\n  ((play @1))\nend\n", "music"],
    ["a sound command after its sound", "scene a\n  ((play music theme @1))\nend\n", "loop"],
    ["an arrow in story text", "scene shop\nend\nscene b\n  -> @1\nend\n", "shop"],
    ["a `define` header", "define @1", "style"],
    ["a `define` header after its name", "define fog @1", "as"],
    ["a new line in a `define` body", "define style.fog {\n@1\n}\n", "position"],
    ["a quoted value in a `define` body", 'define style.fog {\n  position = "@1"\n}\n', "absolute"],
    ["a new line in a layout", "layout hud {\n@1\n}\n", "text"],
    ["a new line in a layout's block", "store x = 1\nlayout hud {\n  if x then\n@1\n  end\n}\n", "text"],
    ["a closed block in a layout", "layout hud {\n  box {\n  }@1\n}\n", "text"],
    ["a closed block in a `define` body", "define fog {\n  size {\n    x = 1\n  }@1\n}\n", "math"],
    ["a new line in the front matter", "---\n@1\n---\n", "title"],
  ])("%s", (_place, source, entry) => {
    const options = { program, config: { definitions } };
    const own = labelsAt(source, { ...options, trigger: typedBefore(source) });
    expect(own).toContain(entry);
    expect(own).toEqual(labelsAt(source, options));
  });
});

describe("the type checker adds nothing to a list that opened by itself (I-4613)", () => {
  const source = ["type function F(t)", "  local a = (t) @1", "@2", "  return t@3", "end"].join("\n");

  test.each([
    ["a function", inFunction],
    ["a Luau file", inLuauFile],
  ])("in %s", async (_place, open) => {
    const { at } = await open(source);
    expect((await at("1", " ")).labels).toEqual(["and", "or"]);
    expect((await at("2", "\n")).labels).toEqual([]);
    expect((await at("2")).labels).toContain("t");
  });
});
