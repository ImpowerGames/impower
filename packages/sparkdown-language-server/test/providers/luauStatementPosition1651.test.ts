import { SparkdownCompiler } from "@impower/sparkdown/src/compiler";
import { SparkdownDocumentRegistry } from "@impower/sparkdown/src/compiler/documents";
import { beforeAll, describe, expect, test } from "vitest";
import { getCompletions } from "../../src/utils/providers/getCompletions";
import { complete, labelsAt } from "./completionHarness";

const STATEMENT = ["local", "const", "function", "do", "if", "for", "while", "repeat", "return"];
const MARKED_STATEMENT = ["local", "do", "if", "for", "while", "repeat"];
const VALUE = ["true", "false", "nil", "not", "function", "if"];
const KEYWORDS = [
  ...new Set([...STATEMENT, ...VALUE, "and", "or", "in", "then", "else", "elseif", "end", "until", "break", "continue"]),
];

const keywordsAt = (source: string, at?: string) =>
  labelsAt(source, { at }).filter((label) => KEYWORDS.includes(label)).sort();
const sorted = (...keywords: string[]) => [...new Set(keywords)].sort();

const labelsInLuauFile = (source: string): string[] => {
  const uri = "file:///proj/helpers.luau";
  const documents = new SparkdownDocumentRegistry(["characters", "declarations", "references"]);
  const text = source.replace("@1", "");
  documents.set({ textDocument: { uri, text, version: 1, languageId: "luau" } });
  const document = documents.get(uri)!;
  const script = {
    annotations: documents.annotations(uri),
    tree: documents.tree(uri),
    read: (from: number, to: number) => document.read(from, to),
  };
  const position = document.positionAt(source.indexOf("@1"));
  const items = getCompletions(document, script.tree, new Map([[uri, script]]), undefined, undefined, position, undefined);
  return (items ?? []).map((item) => String(item.label));
};

const inMain = (body: string) => `store gold = 5\nfunction main(test)\n${body}\nend\n`;

describe("names where nothing is typed in Luau code (I-574)", () => {
  const source = [
    "store gold = 5",
    "",
    "function main(test)",
    "  @1",
    "  local a = @2",
    "  local b=@3",
    "  for x = @4, 10 do",
    "  end",
    "  repeat",
    "  until @5",
    "  f(`total = {@6}`)",
    "  f(1);@7",
    "end",
    "",
    "You have {@8} gold.",
    "",
  ].join("\n");

  test.each(["1", "2", "3", "4", "5", "6", "7"])("position @%s offers the global and the parameter", (at) => {
    expect(labelsAt(source, { at })).toEqual(expect.arrayContaining(["gold", "test"]));
  });

  test("an empty interpolation in story text offers the global and not the parameter", () => {
    const labels = labelsAt(source, { at: "8" });
    expect(labels).toContain("gold");
    expect(labels).not.toContain("test");
  });

  test.each([
    ["after an operator", "  local a = 1 + @1"],
    ["after `not`", "  if not @1 then\n  end"],
    ["in a call's arguments", "  f(@1)"],
    ["after a comma in a call", "  f(1, @1)"],
    ["in a table", "  local t = { @1 }"],
    ["in an index", "  local t = u[@1]"],
    ["after `return`", "  return @1"],
    ["after `in`", "  for k, v in @1 do\n  end"],
    ["in a cast's operand", "  local a = (@1) :: number"],
  ])("%s", (_place, body) => {
    expect(labelsAt(inMain(body))).toEqual(expect.arrayContaining(["gold", "test", "true"]));
  });

  test.each([
    ["a stored value", "store gold = 5\nstore more = @1\n"],
    ["a marked statement", "store gold = 5\n& gold = @1\n"],
    ["a story `if`", "store gold = 5\nif not @1 then\nend\n"],
    ["a story `until`", "store gold = 5\nrepeat\nuntil @1\n"],
    ["a choice's condition", "store gold = 5\n* if (@1) Pick\n"],
    ["a divert's arguments", "store gold = 5\n-> shop(@1)\n"],
    ["a dotted divert's arguments", "store gold = 5\n-> shop.counter(@1)\n"],
    ["a scene parameter's default", "store gold = 5\nscene shop(a = @1)\nend\n"],
    ["a component parameter's default", "store gold = 5\ncomponent card(size = @1) {\n}\n"],
    ["a later parameter's default", "store gold = 5\ncomponent card(size = 1, tone = @1) {\n}\n"],
    ["a call in a parameter's default", "store gold = 5\ncomponent card(size = f(1, @1)) {\n}\n"],
    ["a dotted divert's second argument", "store gold = 5\n-> shop.counter(1, @1)\n"],
    ["a story `if` with `then` written", "store gold = 5\nif @1 then\nend\n"],
    ["a story `if` with nothing after it", "store gold = 5\nif @1\n"],
    ["a story `if` above its body", "store gold = 5\nif @1\n  Hello.\nend\n"],
    ["a scene's `if`", "store gold = 5\nscene a\n  if @1 then\n  end\nend\n"],
    ["a story `elseif`", "store gold = 5\nif gold then\nelseif @1 then\nend\n"],
    ["a story `while` with `do` written", "store gold = 5\nwhile @1 do\nend\n"],
    ["a story `while` with nothing after it", "store gold = 5\nwhile @1\n"],
    ["a story `for`'s bounds", "store gold = 5\nfor i = @1 do\nend\n"],
    ["a story `for`'s iterator with `do` written", "store gold = 5\nfor i in @1 do\nend\n"],
    ["a story assignment", "store gold = 5\nscene a\n  gold = @1\nend\n"],
    ["a story compound assignment", "store gold = 5\nscene a\n  gold += @1\nend\n"],
    ["a story assignment being typed", "store gold = 5\nscene a\n  gold = t@1\nend\n"],
    ["a story assignment to a field", "store gold = {}\nscene a\n  gold.x = @1\nend\n"],
    ["a story assignment's index", "store gold = {}\nscene a\n  gold[@1] = 1\nend\n"],
    ["a story assignment's second value", "store gold = 5\nstore b = 1\nscene a\n  gold, b = 1, @1\nend\n"],
    ["a story `match`", "store gold = 5\nscene a\n  match @1\n    | 1 => One\n    | other => Many\n  end\nend\n"],
    ["a story `plural`", "store gold = 5\nscene a\n  plural @1\n    | one => One\n    | other => Many\n  end\nend\n"],
    ["an `until` with no loop", "store gold = 5\nscene a\n  until @1\nend\n"],
    ["an empty interpolation in a story-text literal", "store gold = 5\nstore line = @`You have {@1}.`\n"],
    ["an inline `cycle`'s first arm", "store gold = 5\nYou have {cycle | @1}.\n"],
    ["an inline `cycle`'s second arm", "store gold = 5\nYou have {cycle | gold | @1}.\n"],
  ])("%s", (_place, source) => {
    expect(labelsAt(source)).toEqual(expect.arrayContaining(["gold", "true"]));
  });
});

