import { describe, expect, test } from "vitest";
import { SparkdownCompiler } from "../../src/compiler/SparkdownCompiler";
import type { SparkProgram } from "../../src/compiler/types/programTypes";

const URI = "file:///proj/main.sd";
const STORY = ["", "scene start", '  local x: number = "hello"', "end", ""];

const compilerFor = (text: string) => {
  const compiler = new SparkdownCompiler();
  compiler.configure({
    files: [{ uri: URI, type: "script", name: "main", ext: "sd", text, version: 1, languageId: "sparkdown" }],
  } as never);
  return compiler;
};

const compile = (compiler: SparkdownCompiler) => compiler.compile({ textDocument: { uri: URI } }).program;

const script = (lines: string[], eol = "\n") => ["---", ...lines, "---", ...STORY].join(eol);

const field = (written: string, correction = "") =>
  `Expected a front matter field, got \`${written}\`. A field is written \`keyword: value\` from the start of its line, and its keyword has no \`{\`, \`}\` or \`=\`.${correction}`;

function reports(program: SparkProgram, text: string) {
  const lines = text.split(/\r?\n/);
  return (program.diagnostics?.[URI] ?? []).map(({ range, severity, code, message }) => {
    if (code === "TypeMismatch") return "strict";
    expect(range.end.line).toBe(range.start.line);
    return {
      line: range.start.line,
      text: lines[range.start.line]!.slice(range.start.character, range.end.character),
      severity,
      message: typeof message === "string" ? message : message.value,
    };
  });
}

const cold = (lines: string[], eol?: string) => {
  const text = script(lines, eol);
  return reports(compile(compilerFor(text)), text);
};

describe("a front matter line that is not `keyword: value` is reported on its own range (I-4087)", () => {
  test.each([
    ["typecheck = strict", " Write `typecheck: strict`."],
    ["Typecheck = strict", " Write `Typecheck: strict`."],
    ["typecheck=strict", " Write `typecheck: strict`."],
    ['typecheck = "strict"', " Write `typecheck: strict`."],
    ["title = Raffles: The Return", " Write `title: Raffles: The Return`."],
    ["typecheck strict", ""],
    ["typecheck", ""],
    ["oops", ""],
    [": strict", ""],
    ["{typecheck}: strict", ""],
  ])("%s", (line, correction) => {
    expect(cold([line])).toEqual([{ line: 1, text: line, severity: 1, message: field(line, correction) }]);
    expect(cold(["title: A", line, "author: B"], "\r\n")).toEqual([{ line: 2, text: line, severity: 1, message: field(line, correction) }]);
  });

  test("an indented first line is reported without its indentation", () => {
    expect(cold(["  typecheck: strict"])).toEqual([
      { line: 1, text: "typecheck: strict", severity: 1, message: field("typecheck: strict") },
    ]);
  });

  test.each(["typecheck = strict -- on", "typecheck = strict -- note: on"])("a comment is left out of the range: %s", (line) => {
    expect(cold([line])).toEqual([
      { line: 1, text: "typecheck = strict", severity: 1, message: field("typecheck = strict", " Write `typecheck: strict`.") },
    ]);
  });

  test("each such line gets its own report, and an indented line below one gets none", () => {
    expect(cold(["title", "  My Story", "oops", "{x"])).toEqual([
      { line: 1, text: "title", severity: 1, message: field("title") },
      { line: 3, text: "oops", severity: 1, message: field("oops") },
      { line: 4, text: "{x", severity: 1, message: field("{x") },
    ]);
  });

  test.each([[[]], [["  strict"]], [["  note: hello"]]])("a bare typecheck line does not hide the field below it: %j", (indented) => {
    expect(cold(["typecheck", ...indented, "typecheck: strict"])).toEqual([
      { line: 1, text: "typecheck", severity: 1, message: field("typecheck") },
      "strict",
    ]);
  });

  test("the report follows an edit of the separator", () => {
    const wrong = script(["title: A", "typecheck = strict"]);
    const right = script(["title: A", "typecheck: strict"]);
    const separator = (text: string) => ({ start: { line: 2, character: 9 }, end: { line: 2, character: 9 + text.length } });
    const compiler = compilerFor(wrong);
    expect(reports(compile(compiler), wrong)).toHaveLength(1);
    compiler.updateDocument({ textDocument: { uri: URI, version: 2 }, contentChanges: [{ range: separator(" ="), text: ":" }] } as never);
    expect(reports(compile(compiler), right)).toEqual(["strict"]);
    compiler.updateDocument({ textDocument: { uri: URI, version: 3 }, contentChanges: [{ range: separator(":"), text: " =" }] } as never);
    expect(reports(compile(compiler), wrong)).toEqual(cold(["title: A", "typecheck = strict"]));
  });
});

test.each([
  ["a field", ["typecheck: strict"], ["strict"]],
  ["comments", ["-- typecheck = strict", "--[[ typecheck = strict", "oops ]]", "title: A -- x = 1"], []],
  ["a value with an equals sign", ["contact: https://example.com/?a=b", "notes:", "  a = b", "", "  {c}", "  oops"], []],
  ["an author's own field", ["draft date: today", "mood: calm", "empty:"], []],
  ["an empty front matter", ["", "  "], []],
])("%s is not reported", (_, lines, expected) => {
  expect(cold(lines as string[])).toEqual(expected);
});
