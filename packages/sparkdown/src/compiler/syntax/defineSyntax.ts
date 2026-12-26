import type { SyntaxNode, Tree } from "@lezer/common";
import type { LinkedNode, NodeOf, SyntaxNodeLike } from "@impower/textmate-grammar-tree/src/tree/types/SyntaxNodeLike";
import { braceBodyHolds } from "./braceBlocks";
import { getDescendent } from "@impower/textmate-grammar-tree/src/tree/utils/getDescendent";
import { findChildByName, findFrom } from "./cstTraversal";
import { nodeNameSet, type NameSet } from "./ruleNames";
import {
  containerValueNodes,
  endsLine,
  followsDanglingDot,
  followsMissingValue,
  findOwnDeclarationName,
  isInVarargFunction,
  isLineContinuation,
  isSyntaxTrivia,
  isTrivia,
  lastSignificantLeaf,
  lineBreakValues,
  TRIVIA_BEFORE_STATEMENT,
} from "./luauTreeHelpers";
import { REASSIGNMENT_NAMES, UNREAD_TOKENS } from "./ruleNames";
import { endKeywordOf } from "./storyBlocks";

const DEFINE_MEMBER_CONTENT =nodeNameSet(["LuauDefine_content", "LuauDefineBody_content"]);

export const OWN_KEYWORD_KINDS: ReadonlySet<string> = new Set(["layout", "screen", "component"]);

export const DEFINE_ASSET_TYPES = ["image", "layeredimage", "filteredimage"];

export const DEFINE_MEMBER_KINDS = ["color", "framing", "ease", "animation"];

export const hasTypedValueCheck = (kind: string): boolean =>
  DEFINE_ASSET_TYPES.includes(kind) || DEFINE_MEMBER_KINDS.includes(kind);

export const isPictureKind = (kind: string): boolean => kind === "image";

export const isTreeEntry = (type: string, entry: object | undefined): boolean =>
  entry !== undefined && OWN_KEYWORD_KINDS.has(type);

const OWN_KEYWORD_NODES: Readonly<Record<string, string>> = {
  LuauLayout: "LuauLayoutKeyword",
  LuauScreen: "LuauScreenKeyword",
  LuauComponent: "LuauComponentKeyword",
};

export const isOwnKeywordDeclaration = (name: string): boolean => Object.hasOwn(OWN_KEYWORD_NODES, name);

export const ownKeywordNode = (declaration: SyntaxNodeLike): SyntaxNodeLike | undefined =>
  isOwnKeywordDeclaration(declaration.name)
    ? getDescendent(OWN_KEYWORD_NODES[declaration.name]!, declaration)
    : undefined;

export type ConfigDefineKind = "style" | "animation" | "theme" | "framing" | "morph" | "texteffect";

const CONFIG_DEFINE_KINDS: ReadonlySet<string> = new Set<ConfigDefineKind>([
  "style",
  "animation",
  "theme",
  "framing",
  "morph",
  "texteffect",
]);

export function isConfigDefineKind(kind: string): kind is ConfigDefineKind {
  return CONFIG_DEFINE_KINDS.has(kind);
}

export function configKindAt(
  stack: readonly SyntaxNode[],
  read: (from: number, to: number) => string,
): ConfigDefineKind | null {
  for (const node of stack) {
    if (node.name === "LuauDefine") return configDefineBodyKind(node, read);
  }
  return null;
}

export function configDefineKind(
  define: SyntaxNodeLike,
  read: (from: number, to: number) => string,
): ConfigDefineKind | null {
  const kind = defineWrittenKindNode(define);
  const text = kind ? read(kind.from, kind.to).trim() : "";
  return isConfigDefineKind(text) ? text : null;
}

export function configDefineBodyKind(
  define: SyntaxNodeLike,
  read: (from: number, to: number) => string,
): ConfigDefineKind | null {
  const explicit = configDefineKind(define, read);
  if (explicit) return explicit;
  const header = defineHeader(define);
  if (!header || writtenKindOf(header) || getDescendent("LuauDefineParentName", header)) return null;
  const name = getDescendent("LuauDefineName", header);
  const text = name ? read(name.from, name.to).trim() : "";
  return isConfigDefineKind(text) ? text : null;
}

export function configDefineBodyKindAround(
  node: SyntaxNodeLike,
  read: (from: number, to: number) => string,
): ConfigDefineKind | null {
  for (let parent = node.parent; parent; parent = parent.parent) {
    if (parent.name === "LuauDefine") return configDefineBodyKind(parent, read);
  }
  return null;
}

type NodeStep = <N extends SyntaxNodeLike>(node: N) => NodeOf<N> | null;

type OptionalNodeStep = <N extends SyntaxNodeLike>(node: N | null | undefined) => NodeOf<N> | null;

const bodyOf = (define: LinkedNode): LinkedNode | null => {
  const content = findChildByName(define, "LuauDefine_content");
  for (let child = content?.firstChild ?? null; child; child = child.nextSibling) {
    if (child.name === "LuauDefineBody") return child;
  }
  return null;
};

const headerOf = (define: LinkedNode): LinkedNode | null => {
  const begin = findChildByName(define, "LuauDefine_begin");
  return (begin && getDescendent("LuauDefineNameAndInheritance", begin)) ?? null;
};

const writtenKindOf = (header: LinkedNode | null | undefined): LinkedNode | null =>
  (header && getDescendent("LuauDefineKindName", header)) ?? null;

