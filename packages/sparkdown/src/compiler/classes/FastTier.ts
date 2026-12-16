import { scriptLintDiagnostics } from "../lint/scriptLints";
import { topLevelStatements } from "../utils/declarationOnly";
import { fastTierDiagnostics, type FastTierDiagnostics } from "../utils/fastTierDiagnostics";
import { loweringDiagnostics } from "../utils/loweringDiagnostics";
import { hasLuauExtension } from "../utils/projectMembership";
import { NO_NAMES, type NameSet } from "../utils/scriptFacts";
import { topLevelNodes } from "../utils/topLevelNodes";
import { loweringWithoutStory } from "./annotators/CompilationAnnotator";
import { ScriptRuleHost } from "./ScriptRuleHost";
import type { SparkdownAnnotators } from "./SparkdownCombinedAnnotator";
import { SparkdownDocumentRegistry } from "./SparkdownDocumentRegistry";

const LOWERING = "compilations";

export class FastTier {
  protected _names: { builtinNames: NameSet; builtinTypes: NameSet } = { builtinNames: NO_NAMES, builtinTypes: NO_NAMES };

  protected _lowering = loweringWithoutStory();

  protected _scriptRules = new ScriptRuleHost();

  readonly documents: SparkdownDocumentRegistry;

  constructor(annotate: readonly (keyof SparkdownAnnotators)[] = []) {
    this.documents = new SparkdownDocumentRegistry(
      [...new Set([...annotate, "validations" as const])],
      { validations: this._names, compilations: this._lowering },
      { onRequest: [LOWERING] },
    );
  }

  get builtinTypes(): NameSet {
    return this._names.builtinTypes;
  }

  useBuiltinTypes(types: NameSet) {
    this._names.builtinTypes = types;
    for (const uri of this.documents.keys()) {
      this.documents.revalidate(uri);
    }
  }

  useBuiltinNames(names: NameSet) {
    this._names.builtinNames = names;
  }

  useLoweringTypeNames(names: NameSet) {
    this._lowering.builtinTypeNames = names;
    for (const uri of this.documents.keys()) {
      this.release(uri);
    }
  }

  isReady(uri: string): boolean {
    return this.documents.isRequested(uri, LOWERING);
  }

  release(uri: string) {
    this.documents.release(uri, LOWERING);
  }

  diagnostics(uri: string): FastTierDiagnostics | undefined {
    const steps = this.diagnosticSteps(uri);
    let step = steps.next();
    while (!step.done) {
      step = steps.next();
    }
    return step.value;
  }

  *diagnosticSteps(uri: string): Generator<void, FastTierDiagnostics | undefined> {
    const document = this.documents.get(uri);
    const tree = document ? this.documents.tree(uri) : undefined;
    if (!document || !tree) {
      return undefined;
    }
    const annotations = this.documents.annotations(uri);
    const rules = this._scriptRules.diagnostics(document, tree, { uri, ...this._names });
    yield;
    const lowering = hasLuauExtension(uri)
      ? []
      : loweringDiagnostics(uri, document, {
          compilations: annotations.compilations,
          topLevel: () => topLevelStatements(topLevelNodes(tree), (from, to) => document.read(from, to)),
        });
    yield;
    const lints = scriptLintDiagnostics(uri, document, tree);
    yield;
    return fastTierDiagnostics(uri, document, tree, annotations.validations, { luau: true, rules, lowering, lints });
  }
}
