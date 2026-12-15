import { describe, expect, test } from "vitest";
import { DiagnosticSeverity, type Range, type SparkDiagnostic } from "../../src/compiler/types/SparkDiagnostic";
import type { PlacedOutcome } from "../../src/compiler/classes/ProjectValidationRunner";
import type { SparkdownDocument } from "../../src/compiler/classes/SparkdownDocument";
import { FAST_TIER_ORIGIN } from "../../src/compiler/types/DiagnosticOrigin";
import { relateFastTier, type FastTierDiagnostics, type FastTierRelation } from "../../src/compiler/utils/fastTierDiagnostics";
import { reconcileDiagnostics } from "../../src/compiler/utils/reconcileDiagnostics";

const range = (from: number, to: number, line = 0): Range => ({ start: { line, character: from }, end: { line, character: to } });

const diagnostic = (code: string, at: Range): SparkDiagnostic => ({
  range: at,
  code,
  severity: DiagnosticSeverity.Error,
  message: code,
  source: "sparkdown",
});

const fast = (...rules: [SparkDiagnostic, FastTierRelation?][]): FastTierDiagnostics => ({
  diagnostics: rules.map(([d]) => d),
  relations: new Map(rules.flatMap(([d, relation]) => (relation ? [[d, relation] as const] : []))),
  luauSyntax: [],
});

describe("the language server relates its fast-tier rule diagnostics to the project's (I-3392)", () => {
  test("supersedes marks each project diagnostic with a listed code that starts where the rule's does", () => {
    const local = diagnostic("declaration-placement", range(0, 13));
    const same = diagnostic("top-level-statement", range(0, 20));
    const overlapping = diagnostic("top-level-statement", range(6, 20));
    const touching = diagnostic("top-level-statement", range(13, 20));
    const apart = diagnostic("top-level-statement", range(0, 5, 2));
    const unlisted = diagnostic("unknown-name", range(0, 11));
    const related = relateFastTier(fast([local, { supersedes: ["top-level-statement"] }]), [same, overlapping, touching, apart, unlisted]);
    expect([...related.superseded]).toEqual([same]);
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

describe("suppressedBy yields to every Luau syntax error the fast tier found, including one it holds back (I-3392)", () => {
  const URI = "file:///main.sd";
  const document = { offsetAt: () => 0, read: () => "" } as unknown as SparkdownDocument;
  const fastTierDiagnostic = (code: string, at: Range): SparkDiagnostic => ({ ...diagnostic(code, at), origin: FAST_TIER_ORIGIN });

  const withHeldSyntaxError = (rule: SparkDiagnostic, at: Range): FastTierDiagnostics => {
    const held = fastTierDiagnostic("SyntaxError", at);
    return { ...fast([rule, { suppressedBy: ["SyntaxError"] }]), luauSyntax: [{ diagnostic: held, replacing: false, ofString: false, held: true }] };
  };

  test("in the language server's merge", () => {
    const rule = fastTierDiagnostic("store-syntax", range(4, 8));
    const apart = fastTierDiagnostic("store-syntax", range(4, 8, 2));
    expect([...relateFastTier(withHeldSyntaxError(rule, range(0, 12)), []).yielded]).toEqual([rule]);
    expect([...relateFastTier(withHeldSyntaxError(apart, range(0, 12)), []).yielded]).toEqual([]);
  });

  test("in the compile's reconciliation, for a fast-tier rule diagnostic and for a validator outcome", () => {
    const rule = fastTierDiagnostic("store-syntax", range(4, 8));
    const outcome: PlacedOutcome = {
      uri: URI,
      range: range(2, 6),
      validator: "references",
      outcome: { kind: "diagnostic", from: 0, to: 0, code: "store-value", severity: DiagnosticSeverity.Warning, message: "store-value", suppressedBy: ["SyntaxError"] },
    };
    const reconcile = (at: Range) =>
      reconcileDiagnostics({ [URI]: [rule] }, [outcome], { fastTier: new Map([[URI, withHeldSyntaxError(rule, at)]]), document: () => document });
    expect(reconcile(range(0, 12)).diagnostics[URI]).toEqual([]);
    expect(reconcile(range(0, 12, 4)).diagnostics[URI]!.map((d) => d.code)).toEqual(["store-syntax", "store-value"]);
  });
});