const kindOfHeader = (header: LinkedNode | null | undefined): LinkedNode | null =>
  writtenKindOf(header) ?? (header && getDescendent("LuauDefineParentName", header)) ?? null;

export const defineBody = bodyOf as NodeStep;

export const defineMemberContent = ((define: LinkedNode): LinkedNode | null => {
  const body = bodyOf(define);
  return body ? findChildByName(body, "LuauDefineBody_content") : findChildByName(define, "LuauDefine_content");
}) as NodeStep;

export const defineOfMemberContent = ((content: LinkedNode): LinkedNode | null => {
  if (content.name === "LuauDefine_content") return content.parent;
  if (content.name === "LuauDefineBody_content") return content.parent?.parent?.parent ?? null;
  return null;
}) as NodeStep;

export function isDefineMemberContent(node: SyntaxNodeLike | null | undefined): boolean {
  return !!node && DEFINE_MEMBER_CONTENT.has(node.name);
}

export const defineHeader = headerOf as NodeStep;

export const defineKindNode = ((define: LinkedNode): LinkedNode | null => kindOfHeader(headerOf(define))) as NodeStep;

export const defineWrittenKindNode = ((define: LinkedNode): LinkedNode | null => writtenKindOf(headerOf(define))) as NodeStep;

export function readsLineVarargs(
  node: SyntaxNodeLike,
  read: (from: number, to: number) => string,
  builtinTypes: NameSet | undefined,
): boolean {
  if (!isInVarargFunction(node) || configDefineBodyKindAround(node, read)) return false;
  let define: SyntaxNodeLike | null = node;
  while (define && define.name !== "LuauDefine") define = define.parent;
  const header = define ? defineHeader(define) : null;
  const type = define && header ? (defineKindNode(define) ?? getDescendent("LuauDefineName", header)) : null;
  return !!type && !builtinTypes?.has(read(type.from, type.to).trim());
}

export const defineParentNode = ((define: LinkedNode): LinkedNode | null => {
  const header = headerOf(define);
  return (writtenKindOf(header) && getDescendent("LuauDefineParentName", header!)) ?? null;
}) as NodeStep;

export const unreadHeaderToken = ((define: LinkedNode): LinkedNode | null => {
  const begin = findChildByName(define, "LuauDefine_begin");
  const unread = begin && getDescendent("LuauDefineUnreadHeader", begin);
  if (!unread) return null;
  const capture = unread.firstChild ?? unread;
  return capture.firstChild ?? capture;
}) as NodeStep;

export const firstUnexpectedHeaderToken = ((define: LinkedNode): LinkedNode | null => {
  const unread = unreadHeaderToken(define);
  if (unread) return unread as LinkedNode;
  let first = findChildByName(define, "LuauDefine_content")?.firstChild ?? null;
  while (first && first.name !== "LuauDefineBody" && isSyntaxTrivia(first)) {
    first = first.nextSibling;
  }
  return first;
}) as NodeStep;

export const headerKindNode = kindOfHeader as OptionalNodeStep;

export function parenKeyText(keyNode: SyntaxNodeLike, read: (from: number, to: number) => string): string {
  const text = getDescendent("LuauDefineParenKeyText", keyNode as LinkedNode);
  return text ? read(text.from, text.to).trim() : "";
}

export const propertyKeyNode = ((property: LinkedNode): LinkedNode | null => {
  const content = findChildByName(property, "LuauPropertyDefinition_content");
  if (!content) return null;
  const block = findChildByName(content, "LuauDefineBlockAssignment");
  const begin = block ? findChildByName(block, "LuauDefineBlockAssignment_begin") : null;
  if (begin) {
    return getDescendent(["LuauDefineParenKey", "LuauTableIndexDeclaration", "LuauVariableName", "LuauDefineKeywordKey"], begin) ?? null;
  }
  const paren = findChildByName(content, "LuauDefineParenKeyAssignment");
  return paren ? (getDescendent("LuauDefineParenKey", paren) ?? null) : null;
}) as NodeStep;

const OWN_OPERATION_NAMES: (
  | "LuauAssignmentOperation"
  | "LuauSparkdownExplicitAssignmentOperation"
  | "LuauPropertyColonOperation"
)[] = [
  "LuauAssignmentOperation",
  "LuauSparkdownExplicitAssignmentOperation",
  "LuauPropertyColonOperation",
];
const OWN_OPERATIONS = nodeNameSet(OWN_OPERATION_NAMES);

function ownAssignmentOperation(property: SyntaxNodeLike, content: SyntaxNodeLike): SyntaxNodeLike | null {
  const keyEnd = propertyKeyEnd(property);
  if (keyEnd > content.from) {
    return findFrom(content, (node) => node.from >= keyEnd && OWN_OPERATIONS.has(node.name));
  }
  for (let child = content.firstChild; child; child = child.nextSibling) {
    if (OWN_OPERATIONS.has(child.name)) return child;
    if (child.name === "LuauDefineBlockAssignment") return null;
    const inner: SyntaxNodeLike | undefined = getDescendent(OWN_OPERATION_NAMES, child);
    if (inner) return inner;
  }
  return null;
}

