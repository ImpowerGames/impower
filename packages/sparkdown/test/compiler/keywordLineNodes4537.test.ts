import { describe, expect, test } from "vitest";
import { printTree } from "@impower/textmate-grammar-tree/src/tree/utils/printTree";
import grammar from "../../language/sparkdown.language-grammar.json";
import { SparkdownDocumentRegistry } from "../../src/compiler/documents/SparkdownDocumentRegistry";
import { compileScript, recordedScript, storyRun, type RecordingContext } from "../program/programHarness";
import { coded, reportText } from "../reportText";
import { getParser, stripAnsi } from "./grammarSnapshot";
import { compareEnginesFull, formatDivergences, vscodeScopeStacksPerChar } from "./scopeEquality";

const ERROR_NODE = "TextAfterKeyword";
const PRELUDE = ["store n = 0", "store x = true", ""];

const inScene = (...body: string[]) => [...PRELUDE, "scene start", ...body.map((line) => `  ${line}`), "end", ""].join("\n");

const errorNodesIn = (text: string): string[] => {
  const found: string[] = [];
  getParser()
    .parse(text)
    .iterate({
      enter: ({ name, from, to }) => {
        if (name === ERROR_NODE) found.push(text.slice(from, to));
      },
    });
  return found;
};

const reportsIn = (text: string, worst = 4) =>
  Object.values(compileScript(text).program.diagnostics ?? {})
    .flat()
    .filter(({ severity = 1 }) => severity <= worst)
    .map((d) => [d.range.start.line, reportText(d)]);

const shownBy = (text: string, context: RecordingContext) => storyRun(recordedScript(text, context)).beats.map((beat) => beat.text.trimEnd());

interface Keyword {
  before?: string[];
  line: string;
  after?: string[];
}

const KEYWORDS: Keyword[] = [
  { line: "choose", after: ["  * One", "end"] },
  { line: "if x then", after: ["  Yes.", "end"] },
  { before: ["if x then", "  Yes."], line: "elseif n == 1 then", after: ["  One.", "end"] },
  { before: ["if x then", "  Yes."], line: "else", after: ["  No.", "end"] },
  { before: ["choose", "  * One"], line: "then", after: ["  After.", "end"] },
  { line: "for i = 1, 2 do", after: ["  Again.", "end"] },
  { line: "while n > 0 do", after: ["  Again.", "end"] },
  { line: "do", after: ["  Once.", "end"] },
  { line: "repeat", after: ["  Once.", "until x"] },
  { before: ["repeat", "  Once."], line: "until x" },
  { line: "queue", after: ["  | One.", "  | Two.", "end"] },
  { line: "cycle", after: ["  | One.", "  | Two.", "end"] },
  { line: "chain", after: ["  | One.", "  | Two.", "end"] },
  { line: "shuffle", after: ["  | One.", "end"] },
  { line: "shuffle cycle", after: ["  | One.", "end"] },
  { line: "match n", after: ["  | 0 => Zero.", "  | other => More.", "end"] },
  { line: "plural n", after: ["  | one => One.", "  | other => More.", "end"] },
  { before: ["if x then", "  Yes."], line: "end" },
  { line: "label spot" },
  { line: "done" },
  { line: "fin" },
];

const CASES = KEYWORDS.map((keyword) => [keyword.line, keyword] as const);

const withText = ({ before = [], line, after = [] }: Keyword, text: string) => inScene(...before, line + text, ...after, "Later.");

const scopeAt = async (text: string, written: string) => (await vscodeScopeStacksPerChar(text))[text.indexOf(written)]!.join(" ");

