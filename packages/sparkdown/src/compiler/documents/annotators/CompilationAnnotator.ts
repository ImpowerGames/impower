import { type ChangeDesc, Range, type Text } from "@codemirror/state";
import type { SyntaxNode, Tree } from "@lezer/common";
import { ParsedObject } from "../../../inkjs/compiler/Parser/ParsedHierarchy/Object";
import { DefineTypeNameIndex } from "../DefineTypeNameIndex";
import type { LowerContext, LoweringRead } from "../../lower/context";
import { continuationRoutingRead } from "../../lower/display/displayCalls";
import { lower } from "../../lower/lower";
import { fileDeclarationsOf, type FileDeclarations } from "../../lower/luau/fileDeclarations";
import { unreachableRead } from "../../lower/lowerers/lowerDoneOrFin";
import {
  collectMemos,
  noMemoStats,
  REUSE_WITHOUT_STORY,
  StatementMemoSession,
  type MemoStats,
  type StatementMemoEntry,
  type StatementMemoHost,
} from "../../lower/memo";
import { takesOffset } from "../../lower/memo/recordingContext";
import { topLevelShape } from "../../lower/memo/statementShape";
import type {
  CompilationConfig,
  CompiledBlock,
  InkDiagnostic,
  RecordedRead,
  RunOperand,
} from "../../lower/types";
import { validateBlockEnds } from "../../lower/validation/validateBlockEnds";
import { onlyDeclares } from "../../lower/weave/storyWeave";
import { isStatement, topLevelNodes } from "../../syntax/cstTraversal";
import { nestedDeclarationPosition } from "../../syntax/declarationPlacement";
import {
  scopeOf,
  valueListAssignmentName,
  VARIABLE_DEFINITION_CONTENT_NAMES,
  VARIABLE_DEFINITION_NAMES,
} from "../../syntax/declarations";
import { BodyLocals, bodyLocalsOf } from "../../typecheck/bridge/bodyLocals";
import { isExplicitRuleName } from "../../syntax/ruleNames";
import { LuauDocumentCache } from "../../typecheck/bridge/luauDocumentCache";
import type { SparkdownSyntaxNodeRef } from "../../types/documentTypes";
import { documentString } from "../documentString";
import { SparkdownAnnotation } from "../SparkdownAnnotation";
import { SparkdownAnnotator, type SparkdownAnnotatorSnapshot } from "../SparkdownAnnotator";

export type {
  CompilationConfig,
  CompiledBlock,
  InkDiagnostic,
  RecordedRead,
  RunOperand,
};

export const loweringWithoutStory = (): CompilationConfig => ({
  recordLoweringReads: true,
  statementMemo: REUSE_WITHOUT_STORY,
});

function sameNames(
  checked: ReadonlySet<string> | undefined,
  names: ReadonlySet<string>,
): boolean {
  if (checked === names) {
    return true;
  }
  if (!checked || checked.size !== names.size) {
    return false;
  }
  for (const name of names) {
    if (!checked.has(name)) {
      return false;
    }
  }
  return true;
}

function readsDisagree(
  reads: Map<string, boolean> | undefined,
  names: ReadonlySet<string>,
): boolean {
  if (reads) {
    for (const [name, found] of reads) {
      if (names.has(name) !== found) {
        return true;
      }
    }
  }
  return false;
}

function nodeStartingAt(
  tree: Tree,
  pos: number,
  name: string,
): SyntaxNode | null {
  let node: SyntaxNode | null = tree.resolveInner(pos, 1);
  while (node && node.from === pos) {
    if (node.name === name) {
      return node;
    }
    node = node.parent;
  }
  return null;
}

interface CompilationAnnotatorSnapshot extends SparkdownAnnotatorSnapshot {
  globalCallableNames?: Set<string>;
  globalCallableNamesTree?: unknown;
  checkedGlobalCallableNames?: Set<string>;
  checkedDefineTypeNames?: Set<string>;
  documentText: string;
  documentTextOf?: unknown;
  hasReads: boolean;
  memoStats: MemoStats;
  served: Set<StatementMemoEntry>;
  rebuilt: { from: number; to: number } | null;
  inverse?: ChangeDesc;
}

const NO_BODY_LOCALS = new BodyLocals([]);

const BODY_LOCAL_READS: Partial<
  Record<LoweringRead["kind"], (locals: BodyLocals, name: string, at: number) => string>