export const compoundOperator = ((property: LinkedNode, read: (from: number, to: number) => string): LinkedNode | null => {
  const content = findChildByName(property, "LuauPropertyDefinition_content");
  const operation = content && ownAssignmentOperation(property, content);
  const operator = operation && getDescendent("LuauAssignmentOperator", operation as LinkedNode);
  const symbol = operator ? (findChildByName(operator, "LuauAssignmentOperator_begin")?.firstChild ?? null) : null;
  return symbol && read(symbol.from, symbol.to).trim() !== "=" ? symbol : null;
}) as <N extends SyntaxNodeLike>(property: N, read: (from: number, to: number) => string) => NodeOf<N> | null;

export function propertyValueCandidates<N extends SyntaxNodeLike>(
  property: N,
): { opNode: NodeOf<N> | undefined; valueNodes: NodeOf<N>[]; candidates: NodeOf<N>[] } {
  const own = findChildByName(property, "LuauPropertyDefinition_content");
  const opNode = ((own && ownAssignmentOperation(property, own)) ?? undefined) as NodeOf<N> | undefined;
  const valueNodes = (opNode ? containerValueNodes(opNode) : []) as NodeOf<N>[];
  const candidates = [...valueNodes];
  for (let next = property.nextSibling; next; next = next.nextSibling) {
    if (opNode && next.to <= opNode.to) continue;
    if (endsPropertyValue(next)) break;
    candidates.push(next as NodeOf<N>);
  }
  return { opNode, valueNodes, candidates };
}

const BLOCK_CONTENT = "LuauDefineBlock_content";

const inBlockContent = (node: SyntaxNodeLike): boolean => node.parent?.name === BLOCK_CONTENT;

export const isDefineLineStart = (node: SyntaxNodeLike): boolean => isDefineMemberContent(node.parent) || inBlockContent(node);

export function endsItsLine(node: SyntaxNodeLike): boolean {
  if (node.name === "LuauTernaryExpression" && !inBlockContent(node)) return false;
  let last: SyntaxNodeLike | null | undefined = node;
  while (last?.name === "LuauElseExpression" || (last?.name === "LuauTernaryExpression" && !endKeywordOf(last))) {
    last = findChildByName(last, `${last.name}_content`)?.lastChild;
  }
  return last?.name === "Newline";
}

const BLOCK_STATEMENTS = nodeNameSet([
  "LuauReassignment", "LuauDoBlock", "LuauWhileLoop", "LuauForLoop", "LuauRepeatLoop", "LuauUntilCondition",
  "LuauReturnStatement", "LuauBreakStatement", "LuauContinueStatement", "LuauGotoStatement", "LuauLabel",
  "LuauVariableDefinition", "LuauDataTypeDeclaration", "LuauFunctionTypeDeclaration",
  "LuauDefine", "LuauLayout", "LuauScreen", "LuauComponent", "LuauStrayCloser",
]);

const ATTRIBUTES = nodeNameSet(["LuauAttribute", "LuauAttributeList"]);

function attributedFunction(node: SyntaxNodeLike): SyntaxNodeLike | null {
  if (node.name === "LuauAttributedFunctionValue") return findFrom(node, (inner) => inner.name === "LuauFunctionDefinition");
  if (!ATTRIBUTES.has(node.name)) return null;
  let next = node.nextSibling;
  while (next && (ATTRIBUTES.has(next.name) || isSyntaxTrivia(next))) next = next.nextSibling;
  return next?.name === "LuauFunctionDefinition" ? next : null;
}

export function nextOnLine(node: SyntaxNodeLike): SyntaxNodeLike | null {
  let next = endsItsLine(node) ? null : node.nextSibling;
  while (next && next.name !== "Newline" && isSyntaxTrivia(next)) next = next.nextSibling;
  return next && next.name !== "Newline" ? next : null;
}

function namesFunctionPath(definition: SyntaxNodeLike): boolean {
  const content = findChildByName(definition, "LuauFunctionDefinition_content");
  return content !== null && findChildByName(content, "LuauAccessPath") !== null;
}

const takesBlock = (node: SyntaxNodeLike): boolean => nextOnLine(node)?.name === "LuauDefineBlock";

export const callsWithBlock = (node: SyntaxNodeLike): boolean => node.name === "LuauAccessPath" && takesBlock(node);

const IF_CONTENT = nodeNameSet([
  "LuauTernaryExpression_content", "LuauThenExpression", "LuauThenExpression_content", "LuauElseExpression", "LuauElseExpression_content",
]);

interface IfParts {
  ifs: number;
  elses: number;
  statement: boolean;
}

function readIfArm(arm: SyntaxNodeLike, parts: IfParts): void {
  let holdsLine = false;
  let lineEnded = false;
  for (let part = findChildByName(arm, `${arm.name}_content`)?.firstChild ?? null; part; part = part.nextSibling) {
    if (part.name === "Newline") lineEnded = holdsLine;
    if (isSyntaxTrivia(part) || part.name === "Newline" || part.name.endsWith("Operator")) continue;
    if (part.name === "LuauTernaryExpression") readIfParts(part, parts);
    else if (part.name === "LuauSemicolonSeparator" || isBlockStatement(part)) parts.statement = true;
    if (lineEnded && !isLineContinuation(part)) parts.statement = true;
    holdsLine = true;
  }
}

function readIfParts(node: SyntaxNodeLike, parts: IfParts): void {
  parts.ifs += 1;
  if (endKeywordOf(node)) parts.statement = true;
  for (let part = findChildByName(node, "LuauTernaryExpression_content")?.firstChild ?? null; part; part = part.nextSibling) {
    if (part.name === "LuauElseExpression") parts.elses += 1;
    if (part.name === "LuauElseExpression" || part.name === "LuauThenExpression") readIfArm(part, parts);
  }
}