describe("text after a keyword is one error node (I-4537)", () => {
  test.each(CASES)("after `%s`", async (_line, keyword) => {
    expect(errorNodesIn(withText(keyword, ""))).toEqual([]);
    for (const text of ["Hello there, *you*.", "n = 3", "GUIDE: Hi.", "-> other"]) {
      const script = withText(keyword, ` ${text}`);
      expect(errorNodesIn(script), text).toEqual([text]);
      expect(await scopeAt(script, text), text).toContain("invalid.illegal");
    }
  });

  test.each(CASES.filter(([line]) => !/^(?:until|match|plural)/.test(line)))("a `//` comment after `%s` is a comment", async (_line, keyword) => {
    const script = withText(keyword, " // note");
    expect(errorNodesIn(script)).toEqual([]);
    expect(await scopeAt(script, "// note")).toContain("comment.line");
    const both = withText(keyword, " Hello. // note");
    expect(errorNodesIn(both)).toEqual(["Hello."]);
    expect(await scopeAt(both, "// note")).toContain("comment.line");
  });

  test.each([
    ["if you dare, come in.", "you dare, come in."],
    ["while you wait, read.", "you wait, read."],
    ["for a while, he sat.", "a while, he sat."],
    ["match point.", "point."],
    ["until then, we wait.", "then, we wait."],
    ["done, he said.", ", he said."],
    ["chain-smoking is bad.", "-smoking is bad."],
    ["label, he said.", ", he said."],
  ])("`%s`", (line, text) => {
    expect(errorNodesIn(inScene(line))).toEqual([text]);
  });

  test.each(CASES.filter(([line]) => /^(?:until|match|plural)/.test(line)))("a `//` comment after the text after `%s` is a comment", async (_line, keyword) => {
    const script = withText(keyword, " Hello. // note");
    expect(errorNodesIn(script)).toEqual(["Hello."]);
    expect(await scopeAt(script, "// note")).toContain("comment.line");
    expect(reportsIn(script)).toHaveLength(1);
  });

  test("a condition that is still being typed is no error", () => {
    for (const line of ["if n", "if n >", "if n > 5", "if not x", "while n + 1", "for i", "for i = 1, 2", "for k, v in", "until n ==", "match n -"]) expect(errorNodesIn(inScene(line)), line).toEqual([]);
  });

  test("the editor and the tree give the lines the same scopes", async () => {
    const text = inScene(
      ...KEYWORDS.flatMap(({ before = [], line, after = [] }) => [...before, `${line} Hello *there*. // note`, ...after]),
      ...["if x then n = 0 end", "queue | One. | Two. end", "match n | 0 => One. | other => Two. end", "repeat n = 1 until x", "if x then", "  Yes.", "else if n == 1 then", "  One.", "  end", "end"],
      ...["local a = 1; if x then n = 3 end", "local b = 1; queue | n = 2 | n = 3 end", "if x then /* note", "*/", "end"],
    );
    const { divergences } = await compareEnginesFull(text);
    expect(divergences, formatDivergences(text, divergences)).toEqual([]);
  });
});

describe("what is the text and what is the keyword's own (I-4537)", () => {
  test("a long name and one with hyphens are a label's", () => {
    for (const name of ["a", "a".repeat(150), "foo-bar", "foo--bar", "é_1"]) {
      expect(errorNodesIn(inScene(`label ${name}`)), name).toEqual([]);
      expect(errorNodesIn(inScene(`label ${name} Hello.`)), name).toEqual(["Hello."]);
    }
  });

  test.each(["n = 4 // 2", "n = (1 + 2) // 2", "n = a + b * 2 // 2"])("the `//` of `%s` divides", (code) => {
    expect(errorNodesIn(inScene(`if x then ${code}`, "end"))).toEqual([code]);
  });

  test("an arm on the line of a `match` holds back the reports about its other arms, and other text does not", () => {
    const line = PRELUDE.length + 1;
    expect(reportsIn(inScene("match n Hello.", "  | One.", "end"), 1).map(([at]) => at).sort()).toEqual([line, line + 1]);
    expect(reportsIn(inScene("match n Hello.", "  Stray.", "  | 1 => One.", "end"), 1).map(([at]) => at).sort()).toEqual([line, line + 1]);
    expect(reportsIn(inScene("match n | 1 => One.", "  | Two.", "end"), 1).map(([at]) => at).sort()).toEqual([line]);
  });
});

describe("the patterns of keyword lines (I-4537)", () => {
  test("none calls itself, since the tree parser unrolls such a call into a pattern that takes seconds to compile", () => {
    const rules = Object.entries(grammar.repository as Record<string, { match?: string; begin?: string; end?: string }>)
      .map(([name, { match = "", begin = "", end = "" }]) => [name, match + begin + end] as const)
      .filter(([, patterns]) => patterns.includes("then|do|else|repeat|choose"));
    expect(rules.length).toBeGreaterThan(10);
    expect(rules.filter(([, patterns]) => patterns.includes(String.raw`\g<`)).map(([name]) => name)).toEqual([]);
  });
});

