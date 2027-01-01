import { type ChangeDesc, Range, type Text } from "@codemirror/state";
import type { SyntaxNode, Tree } from "@lezer/common";
import { reportUpstream } from "../../diagnostics/defineDiagnostics.ts";
import { withWordedLines } from "../../diagnostics/wordedDiagnostics";
import { isTopLevelNode } from "../../syntax/cstTraversal";
import { configDefineBodyKindAround } from "../../syntax/defineSyntax";
import { NO_NAMES, type NameSet } from "../../syntax/ruleNames";
import { cutIslands } from "../../syntax/storyBlocks";
import { DiagnosticSeverity, VALIDATION_CODE, type MarkupContent, type PlainText, type RuleDiagnostic, type UnconvertedText, type ValidationMark } from "../../types/diagnosticTypes";
import type { SparkdownSyntaxNodeRef } from "../../types/documentTypes";
import { type LexedAhead, lexedAheadAt, LuauDocumentCache } from "../../typecheck/bridge/luauDocumentCache";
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
import { type Consultation, type LoweredReading, ReadingConsultations } from "./validation/ReadingConsultations";
import { type ReadAhead, ReadsAhead } from "./validation/ReadsAhead";
import { type HeldSpan, type Span, SpansAcrossEdits } from "./validation/SpansAcrossEdits";
import {
  bodiesWalkedHoldUnreadToken,
  loweredReadingFor,
  loweredReadingReportsFor,
  ownedByUnreadReadingIn,
  type UnreadReadings,
  unreadStatementsTouching,
} from "./validation/unreadReadingTracker";

export type { RuleDiagnostic };

export type Diagnostic = ValidationMark;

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

const textOf = (message: string | MarkupContent) => (typeof message === "string" ? message : message.value) as PlainText;

const copyOf = (message: string | MarkupContent) => (typeof message === "string" ? message : { ...message }) as UnconvertedText;

const luauMark = (text: string): Diagnostic => ({ report: reportUpstream(VALIDATION_CODE, "error", text) });

export function ruleMark(name: string, outcome: Extract<Outcome, { kind: "diagnostic" }>): Diagnostic {
  const relations = {
    ...(outcome.data !== undefined ? { data: outcome.data } : {}),
    ...(outcome.tags ? { tags: [...outcome.tags] } : {}),
    ...(outcome.supersedes ? { supersedes: outcome.supersedes } : {}),
    ...(outcome.suppressedBy ? { rule: name, suppressedBy: outcome.suppressedBy } : {}),
    ...(outcome.suppressedAt ? { suppressedAt: mapScope(outcome.suppressedAt, (span) => spanFrom(span, outcome.from)) } : {}),
  };
  if (outcome.report) return { report: outcome.report, rule: { report: outcome.report, ...relations } };
  const { code, severity, message } = outcome;
  return {
    code,
    message: textOf(message),
    severity: MARK_SEVERITY[severity] ?? "warning",
    rule: { severity, message: copyOf(message), ...relations },
  };
}

interface ValidationAnnotatorSnapshot extends SparkdownAnnotatorSnapshot {
  cutIslands: readonly HeldSpan[];
  unreadStatements: readonly HeldSpan[];
  consultations: readonly Consultation[];
  readsAhead: readonly ReadAhead[];
}

export class ValidationAnnotator extends SparkdownAnnotator<
  SparkdownAnnotation<Diagnostic>,
  ValidationAnnotatorConfig