describe("keywords for a partly typed word in Luau code (I-575)", () => {
  const source = [
    "function main()",
    "  local elsewhere = false",
    "  if true then",
    "    return 1",
    "  el@1",
    "  end",
    "  for x in y do",
    "    e@2",
    "  end",
    "  repeat",
    "    f@3",
    "  until x",
  ].join("\n");

  test("`el` in an `if` offers its branches", () => {
    expect(keywordsAt(source, "1")).toEqual(expect.arrayContaining(["else", "elseif"]));
  });

  test("`e` in an open function's loop offers `end`", () => {
    expect(labelsAt(source, { at: "2" })).toContain("end");
  });

  test("`f` in a `repeat` offers `function`", () => {
    expect(labelsAt(source, { at: "3" })).toContain("function");
  });

  test("a typed word and an empty statement at one place offer the same list", () => {
    for (const body of ["  @1", "  if gold then\n    @1\n  end", "  while gold do\n    @1\n  end"]) {
      expect(labelsAt(inMain(body.replace("@1", "e@1")))).toEqual(labelsAt(inMain(body)));
    }
  });

  test("a name after a dot offers no keyword", () => {
    expect(keywordsAt(inMain("  local a = test.e@1"))).toEqual([]);
    expect(keywordsAt(inMain("  test.@1"))).toEqual([]);
  });
});

