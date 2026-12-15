import { describe, expect, test } from "vitest";
import { SparkdownCompiler } from "../../src/compiler/classes/SparkdownCompiler";
import { DiagnosticSeverity } from "../../src/compiler/types/SparkDiagnostic";

const URI = "inmemory:///main.sd";

const literalErrors = (text: string): string[] => {
  const compiler = new SparkdownCompiler();
  compiler.configure({
    files: [{ uri: URI, type: "script", name: "main", ext: "sd", text, version: 1, languageId: "sparkdown" }] as never,
  });
  const { program } = compiler.compile({ textDocument: { uri: URI } });
  return (program.diagnostics?.[URI] ?? [])
    .filter((d) => d.severity === DiagnosticSeverity.Error)
    .map((d) => {
      const message = typeof d.message === "string" ? d.message : d.message.value;
      return `${d.range.start.line}:${d.range.start.character}-${d.range.end.line}:${d.range.end.character} ${message}`;
    })
    .filter((line) => /Malformed|integer literals/.test(line));
};

describe("a malformed literal is reported once (#3478)", () => {
  test.each([
    ["an indented define value", "define character.hero with\n  size = 16px\nend\n", ["1:9-1:13 Malformed number"]],
    ["a braced define value", "define style.card { padding = 16px }\n", ["0:30-0:34 Malformed number"]],
    ["each entry of a braced value", "define character.hero with\n  size = {16px, 3em}\nend\n", ["1:10-1:14 Malformed number", "1:16-1:19 Malformed number"]],
    ["a bracket key, which only the validator reports", "define character.hero with\n  [16px] = 2\nend\n", ["1:3-1:7 Malformed number"]],
    ["an interpolation in story text", "scene start\n  Hello {16px} there\nend\n", ["1:9-1:13 Malformed number"]],
    ["an unfinished string", "define character.hero with\n  name = 'abc\nend\n", ["1:9-1:13 Malformed string; did you forget to finish it?"]],
    [
      "a 64-bit integer literal",
      "define character.hero with\n  size = 16i\nend\n",
      ["1:9-1:12 Luau 64-bit integer literals are not supported in Sparkdown"],
    ],
    ["a function body", "function f()\n  return 16px\nend\n", ["1:9-1:13 Malformed number"]],
  ])("%s", (_label, text, expected) => {
    expect(literalErrors(text)).toEqual(expected);
  });
});
