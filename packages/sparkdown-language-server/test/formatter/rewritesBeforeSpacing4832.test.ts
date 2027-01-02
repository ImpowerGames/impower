import { Text } from "@codemirror/state";
import { SparkdownCombinedAnnotator, SparkdownDocument } from "@impower/sparkdown/src/compiler/documents";
import { sharedSparkdownParser } from "@impower/sparkdown/src/compiler/syntax";
import { TextmateGrammarParser } from "@impower/textmate-grammar-tree/src/tree/classes/TextmateGrammarParser";
import { type TextEdit } from "vscode-languageserver";
import { afterEach, describe, expect, test, vi } from "vitest";
import { BlankLines } from "../../src/utils/providers/formatting/blankLines";
import { applyTextEdits } from "../../src/utils/providers/getFormatDirtyRange";
import { editsOf, formatSource, readSource } from "./formatSource";

const text = (lines: readonly string[]): string => `${lines.join("\n")}\n`;

const written = ({ range: { start, end }, newText }: TextEdit): string =>
  `${start.line + 1}:${start.character}-${end.line + 1}:${end.character} ${JSON.stringify(newText)}`;

const SPACED_ONLY = text([
  "store  trust = 5",
  "scene intro",
  "HERO: Hello.  ",
  "",
  "",
  "    & trust=trust+1",
  "  if trust > 5 then",
  "  She nods.",
  "  end",
  "  done",
  "end",
  "function tally(a,b)",
  "      return a+b",
  "end",
]);

const TIDY_LINES = ["scene intro", "  HERO: Hello.", '  & mood = "calm"', "  done", "end"];

const withCode = (...lines: string[]): string => text([...TIDY_LINES, "", ...lines, "", "scene outro", "  Goodbye.", "  done", "end"]);

const REWRITTEN: Readonly<Record<string, [written: string, formatted: string]>> = {
  "an else that holds only an if": [
    withCode("function f(a)", "  if a == 1 then", "    g()", "  else", "    if a == 2 then", "      h()", "    end", "  end", "end"),
    withCode("function f(a)", "  if a == 1 then", "    g()", "  elseif a == 2 then", "    h()", "  end", "end"),
  ],
  "an empty function": [withCode("function f()", "end"), withCode("function f() end")],
  "an empty define": [withCode("define color {", "}"), withCode("define color {}")],
  "a header on two lines": [
    withCode("function f(a)", "  if a and", "      a>1", "  then", "    g()", "  end", "end"),
    withCode("function f(a)", "  if a and a > 1 then", "    g()", "  end", "end"),
  ],
  "single quotes": [withCode("store mood = 'calm'"), withCode('store mood = "calm"')],
  "a table without its last comma": [withCode("store t = {", "  a = 1", "}"), withCode("store t = {", "  a = 1,", "}")],
  "a line to move": [
    withCode("function f(a)", "  if a then", "    g() end", "end"),
    withCode("function f(a)", "  if a then", "    g()", "  end", "end"),
  ],
  "a header to join with quotes and a table inside": [
    withCode("function f(a)", "  while g({", "    'x',", "  }, a)", "  do", "    h()", "  end", "end"),
    withCode("function f(a)", '  while g({ "x" }, a) do', "    h()", "  end", "end"),
  ],
  "a line to move in an else that holds only an if": [
    withCode("function f(a)", "  if a == 1 then", "    g()", "  else", "    if a == 2 then", "      h() end", "  end", "end"),
    withCode("function f(a)", "  if a == 1 then", "    g()", "  elseif a == 2 then", "    h()", "  end", "end"),
  ],
  "code after a comment that closes below a return type": [
    withCode("function f(a): Foo", "  --[[a", "]]g()", "  h()", "end"),
    withCode("function f(a): Foo", "  --[[a", "  ]]", "  g()", "  h()", "end"),
  ],
  "code after a comment that closes behind its own text": [
    withCode("function f(a): Foo --[[a", "  b]]g()", "  h()", "end"),
    withCode("function f(a): Foo --[[a", "  b]]", "  g()", "  h()", "end"),
  ],
  "an else whose only if starts its line": [
    withCode("function f(a)", "  if a == 1 then", "    g()", "  else", "if a == 2 then", "h()", "end", "  end", "end"),
    withCode("function f(a)", "  if a == 1 then", "    g()", "  elseif a == 2 then", "    h()", "  end", "end"),
  ],
};

const rewritten = Object.entries(REWRITTEN).map(([name, scripts]) => [name, ...scripts] as const);

const offsets = ({ document }: ReturnType<typeof readSource>, { range }: TextEdit) => ({
  from: document.offsetAt(range.start),
  to: document.offsetAt(range.end),
});

afterEach(() => {
  vi.restoreAllMocks();
});