describe("keywords by the cursor's place in its statement (I-576)", () => {
  test.each([
    ["a generic `for` after its names", "function main()\n  for x @1", ["in"]],
    ["a `while` after its condition", "function main()\n  while true @1", ["and", "do", "or"]],
    ["an `if` after its condition", "function main()\n  if x @1", ["and", "or", "then"]],
    ["a value slot", "function main()\n  local i = @1\nend", VALUE],
    [
      "a closed `if`'s body",
      "function main()\n  if x then\n    @1\n  end\nend",
      [...STATEMENT, "else", "elseif"],
    ],
    [
      "a function nested in a loop",
      "function main()\n  for i = 1, 10 do\n    local function helper()\n      @1\n    end\n  end\nend",
      STATEMENT,
    ],
    ["a condition being typed", "function main()\n  while t@1", VALUE],
    ["a closed loop's body", "function main()\n  while x do\n    @1\n  end\nend", [...STATEMENT, "break", "continue"]],
    [
      "an open `repeat`'s body",
      "function main()\n  repeat\n    @1",
      [...STATEMENT, "break", "continue", "until"],
    ],
    ["an `if` body before an `elseif`", "function main()\n  if x then\n    @1\n  elseif y then\n  end\nend", STATEMENT],
    ["an `if` body before an `else`", "function main()\n  if x then\n    @1\n  else\n  end\nend", [...STATEMENT, "elseif"]],
    ["a type's name", "function main()\n  type f@1\nend", ["function"]],
    ["an exported type's name", "function main()\n  export type f@1\nend", ["function"]],
    ["after `type`", "function main()\n  type @1\nend", ["function"]],
    ["the name of a type with a definition", "function main()\n  type f@1 = number\nend", []],
    ["a type function's body", "function main()\n  type function F(t)\n    @1\n  end\nend", STATEMENT],
    ["after a type function", "function main()\n  type function F(t)\n  end\n  @1\nend", STATEMENT],
    ["a story type function's body", "type function F(t)\n  if t then\n    @1\n  end\nend\n", [...STATEMENT, "else", "elseif"]],
    ["a story type's name", "export type f@1", ["function"]],
    ["an `else` body", "function main()\n  if x then\n  else\n    @1\n  end\nend", STATEMENT],
    ["after a value on its line", "function main()\n  local a = b @1\nend", [...STATEMENT, "and", "or"]],
    ["after a call on its line", "function main()\n  f() @1\nend", STATEMENT],
    ["after a value on the next line", "function main()\n  local a = b\n  @1\nend", STATEMENT],
    ["inside a call after an argument", "function main()\n  f(a @1)\nend", ["and", "or"]],
    ["a `return` in an open block", "function main()\n  if x then return @1", [...VALUE, "else", "elseif", "end"]],
    ["after a `return`'s value", "function main()\n  if x then return y @1", ["and", "or", "else", "elseif", "end"]],
    ["a parameter's type", "function main(a: @1)\nend", []],
    ["a local's type", "function main()\n  local a: @1\nend", []],
    ["after a local's name", "function main()\n  local a @1\nend", []],
    ["a type declaration's type", "function main()\n  type T = @1\nend", []],
    ["a generic type declaration's type", "function main()\n  type T<U> = @1\nend", []],
    ["the start of a marked statement", "scene a\n  & @1\nend\n", MARKED_STATEMENT],
    ["a block in a marked statement", "scene a\n  & do @1 end\nend\n", MARKED_STATEMENT],
    ["a function in a marked statement", "scene a\n  & local f = function() @1 end\nend\n", STATEMENT],
    ["a method in a define", "define Bar {\n  function new()\n    @1\n  end\n}\n", STATEMENT],
    ["an `if` inside an interpolation", "store x = 1\nIt is {if x @1}.\n", ["and", "or", "then"]],
    ["a story `if` after its condition", "store x = 1\nif x @1", ["and", "or", "then"]],
    ["a story `while` after its condition", "store x = 1\nwhile x @1", ["and", "do", "or"]],
    ["a story `for` after its names", "for k, v @1", ["in"]],
    ["a choice's condition after its value", "store x = 1\n* if (x @1) Pick\n", ["and", "or"]],
    ["a story `if` before a written `then`", "store x = 1\nif x @1 then\nend\n", ["and", "or", "then"]],
    ["a story `while` before a written `do`", "store x = 1\nwhile x @1 do\nend\n", ["and", "do", "or"]],
    ["a story `for` after its bounds", "for i = 1, 2 @1 do\nend\n", ["do"]],
    ["a story `for` before its name", "for @1\n", []],
    ["a story `for` before its second name", "for k, @1\n", []],
    ["a parameter's default after its value", "store x = 1\ncomponent card(size = x @1) {\n}\n", ["and", "or"]],
    ["a component's parameter name", "component card(@1) {\n}\n", []],
    ["a component's second parameter name", "component card(size = 1, @1) {\n}\n", []],
    ["a scene's typed parameter name", "scene shop(n@1)\nend\n", []],
    ["a dotted divert's argument after its value", "store x = 1\n-> shop.counter(x @1)\n", ["and", "or"]],
    ["a story assignment being typed", "store x = 1\nscene a\n  x = t@1\nend\n", VALUE],
    ["a story assignment after its value", "store x = 1\nscene a\n  x = x @1\nend\n", ["and", "or"]],
    ["a stored value's end", "store x = 1\nstore y = x @1\n", ["and", "or"]],
    ["a stored value's end with a letter typed", "store x = 1\nstore y = x a@1\n", ["and", "or"]],
    ["a stored string's end with a letter typed", 'store y = "x" o@1\n', ["and", "or"]],
    ["a scene's local with a letter typed after its value", "store x = 1\nscene a\n  local y = x a@1\nend\n", ["and", "or"]],
    ["a scene's constant with a letter typed after its value", "store x = 1\nscene a\n  const y = x a@1\nend\n", ["and", "or"]],
    ["a word on the line after a stored value", "store x = 1\nstore y = x\na@1\n", []],
    ["a text command's value, which is text", "store x = 1\nscene a\n  Hello <wait=@1>.\nend\n", []],
    ["a scene's local after its value", "store x = 1\nscene a\n  local y = x @1\n  Hello.\nend\n", ["and", "or"]],
    ["a line after a story assignment", "store x = 1\nscene a\n  x = x\n  @1\nend\n", []],
    ["a story `match` after its subject", "store x = 1\nscene a\n  match x @1\n    | 1 => One\n  end\nend\n", ["and", "or"]],
    ["a one-line `match` after its subject", "store x = 1\nscene a\n  match x @1 | 1 => One end\nend\n", []],
    ["a story `match`'s arm", "store x = 1\nscene a\n  match x\n    | 1 => One @1\n  end\nend\n", []],
    ["the `end` of a story `match`", "store x = 1\nscene a\n  match x\n    | 1 => One\n  end@1\nend\n", []],
    ["the `end` of a one-line `match`", "store x = 1\nscene a\n  match x | 1 => One end@1\nend\n", []],
    ["the `end` of a `match` with no arms", "store x = 1\nscene a\n  match x end@1\nend\n", []],
    ["the `end` of a `plural` with no arms", "store x = 1\nscene a\n  plural x end@1\nend\n", []],
    ["a `do` in a story `if`", "store x = 1\nscene a\n  if x then\n    do\n      e@1\n    end\n  end\nend\n", ["end"]],
    ["a story `if` after its `do`", "store x = 1\nscene a\n  if x then\n    do\n    end\n    e@1\n  end\nend\n", ["else", "elseif", "end"]],
    ["a `do` in a story `repeat`", "repeat\n  do\n    u@1\n  end\n", []],
    ["a story `repeat`", "repeat\n  Hello.\n  u@1\n", ["until"]],
  ])("%s", (_place, source, expected) => {
    expect(keywordsAt(source)).toEqual(sorted(...expected));
  });

  test("a story `if` body offers its branches until one follows it, and never `then`", () => {
    const source = "store x = 1\nif x then\n  e@1\nelseif x then\n  e@2\nelse\n  e@3\nend\nif x then\n  e@4\nend\n";
    expect(keywordsAt(source, "1")).toEqual(["end"]);
    expect(keywordsAt(source, "2")).toEqual(["elseif", "end"]);
    expect(keywordsAt(source, "3")).toEqual(["end"]);
    expect(keywordsAt(source, "4")).toEqual(["else", "elseif", "end"]);
    expect(labelsAt("store x = 1\nif x then\n  @1\nend\n")).not.toContain("then");
  });

  test("a branch keyword typed before its condition is offered at a story line's start", () => {
    expect(keywordsAt("store x = 1\nif x then\n  Hello.\ne@1 x == 2 then\n  Bye.\nend\n")).toEqual(["else", "elseif"]);
  });

  test.each([
    ["match x", "| 1 => One"],
    ["plural x", "| one => One"],
    ["cycle", "| One"],
    ["queue", "| One"],
    ["shuffle", "| One"],
    ["chain", "| One"],
    ["choose", "* One"],
  ])("a `%s` in a story `if` offers `end` and not the branches of the `if`", (head, arm) => {
    const source = `store x = 1\nscene a\n  if x then\n    ${head}\n      ${arm}\n      e@1\n    end\n    e@2\n  end\nend\n`;
    expect(keywordsAt(source, "1")).toEqual(["end"]);
    expect(keywordsAt(source, "2")).toEqual(["else", "elseif", "end"]);
  });

  test.each([
    ["match x", "| 1 => One"],
    ["plural x", "| one => One"],
    ["cycle", "| One"],
    ["choose", "* One"],
  ])("an `if` and a loop in the arm of a story `%s` offer their own keywords", (head, arm) => {
    const inArm = (body: string) => `store x = 1\nscene a\n  ${head}\n    ${arm}\n${body}\n  end\nend\n`;
    expect(keywordsAt(inArm("      if x then\n        Hi.\n      e@1\n      end"))).toEqual(["else", "elseif", "end"]);
    expect(keywordsAt(inArm("      while x do\n        b@1\n      end"))).toEqual(["break"]);
  });

  test.each([
    ["a loop between two `match`es offers `break`", "while x do", "b@1", ["break"]],
    ["an `if` between two `match`es offers the inner `end`", "if x then", "e@1", ["end"]],
  ])("%s in the innermost arm", (_place, opener, typed, expected) => {
    const lines = ["scene a", "match x", "| 1 => One", opener, "match x", "| 1 => One", typed, "end", "end", "end", "end"];
    expect(keywordsAt(`store x = 1\n${lines.join("\n")}\n`)).toEqual(expected);
  });

  test.each(["cycle", "queue", "chain", "shuffle"])("the line below a story `%s` with no arm offers nothing", (head) => {
    expect(labelsAt(`store x = 1\nscene a\n  ${head}\n    @1\n  end\nend\n`)).toEqual([]);
  });

  test.each([
    ["a scene", "scene a\n  function f()\n    e@1\n  The room.\nend\n"],
    ["a branch", "scene a\n  branch b\n    function f()\n      e@1\n  end\nend\n"],
    ["a story `if`", "scene a\n  if true then\n    function f()\n      e@1\n  end\nend\n"],
    ["a parenthesis", "function main()\n  f(function() g() e@1)\nend\n"],
  ])("a function left open inside %s offers `end`", (_place, source) => {
    expect(keywordsAt(source)).toContain("end");
  });

  test.each([
    ["a scene", "scene a\n  function f()\n    e@1\n  end\n  The room.\nend\nscene b\nend\n"],
    ["a branch", "scene a\n  branch b\n    function f()\n      e@1\n    end\n  end\nend\n"],
    ["a story `if`", "scene a\n  if true then\n    function f()\n      e@1\n    end\n  end\nend\n"],
  ])("a closed function inside %s offers no `end`", (_place, source) => {
    expect(keywordsAt(source)).not.toContain("end");
  });

  test("the indentation before a story function offers no empty label", () => {
    expect(labelsAt("scene a\n @1 function f()\n  end\nend\n")).not.toContain("");
  });

  test("a name holding `@` before a keyword is one name", () => {
    expect(keywordsAt("function f(c)\n  repeat\n    x@until(c)\n    @1", "1")).toContain("until");
  });

  test("a statement after a nested mark offers statements", () => {
    expect(keywordsAt("store x = 1\n& do x = 1 & @1 end\n")).toEqual(expect.arrayContaining(["local", "repeat"]));
  });

  test("story text inside a block offers no keywords", () => {
    const source = "store x = 1\nif x then\n  HERO: hel@1\n  The e@2\nend\n";
    expect(keywordsAt(source, "1")).toEqual([]);
    expect(keywordsAt(source, "2")).toEqual([]);
  });

  test("a value sits in an alternator without closing the block around it", () => {
    const source = "function main()\n  if x then\n    local a = match x | 1 => 2 end\n    @1\n  end\nend";
    expect(keywordsAt(source)).toEqual(sorted(...STATEMENT, "else", "elseif"));
  });

  test("a Luau file offers statements at its top level", () => {
    const labels = labelsInLuauFile("local gold = 1\nif gold then\n  @1\nend\n");
    expect(labels).toEqual(expect.arrayContaining(["gold", "local", "elseif", "else"]));
    expect(labels).not.toContain("end");
  });

  test("a keyword is offered once and describes itself", () => {
    const result = complete(inMain("  local a = @1"));
    expect(result.labels).toHaveLength(new Set(result.labels).size);
    expect(result.detail("true")).toBe("value");
    expect(result.detail("not")).toBe("logic");
    expect(result.detail("function")).toBe("declare");
  });
});

