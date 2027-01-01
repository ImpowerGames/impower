import { RangeSet, RangeValue } from "@codemirror/state";
import { describe, expect, test } from "vitest";
import { inPlainText, isSameReport, lineNumber, mapReportedLines, report, reportUpstream } from "../../src/compiler/diagnostics/defineDiagnostics";
import { fastTierDiagnostics, ruleDiagnostic } from "../../src/compiler/diagnostics/fastTierDiagnostics";
import { statementDiagnostics } from "../../src/compiler/diagnostics/loweringDiagnostics";
import { reconcileDiagnostics } from "../../src/compiler/diagnostics/reconcileDiagnostics";
import { ruleMark } from "../../src/compiler/documents/annotators/ValidationAnnotator";
import { DocumentDiagnostics } from "../../src/compiler/typecheck/bridge/unitDiagnostics";
import { DiagnosticSeverity, type InkDiagnostic, type Outcome, type SparkDiagnostic, type ValidationMark } from "../../src/compiler/types/diagnosticTypes";
import { validationDiagnostic } from "../../src/compiler/validators/syntax/validationOutcome";
import { makeDiagnosticHandler, reportStoryError } from "../../src/compiler/story/storyDiagnostics";
import { ErrorType } from "../../src/compiler/types/Error";
import type { SparkProgram } from "../../src/compiler/types/programTypes";
import { morphEditorDiagnostics } from "../../src/morph/diagnostics";
import diagnostics from "../types/scratch.diagnostics";

const URI = "file:///proj/main.sd";
const range = (line: number, from: number, to: number) => ({ start: { line, character: from }, end: { line, character: to } });

const unknown = () => report(diagnostics["unknown-mark"], { mark: "shwo", marks: ["show", "hide", "play"] });
const UNKNOWN = {
  code: "unknown-mark",
  severity: DiagnosticSeverity.Warning,
  message: { kind: "markdown", value: "Unknown mark `shwo`. The marks here are `show`, `hide` or `play`." },
  data: { values: { mark: "shwo", marks: ["show", "hide", "play"] } },
};

const unclosedAt = (line: number) => report(diagnostics["unclosed-mark"], { line_first: lineNumber(line) });
const UNCLOSED_AT = (line: number) => ({
  code: "unclosed-mark",
  message: { kind: "markdown", value: `The mark on line ${line} is \`{ … }\` and stays open.` },
  data: { values: { line_first: line } },
});

class Mark extends RangeValue {
  constructor(readonly type: ValidationMark) {
    super();
  }
}

const upstreamAt = (line: number) => reportUpstream("SyntaxError", "error", `Expected 'end' (to close 'function' at line ${line}), got <eof>`);

describe("report fills an entry's blanks (I-4576)", () => {
  test("a list reads as its names in backticks with `or` before the last", () => {
    const listed = (marks: string[]) => report(diagnostics["unknown-mark"], { mark: "x", marks }).message.value.replace("Unknown mark `x`. The marks here are ", "");
    expect([["show"], ["show", "hide"], ["show", "hide", "play"]].map(listed)).toEqual(["`show`.", "`show` or `hide`.", "`show`, `hide` or `play`."]);
  });

  test("a value is not read as a replacement pattern or as another blank", () => {
    const { message, values } = report(diagnostics["unknown-mark"], { mark: "$&{{marks}}$1", marks: ["show"] });
    expect(message.value).toBe("Unknown mark `$&{{marks}}$1`. The marks here are `show`.");
    expect(values).toEqual({ mark: "$&{{marks}}$1", marks: ["show"] });
  });

  test("an example is a line under the text, a note stays apart, and both take their blanks", () => {
    expect(report(diagnostics["example-mark"], { name: "hero" })).toMatchObject({
      code: "example-mark",
      severity: "information",
      message: { value: "This mark does nothing.\n> e.g. `[[show hero]]`" },
    });
    expect(report(diagnostics["noted-mark"], { name: "hero" })).toMatchObject({ message: { value: "This mark repeats." }, note: "`hero` is written here first." });
  });

  test("a line keeps its number as the value, and moving it renders the text again", () => {
    const reported = unclosedAt(3);
    expect(reported.values).toEqual({ line_first: 3 });
    const moved = mapReportedLines(mapReportedLines(reported, (line) => line + 4), (line) => line + 1);
    expect(moved.values).toEqual({ line_first: 8 });
    expect(moved.message).toEqual(UNCLOSED_AT(8).message);
  });

  test("a report without a line is itself after a move, and an upstream text moves the line it names", () => {
    const reported = unknown();
    expect(mapReportedLines(reported, (line) => line + 4)).toBe(reported);
    expect(mapReportedLines(upstreamAt(3), (line) => line + 4)).toEqual(upstreamAt(7));
  });
});

