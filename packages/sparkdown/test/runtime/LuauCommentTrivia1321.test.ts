import { describe, expect, test } from "vitest";
import { parseSource } from "../compiler/grammarSnapshot";
import { makeRuntimeStoryFromSource, type RecordingContext } from "./runtimeRecordingHarness";
import * as internal from "./runtimeTestHarness";

function play(context: RecordingContext, source: string) {
  const ctx = makeRuntimeStoryFromSource(source, context);
  const lines: string[] = [];
  for (let i = 0; i < 5 && ctx.story.canContinue; i++) {
    lines.push(ctx.story.Continue() ?? "");
  }
  return {
    lines,
    errors: ctx.errorMessages,
    warnings: ctx.warningMessages,
  };
}

function playInternal(source: string) {
  const ctx = internal.makeRuntimeStoryFromSource(source);
  const lines: string[] = [];
  for (let i = 0; i < 5 && ctx.story.canContinue; i++) {
    lines.push(ctx.story.Continue() ?? "");
  }
  return {
    lines,
    errors: ctx.errorMessages,
    warnings: ctx.warningMessages,
  };
}

function topLevel(source: string): string[] {
  const names: string[] = [];
  for (
    let node = parseSource(source).topNode.firstChild;
    node;
    node = node.nextSibling
  ) {
    if (node.name !== "Newline") names.push(node.name);
  }
  return names;
}

function inScene(lines: string): string {
  const body = lines
    .split("\n")
    .map((line) => `  ${line}`)
    .join("\n");
  return `scene start\n${body}\nend\n`;
}

describe("a comment between a modifier and `function` keeps the function", () => {
  test.for([
    ["local", "local", "local --[[c]]"],
    ["two comments", "local", "local --[[a]] --[=[b]=]"],
    ["a level-four comment", "local", "local --[====[ helper ]====]"],
    ["a level-four comment holding `]`", "local", "local --[====[a ] b]]c]=]d]====]"],
    ["a level-four comment holding a level-five close", "local", "local --[====[a]=====]b]====]"],
    ["a level-five comment holding a level-four close", "local", "local --[=====[a]====]b]=====]"],
    ["a level-nine comment holding a level-four close", "local", "local --[=========[a]====]b]=========]"],
    ["a level-nine comment holding a level-ten close", "local", "local --[=========[a]==========]b]=========]"],
  ])("%s", ([_name, plain, commented], context) => {
    for (const head of [plain, commented]) {
      const source = inScene(
        `${head} function k(x: number)\n  return x\nend\nValue {k(5)}.`,
      );
      const result = play(context, source);
      expect(result.lines[0], head).toBe("Value 5.\n");
      expect(result.errors, head).toEqual([]);
    }
  });

  test.for([
    ["local", "local --[[c]]"],
    ["attribute and local", "@native local --[[c]]"],
  ])("inside a function, %s", ([_name, head], context) => {
    const source = `function f()\n  ${head} function k(x: number)\n    return x\n  end\n  return k(5)\nend\nscene start\n  Value {f()}.\nend\n`;
    const result = play(context, source);
    expect(result.lines[0]).toBe("Value 5.\n");
    expect(result.errors).toEqual([]);
  });
});

describe("a level-nine comment holding a level-ten close", () => {
  const comment = "--[=========[a]==========]b]=========]";
  const control = playInternal(
    `function k() return 5 end\nscene start\n  Value {k()}.\nend\n`,
  );
  test("before `function`", (context) => {
    const localControl = play(context,
      inScene("local function k() return 5 end\nValue {k()}."),
    );
    const result = play(context,
      inScene(`local ${comment} function k() return 5 end\nValue {k()}.`),
    );
    expect(result.errors).toEqual([]);
    expect(result.lines[0]).toBe("Value 5.\n");
    expect(result.lines).toEqual(localControl.lines);
  });
  test("after `end`", () => {
    const result = playInternal(
      `function k() return 5 end ${comment}\nscene start\n  Value {k()}.\nend\n`,
    );
    expect(result.errors).toEqual([]);
    expect(result.lines[0]).toBe("Value 5.\n");
    expect(result.lines).toEqual(control.lines);
  });
});

