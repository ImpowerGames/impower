import { describe, expect, test } from "vitest";
import { makeRuntimeStoryFromSource, runToEnd } from "./runtimeRecordingHarness";

const PRELUDE = `store n = 0
store m = 0
store t = {}
function _bump()
  n += 10
  return t
end
store o = { get = function(self) return t end }
`;

const SAME_LINE = "A new statement is on the same line; add semi-colon on previous statement to silence";
const CONDITIONS = ["{ a = 1 }", '"a = 1"', "'local x = 1'", "`a = 1`", "[[a = 1; b]]", "(function() local r = 1 return r end)()", '"a\\"b = 1"', '("until x = 1")', "([[until it = 1]])"];
const HELD_UNTILS = ['"until \\"dawn"', '"until \\"dawn\\""', "'until \\'dawn'", "`until \\`dawn`", "[[until dawn]]", "[=[until dawn]=]", '"until it\'s dawn"', '"until dawn]"'];

const UNSEPARATED = new Set([
  "a call after a one-line `repeat` on a line that begins with a declaration",
  ...CONDITIONS.flatMap((condition) => ["until", "until "].map((until) => `a call after \`${until}${condition}\` and an assignment`)),
  ...HELD_UNTILS.map((text) => `a call after the string ${text}`),
  "a call after a `repeat` with no body and an assignment",
  ...["f({ a = 1 })", "(function() local q = 1 return q end)()", "#[[a;b]] == 3", "m > 2"].flatMap((condition) => [
    `a call after \`until ${condition}\` and an assignment`,
    `a call after \`until ${condition}\` and a declared name`,
  ]),
  "a call after a string that holds the word `until`",
  "a call after a one-line `repeat` and an assignment",
  "a call after a value",
  "a call after a declaration",
  "a call after a function value",
  "a statement after a block comment",
  "a declaration, a block comment and an assignment",
  "a declared name, a block comment and an assignment",
  "a declared name, a block comment and a call",
]);

const UNSEPARATED_IN_TWO_ARMS = "a call after a value in an option";

const sameLineWarnings = (name: string): string[] => {
  if (name === UNSEPARATED_IN_TWO_ARMS) return [SAME_LINE, SAME_LINE];
  return UNSEPARATED.has(name) ? [SAME_LINE] : [];
};

const inScene = (...lines: string[]) => `${PRELUDE}scene start\n${lines.map((line) => `  ${line}\n`).join("")}end\n`;