> {
  private diagnosticDocument?: { text: Text; source: string };
  private walked = { from: 0, to: 0 };
  private walkedCutIslands?: readonly Span[];
  private readonly cutIslands = new SpansAcrossEdits();
  private readonly unreadStatements = new SpansAcrossEdits();
  private readonly consultations = new ReadingConsultations();
  private readonly readsAhead = new ReadsAhead();
  private entered: Span = { from: 0, to: 0 };
  private walkedUnreadTokens?: boolean;
  private readonly unreadReadings: UnreadReadings = new Map();
  private readonly loweredReadings = new Map<string, LoweredReading>();
  private facts?: ScriptFacts;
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
      error: (report, from, to) => annotator.mark({ report }, from, to),
      luauError: (text, from, to) => {
        if (!annotator.loweredReadingReports(text, from, to)) annotator.mark(luauMark(text), from, to);
      },
      luauErrorHere: (text, from, to) => annotator.mark(luauMark(text), from, to),
      loweredReadingErrors: (node) => annotator.loweredReadingErrors(node),
      noteRead: (from, to) => annotator.noteReadAhead(from, to),
      noteLexed: (from, to) => annotator.noteReadAhead(from, to, annotator.lexedAt(from)),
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
    this.plainKeyTo = -1;
    this.activeAnnotations = [];
    this.consultations.begin();
    this.readsAhead.begin();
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
    const touched = (span: Span) => whole || (span.to >= from && span.from <= to);
    const islands = (this.walkedCutIslands ?? []).filter(touched);
    this.cutIslands.settle(islands.map((island) => ({ ...island, holder: island })), touched);
    this.unreadStatements.settle(this.walkedUnreadStatements(), touched);
    this.consultations.settle(touched, (offset) => this.loweredReading(this.tree?.resolveInner(offset, 1) ?? null));
    this.readsAhead.settle(touched, (offset) => this.lexedAt(offset));
  }

  private lexedAt(offset: number): LexedAhead | null {
    return lexedAheadAt(offset, this.statementDocumentText(), this.luauCache);
  }

  private noteReadAhead(from: number, to: number, lexed?: LexedAhead | null): void {
    if (lexed === undefined && this.text && to <= this.text.lineAt(from).to) return;
    const { from: nodeFrom, to: nodeTo } = this.entered;
    this.readsAhead.add({ node: { from: nodeFrom, to: nodeTo }, from, to: Math.max(to, lexed?.to ?? to), lexed });
  }

  private walkedUnreadStatements(): readonly HeldSpan[] {
    if (!this.tree || !this.walksUnreadTokens()) return [];
    const { from, to } = this.walked;
    return unreadStatementsTouching(this.tree, from, to, this.statementDocumentText, this.unreadReadings, this.luauCache);
  }

  override mapState(changes: ChangeDesc): void {
    this.cutIslands.map(changes);
    this.unreadStatements.map(changes);
    this.consultations.map(changes);
    this.readsAhead.map(changes);
  }

  override snapshot(): SparkdownAnnotatorSnapshot {
    const snapshot: ValidationAnnotatorSnapshot = {
      ...super.snapshot(),
      cutIslands: this.cutIslands.known,
      unreadStatements: this.unreadStatements.known,
      consultations: this.consultations.known,
      readsAhead: this.readsAhead.known,
    };
    return snapshot;
  }

  override restore(snapshot: SparkdownAnnotatorSnapshot): void {
    super.restore(snapshot);
    const { cutIslands, unreadStatements, consultations, readsAhead } = snapshot as ValidationAnnotatorSnapshot;
    this.cutIslands.known = cutIslands;
    this.unreadStatements.known = unreadStatements;
    this.consultations.known = consultations;
    this.readsAhead.known = readsAhead;
  }

  changedElsewhere(): readonly Span[] {
    return [...this.cutIslands.changed, ...this.unreadStatements.changed, ...this.consultations.changed];
  }

  nodesReadingChangedText(): readonly Span[] {
    return this.readsAhead.changed;
  }

  protected placedMark(rule: string, outcome: Extract<Outcome, { kind: "diagnostic" }>, statementFrom: number): Diagnostic {
    const mark = ruleMark(rule, outcome);
    const written = mark.rule!;
    if (withWordedLines(written, () => 0) === written) return mark;
    const line = this.text!.lineAt(statementFrom + outcome.from).number;
    const first = this.text!.lineAt(statementFrom).number;
    const relative: RuleDiagnostic = { ...withWordedLines(written, (n) => n - first + 1), messageLinesAbove: line - first };
    return relative.report
      ? { report: relative.report, rule: relative }
      : { code: mark.code, severity: mark.severity, message: textOf(relative.message), rule: relative };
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
      noteRead: (from, to) => this.noteReadAhead(from, to),
      luauCache: this.luauCache,
    };
    this.entered = nodeRef;
    for (const rule of rules) {
      for (const outcome of rule.check(view, facts, place)) {
        if (outcome.kind !== "diagnostic") {
          throw new Error(`Rule ${rule.name} returned a ${outcome.kind} outcome; a rule reports diagnostics only`);
        }
        annotations.push(
          SparkdownAnnotation.mark<Diagnostic>(this.placedMark(rule.name, outcome, statement.from)).range(
            statement.from + outcome.from,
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
    const reading = this.loweredReading(node);
    if (reading) this.consultations.add(this.entered, reading);
    return reading?.errors;
  }

  private loweredReading(node: SyntaxNode | null): LoweredReading | undefined {
    return loweredReadingFor(node, this.statementDocumentText, this.loweredReadings, this.luauCache);
  }

  private loweredReadingReports(luauText: string, from: number, to: number): boolean {
    const errors = this.loweredReadingErrors(this.tree?.resolveInner(from, 1) ?? null);
    return loweredReadingReportsFor(errors, (a, b) => this.read(a, b), luauText, from, to);
  }

  private mark(mark: Diagnostic, from: number, to: number): void {
    this.activeAnnotations.push(SparkdownAnnotation.mark<Diagnostic>(mark).range(from, to));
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
    this.entered = nodeRef;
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