function holdsIfStatement(node: SyntaxNodeLike): boolean {
  if (node.name !== "LuauTernaryExpression") return false;
  const parts: IfParts = { ifs: 0, elses: 0, statement: false };
  readIfParts(node, parts);
  return parts.statement || parts.elses < parts.ifs;
}

export function isIfStatement(node: SyntaxNodeLike): boolean {
  let outer = node;
  for (let up = node.parent; up && !inBlockContent(outer); up = up.parent) {
    if (up.name === "LuauTernaryExpression") outer = up;
    else if (!IF_CONTENT.has(up.name)) return false;
  }
  return inBlockContent(outer) && holdsIfStatement(outer);
}

function firstTokenFrom(node: SyntaxNodeLike): number | null {
  if (node.from === node.to || node.name === "Newline" || isSyntaxTrivia(node)) return null;
  if (!node.firstChild) return node.from;
  for (let child: SyntaxNodeLike | null = node.firstChild; child; child = child.nextSibling) {
    const from = firstTokenFrom(child);
    if (from !== null) return from;
  }
  return null;
}

const breaksLine = (node: SyntaxNodeLike): boolean => node.name === "Newline" || endsItsLine(node);

function lineIndentation(node: SyntaxNodeLike): number | null {
  let prev = node.prevSibling;
  while (prev && !breaksLine(prev) && isSyntaxTrivia(prev)) prev = prev.prevSibling;
  return prev && breaksLine(prev) ? node.from - prev.to : null;
}

const isStrayEnd = (node: SyntaxNodeLike): boolean =>
  node.name === "LuauStrayCloser" && findFrom(node, (inner) => inner.name === "LuauStrayEnd") !== null;

function sameLineMethodEnd(call: SyntaxNodeLike): SyntaxNodeLike | null {
  let last = call;
  for (let next = nextOnLine(call); next && next.name !== "LuauCommaSeparator"; next = nextOnLine(next)) {
    if (isStrayEnd(next)) return last === call ? null : next;
    last = next;
  }
  return null;
}

function laterLineMethodEnd(call: SyntaxNodeLike): SyntaxNodeLike | null {
  const indentation = lineIndentation(call);
  if (indentation === null) return null;
  let lineFrom: number | null = null;
  let holdsLine = false;
  for (let next = call.nextSibling; next; next = next.nextSibling) {
    if (breaksLine(next)) {
      lineFrom = next.to;
      continue;
    }
    const from = lineFrom === null ? null : firstTokenFrom(next);
    if (from === null) continue;
    const column = from - lineFrom!;
    if (column <= indentation) return holdsLine && column === indentation && isStrayEnd(next) ? next : null;
    holdsLine = true;
    lineFrom = null;
  }
  return null;
}

export function blockMethodEnd<N extends SyntaxNodeLike>(node: N): NodeOf<N> | null {
  if (node.name !== "LuauAccessPath" || !inBlockContent(node) || !blockMethodName(node)) return null;
  return (sameLineMethodEnd(node) ?? laterLineMethodEnd(node)) as NodeOf<N> | null;
}

export function blockMethodName(node: SyntaxNodeLike): SyntaxNodeLike | null {
  const path = findChildByName(node, "LuauAccessPath_content");
  const call = path?.firstChild?.firstChild;
  return call?.name === "LuauFunctionCall" ? (getDescendent("LuauFunctionName", call) ?? null) : null;
}

export function isBlockStatement(node: SyntaxNodeLike): boolean {
  if (BLOCK_STATEMENTS.has(node.name) || holdsIfStatement(node) || blockMethodEnd(node)) return true;
  const declared = node.name === "LuauFunctionDefinition" ? node : attributedFunction(node);
  if (declared) return !isAnonymousFunction(declared) || namesFunctionPath(declared);
  const next = nextOnLine(node);
  if (next && assignsWithoutKey(next)) return true;
  if (node.name === "LuauNewExpression") return takesBlock(node);
  return node.name === "LuauAccessPath" && !!next && REASSIGNMENT_NAMES.has(next.name);
}

function assignsWithoutKey(node: SyntaxNodeLike): boolean {
  if (node.name === "LuauAssignmentOperation") return true;
  if (node.name !== "LuauPropertyDefinition") return false;
  const begin = findChildByName(node, "LuauPropertyDefinition_begin");
  const content = findChildByName(node, "LuauPropertyDefinition_content");
  return content?.firstChild?.name === "LuauAssignmentOperation" && !(begin && findFrom(begin, ({ name }) => name === "LuauDefineKeywordKey"));
}

const endsBlockStatement = (node: SyntaxNodeLike): boolean =>
  VALUE_ENDS.has(node.name) || (node.name === "LuauPropertyDefinition" && !assignsWithoutKey(node));

export const blockStatementLimit = (last: SyntaxNodeLike): number | undefined =>
  inBlockContent(last) ? last.to : undefined;

export function blockItemCandidates<N extends SyntaxNodeLike>(item: N): N[] {
  const candidates: SyntaxNodeLike[] = [];
  for (let next: SyntaxNodeLike | null = item; next; next = next.nextSibling) {
    if (endsBlockStatement(next) || next.name === "LuauStrayCloser" || REASSIGNMENT_NAMES.has(next.name) || endsLine(next)) break;
    candidates.push(next);
    if (endsItsLine(next)) break;
  }
  return candidates as N[];
}

