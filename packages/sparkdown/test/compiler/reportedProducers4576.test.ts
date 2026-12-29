import { afterEach, describe, expect, test, vi } from "vitest";

const found = vi.hoisted(() => ({ morphIssues: new Map<string, unknown[]>() }));

vi.mock("../../src/compiler/morph/collectMorphDiagnostics", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  collectMorphIssues: () => found.morphIssues,
}));

import { buildSVGAttributeVocabulary } from "../../src/attributes";
import { SparkdownCompiler } from "../../src/compiler/SparkdownCompiler";
import { report, reportUpstream } from "../../src/compiler/diagnostics/defineDiagnostics";
import { DocumentDiagnostics } from "../../src/compiler/typecheck/bridge/unitDiagnostics";
import { DiagnosticSeverity } from "../../src/compiler/types/diagnosticTypes";
import { placeTypeDiagnostics, type TypeCheckRequest } from "../../src/compiler/validators/opaque/typeCheck";
import diagnostics from "../types/scratch.diagnostics";

const URI = "file:///proj/main.sd";
const ART = "file:///proj/assets/mia.svg";
const SVG = '<svg><g data-name="face.happy"/><g data-name="face.sad"/></svg>';
const TEXT = "scene start\n  Hi.\nend\n";

const MORPH_TEXT = `define morph.blink {\n}\n${TEXT}`;

afterEach(() => {
  found.morphIssues = new Map();
});

function compiled(files: object[] = [], text = TEXT) {
  const compiler = new SparkdownCompiler();
  compiler.configure({ files: [{ uri: URI, type: "script", name: "main", ext: "sd", text, version: 1, languageId: "sparkdown" }, ...files] } as never);
  return compiler.compile({ textDocument: { uri: URI } }).program;
}

const noted = () => report(diagnostics["noted-mark"], { name: "hero" });
const NOTE = "`hero` is written here first.";
const NOTED = {
  code: "noted-mark",
  severity: DiagnosticSeverity.Hint,
  message: { kind: "markdown", value: "This mark repeats." },
  data: { values: { name: "hero" } },
};

describe("a report reaches the program from producers that have no table (I-4576)", () => {
  test("a morph issue, with its note on its own place or on the related one", () => {
    const related = { uri: ART };
    found.morphIssues = new Map([
      [
        URI,
        [
          { from: 0, to: 5, report: noted() },
          { from: 6, to: 11, report: noted(), related },
          { from: 14, to: 17, message: "A plain issue.", severity: "error" },
        ],
      ],
    ]);
    const published = compiled([], MORPH_TEXT).diagnostics?.[URI] ?? [];
    expect(published.filter(({ code }) => code === "noted-mark")).toMatchObject([
      { ...NOTED, relatedInformation: [{ location: { uri: URI }, message: NOTE }] },
      { ...NOTED, relatedInformation: [{ location: related, message: NOTE }] },
    ]);
    expect(published.filter(({ code }) => code === "morph")).toMatchObject([{ severity: DiagnosticSeverity.Error, message: { value: "A plain issue." } }]);
  });

  test("an artwork's attribute diagnostic", () => {
    const vocabulary = buildSVGAttributeVocabulary(SVG);
    const attribute_vocabulary = { ...vocabulary, diagnostics: [{ path: "0", group: "face", report: noted() }] };
    const program = compiled([{ uri: ART, type: "image", name: "mia", ext: "svg", data: SVG, attribute_vocabulary }]);
    expect(program.diagnostics?.[ART]).toMatchObject([{ ...NOTED, relatedInformation: [{ location: { uri: ART }, message: NOTE }] }]);
  });

  const request = (text: string) =>
    ({
      documents: [{ uri: URI, text }],
      unresolved: new Map(),
      counted: new Map(),
      definitionCalls: new Map(),
      kindValues: new Map(),
      given: new Map(),
      assignedGlobals: new Set(),
      keywordLines: new Map(),
    }) as unknown as TypeCheckRequest;

  test("a type-check diagnostic", () => {
    const at = { start: { line: 1, character: 2 }, end: { line: 1, character: 4 } };
    const placed = placeTypeDiagnostics(request(TEXT), [{ uri: URI, version: 1, diagnostics: [{ ...at, report: noted() }, { ...at, code: "TypeMismatch", message: "A plain one." }] }]);
    expect(placed[URI]).toMatchObject([
      { ...NOTED, range: at, relatedInformation: [{ location: { uri: URI, range: at }, message: NOTE }] },
      { code: "TypeMismatch", severity: DiagnosticSeverity.Warning, message: "A plain one." },
    ]);
  });

  test("a type error keeps the wording its unit gives it, whichever form either has", () => {
    const at = { begin: { line: 0, column: 0 }, end: { line: 0, column: 4 } };
    const wordedAs = (authored: unknown, error: object) => {
      const published = new DocumentDiagnostics();
      published.add({ kind: "definitionValue", lines: [4], messages: new Map([["0:0", authored]]) } as never, { ...at, ...error } as never);
      return published.diagnostics[0]!;
    };
    const upstream = { report: reportUpstream("TypeMismatch", "warning", "Luau's wording") };
    const plain = { code: "TypeMismatch", message: "Luau's wording" };
    for (const error of [upstream, plain]) {
      expect(wordedAs("Sparkdown's wording", error)).toMatchObject({ code: "TypeMismatch", message: "Sparkdown's wording" });
      expect(wordedAs(noted(), error).report).toMatchObject({ code: "noted-mark" });
      expect(wordedAs(undefined, error)).toMatchObject(error === plain ? plain : { report: { message: { value: "Luau's wording" } } });
    }
  });
});
