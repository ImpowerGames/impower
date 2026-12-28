import { describe, expect, test } from "vitest";
import { SparkdownCompiler } from "../../src/compiler/SparkdownCompiler";
import { coded, reportText } from "../reportText";

const URI = "inmemory:///main.sd";

const LAYOUT = 'layout menu {\n  text "x"\n}\n';

function valueIssuesOn(line: string): string[] {
  const text = `${LAYOUT}scene start\n  ${line}\nend\n`;
  const lines = text.split("\n");
  const compiler = new SparkdownCompiler();
  compiler.configure({
    files: [{ uri: URI, type: "script", name: "main", ext: "sd", text, version: 1, languageId: "sparkdown" }],
  });
  const { program } = compiler.compile({ textDocument: { uri: URI } });
  return (program.diagnostics?.[URI] ?? []).flatMap((diagnostic) => {
    const { code, data, message, range, severity } = diagnostic;
    const { start, end } = range;
    const summary = reportText({ code, message, data });
    if (!/^missing-(?:\w+-name|clause-time|fade-level|inner-layout)\b/.test(summary)) return [];
    const marked = lines[start.line]!.slice(start.character, end.character);
    return [`${severity} ${start.line}:${start.character}-${end.line}:${end.character} ${marked}: ${summary}`];
  });
}

describe("a clause word with no value is reported on the word (I-4077)", () => {
  test.each([
    ["[[show backdrop bg with]]", `1 4:21-4:25 with: ${coded("missing-animation-name")}`],
    ["[[show backdrop bg with   ]]", `1 4:21-4:25 with: ${coded("missing-animation-name")}`],
    ["[[show backdrop bg using]]", `1 4:21-4:26 using: ${coded("missing-transition-name")}`],
    ["[[show backdrop bg at]]", `1 4:21-4:23 at: ${coded("missing-framing-name", { clause: "at" })}`],
    ["[[animate backdrop to]]", `1 4:21-4:23 to: ${coded("missing-framing-name", { clause: "to" })}`],
    ["[[show backdrop bg with shake ease]]", `1 4:32-4:36 ease: ${coded("missing-ease-name")}`],
    ["[[open menu using]]", `1 4:14-4:19 using: ${coded("missing-transition-name")}`],
    ["[[open menu over]]", `1 4:14-4:18 over: ${coded("missing-clause-time", { clause: "over" })}`],
    ["[[open menu after]]", `1 4:14-4:19 after: ${coded("missing-clause-time", { clause: "after" })}`],
    [
      "[[open menu to]]",
      `1 4:14-4:16 to: ${coded("missing-inner-layout", { layout: "menu", line: "open menu to settings" })}`,
    ],
    ["((play music theme with))", `1 4:21-4:25 with: ${coded("missing-modulation-name")}`],
    ["((fade music theme to))", `1 4:21-4:23 to: ${coded("missing-fade-level")}`],
    ["((play music theme over))", `1 4:21-4:25 over: ${coded("missing-clause-time", { clause: "over" })}`],
  ])("%s", (line, issue) => {
    expect(valueIssuesOn(line)).toEqual([issue]);
  });

  test("a clause word whose value is of the wrong kind is reported on the value", () => {
    expect(valueIssuesOn("[[show backdrop bg over soon]]")).toEqual([
      `1 4:26-4:30 soon: ${coded("missing-clause-time", { clause: "over" })}`,
    ]);
  });
});
