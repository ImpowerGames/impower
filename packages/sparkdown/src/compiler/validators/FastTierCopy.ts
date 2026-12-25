import type { RangeSet } from "@codemirror/state";
import type { Tree } from "@lezer/common";
import { scriptLintDiagnostics } from "../lint/scriptLints";
import { unassignedFieldKeys } from "../lower/define/unassignedFieldKeys";
import type { LuauDocumentCache } from "../typecheck/bridge/luauDocumentCache";
import { luauSyntaxDiagnostics } from "../typecheck/bridge/luauSyntaxDiagnostics";
import type { SparkProgram } from "../types/programTypes";
import { fastTierDiagnostics, NO_RULE_DIAGNOSTICS, type FastTierDiagnostics, type RuleDiagnostics } from "../diagnostics/fastTierDiagnostics";
import { loweringDiagnostics, type LoweredStatements } from "../diagnostics/loweringDiagnostics";
import { evaluatedIn, type PassWorkCounter } from "../diagnostics/passWork";
import type { ScriptFacts } from "./contracts";
import type { Diagnostic as ValidationMark } from "../documents/annotators/ValidationAnnotator";
import type { SparkdownAnnotation } from "../documents/SparkdownAnnotation";
import type { SparkdownDocument } from "../documents/SparkdownDocument";
import type { ScriptRuleHost } from "./ScriptRuleHost";

export const FAST_TIER_COPY = "copyFastTier";

export interface FastTierScripts {
  readonly uris: readonly string[];
  document(uri: string): SparkdownDocument | undefined;
  tree(uri: string): Tree | undefined;
  validations(uri: string): RangeSet<SparkdownAnnotation<ValidationMark>>;
  facts(uri: string): ScriptFacts | undefined;
  lowered(uri: string): LoweredStatements | undefined;
  luau(uri: string): boolean;
  luauCache?(uri: string): LuauDocumentCache | undefined;
}

interface Kept {
  validations: RangeSet<SparkdownAnnotation<ValidationMark>>;
  rules: RuleDiagnostics;
  compilations: LoweredStatements["compilations"] | undefined;
  luau: boolean;
  fast: FastTierDiagnostics;
}

export class FastTierCopy {
  protected _kept = new WeakMap<Tree, Kept>();

  constructor(protected readonly scriptRules: ScriptRuleHost) {}

  copy(program: SparkProgram, scripts: FastTierScripts, counter: PassWorkCounter): Map<string, FastTierDiagnostics> {
    const work = counter.pass(FAST_TIER_COPY, "marks");
    const found = new Map<string, FastTierDiagnostics>();
    for (const uri of scripts.uris) {
      const document = scripts.document(uri);
      if (!document) continue;
      const tree = scripts.tree(uri);
      const validations = scripts.validations(uri);
      const luau = scripts.luau(uri);
      const luauCache = scripts.luauCache?.(uri);
      const rawFacts = tree ? scripts.facts(uri) : undefined;
      const facts = rawFacts && !rawFacts.luauCache && luauCache ? { ...rawFacts, luauCache } : rawFacts;
      const rules = tree && facts ? this.scriptRules.diagnostics(document, tree, facts, counter) : NO_RULE_DIAGNOSTICS;
      const lowered = scripts.lowered(uri);
      const compilations = lowered?.compilations;
      const kept = tree ? this._kept.get(tree) : undefined;
      let fast: FastTierDiagnostics;
      if (kept && kept.validations === validations && kept.rules === rules && kept.compilations === compilations && kept.luau === luau) {
        work.reused += validations.size;
        fast = kept.fast;
      } else {
        evaluatedIn(work, uri, validations.size);
        const lowering = lowered && loweringDiagnostics(uri, document, lowered);
        const lints = tree && scriptLintDiagnostics(uri, document, tree, unassignedFieldKeys, counter, luauCache);
        const luauSyntax = luau && tree ? luauSyntaxDiagnostics(uri, tree, document.read(0, document.length), luauCache) : undefined;
        fast = fastTierDiagnostics(uri, document, validations, { luauSyntax, rules, lowering, lints });
        if (tree) this._kept.set(tree, { validations, rules, compilations, luau, fast });
      }
      if (fast.diagnostics.length > 0) {
        ((program.diagnostics ??= {})[uri] ??= []).push(...fast.diagnostics);
        found.set(uri, fast);
      }
    }
    return found;
  }
}
