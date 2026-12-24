import { isExplicitRuleName } from "../../syntax/ruleNames";
import { namesValue } from "../../syntax/alternators";
import { ChangeDesc, MapMode, Range } from "@codemirror/state";
import { getDescendent } from "@impower/textmate-grammar-tree/src/tree/utils/getDescendent";
import { type SyntaxNode, Tree } from "@lezer/common";
import GRAMMAR_DEFINITION from "../../../../language/sparkdown.language-grammar.json";
import type { SparkdownSyntaxNodeRef } from "../../types/documentTypes";
import { VARIABLE_DEFINITION_NAMES, isValueListName, valueListAssignmentName } from "../../syntax/declarations";
import { configKindOf } from "../../syntax/amendSyntax";
import { endsItsLine } from "../../syntax/defineSyntax";
import { type ConfigField, type ConfigValue, readConfigDefine } from "../../lower/define/configDefineReading";
import { AstExprGlobal, AstExprIndexName, AstExprLocal } from "../../typecheck/luau/Ast";
import { SparkdownAnnotation } from "../SparkdownAnnotation";
import { SparkdownAnnotator, type SparkdownAnnotatorSnapshot } from "../SparkdownAnnotator";
import { SemanticDependencies, type Binding, type BindingKind, type SemanticDependenciesSnapshot } from "./SemanticDependencies";

export type SemanticTokenTypes =
  | "namespace"
  | "type"
  | "class"
  | "enum"
  | "interface"
  | "struct"
  | "typeParameter"
  | "parameter"
  | "variable"
  | "property"
  | "enumMember"
  | "event"
  | "function"
  | "method"
  | "macro"
  | "keyword"
  | "modifier"
  | "comment"
  | "string"
  | "number"
  | "regexp"
  | "operator"
  | "decorator";

export type SemanticTokenModifiers =
  | "declaration"
  | "definition"
  | "readonly"
  | "static"
  | "deprecated"
  | "abstract"
  | "async"
  | "modification"
  | "documentation"
  | "defaultLibrary";

export interface SemanticInfo {
  tokenType?: SemanticTokenTypes;
  tokenModifiers?: SemanticTokenModifiers[];
  possibleDivertPath?: boolean;
}

type ScopeFrame = Map<string, { kind: BindingKind; fromStdlib: boolean }>;

const STDLIB_FUNCTIONS =
  (GRAMMAR_DEFINITION.variables.LUAU_STANDARD_LIB_FUNCTIONS as string[]) ?? [];
const STDLIB_NAMESPACES = [
  ...((GRAMMAR_DEFINITION.variables.LUAU_STANDARD_LIB_CONSTANTS as string[]) ??
    []),
  ...((GRAMMAR_DEFINITION.variables.LUAU_STANDARD_LIB_GLOBALS as string[]) ??
    []),
];

function makeGlobalScope(): ScopeFrame {
  const frame: ScopeFrame = new Map();
  for (const n of STDLIB_FUNCTIONS)
    frame.set(n, { kind: "function", fromStdlib: true });
  for (const n of STDLIB_NAMESPACES)
    frame.set(n, { kind: "namespace", fromStdlib: true });
  return frame;
}

const UNBOUND_NAME: SemanticInfo = { tokenType: "variable", tokenModifiers: [] };

function semanticInfo(binding: Binding, declaration: boolean): SemanticInfo {
  const modifiers: SemanticTokenModifiers[] = [];
  if (binding.fromStdlib) modifiers.push("defaultLibrary");
  if (binding.kind === "const-variable") modifiers.push("readonly", "static");
  if (declaration) modifiers.push("declaration");
  return {
    tokenType:
      binding.kind === "function"
        ? "function"
        : binding.kind === "namespace"
          ? "namespace"
          : "variable",
    tokenModifiers: modifiers,
  };
}

