import type { SyntaxNodeRef } from "@lezer/common";
import { describe, expect, test } from "vitest";
import type { RecordingContext } from "../corpus/recordedTests";
import { makeRuntimeStoryFromSource } from "../runtime/runtimeRecordingHarness";
import { parseSource } from "./grammarSnapshot";
import { Editor, expectParity, openRegistry } from "./incrementalParity";
import { LuauUnitCompile, NOT_SYNTAX_IN_STORY } from "./luauUnitCompile";
import { officialSyntaxErrors } from "./officialSyntax";
import { compareEnginesFull, formatDivergences } from "./scopeEquality";

const URI = "inmemory:///main.sd";

const errorsOf = (text: string) => new LuauUnitCompile(text, NOT_SYNTAX_IN_STORY).cold.map((report) => report.text);

const COMMENT = /^Luau\w*BlockComment(?:Close)?$/;
const SPACE = /Whitespace$|^Newline$/;
const PART = /_(?:begin|content|end|c\d+)$/;

function shapeOf(text: string): string {
  const parts: string[] = [];
  parseSource(text).iterate({
    enter: ({ name }: SyntaxNodeRef) => {
      if (COMMENT.test(name)) return false;
      if (!SPACE.test(name) && !PART.test(name)) parts.push(`(${name}`);
      return undefined;
    },
    leave: ({ name }: SyntaxNodeRef) => {
      if (!COMMENT.test(name) && !SPACE.test(name) && !PART.test(name)) parts.push(")");
    },
  });
  return parts.join(" ");
}

function commentsOf(text: string): { name: string; text: string }[] {
  const comments: { name: string; text: string }[] = [];
  parseSource(text).iterate({
    enter: ({ name, from, to }: SyntaxNodeRef) => {
      if (!COMMENT.test(name)) return undefined;
      comments.push({ name, text: text.slice(from, to) });
      return false;
    },
  });
  return comments;
}

const HEAD = `store n = 0
store m = 5
store log = ""
store player = { mood = 3 }
function pr(v)
  log = log .. v .. ";"
  return v
end
`;

const LOG = "\n  Log {log} n {n}.\n";
const AMP = (code: string) => `${HEAD}scene start\n  & ${code}${LOG}end\n`;
const AMP_BLOCK = (code: string) => `${HEAD}scene start\n  & do ${code} end${LOG}end\n`;
const AMP_ARM = (code: string) => `${HEAD}scene start\n  queue\n    | & ${code}\n  end${LOG}end\n`;
const SCENE = (code: string) => `${HEAD}scene start\n  ${code}${LOG}end\n`;
const FUNCTION = (code: string) => `${HEAD}function f()\n  ${code}\nend\nscene start\n  & f()${LOG}end\n`;

type Place = [name: string, write: (code: string) => string];
const PLACES: Place[] = [
  ["on an `&` line", AMP],
  ["in a block on an `&` line", AMP_BLOCK],
  ["on an arm's `&` line", AMP_ARM],
  ["in a function", FUNCTION],
];

const COMMENTS = ["--[[a\n]]", "--[[a\n  b]]", "--[[a\n\n\n  b [1] ]]", "--[=[a\n]] ]=]", "--[====[a\n]====]"];

const DECLARED = ["1", '"s"', "m", "m + 1", "-m", "not m", "#log", 'log .. "x"', "m :: number", "{ 1 }", "player.mood", "pr(1)", "m == 5 and 2"];
const DECLARATIONS = [...DECLARED.map((value) => `local x = ${value}`), "local x: number = 1", "local x, y = 1, m + 2", "local x: number"];
const ASSIGNMENTS = ["n = 1", "n = m", "n += 1", "n = m + 1", "player.mood = 1"];
const FOLLOWING = ["pr(2)", "local z = 2", "if m == 5 then pr(2) end", "do pr(2) end"];

function play(text: string, context: RecordingContext) {
  const { story, errorMessages } = makeRuntimeStoryFromSource(text, context);
  return { errors: errorMessages, output: story.ContinueMaximally() };
}

const inFunction = (code: string) => `function f()\n  ${code}\nend\n`;

function expectCommentsAreTrivia(write: (code: string) => string, statement: string, following: string[]) {
  const first = [...DECLARATIONS, ...ASSIGNMENTS].indexOf(statement);
  for (const [i, code] of following.entries()) {
    const comment = COMMENTS[(first + i) % COMMENTS.length]!;
    const text = write(`${statement} ${comment}${code}`);
    expect(errorsOf(text), text).toEqual([]);
    expect(shapeOf(text), text).toBe(shapeOf(write(`${statement} ${code}`)));
    expect(commentsOf(text).map((node) => node.text).join("").trim(), text).toBe(comment);
  }
}