function blockExpressions(block: SyntaxNode): SyntaxNode[][] {
  const found: SyntaxNode[][] = [];
  const content = findChildByName(block, BLOCK_CONTENT);
  for (let child = content?.firstChild ?? null; child; child = child.nextSibling) {
    if (child.name === "LuauPropertyDefinition") found.push(...propertyExpressions(child));
    else if (child.name === "LuauDefineBlock") found.push(...blockExpressions(child));
    else if (isBlockStatement(child)) child = defineStatementLast(child);
    else if (!isTrivia(child) && !VALUE_ENDS.has(child.name)) {
      const candidates = blockItemCandidates(child);
      found.push(candidates);
      child = candidates[candidates.length - 1] ?? child;
    }
  }
  return found;
}

export function propertyExpressions(property: SyntaxNode): SyntaxNode[][] {
  const content = findChildByName(property, "LuauPropertyDefinition_content");
  if (!content) return [];
  const blockAssignment = findChildByName(content, "LuauDefineBlockAssignment");
  const keyed = blockAssignment
    ? findChildByName(blockAssignment, "LuauDefineBlockAssignment_begin")
    : findChildByName(content, "LuauBracketKeyAssignment");
  const index = keyed ? getDescendent("LuauTableIndexDeclaration", keyed) : null;
  const found = index ? [containerValueNodes(index)] : [];
  if (blockAssignment) {
    const inner = findChildByName(blockAssignment, "LuauDefineBlockAssignment_content");
    const block = inner ? findChildByName(inner, "LuauDefineBlock") : null;
    if (block) found.push(...blockExpressions(block));
  } else {
    found.push(propertyValueCandidates(property).candidates);
  }
  return found.filter((nodes) => nodes.length > 0);
}

export function definePropertyNodes(define: SyntaxNode): SyntaxNode[] {
  const found: SyntaxNode[] = [];
  for (let child = defineMemberContent(define)?.firstChild ?? null; child; child = child.nextSibling) {
    if (child.name === "LuauPropertyDefinition") found.push(child);
  }
  return found;
}

export function defineBlockPathAt(
  tree: Tree,
  offset: number,
  read: (from: number, to: number) => string,
): string[] {
  const path: string[] = [];
  for (let node: SyntaxNode | null = tree.resolveInner(offset, -1); node; node = node.parent) {
    if (node.name !== "LuauDefineBlock" || offset <= node.from || !braceBodyHolds(node, offset)) continue;
    const assignment = node.parent?.parent;
    const property = assignment?.name === "LuauDefineBlockAssignment" ? assignment.parent?.parent : null;
    const key = property ? propertyKeyNode(property) : null;
    if (key) {
      path.unshift(key.name === "LuauDefineParenKey" ? parenKeyText(key, read) : read(key.from, key.to).trim());
      continue;
    }
    path.unshift("0");
  }
  return path;
}

const DEFINE_STATEMENT_STARTS = nodeNameSet([
  "LuauAccessPath", "LuauNumericDecimal", "LuauNumericHex", "LuauNumericBinary",
  "LuauDoubleQuotedString", "LuauSingleQuotedString", "LuauMultilineString",
  "LuauInterpolatedString", "LuauBoolean", "LuauNil", "LuauTable",
  "LuauLengthOperation", "LuauLogicalOperation", "LuauParenthetical", "LuauUnitKeywords",
]);

export const VALUE_ENDS = nodeNameSet([
  "LuauDefineOpenMark",
  "LuauDefineOpenType",
  "LuauDefineBlock",
  "LuauCommaSeparator",
  "LuauSemicolonSeparator",
]);

export const DEFINE_MEMBERS = nodeNameSet(["LuauPropertyDefinition", "LuauMethodDefinition", "LuauFunctionDefinition"]);

function isAnonymousFunction(node: SyntaxNodeLike): boolean {
  return node.name === "LuauFunctionDefinition" && !findOwnDeclarationName(node);
}

export function isDefineMember(child: SyntaxNodeLike): boolean {
  return DEFINE_MEMBERS.has(child.name) && !isAnonymousFunction(child);
}

export function endsPropertyValue(child: SyntaxNodeLike): boolean {
  return isDefineMember(child) || VALUE_ENDS.has(child.name) || REASSIGNMENT_NAMES.has(child.name);
}

export function isDefineStatementStart(child: SyntaxNodeLike, lineOf: (pos: number) => number): boolean {
  if (child.name === "LuauFunctionDefinition") return isAnonymousFunction(child);
  if (child.name === "LuauMethodDefinition") return isDefineMethodCall(child, lineOf);
  return DEFINE_STATEMENT_STARTS.has(child.name) || REASSIGNMENT_NAMES.has(child.name) || UNREAD_TOKENS.has(child.name);
}

export function dottedKeyNodes(statement: SyntaxNodeLike): SyntaxNodeLike[] | null {
  if (!REASSIGNMENT_NAMES.has(statement.name)) return null;
  const path = getDescendent("LuauAccessPath", statement as LinkedNode);
  const content = path ? findChildByName(path, "LuauAccessPath_content") : null;
  const keys: SyntaxNodeLike[] = [];
  for (let part = content?.firstChild ?? null; part; part = part.nextSibling) {
    if (part.name !== "LuauAccessPart") continue;
    const holder = part.firstChild?.name;
    const nameNode = holder === "LuauVariable" ? "LuauVariableName" : holder === "LuauPropertyAccessor" ? "LuauPropertyName" : null;
    const key = nameNode ? getDescendent(nameNode, part as LinkedNode) : null;
    if (!key) return null;
    keys.push(key);
  }
  return keys.length > 1 ? keys : null;
}