function isAtDeclarationSite(node: any): boolean {
  let cur = node?.parent;
  for (let depth = 0; depth < 6 && cur; depth++) {
    if (isExplicitRuleName(cur.name, "LuauVariableAssignment_begin")) return !isValueListName(node);
    if (cur.name === "LuauFunctionDeclarationName") return true;
    if (isExplicitRuleName(cur.name, "LuauAccessPart")) return false;
    if (isExplicitRuleName(cur.name, "LuauFunctionCall_begin")) return false;
    cur = cur.parent;
  }
  return false;
}

function topLevelStart(tree: Tree, pos: number): number {
  const clamped = Math.max(0, Math.min(pos, tree.length));
  let node: SyntaxNode | null = tree.resolveInner(clamped, -1);
  let outermost: SyntaxNode | null = null;
  while (node?.parent) {
    outermost = node;
    node = node.parent;
  }
  return outermost ? Math.min(outermost.from, clamped) : clamped;
}

const DEFINE_FIELD_HOLDERS: ReadonlySet<string> = new Set([
  "LuauDefine_content",
  "LuauDefineBody_content",
  "LuauDefineBlock_content",
]);

const PROPERTY_NAME: SemanticInfo = { tokenType: "property", tokenModifiers: [] };
const REFERENCE_KIND: SemanticInfo = { tokenType: "type", tokenModifiers: [] };
const REFERENCE_NAME: SemanticInfo = { tokenType: "variable", tokenModifiers: ["readonly"] };


const isFieldOfDefine = (property: SyntaxNode | null): boolean =>
  property?.name === "LuauPropertyDefinition" && DEFINE_FIELD_HOLDERS.has(property.parent?.name ?? "");


const isTriviaNode = (node: SyntaxNode): boolean =>
  node.name.includes("Whitespace") || node.name === "Newline" || node.name.includes("Comment");

const ITEM_BOUNDARIES: ReadonlySet<string> = new Set(["LuauCommaSeparator", "LuauSemicolonSeparator", "Newline"]);

function aloneInItem(path: SyntaxNode): boolean {
  for (const step of ["prevSibling", "nextSibling"] as const) {
    let sibling = path[step];
    while (sibling && isTriviaNode(sibling) && sibling.name !== "Newline") sibling = sibling[step];
    if (sibling && !ITEM_BOUNDARIES.has(sibling.name) && !(step === "prevSibling" && endsItsLine(sibling))) return false;
  }
  return true;
}

function isWholeFieldValue(path: SyntaxNode): boolean {
  const holder = path.parent;
  if (holder?.name === "LuauDefineBlock_content") return aloneInItem(path);
  if (holder?.name !== "LuauAssignmentOperation_content") return false;
  for (let sibling = holder.firstChild; sibling; sibling = sibling.nextSibling) {
    const isPath = sibling.from === path.from && sibling.to === path.to && sibling.name === path.name;
    if (!isPath && sibling.name !== "LuauAssignmentOperator" && !isTriviaNode(sibling)) return false;
  }
  let property: SyntaxNode | null = holder.parent;
  while (property && property.name !== "LuauPropertyDefinition") {
    if (property.name === "LuauTable" || property.name === "LuauDefineBlock") return false;
    property = property.parent;
  }
  return isFieldOfDefine(property);
}

interface ConfigToken {
  from: number;
  to: number;
  info: SemanticInfo;
}