describe("the forms that stay hold no error node (I-4537)", () => {
  test.each([
    ["braces in text", inScene('He says {if x then "yes" else "no"} {cycle | "a" | "b" end} {match n | 0 => "a" | other => "b" end}.')],
    ["a function", "function g(v)\n  if v then return 1 end\n  for i = 1, 2 do v = i end\n  repeat v = 1 until v\n  return v\nend\n"],
    ["a `define`", "define character.GUIDE {\n  greet = function(self)\n    if self then return 1 end\n    return 2\n  end\n}\n"],
    ["an `&` line", inScene("& if x then n = 1 end", "& queue | n = 1 | n = 2 end")],
    ["text with a keyword in it", inScene("This is the end of it.", "Hello. end", "We do not go.", "done_deal")],
    ["a dialogue block", inScene("GUIDE:", "  do not go.", "  if x then", "  end of story.")],
  ])("%s", (_name, text) => {
    expect(errorNodesIn(text)).toEqual([]);
    expect(reportsIn(text, 1).filter(([, report]) => report !== "no-start-scene")).toEqual([]);
  });
});

describe("a header whose function goes over lines (I-4537)", () => {
  const BODY = ["  & n = n + 1", "  if n == 2 then", "    break", "  end", "end", "Shown {n}."];
  const HEADERS: [name: string, header: string[], last: string, body: string[], shown: string[]][] = [
    ["a `while`", ["while function()", "  return 1"], "end do", BODY, ["Shown 2."]],
    ["a `for`", ["for i = 1, (function()", "  return 9"], "end)() do", BODY, ["Shown 2."]],
    ["an `if`", ["if function()", "  return 1"], "end then", ["  Yes.", "end"], ["Yes."]],
    ["an `if` in brackets", ["if (", "  x"], "  and not ((n + 1) > 9)) then", ["  Yes.", "end"], ["Yes."]],
  ];

  test.for(HEADERS)("%s opens its block", ([, header, last, body, shown], context) => {
    const script = inScene(...header, last, ...body);
    expect(errorNodesIn(script)).toEqual([]);
    expect(reportsIn(script, 1)).toEqual([]);
    expect(shownBy(script, context)).toEqual(shown);
  });

  test.each(HEADERS)("text after %s is one error node", (_name, header, last, body) => {
    const script = inScene(...header, `${last} Hello.`, ...body);
    expect(errorNodesIn(script)).toEqual(["Hello."]);
    expect(reportsIn(script, 1)).toHaveLength(1);
  });
});

describe("a line that holds its block's `end` closes the block, so a mistake below it is reported (I-4537)", () => {
  test.each([
    ["a `do`", ["do n = 2 end He left."]],
    ["an `if`", ["if x then n = 2 end He left."]],
    ["an `else`", ["if x then", "  Yes.", "else n = 2 end He left."]],
  ])("%s", (_name, lines) => {
    const script = inScene(...lines, "done then");
    expect(reportsIn(script, 1).map(([line]) => line)).toEqual([PRELUDE.length + lines.length, PRELUDE.length + lines.length + 1]);
  });
});

describe("the tree of an edited script is that of a fresh parse (I-4537)", () => {
  const typed = (lines: string[], at: number, text: string) => {
    const uri = "file:///typed.sd";
    const registry = new SparkdownDocumentRegistry();
    const open = (to: string, as: string) => {
      const fresh = new SparkdownDocumentRegistry();
      fresh.set({ textDocument: { uri: as, text: to, version: 1, languageId: "sparkdown" } });
      return stripAnsi(printTree(fresh.tree(as)!, to));
    };
    registry.set({ textDocument: { uri, text: lines.join("\n"), version: 1, languageId: "sparkdown" } });
    const indent = lines[at]!.length;
    const check = () => expect(stripAnsi(printTree(registry.tree(uri)!, registry.get(uri)!.getText()))).toBe(open(registry.get(uri)!.getText(), "file:///fresh.sd"));
    let version = 1;
    const change = (from: number, to: number, inserted: string) => {
      registry.update({ textDocument: { uri, version: ++version }, contentChanges: [{ range: { start: { line: at, character: from }, end: { line: at, character: to } }, text: inserted }] });
      check();
    };
    [...text].forEach((character, i) => change(indent + i, indent + i, character));
    for (let i = text.length; i > 0; i--) change(indent + i - 1, indent + i, "");
  };

  test.each(["if n > 0 then Hello. end", "if you dare, come in.", "do n = 1 end of it", "queue | One. | Two. end", "match n Hello. // note", "until x Hello.", "end end", "else if x then n = 2 end", "label spot Hi.", "done with it", "for i = 1, 2 do // note"])(
    "`%s`, letter by letter in and out",
    (line) => {
      typed(["scene start", "  repeat", "    if x then", "      Yes.", "    ", "      No.", "    end", "  until x", "  Later.", "end", "scene other", "  Hi.", "end", ""], 4, line);
    },
  );
});