export const LIST_ITEM = "";

export const nestedBlocks = (keys: readonly string[], inner: string): string =>
  keys.reduceRight((inside, key) => (key === LIST_ITEM ? `{ ${inside} }` : `${key} { ${inside} }`), inner);

export function readsDefineStatement(start: SyntaxNodeLike, read: (from: number, to: number) => string): boolean {
  return !finishesReadLine(start, read);
}

function finishesLineBefore(start: SyntaxNodeLike, read: (from: number, to: number) => string): boolean {
  return followsDanglingDot(start, read) || followsMissingValue(start, read);
}

function finishesReadLine(start: SyntaxNodeLike, read: (from: number, to: number) => string): boolean {
  if (!finishesLineBefore(start, read)) return false;
  let prev = start.prevSibling;
  while (prev && TRIVIA_BEFORE_STATEMENT.has(prev.name)) prev = prev.prevSibling;
  const content = start.parent;
  if (content?.name === "LuauDefineBody_content" || content?.name === BLOCK_CONTENT) return true;
  const define = content && isDefineMemberContent(content) ? defineOfMemberContent(content) : null;
  return !prev || !define || read(define.from, prev.from).includes("\n");
}

function statementAfterProperty(property: SyntaxNodeLike, top: SyntaxNodeLike): SyntaxNodeLike | null {
  let next = property.nextSibling;
  while (
    next &&
    next.name !== "Newline" &&
    next.from <= top.from &&
    !DEFINE_STATEMENT_STARTS.has(next.name) &&
    !REASSIGNMENT_NAMES.has(next.name)
  ) {
    next = next.nextSibling;
  }
  return !next || next.name === "Newline" || next.from > top.from ? null : next;
}

export function danglingDots(start: SyntaxNode, last: SyntaxNode): SyntaxNode[] {
  const dots: SyntaxNode[] = [];
  for (let node: SyntaxNode | null = start; node; node = node.nextSibling) {
    const cursor = node.cursor();
    do {
      if (cursor.name === "LuauDanglingAccessor") dots.push(cursor.node);
    } while (cursor.next() && cursor.from < node.to);
    if (node === last) break;
  }
  return dots;
}

export function defineStatementLast<N extends SyntaxNodeLike>(start: N, whole = false): NodeOf<N> {
  const methodEnd = blockMethodEnd(start);
  if (methodEnd) return methodEnd;
  let last = start as unknown as LinkedNode;
  if (!whole) last = lineLast(last);
  for (;;) {
    let next = last.nextSibling;
    while (next && TRIVIA_BEFORE_STATEMENT.has(next.name)) next = next.nextSibling;
    if (!next || !isLineContinuation(next)) return last as NodeOf<N>;
    last = lineLast(next);
  }
}

export function defineStatementThrough(
  last: SyntaxNode,
  to: number,
  read: (from: number, to: number) => string,
  lineOf: (pos: number) => number,
): SyntaxNode {
  for (;;) {
    let next = last.nextSibling;
    while (next && TRIVIA_BEFORE_STATEMENT.has(next.name)) next = next.nextSibling;
    if (!next || !isDefineStatementStart(next, lineOf)) return last;
    if (next.from >= to && !finishesLineBefore(next, read)) return last;
    last = defineStatementLast(next, isDefineMethodCall(next, lineOf));
  }
}

export const returnsNothing = (statement: SyntaxNodeLike): boolean =>
  statement.name === "LuauReturnStatement" && lastSignificantLeaf(statement)?.name === "LuauControlKeyword";

export function loweredDefineStatementOf(node: SyntaxNodeLike | null, read: (from: number, to: number) => string): SyntaxNodeLike | null {
  const start = defineReadingOf(node, read);
  return start && start.name !== "LuauPropertyDefinition" ? start : null;
}

export function loweredDefinePropertyOf(node: SyntaxNodeLike | null, read: (from: number, to: number) => string): SyntaxNodeLike | null {
  const start = defineReadingOf(node, read);
  if (!node || start?.name !== "LuauPropertyDefinition" || !readsDefineProperty(start)) return null;
  const content = findChildByName(start, "LuauPropertyDefinition_content");
  return content && node.from < enclosedKeyEnd(content) ? null : start;
}

export function startsLuauStatement(property: SyntaxNodeLike): boolean {
  const first = findFrom(property, (node) => PROPERTY_OPERATORS.has(node.name) || LUAU_CANNOT_START.has(node.name));
  return !first || PROPERTY_OPERATORS.has(first.name);
}

const ENCLOSED_KEYS = [
  ["LuauBracketKeyAssignment", "LuauTableIndexDeclaration"],
  ["LuauDefineParenKeyAssignment", "LuauDefineParenKey"],
] as const;

export function enclosedKeyEnd(content: SyntaxNodeLike): number {
  for (const [assignmentName, keyName] of ENCLOSED_KEYS) {
    const assignment = findChildByName(content, assignmentName);
    const key = assignment ? getDescendent(keyName, assignment as LinkedNode) : null;
    if (key) return key.to;
  }
  return content.from;
}

export const ANNOTATION = "LuauTypeAnnotationOperation";

