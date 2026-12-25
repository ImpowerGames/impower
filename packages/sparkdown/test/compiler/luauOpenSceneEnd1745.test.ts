import { describe, expect, test } from "vitest";
import { SparkdownCompiler } from "../../src/compiler/SparkdownCompiler";
import { DiagnosticSeverity } from "../../src/compiler/types/diagnosticTypes";
import { messageOf } from "./luauSyntaxReadings";

const URI = "inmemory:///main.sd";
const MISSING_END = /missing its closing `(?:end|until[^`]*)`/;

function errors(text: string): { line: number; column: number; endColumn: number; message: string }[] {
  const compiler = new SparkdownCompiler();
  compiler.configure({
    files: [{ uri: URI, type: "script", name: "main", ext: "sd", text, version: 1, languageId: "sparkdown" }],
  } as never);
  const program = compiler.compile({ textDocument: { uri: URI } } as never).program;
  return (program.diagnostics?.[URI] ?? [])
    .filter((d) => d.severity === DiagnosticSeverity.Error)
    .map((d) => ({ line: d.range.start.line, column: d.range.start.character, endColumn: d.range.end.character, message: String(messageOf(d)) }))
    .sort((a, b) => a.line - b.line || a.column - b.column || a.message.localeCompare(b.message));
}

const lineErrors = (text: string) =>
  errors(text)
    .filter((e) => !MISSING_END.test(e.message))
    .map((e) => `${e.line}:${e.column} ${e.message}`);

const CONTAINERS = [
  { name: "scene", open: "store a = 0\nscene start\n  ", close: "\nend\n" },
  { name: "branch", open: "store a = 0\nscene start\n  branch b\n  ", close: "\nend\nend\n" },
  { name: "if block", open: "store a = 0\nscene start\n  if true then\n    ", close: "\n  end\nend\n" },
  { name: "while loop", open: "store a = 0\nscene start\n  while true do\n    ", close: "\n  end\nend\n" },
];

const GAPS = ["", " ", " -- note", "--note", " --[[ note ]]", "--[[ note ]]", " --[[ long\n  note ]]", " -- note\n", " -- note\n  Hello."];

describe("the supplied end of an unfinished scene (I-1745)", () => {
  test.each([
    "scene start\n  local a = 1 -- note",
    "scene start\n  local a = 1 -- note\n  Hello.",
    "scene start\n  if true then\n    local a = 1 -- note",
    "store a = 0\nscene start\n  a = 1 -- note",
    "store a = 0\nscene start\n  a += 1 -- note",
    "scene start\r\n  local a = 1 -- note\r\n",
  ])("reports only the missing end: %j", (source) => {
    const found = errors(source);
    expect(found.length).toBeGreaterThan(0);
    expect(found.filter((e) => !MISSING_END.test(e.message))).toEqual([]);
  });

  test("a statement that runs on into story text keeps Luau's own errors only", () => {
    expect(lineErrors("scene start\n  local a = 1 2 end").map((e) => e.replace(/^\S+ /, ""))).toEqual([
      "Expected identifier when parsing expression, got '2'",
      "Expected <eof>, got 'end'",
    ]);
  });

  test("a number that ends an unfinished function is not joined to the scene's end", () => {
    for (const gap of GAPS) {
      const messages = errors(`scene start\n  local function g() return 1${gap}`).map((e) => e.message);
      expect(messages, JSON.stringify(gap)).not.toContain("Malformed number");
    }
  });

  test("a malformed number is still reported", () => {
    expect(lineErrors("store a = 0\nscene start\n  a = 1abc -- note")).toEqual(["2:6 Malformed number"]);
  });

  describe.each(CONTAINERS)("$name", ({ open, close }) => {
    test.each(["a = 1", "local b = a", "a = nil", "a = a ..", "a = 1 +", "a = not", "a +=", "local"])(
      "%s has the errors it has once closed",
      (statement) => {
        for (const gap of GAPS) {
          const source = `${open}${statement}${gap}`;
          expect(lineErrors(source), JSON.stringify(gap)).toEqual(lineErrors(source + close));
        }
      },
    );
  });
});
