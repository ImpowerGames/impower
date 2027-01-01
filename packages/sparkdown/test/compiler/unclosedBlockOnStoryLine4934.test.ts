import { describe, expect, test } from "vitest";
import { testCompiler } from "../engineUnderTest";
import { coded, reportText } from "../reportText";

function unclosedIn(text: string): string[] {
  const uri = "inmemory:///main.sd";
  const compiler = testCompiler();
  compiler.configure({ files: [{ uri, type: "script", name: "main", ext: "sd", text, version: 1, languageId: "sparkdown" }] });
  const { program } = compiler.compile({ textDocument: { uri } });
  return Object.values(program.diagnostics ?? {})
    .flat()
    .filter((d) => String(d.code).startsWith("unclosed-"))
    .map((d) => `${d.range.start.line}:${d.range.start.character} ${reportText(d)}`);
}

const inScene = (lines: string) => `store s = 0\nscene start\n${lines}  After {s}.\nend\n`;

describe("a block left open on a story line without `&` is not reported on an `&` line", () => {
  test.each([
    ["an `if` header's alternator", "  if cycle | true | false do\n    & s = 5\n  end\n", "2:26", "block", "do"],
    ["an `elseif` header's alternator", "  if s == 1 then\n    One.\n  elseif cycle | true | false do\n    & s = 5\n  end\n", "4:30", "block", "do"],
    ["an `if` in the header's alternator", "  if cycle | true | if s == 1 then s = 2\n  end\n", "2:20", "block", "if"],
    ["a `while` in the header's alternator", "  if cycle | true | while s == 1 do s = 2\n  end\n", "2:20", "loop", "while"],
    ["a `for` in the header's alternator", "  if cycle | true | for i = 1, 2 do s = i\n  end\n", "2:20", "loop", "for"],
    ["an assignment's alternator", "  s = cycle | 1 | do s = 2\n  end\n", "2:18", "block", "do"],
  ])("%s", (_name, lines, at, form, keyword) => {
    const code = form === "loop" ? "unclosed-loop-on-story-line" : "unclosed-block-on-story-line";
    expect(unclosedIn(inScene(lines))).toEqual([`${at} ${coded(code, { keyword })}`]);
  });

  test("a `repeat` in the header's alternator", () => {
    expect(unclosedIn(inScene("  if cycle | true | repeat s = 2\n  end\n"))).toEqual([`2:20 ${coded("unclosed-repeat-loop-on-story-line")}`]);
  });
});

describe("a block left open on an `&` line is reported on that line", () => {
  test.each([
    ["a `do`", "  & do s = 2\n", "2:4", "do"],
    ["a `do` after a `;`", "  & s = 1; do s = 2\n", "2:11", "do"],
    ["an `if` header with a closed `do` in its alternator", "  & if cycle | true | false do s = 5 end then s = 1\n", "2:4", "if"],
    ["an `&` line in a story block", "  if s == 0 then\n    & do s = 2\n  end\n", "3:6", "do"],
  ])("%s", (_name, lines, at, keyword) => {
    expect(unclosedIn(inScene(lines))).toEqual([`${at} ${coded("unclosed-block-on-line", { keyword })}`]);
  });

  test("a `repeat`", () => {
    expect(unclosedIn(inScene("  & repeat s = 2\n"))).toEqual([`2:4 ${coded("unclosed-repeat-loop-on-line")}`]);
  });
});

test.each([
  ["a closed `do` in an assignment's alternator", "  s = cycle | 1 | do s = 2 end end\n"],
  ["a closed `if` header", "  if cycle | true | false end then\n    & s = 5\n  end\n"],
])("%s reports no open block", (_name, lines) => {
  expect(unclosedIn(inScene(lines))).toEqual([]);
});
