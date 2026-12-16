import { describe, expect, test } from "vitest";
import { SparkdownCompiler } from "../../src/compiler/classes/SparkdownCompiler";
import { DiagnosticSeverity } from "../../src/compiler/types/SparkDiagnostic";

const URI = "inmemory:///main.sd";

const HINT = "Expected a field here: `key = value`, `key { … }` or `(key) { … }`.";

const errors = (text: string): string[] => {
  const compiler = new SparkdownCompiler();
  compiler.configure({
    files: [{ uri: URI, type: "script", name: "main", ext: "sd", text: `${text}scene start\nend\n`, version: 1, languageId: "sparkdown" }] as never,
  });
  const { program } = compiler.compile({ textDocument: { uri: URI } });
  return (program.diagnostics?.[URI] ?? [])
    .filter((d) => d.severity === DiagnosticSeverity.Error)
    .map((d) => {
      const message = typeof d.message === "string" ? d.message : d.message.value;
      return `${d.range.start.line}:${d.range.start.character}-${d.range.end.line}:${d.range.end.character} ${message}`;
    });
};

describe("a bare rule key in a nested define body reports the field hint (#3573)", () => {
  test.each([
    [
      "alone in a nested rule body",
      'define style.panel {\n  (@pressed) {\n    @hovered { color = "red" }\n  }\n}\n',
      [`2:4-2:30 ${HINT}`],
    ],
    [
      "after a field in a nested rule body",
      'define style.panel {\n  (@pressed) {\n    color = "blue"\n    @hovered { color = "red" }\n  }\n}\n',
      [`3:4-3:30 ${HINT}`],
    ],
    [
      "with its fields on the following lines",
      'define style.panel {\n  (@pressed) {\n    @hovered {\n      color = "red"\n    }\n  }\n}\n',
      [`2:4-4:5 ${HINT}`],
    ],
    [
      "at the top of the define body",
      'define style.panel {\n  color = "blue"\n  @hovered { color = "red" }\n}\n',
      [`2:2-2:28 ${HINT}`],
    ],
  ])("%s", (_label, text, expected) => {
    expect(errors(text)).toEqual(expected);
  });

  test("a parenthesised nested rule key has no errors", () => {
    expect(errors('define style.panel {\n  (@pressed) {\n    (@hovered) { color = "red" }\n  }\n}\n')).toEqual([]);
  });

  test("an attributed function value in a nested body is not read as a rule key", () => {
    expect(errors("define config.panel {\n  handlers {\n    @native function() return {} end\n  }\n}\n")).not.toContainEqual(
      expect.stringContaining(HINT),
    );
  });
});