describe("names that begin with a keyword (I-1651)", () => {
  const names = "store done = 1\nstore note = 2\nstore forest = 3\nstore iffy = 4\n";

  test.each([
    ["a value", "function main()\n  local a = not@1\nend\n", "note", "not"],
    ["a value in a story `if`", "if not@1 then\nend\n", "note", "not"],
    ["a new statement", "function main()\n  local a = 1\n  do@1\nend\n", "done", "do"],
    ["a marked statement", "scene a\n  & for@1\nend\n", "forest", "for"],
    ["an interpolation", "You have {if@1}.\n", "iffy", "if"],
  ])("%s offers the name and the keyword", (_place, source, name, keyword) => {
    const labels = labelsAt(names + source);
    expect(labels).toContain(name);
    expect(keywordsAt(names + source)).toEqual([keyword]);
  });

  test("a `function` typed before its parameters offers nothing", () => {
    expect(labelsAt("store functional = 1\nfunction main()\n  local a = function@1(b)\n  end\nend\n")).toEqual([]);
  });
});

describe.each([
  ["layout", "layout hud"],
  ["component", "component card(size)"],
  ["screen", "screen hud"],
])("Luau code inside a %s (I-1651)", (_kind, header) => {
  const inLayout = (body: string) => `store gold = 5\n${header} {\n${body}\n}\n`;

  test.each([
    ["an empty interpolation in an element's text", '  text "{@1}"', VALUE],
    ["an empty prop value", "  field #value={@1}", VALUE],
    ["an `if` before its condition", "  if @1 then\n    text\n  end", VALUE],
    ["a condition on its second line", "  if gold and\n    @1 then\n    text\n  end", VALUE],
    ["an `elseif` before its condition", "  if gold then\n    text\n  elseif @1 then\n  end", VALUE],
    ["a `for` before its iterator", "  for item in @1 do\n    text\n  end", VALUE],
    ["a `match` before its subject", "  match @1 do\n    case 1\n      text\n  end", VALUE],
    ["a `case` before its value", "  match gold do\n    case @1\n      text\n  end", VALUE],
    ["an empty handler", '  button "a" @click={ @1 }', STATEMENT],
    ["a handler's second statement", '  button "a" @click={\n    gold = 1\n    @1\n  }', STATEMENT],
    ["a value a handler assigns", "  field @input={ gold = @1 }", VALUE],
    ["a function in a handler", '  button "a" @click={ function() @1 end }', STATEMENT],
    ["a prop value on its own line", "  field #value={\n    @1\n  }", VALUE],
    ["a prop value with no closing brace yet", "  field #value={@1", VALUE],
    ["a component call's argument", "  badge(@1)", VALUE],
    ["a component call's second argument", "  badge(1, @1)", VALUE],
    ["a component call with no closing parenthesis yet", "  badge(@1", VALUE],
    ["a call in a component call's argument", "  badge(f(@1))", VALUE],
    ["a handler call's argument", '  button "a" @click=go(@1)', VALUE],
    ["a handler in parentheses", '  button "a" @click=(@1)', VALUE],
    ["a `case` after a `match` with no `do`", "  match gold\n    case @1\n      text\n  end", VALUE],
    ["an empty interpolation in a component call's text", '  badge("a {@1}")', VALUE],
    ["a component call's argument after a text with an open parenthesis", '  badge("a ({gold}", @1)', VALUE],
    ["an empty prop value with text after it", "  field #value={@1}a", VALUE],
  ])("%s offers the names in scope and the keywords that fit", (_place, body, expected) => {
    const source = inLayout(body);
    expect(labelsAt(source, { at: "1" })).toContain("gold");
    expect(keywordsAt(source, "1")).toEqual(sorted(...expected));
  });

  test.each([
    ["an `if` after its condition", "  if gold @1\n    text\n  end", ["and", "or", "then"]],
    ["a `for` after its names", "  for item @1\n    text\n  end", ["in"]],
    ["a `for` after its iterator", "  for item in gold @1\n    text\n  end", ["do"]],
    ["a `match` after its subject", "  match gold @1\n    case 1\n      text\n  end", ["and", "do", "or"]],
    ["an `if` in a handler", '  button "a" @click={ if gold @1 }', ["and", "or", "then"]],
    ["a prop value after its value", "  field #value={\n    gold @1\n  }", ["and", "or"]],
    ["a component call after an argument", "  badge(gold @1)", ["and", "or"]],
    ["a component call after a text argument", '  badge("a {gold}" @1)', ["and", "or"]],
    ["an interpolation in a component call's text", '  badge("a {gold @1}")', ["and", "or"]],
    ["a `case` after its value", "  match gold do\n    case 1 @1\n      text\n  end", ["and", "or"]],
    ["a `case` after its value with no `do` before", "  match gold\n    case 1 @1\n      text\n  end", ["and", "or"]],
  ])("%s offers only the keywords that fit", (_place, body, expected) => {
    expect(labelsAt(inLayout(body), { at: "1" }).sort()).toEqual(expected);
  });

  test.each([
    ["an empty layout", "  @1"],
    ["an `if` body", "  if gold then\n    @1\n  end"],
    ["a line after an element in an `if` body", '  if gold then\n    text "x"\n    @1\n  end'],
    ["an escaped brace in an element's text", '  text "\\{@1} {gold}"'],
    ["an element's single-quoted text", "  text '{@1}'"],
    ["a parenthesized prop value, which is text", "  field #value=(@1)"],
    ["a prop value with text before its braces", "  field #value=a{@1}"],
    ["a single-quoted prop value", "  field #value='{@1}'"],
    ["the text of a component call's argument", '  badge("hello @1 {gold}")'],
    ["a word in the text of a component call's argument", '  badge("hello g@1 {gold}")'],
    ["the text after an interpolation in a component call", '  badge("hello {gold} @1")'],
    ["an escaped brace in a component call's text", '  badge("hello \\{@1} {gold}")'],
    ["a `case` in a `match` with no `do`", "  match gold\n    case@1\n  end"],
    ["the line after a `match` with no `do`", "  match gold\n    @1\n  end"],
    ["an `else` in an `if`", "  if gold then\n    text\n  else@1\n    text\n  end"],
    ["an `else` in a `match`", "  match gold do\n    case 1\n      text\n    else@1\n      text\n  end"],
  ])("%s offers no names and no keywords", (_place, body) => {
    const source = inLayout(body);
    expect(labelsAt(source, { at: "1" })).not.toContain("gold");
    expect(keywordsAt(source, "1")).toEqual([]);
  });
});

