import { RangeSet } from "@codemirror/state";
import { describe, expect, test } from "vitest";
import { FastTier } from "../../src/compiler/documents/FastTier";
import { DiagnosticSeverity, type Range, type SparkDiagnostic } from "../../src/compiler/types/diagnosticTypes";
import type { PlacedOutcome } from "../../src/compiler/validators/ProjectValidationRunner";
import type { SparkdownDocument } from "../../src/compiler/documents/SparkdownDocument";
import { FAST_TIER_ORIGIN } from "../../src/compiler/types/diagnosticTypes";
import { fastTierDiagnostics, relateFastTier, type FastTierDiagnostics, type FastTierRelation } from "../../src/compiler/diagnostics/fastTierDiagnostics";
import { reconcileDiagnostics } from "../../src/compiler/diagnostics/reconcileDiagnostics";
import { luauSyntaxDiagnostics } from "../../src/compiler/typecheck/bridge/luauSyntaxDiagnostics";
import { reportUpstream } from "../../src/compiler/diagnostics/defineDiagnostics";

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
    const local = diagnostic("local-outside-flow", range(0, 13));
    const same = diagnostic("top-level-statement", range(0, 20));
    const overlapping = diagnostic("top-level-statement", range(6, 20));
    const touching = diagnostic("top-level-statement", range(13, 20));
    const apart = diagnostic("top-level-statement", range(0, 5, 2));
    const unlisted = diagnostic("unknown-name", range(0, 11));
    const related = relateFastTier(fast([local, { supersedes: ["top-level-statement"] }]), [same, overlapping, touching, apart, unlisted]);
    expect([...related.superseded]).toEqual([same]);
    expect([...related.yielded]).toEqual([]);
  });

  test("suppressedBy yields the rule's diagnostic when a project diagnostic with a listed code covers it", () => {
    const covered = diagnostic("store-syntax", range(4, 8));
    const fromProject = diagnostic("SyntaxError", range(0, 12));
    const partial = diagnostic("SyntaxError", range(6, 12, 5));
    const outside = diagnostic("store-syntax", range(4, 8, 5));
    const related = relateFastTier(
      fast([covered, { suppressedBy: ["SyntaxError"] }], [outside, { suppressedBy: ["SyntaxError"] }]),
      [fromProject, partial],
    );
    expect([...related.yielded]).toEqual([covered]);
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

describe("the relations among one script's fast-tier diagnostics are settled by one function (#3402)", () => {
  const URI = "file:///main.sd";
  const settled = (text: string, rules: FastTierDiagnostics, lowering: SparkDiagnostic[] = [], lints: SparkDiagnostic[] = []) => {
    const { documents } = new FastTier();
    documents.add({ textDocument: { uri: URI, languageId: "sparkdown", version: 1, text } });
    const doc = documents.get(URI)!;
    const tree = documents.tree(URI);
    const luauSyntax = tree ? luauSyntaxDiagnostics(URI, tree, doc.read(0, doc.length)) : undefined;
    return fastTierDiagnostics(URI, doc, RangeSet.empty, { luauSyntax, rules, lowering, lints });
  };
  const PLAIN = "scene start\n  One line here.\n  Two lines here.\nend\n";

  test("a rule's diagnostic yields to a lowering diagnostic or another rule's that covers it, and stays with none", () => {
    const toLowering = diagnostic("store-syntax", range(4, 8));
    const toRule = diagnostic("store-syntax", range(4, 8, 1));
    const alone = diagnostic("store-syntax", range(4, 8, 2));
    const lowering = diagnostic("bare-value", range(0, 11));
    const rule = diagnostic("unclosed-loop", range(0, 12, 1));
    const yielding = { suppressedBy: ["bare-value", "unclosed-loop"] };
    const found = settled(PLAIN, fast([toLowering, yielding], [toRule, yielding], [alone, yielding], [rule]), [lowering]);
    expect(found.diagnostics).toEqual([lowering, alone, rule]);
  });

  test("a rule's diagnostic supersedes a lowering diagnostic with a listed code that starts where it does", () => {
    const local = diagnostic("local-outside-flow", range(0, 5));
    const statement = diagnostic("top-level-statement", range(0, 11));
    const elsewhere = diagnostic("top-level-statement", range(0, 6, 1));
    expect(settled(PLAIN, fast([local, { supersedes: ["top-level-statement"] }]), [statement, elsewhere]).diagnostics).toEqual([elsewhere, local]);
  });

  test("two of Luau's diagnostics with one range and message are reported once, and those with another range or message are kept", () => {
    const named = (code: string, message: string, at: Range) => ({ ...diagnostic(code, at), message });
    const mark = named("unexpected-end", "Malformed string", range(0, 5));
    const copy = named("SyntaxError", "Malformed string", range(0, 5));
    const moved = named("SyntaxError", "Malformed string", range(0, 6));
    const other = named("SyntaxError", "Unexpected word", range(0, 5));
    const lint = named("LocalUnused", "Unused", range(2, 5, 1));
    expect(settled(PLAIN, fast([mark]), [copy, moved, other], [lint, { ...lint }]).diagnostics).toEqual([moved, other, mark, lint]);
  });

  test("two diagnostics from a table are one report by their code and values, whatever their text", () => {
    const said = (code: string, mark: string, message: string) => ({ ...diagnostic(code, range(0, 5)), message, data: { values: { mark } } });
    const first = said("unknown-mark", "shwo", "Unknown mark");
    const reworded = said("unknown-mark", "shwo", "No such mark");
    const otherValue = said("unknown-mark", "hdie", "Unknown mark");
    const otherCode = said("stray-mark", "shwo", "Unknown mark");
    expect(settled(PLAIN, fast([first]), [reworded, otherValue, otherCode]).diagnostics).toEqual([otherValue, otherCode, first]);
  });

  test("a rule's diagnostic yields to a Luau syntax error a lowering error holds back, and the syntax error is not reported", () => {
    const BROKEN = "function f(t)\n  store x = 1 +\nend\n";
    const [read] = settled(BROKEN, fast()).luauSyntax;
    expect(read).toMatchObject({ held: false, diagnostic: { code: "SyntaxError", range: range(0, 3, 2) } });
    const lowering = diagnostic("bare-value", { start: { line: 1, character: 2 }, end: { line: 2, character: 3 } });
    const rule = diagnostic("store-syntax", range(0, 3, 2));
    const found = settled(BROKEN, fast([rule, { suppressedBy: ["SyntaxError"] }]), [lowering]);
    expect(found.luauSyntax.map(({ held }) => held)).toEqual([true]);
    expect(found.diagnostics).toEqual([lowering]);
  });

  test("a lowering error with a Luau syntax error's message is replaced by it", () => {
    const BROKEN = "function f(t)\n  store x = 1 +\nend\n";
    const [read] = settled(BROKEN, fast()).luauSyntax;
    const lowering = { ...diagnostic("SyntaxError", range(2, 15, 1)), message: read!.diagnostic.message };
    const found = settled(BROKEN, fast(), [lowering]);
    expect(found.diagnostics).toEqual([read!.diagnostic]);
  });

  test("a rule's diagnostic a Luau syntax error replaced suppresses and supersedes nothing, and a lowering error it replaced still suppresses", () => {
    const BROKEN = "function f(t)\n  store x = 1 +\nend\n";
    const [read] = settled(BROKEN, fast()).luauSyntax;
    const copy = { ...diagnostic("SyntaxError", range(2, 15, 1)), message: read!.diagnostic.message };
    const yielding = diagnostic("store-syntax", range(4, 8, 1));
    const statement = diagnostic("top-level-statement", range(2, 10, 1));
    const ofRule = fast([copy, { supersedes: ["top-level-statement"] }], [yielding, { suppressedBy: ["SyntaxError"] }]);
    expect(settled(BROKEN, ofRule, [statement]).diagnostics).toEqual([statement, yielding, read!.diagnostic]);
    expect(settled(BROKEN, fast([yielding, { suppressedBy: ["SyntaxError"] }]), [copy]).diagnostics).toEqual([read!.diagnostic]);
  });

  test("a rule's diagnostic that yielded in its own script supersedes no project diagnostic, as in the compile", () => {
    const rule: SparkDiagnostic = { ...diagnostic("local-outside-flow", range(2, 5, 1)), origin: FAST_TIER_ORIGIN };
    const lowering: SparkDiagnostic = { ...diagnostic("bare-value", range(0, 6, 1)), origin: FAST_TIER_ORIGIN };
    const project: SparkDiagnostic = { ...diagnostic("unknown-name", range(2, 5, 1)), origin: "references" };
    const found = settled(PLAIN, fast([rule, { suppressedBy: ["bare-value"], supersedes: ["unknown-name"] }]), [lowering]);
    expect(found.diagnostics).toEqual([lowering]);
    expect(relateFastTier(found, [project]).superseded.size).toBe(0);
    const document = { offsetAt: () => 0, read: () => "" } as unknown as SparkdownDocument;
    const compiled = reconcileDiagnostics({ [URI]: [...found.diagnostics, project] }, [], { fastTier: new Map([[URI, found]]), document: () => document });
    expect(compiled.diagnostics[URI]).toEqual([lowering, project]);
  });
});

describe("a validator's outcome yields to every Luau syntax error the fast tier found, including one it holds back (I-3392)", () => {
  const URI = "file:///main.sd";
  const document = { offsetAt: () => 0, read: () => "" } as unknown as SparkdownDocument;
  const fastTierDiagnostic = (code: string, at: Range): SparkDiagnostic => ({ ...diagnostic(code, at), origin: FAST_TIER_ORIGIN });

  const withHeldSyntaxError = (rule: SparkDiagnostic, at: Range): FastTierDiagnostics => {
    const held = fastTierDiagnostic("SyntaxError", at);
    return { ...fast([rule, { suppressedBy: ["SyntaxError"] }]), luauSyntax: [{ diagnostic: held, replacing: false, ofString: false, held: true }] };
  };

  test("in the compile's reconciliation, which leaves the fast tier's own relations as the fast tier settled them", () => {
    const rule = fastTierDiagnostic("store-syntax", range(4, 8));
    const outcome: PlacedOutcome = {
      uri: URI,
      range: range(2, 6),
      validator: "references",
      outcome: { kind: "diagnostic", from: 0, to: 0, report: reportUpstream("store-value", "warning", "store-value"), suppressedBy: ["SyntaxError"] },
    };
    const reconcile = (at: Range) =>
      reconcileDiagnostics({ [URI]: [rule] }, [outcome], { fastTier: new Map([[URI, withHeldSyntaxError(rule, at)]]), document: () => document });
    expect(reconcile(range(0, 12)).diagnostics[URI]!.map((d) => d.code)).toEqual(["store-syntax"]);
    expect(reconcile(range(0, 12, 4)).diagnostics[URI]!.map((d) => d.code)).toEqual(["store-syntax", "store-value"]);
  });
});
