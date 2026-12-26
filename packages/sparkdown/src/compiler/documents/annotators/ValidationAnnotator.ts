import { type ChangeDesc, Range, type Text } from "@codemirror/state";
import type { SyntaxNode, Tree } from "@lezer/common";
import { withMessageLines } from "../../diagnostics/compilerDiagnostics";
import { isTopLevelNode } from "../../syntax/cstTraversal";
import { configDefineBodyKindAround } from "../../syntax/defineSyntax";
import { NO_NAMES, type NameSet } from "../../syntax/ruleNames";
import { cutIslands } from "../../syntax/storyBlocks";
import { DiagnosticSeverity, type RuleDiagnostic } from "../../types/diagnosticTypes";
import type { SparkdownSyntaxNodeRef } from "../../types/documentTypes";
import { LuauDocumentCache } from "../../typecheck/bridge/luauDocumentCache";
import { mapScope, type LocalSyntaxRule, type Outcome, type OutcomeSpan, type ScriptFacts, type ScriptPlace } from "../../validators/contracts";
import { LOCAL_SYNTAX_RULES } from "../../validators/registry";
import { documentString } from "../documentString";
import { SparkdownAnnotation } from "../SparkdownAnnotation";
import { SparkdownAnnotator, type SparkdownAnnotatorSnapshot } from "../SparkdownAnnotator";
import { TreeNodeView } from "../TreeNodeView";
import { validateLuauControlFlow } from "./validation/luauControlValidation";
import { validateLineEndOperator, validateLuauInterpolation, validateLuauLiteral } from "./validation/luauLiteralValidation";
import type { LoweredReadingError, LuauValidationHost } from "./validation/luauScanContext";
import { validateLuauTypeAndAccess } from "./validation/luauTypeValidation";
import {
  bodiesWalkedHoldUnreadToken,
  loweredReadingErrorsFor,
  loweredReadingReportsFor,
  ownedByUnreadReadingIn,
} from "./validation/unreadReadingTracker";

export type { RuleDiagnostic };

export interface Diagnostic {
  code?: string;
  message?: string;
  severity?: "info" | "warning" | "error";
  rule?: RuleDiagnostic;
  reading?: RuleReading;
}

export interface RuleReading {
  rule: string;
  depth: number;
  beforeStart?: number;
  pastEnd?: number;
}

export interface ValidationAnnotatorConfig {
  rules?: readonly LocalSyntaxRule[];
  builtinNames?: NameSet;
  builtinTypes?: NameSet;
}

const ruleIndexes = new WeakMap<readonly LocalSyntaxRule[], ReadonlyMap<string, readonly LocalSyntaxRule[]>>();

const ruleIndexOf = (rules: readonly LocalSyntaxRule[]): ReadonlyMap<string, readonly LocalSyntaxRule[]> => {
  let index = ruleIndexes.get(rules);
  if (!index) {
    const built = new Map<string, LocalSyntaxRule[]>();
    for (const rule of rules) {
      for (const name of rule.nodes) {
        let list = built.get(name);
        if (!list) {
          list = [];
          built.set(name, list);
        }
        list.push(rule);
      }
    }
    index = built;
    ruleIndexes.set(rules, index);
  }
  return index;
};

const MARK_SEVERITY: Readonly<Record<number, Diagnostic["severity"]>> = {
  [DiagnosticSeverity.Error]: "error",
  [DiagnosticSeverity.Warning]: "warning",
  [DiagnosticSeverity.Information]: "info",
  [DiagnosticSeverity.Hint]: "info",
};

const spanFrom = ({ from, to }: OutcomeSpan, start: number): OutcomeSpan => ({ from: from - start, to: to - start });

export const ruleMark = (name: string, outcome: Extract<Outcome, { kind: "diagnostic" }>): Diagnostic => ({
  code: outcome.code,
  message: typeof outcome.message === "string" ? outcome.message : outcome.message.value,
  severity: MARK_SEVERITY[outcome.severity] ?? "warning",
  rule: {
    severity: outcome.severity,
    message: typeof outcome.message === "string" ? outcome.message : { ...outcome.message },
    ...(outcome.data !== undefined ? { data: outcome.data } : {}),
    ...(outcome.tags ? { tags: [...outcome.tags] } : {}),
    ...(outcome.supersedes ? { supersedes: outcome.supersedes } : {}),
    ...(outcome.suppressedBy ? { rule: name, suppressedBy: outcome.suppressedBy } : {}),
    ...(outcome.suppressedAt ? { suppressedAt: mapScope(outcome.suppressedAt, (span) => spanFrom(span, outcome.from)) } : {}),
  },
});

type Island = { from: number; to: number };

interface ValidationAnnotatorSnapshot extends SparkdownAnnotatorSnapshot {
  knownCutIslands: readonly Island[];
}

export class ValidationAnnotator extends SparkdownAnnotator<
  SparkdownAnnotation<Diagnostic>,
  ValidationAnnotatorConfig
