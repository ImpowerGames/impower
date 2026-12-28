import type { Tree } from "@lezer/common";
import { isLuauDocument } from "../syntax/parser";
import type { SparkDiagnostic } from "../types/diagnosticTypes";
import { relationOf, ruleDiagnostic, type FastTierRelation, type RuleDiagnostics } from "../diagnostics/fastTierDiagnostics";
import { evaluatedIn, topLevelNodeCount, type PassWorkCounter } from "../diagnostics/passWork";
import { wordedCode } from "../diagnostics/wordedDiagnostics";
import { topLevelNodes } from "../syntax/cstTraversal";
import type { ScriptFacts, ScriptRule } from "./contracts";
import { SCRIPT_RULES } from "./registry";
import { ruleMark } from "../documents/annotators/ValidationAnnotator";
import { LoweredScript } from "../documents/LoweredScript";
import type { ValidatedDocument } from "./ProjectValidationRunner";
import { TreeNodeView } from "../documents/TreeNodeView";

interface Kept {
  facts: ScriptFacts;
  found: RuleDiagnostics;
}

const EMPTY: RuleDiagnostics = { diagnostics: [], relations: new Map() };

const sameFacts = (a: ScriptFacts, b: ScriptFacts) =>
  a.uri === b.uri && a.builtinNames === b.builtinNames && a.builtinTypes === b.builtinTypes && a.loweredTypes === b.loweredTypes;

export class ScriptRuleHost {
  protected _kept = new WeakMap<Tree, Kept>();

  constructor(protected readonly rules: readonly ScriptRule[] = SCRIPT_RULES) {}

  diagnostics(document: ValidatedDocument, tree: Tree, facts: ScriptFacts, work?: PassWorkCounter): RuleDiagnostics {
    const uri = facts.uri;
    if (isLuauDocument(uri) || this.rules.length === 0) {
      return EMPTY;
    }
    const nodes = topLevelNodeCount(tree);
    const kept = this._kept.get(tree);
    if (kept && sameFacts(kept.facts, facts)) {
      for (const rule of this.rules) {
        if (work) work.pass(rule.name, "top-level nodes").reused += nodes;
      }
      return kept.found;
    }
    const read = (from: number, to: number) => document.read(from, to);
    const statements = TreeNodeView.script(topLevelNodes(tree), read);
    const story = new LoweredScript(tree, read, facts);
    const diagnostics: SparkDiagnostic[] = [];
    const relations = new Map<SparkDiagnostic, FastTierRelation>();
    for (const rule of this.rules) {
      const outcomes = rule.check(statements, facts, story);
      if (work) evaluatedIn(work.pass(rule.name, "top-level nodes"), uri, nodes);
      for (const outcome of outcomes) {
        if (outcome.kind !== "diagnostic") {
          throw new Error(`Rule ${rule.name} returned a ${outcome.kind} outcome; a rule reports diagnostics only`);
        }
        const mark = ruleMark(rule.name, outcome);
        const diagnostic = ruleDiagnostic(uri, document.range(outcome.from, outcome.to), wordedCode(outcome), mark.rule!);
        diagnostics.push(diagnostic);
        const relation = relationOf(mark.rule!, (from, to) => document.range(outcome.from + from, outcome.from + to));
        if (relation) relations.set(diagnostic, relation);
      }
    }
    const found = { diagnostics, relations };
    this._kept.set(tree, { facts, found });
    return found;
  }
}