const KEY_HOLDERS: ReadonlySet<string> = nodeNameSet(["LuauVariableAssignment", "LuauVariableAssignment_content"]);

export const propertyAnnotation = ((property: LinkedNode): LinkedNode | null => {
  let content = findChildByName(property, "LuauPropertyDefinition_content");
  for (let child = content?.firstChild ?? null; child; child = child.nextSibling) {
    if (child.name === ANNOTATION) return child;
    if (!KEY_HOLDERS.has(child.name)) continue;
    content = findChildByName(child, `${child.name}_content`);
    const annotation = content && findChildByName(content, ANNOTATION);
    if (annotation) return annotation;
  }
  return null;
}) as <N extends SyntaxNodeLike>(property: N) => NodeOf<N> | null;

export function propertyKeyEnd(property: SyntaxNodeLike): number {
  const content = findChildByName(property as LinkedNode, "LuauPropertyDefinition_content");
  return propertyAnnotation(property)?.to ?? (content ? enclosedKeyEnd(content) : property.from);
}

export const propertyAssignment = ((property: LinkedNode): LinkedNode | null => {
  const keyEnd = propertyKeyEnd(property);
  return findFrom(property, (node) => node.from >= keyEnd && node.name === "LuauAssignmentOperation");
}) as <N extends SyntaxNodeLike>(property: N) => NodeOf<N> | null;

export function readsDefineProperty(property: SyntaxNodeLike): boolean {
  const content = findChildByName(property as LinkedNode, "LuauPropertyDefinition_content");
  if (content && (findChildByName(content, "LuauDefineBlockAssignment") || findChildByName(content, "LuauHyphenatedKeyAssignment"))) {
    return false;
  }
  const keyEnd = propertyKeyEnd(property);
  const operator = findFrom(property, (node) => node.from >= keyEnd && PROPERTY_OPERATORS.has(node.name));
  let lineBreak = false;
  for (let next = operator?.nextSibling ?? null; next; next = next.nextSibling) {
    if (!PROPERTY_VALUE_TRIVIA.has(next.name) && !next.name.endsWith("Comment")) return true;
    if (next.name === "LuauAssignmentLineBreak") {
      if (lineBreakValues(next).length > 0) return true;
      lineBreak = true;
    }
  }
  if (!lineBreak) return false;
  for (let next = property.nextSibling; next && !endsPropertyValue(next); next = next.nextSibling) {
    if (!PROPERTY_VALUE_TRIVIA.has(next.name) && !next.name.endsWith("Comment")) return true;
  }
  return false;
}

const PROPERTY_OPERATORS: ReadonlySet<string> = new Set([
  "LuauAssignmentOperator", "LuauRepeatedAssignmentOperator", "LuauPropertyColonOperation_begin",
]);

const LUAU_CANNOT_START = nodeNameSet([
  "LuauBracketKeyAssignment", "LuauDefineParenKeyAssignment", "LuauDefineKeywordKey", "LuauDeclareModifier",
  "LuauAccessModifier",
]);

const PROPERTY_VALUE_TRIVIA = nodeNameSet([
  "ExtraWhitespace", "Whitespace", "OptionalWhitespace", "RequiredWhitespace", "Newline", "LuauAssignmentLineBreak",
]);

function findDefineMemberTop(node: SyntaxNodeLike | null): SyntaxNodeLike | null {
  let top = node;
  while (top?.parent && !isDefineMemberContent(top.parent)) {
    if (top.name === "LuauDanglingAccessor") return null;
    top = top.parent;
  }
  return top?.parent ? top : null;
}

function advancePastDefineHeader(
  start: SyntaxNodeLike,
  top: SyntaxNodeLike,
  onHeader: (n: SyntaxNodeLike) => boolean,
  read: (from: number, to: number) => string,
): SyntaxNodeLike | null {
  if (!onHeader(start)) return start;
  let next: SyntaxNodeLike | null = start;
  while (next && next.from <= top.from && (onHeader(next) || !isDefineStatementStart(next, lineCounter(next, read)))) {
    next = next.nextSibling;
  }
  return next && next.from <= top.from ? next : null;
}

function rewindLineContinuations(
  start: SyntaxNodeLike,
  onHeader: (n: SyntaxNodeLike) => boolean,
  read: (from: number, to: number) => string,
): SyntaxNodeLike | null {
  let current = start;
  while (isLineContinuation(current) || finishesReadLine(current, read)) {
    let prev = current.prevSibling;
    while (prev && TRIVIA_BEFORE_STATEMENT.has(prev.name)) prev = prev.prevSibling;
    if (!prev) return null;
    current = lineFirst(prev);
    if (onHeader(current)) return null;
  }
  return current;
}

function defineReadingOf(node: SyntaxNodeLike | null, read: (from: number, to: number) => string): SyntaxNodeLike | null {
  const top = findDefineMemberTop(node);
  if (!top?.parent) return null;
  const inBody = top.parent.name === "LuauDefineBody_content";
  const define = defineOfMemberContent(top.parent);
  const onHeader = (n: SyntaxNodeLike) => !inBody && !!define && !read(define.from, n.from).includes("\n");
  if (onHeader(top)) return null;
  let start = advancePastDefineHeader(lineFirst(top), top, onHeader, read);
  if (!start) return null;
  if (start.name === "LuauPropertyDefinition" && !read(start.from, top.from).includes("\n")) {
    const after = top === start ? null : statementAfterProperty(start, top);
    if (!after) return start;
    start = after;
  }
  start = rewindLineContinuations(start, onHeader, read);
  if (!start) return null;
  if (start.name === "LuauPropertyDefinition") {
    const after = statementAfterProperty(start, top);
    if (!after) return start;
    start = after;
  }
  if (!isDefineStatementStart(start, lineCounter(start, read))) return null;
  return readsDefineStatement(start, read) ? start : null;
}