describe("a comment that a later line closes after a value keeps its closing brackets before code (I-1605)", () => {
  describe.each(PLACES)("%s", (_, write) => {
    test.each(DECLARATIONS)("after `%s`", (declaration) => {
      expectCommentsAreTrivia(write, declaration, FOLLOWING.slice(0, 3));
    });

    test.each(ASSIGNMENTS)("after `%s`", (assignment) => {
      expectCommentsAreTrivia(write, assignment, FOLLOWING);
    });

    test("the code runs", (context) => {
      const text = write("local x = 1 --[[a\n]]pr(2) n = 1 --[=[b\n  c]=]pr(3) --[[d\n]]local y = m + 1 --[[e\n]]if y == 6 then pr(y) end");
      expect(play(text, context)).toEqual({ errors: [], output: "Log 2;3;6; n 1.\n" });
    });
  });

  test("a parenthesis after a value that cannot be called begins a statement", () => {
    for (const [, write] of PLACES) {
      const text = write("n = 1 --[[a\n]](pr)(2)");
      expect(errorsOf(text)).toEqual([]);
      expect(shapeOf(text)).toBe(shapeOf(write("n = 1; (pr)(2)")).replace("(LuauSemicolonSeparator ) ", ""));
    }
  });

  test("the comments keep the nodes that tell a value that can be called from one that cannot", () => {
    const names = (code: string) => commentsOf(AMP(code)).map((node) => node.name);
    expect(names("n = 1 --[[a\n]]pr(2)")).toEqual(["LuauUncallableValueTrailingBlockComment", "LuauTypeTrailingBlockCommentClose"]);
    expect(names("n = m --[[a\n]]pr(2)")).toEqual(["LuauCallableValueTrailingBlockComment", "LuauTypeTrailingBlockCommentClose"]);
    expect(names("local x: number --[[a\n]]pr(2)")).toEqual(["LuauTypeTrailingBlockComment", "LuauTypeTrailingBlockCommentClose"]);
  });

  test("both editors read the same scopes", async () => {
    const lines = [...DECLARATIONS.slice(0, 6), ...ASSIGNMENTS].flatMap((statement) => [`  & ${statement} --[[a\n]]pr(2)`, `  & do ${statement} --[[a\n  b]]pr(2) end`]);
    const scene = DECLARATIONS.map((statement) => `  ${statement} --[[a\n]]pr(2)\n  ${statement} --[[a\n]] pr(2)`);
    const result = await compareEnginesFull(`scene start\n${[...lines, ...scene].join("\n")}\n  Done.\nend\n`);
    expect(result.divergences, formatDivergences(result.source, result.divergences)).toEqual([]);
  });
});

