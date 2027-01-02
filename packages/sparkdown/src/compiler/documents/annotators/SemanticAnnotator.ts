import { isExplicitRuleName } from "../../syntax/ruleNames";
import { namesValue } from "../../syntax/alternators";
import { ChangeDesc, Range } from "@codemirror/state";
import { getDescendent } from "@impower/textmate-grammar-tree/src/tree/utils/getDescendent";
import type { SyntaxNode } from "@lezer/common";
import GRAMMAR_DEFINITION from "../../../../language/sparkdown.language-grammar.json";
import type { SparkdownSyntaxNodeRef } from "../../types/documentTypes";
import { VARIABLE_DEFINITION_NAMES, isValueListName, valueListAssignmentName } from "../../syntax/declarations";
import { configKindOf } from "../../syntax/amendSyntax";
import { endsItsLine } from "../../syntax/defineSyntax";
import { pictureReferenceAround } from "../../syntax/luauTreeHelpers";
import { type ConfigField, type ConfigValue, readConfigDefine } from "../../lower/define/configDefineReading";
import { AstExprGlobal, AstExprIndexName, AstExprLocal, AstExprSparkdownPicture } from "../../typecheck/luau/Ast";
import { SparkdownAnnotation } from "../SparkdownAnnotation";
import { SparkdownAnnotator, type SparkdownAnnotatorSnapshot } from "../SparkdownAnnotator";
import { namesPicture } from "../stylePictureProp";
import {
  FUNCTION_SCOPE_NAMES,
  GLOBAL_SCOPE,
  type Binding,
  type BindingKind,
  type Declaration,
  SemanticDependencies,
  type SemanticDependenciesSnapshot,
} from "./SemanticDependencies";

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

interface ScopeFrame {
  scope: number;
  bindings: Map<string, Binding>;
}

const STDLIB_FUNCTIONS =
  (GRAMMAR_DEFINITION.variables.LUAU_STANDARD_LIB_FUNCTIONS as string[]) ?? [];
const STDLIB_NAMESPACES = [
  ...((GRAMMAR_DEFINITION.variables.LUAU_STANDARD_LIB_CONSTANTS as string[]) ??
    []),
  ...((GRAMMAR_DEFINITION.variables.LUAU_STANDARD_LIB_GLOBALS as string[]) ??
    []),
];

function standardLibrary(): Map<string, Binding> {
  const bindings = new Map<string, Binding>();
  for (const n of STDLIB_FUNCTIONS)
    bindings.set(n, { kind: "function", fromStdlib: true });
  for (const n of STDLIB_NAMESPACES)
    bindings.set(n, { kind: "namespace", fromStdlib: true });
  return bindings;
}

const globalFrame = (): ScopeFrame => ({ scope: GLOBAL_SCOPE, bindings: standardLibrary() });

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
    const { span } = value;
    const picture = value.expr instanceof AstExprSparkdownPicture ? value.expr : undefined;
    const expr = picture?.base ?? value.expr;
    if (!(expr instanceof AstExprIndexName) || expr.op !== "." || !(expr.expr instanceof AstExprGlobal || expr.expr instanceof AstExprLocal)) return;
    const text = read(span.from, span.to);
    const dot = text.indexOf(".");
    const kind = text.slice(0, dot).trimEnd();
    const name = picture?.name ?? text.slice(dot + 1);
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

interface SemanticAnnotatorSnapshot extends SparkdownAnnotatorSnapshot {
  dependencies: SemanticDependenciesSnapshot;
}

export class SemanticAnnotator extends SparkdownAnnotator<
  SparkdownAnnotation<SemanticInfo>
