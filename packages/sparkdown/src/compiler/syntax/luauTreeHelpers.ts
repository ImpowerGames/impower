import type { LinkedNode, NodeOf, SyntaxNodeLike } from "@impower/textmate-grammar-tree/src/tree/types/SyntaxNodeLike";
import { getDescendent } from "@impower/textmate-grammar-tree/src/tree/utils/getDescendent";
import type { SyntaxNode } from "@lezer/common";
import { findChildByName, findFrom } from "./cstTraversal";
import { nodeNameSet } from "./ruleNames";
import { isExplicitRuleName } from "./ruleNames";

function* childrenOf(node: SyntaxNode | null | undefined) {
  for (let c = node?.firstChild; c; c = c.nextSibling) {
    yield c;
  }
}

function contentOf(node: SyntaxNode | null | undefined) {
  if (!node) return null;
  for (const c of childrenOf(node)) {
    if (c.name === `${node.name}_content`) return c;
  }
  return null;
}

export const TEXT_AFTER_KEYWORD = nodeNameSet(["ArmsKeywordValueRest", "KeywordLineRest", "TextAfterKeyword"]);

export function holdsTextAfterKeyword(block: SyntaxNode): boolean {
  const end = findChildByName(block, `${block.name}_end`);
  if (end && getDescendent("TextAfterKeyword", end)) return true;
  const content = findChildByName(block, `${block.name}_content`);
  for (const child of childrenOf(content)) {
    if (TEXT_AFTER_KEYWORD.has(child.name)) return true;
    if (!isTrivia(child)) return false;
  }
  return false;
}

export function isTrivia(node: { readonly name: string; readonly from: number; readonly to: number }): boolean {
  return (
    node.from === node.to ||
    node.name === "Newline" ||
    TEXT_AFTER_KEYWORD.has(node.name) ||
    node.name.endsWith("Whitespace") ||
    node.name.includes("Comment") ||
    node.name.endsWith("_begin") ||
    node.name.endsWith("_end")
  );
}

export function soleVariableName(path: SyntaxNode): SyntaxNode | null {
  const parts = [...childrenOf(contentOf(path))].filter((c) => !isTrivia(c));
  if (parts.length !== 1 || !isExplicitRuleName(parts[0]!.name, "LuauAccessPart")) return null;
  const inPart = [...childrenOf(parts[0])].filter((c) => !isTrivia(c));
  if (inPart.length !== 1 || inPart[0]!.name !== "LuauVariable") return null;
  const token = inPart[0]!.firstChild?.firstChild;
  return token?.name === "LuauVariableName" ? token : null;
}

export function findOwnDeclarationName<N extends SyntaxNodeLike>(fnDefNode: N): NodeOf<N> | null {
  let content: SyntaxNodeLike | null = fnDefNode.firstChild;
  while (content) {
    if (content.name === "LuauFunctionDefinition_content") break;
    content = content.nextSibling;
  }
  const scanRoot: SyntaxNodeLike = content ?? fnDefNode;
  let child = scanRoot.firstChild;
  while (child) {
    if (child.name === "LuauFunctionDeclarationName") return child as NodeOf<N>;
    child = child.nextSibling;
  }
  return null;
}

const FUNCTIONS = nodeNameSet(["LuauFunctionDefinition", "LuauMethodDefinition", "LuauSparkleHandlerClosure"]);

export function isInVarargFunction(node: SyntaxNodeLike): boolean {
  let fn = node.parent;
  while (fn && !FUNCTIONS.has(fn.name)) fn = fn.parent;
  if (!fn || fn.name === "LuauSparkleHandlerClosure") return false;
  const parameters = getDescendent("LuauFunctionParameters", fn as LinkedNode);
  const content = parameters ? findChildByName(parameters, "LuauFunctionParameters_content") : null;
  return !!content && !!findChildByName(content, "LuauVariadicParameter");
}

export function lineBreakValues<N extends SyntaxNodeLike>(lineBreak: N): NodeOf<N>[] {
  const content = findChildByName(lineBreak as unknown as LinkedNode, "LuauAssignmentLineBreak_content");
  const values: NodeOf<N>[] = [];
  for (let child = content?.firstChild ?? null; child; child = child.nextSibling) {
    if (!isExplicitRuleName(child.name, "LuauCommaLineBreakGap")) values.push(child as NodeOf<N>);
  }
  return values;
}

export const LINE_CONTINUATION = nodeNameSet([
  "LuauLineContinuation",
  "LuauMinusLineContinuation",
  "LuauIndexerLineContinuation",
]);