describe("a statement after such a comment on a scene's line (I-1605)", () => {
  test.each(DECLARATIONS)("after `%s`", (declaration) => {
    for (const code of ["pr(2)", " pr(2)", "local z = 2", "pr(2); pr(3)"]) {
      const text = SCENE(`${declaration} --[[a\n  b]]${code}`);
      expect(errorsOf(text), text).toEqual([]);
      expect(shapeOf(text), text).not.toMatch(/ImplicitAction.*ImplicitAction/);
    }
  });

  test("it runs", (context) => {
    const text = SCENE("local x = 1 --[[a\n]]pr(2)\n  local y = m --[[a\n  b]] pr(3)\n  local z = 1 --[[a\n]]local w = z + 3 --[[b\n]]pr(w)");
    expect(play(text, context)).toEqual({ errors: [], output: "Log 2;3;4; n 0.\n" });
  });

  const LINES: [line: string, logged: string][] = [
    ["local x = 1 --[[a\n]]local y = 3 pr(y)", "3;"],
    ["local x = 1 --[[a\n]] local y = 3 pr(y)", "3;"],
    ["local x = 1 --[[a\n]]--[[b]]local y = 3 pr(y)", "3;"],
    ["local x = 1 --[[a\n]]pr(2) local y = 3 pr(y)", "2;3;"],
    ["local x = 1 --[[a\n]]local y = 3 --[[b\n]]local z = 4 pr(y + z)", "7;"],
    ["local x = 1 --[[a\n]]; local y = 3 pr(y)", "3;"],
    ["local x = 1 --[[a\n]]+ 1 pr(x)", "2;"],
    ["local x = m --[[a\n]]and 2 pr(x)", "2;"],
    ["local x = m :: number --[[a\n]]+ 1 pr(x)", "6;"],
    ["local x = m :: number --[[a\n]]- 1 pr(x)", "4;"],
    ["local x = m :: number --[[a\n]]and 2 pr(x)", "2;"],
    ["local x = 1 --[[a]] --[[b\n]] pr(3)", "3;"],
    ["local x = 1 --[[a\n]](pr)(2)", "2;"],
  ];

  test.for(LINES)("the statements after the first run too: %j", ([line, logged], context) => {
    expect(play(SCENE(line), context)).toEqual({ errors: [], output: `Log ${logged} n 0.\n` });
  });

  const UNFINISHED: [line: string, logged: string][] = [
    ["local x, --[[a\n]]y = 1, 2 pr(x + y)", "3;"],
    ["local x, y = 1, --[[a\n]]m pr(y)", "5;"],
    ["local x: number, --[[a\n]]y: number = 1, 2 pr(y)", "2;"],
    ["local --[[a\n]]y = 2 pr(y)", "2;"],
    ["local x = --[[a\n]]m pr(x)", "5;"],
    ["local x: --[[a\n]]number = 2 pr(x)", "2;"],
    ["local x --[[a\n]]= m pr(x)", "5;"],
  ];

  test.for(UNFINISHED)("a declaration goes on after a comment that follows no value: %j", ([line, logged], context) => {
    for (const write of [SCENE, AMP]) {
      expect(errorsOf(write(line))).toEqual([]);
      expect(["", "--[[a]]"].map((comment) => shapeOf(write(line.replace("--[[a\n]]", comment))))).toContain(shapeOf(write(line)));
    }
    expect(play(SCENE(line), context)).toEqual({ errors: [], output: `Log ${logged} n 0.\n` });
  });

  test("both editors read the same scopes there", async () => {
    const result = await compareEnginesFull(`scene start\n${[...LINES, ...UNFINISHED].map(([line]) => `  ${line}`).join("\n")}\n  Done.\nend\n`);
    expect(result.divergences, formatDivergences(result.source, result.divergences)).toEqual([]);
  });

  test("story text that begins with closing brackets stays text", (context) => {
    const texts = ["]]pr(2)", "Hi.\n]]pr(2)", "& n = 1\n]]pr(2)", "local x = 1\n]]pr(2)", "local x = 1 --[[a]]\n]]pr(2)", "local x = 1 --[[a\n]]\n]]pr(2)", '& local x = "--[["\n]]pr(2)', "& local x = `--[[`\n]]pr(2)", "& n = 1 -- [[\n]]pr(2)"];
    for (const text of texts) expect(shapeOf(SCENE(text)), text).toMatch(/\(ImplicitAction .*\(ImplicitAction /);
    expect(play(SCENE(texts.slice(2).join("\n")), context)).toEqual({ errors: [], output: `${"]]pr(2)\n".repeat(7)}Log n 1.\n` });
  });
});

const CLAUSES: [code: (comment: string) => string, output: string][] = [
  [(comment) => `if m == 5${comment}then pr(2) end`, "2;"],
  [(comment) => `if m :: any${comment}then pr(2) end`, "2;"],
  [(comment) => `if m == 1 then pr(1) elseif m == 5 and m${comment}then pr(2) end`, "2;"],
  [(comment) => `if m :: number${comment}+ 1 == 6 then pr(2) end`, "2;"],
  [(comment) => `if m :: any${comment}and m then pr(2) end`, "2;"],
  [(comment) => `pr(if m == 5 then m :: number${comment}* 2 else 3)`, "10;"],
  [(comment) => `local f = function() return m :: number${comment}~= 5 end if not f() then pr(2) end`, "2;"],
  [(comment) => `if m == 5 then local x = 1${comment}else pr(3) end`, ""],
  [(comment) => `if m == 1 then local x = 1${comment}elseif m == 5 then pr(3) end`, "3;"],
  [(comment) => `do local x = m + 1${comment}end pr(4)`, "4;"],
  [(comment) => `for i = 1, 1 + 1${comment}do pr(i) end`, "1;2;"],
  [(comment) => `while #log < 2 + 1${comment}do pr(7) end`, "7;7;"],
  [(comment) => `repeat local x = 1 + 1${comment}until m == 5${comment}pr(2)`, "2;"],
  [(comment) => `pr(if m == 5${comment}then 1 + 1${comment}else 3)`, "2;"],
  [(comment) => `pr(if m == 1 then 1 + 1${comment}elseif m == 5${comment}then 4 else 3)`, "4;"],
  [(comment) => `local f = function() return m + 1${comment}end pr(f())`, "6;"],
];

describe("a comment that a later line closes keeps its closing brackets before a clause's keyword (I-1605)", () => {
  describe.each(PLACES)("%s", (_, write) => {
    test("the clause opens", () => {
      for (const [i, [code]] of CLAUSES.entries()) {
        const onOneLine = [" ", " --[[a]]"].map((gap) => shapeOf(write(code(gap))));
        for (const comment of [COMMENTS[0], COMMENTS[1 + (i % 4)]]) {
          const text = write(code(` ${comment}`));
          expect(officialSyntaxErrors(inFunction(code(` ${comment}`))), text).toEqual([]);
          expect(errorsOf(text), text).toEqual([]);
          expect(onOneLine, text).toContain(shapeOf(text));
        }
      }
    });

    test("and runs", (context) => {
      for (const [code, logged] of CLAUSES) {
        expect(play(write(code(" --[[a\n]]")), context), code("")).toEqual({ errors: [], output: `Log ${logged ? `${logged} ` : ""}n 0.\n` });
      }
    });
  });

  test("the headers of a scene's blocks", (context) => {
    const text = SCENE("if m == 5 --[[a\n]]then\n    One.\n  end\n  while n < 2 --[[a\n  ]]do\n    & n += 1\n  end\n  for i = 1, 1 + 1 --[[a\n]]do\n    Got {i}.\n  end");
    expect(play(text, context)).toEqual({ errors: [], output: "One.\nGot 1.\nGot 2.\nLog n 2.\n" });
  });

  test("both editors read the same scopes", async () => {
    const lines = CLAUSES.map(([code]) => `  & ${code(" --[[a\n]]")}`).join("\n");
    const result = await compareEnginesFull(`scene start\n${lines}\nend\n${CLAUSES.map(([code], i) => inFunction(code(" --[[a\n]]")).replace("f()", `f${i}()`)).join("")}`);
    expect(result.divergences, formatDivergences(result.source, result.divergences)).toEqual([]);
  });
});

describe("a comment that spans lines inside a dotted path is the path's (I-1613)", () => {
  test.each(PLACES)("%s", (_, write) => {
    for (const path of ["player --[[a\nb]] . mood", "player --[[a\n]].mood", "player --[=[a\n  ]] ]=] .mood", "player --[[a\n[b]] . mood", "player --[[a\nb]] --[[c]] . mood", "player --[[a\nb]]--[[c\nd]].mood"]) {
      const text = write(`n = ${path}`);
      expect(errorsOf(text), text).toEqual([]);
      expect(commentsOf(text).map((node) => node.text).join("").trim(), text).toBe(path.slice(path.indexOf("--"), path.lastIndexOf("]") + 1));
      expect(shapeOf(text), text).toMatch(/ChainedPropertyAccess \(LuauPropertyAccessor \(LuauAccessorOperator \) \(LuauPropertyName/);
      expect(shapeOf(text), text).not.toContain("ERROR_UNRECOGNIZED");
    }
  });

  test("it is read", (context) => {
    expect(play(AMP("n = player --[[a\nb]] . mood"), context)).toEqual({ errors: [], output: "Log n 3.\n" });
  });
});

describe("closing brackets with no comment before them (I-1605)", () => {
  test.each(["pr(1) ]]pr(2)", "n = 1]]pr(2)", "n = 1 ]=]pr(2)", "local x = 1 ]]pr(2)", "n = 1 --[[a\n]] ]]pr(2)"])("`%s` is refused as in a function", (code) => {
    const messages = (text: string) => errorsOf(text).map((report) => report.replace(/^\S+ /, ""));
    expect(messages(AMP(code))).toEqual(["Expected identifier when parsing expression, got ']'"]);
    expect(messages(AMP(code))).toEqual(messages(FUNCTION(code)));
  });
});

describe("the editors read the brackets as a new parse does (I-1605)", () => {
  test.each([
    ["  & n = 1 --[[a\n", "]]pr(2)", ""],
    ["  & n = 1 --[[a\n]", "]", "pr(2)"],
    ["  local x = 1 --[[a\n", "]] pr", "(2)"],
    ["  & if m == 5 --[[a\n", "]]then", " pr(2) end"],
    ["  & n = 1 ", "--[[a", "\n]]pr(2)"],
  ])("typing after %j", (before, typed, after) => {
    const [head, tail] = [`${HEAD}scene start\n${before}`, `${after}${LOG}end\n`];
    const editor = new Editor(openRegistry(URI, head + tail), URI, head + tail);
    [...typed].forEach((char, i) => {
      editor.replace(head.length + i, head.length + i, char);
      expectParity(editor.registry, URI, editor.text, `typed ${typed.slice(0, i + 1)}`);
    });
    expect(editor.text).toBe(head + typed + tail);
    editor.replace(head.length, head.length + 2, "");
    expectParity(editor.registry, URI, editor.text, "the first two characters removed");
  });
});