describe("the value before an alternator's first arm (I-1651)", () => {
  const ALL_NAMES = ["gold", "note", "iffy", "trust"];
  const STORED = "store gold = 5\nstore note = 1\nstore iffy = 2\nstore trust = 3\n";
  const TYPED = ["", "g", "a", "not", "if", "true"];
  const offered = (source: string) => {
    const labels = labelsAt(STORED + source);
    return { names: ALL_NAMES.filter((name) => labels.includes(name)), keywords: keywordsAt(STORED + source) };
  };
  const EXPRESSIONS: [string, (code: string) => string][] = [
    ["an interpolation", (code) => `You have {${code}}.\n`],
    ["a stored value", (code) => `store y = ${code}\n`],
    ["a `return`", (code) => `function f()\n  return ${code}\nend\n`],
    ["parentheses", (code) => `function f()\n  local a = (${code})\nend\n`],
    ["a call", (code) => `function f(g)\n  g(1, ${code})\nend\n`],
    ["a layout's call", (code) => `component badge(label) {\n}\nlayout hud {\n  badge(${code})\n}\n`],
  ];

  test.each(EXPRESSIONS)("`match` and `plural` in %s take a name and no value keyword", (_place, wrap) => {
    for (const head of ["match", "plural"]) {
      for (const typed of TYPED) {
        expect(offered(wrap(`${head} ${typed}@1`)), `${head} ${typed}`).toEqual({ names: ALL_NAMES, keywords: ["and", "or"] });
      }
    }
  });

  test.each(EXPRESSIONS)("`cycle`, `queue`, `chain` and `shuffle` in %s take no value", (_place, wrap) => {
    for (const head of ["cycle", "queue", "chain", "shuffle"]) {
      expect(offered(wrap(`${head} @1 | 1 end`)), head).toEqual({ names: [], keywords: [] });
      expect(offered(wrap(`${head} | @1`)), head).toEqual({ names: ALL_NAMES, keywords: sorted(...VALUE) });
    }
  });

  test.each([
    ["a story block", TYPED, (code: string) => `scene a\n  ${code}\n    | One\n  end\nend\n`],
    ["a function's statement", ["", "g", "a"], (code: string) => `function f()\n  ${code}\n    | 1\n  end\nend\n`],
  ])("%s takes any value after `match` and `plural` and none after the others", (_place, typedAfter, wrap) => {
    for (const head of ["match", "plural"]) {
      expect(offered(wrap(`${head} @1`)), head).toEqual({ names: ALL_NAMES, keywords: sorted(...VALUE) });
      expect(offered(wrap(`${head} not@1`)), head).toEqual({ names: ALL_NAMES, keywords: ["not"] });
    }
    for (const head of ["cycle", "queue", "chain", "shuffle"]) {
      for (const typed of typedAfter) {
        expect(offered(wrap(`${head} ${typed}@1`)), `${head} ${typed}`).toEqual({ names: [], keywords: [] });
      }
    }
  });

  test.each(["match", "plural", "cycle", "queue", "chain", "shuffle"])("a call to a function named `%s` is a call", (name) => {
    const inFunction = (body: string) => `function ${name}(a)\nend\nfunction f()\n  ${body}\nend\n`;
    expect(offered(inFunction(`${name}(1)\n  @1`))).toEqual({ names: ALL_NAMES, keywords: sorted(...STATEMENT) });
    expect(offered(inFunction(`return ${name}(1) @1`))).toEqual({ names: [], keywords: ["and", "or"] });
    expect(offered(inFunction(`if ${name}(1) @1`))).toEqual({ names: [], keywords: ["and", "or", "then"] });
  });

  test("the line between a head and its arms takes no value", () => {
    for (const head of ["match", "plural"]) {
      expect(labelsAt(`${STORED}function f()\n  ${head}\n    @1\n    | true => 1\n    | other => 2\n  end\nend\n`), head).toEqual([]);
    }
  });

  test("a head that starts a Luau file takes any value", () => {
    expect(labelsInLuauFile("match @1\n  | true => 1\n  | other => 2\nend\n")).toEqual(expect.arrayContaining(VALUE));
  });

  test("a keyword typed after `match` with no arms is narrowed like any other", () => {
    expect(labelsAt("store functional = 1\nfunction f()\n  match function@1()\nend\n")).toEqual([]);
    expect(keywordsAt("function f()\n  if\n  match then@1\nend\n")).toEqual(["then"]);
  });

  test("a head called with its value and followed by arms is an alternator", () => {
    expect(offered("store y = match(gold) | 5 => 1 | @1 end\n")).toEqual({ names: ALL_NAMES, keywords: sorted(...VALUE) });
    expect(offered("function f()\n  return match(gold) | 5 => 1 @1 end\nend\n")).toEqual({ names: [], keywords: ["and", "end", "or"] });
  });
});

