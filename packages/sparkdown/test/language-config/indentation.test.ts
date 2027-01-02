import { describe, expect, it } from "vitest";
import LUAU_LANGUAGE_CONFIG from "../../language/sparkdown-luau.language-config.json";
import STORY_LANGUAGE_CONFIG from "../../language/sparkdown.language-config.json";

describe.each([
  ["sparkdown.language-config.json", STORY_LANGUAGE_CONFIG],
  ["sparkdown-luau.language-config.json", LUAU_LANGUAGE_CONFIG],
])("%s", (_file, LANGUAGE_CONFIG) => {
  const { indentationRules, onEnterRules } = LANGUAGE_CONFIG as {
    indentationRules: {
      increaseIndentPattern: string;
      decreaseIndentPattern: string;
    };
    onEnterRules: {
      beforeText: string;
      afterText?: string;
      previousLineText?: string;
      action: { indent: string; appendText?: string };
    }[];
  };

  const increase = new RegExp(indentationRules.increaseIndentPattern);
  const decrease = new RegExp(indentationRules.decreaseIndentPattern);

  const bracketEnterRules = onEnterRules
    .filter((r) => /\\[[(]\\s\*\$$/.test(r.beforeText))
    .map((r) => new RegExp(r.beforeText, "u"));

  describe("increaseIndentPattern", () => {
    it("does not indent after a doubled display-directive opener (#259)", () => {
      expect(increase.test("  [[")).toBe(false);
      expect(increase.test("  ((")).toBe(false);
      expect(increase.test("BUNNY:\n  [[".split("\n")[1]!)).toBe(false);
    });

    it("still indents after a single opening bracket", () => {
      expect(increase.test("  [")).toBe(true);
      expect(increase.test("  (")).toBe(true);
      expect(increase.test("  foo(")).toBe(true);
      expect(increase.test("  x = arr[")).toBe(true);
    });

    it("leaves braces unguarded, matching the decrease side", () => {
      expect(increase.test("local t = {")).toBe(true);
      expect(increase.test("  local t = {{")).toBe(true);
    });

    it("still indents after block-opening keywords", () => {
      for (const line of [
        "  if a then",
        "  for i = 1, 3 do",
        "  repeat",
        "  else",
        "  function f(x)",
        "local f = function()",
        '  if url == "https://example.com" then',
        '  if s == "a--b" then',
        "  if s == 'a--b' then",
        '  for _, u in ipairs({ "//a", "--b" }) do',
        "  if url == `https://example.com` then",
        "  if s == `a--b` then",
        "  if s == [[a--b]] then",
        "  if s == [=[a]]--b]=] then",
        "  if s == [==[a//b]==] then",
        "  if s == `{`a--b`}` then",
        '  if s == `{"a}--"}` then',
        '  if s == `{[["]]}--` then',
        "  if s == `{[=['}]=]}--` then",
        "  if s == `{[==[`]==]}--` then",
        '  call(`{[["]]}--`, (',
      ]) {
        expect(increase.test(line), line).toBe(true);
      }
    });

    it("does not fire inside a line comment", () => {
      expect(increase.test("  -- [")).toBe(false);
    });
  });

  describe("decreaseIndentPattern", () => {
    it("does not dedent on a doubled display-directive closer (#253)", () => {
      expect(decrease.test("  ]]")).toBe(false);
      expect(decrease.test("  ))")).toBe(false);
    });

    it("still dedents on a single closing bracket", () => {
      expect(decrease.test("  )")).toBe(true);
      expect(decrease.test("  ]")).toBe(true);
      expect(decrease.test("  }")).toBe(true);
    });

    it("still dedents on block-closing keywords", () => {
      for (const line of ["  end", "  until x", "  else", "  elseif a then"]) {
        expect(decrease.test(line), line).toBe(true);
      }
    });
  });

  describe("bracket onEnterRules", () => {
    it("guards both bracket kinds", () => {
      expect(bracketEnterRules).toHaveLength(4);
    });

    it("does not fire on a doubled opener", () => {
      for (const re of bracketEnterRules) {
        expect(re.test("  [["), String(re)).toBe(false);
        expect(re.test("  (("), String(re)).toBe(false);
      }
    });

    it("still fires on a single opener", () => {
      const matchesSingle = (s: string) =>
        bracketEnterRules.some((re) => re.test(s));
      expect(matchesSingle("  [")).toBe(true);
      expect(matchesSingle("  (")).toBe(true);
      expect(matchesSingle("  foo(")).toBe(true);
    });
  });

  const enterRuleFor = (previousLine: string, before: string, after: string) =>
    onEnterRules.find(
      (rule) =>
        new RegExp(rule.beforeText, "u").test(before) &&
        (!rule.afterText || new RegExp(rule.afterText, "u").test(after)) &&
        (!rule.previousLineText ||
          new RegExp(rule.previousLineText, "u").test(previousLine)),
    );

  describe("Enter between `{` and `}` in a brace body (#1228)", () => {
    const cases: [string, string, string, string][] = [
      ["layout", "layout hud {", "  column.panel {", "}"],
      ["layout", "  column.panel {", "    row.entry {", "}"],
      ["layout", "  column.panel {", "    row.entry #gap=4 {", " }"],
      ["layout", "  column {", '    button.primary "Save" @click=save() {', "}"],
      ["layout", "  column {", '    foldout "Level {n}" {', "}"],
      ["layout", "  column {", "    row = {", "}"],
      ["layout", "  column {", '    row { text "a"; text "b" }; row {', "}"],
      ["layout", "  if open then", "    row.busy {", "}"],
      ["style", "override style.card {", "  (> text) {", "}"],
      ["style", "override style.card {", "  (&.wide) {", " }"],
      ["style", "override style.card {", "  (@hovered, @pressed) {", "}"],
      ["style", "override style.card {", "  (&[data-label='a;b']) {", "}"],
      ["style", "  (@hovered) {", "    (> text) {", "}"],
    ];

    it.each(cases)("%s: `%s` / `%s|%s`", (_body, previousLine, before, after) => {
      const rule = enterRuleFor(previousLine, before, after);
      expect(rule?.action.indent).toBe("indentOutdent");
      expect(rule?.action.appendText ?? "").toBe("");
    });

  });
});

interface LanguageConfig {
  autoClosingPairs: { open: string; close: string }[];
  surroundingPairs: string[][];
  indentationRules: { increaseIndentPattern: string; indentNextLinePattern?: string };
  onEnterRules: {
    beforeText: string;
    afterText?: string;
    action: { indent: string; appendText?: string };
  }[];
}

const STORY = STORY_LANGUAGE_CONFIG as LanguageConfig;
const LUAU = LUAU_LANGUAGE_CONFIG as LanguageConfig;

const opens = (config: LanguageConfig) =>
  config.autoClosingPairs.map((pair) => pair.open);

const enterRuleMatching = (config: LanguageConfig, before: string) =>
  config.onEnterRules.find((rule) =>
    new RegExp(rule.beforeText, "u").test(before),
  );

describe("the division of entries between the two files", () => {
  it("gives the story file the story pairs and no Luau comment pairs", () => {
    expect(opens(STORY)).toEqual(
      expect.arrayContaining(["{", "[", "(", '"', "`", "~~", "::", "/*"]),
    );
    for (const open of ["--[[", "--[=[", "--[==["]) {
      expect(opens(STORY), open).not.toContain(open);
    }
    expect(STORY.surroundingPairs.map(([open]) => open)).not.toContain("--[[");
  });

  it("gives the Luau file the Luau comment pairs and no story pairs", () => {
    expect(opens(LUAU)).toEqual(
      expect.arrayContaining(["{", "[", "(", '"', "`", "/*", "--[[", "--[=[", "--[==["]),
    );
    for (const open of ["~~", "::"]) {
      expect(opens(LUAU), open).not.toContain(open);
    }
    expect(LUAU.surroundingPairs).toContainEqual(["--[[", "]]"]);
  });

  it("keeps the story Enter rules out of the Luau file", () => {
    for (const before of ["  + Go left", "  * entry", "  - entry", "  -> next", "  RAFFLES:"]) {
      expect(enterRuleMatching(STORY, before), before).toBeDefined();
      expect(enterRuleMatching(LUAU, before), before).toBeUndefined();
    }
  });

  it("keeps the Luau Enter rules out of the story file", () => {
    for (const before of ["  /* note", "  --[[ note", "  --- doc", "  if a then", "  for i = 1, 3 do", "  else", "  repeat"]) {
      expect(enterRuleMatching(LUAU, before), before).toBeDefined();
      expect(enterRuleMatching(STORY, before), before).toBeUndefined();
    }
  });

  it("gives the story file a function header's Enter rule only for the end of its line (I-2090)", () => {
    const story = enterRuleMatching(STORY, "  function f()");
    expect(enterRuleMatching(LUAU, "  function f()")).toBeDefined();
    expect(story?.action.indent).toBe("indent");
    expect(new RegExp(story!.afterText!, "u").test("")).toBe(true);
    expect(new RegExp(story!.afterText!, "u").test(" end")).toBe(false);
  });
});

describe("the story increaseIndentPattern", () => {
  const increase = new RegExp(STORY.indentationRules.increaseIndentPattern);

  it("does not indent after prose that ends like a block header", () => {
    for (const line of [
      "What should I do",
      "And then",
      "Or else",
      "She left the scene",
      "We reached a new branch",
      "  I had to repeat",
      "  She had a function to attend",
      "He asked what the function (the old one) did",
      "He asked what the function(the old one) did",
      "The function (a, b) works fine",
      "I wonder about the function (and then",
      "Is a function  (x)",
      "Every function f(x) did",
      "Every type function f(x) did",
      "This type of function f(x) did",
      "  Function (the new one) and function (the old one) work differently",
      "  Cats or function (any kind) of dogs",
      "  Not function (really) at all",
      "  And then function (the meeting) began",
      "  He walked in and function (x) began",
      "  She said = function (a, b) is neat",
    ]) {
      expect(increase.test(line), line).toBe(false);
    }
  });

  it("indents after a block header", () => {
    for (const line of [
      "if x then",
      "  elseif y then",
      "for i = 1, 3 do",
      "  while busy do",
      "else",
      "do",
      "repeat",
      "scene start()",
      "scene start(a, b)",
      "function f()",
      "local g = function(x)",
      "local function f(a, b)",
      "export function f(a, b)",
      "type function f(a, b)",
      "export type function f(a, b)",
      "function a.b:c(x)",
      "  call(a, function(x)",
      "  return function(x)",
      "t = { function(x)",
      "  local callback = ready and function(value)",
      "  local callback = cached or function(value)",
      "  local callback = not function(value)",
      "  local callback = if ready then function(value)",
      "  local callback = if ready then f else function(value)",
      "t[function(x)",
      "local h = function(a: number, b: string): number",
      "local v = function(a, ...: any)",
      "  call(function(a,",
      "local callback = function(fn: () -> ())",
      "local callback = function(fn: (number) -> (string, number), b)",
      "local f = function(x): (number, string)",
      "local f = function(x) -- note",
      "local f = function(x: ((((number)))))",
      "local f = function(a, b: { [string]: (number) -> () })",
      "  call(function(a, b",
      "  if x then -- note",
      "  if x then // note",
    ]) {
      expect(increase.test(line), line).toBe(true);
    }
  });

  it("skips both comment forms", () => {
    for (const line of [
      "-- if x then",
      "// if x then",
      "  // scene start",
      "  note // [",
      "  if x then f() end",
      "function f() end",
      "type function f() end",
      "export type function f() end",
    ]) {
      expect(increase.test(line), line).toBe(false);
    }
  });

  it("indents after a named declaration header", () => {
    for (const line of [
      "scene name",
      "  scene start",
      "scene name -- comment",
      "branch name",
      "scene заголовок",
      "branch side-path",
      "scene ending",
      "define character.hero {",
      "define character.O as companion {",
      "define Lamp {",
    ]) {
      expect(increase.test(line), line).toBe(true);
    }
  });

  it("does not indent after a closed or non-header declaration line", () => {
    for (const line of [
      "define x { a = 1 }",
      "define name",
      "define character.hero",
      "  define",
      "define = 1, 2",
      "scene a, b",
      "branch (x)",
      "scene end",
      "branch if",
      "-- scene name",
      "The scene changes",
      'x = "scene name"',
    ]) {
      expect(increase.test(line), line).toBe(false);
    }
  });
});

describe("the stated reach of the indent patterns' comment scanner (GRAMMAR.md 8.2)", () => {
  const storyIncrease = new RegExp(STORY.indentationRules.increaseIndentPattern);
  const luauIncrease = new RegExp(LUAU.indentationRules.increaseIndentPattern);

  it("reads a comment marker in a level-3 long bracket as a comment", () => {
    for (const increase of [storyIncrease, luauIncrease]) {
      expect(increase.test("  call([===[a--b]===], ("), String(increase).slice(0, 40)).toBe(false);
    }
    expect(luauIncrease.test("  if s == [===[a--b]===] then")).toBe(false);
  });

  it("reads a comment marker after an interpolation that holds its own braces as a comment", () => {
    for (const increase of [storyIncrease, luauIncrease]) {
      expect(increase.test("  call(`{ {1} }--`, ("), String(increase).slice(0, 40)).toBe(false);
    }
    expect(luauIncrease.test("  if s == `{ {1} }--` then")).toBe(false);
    expect(luauIncrease.test("  if s == `{f({1})}--` then")).toBe(false);
  });

  it("does not scan a story if, for or while header for comments", () => {
    for (const line of [
      "  if s == [===[a--b]===] then",
      "  if s == `{ {1} }--` then",
      "  if a // 2 == 0 then",
      "  if x -- then",
      "  while busy // do",
    ]) {
      expect(storyIncrease.test(line), line).toBe(true);
    }
  });
});

describe("a `/* */` comment on a line of code", () => {
  const indents = (config: LanguageConfig, line: string) =>
    [config.indentationRules.increaseIndentPattern, config.indentationRules.indentNextLinePattern].some((pattern) => new RegExp(pattern!).test(line)) ||
    config.onEnterRules.some((rule) => rule.action.indent === "indent" && new RegExp(rule.beforeText, "u").test(line));

  it("goes on with the line's code where it closes", () => {
    for (const line of ["local x = /* note */ 1", "local t = { /* note */ 1 }", "if x then /* note */ return 1 end", "local f = function() /* note */ return 1 end"]) {
      expect(indents(LUAU, line), line).toBe(false);
    }
    for (const line of ["store coins = /* note */ 9", "local t = { /* note */ 1 }"]) {
      expect(new RegExp(STORY.indentationRules.indentNextLinePattern!).test(line), line).toBe(false);
      expect(new RegExp(STORY.indentationRules.increaseIndentPattern).test(line), line).toBe(false);
    }
  });

  it("ends the line where nothing follows it", () => {
    for (const line of ["local x = /* note */", "if x then /* note */ // note", "if x then /* note */ /* note", "local t = { // /* note */"]) {
      expect(indents(LUAU, line), line).toBe(true);
    }
  });
});

describe("the stated limits of the story function alternative (GRAMMAR.md 8.2)", () => {
  const storyIncrease = new RegExp(STORY.indentationRules.increaseIndentPattern);

  it("indents after prose that ends in a parameter list after an admitted word", () => {
    for (const line of [
      "  He walked in and function (x)",
      "  She said = function (a, b)",
      "  He read it and function (note: the old one) began",
    ]) {
      expect(storyIncrease.test(line), line).toBe(true);
    }
  });

  it("does not indent after an anonymous header followed by a statement on its line", () => {
    for (const line of ["  call(function(x) print(x)", "  local f = function(x) x += 1"]) {
      expect(storyIncrease.test(line), line).toBe(false);
    }
  });
});

describe("the Luau Enter rules on a line holding an anonymous function", () => {
  const storyIncrease = new RegExp(STORY.indentationRules.increaseIndentPattern);
  const enterIndents = (line: string) => {
    const rule = LUAU.onEnterRules.find(
      (r) =>
        new RegExp(r.beforeText, "u").test(line) &&
        (r.afterText === undefined || new RegExp(r.afterText, "u").test("")),
    );
    return rule?.action.indent === "indent" || rule?.action.indent === "indentOutdent";
  };

  it.each([
    "local greet = function()",
    "local greet = function(a, b)",
    "  local callback = ready and function(value)",
    "  local callback = if ready then f else function(value)",
    "  call(a, function(x)",
    "  return function(x)",
    "local h = function(a: number, b: string): number",
    "local f = function(x) -- note",
    "local f = function(x) // note",
    "  He walked in and function (x)",
    "  She said = function (a, b)",
    "  She had a function to attend",
    "He asked what the function (the old one) did",
    "The function (a, b) works fine",
    "  She said = function (a, b) is neat",
    "  call(function(x) print(x)",
    "  local f = function(x) x += 1",
    "local f = function() end",
    "-- local f = function()",
    "local s = 'x' -- f = function()",
    '  "local f = function()"',
  ])("indents after `%s` exactly when the story increaseIndentPattern does", (line) => {
    expect(enterIndents(line)).toBe(storyIncrease.test(line));
  });
});

describe("sparkdown.language-config.json decreaseIndentPattern and a replay block's range fields (#2625)", () => {
  const decrease = new RegExp((STORY_LANGUAGE_CONFIG as { indentationRules: { decreaseIndentPattern: string } }).indentationRules.decreaseIndentPattern);

  it("dedents no line while `from = 0%` or `to = 66.667%` is typed key by key", () => {
    for (const field of ["from = 0%", "to = 66.667%"]) {
      for (let i = 1; i <= field.length; i++) {
        const line = `    ${field.slice(0, i)}`;
        expect(decrease.test(line), line).toBe(false);
      }
    }
  });

  it("dedents a line starting with `end`, whatever follows it", () => {
    for (const line of ["  end", "    end = 66.667%", "    end=1", "  end == x"]) {
      expect(decrease.test(line), line).toBe(true);
    }
  });
});