const STATEMENTS: [string, string, string][] = [
  ["two declarations", inScene("local a = 5; local b = 1", "{a} {b}"), "5 1\n"],
  ["two declarations with a type and no space", inScene("local a = 5 :: any;local b: number = 1", "{a} {b}"), "5 1\n"],
  ["a function value's type assertion before a `;`", inScene("local f = (function(x) return x end) :: any; local b = f(2)", "{b}"), "2\n"],
  ["an assignment, a compound assignment and a declaration", inScene("n = 1; n += 5; local a = n", "{n} {a}"), "6 6\n"],
  ["a call after a `;`", inScene("n = 1; _bump(); m = 2", "{n} {m}"), "11 2\n"],
  ["a call after a value", inScene("n = 1 _bump() m = 2", "{n} {m}"), "11 2\n"],
  ["a call after a declaration", inScene("local a = 1 _bump(); m = a", "{n} {m}"), "10 1\n"],
  ["a call after a function value", inScene("local f = function() return 3 end _bump(); m = f()", "{n} {m}"), "10 3\n"],
  ["a statement after a block comment", inScene("n = 1 --[[c]] _bump() --[[d]] m = 2", "{n} {m}"), "11 2\n"],
  ["a declaration, a block comment and an assignment", inScene("local a = 1 --[[c]] m = a", "{m}"), "1\n"],
  ["a declared name, a block comment and an assignment", inScene("local a --[[c]] m = 3", "{a} {m}"), "nil 3\n"],
  ["a declared name, a block comment and a call", inScene("local a --[[c]] _bump()", "{a} {n}"), "nil 10\n"],
  ["a `;` at the line's end", inScene("n = 1;", "local a = 2; ", "{n} {a}"), "1 2\n"],
  ["a comment after a `;`", inScene("n = 1; -- m = 2; m = 3", "{n} {m}"), "1 0\n"],
  ["a `;` inside a table and a string", inScene('local a = { 1; 2 }; local b = "x;y"; m = a[2]', "{b} {m}"), "x;y 2\n"],
  ["a value whose bracket closes on a later line", inScene("t.x = {", "  1 }; _bump(", "  ); m = 2", "{n} {m}"), "10 2\n"],
  ["blocks after a `;`", inScene("n = 1; if n == 1 then m = 3 end; for i = 1, 2 do m += i; _bump() end", "{n} {m}"), "21 6\n"],
  ["a repeat loop between two statements", inScene("n = 0; repeat n += 1; m += 2 until n > 2; m += 1", "{n} {m}"), "3 7\n"],
  ["a block of story text after a `;`", inScene("n = 1; if n == 1 then", "  Hello; there.", "  m = 1; _bump()", "end; m += 1", "{n} {m}"), "Hello; there.\n11 2\n"],
  ["the arms of a one-line `if`", inScene("if n == 1 then n = 5; m = 5 else n = 6; _bump() end", "{n} {m}"), "16 0\n"],
  ["an option on its own line", inScene("cycle", "| n = 1; m = 2; _bump()", "end", "{n} {m}"), "11 2\n"],
  [UNSEPARATED_IN_TWO_ARMS, inScene("match n", "| 0 => n = 1 _bump()", "end", "cycle", "| m = 2 _bump()", "end", "{n} {m}"), "21 2\n"],
  ["a preamble and a `then` body", inScene("choose", "  n = 1; _bump()", "then", "  m = 3; n += 1", "end", "{n} {m}"), "12 3\n"],
  ["a target that calls a method", inScene("o:get()[1], m = 4, 2; o:get().x = 3", "{t[1]} {m} {t.x}"), "4 2 3\n"],
  ["a spaced method call after a `;`", inScene("m = 1; o : get().x = 3", "{m} {t.x}"), "1 3\n"],
  ...[
    "m = 1",
    "m = n + 1",
    "m = if n == 0 then 1 else 2",
    "m = (1)",
    "local a = 1; m = a",
    "m = 1; _bump()",
    "m = 1; if n == 1 then m = 1 end",
    "& m = 1",
    "local a = 1; m = a; local b = 1",
    "local a: number = 1; m = 1; local b: number = a",
  ].map((line): [string, string, string] => [
    `a divert after \`${line}\``,
    `${inScene("n = 0", `${line} -> other`)}scene other\n  Other {m}.\nend\n`,
    "Other 1.\n",
  ]),
  ["a divert after a block's statement", `${inScene("if n == 0 then", "  m = 1 -> other", "end", "After.")}scene other\n  Other {m}.\nend\n`, "Other 1.\n"],
  ["a divert after a `;`", `${inScene("n = 1; -> other")}scene other\n  Other {n}.\nend\n`, "Other 1.\n"],
  ...["match", "cycle", "queue", "shuffle", "chain", "plural"].map((name): [string, string, string] => [
    `a statement after a string with a \`|\` in a table named \`${name}\``,
    inScene(`local ${name} = {}; ${name}.x = "a|b"; m = 2`, "{m}"),
    "2\n",
  ]),
  ["a call after a string that holds the word `until`", inScene('if n == 0 then local a = "until dawn" _bump() end', "{n}"), "10\n"],
  ["a call after a one-line `repeat` and an assignment", inScene("repeat m += 1 until m > 2; n = 1 _bump()", "{n} {m}"), "11 3\n"],
  ...["f({ a = 1 })", "(function() local q = 1 return q end)()", "#[[a;b]] == 3", "m > 2"].flatMap((condition): [string, string, string][] => [
    [`a call after \`until ${condition}\` and an assignment`, inScene("local f = function(v) return v end", `repeat m += 3 until ${condition} n = 1 _bump()`, "{n} {m}"), "11 3\n"],
    [`a call after \`until ${condition}\` and a declared name`, inScene("local f = function(v) return v end", `repeat m += 3 until ${condition} local a _bump()`, "{n} {m}"), "10 3\n"],
  ]),
  ...CONDITIONS.flatMap((condition) =>
    ["until", "until "].map((until): [string, string, string] => [
      `a call after \`${until}${condition}\` and an assignment`,
      inScene(`repeat m += 3 ${until}${condition} n = 1 _bump()`, "{n} {m}"),
      "11 3\n",
    ]),
  ),
  ...HELD_UNTILS.map((text): [string, string, string] => [`a call after the string ${text}`, inScene(`if n == 0 then local a = ${text} _bump() end`, "{n}"), "10\n"]),
  ...["match", "cycle", "queue", "shuffle", "chain", "plural"].map((name): [string, string, string] => [
    `a statement after a function stored at \`${name} [1]\``,
    inScene(`local ${name} = {}`, `${name} [1] = function() return 1 end; m = 2`, "{m}"),
    "2\n",
  ]),
  ["a call after a one-line `repeat` on a line that begins with a declaration", inScene("local q = 1 repeat m += 1 until m > 2 _bump()", "{n} {m}"), "10 3\n"],
  ["a call after a `repeat` with no body and an assignment", inScene("repeat until m == 0 n = 1 _bump()", "{n}"), "11\n"],
  ["a statement after an alternator's `end` in an `if`", inScene("if n == 0 then", "  cycle", "  | One.", "  | Two.", "  end; m = 3", "end", "{m}"), "One.\n3\n"],
  ["two stores", `store a = 5; store b = 1\n${inScene("{a} {b}")}`, "5 1\n"],
  ["a constant, a type and a store", `const a = 5; type T = number; store b: T = 1;\n${inScene("{a} {b}")}`, "5 1\n"],
  ["a store after a function and after a scene", `function five() return 5 end; store a = 1\n${inScene("{five()} {a} {b}").trimEnd()}; store b = 2\n`, "5 1 2\n"],
];

