import { describe, expect, test, vi } from "vitest";
import { statementsUnit } from "../../src/compiler/lint/statementsUnit";
import { LineIndex } from "../../src/compiler/typecheck/bridge/luauLexUtils";
import { withWrittenDivision } from "../../src/compiler/typecheck/bridge/writtenDivision";
import { AstExprBinary, AstExprConstantNumber, AstExprConstantString, AstStatExpr, BinaryOp, QuoteStyle } from "../../src/compiler/typecheck/luau/Ast";
import { Location, Position } from "../../src/compiler/typecheck/luau/Location";
import { reports, STRICT } from "./typeReports";
import { compileTyped } from "./compiledTypes";
import { compilerOf, lines, MAIN } from "./undeclaredPropertyReports";
import { coded, reportText } from "../reportText";

vi.setConfig({ testTimeout: 60000 });

const inFunction = (...body: string[]) => lines("function f()", ...body.map((line) => `  ${line}`), "end", "scene start", "  & f()", "  Hi.", "end");

const inScene = (...body: string[]) => lines("scene start", ...body.map((line) => `  ${line}`), "end");

const NO_OVERLOAD = "; there is no corresponding overload for __idiv";

const refused = (written: string, sign: string, types: string) => `${written}: Operator '${sign}' could not be applied to operands of types ${types}${NO_OVERLOAD}`;

describe("the type warning for a floor division names the sign the author writes (I-4659)", () => {
  test.each([
    ["in a function", inFunction('local x = "a" \\ 2'), ['"a" \\ 2', "\\", "string and number"]],
    ["in a function, with the other sign", inFunction('local x = "a" // 2'), ['"a" // 2', "//", "string and number"]],
    ["after a comment that holds the other sign", inFunction('local x = "a" --[[ // ]] \\ 2'), ['"a" --[[ // ]] \\ 2', "\\", "string and number"]],
    ["with the other sign, after a comment that holds it", inFunction('local x = "a" --[[ \\ ]] // 2'), ['"a" --[[ \\ ]] // 2', "//", "string and number"]],
    ["over two lines", inFunction('local x = "a" \\', "  2"), ['"a" \\…', "\\", "string and number"]],
    ["on an `&` line", inScene('& local x = "a" \\ 2', "{x}"), ['"a" \\ 2', "\\", "string and number"]],
    ["in a line of text", inScene('You have {"a" \\ 2} left.'), ['"a" \\ 2', "\\", "string and number"]],
  ])("%s", async (_, text, [written, sign, types]) => {
    expect(await reports(STRICT + text)).toEqual([refused(written!, sign!, types!)]);
  });

  test("where the value is given back, its function and its call name the sign too", async () => {
    const found = await reports(STRICT + inFunction('return "a" \\ 2'));
    expect(found.filter((report) => report.includes("could not be applied"))).toHaveLength(3);
    expect(found.join("\n")).not.toContain("'//'");
  });

  test("where one expression holds both signs, each is named for its own operands", async () => {
    expect(await reports(STRICT + inFunction('return ("a" \\ 2) + ("b" // 3)'))).toEqual(
      expect.arrayContaining([refused('"a" \\ 2', "\\", "string and number"), refused('"b" // 3', "//", "string and number")]),
    );
  });

  test("a compound assignment", async () => {
    const [found] = await reports(STRICT + inFunction('local s = "a"', "s \\= 2", "return s"));
    expect(found).toContain("Operator '\\' could not be applied to operands of types string and number");
  });

  test("a string that spells the other sign is left as it is", async () => {
    const [found] = await reports(STRICT + inFunction('local s: "a // b" = "b"', "return s"));
    expect(found).toContain('"a // b"');
  });
});

describe("in a unit whose lines are counted from its first one, as a definition's values are, the sign is read on its own line (I-4659)", () => {
  const span = (line: number, from: number, to: number, toLine = line) => new Location(new Position(line, from), new Position(toLine, to));

  const divided = (left: Location, right: Location) =>
    new AstExprBinary(Location.span(left, right), BinaryOp.FloorDiv, new AstExprConstantString(left, "x", QuoteStyle.QuotedSimple), new AstExprConstantNumber(right, 2));

  const worded = (text: string, divisions: AstExprBinary[], [startLine, start, endLine, end]: [number, number, number, number]) => {
    const unit = statementsUnit("definitionValue", divisions.map((division) => new AstStatExpr(division.location, division)), []);
    const document = { units: [{ unit }], text, lineIndex: () => new LineIndex(text) };
    const range = { start: { line: startLine, column: start }, end: { line: endLine, column: end } };
    return withWrittenDivision(`Operator '//' could not be applied${NO_OVERLOAD}`, unit, range, document, () => [document]);
  };

  test("over two lines", () => {
    const text = lines("", "define hero {", '  a = { "x" \\', "    2 }", "}");
    expect(worded(text, [divided(span(2, 8, 11), span(3, 4, 5))], [0, 8, 1, 5])).toContain("Operator '\\'");
  });

  test("beside a division with the other sign", () => {
    const text = lines("", "define hero {", '  a = { "x" \\ 2, "y" // 2 }', "}");
    const divisions = [divided(span(2, 8, 11), span(2, 14, 15)), divided(span(2, 17, 20), span(2, 24, 25))];
    expect(worded(text, divisions, [0, 8, 0, 15])).toContain("Operator '\\'");
    expect(worded(text, divisions, [0, 17, 0, 25])).toContain("Operator '//'");
  });
});

describe("a parse error at a misplaced `\\` quotes it (I-4659)", () => {
  test.each([
    ["with nothing before it", inFunction("return \\ 2"), "\\"],
    ["after another", inFunction("return 9 \\ \\ 2"), "\\"],
    ["`\\=` where a value is expected", inFunction("local x \\= 2", "return x"), "\\="],
    ["in a line of text", inScene("You have {\\ 2} left."), "\\"],
    ["written twice, as `//` is", inScene("& local x = 7 \\\\ 2", "{x}"), "\\"],
  ])("%s", async (_, text, sign) => {
    expect(await reports(text)).toContain(`severity 1 ${sign}: Expected identifier when parsing expression, got '${sign}'`);
  });
});

test("a line that begins with `\\` and has no value above it is reported as one that begins with `%` (I-4659)", async () => {
  for (const sign of ["\\", "%"]) {
    const text = `${sign} 2`;
    expect(await reports(inFunction(text, "return 1"))).toEqual([`severity 1 ${text}: ${coded("stray-continuation", { text })}`]);
  }
});

describe("a floor division with nothing after its sign is reported on its line (I-4659)", () => {
  test.each([
    ["`\\` on an `&` line", inScene("& local x = 7 \\", "{x}"), 1],
    ["`\\=` on an `&` line", "store n = 7\n" + inScene("& n \\=", "{n}"), 2],
    ["`\\=` on a story line", "store n = 7\n" + inScene("n \\=", "{n}"), 2],
    ["`\\` in a line of text", inScene("You have {7 \\} left."), 1],
  ])("%s", async (_, text, line) => {
    const found = (await compileTyped(compilerOf({ [MAIN]: text }), MAIN)).program.diagnostics?.[MAIN] ?? [];
    expect(found.map(({ severity, range }) => [severity, range.start.line])).toEqual([[1, line]]);
    expect(reportText(found[0]!)).toMatch(/^Expected identifier when parsing expression, got /);
  });
});