describe("an alternator word with no arms is an ordinary name (I-1651)", () => {
  const OWN_NAME = "own";
  const inFunction = (body: string) => `store gold = 5\nfunction f(ordinary)\n  ${body}\nend\n`;
  const inScene = (body: string) => `store gold = 5\nstore ordinary = 1\nscene a\n  ${body}\nend\n`;
  const inLayout = (body: string) => `store gold = 5\nstore ordinary = 1\nlayout hud {\n  ${body}\n}\n`;
  const inFile = (body: string) => `local ordinary = 1\nlocal gold = 5\n${body}\n`;
  const ENDINGS = [
    "ordinary @1",
    "ordinary t@1",
    "ordinary d@1",
    "ordinary e@1",
    "ordinary\n  @1",
    "ordinary\n  e@1",
    "ordinary(1) @1",
    "ordinary(1)\n  @1",
    'ordinary"hi" @1',
    'ordinary"hi"\n  @1',
    "ordinary{1} @1",
    "ordinary{1}\n  @1",
  ];

  test.each<[string, (code: string) => string, ((source: string) => string[])?]>([
    ["a function's statement", (code) => inFunction(code)],
    ["a function's `if`", (code) => inFunction(`if ${code}`)],
    ["a function's `elseif`", (code) => inFunction(`if gold then\n  elseif ${code}`)],
    ["a function's `while`", (code) => inFunction(`while ${code}`)],
    ["a function's `for` iterator", (code) => inFunction(`for k, v in ${code}`)],
    ["a function's `for` bounds", (code) => inFunction(`for i = 1, ${code}`)],
    ["a function's `until`", (code) => inFunction(`repeat\n  until ${code}`)],
    ["an if-expression's condition", (code) => inFunction(`local own = if ${code}`)],
    ["an if-expression's value", (code) => inFunction(`local own = if gold then ${code}`)],
    ["an if-expression's `else`", (code) => inFunction(`local own = if gold then 1 else ${code}`)],
    ["a `return`", (code) => inFunction(`return ${code}`)],
    ["a `return` in an open block", (code) => `store gold = 5\nfunction f(ordinary)\n  if gold then\n    return ${code}`],
    ["a local's value", (code) => inFunction(`local own = ${code}`)],
    ["an assignment", (code) => inFunction(`gold = ${code}`)],
    ["a call's argument", (code) => inFunction(`f(1, ${code})`)],
    ["parentheses", (code) => inFunction(`local own = (${code})`)],
    ["parentheses on their own line", (code) => inFunction(`local own = (\n  ${code}\n  )`)],
    ["an alternator's arm", (code) => inFunction(`local own = cycle | ${code} end`)],
    ["a story `if`", (code) => inScene(`if ${code}`)],
    ["a story `while`", (code) => inScene(`while ${code}`)],
    ["a story `for` iterator", (code) => inScene(`for k in ${code}`)],
    ["a story `until`", (code) => inScene(`repeat\n  until ${code}`)],
    ["a story assignment", (code) => inScene(`gold = ${code}`)],
    ["a marked statement", (code) => inScene(`& ${code}`)],
    ["an interpolation", (code) => inScene(`You {${code}}.`)],
    ["a choice's condition", (code) => inScene(`* if (${code}) Go`)],
    ["a stored value", (code) => `store ordinary = 1\nstore own = ${code}\n`],
    ["a layout's `if`", (code) => inLayout(`if ${code}\n    text "a"\n  end`)],
    ["a layout's `for` iterator", (code) => inLayout(`for i in ${code}\n    text "a"\n  end`)],
    ["a layout's `match`", (code) => inLayout(`match ${code}\n    case 1\n      text "a"\n  end`)],
    ["a layout's `case`", (code) => inLayout(`match gold do\n    case ${code}\n      text "a"\n  end`)],
    ["a prop value", (code) => inLayout(`field #value={${code}}`)],
    ["a handler", (code) => inLayout(`button "a" @click={ ${code} }`)],
    ["a component call's argument", (code) => inLayout(`badge(${code})`)],
    ["a Luau file's `if`", (code) => inFile(`if ${code}`), labelsInLuauFile],
    ["a Luau file's `while`", (code) => inFile(`while ${code}`), labelsInLuauFile],
    ["a Luau file's `for` iterator", (code) => inFile(`for k in ${code}`), labelsInLuauFile],
    ["a Luau file's local", (code) => inFile(`local own = ${code}`), labelsInLuauFile],
  ])("%s offers after it what a name gets, apart from the local being declared", (_place, wrap, read = labelsAt) => {
    const labels = (source: string, word: string) =>
      read(source.replaceAll("ordinary", word))
        .map((label) => (label === word ? "ordinary" : label))
        .filter((label) => label !== OWN_NAME)
        .sort();
    for (const ending of ENDINGS) {
      const source = wrap(ending);
      const ordinary = labels(source, "ordinary");
      for (const word of ["queue", "cycle", "chain", "shuffle"]) {
        expect(labels(source, word), `${word}: ${source}`).toEqual(ordinary);
      }
      for (const word of ["match", "plural"]) {
        const offered = labels(source, word);
        const unshadowed = ordinary.filter((label) => label !== word);
        expect(offered, `${word}: ${source}`).toEqual(expect.arrayContaining(unshadowed));
        expect(offered.filter((label) => KEYWORDS.includes(label)), `${word}: ${source}`).toEqual(
          ordinary.filter((label) => KEYWORDS.includes(label)),
        );
      }
    }
  });

  const DEFINED = "function ordinary(a)\n  return a\nend\n";
  test.each([
    ["a call in an if-expression", `${DEFINED}function f()\n  return if ordinary(1) then 1 else 2\nend\n`],
    ["a string call in an if-expression", `${DEFINED}function f()\n  return if ordinary"a" then 1 else 2\nend\n`],
    ["a table call in an if-expression", `${DEFINED}function f()\n  return if ordinary{1} then 1 else 2\nend\n`],
    ["a call after `elseif`", `${DEFINED}function f(b)\n  return if b then 1 elseif ordinary(1) then 2 else 3\nend\n`],
    ["statements that call it", `${DEFINED}function f()\n  ordinary(1)\n  ordinary"a"\n  ordinary{1}\nend\n`],
    ["conditions on a parameter", "function f(ordinary)\n  if ordinary then\n    return 1\n  end\n  while ordinary do\n  end\nend\n"],
    ["a story `if`", "store ordinary = 1\nscene a\n  if ordinary then\n    Hi {ordinary}.\n  end\nend\n"],
  ])("%s offers the same around it at every offset", (_place, script) => {
    const labels = (part: number, offset: number, word: string) =>
      labelsAt(
        script
          .split("ordinary")
          .map((text, index) => (index === part ? `${text.slice(0, offset)}@1${text.slice(offset)}` : text))
          .join(word),
      ).map((label) => (label === word ? "ordinary" : label));
    for (const [part, text] of script.split("ordinary").entries()) {
      for (let offset = 0; offset <= text.length; offset += 1) {
        const place = `part ${part}, offset ${offset}`;
        const ordinary = labels(part, offset, "ordinary").sort();
        expect(labels(part, offset, "queue").sort(), place).toEqual(ordinary);
        expect(labels(part, offset, "match"), place).toEqual(expect.arrayContaining(ordinary));
      }
    }
  });
});

