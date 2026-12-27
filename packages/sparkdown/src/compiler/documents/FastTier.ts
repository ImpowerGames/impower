import { scriptLintDiagnostics, scriptLints } from "../lint/scriptLints";
import { defineReader } from "../lower/define/defineReader";
import { topLevelStatements } from "../syntax/declarations";
import { fastTierDiagnostics, NO_RULE_DIAGNOSTICS, type FastTierDiagnostics } from "../diagnostics/fastTierDiagnostics";
import { loweringDiagnostics } from "../diagnostics/loweringDiagnostics";
import { BUILTINS_PRELUDE_URI } from "../builtins/preludeTypes";
import { hasLuauExtension } from "../syntax/parser";
import { NO_NAMES, type NameSet } from "../syntax/ruleNames";
import { topLevelNodes } from "../syntax/cstTraversal";
import { luauSyntaxDiagnostics } from "../typecheck/bridge/luauSyntaxDiagnostics";
import { loweringWithoutStory } from "./annotators/CompilationAnnotator";
import { ScriptRuleHost } from "../validators/ScriptRuleHost";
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

  isWarming(uri: string): boolean {
    return this.documents.isWarming(uri, LOWERING);
  }

  warm(uri: string, more: () => boolean): boolean {
    return this.documents.warm(uri, LOWERING, more);
  }

  release(uri: string) {
    this.documents.release(uri, LOWERING);
  }

  holdsMisreadCode(uri: string): boolean {
    const document = this.documents.get(uri);
    const tree = document ? this.documents.tree(uri) : undefined;
    return (
      !document ||
      !tree ||
      scriptLints(uri, document, tree, defineReader, undefined, this.documents.luauCacheFor(uri)).misreadStatements.length > 0
    );
  }

  diagnostics(uri: string): FastTierDiagnostics | undefined {
    const document = this.documents.get(uri);
    const tree = document ? this.documents.tree(uri) : undefined;
    if (!document || !tree) {
      return undefined;
    }
    const annotations = this.documents.annotations(uri);
    const isPrelude = uri === BUILTINS_PRELUDE_URI;
    const luauCache = this.documents.luauCacheFor(uri);
    return fastTierDiagnostics(uri, document, annotations.validations, {
      tree,
      luauSyntax: isPrelude
        ? undefined
        : luauSyntaxDiagnostics(uri, tree, document.read(0, document.length), luauCache),
      rules: isPrelude
        ? NO_RULE_DIAGNOSTICS
        : this._scriptRules.diagnostics(document, tree, { uri, ...this._names, loweredTypes: this._lowering.builtinTypeNames, luauCache }),
      lowering: isPrelude || hasLuauExtension(uri)
        ? []
        : loweringDiagnostics(uri, document, {
            compilations: annotations.compilations,
            topLevel: () => topLevelStatements(topLevelNodes(tree), (from, to) => document.read(from, to)),
          }),
      lints: scriptLintDiagnostics(uri, document, tree, defineReader, undefined, luauCache),
    });
  }
}