export function isLineContinuation(node: { name: string }): boolean {
  return LINE_CONTINUATION.has(node.name);
}

export const CONTINUATION_BRIDGE: ReadonlySet<string> = new Set([
  "Newline",
  "ExtraWhitespace",
  "LuauLineComment",
  "LuauDocLineComment",
  "LuauBlockComment",
  "LuauTypeTrailingBlockComment",
  "LuauUncallableValueTrailingBlockComment",
  "LuauCallableValueTrailingBlockComment",
  "LuauTypeTrailingBlockCommentClose",
]);

export const SKIPPABLE: ReadonlySet<string> = new Set([
  ...CONTINUATION_BRIDGE,
  "Whitespace",
  "OptionalWhitespace",
  "RequiredWhitespace",
  "LuauComment",
  "LuauReturnLineBreak",
]);

export function lastSignificantLeaf<N extends SyntaxNodeLike>(node: N): NodeOf<N> | null {
  for (let child = (node as unknown as LinkedNode).lastChild; child; child = child.prevSibling) {
    if (SKIPPABLE.has(child.name) || child.from === child.to) continue;
    if (!child.firstChild) return child as NodeOf<N>;
    const leaf = lastSignificantLeaf(child);
    if (leaf) return leaf as NodeOf<N>;
  }
  return null;
}

export const TRIVIA_BEFORE_STATEMENT: ReadonlySet<string> = new Set([
  "Newline",
  "ExtraWhitespace",
  "Whitespace",
  "OptionalWhitespace",
  "LuauComment",
  "LuauLineComment",
  "LuauBlockComment",
  "LuauDocLineComment",
  ...TEXT_AFTER_KEYWORD,
]);

const VALUE_TAKING_STATEMENTS: ReadonlySet<string> = new Set([
  "LuauVariableDefinition",
  "LuauSparkdownVariableDefinition",
  "LuauReassignment",
  "LuauAssignmentOperation",
  "LuauSparkdownAssignmentOperation",
  "LuauReturnStatement",
  "LuauPropertyDefinition",
]);

export const VALUE_EXPECTED_TOKENS: ReadonlySet<string> = new Set([
  "then", "else", "elseif", "and", "or", "not", "in",
  "=", ",", "(", "[", "{", "+", "-", "*", "/", "%", "^", "#", "<", ">", "..",
  "+=", "-=", "*=", "/=", "//=", "\\=", "%=", "^=", "..=", "==", "~=", "<=", ">=", "//", "\\",
]);

export function followsMissingValue(
  start: SyntaxNodeLike,
  read: (from: number, to: number) => string,
): boolean {
  let prev = start.prevSibling;
  while (prev && TRIVIA_BEFORE_STATEMENT.has(prev.name)) prev = prev.prevSibling;
  if (!prev || !VALUE_TAKING_STATEMENTS.has(prev.name)) return false;
  const last = lastSignificantLeaf(prev);
  if (!last) return false;
  return VALUE_EXPECTED_TOKENS.has(read(last.from, last.to).trim());
}

export function followsDanglingDot(
  start: SyntaxNodeLike,
  read: (from: number, to: number) => string,
): boolean {
  let prev = start.prevSibling;
  while (prev && TRIVIA_BEFORE_STATEMENT.has(prev.name)) prev = prev.prevSibling;
  if (!prev) return false;
  const { to } = prev;
  return findFrom(prev, (node) => node.name === "LuauDanglingAccessor" && read(node.to, to).trim() === "") !== null;
}

const LOOP_BODY_BLOCKS = nodeNameSet(["LuauDoBlock", "LuauSparkdownDoBlock", "LuauSparkdownExplicitDoBlock"]);

export const isLoopBodyBlock = (node: { readonly name: string }): boolean => LOOP_BODY_BLOCKS.has(node.name);

export function loopBodyBlock<N extends SyntaxNodeLike>(loop: N): NodeOf<N> | undefined {
  const content = findChildByName<SyntaxNodeLike>(loop, `${loop.name}_content`);
  let child = content?.firstChild;
  while (child && !isLoopBodyBlock(child)) child = child.nextSibling;
  return (child ?? undefined) as NodeOf<N> | undefined;
}

const SYNTAX_TRIVIA = new Set([
  "Newline",
  "Whitespace",
  "OptionalWhitespace",
  "ExtraWhitespace",
  "RequiredWhitespace",
  "LuauLoopHeaderLineBreakWhitespace",
  ...TEXT_AFTER_KEYWORD,
]);

export function isCommentNode(node: { readonly name: string }): boolean {
  return node.name.includes("Comment");
}

