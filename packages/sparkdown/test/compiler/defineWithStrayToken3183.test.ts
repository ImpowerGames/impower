import { describe, expect, test } from "vitest";
import { SparkdownCompiler } from "../../src/compiler/classes/SparkdownCompiler";
import { DiagnosticSeverity } from "../../src/compiler/types/SparkDiagnostic";
import { inPositionOrder } from "./officialSyntax";
import { messageOf } from "./luauSyntaxReadings";

const URI = "inmemory:///main.sd";

function errors(text: string): string[] {
  const compiler = new SparkdownCompiler();
  compiler.configure({
    files: [{ uri: URI, type: "script", name: "main", ext: "sd", text: `${text}scene start\n  Hello.\nend\n`, version: 1, languageId: "sparkdown" }],
  } as never);
  return inPositionOrder(
    (compiler.compile({ textDocument: { uri: URI } } as never).program.diagnostics?.[URI] ?? [])
      .filter((d) => d.severity === DiagnosticSeverity.Error)
      .map((d) => `${d.range.start.line}:${d.range.start.character}-${d.range.end.line}:${d.range.end.character} ${messageOf(d)}`),
  );
}

const METHOD_BODY = "  return 1\n  end\nend\n";

describe("a stray token after a define header's with", () => {
  test("the header-line method without the stray comma compiles cleanly", () => {
    expect(errors(`define Meter with      read()\n${METHOD_BODY}`)).toEqual([]);
  });

  test("a stray comma is named on its own", () => {
    expect(errors(`define Meter with,      read()\n${METHOD_BODY}`)).toEqual([
      "0:17-0:18 Unexpected `,` after `with` in the define header. Remove it.",
      "3:0-3:3 Expected <eof>, got 'end'",
    ]);
  });

  test("a stray semicolon is named on its own", () => {
    expect(errors(`define Meter with ;  read()\n${METHOD_BODY}`)).toEqual([
      "0:18-0:19 Unexpected `;` after `with` in the define header. Remove it.",
      "3:0-3:3 Expected <eof>, got 'end'",
    ]);
  });
});