function configDefineTokens(fields: ConfigField[], read: (from: number, to: number) => string): ConfigToken[] {
  const tokens: ConfigToken[] = [];
  const valueTokens = (value: ConfigValue) => {
    if (value.kind === "table") {
      tokens.push(...configDefineTokens(value.fields, read));
      return;
    }
    const { expr, span } = value;
    if (!(expr instanceof AstExprIndexName) || expr.op !== "." || !(expr.expr instanceof AstExprGlobal || expr.expr instanceof AstExprLocal)) return;
    const text = read(span.from, span.to);
    const dot = text.indexOf(".");
    const kind = text.slice(0, dot).trimEnd();
    const name = text.slice(dot + 1);
    const nameFrom = span.from + dot + 1 + (name.length - name.trimStart().length);
    tokens.push({ from: span.from, to: span.from + kind.length, info: REFERENCE_KIND });
    tokens.push({ from: nameFrom, to: nameFrom + name.trim().length, info: REFERENCE_NAME });
  };
  for (const field of fields) {
    if (field.kind !== "item") {
      const keyText = read(field.keySpan.from, field.keySpan.to);
      const at = keyText.indexOf(field.key);
      if (!keyText.startsWith("(") && at >= 0) {
        tokens.push({ from: field.keySpan.from + at, to: field.keySpan.from + at + field.key.length, info: PROPERTY_NAME });
      }
    }
    if (field.kind !== "pending") valueTokens(field.value);
  }
  return tokens.filter((token) => token.to > token.from);
}

function referenceParts(name: SyntaxNode): [SyntaxNode, SyntaxNode] | null {
  let path: SyntaxNode | null = name.parent;
  for (let depth = 0; path && depth < 6 && path.name !== "LuauAccessPath"; depth += 1) path = path.parent;
  if (!path || path.name !== "LuauAccessPath" || !isWholeFieldValue(path)) return null;
  let content = path.firstChild;
  while (content && content.name !== "LuauAccessPath_content") content = content.nextSibling;
  const parts: SyntaxNode[] = [];
  for (let part = content?.firstChild ?? null; part; part = part.nextSibling) {
    if (part.name === "LuauAccessPart") parts.push(part);
  }
  const head = parts[0]?.firstChild;
  if (parts.length !== 2 || head?.name !== "LuauVariable" || head.nextSibling) return null;
  return [parts[0]!, parts[1]!];
}

type PrimedScopes = {
  blockStart: number;
  upTo: number;
  frames: ScopeFrame[];
  pendingDeclKind: "variable" | "const-variable" | null;
} | null;

interface SemanticAnnotatorSnapshot extends SparkdownAnnotatorSnapshot {
  dependencies: SemanticDependenciesSnapshot;
  globalDecls: { from: number; name: string; kind: BindingKind }[];
  primed: PrimedScopes;
  windowFrom: number;
  windowTo: number;
}

export class SemanticAnnotator extends SparkdownAnnotator<
  SparkdownAnnotation<SemanticInfo>