describe("comments between `=` and a value are not a value", () => {
  test.for([
    ["twoIf", "--[[ c ]] --[[ d ]] if c then\n    1\n  else 2", "w", "1"],
    ["oneIf", "--[[ c ]] if c then\n    1\n  else 2", "w", "1"],
    ["twoPlain", "--[[ c ]] --[[ d ]] 5", "w", "5"],
    ["twoFn", "--[[ a ]] --[[ b ]] function() return 1 end", "w()", "1"],
    ["oneFn", "--[[ a ]] function() return 1 end", "w()", "1"],
    ["threeIf", "--[[ c ]] --[[ d ]] --[==[ e ]==] if c then 1 else 2", "w", "1"],
    ["levelFourIf", "--[====[ c ]====] --[[ d ]] if c then 1 else 2", "w", "1"],
    ["levelFiveBracketIf", "--[=====[a ] b]=====] --[[ d ]] if c then 1 else 2", "w", "1"],
    ["levelNineDashAfterForeignCloseIf", "--[=========[a]==========]-- x]=========] --[[ d ]] if c then 1 else 2", "w", "1"],
  ])("%s", ([_name, value, read, expected], context) => {
    const source = `function f(c)\n  local w = ${value}\n  return ${read}\nend\nscene start\n  Value {f(true)}.\nend\n`;
    const result = play(context, source);
    expect(result.errors).toEqual([]);
    expect(result.lines[0]).toBe(`Value ${expected}.\n`);
  });

  test("a multiple assignment", (context) => {
    const source =
      "function f()\n  local a, w = 0, 0\n  a, w = --[[ c ]] --[[ d ]] 1, 2\n  return a + w\nend\nscene start\n  Value {f()}.\nend\n";
    const result = play(context, source);
    expect(result.errors).toEqual([]);
    expect(result.lines[0]).toBe("Value 3.\n");
  });

  test("an assignment", (context) => {
    const source =
      "function f(c)\n  local w = 0\n  w = --[[ c ]] --[[ d ]] if c then 1 else 2\n  return w\nend\nscene start\n  Value {f(true)}.\nend\n";
    const result = play(context, source);
    expect(result.errors).toEqual([]);
    expect(result.lines[0]).toBe("Value 1.\n");
  });

  test("a scene-body `local` declaration", (context) => {
    const result = play(context,
      inScene("local w = --[[ c ]] --[[ d ]] if true then 1 else 2\nValue {w}."),
    );
    expect(result.errors).toEqual([]);
    expect(result.lines[0]).toBe("Value 1.\n");
  });

  test.for([
    ["store", "--[[ c ]] --[[ d ]]"],
    ["store", "--[====[a ] b]====] --[[ d ]]"],
    ["store", "--[====[a]=====]b]====] --[[ d ]]"],
    ["store", "--[=====[a]====]b]=====] --[[ d ]]"],
    ["store", "--[=========[a]==========]-- x]=========] --[[ d ]]"],
  ])("a story-scope `%s` declaration with `%s`", ([modifier, comments], context) => {
    const result = play(context,
      `${modifier} w = ${comments} if true then 1 else 2\nscene start\n  Value {w}.\nend\n`,
    );
    expect(result.errors).toEqual([]);
    expect(result.lines[0]).toBe("Value 1.\n");
  });
});

describe("a comment after a type operator in a story statement keeps the type", () => {
  test.for([
    ["an annotation", "", "local id: --[[c]] <T>(T) -> T = function(x) return x end", "Value {id(5)}."],
    ["a return type's arrow", "", "local id: () -> --[[c]] <T>(T) -> T = function() return function(x) return x end end", "Value {id()(5)}."],
    ["a foreign close", "", "local id: --[====[a]=====]b]====] <T>(T) -> T = function(x) return x end", "Value {id(5)}."],
    ["a union", "", "local w: number | --[[c]] string = 5", "Value {w}."],
    ["a plain annotation", "", "local w: --[[c]] number = 5", "Value {w}."],
    ["a type alias", "type F = --[[c]] <T>(T) -> T\n", "local id: F = function(x) return x end", "Value {id(5)}."],
    ["a type alias's arrow", "type F = () -> --[[c]] <T>(T) -> T\n", "local id: F = function() return function(x) return x end end", "Value {id()(5)}."],
  ])("%s", ([_name, alias, declaration, line], context) => {
    const result = play(context, `${alias}${inScene(`${declaration}\n${line}`)}`);
    expect(result.errors).toEqual([]);
    expect(result.lines[0]).toBe("Value 5.\n");
  });
});