describe("each reporting type publishes a report's code, text and values (I-4576)", () => {
  const settled = (outcome: Outcome) => reconcileDiagnostics({}, [{ uri: URI, range: range(1, 0, 4), validator: "references", outcome }]).diagnostics[URI]![0]!;

  test("an outcome, with its own data beside the values", () => {
    const outcome = validationDiagnostic(unknown(), 0, 4);
    expect(settled(outcome)).toMatchObject(UNKNOWN);
    expect(settled({ ...outcome, data: { expect: "shwo" } } as Outcome).data).toEqual({ expect: "shwo", values: UNKNOWN.data.values });
    expect(settled(validationDiagnostic(report(diagnostics["stray-mark"]), 0, 4))).not.toHaveProperty("data");
  });

  test("an outcome's note stands on its related place", () => {
    const outcome = validationDiagnostic(report(diagnostics["noted-mark"], { name: "hero" }), 0, 4);
    const other = { uri: "file:///proj/other.sd", range: range(7, 0, 2) };
    expect(settled(outcome)).toMatchObject({ severity: DiagnosticSeverity.Hint, relatedInformation: [{ location: { uri: URI }, message: "`hero` is written here first." }] });
    expect(settled({ ...outcome, relatedInformation: [{ location: other }] } as Outcome).relatedInformation).toEqual([{ location: other, message: "`hero` is written here first." }]);
  });

  test("a rule's mark, whose line follows the mark", () => {
    const mark = ruleMark("marks", validationDiagnostic(unclosedAt(2), 0, 4) as Extract<Outcome, { kind: "diagnostic" }>);
    expect(ruleDiagnostic(URI, range(5, 0, 4), "validation", mark.rule!)).toMatchObject(UNCLOSED_AT(2));
    expect(ruleDiagnostic(URI, range(5, 0, 4), "validation", { ...mark.rule!, messageLinesAbove: 1 })).toMatchObject(UNCLOSED_AT(6));
  });

  test("a mark without a rule", () => {
    const at = { getLineText: () => "", range: () => range(1, 0, 4), offsetAt: () => 0, read: () => "" };
    const marks = RangeSet.of([new Mark({ report: unknown() }).range(0, 4)]);
    expect(fastTierDiagnostics(URI, at as never, marks, {}).diagnostics).toMatchObject([UNKNOWN]);
  });

  test("a lowering diagnostic, whose line is counted from its statement", () => {
    const document = { getText: () => "", positionAt: () => ({ line: 0, character: 0 }), lineAt: () => 10 };
    const source = { startLineNumber: 1, startCharacterNumber: 1, endLineNumber: 1, endCharacterNumber: 4 } as InkDiagnostic["source"];
    const found = statementDiagnostics(URI, document, 0, { diagnostics: [{ report: unknown(), source }, { report: unclosedAt(2), source, messageLinesInChunk: true }] }, false);
    expect(found).toMatchObject([UNKNOWN, UNCLOSED_AT(12)]);
  });

  test("a Luau syntax error", () => {
    const [found] = fastTierDiagnostics(URI, {} as never, RangeSet.empty as RangeSet<Mark>, { luauSyntax: [{ ...range(1, 0, 4), report: upstreamAt(3) }] }).diagnostics;
    expect(found).toMatchObject({ code: "SyntaxError", severity: DiagnosticSeverity.Error, message: upstreamAt(3).message });
    expect(found).not.toHaveProperty("data");
    const noted = { ...range(1, 0, 4), report: report(diagnostics["noted-mark"], { name: "hero" }) };
    expect(fastTierDiagnostics(URI, {} as never, RangeSet.empty as RangeSet<Mark>, { luauSyntax: [noted] }).diagnostics[0]!.relatedInformation).toMatchObject([
      { location: { uri: URI }, message: "`hero` is written here first." },
    ]);
  });

  test("a type-check diagnostic, whose line is the document's", () => {
    const published = new DocumentDiagnostics();
    const unit = { kind: "file", lines: [20, 21, 22] } as never;
    published.add(unit, { begin: { line: 0, column: 0 }, end: { line: 0, column: 4 }, report: unclosedAt(2) });
    expect(published.diagnostics[0]!.report).toMatchObject({ code: "unclosed-mark", values: { line_first: 22 } });
  });

  test("a baking diagnostic, before and after it crosses to another thread", () => {
    const baked = { morphs: ["blink"], path: "eyes", report: unknown() };
    for (const diagnostic of [baked, structuredClone({ ...baked, report: { ...baked.report } })]) {
      const [shown] = [...morphEditorDiagnostics([{ variant: "hero", uri: "file:///proj/hero.svg", diagnostics: [diagnostic] }]).values()].flat();
      expect(shown).toMatchObject({ code: "unknown-mark", severity: 2, message: `Morph \`blink\` on \`hero\`: ${UNKNOWN.message.value}`, data: UNKNOWN.data });
    }
    const uri = "file:///proj/hero.svg";
    const [noted] = [...morphEditorDiagnostics([{ variant: "hero", uri, diagnostics: [{ morphs: ["blink"], report: report(diagnostics["noted-mark"], { name: "hero" }) }] }]).values()].flat();
    expect(noted!.relatedInformation).toMatchObject([{ location: { uri }, message: "`hero` is written here first." }]);
  });
});

