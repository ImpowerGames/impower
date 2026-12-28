import { describe, expect, test } from "vitest";
import { SparkdownCompiler } from "../../src/compiler/SparkdownCompiler";
import { SparkdownDocumentRegistry } from "../../src/compiler/documents/SparkdownDocumentRegistry";
import { coded, reportText } from "../reportText";

const URI = "file://proj/main.sd";

function issuesOn(line: string): string[] {
  const source = `scene start\n  ${line}\n  Hello.\nend\n\nscene chapter2\n  Bye.\nend\n`;
  const compiler = new SparkdownCompiler();
  compiler.configure({
    files: [{ uri: URI, type: "script", name: "main", ext: "sd", text: source, version: 1, languageId: "sparkdown" }],
  });
  const result = compiler.compile({ textDocument: { uri: URI } });
  const documents = new SparkdownDocumentRegistry([]);
  documents.set({ textDocument: { uri: URI, text: source, version: 1, languageId: "sparkdown" } });
  const doc = documents.get(URI)!;
  return (result.program.diagnostics?.[URI] ?? [])
    .filter((d: any) => d.range.start.line === 1)
    .map((d: any) => {
      const message = reportText(d);
      const from = doc.offsetAt(d.range.start);
      return `${d.severity === 1 ? "error" : "warning"} ${doc.read(from, doc.offsetAt(d.range.end))}: ${message}`;
    })
    .filter((issue: string) => !/: unresolved-name .*"type":"(?:image|video|audio)"/.test(issue));
}

describe("`load` and `play` lines name their transition with `using` (I-2886)", () => {
  test.each([
    "[[load chapter2 using fade]]",
    "[[play intro using fade]]",
    "[[play intro loop mute using fade]]",
  ])("`%s` has no issue", (line) => {
    expect(issuesOn(line)).toEqual([]);
  });

  test.each([
    ["[[load chapter2 with fade]]", "load"],
    ["[[play intro with fade]]", "play"],
  ])("a transition after `with` on `%s` is an error on the `with`", (line, control) => {
    expect(issuesOn(line)).toEqual([
      `error with: ${coded("using-line", { control: control, transition: "fade" })}`,
    ]);
  });

  test.each([
    ["[[load chapter2 with shake]]", "load", "load chapter2"],
    ["[[play intro with shake]]", "play", "play intro"],
  ])("a `with` naming no transition on `%s` is an error on the `with`", (line, control, example) => {
    expect(issuesOn(line).filter((issue) => issue.startsWith("error with:"))).toEqual([
      `error with: ${coded("using-line-form", { control: control, line: example })}`,
    ]);
  });

  test.each([
    ["[[load chapter2 with fade with shake]]", "load"],
    ["[[play intro with fade with shake]]", "play"],
  ])("each of two `with` clauses on `%s` is an error on its `with`", (line, control) => {
    expect(issuesOn(line).filter((issue) => issue.startsWith("error with:"))).toEqual([
      `error with: ${coded("using-line", { control: control, transition: "fade" })}`,
      `error with: ${coded("using-line-form", { control: control, line: control === "load" ? "load chapter2" : "play intro" })}`,
    ]);
  });

  test.each(["[[load chapter2 using fade using screenfade]]", "[[play intro using fade using screenfade]]"])(
    "a second `using` on `%s` is an error on the second `using`",
    (line) => {
      expect(issuesOn(line)).toEqual([
        `error using: ${coded("second-using", { line: "show portrait hero" })}`,
      ]);
    },
  );

  test("a sound line still takes one `with`", () => {
    expect(issuesOn("((play music theme with echo with echo))").filter((issue) => issue.startsWith("error with:"))).toEqual([
      `error with: ${coded("second-with")}`,
    ]);
  });
});