const AFTER_ALTERNATORS: [string, string, string][] = ["He left.", "He (quietly) left.", "; he left.", "{n} coins.", "He said x = 1; then left."].flatMap((text): [string, string, string][] => {
  const shown = `${text.replace("{n}", "0")}\n`;
  return [
    [`\`${text}\` after a one-line \`cycle\` with an option that looks like an assignment`, inScene(`cycle | x = 1 | Shown. end ${text}`), `x = 1\n${shown}`],
    [`\`${text}\` after a one-line \`match\``, inScene(`match n | 0 => x = 1; m = 2 | other => x = 2 end ${text}`), `x = 1; m = 2\n${shown}`],
  ];
});

const AFTER_ENDS: [string, string, string][] = [
  ...AFTER_ALTERNATORS,
  ["text after the `end` on the last option's line", inScene("cycle", "| Shown.", "| m = 1 end He left."), "Shown.\nHe left.\n"],
  ["a call-like word after the `end` on the last option's line", inScene("cycle", "| Shown.", "| m = 1 end He (quietly) left."), "Shown.\nHe (quietly) left.\n"],
  ["text after an alternator's `end` on its own line", inScene("cycle", "| m = 1; n = 2", "| Shown.", "end He (quietly) left {m} {n}."), "He (quietly) left 1 2.\n"],
  ["text after an option in an option", inScene("cycle", "| cycle | m = 1 | b end He (quietly) left.", "| Shown.", "end"), "m = 1\nHe (quietly) left.\n"],
  ["text after a nested alternator's `end` on its last option's line", inScene("cycle", "| m = 2", "  cycle", "  | Shown.", "  | m = 1 end He (quietly) left.", "| Other.", "end"), "Shown.\nHe (quietly) left.\n"],
  ["text after an option's block", inScene("cycle", "| m = 1; do n = 2 end He (quietly) left {m} {n}.", "| Other.", "end"), "He (quietly) left 1 2.\n"],
  ["a `;` after a one-line alternator in an option", inScene("cycle", "| cycle | m = 1 | b end ; he left.", "| Other.", "end"), "m = 1\n; he left.\n"],
  ["an option that holds the word `end`", inScene("cycle | x = the end | Shown. end"), "x = the\n| Shown. end\n"],
  ...["f({ a = 1 })", "f({ a = 1, b = { 2 } })", "(function() local q = 1 return q end)()", "#[[a;b]] == 3"].flatMap((condition): [string, string, string][] => {
    const line = `repeat m += 1 until ${condition} He (quietly) left.`;
    const f = "local f = function(v) return v end";
    return [
      [`a call-like word after \`until ${condition}\``, inScene(f, line), "He (quietly) left.\n"],
      [`a call-like word after \`until ${condition}\` in an option`, inScene(f, "cycle", `| ${line}`, "| Other.", "end"), "He (quietly) left.\n"],
    ];
  }),
  ...CONDITIONS.flatMap((condition) =>
    ["until", "until "].flatMap((until): [string, string, string][] => {
      const line = `repeat m += 1 ${until}${condition} He (quietly) left.`;
      return [
        [`a call-like word after \`${until}${condition}\``, inScene(line), "He (quietly) left.\n"],
        [`a call-like word after \`${until}${condition}\` in an option`, inScene("cycle", `| ${line}`, "| Other.", "end"), "He (quietly) left.\n"],
      ];
    }),
  ),
  ["a call after a condition nested four deep and an assignment", inScene("local f = function(v) return v end", "repeat m += 3 until f({ a = { b = { c = 1 } } }) n = 1 _bump()", "{n} {m}"), "_bump()\n1 3\n"],
  ...["match(n)", "plural(n)", "match(f({ a = 1 }).a - 1)"].map((head): [string, string, string] => [
    `a \`;\` after a one-line \`${head}\``,
    inScene("local f = function(v) return v end", `${head} | 0 => A. | other => A. end ; he left.`),
    "A.\n; he left.\n",
  ]),
  ["a call-like word after a one-line `repeat`", inScene("repeat m += 1 until m > 2 He (quietly) left."), "He (quietly) left.\n"],
];