> {
  private dependencies = new SemanticDependencies();
  private bindingNode: SyntaxNode | null = null;
  scopeStack: ScopeFrame[] = [makeGlobalScope()];

  pendingDeclKind: "variable" | "const-variable" | null = null;

  protected priming = false;

  protected globalDecls: {
    from: number;
    name: string;
    kind: BindingKind;
  }[] = [];

  protected windowFrom = 0;
  protected windowTo = 0;

  protected primed: PrimedScopes = null;

  override snapshot(): SparkdownAnnotatorSnapshot {
    const snapshot: SemanticAnnotatorSnapshot = {
      ...super.snapshot(),
      dependencies: this.dependencies.snapshot(),
      globalDecls: this.globalDecls,
      primed: this.primed,
      windowFrom: this.windowFrom,
      windowTo: this.windowTo,
    };
    return snapshot;
  }

  override restore(snapshot: SparkdownAnnotatorSnapshot): void {
    super.restore(snapshot);
    const semantic = snapshot as SemanticAnnotatorSnapshot;
    this.dependencies.restore(semantic.dependencies);
    this.globalDecls = semantic.globalDecls;
    this.primed = semantic.primed;
    this.windowFrom = semantic.windowFrom;
    this.windowTo = semantic.windowTo;
  }

  override begin(iterateFrom: number, iterateTo: number): void {
    this.configTokens = new Set();
    if (iterateFrom === 0 && iterateTo === this.tree?.length) {
      this.dependencies = new SemanticDependencies();
    }
    this.dependencies.begin();
    this.scopeStack = [makeGlobalScope()];
    this.pendingDeclKind = null;
    this.windowFrom = iterateFrom;
    this.windowTo = iterateTo;
    if (iterateFrom > 0 && this.tree) {
      this.primeScopes(this.tree, iterateFrom);
    }
  }

  override end(): void {
    const replaced = new Set<string>();
    const add: Range<SparkdownAnnotation<SemanticInfo>>[] = [];
    this.globalDecls = this.dependencies.finish(
      this.windowFrom,
      this.windowTo,
      makeGlobalScope(),
      (site, binding) => {
        replaced.add(`${site.from}:${site.to}`);
        if (binding) {
          add.push(
            SparkdownAnnotation.mark(semanticInfo(binding, site.declaration))
              .range(site.from, site.to),
          );
        } else if (site.nameFallback) {
          add.push(SparkdownAnnotation.mark(UNBOUND_NAME).range(site.from, site.to));
        }
      },
    );
    if (replaced.size) {
      this.current = this.current.update({
        filter: (from, to, value) =>
          !replaced.has(`${from}:${to}`) ||
          !!value.type?.possibleDivertPath ||
          value.type?.tokenType === "class",
        add,
        sort: true,
      });
    }
  }

  override mapState(changes: ChangeDesc): void {
    this.dependencies.map(changes);
    if (this.primed) {
      const upTo = this.primed.upTo;
      let reachedBehind = false;
      changes.iterChangedRanges((fromA, _toA, fromB) => {
        if (fromA < upTo || fromB < upTo) {
          reachedBehind = true;
        }
      });
      if (reachedBehind) {
        this.primed = null;
      }
    }
    const mapped: typeof this.globalDecls = [];
    for (const decl of this.globalDecls) {
      const from = changes.mapPos(decl.from, -1, MapMode.TrackDel);
      if (from != null) {
        mapped.push({ ...decl, from });
      }
    }
    this.globalDecls = mapped;
  }

  protected primeScopes(tree: Tree, upTo: number): void {
    const globals = this.scopeStack[0]!;
    for (const decl of this.globalDecls) {
      if (decl.from >= upTo) {
        break;
      }
      globals.set(decl.name, { kind: decl.kind, fromStdlib: false });
    }
    const from = topLevelStart(tree, upTo);
    if (from >= upTo) {
      return;
    }
    if (this.primed?.upTo === upTo && this.primed.blockStart === from) {
      this.scopeStack = this.primed.frames.map((frame) => new Map(frame));
      this.pendingDeclKind = this.primed.pendingDeclKind;
      return;
    }
    const discard: Range<SparkdownAnnotation<SemanticInfo>>[] = [];
    this.priming = true;
    try {
      this.replayScopes(tree, from, upTo, discard);
    } finally {
      this.priming = false;
    }
    this.primed = {
      blockStart: from,
      upTo,
      frames: this.scopeStack.map((frame) => new Map(frame)),
      pendingDeclKind: this.pendingDeclKind,
    };
  }

  private replayScopes(
    tree: Tree,
    startAt: number,
    upTo: number,
    discard: Range<SparkdownAnnotation<SemanticInfo>>[],
  ): void {
    tree.iterate({
      from: startAt,
      to: upTo,
      enter: (nodeRef) => {
        this.enter(discard, nodeRef as SparkdownSyntaxNodeRef);
        discard.length = 0;
        if (nodeRef.to > upTo) {
          return undefined;
        }
        if (
          nodeRef.name === "LuauFunctionDefinition" &&
          this.pendingDeclKind === null
        ) {
          this.leave(discard, nodeRef as SparkdownSyntaxNodeRef);
          discard.length = 0;
          return false;
        }
        return undefined;
      },
      leave: (nodeRef) => {
        if (nodeRef.to > upTo) {
          return;
        }
        this.leave(discard, nodeRef as SparkdownSyntaxNodeRef);
        discard.length = 0;
      },
    });
  }

  lookupBinding(
    name: string,
  ): { kind: BindingKind; fromStdlib: boolean } | null {
    for (let i = this.scopeStack.length - 1; i >= 0; i--) {
      const v = this.scopeStack[i]!.get(name);
      if (v) return v;
    }
    return null;
  }

  bindInCurrentScope(name: string, kind: BindingKind): void {
    if (!name) return;
    const frame = this.scopeStack[this.scopeStack.length - 1];
    if (!frame) return;
    frame.set(name, { kind, fromStdlib: false });
    if (!this.priming && this.bindingNode) {
      this.dependencies.bind(this.bindingNode, name, kind);
    }
  }

  private enterScopeBindings(nodeRef: SparkdownSyntaxNodeRef): void {
    if (nodeRef.name === "LuauFunctionDefinition") {
      const declName = getDescendent("LuauFunctionDeclarationName", nodeRef.node);
      const nameNode = declName ? getDescendent("LuauFunctionName", declName) : null;
      const name = nameNode ? this.read(nameNode.from, nameNode.to).trim() : "";
      if (name) this.bindInCurrentScope(name, "function");
      this.scopeStack.push(new Map());
    }
    if (nodeRef.name === "LuauFunctionTypeDeclaration") {
      this.scopeStack.push(new Map());
    }
    if (nodeRef.name === "LuauFunctionParameter") {
      const name = this.read(nodeRef.from, nodeRef.to).trim();
      if (name) this.bindInCurrentScope(name, "variable");
    }
    if (VARIABLE_DEFINITION_NAMES.has(nodeRef.name)) {
      const scopeNode = getDescendent("LuauScopeModifier", nodeRef.node);
      const scopeText = scopeNode ? this.read(scopeNode.from, scopeNode.to).trim() : "";
      this.pendingDeclKind = scopeText === "const" ? "const-variable" : "variable";
    }
    if (
      isExplicitRuleName(nodeRef.name, "LuauVariableAssignment") &&
      this.pendingDeclKind &&
      !valueListAssignmentName(nodeRef.node)
    ) {
      const nameNode = getDescendent("LuauVariableName", nodeRef.node);
      const name = nameNode ? this.read(nameNode.from, nameNode.to).trim() : "";
      if (name) {
        const kind: BindingKind = getDescendent("LuauFunctionDefinition", nodeRef.node)
          ? "function"
          : this.pendingDeclKind;
        this.bindInCurrentScope(name, kind);
      }
    }
  }

  private emitIdentifierAnnotation(
    annotations: Range<SparkdownAnnotation<SemanticInfo>>[],
    nodeRef: SparkdownSyntaxNodeRef,
  ): void {
    if (
      nodeRef.name === "LuauStdLibFunctions" ||
      nodeRef.name === "LuauStdLibConstants" ||
      nodeRef.name === "LuauVariableName" ||
      nodeRef.name === "LuauFunctionName"
    ) {
      const name = this.read(nodeRef.from, nodeRef.to).trim();
      const binding = this.lookupBinding(name);
      const declaration =
        (nodeRef.name === "LuauVariableName" || nodeRef.name === "LuauFunctionName") &&
        isAtDeclarationSite(nodeRef.node);
      this.dependencies.reference(nodeRef.node, name, declaration);
      if (binding) {
        annotations.push(SparkdownAnnotation.mark(semanticInfo(binding, declaration)).range(nodeRef.from, nodeRef.to));
      }
    }
    if (nodeRef.name === "LuauControlKeyword" && namesValue(nodeRef.node)) {
      const name = this.read(nodeRef.from, nodeRef.to).trim();
      const binding = this.lookupBinding(name);
      this.dependencies.reference(nodeRef.node, name, false, true);
      annotations.push(
        SparkdownAnnotation.mark<SemanticInfo>(binding ? semanticInfo(binding, false) : UNBOUND_NAME).range(
          nodeRef.from,
          nodeRef.to,
        ),
      );
    }
  }

  private emitSemanticAnnotations(
    annotations: Range<SparkdownAnnotation<SemanticInfo>>[],
    nodeRef: SparkdownSyntaxNodeRef,
  ): void {
    if (nodeRef.name === "LuauDefine") {
      this.configTokens = new Set();
      const read = (from: number, to: number) => this.read(from, to) ?? "";
      const reading = readConfigDefine(nodeRef.node, read);
      for (const token of reading ? configDefineTokens(reading.fields, read) : []) {
        annotations.push(SparkdownAnnotation.mark<SemanticInfo>(token.info).range(token.from, token.to));
        this.configTokens.add(`${token.from}:${token.to}`);
      }
    }
    if (this.configTokens.has(`${nodeRef.from}:${nodeRef.to}`)) return;
    const defineToken = this.defineFieldToken(nodeRef.node);
    if (defineToken) {
      annotations.push(SparkdownAnnotation.mark<SemanticInfo>(defineToken).range(nodeRef.from, nodeRef.to));
      return;
    }
    this.emitIdentifierAnnotation(annotations, nodeRef);
    if (
      nodeRef.name === "SceneDeclarationName" ||
      nodeRef.name === "BranchDeclarationName" ||
      nodeRef.name === "LabelDeclarationName"
    ) {
      annotations.push(
        SparkdownAnnotation.mark<SemanticInfo>({ tokenType: "class", tokenModifiers: ["declaration"] }).range(
          nodeRef.from,
          nodeRef.to,
        ),
      );
    }
    if (nodeRef.name === "DivertPart" || nodeRef.name === "LuauSparkleEventHandlerName") {
      annotations.push(SparkdownAnnotation.mark<SemanticInfo>({ possibleDivertPath: true }).range(nodeRef.from, nodeRef.to));
    }
  }

  override enter(
    annotations: Range<SparkdownAnnotation<SemanticInfo>>[],
    nodeRef: SparkdownSyntaxNodeRef,
  ): Range<SparkdownAnnotation<SemanticInfo>>[] {
    this.bindingNode = nodeRef.node;
    this.enterScopeBindings(nodeRef);
    if (!this.priming) {
      this.emitSemanticAnnotations(annotations, nodeRef);
    }
    return annotations;
  }

  private configTokens = new Set<string>();

  private defineFieldToken(node: SyntaxNode): SemanticInfo | null {
    if (node.name !== "LuauVariableName" && node.name !== "LuauPropertyName") return null;
    const read = (from: number, to: number) => this.read(from, to) ?? "";
    for (let parent = node.parent; parent; parent = parent.parent) {
      if (parent.name === "LuauDefine") {
        if (configKindOf(parent, read)) return null;
        break;
      }
    }
    const parts = referenceParts(node);
    if (!parts) return null;
    const accessor = getDescendent("LuauAccessorOperator", parts[1]);
    if (!accessor || this.read(accessor.from, accessor.to) !== ".") return null;
    if (parts[0].from <= node.from && node.to <= parts[0].to) return REFERENCE_KIND;
    return parts[1].from <= node.from && node.to <= parts[1].to ? REFERENCE_NAME : null;
  }

  override leave(
    annotations: Range<SparkdownAnnotation<SemanticInfo>>[],
    nodeRef: SparkdownSyntaxNodeRef,
  ): Range<SparkdownAnnotation<SemanticInfo>>[] {
    if (nodeRef.name === "LuauDefine") {
      this.configTokens = new Set();
    }
    if (
      (nodeRef.name === "LuauFunctionDefinition" ||
        nodeRef.name === "LuauFunctionTypeDeclaration") &&
      this.scopeStack.length > 1
    ) {
      this.scopeStack.pop();
    }
    if (VARIABLE_DEFINITION_NAMES.has(nodeRef.name)) {
      this.pendingDeclKind = null;
    }
    return annotations;
  }
}
