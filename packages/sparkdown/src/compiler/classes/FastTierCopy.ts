import type { RangeSet } from "@codemirror/state";
import type { Tree } from "@lezer/common";
import type { SparkProgram } from "../types/SparkProgram";
import { fastTierDiagnostics, NO_RULE_DIAGNOSTICS, type FastTierDiagnostics, type RuleDiagnostics } from "../utils/fastTierDiagnostics";
import { evaluatedIn, type PassWorkCounter } from "../utils/passWork";
import type { ScriptFacts } from "../validators/contracts";
import type { Diagnostic as ValidationMark } from "./annotators/ValidationAnnotator";
import type { SparkdownAnnotation } from "./SparkdownAnnotation";
import type { SparkdownDocument } from "./SparkdownDocument";
import type { ScriptRuleHost } from "./ScriptRuleHost";

export const FAST_TIER_COPY = "copyFastTier";

export interface FastTierScripts {
  readonly uris: readonly string[];
  document(uri: string): SparkdownDocument | undefined;
  tree(uri: string): Tree | undefined;
  validations(uri: string): RangeSet<SparkdownAnnotation<ValidationMark>>;
  facts(uri: string): ScriptFacts | undefined;
  luau(uri: string): boolean;
}

interface Kept {
  validations: RangeSet<SparkdownAnnotation<ValidationMark>>;
  rules: RuleDiagnostics;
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
      const facts = tree ? scripts.facts(uri) : undefined;
      const rules = tree && facts ? this.scriptRules.diagnostics(document, tree, facts, counter) : NO_RULE_DIAGNOSTICS;
      const kept = tree ? this._kept.get(tree) : undefined;
      let fast: FastTierDiagnostics;
      if (kept && kept.validations === validations && kept.rules === rules && kept.luau === luau) {
        work.reused += validations.size;
        fast = kept.fast;
      } else {
        evaluatedIn(work, uri, validations.size);
        fast = fastTierDiagnostics(uri, document, tree, validations, { luau, rules });
        if (tree) this._kept.set(tree, { validations, rules, luau, fast });
      }
      if (fast.diagnostics.length > 0) {
        ((program.diagnostics ??= {})[uri] ??= []).push(...fast.diagnostics);
      }
      if (fast.luauSyntax.length > 0 || fast.relations.size > 0) found.set(uri, fast);
    }
    return found;
  }
}