describe("text after an alternator's `end` or a loop is shown (I-1641)", () => {
  test.for(AFTER_ENDS)("%s", ([, source, played], context) => {
    const { story, errorMessages } = makeRuntimeStoryFromSource(source, context);
    expect(errorMessages).toEqual([]);
    expect(runToEnd(story)).toBe(played);
  });
});

const STORY_TEXT = [
  "He waited; then he left.",
  "Mia; hello there.",
  "x; y = 2",
  "He gave me x; n = 2",
  "Local news; nothing more.",
  "_bump(); n = 1",
  "; n = 2",
  ";) A wink.",
  "TEACHER:f(x) = 3",
  "n == 1; n = 2",
];

describe("a story line of statements runs to its end (I-1641)", () => {
  test.for(STATEMENTS)("%s", ([name, source, shown], context) => {
    const { story, errorMessages, warningMessages } = makeRuntimeStoryFromSource(source, context);
    expect(errorMessages).toEqual([]);
    expect(warningMessages).toEqual(sameLineWarnings(name));
    expect(runToEnd(story)).toBe(shown);
  });
});

describe("a line of story that looks like code is shown whole (I-1641)", () => {
  test.for(STORY_TEXT)("%s", (line, context) => {
    const { story, errorMessages } = makeRuntimeStoryFromSource(inScene(line, "{n}"), context);
    expect(errorMessages).toEqual([]);
    expect(runToEnd(story)).toBe(`${line}\n0\n`);
  });

  test("text after an option's name keeps its `;`", (context) => {
    const { story, errorMessages } = makeRuntimeStoryFromSource(inScene("match n", "| 0 => ;) A wink.", "| 1 => One.", "end", "{n}"), context);
    expect(errorMessages).toEqual([]);
    expect(runToEnd(story)).toBe(";) A wink.\n0\n");
  });

  test("text after a block's `end` keeps its `;` and its parentheses", (context) => {
    const { story, errorMessages } = makeRuntimeStoryFromSource(inScene("if n == 0 then", "  m = 1", "end Alice (quietly) left; Bob stayed.", "{m}"), context);
    expect(errorMessages).toEqual([]);
    expect(runToEnd(story)).toBe("Alice (quietly) left; Bob stayed.\n1\n");
  });

  test("text after a block's opener keeps its `;`", (context) => {
    const { story, errorMessages } = makeRuntimeStoryFromSource(inScene("if n == 0 then ;) He smiles; he waves.", "end", "cycle", "| ;) A wink.", "end", "{n}"), context);
    expect(errorMessages).toEqual([]);
    expect(runToEnd(story)).toBe(";) He smiles; he waves.\n;) A wink.\n0\n");
  });
});