describe.each(["match", "plural"])("the value keywords after `%s` are the ones the compiler takes (I-1651)", (head) => {
  const STORED = "store gold = 5\nstore flag = true\n";
  const VALUES = {
    true: "true",
    false: "false",
    nil: "nil",
    not: "not flag",
    if: "if flag then 1 else 2",
    function: "function() end",
  };
  const ON_THE_LINE = "| true => 1 | other => 2 end";
  const BELOW = "\n    | true => 1\n    | other => 2\n  end";
  const uri = "file:///proj/main.sd";
  const errorsIn = (text: string) => {
    const compiler = new SparkdownCompiler();
    compiler.configure({
      files: [{ uri, type: "script", name: "main", ext: "sd", text: `${text}scene start\nend\n`, version: 1, languageId: "sparkdown" }],
    } as never);
    const { program } = compiler.compile({ textDocument: { uri } } as never);
    return Object.values(program.diagnostics ?? {})
      .flat()
      .filter((diagnostic) => diagnostic.severity === 1).length;
  };

  beforeAll(() => {
    errorsIn(STORED);
  }, 60_000);

  test.each<[string, (code: string) => string]>([
    ["an interpolation", (code) => `scene a\n  You {${code} ${ON_THE_LINE}}.\nend\n`],
    ["a stored value", (code) => `store y = ${code} ${ON_THE_LINE}\n`],
    ["a `return`", (code) => `function f()\n  return ${code} ${ON_THE_LINE}\nend\n`],
    ["a `return` after a comment that ends on its line", (code) => `function f()\n  return --[[\n    a\n  ]] ${code} ${ON_THE_LINE}\nend\n`],
    ["a local", (code) => `function f()\n  local a = ${code} ${ON_THE_LINE}\n  return a\nend\n`],
    ["parentheses", (code) => `function f()\n  return (${code} ${ON_THE_LINE})\nend\n`],
    ["parentheses, on its own line", (code) => `function f()\n  return (\n    ${code}${BELOW}\n  )\nend\n`],
    ["a call", (code) => `function g(a)\nend\nfunction f()\n  g(${code} ${ON_THE_LINE})\nend\n`],
    ["a call, on its own line", (code) => `function g(a)\nend\nfunction f()\n  g(\n    ${code}${BELOW}\n  )\nend\n`],
    ["a table, on its own line", (code) => `function f()\n  return {\n    ${code}${BELOW}\n  }\nend\n`],
    ["a function's statement", (code) => `function f()\n  ${code}${BELOW}\nend\n`],
    ["a function's statement on one line", (code) => `function f()\n  ${code} ${ON_THE_LINE}\nend\n`],
    ["a marked statement", (code) => `scene a\n  & ${code} ${ON_THE_LINE}\nend\n`],
    ["a story block", (code) => `scene a\n  ${code}\n    | 1 => One.\n    | other => Two.\n  end\nend\n`],
    ["a story line", (code) => `scene a\n  ${code} | 1 => One. | other => Two. end\nend\n`],
    ["a prop value", (code) => `layout hud {\n  field #value={${code} ${ON_THE_LINE}}\n}\n`],
    ["a prop value, on its own line", (code) => `layout hud {\n  field #value={\n    ${code}${BELOW}\n  }\n}\n`],
    ["an element's text", (code) => `layout hud {\n  text "a {${code} ${ON_THE_LINE}}"\n}\n`],
  ])("in %s", (_place, wrap) => {
    expect(errorsIn(STORED + wrap(`${head} gold`))).toBe(0);
    const taken = Object.entries(VALUES)
      .filter(([, value]) => errorsIn(STORED + wrap(`${head} ${value}`)) === 0)
      .map(([keyword]) => keyword);
    const labels = labelsAt(STORED + wrap(`${head} @1`));
    expect(labels).toContain("gold");
    expect(Object.keys(VALUES).filter((keyword) => labels.includes(keyword))).toEqual(taken);
  });
});