export function endsLine(node: SyntaxNodeLike): boolean {
  return node.name === "Newline" || (isCommentNode(node) && findFrom(node, (inner) => inner.name === "Newline") !== null);
}

export function isSyntaxTrivia(node: { readonly name: string }): boolean {
  return SYNTAX_TRIVIA.has(node.name) || isCommentNode(node);
}

export function lineTextSpan(
  from: number,
  limit: number,
  ctx: { read: (from: number, to: number) => string },
): { from: number; to: number; text: string } | null {
  const text = ctx.read(from, limit);
  const start = text.search(/\S/);
  if (start < 0) return null;
  const lineBreak = text.slice(start).search(/[\r\n]/);
  const lineText =
    lineBreak < 0 ? text.slice(start) : text.slice(start, start + lineBreak);
  const trimmed = lineText.trimEnd();
  return {
    from: from + start,
    to: from + start + trimmed.length,
    text: trimmed,
  };
}

const RULE_DELIMITER = /_(begin|end)(_c\d+)*$/;
const NOT_CONTAINER_VALUE: ReadonlySet<string> = new Set(["LuauAssignmentOperator", ...TEXT_AFTER_KEYWORD]);

export function containerValueNodes<N extends SyntaxNodeLike>(parent: N): NodeOf<N>[] {
  let content: SyntaxNodeLike | null = null;
  for (let child = parent.firstChild; child; child = child.nextSibling) {
    if (child.name === `${parent.name}_content`) content = child;
  }
  const nodes: SyntaxNodeLike[] = [];
  for (let child = (content ?? parent).firstChild; child; child = child.nextSibling) {
    if (child.name === "LuauAssignmentLineBreak") nodes.push(...lineBreakValues(child));
    else if (!RULE_DELIMITER.test(child.name) && !NOT_CONTAINER_VALUE.has(child.name)) {
      nodes.push(child);
    }
  }
  return nodes as NodeOf<N>[];
}

const PICTURE_REFERENCE = nodeNameSet(["LuauPictureReference", "LuauSparklePictureReference"]);

export function pictureReferenceAround<N extends SyntaxNodeLike>(name: N): NodeOf<N> | null {
  const reference = name.parent?.parent;
  return reference && PICTURE_REFERENCE.has(reference.name) ? (reference as NodeOf<N>) : null;
}

const UNFINISHED_METHOD_COLONS = nodeNameSet(["LuauNextLineMethodAccessor", "LuauTypeAnnotationMissingType"]);

export const PICTURE_KIND = "image";

function valueBefore(node: SyntaxNodeLike): SyntaxNodeLike | null {
  let before = node.prevSibling;
  while (before && isSyntaxTrivia(before)) before = before.prevSibling;
  return before;
}

export function unfinishedPictureColon(
  node: SyntaxNodeLike,
  read: (from: number, to: number) => string,
): { from: number; to: number } | null {
  if (!UNFINISHED_METHOD_COLONS.has(node.name)) return null;
  const part = node.parent;
  if (!part || !isExplicitRuleName(part.name, "LuauAccessPart")) return null;
  const property = valueBefore(part);
  const kind = property && valueBefore(property);
  if (!kind || valueBefore(kind) || property.firstChild?.name !== "LuauPropertyAccessor") return null;
  if (kind.firstChild?.name !== "LuauVariable" || read(kind.from, kind.to).trim() !== PICTURE_KIND) return null;
  if (getDescendent("LuauFunctionName", node)) return null;
  const from = node.from + read(node.from, node.to).indexOf(":");
  return { from, to: from + 1 };
}

export interface PictureReferenceParts {
  node: SyntaxNodeLike;
  kind: SyntaxNodeLike;
  name: SyntaxNodeLike;
  options: SyntaxNodeLike[];
  optionsEnd: number;
}

export function pictureReferenceParts(node: SyntaxNodeLike | null): PictureReferenceParts | null {
  if (!node || !PICTURE_REFERENCE.has(node.name)) return null;
  let kind: SyntaxNodeLike | null = null;
  let name: SyntaxNodeLike | null = null;
  const options: SyntaxNodeLike[] = [];
  for (let capture = node.firstChild; capture; capture = capture.nextSibling) {
    for (let part = capture.firstChild; part; part = part.nextSibling) {
      if (part.name === "LuauVariableName") kind = part;
      else if (part.name === "LuauPropertyName") name = part;
      else if (part.name === "AssetCommandFilter") {
        const option = getDescendent("AssetCommandFilterName", part);
        if (option) options.push(option);
      }
    }
  }
  return kind && name ? { node, kind, name, options, optionsEnd: options.at(-1)?.to ?? name.to } : null;
}