describe("a comment after a type operator keeps the type", () => {
  test.for([
    ["an alias", "  type F = () -> --[[c]] <T>(T) -> T\n  local id: F = function(v) return v end\n  local w = id(5)"],
    ["a generic alias", "  type F = --[[c]] <T>(T) -> T\n  local id: F = function(v) return v end\n  local w = id(5)"],
    ["an annotation", "  local id: --[[c]] <T>(T) -> T = function(v) return v end\n  local w = id(5)"],
    ["a return type", "  local id = function(): --[[c]] <T>(T) -> T return function(v) return v end end\n  local w = id()(5)"],
    ["a union", "  local w: number | --[[c]] string = 5"],
    ["a plain alias", "  type K = --[[c]] number\n  local w: K = 5"],
    ["an alias, foreign close", "  type F = () -> --[====[a]=====]b]====] <T>(T) -> T\n  local id: F = function(v) return v end\n  local w = id(5)"],
    ["a generic alias, foreign close", "  type F = --[====[a]=====]b]====] <T>(T) -> T\n  local id: F = function(v) return v end\n  local w = id(5)"],
    ["an annotation, foreign close", "  local id: --[====[a]=====]b]====] <T>(T) -> T = function(v) return v end\n  local w = id(5)"],
    ["a return type, foreign close", "  local id = function(): --[====[a]=====]b]====] <T>(T) -> T return function(v) return v end end\n  local w = id()(5)"],
  ])("%s", ([_name, body], context) => {
    const result = play(context,
      `function f()\n${body}\n  return w\nend\nscene start\n  Value {f()}.\nend\n`,
    );
    expect(result.errors).toEqual([]);
    expect(result.lines[0]).toBe("Value 5.\n");
  });
});

describe("a comment after a closing `end` is not story text", () => {
  const declaration =
    (block: string, line: string) =>
    (suffix: string) =>
      `${block}${suffix}\nscene start\n  ${line}\nend\n`;
  const statement =
    (block: string, line: string) =>
    (suffix: string) =>
      `store x = 0\nscene start\n  ${block}${suffix}\n  ${line}\nend\n`;
  const blocks: [string, (suffix: string) => string][] = [
    ["a function", declaration("function m() return 1 end", "Values {m()}.")],
    [
      "a nested definition",
      declaration(
        "function m() local function n() return 1 end return n() end",
        "Values {m()}.",
      ),
    ],
    ["an if block", statement("if true then x = 1 end", "Values {x}.")],
    ["a do block", statement("do x = 1 end", "Values {x}.")],
    [
      "a while block",
      statement("while x < 1 do x = x + 1 end", "Values {x}."),
    ],
    ["a for block", statement("for i = 1, 1 do x = i end", "Values {x}.")],
    ["an `&` do line", statement("& do x = 1 end", "Values {x}.")],
    [
      "a multi-line function",
      declaration("function m()\n  return 1\nend", "Values {m()}."),
    ],
    [
      "a define",
      declaration(
        'define O as companion with\n  name = "Orion"\nend',
        "Values 1.",
      ),
    ],
    [
      "a cycle in a scene",
      (suffix) =>
        `scene start\n  cycle\n    | Values 1.\n  end${suffix}\nend\n`,
    ],
  ];
  for (const comment of ["--[[ c ]]", "-- c", "--[[ a ]] --[=[ b ]=] -- c", "--[====[ c ]====]", "--[====[a ] b]====]", "--[====[a]=====]b]====]", "--[=========[a]==========]b]=========]"]) {
    test.for(blocks)(`%s, then \`${comment}\``, ([_name, build], context) => {
      const controlSource = build("");
      const control = play(context, controlSource);
      expect(control.lines[0]).toBe("Values 1.\n");
      expect(control.errors).toEqual([]);
      const source = build(` ${comment}`);
      const result = play(context, source);
      expect(result.lines).toEqual(control.lines);
      expect(result.errors).toEqual([]);
      expect(result.warnings).toEqual(control.warnings);
      expect(topLevel(source)).toEqual(topLevel(controlSource));
    });
  }
});