describe("comments and strings in Luau code (I-577)", () => {
  const source = [
    "store gold = 5",
    "function main()",
    "  -- @1",
    "  --[[",
    "    @2",
    "  ]] @3",
    '  local a = "g@4"',
    "  --- g@5",
    "  --[==[ ]] @6 ]==]",
    '  return "x{g@7}"',
    "end",
    "",
  ].join("\n");

  test.each(["1", "2", "4", "5", "6"])("position @%s offers nothing", (at) => {
    expect(labelsAt(source, { at })).toEqual([]);
  });

  test("code after a block comment and in a string's interpolation still completes", () => {
    expect(labelsAt(source, { at: "3" })).toEqual(expect.arrayContaining(["gold", "local"]));
    expect(labelsAt(source, { at: "7" })).toEqual(expect.arrayContaining(["gold", "true"]));
  });

  test.each(["'{@1}'", "[[{@1}]]", "@/a{@1}/"])("empty braces in the text of %s offer nothing", (text) => {
    expect(labelsAt(inMain(`  local a = ${text}`))).toEqual([]);
  });

  test("an unclosed block comment offers nothing", () => {
    expect(labelsAt("function main()\n  --[[ @1\nend\n")).toEqual([]);
  });

  test.each([
    ["a number", "local a = 1"],
    ["a name", "local a = gold"],
    ["a type", "local a: number"],
  ])("a block comment that starts after %s and spans lines", (_place, statement) => {
    const comment = (text: string) => inMain(`  if gold then\n    ${statement} --[[\n      ${text}\n    ]]\n    @2\n  end`);
    expect(labelsAt(comment("@1"), { at: "1" })).toEqual([]);
    expect(labelsAt(comment("g@1"), { at: "1" })).toEqual([]);
    expect(keywordsAt(comment("end"), "2")).toEqual(sorted(...STATEMENT, "else", "elseif"));
    expect(labelsAt(inMain(`  ${statement} --[[\n  ]] go@1()`))).toContain("gold");
  });

  test("a story comment inside a block offers nothing", () => {
    expect(labelsAt("store x = 1\nif x then\n  // e@1\n  /* e@2 */\nend\n", { at: "1" })).toEqual([]);
    expect(labelsAt("store x = 1\nif x then\n  // e@1\n  /* e@2 */\nend\n", { at: "2" })).toEqual([]);
  });
});
