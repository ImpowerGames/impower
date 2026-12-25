import { describe, expect, test } from "vitest";
import { SparkdownCompiler } from "../../src/compiler/SparkdownCompiler";
import { DiagnosticSeverity } from "../../src/compiler/types/diagnosticTypes";
import type { RecordingContext } from "../corpus/recordedTests";
import { makeRuntimeStoryFromSource } from "../runtime/runtimeRecordingHarness";
import { dumpTree, stripAnsi } from "./grammarSnapshot";
import { officialErrorsInReportOrder } from "./officialSyntax";

const URI = "inmemory:///main.sd";
const PROSE = /^( *)[A-Z][^\n]*\.$/gm;

const scene = (block: string): string =>
  ["store a = 1", "scene start", ...block.split("\n").map((line) => `  ${line}`), "  After.", "end", ""].join("\n");

const luauOf = (source: string): string =>
  source.replace(/^store /gm, "local ").replace("scene start", "function start()").replace(PROSE, "$1print()");

const errorsOf = (text: string): string[] => {
  const compiler = new SparkdownCompiler();
  compiler.configure({
    files: [{ uri: URI, type: "script", name: "main", ext: "sd", text, version: 1, languageId: "sparkdown" }],
  } as never);
  const program = compiler.compile({ textDocument: { uri: URI } } as never).program;
  return (program.diagnostics?.[URI] ?? [])
    .filter((d) => d.severity === DiagnosticSeverity.Error)
    .map((d) => {
      const message = typeof d.message === "string" ? d.message : d.message.value;
      return `${d.range.start.line}:${d.range.start.character}-${d.range.end.line}:${d.range.end.character} ${message}`;
    });
};

const played = (source: string, context: RecordingContext): string =>
  makeRuntimeStoryFromSource(source, context).story.ContinueMaximally();

const IF_BODY = "In the if.\nAfter.\n";
const LOOP_LEFT_OUT = "After.\n";

const FORMS: [form: string, block: string, error: string, output: string][] = [
  ["an `if`", "if (a ] then\n  In the if.\nend", "2:8-2:9 Expected ')' (to close '(' at column 6), got ']'", IF_BODY],
  ["an `if` with a brace", "if (a } then\n  In the if.\nend", "2:8-2:9 Expected ')' (to close '(' at column 6), got '}'", IF_BODY],
  ["an `if` with a table", "if {a ) then\n  In the if.\nend", "2:8-2:9 Expected '}' (to close '{' at column 6), got ')'", IF_BODY],
  ["an `if` with an `else`", "if (a ] then\n  In the if.\nelse\n  In the else.\nend", "2:8-2:9 Expected ')' (to close '(' at column 6), got ']'", IF_BODY],
  ["an `if` with no `then`", "if (a ]\n  In the if.\nend", "2:8-2:9 Expected ')' (to close '(' at column 6), got ']'", IF_BODY],
  ["an `elseif`", "if a == 2 then\n  No.\nelseif (a ] then\n  In the elseif.\nend", "4:12-4:13 Expected ')' (to close '(' at column 10), got ']'", "In the elseif.\nAfter.\n"],
  ["a `while`", "while (a } do\n  In the loop.\nend", "2:11-2:12 Expected ')' (to close '(' at column 9), got '}'", LOOP_LEFT_OUT],
  ["a `while` in an `if`", "if a then\n  while (a ] do\n    In the loop.\n  end\n  Rest.\nend", "3:13-3:14 Expected ')' (to close '(' at column 11), got ']'", "Rest.\nAfter.\n"],
  ["a `for`", "for i = (1 ], 2 do\n  In the loop.\nend", "2:13-2:14 Expected ')' (to close '(' at column 11), got ']'", "In the loop.\nIn the loop.\nAfter.\n"],
  ["an `until`", "repeat\n  In the repeat.\nuntil (a ]", "4:11-4:12 Expected ')' (to close '(' at column 9), got ']'", LOOP_LEFT_OUT],
  ["an `until` with a statement after it", "repeat\n  In the repeat.\nuntil (a ] a = 3", "4:11-4:12 Expected ')' (to close '(' at column 9), got ']'", LOOP_LEFT_OUT],
  ["an `if` with no open bracket", "if a ] then\n  In the if.\nend", "2:7-2:8 Expected 'then' when parsing if statement, got ']'", IF_BODY],
  ["an `elseif` with no open bracket", "if a == 2 then\n  No.\nelseif a } then\n  In the elseif.\nend", "4:11-4:12 Expected 'then' when parsing if statement, got '}'", "In the elseif.\nAfter.\n"],
  ["a `while` with no open bracket", "while a ) do\n  In the loop.\nend", "2:10-2:11 Expected 'do' when parsing while loop, got ')'", LOOP_LEFT_OUT],
  ["an `until` with no open bracket", "repeat\n  In the repeat.\nuntil a ]", "4:10-4:11 Expected identifier when parsing expression, got ']'", LOOP_LEFT_OUT],
  ["an `until` that is only the bracket", "repeat\n  In the repeat.\nuntil ]", "4:8-4:9 Expected identifier when parsing expression, got ']'", LOOP_LEFT_OUT],
];