function lineCounter(from: SyntaxNodeLike, read: (from: number, to: number) => string): (pos: number) => number {
  return (pos) => (pos <= from.from ? 0 : read(from.from, pos).split("\n").length - 1);
}

function lineFirst(node: SyntaxNodeLike): SyntaxNodeLike {
  let first = node;
  for (let prev = node.prevSibling; prev && !endsItsLine(prev); prev = prev.prevSibling) first = prev;
  while (first !== node && TRIVIA_BEFORE_STATEMENT.has(first.name)) first = first.nextSibling!;
  return first;
}

function separatesField(node: SyntaxNodeLike): boolean {
  if (node.name !== "LuauSemicolonSeparator" && node.name !== "LuauCommaSeparator") return false;
  const next = nextOnLine(node);
  if (!next) return false;
  if (node.name === "LuauCommaSeparator" && REASSIGNMENT_NAMES.has(next.name)) return true;
  return next.name === "LuauDefineOpenMark" || (isDefineMember(next) && !assignsWithoutKey(next)) || separatesField(next);
}

function lineLast(node: LinkedNode): LinkedNode {
  const inBlock = inBlockContent(node);
  let last = node;
  if (inBlock && (node.name === "LuauNewExpression" || node.name === "LuauAccessPath") && takesBlock(node)) {
    while (last.name !== "LuauDefineBlock") last = last.nextSibling!;
  }
  for (let next = last.nextSibling; next && !endsItsLine(last) && next.name !== "Newline"; next = next.nextSibling) {
    if (inBlock ? endsBlockStatement(next) : separatesField(next)) break;
    if (node.name === "LuauStrayCloser" && next.name === "LuauStrayCloser") break;
    last = next;
  }
  return last;
}

export interface DefineTypeNameOccurrence {
  from: number;
  to: number;
  name: string;
}

export interface DefineTypeNameWalkStats {
  nodes: number;
  ranges: [number, number][];
}

let tracking = false;
const stats: DefineTypeNameWalkStats = { nodes: 0, ranges: [] };

export function defineTypeNameWalkStats(): DefineTypeNameWalkStats {
  return { nodes: stats.nodes, ranges: stats.ranges.map((r) => [...r]) };
}

export function resetDefineTypeNameWalkStats(): void {
  tracking = true;
  stats.nodes = 0;
  stats.ranges = [];
}

export function collectDefineTypeNameOccurrences(
  tree: Tree,
  read: (from: number, to: number) => string,
  from: number = 0,
  to: number = tree.length,
): DefineTypeNameOccurrence[] {
  const occurrences: DefineTypeNameOccurrence[] = [];
  if (tracking) {
    stats.ranges.push([from, to]);
  }
  tree.iterate({
    from,
    to,
    enter: (nodeRef) => {
      if (tracking) {
        stats.nodes += 1;
      }
      if (
        nodeRef.name === "LuauDefineKindName" ||
        nodeRef.name === "LuauNewKindName" ||
        (nodeRef.name === "LuauNewClassName" &&
          nodeRef.node.prevSibling?.name !== "LuauNewKindPrefix")
      ) {
        occurrences.push({
          from: nodeRef.from,
          to: nodeRef.to,
          name: read(nodeRef.from, nodeRef.to).trim(),
        });
      }
      return undefined;
    },
  });
  return occurrences;
}

export function collectDefineTypeNames(
  tree: Tree,
  read: (from: number, to: number) => string,
  from: number = 0,
  to: number = tree.length,
): Set<string> {
  const set = new Set<string>();
  for (const occurrence of collectDefineTypeNameOccurrences(
    tree,
    read,
    from,
    to,
  )) {
    set.add(occurrence.name);
  }
  return set;
}

const holdsEndKeyword = (node: SyntaxNodeLike): boolean =>
  findFrom(node, (inner) => inner.name === "LuauEndKeyword") !== null;

export function isDefineMethodCall(node: SyntaxNodeLike, lineOf: (pos: number) => number): boolean {
  if (node.name !== "LuauMethodDefinition") return false;
  const end = findChildByName(node, "LuauMethodDefinition_end");
  if (end && holdsEndKeyword(end)) return false;
  const content = findChildByName(node, "LuauMethodDefinition_content");
  if (!content) return true;
  const headerLine = lineOf(node.from);
  const holdsLaterToken = (n: SyntaxNodeLike): boolean => {
    if (!n.firstChild) return !isTrivia(n) && lineOf(n.from) > headerLine;
    for (let child: SyntaxNodeLike | null = n.firstChild; child; child = child.nextSibling) {
      if (holdsLaterToken(child)) return true;
    }
    return false;
  };
  for (let child = content.firstChild; child; child = child.nextSibling) {
    if (!HEADER_PARTS.has(child.name) && holdsLaterToken(child)) return false;
  }
  return true;
}

const HEADER_PARTS: ReadonlySet<string> = new Set([
  "LuauFunctionParameters",
  "LuauFunctionReturnType",
  "LuauFunctionReturnMissingType",
]);