describe("a block after other code on its line is code (I-4537)", () => {
  test.for<[string, string]>([
    ["n = 1; if x then n = 3 end", "3"],
    ["local a = 1; if a == 1 then a = 2 end; n = a", "2"],
    ["n = 1; if n == 2 then n = 3 else n = 4 end", "4"],
    ["n = 1; while n < 3 do n = n + 1 end", "3"],
    ["n = 1; for i = 1, 4 do n = i end", "4"],
    ["n = 1; do n = 7 end", "7"],
    ["n = 1; repeat n = n + 1 until n > 5", "6"],
    ["local a = 1; queue | n = 8 | n = 9 end", "8"],
    ["n = 1; match n | 1 => n = 5 | other => n = 6 end", "5"],
  ])("`%s` plays", ([line, shown], context) => {
    const script = inScene(line, "{n}");
    expect(reportsIn(script)).toEqual([]);
    expect(shownBy(script, context)).toEqual([shown]);
  });

  test.for<[string, string[], string[]]>([
    ["an `if`", ["local a = 1; if x then", "  Hello.", "end"], ["Hello.", "Later."]],
    ["a `for`", ["local a = 1; for i = 1, 2 do // note", "  Hello.", "end"], ["Hello.", "Hello.", "Later."]],
    ["a `queue`", ["local a = 1; queue", "  | One.", "  | Two.", "end"], ["One.", "Later."]],
  ])("%s whose header ends the line holds the lines below it", ([, lines, shown], context) => {
    const script = inScene(...lines, "Later.");
    expect(reportsIn(script)).toEqual([]);
    expect(shownBy(script, context)).toEqual(shown);
  });

  test("text after such a block is code too, in an option as on a line of its own", () => {
    for (const lines of [["n = 1; do n = 2 end He left."], ["cycle", "  | n = 1; do n = 2 end He left.", "  | Two.", "end"]]) {
      expect(reportsIn(inScene(...lines), 1).map(([, report]) => report)).toEqual(expect.arrayContaining(["Incomplete statement: expected assignment or a function call"]));
    }
  });

  const TEXT_ARMS: [alternator: string, line: string][] = [
    ["queue", "local a = 1; queue | One. | Two. end"],
    ["cycle", "n = 1; cycle | One | Two end"],
    ["shuffle queue", "n = 1; shuffle queue | One more. | n = 2 end"],
    ["match", "n = 1; match n | 1 => One. | other => Two. end"],
    ["plural", "n = 1; plural n | one => One | other => Many end"],
    ["queue", "n = 1; if x then queue | One. | Two. end end"],
    ["cycle", "n = 1; queue | cycle | One. | Two. end | n = 2 end"],
  ];

  const PLACES: Record<string, (line: string) => string[]> = {
    "a scene": (line) => [line],
    "an option": (line) => ["choose", "  * One", `    ${line}`, "  * Two", "end"],
    "an arm": (line) => ["cycle", `  | ${line}`, "  | Two.", "end"],
    "a branch": (line) => ["-> b", "branch b", `  ${line}`, "end"],
  };

  test.each(Object.entries(PLACES).flatMap(([place, lines]) => TEXT_ARMS.map(([alternator, line]) => [line, place, alternator, lines(line)] as const)))("`%s` in %s has the one error about its text", (line, _place, alternator, lines) => {
    const script = inScene(...lines);
    const at = script.split("\n").findIndex((written) => written.includes(line));
    expect(reportsIn(script)).toEqual([[at, coded("text-arm-after-code", { alternator })]]);
  });
});

describe("a loop whose line holds an error does not run on (I-4537)", () => {
  test.for<[string, string[]]>([
    ["while n < 1 do n = 1 end", []],
    ["repeat n = 1 until n > 5", []],
    ["while x do Hello.", ["end"]],
    ["repeat Hello.", ["until n > 5"]],
  ])("`%s`", ([line, below], context) => {
    expect(shownBy(inScene(line, ...below, "Later."), context)).toEqual(["Later."]);
  });

  test("other loops run as written", (context) => {
    expect(shownBy(inScene("while n < 2 do", "  Once.", "  & n = n + 1", "end", "repeat", "  Twice.", "  & n = n + 1", "until n > 3"), context)).toEqual(["Once.", "Once.", "Twice.", "Twice."]);
  });
});