> = {
  bodyLocal: (locals, name, at) => locals.answer(name, at),
  bodyDeclaration: (locals, name, at) => locals.declared(name, at),
  bindingPaths: (locals, name, at) => locals.bindingPaths(name, at),
  localPlace: (locals, name, at) => locals.place(name, at),
  declaredPlace: (locals, name, at) => locals.declaredPlace(name, at),
};

export class CompilationAnnotator extends SparkdownAnnotator<
  SparkdownAnnotation<CompiledBlock>,
  CompilationConfig
> {
  private _globalCallableNames?: Set<string>;
  private _globalCallableNamesTree?: unknown;
  private _checkedGlobalCallableNames?: Set<string>;
  private _checkedDefineTypeNames?: Set<string>;

  private _defineTypeNameIndex?: DefineTypeNameIndex;
  private _luauCache: LuauDocumentCache;

  constructor(
    config?: CompilationConfig,
    defineTypeNames?: DefineTypeNameIndex,
    luauCache?: LuauDocumentCache,
  ) {
    super(config);
    this._defineTypeNameIndex = defineTypeNames;
    this._luauCache = luauCache ?? new LuauDocumentCache();
  }

  private _documentText = "";
  private _documentTextOf?: unknown;

  private documentText(): string {
    if (this._documentTextOf !== this.text) {
      this._documentTextOf = this.text;
      this._documentText = this.text ? documentString(this.text) : "";
    }
    return this._documentText;
  }

  override snapshot(): SparkdownAnnotatorSnapshot {
    const snapshot: CompilationAnnotatorSnapshot = {
      ...super.snapshot(),
      globalCallableNames: this._globalCallableNames,
      globalCallableNamesTree: this._globalCallableNamesTree,
      checkedGlobalCallableNames: this._checkedGlobalCallableNames,
      checkedDefineTypeNames: this._checkedDefineTypeNames,
      documentText: this._documentText,
      documentTextOf: this._documentTextOf,
      hasReads: this._hasReads,
      memoStats: this.memoStats,
      served: this._served,
      rebuilt: this._rebuilt,
      inverse: this._inverse,
    };
    return snapshot;
  }

  override restore(snapshot: SparkdownAnnotatorSnapshot): void {
    super.restore(snapshot);
    const compilation = snapshot as CompilationAnnotatorSnapshot;
    this._globalCallableNames = compilation.globalCallableNames;
    this._globalCallableNamesTree = compilation.globalCallableNamesTree;
    this._checkedGlobalCallableNames = compilation.checkedGlobalCallableNames;
    this._checkedDefineTypeNames = compilation.checkedDefineTypeNames;
    this._documentText = compilation.documentText;
    this._documentTextOf = compilation.documentTextOf;
    this._hasReads = compilation.hasReads;
    this.memoStats = compilation.memoStats;
    this._served = compilation.served;
    this._rebuilt = compilation.rebuilt;
    this._inverse = compilation.inverse;
  }

  private computeGlobalCallableNames(): Set<string> {
    if (this.tree === this._globalCallableNamesTree && this._globalCallableNames) {
      return this._globalCallableNames;
    }
    const set = new Set<string>();
    const tree = this.tree;
    if (tree) {
      for (const node of topLevelNodes(tree)) {
        this.collectGlobalNameAt(node, set);
      }
    }
    this._globalCallableNames = set;
    this._globalCallableNamesTree = this.tree;
    return set;
  }

  staleRanges(): { from: number; to: number }[] {
    const callableNames = this.computeGlobalCallableNames();
    const typeNames = this.computeDefineTypeNames();
    const callableNamesChanged = !sameNames(
      this._checkedGlobalCallableNames,
      callableNames,
    );
    const typeNamesChanged = !sameNames(
      this._checkedDefineTypeNames,
      typeNames,
    );
    if (!callableNamesChanged && !typeNamesChanged && !this._hasReads) {
      return [];
    }
    const stale: { from: number; to: number }[] = [];
    let hasReads = false;
    const iter = this.current.iter();
    while (iter.value) {
      const block = iter.value.type;
      hasReads ||= block.reads !== undefined;
      if (
        (callableNamesChanged &&
          readsDisagree(block.globalCallableReads, callableNames)) ||
        (typeNamesChanged && readsDisagree(block.defineTypeReads, typeNames)) ||
        (block.reads && this.loweringReadsDisagree(block.reads, iter.from))
      ) {
        stale.push({ from: iter.from, to: iter.to });
      }
      iter.next();
    }
    this._hasReads = hasReads;
    return stale;
  }

  private _hasReads = false;

  private loweringReadsDisagree(reads: RecordedRead[], from: number): boolean {
    return reads.some(
      (read) => this.loweringReadAt(read.kind, read.node, from + read.at) !== read.value,
    );
  }

  markDocumentNamesChecked(): void {
    this._checkedGlobalCallableNames = this.computeGlobalCallableNames();
    this._checkedDefineTypeNames = new Set(this.computeDefineTypeNames());
  }

  private computeDefineTypeNames(): ReadonlySet<string> {
    return this._defineTypeNameIndex?.names ?? new Set<string>();
  }

  private bodyLocals(): BodyLocals | undefined {
    const tree = this.tree;
    return tree && bodyLocalsOf(tree, () => this.documentText(), this._luauCache);
  }

  private fileDeclarations(): FileDeclarations | undefined {
    const tree = this.tree;
    return tree && fileDeclarationsOf(tree, () => this.documentText(), this._luauCache);
  }

  private bodyLocalsForLowering(): LowerContext["bodyLocals"] {
    const locals = this.bodyLocals();
    if (!locals) return undefined;
    return {
      answer: takesOffset((name: string, at: number) => locals.answer(name, at)),
      bindingPaths: takesOffset((name: string, at: number) => locals.bindingPaths(name, at)),
      declared: takesOffset((name: string, at: number) => locals.declared(name, at)),
      place: takesOffset((name: string, at: number) => locals.place(name, at)),
      declaredPlace: takesOffset((name: string, at: number) => locals.declaredPlace(name, at)),
    };
  }

  private collectGlobalNameAt(
    node: import("@lezer/common").SyntaxNode,
    set: Set<string>,
  ): void {
    if (node.name === "LuauExternalDeclaration") {
      const content = node.getChild("LuauExternalDeclaration_content");
      const target = content ?? node;
      const found = this.findDescendant(target, "LuauFunctionName");
      if (found) set.add(this.read(found.from, found.to).trim());
      return;
    }
    if (node.name === "LuauFunctionDefinition") {
      if (scopeOf(node, (from, to) => this.read(from, to)) === "local") return;
      const found = this.findDescendant(node, "LuauFunctionName");
      if (found) set.add(this.read(found.from, found.to).trim());
      return;
    }
    if (VARIABLE_DEFINITION_NAMES.has(node.name)) {
      if (/^local\b/.test(this.read(node.from, node.to).trimStart())) return;
      let cur = node.firstChild;
      while (cur) {
        if (VARIABLE_DEFINITION_CONTENT_NAMES.has(cur.name)) {
          let inner = cur.firstChild;
          while (inner) {
            if (isExplicitRuleName(inner.name, "LuauVariableAssignment") && !valueListAssignmentName(inner)) {
              const nameNode = this.findDescendant(inner, "LuauVariableName");
              if (nameNode) set.add(this.read(nameNode.from, nameNode.to).trim());
            }
            inner = inner.nextSibling;
          }
        }
        cur = cur.nextSibling;
      }
    }
  }

  private findDescendant(
    node: import("@lezer/common").SyntaxNode,
    name: string,
  ): import("@lezer/common").SyntaxNode | null {
    let result: import("@lezer/common").SyntaxNode | null = null;
    const cursor = node.cursor();
    if (!cursor.firstChild()) return null;
    do {
      if (cursor.name === name) {
        result = cursor.node;
        break;
      }
      const found = this.findDescendant(cursor.node, name);
      if (found) {
        result = found;
        break;
      }
    } while (cursor.nextSibling());
    return result;
  }

  override enter(
    annotations: Range<SparkdownAnnotation<CompiledBlock>>[],
    nodeRef: SparkdownSyntaxNodeRef,
  ): Range<SparkdownAnnotation<CompiledBlock>>[] {
    if (
      isStatement(nodeRef.node) &&
      nodeRef.name !== "Newline" &&
      nodeRef.name !== "Whitespace" &&
      nodeRef.name !== "ExtraWhitespace" &&
      nodeRef.name !== "OptionalWhitespace" &&
      nodeRef.name !== "RequiredWhitespace" &&
      nodeRef.name !== "FrontMatter"
    ) {
      const host = this.config?.recordLoweringReads
        ? this.config.statementMemo
        : undefined;
      this.memoStats.topLevelAt.push(nodeRef.from);
      let lowered = this.lowerTopLevel(nodeRef, host);
      if (lowered === null) {
        lowered = this.lowerTopLevel(nodeRef, undefined);
      }
      if (lowered !== undefined && lowered !== null) {
        annotations.push(
          SparkdownAnnotation.mark(lowered).range(nodeRef.from, nodeRef.to),
        );
      }
    }
    return annotations;
  }

  memoStats: MemoStats = noMemoStats();

  protected _served = new Set<StatementMemoEntry>();

  get rebuilt(): { from: number; to: number } | null {
    return this._rebuilt;
  }
  set rebuilt(window: { from: number; to: number } | null) {
    this._rebuilt = window;
    if (window) {
      this.memoStats.rebuilt = window;
    }
  }
  protected _rebuilt: { from: number; to: number } | null = null;

  protected _inverse?: ChangeDesc;

  override update(tree: Tree, text: Text, uri?: string): void {
    super.update(tree, text, uri);
    this.memoStats = noMemoStats();
    this._served = new Set();
    this._inverse = undefined;
    this.rebuilt = null;
  }

  override mapState(changes: ChangeDesc): void {
    this._inverse = this.config?.statementMemo?.enabled
      ? changes.invertedDesc
      : undefined;
  }

  settle(relower = false): void {
    this._inverse = undefined;
    this.rebuilt = null;
    if (relower) {
      this._served = new Set();
    }
  }

  protected memoLookup(from: number, to: number): Map<string, StatementMemoEntry> {
    const lookup = new Map<string, StatementMemoEntry>();
    const inverse = this._inverse;
    const oldFrom = inverse ? inverse.mapPos(from, -1) : from;
    const oldTo = inverse ? inverse.mapPos(to, 1) : to;
    this.current.between(oldFrom, oldTo, (f, _t, value) => {
      collectMemos(value.type.statement, f, lookup);
    });
    return lookup;
  }

  protected before(pos: number): number {
    return this._inverse ? this._inverse.mapPos(pos, 1) : pos;
  }

  protected createLowerState(nodeRef: SparkdownSyntaxNodeRef) {
    const text = this.text;
    const chunkStartLine0 = text ? text.lineAt(nodeRef.from).number - 1 : 0;
    const hoistedKnots: ParsedObject[] = [];
    const chunkDiagnostics: InkDiagnostic[] = [];
    const callableNames = this.computeGlobalCallableNames();
    const globalCallableReads = new Map<string, boolean>();
    const typeNames = this.computeDefineTypeNames();
    const defineTypeReads = new Map<string, boolean>();
    const layoutElementNames =
      (this.uri ? this.config?.layoutElementNamesFor?.(this.uri) : undefined) ??
      this.config?.layoutElementNames;
    const layoutElementReads = new Map<string, boolean>();
    const configuredTextFallback =
      (this.uri ? this.config?.textFallbackFor?.(this.uri) : undefined) ??
      this.config?.textFallback ??
      "parenthetical";
    const textFallbackState: { read?: string } = {};
    const reads: RecordedRead[] = [];
    const recording = !!this.config?.recordLoweringReads;
    const statement = recording ? topLevelShape(nodeRef.name, nodeRef.from, nodeRef.to) : undefined;
    const statementStack = statement ? [statement] : undefined;
    const innermost = () => statementStack?.[statementStack.length - 1];
    const ctx: LowerContext = {
      recordRead: recording
        ? (read: LoweringRead) => {
            reads.push({ kind: read.kind, value: read.value, node: read.node, at: read.from - nodeRef.from });
            if (read.kind !== "unreachable") innermost()?.reads.other.push(`${read.kind}:${read.value}`);
          }
        : undefined,
      statementStack,
      filePath: this.uri,
      chunkFrom: nodeRef.from,
      read: (from, to) => this.read(from, to),
      documentText: () => this.documentText(),
      luauCache: this._luauCache,
      lineNumber: (pos) => (text ? text.lineAt(pos).number - 1 - chunkStartLine0 : 0),
      characterNumber: (pos) => (text ? pos - text.lineAt(pos).from : 0),
      config: this.config,
      hoistedKnots,
      functionScopeStack: [],
      loopStack: [],
      diagnostics: chunkDiagnostics,
      bodyLocals: this.bodyLocalsForLowering(),
      fileDeclarations: this.fileDeclarations(),
      globalCallableNames: {
        has: (name) => {
          const found = callableNames.has(name);
          globalCallableReads.set(name, found);
          innermost()?.reads.callable.set(name, found);
          return found;
        },
      },
      defineTypeNames: {
        has: (name) => {
          const found = typeNames.has(name);
          defineTypeReads.set(name, found);
          innermost()?.reads.defineType.set(name, found);
          return found;
        },
      },
      builtinTypeNames: this.config?.builtinTypeNames,
      layoutElementNames: {
        has: (name) => {
          const found = layoutElementNames?.has(name) ?? false;
          layoutElementReads.set(name, found);
          innermost()?.reads.other.push(`layoutElement:${name}=${found}`);
          return found;
        },
      },
      textFallback: () => {
        textFallbackState.read = configuredTextFallback;
        innermost()?.reads.other.push(`textFallback=${configuredTextFallback}`);
        return configuredTextFallback;
      },
      declaredLocalsStack: [],
      functionBindingsStack: [],
      siblingSubFlowNamesStack: [],
      scopeDepth: 0,
    };
    return { ctx, statement, hoistedKnots, chunkDiagnostics, globalCallableReads, defineTypeReads, layoutElementReads, textFallbackState, reads };
  }

  protected finalizeCompiledBlock(
    lowered: CompiledBlock | undefined,
    nodeName: string,
    state: ReturnType<CompilationAnnotator["createLowerState"]>,
    session: StatementMemoSession | undefined,
  ): CompiledBlock | undefined {
    if (!lowered) return lowered;
    if (state.statement) lowered.statement = state.statement;
    if (session && session.served.length > 0) lowered.memoized = session.served;
    if (state.hoistedKnots.length > 0) lowered.hoistedKnots = state.hoistedKnots;
    if (state.globalCallableReads.size > 0) lowered.globalCallableReads = state.globalCallableReads;
    if (state.defineTypeReads.size > 0) lowered.defineTypeReads = state.defineTypeReads;
    if (state.layoutElementReads.size > 0) lowered.layoutElementReads = state.layoutElementReads;
    if (state.textFallbackState.read !== undefined) lowered.textFallbackRead = state.textFallbackState.read;
    if (state.reads.length > 0) {
      lowered.reads = state.reads;
      this._hasReads = true;
    }
    if (state.chunkDiagnostics.length > 0) {
      lowered.diagnostics = [...(lowered.diagnostics ?? []), ...state.chunkDiagnostics];
    }
    lowered.onlyDeclares = onlyDeclares(lowered.content);
    lowered.node = nodeName;
    if (isExplicitRuleName(nodeName, "Tags")) lowered.uuid = "tags";
    return lowered;
  }

  protected lowerTopLevel(
    nodeRef: SparkdownSyntaxNodeRef,
    host: StatementMemoHost | undefined,
  ): CompiledBlock | undefined | null {
    const state = this.createLowerState(nodeRef);
    const session =
      state.statement && host?.enabled
        ? new StatementMemoSession({
            host,
            lookup: this.memoLookup(nodeRef.from, nodeRef.to),
            before: (pos) => this.before(pos),
            rebuilt: this.rebuilt,
            stats: this.memoStats,
            used: this._served,
            askAgain: (kind, node, from) => this.loweringReadAt(kind, node, from),
            unchanged: (from, to) => this._inverse !== undefined && this._inverse.touchesRange(from, to) === false,
          })
        : undefined;
    state.ctx.statementMemo = session;
    let lowered = lower(nodeRef, state.ctx);
    if (session && state.statement && !session.finish(state.statement)) {
      return null;
    }
    const unclosed = validateBlockEnds(
      nodeRef.node,
      state.ctx,
      session ? (node) => session.servedWithoutBlocks(node) : undefined,
    );
    if (unclosed.length > 0) {
      lowered ??= {};
      state.chunkDiagnostics.push(...unclosed);
    }
    return this.finalizeCompiledBlock(lowered, nodeRef.name, state, session);
  }

  protected loweringReadAt(
    kind: LoweringRead["kind"],
    name: string,
    from: number,
  ): string | undefined {
    const text = this.text;
    const tree = this.tree;
    if (!text || !tree) {
      return undefined;
    }
    const readLocal = BODY_LOCAL_READS[kind];
    if (readLocal) return `${name}=${readLocal(this.bodyLocals() ?? NO_BODY_LOCALS, name, from)}`;
    if (kind === "typeDeclaration" || kind === "valueDeclaration") {
      return `${name}=${this.fileDeclarations()?.find(kind, name)?.text ?? ""}`;
    }
    const node = nodeStartingAt(tree, from, name);
    if (!node) {
      return undefined;
    }
    if (kind === "declarationPosition") {
      return nestedDeclarationPosition(node, (a, b) => this.read(a, b)) ?? "";
    }
    const ctx = {
      read: (a: number, b: number) => this.read(a, b),
      lineNumber: (pos: number) => text.lineAt(pos).number - 1,
      characterNumber: (pos: number) => pos - text.lineAt(pos).from,
    };
    return kind === "unreachable"
      ? unreachableRead(node, ctx)
      : continuationRoutingRead(node, ctx);
  }
}
