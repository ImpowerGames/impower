import { describe, expect, test } from "vitest";
import { SparkdownCompiler } from "../../src/compiler/SparkdownCompiler";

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
    const { message, range, severity } = diagnostic;
    const { start, end } = range;
    const summary = (typeof message === "string" ? message : message.value).split("\n")[0]!;
    if (!summary.includes("should be followed by")) return [];
    const marked = lines[start.line]!.slice(start.character, end.character);
    return [`${severity} ${start.line}:${start.character}-${end.line}:${end.character} ${marked}: ${summary}`];
  });
}

describe("a clause word with no value is reported on the word (I-4077)", () => {
  test.each([
    ["[[show backdrop bg with]]", "1 4:21-4:25 with: `with` should be followed by the name of an animation"],
    ["[[show backdrop bg with   ]]", "1 4:21-4:25 with: `with` should be followed by the name of an animation"],
    ["[[show backdrop bg using]]", "1 4:21-4:26 using: `using` should be followed by the name of a transition"],
    ["[[show backdrop bg at]]", "1 4:21-4:23 at: `at` should be followed by the name of a framing"],
    ["[[animate backdrop to]]", "1 4:21-4:23 to: `to` should be followed by the name of a framing"],
    ["[[show backdrop bg with shake ease]]", "1 4:32-4:36 ease: `ease` should be followed by the name of an ease"],
    ["[[open menu using]]", "1 4:14-4:19 using: `using` should be followed by the name of a transition"],
    ["[[open menu over]]", "1 4:14-4:18 over: `over` should be followed by a time value"],
    ["[[open menu after]]", "1 4:14-4:19 after: `after` should be followed by a time value"],
    [
      "[[open menu to]]",
      "1 4:14-4:16 to: `to` should be followed by the name of a layout that shows inside `menu`, as `[[open menu to settings]]`",
    ],
    ["((play music theme with))", "1 4:21-4:25 with: `with` should be followed by the name of a modulation"],
    ["((fade music theme to))", "1 4:21-4:23 to: `to` should be followed by a number greater than 0"],
    ["((play music theme over))", "1 4:21-4:25 over: `over` should be followed by a time value"],
  ])("%s", (line, issue) => {
    expect(valueIssuesOn(line)).toEqual([issue]);
  });

  test("a clause word whose value is of the wrong kind is reported on the value", () => {
    expect(valueIssuesOn("[[show backdrop bg over soon]]")).toEqual([
      "1 4:26-4:30 soon: `over` should be followed by a time value",
    ]);
  });
});