> {
  private dependencies = new SemanticDependencies();
  private scopeStack: ScopeFrame[] = [globalFrame()];
  private definitionKinds: BindingKind[] = [];
  private declaredBefore: readonly Declaration[] = [];
  private declaredBeforeRead = 0;
  private windowFrom = 0;
  private windowTo = 0;

  override snapshot(): SparkdownAnnotatorSnapshot {
    const snapshot: SemanticAnnotatorSnapshot = {
      ...super.snapshot(),
      dependencies: this.dependencies.snapshot(),
    };
    return snapshot;
  }

  override restore(snapshot: SparkdownAnnotatorSnapshot): void {
    super.restore(snapshot);
    this.dependencies.restore((snapshot as SemanticAnnotatorSnapshot).dependencies);
  }

  override begin(iterateFrom: number, iterateTo: number): void {
    this.configTokens = new Set();
    if (iterateFrom === 0 && iterateTo === this.tree?.length) {
      this.dependencies = new SemanticDependencies();
    }
    this.dependencies.begin();
    this.scopeStack = [globalFrame()];
    this.definitionKinds = [];
    this.windowFrom = iterateFrom;
    this.windowTo = iterateTo;
    this.declaredBefore = this.dependencies.declaredBefore(iterateFrom);
    this.declaredBeforeRead = 0;
  }

  override end(): void {
    const replaced = new Set<string>();
    const add: Range<SparkdownAnnotation<SemanticInfo>>[] = [];
    this.dependencies.finish(
      this.windowFrom,
      this.windowTo,
      standardLibrary(),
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
  }

  private bindDeclaredBefore(at: number): void {
    for (; this.declaredBeforeRead < this.declaredBefore.length; this.declaredBeforeRead += 1) {
      const { from, scope, name, kind } = this.declaredBefore[this.declaredBeforeRead]!;
      if (from >= at) return;
      this.scopeStack.find((frame) => frame.scope === scope)?.bindings.set(name, { kind, fromStdlib: false });
    }
  }

  private lookupBinding(name: string): Binding | null {
    for (let i = this.scopeStack.length - 1; i >= 0; i--) {
      const v = this.scopeStack[i]!.bindings.get(name);
      if (v) return v;
    }
    return null;
  }

  private bindInCurrentScope(node: SyntaxNode, name: string, kind: BindingKind): void {
    this.scopeStack.at(-1)!.bindings.set(name, { kind, fromStdlib: false });
    this.dependencies.bind(node, name, kind);
  }

  private enterScopeBindings(nodeRef: SparkdownSyntaxNodeRef): void {
    if (nodeRef.name === "LuauFunctionDefinition") {
      const declName = getDescendent("LuauFunctionDeclarationName", nodeRef.node);
      const nameNode = declName ? getDescendent("LuauFunctionName", declName) : null;
      const name = nameNode ? this.read(nameNode.from, nameNode.to).trim() : "";
      if (name) this.bindInCurrentScope(nodeRef.node, name, "function");
    }
    if (FUNCTION_SCOPE_NAMES.has(nodeRef.name)) {
      this.scopeStack.push({ scope: nodeRef.from, bindings: new Map() });
      if (nodeRef.to > this.windowTo) this.dependencies.scopeEndsPast(nodeRef.from, nodeRef.to);
    }
    if (nodeRef.name === "LuauFunctionParameter") {
      const name = this.read(nodeRef.from, nodeRef.to).trim();
      if (name) this.bindInCurrentScope(nodeRef.node, name, "variable");
    }
    if (VARIABLE_DEFINITION_NAMES.has(nodeRef.name)) {
      const scopeNode = getDescendent("LuauScopeModifier", nodeRef.node);
      const scopeText = scopeNode ? this.read(scopeNode.from, scopeNode.to).trim() : "";
      this.definitionKinds.push(scopeText === "const" ? "const-variable" : "variable");
    }
    const definitionKind = this.definitionKinds.at(-1);
    if (
      isExplicitRuleName(nodeRef.name, "LuauVariableAssignment") &&
      definitionKind &&
      !valueListAssignmentName(nodeRef.node)
    ) {
      const nameNode = getDescendent("LuauVariableName", nodeRef.node);
      const name = nameNode ? this.read(nameNode.from, nameNode.to).trim() : "";
      if (name) {
        const kind: BindingKind = getDescendent("LuauFunctionDefinition", nodeRef.node)
          ? "function"
          : definitionKind;
        this.bindInCurrentScope(nodeRef.node, name, kind);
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
    if (!pictureReferenceAround(nodeRef.node)) this.emitIdentifierAnnotation(annotations, nodeRef);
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
    this.bindDeclaredBefore(nodeRef.from);
    this.enterScopeBindings(nodeRef);
    this.emitSemanticAnnotations(annotations, nodeRef);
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
    const picture = pictureReferenceAround(node);
    if (picture && !namesPicture(picture, read)) return null;
    if (picture && (picture.name === "LuauSparklePictureReference" || isWholeFieldValue(picture))) {
      return node.name === "LuauVariableName" ? REFERENCE_KIND : REFERENCE_NAME;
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
    if (FUNCTION_SCOPE_NAMES.has(nodeRef.name)) {
      this.scopeStack.pop();
    }
    if (VARIABLE_DEFINITION_NAMES.has(nodeRef.name)) {
      this.definitionKinds.pop();
    }
    return annotations;
  }
}