> {
  private diagnosticDocument?: { text: Text; source: string };
  private walked = { from: 0, to: 0 };
  private walkedCutIslands?: readonly Island[];
  private knownCutIslands: readonly Island[] = [];
  private cutIslandChanges: readonly Island[] = [];
  private walkedUnreadTokens?: boolean;
  private unreadReadings = new Map<string, ReadonlySet<string>>();
  private loweredReadings = new Map<string, readonly LoweredReadingError[]>();
  private facts?: ScriptFacts;
  private readings = new Map<string, { from: number; to: number; depth: number }[]>();
  private plainKeyTo = -1;
  private activeAnnotations: Range<SparkdownAnnotation<Diagnostic>>[] = [];
  private readonly luauCache: LuauDocumentCache;

  constructor(config?: ValidationAnnotatorConfig, luauCache?: LuauDocumentCache) {
    super(config);
    this.luauCache = luauCache ?? new LuauDocumentCache();
  }

  private readonly luauHost: LuauValidationHost = (() => {
    const annotator = this;
    return {
      get tree() {
        return annotator.tree;
      },
      get text() {
        return annotator.text;
      },
      get uri() {
        return annotator.uri;
      },
      get luauCache() {
        return annotator.luauCache;
      },
      read: (from, to) => annotator.read(from, to),
      documentText: () => annotator.statementDocumentText(),
      error: (message, from, to) => annotator.error(annotator.activeAnnotations, message, from, to),
      markError: (message, from, to) => {
        annotator.activeAnnotations.push(SparkdownAnnotation.mark<Diagnostic>({ message, severity: "error" }).range(from, to));
      },
      loweredReadingErrors: (node) => annotator.loweredReadingErrors(node),
    };
  })();

  override update(tree: Tree, text: Text, uri?: string): void {
    if (text !== this.text) this.diagnosticDocument = undefined;
    this.unreadReadings.clear();
    this.loweredReadings.clear();
    super.update(tree, text, uri);
  }

  override begin(iterateFrom: number, iterateTo: number): void {
    super.begin(iterateFrom, iterateTo);
    this.readings.clear();
    this.plainKeyTo = -1;
    this.activeAnnotations = [];
    this.walked = { from: iterateFrom, to: iterateTo };
    this.walkedCutIslands = undefined;
    this.walkedUnreadTokens = undefined;
    const uri = this.uri ?? "";
    const builtinNames = this.config?.builtinNames ?? NO_NAMES;
    const builtinTypes = this.config?.builtinTypes ?? NO_NAMES;
    if (this.facts?.uri !== uri || this.facts.builtinNames !== builtinNames || this.facts.builtinTypes !== builtinTypes) {
      this.facts = { uri, builtinNames, builtinTypes };
    }
  }

  override end(): void {
    this.activeAnnotations = [];
    const { from, to } = this.walked;
    const whole = from <= 0 && to >= (this.tree?.length ?? 0);
    const touched = (island: Island) => whole || (island.to >= from && island.from <= to);
    const walked = (this.walkedCutIslands ?? []).filter(touched);
    const before = this.knownCutIslands.filter(touched);
    const same = (a: Island) => (b: Island) => a.from === b.from && a.to === b.to;
    this.cutIslandChanges = [
      ...before.filter((island) => !walked.some(same(island))),
      ...walked.filter((island) => !before.some(same(island))),
    ];
    this.knownCutIslands = [...this.knownCutIslands.filter((island) => !touched(island)), ...walked].sort(
      (a, b) => a.from - b.from,
    );
  }

  override mapState(changes: ChangeDesc): void {
    this.knownCutIslands = this.knownCutIslands.map((island) => ({
      from: changes.mapPos(island.from, 1),
      to: changes.mapPos(island.to, 1),
    }));
  }

  override snapshot(): SparkdownAnnotatorSnapshot {
    const snapshot: ValidationAnnotatorSnapshot = { ...super.snapshot(), knownCutIslands: this.knownCutIslands };
    return snapshot;
  }

  override restore(snapshot: SparkdownAnnotatorSnapshot): void {
    super.restore(snapshot);
    this.knownCutIslands = (snapshot as ValidationAnnotatorSnapshot).knownCutIslands;
  }

  changedCutIslands(): readonly Island[] {
    return this.cutIslandChanges;
  }

  override rederived(from: number, _to: number, value: SparkdownAnnotation<Diagnostic>): boolean {
    const reading = value.type.reading;
    if (!reading) return false;
    const { rule, depth, beforeStart, pastEnd } = reading;
    const read = this.readings.get(rule);
    return !!read?.some(
      (node) =>
        node.depth === depth &&
        (beforeStart !== undefined
          ? from + beforeStart === node.from
          : pastEnd !== undefined
            ? from - pastEnd === node.to
            : from >= node.from && from < node.to),
    );
  }

  protected placedMark(rule: string, outcome: Extract<Outcome, { kind: "diagnostic" }>, statementFrom: number): Diagnostic {
    const mark = ruleMark(rule, outcome);
    const { message } = mark.rule!;
    if (typeof message !== "string" || withMessageLines(message, () => 0) === message) return mark;
    const line = this.text!.lineAt(statementFrom + outcome.from).number;
    const first = this.text!.lineAt(statementFrom).number;
    const relative = withMessageLines(message, (n) => n - first + 1);
    return { ...mark, message: relative, rule: { ...mark.rule!, message: relative, messageLinesAbove: line - first } };
  }

  protected applyRules(annotations: Range<SparkdownAnnotation<Diagnostic>>[], nodeRef: SparkdownSyntaxNodeRef): void {
    const rules = ruleIndexOf(this.config?.rules ?? LOCAL_SYNTAX_RULES).get(nodeRef.name);
    if (!rules) return;
    const node = nodeRef.node;
    let statement: SyntaxNode = node;
    let depth = 0;
    while (!isTopLevelNode(statement)) {
      statement = statement.parent!;
      depth += 1;
    }
    if (!statement.parent) return;
    const view = TreeNodeView.within(node, statement, depth, (from, to) => this.read(from, to));
    const facts = this.facts!;
    const place: ScriptPlace = {
      node: () => TreeNodeView.placed(node, depth, (from, to) => this.read(from, to)),
      documentText: () => this.statementDocumentText(),
      luauCache: this.luauCache,
    };
    for (const rule of rules) {
      let read = this.readings.get(rule.name);
      if (!read) this.readings.set(rule.name, (read = []));
      read.push({ from: node.from, to: node.to, depth });
      for (const outcome of rule.check(view, facts, place)) {
        if (outcome.kind !== "diagnostic") {
          throw new Error(`Rule ${rule.name} returned a ${outcome.kind} outcome; a rule reports diagnostics only`);
        }
        const from = statement.from + outcome.from;
        const reading: RuleReading = {
          rule: rule.name,
          depth,
          ...(from < node.from ? { beforeStart: node.from - from } : from >= node.to ? { pastEnd: from - node.to } : {}),
        };
        annotations.push(
          SparkdownAnnotation.mark<Diagnostic>({ ...this.placedMark(rule.name, outcome, statement.from), reading }).range(
            from,
            statement.from + outcome.to,
          ),
        );
      }
    }
  }

  private statementDocumentText = (): string => {
    const text = this.text;
    if (!text) return "";
    if (this.diagnosticDocument?.text !== text) {
      this.diagnosticDocument = { text, source: documentString(text) };
    }
    return this.diagnosticDocument.source;
  };

  private inCutIsland(at: number): boolean {
    const tree = this.tree;
    if (!tree) return false;
    this.walkedCutIslands ??= cutIslands(tree, this.statementDocumentText(), this.walked.from, this.walked.to);
    return this.walkedCutIslands.some((island) => island.from <= at && at < island.to);
  }

  private walksUnreadTokens(): boolean {
    this.walkedUnreadTokens ??= bodiesWalkedHoldUnreadToken(this.tree, this.walked.from, this.walked.to);
    return this.walkedUnreadTokens;
  }

  private loweredReadingErrors(node: SyntaxNode | null): readonly LoweredReadingError[] | undefined {
    return loweredReadingErrorsFor(node, this.statementDocumentText, this.loweredReadings, this.luauCache);
  }

  private error(
    annotations: Range<SparkdownAnnotation<Diagnostic>>[],
    message: string,
    from: number,
    to: number,
  ): void {
    const errors = this.loweredReadingErrors(this.tree?.resolveInner(from, 1) ?? null);
    if (loweredReadingReportsFor(errors, (a, b) => this.read(a, b), message, from, to)) return;
    annotations.push(SparkdownAnnotation.mark<Diagnostic>({ message, severity: "error" }).range(from, to));
  }

  override enter(
    annotations: Range<SparkdownAnnotation<Diagnostic>>[],
    nodeRef: SparkdownSyntaxNodeRef,
  ): Range<SparkdownAnnotation<Diagnostic>>[] {
    this.applyRules(annotations, nodeRef);
    if (nodeRef.from < this.plainKeyTo) {
      return annotations;
    }
    if (nodeRef.name === "LuauDefineParenKeyText" && !configDefineBodyKindAround(nodeRef.node, (from, to) => this.read(from, to) ?? "")) {
      this.plainKeyTo = nodeRef.to;
      return annotations;
    }
    if (!nodeRef.name.startsWith("Luau")) {
      return annotations;
    }
    if (this.inCutIsland(nodeRef.from)) {
      return annotations;
    }
    this.activeAnnotations = annotations;
    const host = this.luauHost;
    validateLineEndOperator(host, nodeRef);
    if (this.walksUnreadTokens() && ownedByUnreadReadingIn(nodeRef.node, this.statementDocumentText, this.unreadReadings, this.luauCache)) {
      return annotations;
    }
    if (validateLuauLiteral(host, nodeRef)) {
      return annotations;
    }
    if (validateLuauTypeAndAccess(host, nodeRef)) {
      return annotations;
    }
    validateLuauControlFlow(host, nodeRef);
    validateLuauInterpolation(host, nodeRef);
    return annotations;
  }
}