test("plain text keeps the code and severity its producer gives it", () => {
  const [found] = reconcileDiagnostics({}, [
    { uri: URI, range: range(1, 0, 4), validator: "references", outcome: { kind: "diagnostic", from: 0, to: 4, code: "worn-mark", severity: DiagnosticSeverity.Error, message: "Unknown mark" } as unknown as Outcome },
  ]).diagnostics[URI]! as SparkDiagnostic[];
  expect(found).toMatchObject({ code: "worn-mark", severity: DiagnosticSeverity.Error, message: "Unknown mark" });
  expect(found).not.toHaveProperty("data");
});

describe("a report published as a plain string (I-4582)", () => {
  const plain = inPlainText(reportUpstream("SyntaxError", "error", "Expected 'end' (to close 'do' at line 3), got `x`"));

  test("keeps its marks as written, and stays plain when its line moves", () => {
    const luauSyntax = [{ ...range(1, 0, 4), report: mapReportedLines(plain, (n) => n + 10) }];
    const [found] = fastTierDiagnostics(URI, {} as never, RangeSet.empty as RangeSet<Mark>, { luauSyntax }).diagnostics;
    expect(found).toMatchObject({ code: "SyntaxError", message: "Expected 'end' (to close 'do' at line 13), got `x`" });
  });

  test("takes the values of an entry, whose line stays the script's", () => {
    const moved = mapReportedLines(inPlainText(unclosedAt(2)), (n) => n + 10);
    expect(moved).toMatchObject({ code: "unclosed-mark", plain: true, message: { kind: "plaintext" }, values: { line_first: 12 } });
  });
});

test("two of ink's sentences without a code are told apart by their words", () => {
  const found: SparkDiagnostic[] = [];
  const program = { uri: URI, diagnostics: { [URI]: found } } as unknown as SparkProgram;
  const onError = reportStoryError(makeDiagnosticHandler(URI, program));
  onError("target not found: `a`", ErrorType.Error, null);
  onError("target not found: `b`", ErrorType.Warning, null);
  expect(program.diagnostics![URI]).toMatchObject([
    { severity: DiagnosticSeverity.Error, message: { value: "target not found: `a`" } },
    { severity: DiagnosticSeverity.Warning, message: { value: "target not found: `b`" } },
  ]);
  for (const diagnostic of program.diagnostics![URI]!) expect(diagnostic).not.toHaveProperty("code");
  const [a, b] = ["a", "b"].map((name) => reportUpstream(undefined, "error", `target not found: \`${name}\``));
  expect(isSameReport(a, a!)).toBe(true);
  expect(isSameReport(a, b!)).toBe(false);
});