const MOVING_LINES = new Set([
  "a line to move",
  "code after a comment that closes below a return type",
  "code after a comment that closes behind its own text",
]);

describe("a format with no rewrite", () => {
  test("writes the edits it wrote when rewrites and spacing were settled afterwards", () => {
    expect(editsOf(readSource(SPACED_ONLY)).map(written)).toEqual([
      '1:5-1:7 " "',
      '2:0-2:0 "\\n"',
      '3:0-3:0 "  "',
      '5:0-6:4 "  "',
      '6:11-6:11 " "',
      '6:12-6:12 " "',
      '6:17-6:17 " "',
      '6:18-6:18 " "',
      '8:0-8:2 "    "',
      '12:0-12:0 "\\n"',
      '12:17-12:17 " "',
      '13:0-13:6 "  "',
      '13:14-13:14 " "',
      '13:15-13:15 " "',
    ]);
  });

  test("parses and annotates nothing", () => {
    const script = readSource(SPACED_ONLY);
    const parse = vi.spyOn(TextmateGrammarParser.prototype, "createParse");
    const annotate = vi.spyOn(SparkdownCombinedAnnotator.prototype, "update");
    expect(editsOf(script).length).toBeGreaterThan(0);
    expect(parse).not.toHaveBeenCalled();
    expect(annotate).not.toHaveBeenCalled();
  });
});

describe("a format with a rewrite", () => {
  test.each(rewritten)("writes %s", (_name, source, formatted) => {
    expect(formatSource(source)).toBe(formatted);
    expect(formatSource(formatted)).toBe(formatted);
  });

  test.each(rewritten)("computes the whitespace once, and again only after moving lines, for %s", (name, source) => {
    const script = readSource(source);
    const endFile = vi.spyOn(BlankLines.prototype, "endFile");
    expect(editsOf(script).length).toBeGreaterThan(0);
    expect(endFile).toHaveBeenCalledTimes(MOVING_LINES.has(name) ? 2 : 1);
  });

  test.each(rewritten)("writes edits in order, apart, and only where the text changes for %s", (_name, source, formatted) => {
    const script = readSource(source);
    const edits = editsOf(script);
    expect(applyTextEdits(script.document, edits)).toBe(formatted);
    let end = -1;
    for (const edit of edits) {
      const { from, to } = offsets(script, edit);
      expect(from).toBeGreaterThan(end);
      expect(script.document.getText(edit.range)).not.toBe(edit.newText);
      end = to;
    }
  });

  test("reads the text again once for its rewrites and once for its moved lines when its spacing is right", () => {
    const script = readSource(withCode("store mood = 'calm'", "", "function f(a)", "  if a then", "    g() end", "end"));
    const parse = vi.spyOn(TextmateGrammarParser.prototype, "createParse");
    expect(applyTextEdits(script.document, editsOf(script))).toBe(
      withCode('store mood = "calm"', "", "function f(a)", "  if a then", "    g()", "  end", "end"),
    );
    expect(parse).toHaveBeenCalledTimes(2);
  });

  test("keeps the Windows line ends of a document inside its rewrites and spaces what follows them", () => {
    const withLines = (...lines: string[]) =>
      [...TIDY_LINES, "", ...lines, "", "scene outro", "  Goodbye.", "  done", "end", ""].join("\r\n");
    const source = withLines("store mood = 'calm'", "store long = 'one \\", "two'", "store word = 'x'", "store  gold=1");
    const tree = sharedSparkdownParser().parse(source);
    const document = new SparkdownDocument("test://format.sd", "sparkdown", 1, source);
    const annotator = new SparkdownCombinedAnnotator();
    annotator.create(tree, Text.of(source.split("\n")));
    expect(applyTextEdits(document, editsOf({ document, tree, annotator }))).toBe(
      withLines('store mood = "calm"', 'store long = "one \\', 'two"', 'store word = "x"', "store gold = 1"),
    );
  });

  test("indents a selection inside an else as the script stands when the selection is too small to fold it", () => {
    const lines = ["function f(a)", "  if a == 1 then", "    g()", "  else", "    if a == 2 then", "h()", "    end", "  end", "end"];
    const selected = { start: { line: 5, character: 0 }, end: { line: 5, character: lines[5]!.length } };
    const formatted = [...lines];
    formatted[5] = "      h()";
    expect(formatSource(text(lines), { range: selected })).toBe(text(formatted));
  });

  test("writes no edit on a line that stays the same", () => {
    const lines = [...TIDY_LINES, "", "store mood = 'calm'", "", "scene outro", "  Goodbye.", "  done", "end"];
    const edits = editsOf(readSource(text(lines)));
    expect(edits.map(written)).toEqual([`7:13-7:19 ${JSON.stringify('"calm"')}`]);
  });
});
