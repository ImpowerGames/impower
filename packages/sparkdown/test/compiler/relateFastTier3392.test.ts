import { describe, expect, test } from "vitest";
import { DiagnosticSeverity, type Range, type SparkDiagnostic } from "../../src/compiler/types/SparkDiagnostic";
import { relateFastTier, type FastTierRelation, type RuleDiagnostics } from "../../src/compiler/utils/fastTierDiagnostics";

const range = (from: number, to: number, line = 0): Range => ({ start: { line, character: from }, end: { line, character: to } });

const diagnostic = (code: string, at: Range): SparkDiagnostic => ({
  range: at,
  code,
  severity: DiagnosticSeverity.Error,
  message: code,
  source: "sparkdown",
});

const fast = (...rules: [SparkDiagnostic, FastTierRelation?][]): RuleDiagnostics => ({
  diagnostics: rules.map(([d]) => d),
  relations: new Map(rules.flatMap(([d, relation]) => (relation ? [[d, relation] as const] : []))),
});

describe("the language server relates its fast-tier rule diagnostics to the project's (I-3392)", () => {
  test("supersedes marks each project diagnostic with a listed code whose range meets the rule's", () => {
    const local = diagnostic("declaration-placement", range(0, 13));
    const meeting = diagnostic("top-level-statement", range(6, 11));
    const apart = diagnostic("top-level-statement", range(0, 5, 2));
    const unlisted = diagnostic("unknown-name", range(6, 11));
    const related = relateFastTier(fast([local, { supersedes: ["top-level-statement"] }]), [meeting, apart, unlisted]);
    expect([...related.superseded]).toEqual([meeting]);
    expect([...related.yielded]).toEqual([]);
  });

  test("suppressedBy yields the rule's diagnostic when a project or fast-tier diagnostic with a listed code covers it", () => {
    const covered = diagnostic("store-syntax", range(4, 8));
    const loose = diagnostic("store-syntax", range(4, 8, 3));
    const fromProject = diagnostic("SyntaxError", range(0, 12));
    const fromFastTier = diagnostic("SyntaxError", range(0, 12, 3));
    const partial = diagnostic("SyntaxError", range(6, 12, 5));
    const outside = diagnostic("store-syntax", range(4, 8, 5));
    const related = relateFastTier(
      fast([covered, { suppressedBy: ["SyntaxError"] }], [loose, { suppressedBy: ["SyntaxError"] }], [fromFastTier], [outside, { suppressedBy: ["SyntaxError"] }]),
      [fromProject, partial],
    );
    expect([...related.yielded]).toEqual([covered, loose]);
    expect([...related.superseded]).toEqual([]);
  });

  test("a diagnostic does not suppress itself, and a rule diagnostic without a relation changes nothing", () => {
    const self = diagnostic("SyntaxError", range(0, 4));
    const plain = diagnostic("top-level-statement", range(0, 4));
    const related = relateFastTier(fast([self, { suppressedBy: ["SyntaxError"] }], [plain]), [diagnostic("top-level-statement", range(0, 4))]);
    expect(related.yielded.size).toBe(0);
    expect(related.superseded.size).toBe(0);
  });
});