describe("a closing bracket a story condition did not open stays in the condition (I-4123)", () => {
  test.for(FORMS)("%s reports Luau's error, keeps its `end` and shows none of its line", ([_form, block, error, output], context) => {
    const source = scene(block);
    expect(officialErrorsInReportOrder(luauOf(source))[0]).toBe(error);
    expect(errorsOf(source)).toEqual([error]);
    expect(stripAnsi(dumpTree(source))).not.toContain("ERROR_INCOMPLETE");
    expect(played(source, context)).toBe(output);
  });

  test.for<[form: string, option: string, errors: string[], output: string]>([
    ["an `if`", "if (a ] then\n    In the if.\n  end", ["3:10-3:11 Expected ')' (to close '(' at column 8), got ']'"], IF_BODY],
    ["an `if` with one bracket too many", "if (a)) then\n    In the if.\n  end", ["3:10-3:11 Expected 'then' when parsing if statement, got ')'"], IF_BODY],
    ["a `while`", "while a ] do\n    In the loop.\n  end", ["3:12-3:13 Expected 'do' when parsing while loop, got ']'"], LOOP_LEFT_OUT],
    ["an `until`", "repeat\n    In the repeat.\n  until (a ]", ["5:13-5:14 Expected ')' (to close '(' at column 11), got ']'"], LOOP_LEFT_OUT],
    ["an `if` around a marked statement", "if (a ] then\n    & a = (2 ]\n    In the if.\n  end", ["3:10-3:11 Expected ')' (to close '(' at column 8), got ']'", "4:15-4:16 Expected ')' (to close '(' at column 13), got ']'"], IF_BODY],
  ])("%s in an option of a `queue` reports each error once, at the bracket", ([_form, option, errors, output], context) => {
    const source = scene(`queue\n| ${option}\nend`);
    expect(errorsOf(source)).toEqual(errors);
    expect(played(source, context)).toBe(output);
  });

  test.for<[string, string]>([
    ["if (a) then\n  In the if.\nend", IF_BODY],
    ["if a == 2 then\n  No.\nelseif ({a})[1] == a then\n  In the elseif.\nend", "In the elseif.\nAfter.\n"],
    ["while (a < 2) do\n  In the loop.\n  a = a + 1\nend", "In the loop.\nAfter.\n"],
    ["for i = (1), 2 do\n  In the loop.\nend", "In the loop.\nIn the loop.\nAfter.\n"],
    ["repeat\n  In the repeat.\nuntil (a == 1)", "In the repeat.\nAfter.\n"],
  ])("a closed condition reports nothing: %j", ([block, output], context) => {
    const source = scene(block);
    expect(errorsOf(source)).toEqual([]);
    expect(played(source, context)).toBe(output);
  });
});
