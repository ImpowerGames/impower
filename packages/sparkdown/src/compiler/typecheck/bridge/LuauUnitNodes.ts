import type { SyntaxNode } from "@lezer/common";
import type { LinkedNode, NodeOf, SyntaxNodeLike } from "@impower/textmate-grammar-tree/src/tree/types/SyntaxNodeLike";
import { getDescendent } from "@impower/textmate-grammar-tree/src/tree/utils/getDescendent";
import { ALTERNATOR_CANDIDATES, opensAlternator, STORY_CONDITIONAL_HEAD } from "../../syntax/alternators";
import { isDefineMemberContent, loweredDefinePropertyOf, loweredDefineStatementOf } from "../../syntax/defineSyntax";
import { COMMENT, explicitRuleNames, findExplicitChild, isExplicitRuleName, LUAU_NAME_SOURCE, NEUTRAL, REASSIGNMENT_NAMES, RESERVED } from "../../syntax/ruleNames";
import { findChildByName, isTopLevelNode } from "../../syntax/cstTraversal";
import { isLuauDocument } from "../../syntax/parser";
import { VARIABLE_DEFINITION_NAMES } from "../../syntax/declarations";
import { enclosingUnclosedIslandEnd } from "../../syntax/storyBlocks";

export { COMMENT, NEUTRAL };

export function luauReportsOpenBlockAt(
  header: SyntaxNodeLike,
  uri: string | undefined,
  read: (from: number, to: number) => string,
  documentText: (() => string) | undefined,
): boolean {
  if ((uri !== undefined && isLuauDocument(uri)) || luauReadingReportsAllAt(header, read)) return true;
  const text = documentText?.();
  return text !== undefined && enclosingUnclosedIslandEnd(header, text) !== undefined;
}

const LAST_NAME = new RegExp(`(?:^|[^A-Za-z0-9_@])(${LUAU_NAME_SOURCE})$`);
const FIRST_NAME = new RegExp(String.raw`^\s*(${LUAU_NAME_SOURCE})(\s+[A-Za-z_])?`);

export const LUAU_STATEMENTS = new Set([
  ...VARIABLE_DEFINITION_NAMES,
  "LuauFunctionAttributes",
  "LuauFunctionDefinition",
  "LuauSparkdownExplicitStatement",
  "LuauSparkdownExplicitBlockStatement",
  ...REASSIGNMENT_NAMES,
  "LuauReturnStatement",
  "LuauBreakStatement",
  "LuauContinueStatement",
  "LuauDataTypeDeclaration",
  "LuauFunctionTypeDeclaration",
  "LuauIfBlock",
  "LuauWhileLoop",
  "LuauForLoop",
  "LuauRepeatLoop",
  "LuauUntilCondition",
  "LuauStrayUntilStatement",
  "LuauSparkdownElseifBlock",
  "LuauSparkdownElseBlock",
  "LuauDoBlock",
  "LuauSparkdownIfBlock",
  "LuauSparkdownWhileLoop",
  "LuauSparkdownForLoop",
  "LuauSparkdownRepeatLoop",
  "LuauSparkdownDoBlock",
  "LuauSparkdownExplicitDoBlock",
  "LuauSparkdownExplicitIfBlock",
  "LuauSparkdownExplicitLoop",
  "LuauSparkdownExplicitRepeatLoop",
  "LuauSparkdownChooseBlock",
].flatMap(explicitRuleNames));

export const FLOW_HEADERS = new Set(["Scene", "Branch"]);

export const STORY_ALTERNATORS = new Set([
  "LuauSparkdownAlternatorBlocks",
  "LuauSparkdownConditionalAlternatorBlock",
  "LuauSparkdownSequentialAlternatorBlock",
  "LuauSparkdownSingleLineConditionalAlternatorBlock",
  "LuauSparkdownSingleLineSequentialAlternatorBlock",
  "LuauSparkdownInlineGluedConditionalAlternatorBlock",
  "LuauSparkdownInlineGluedSequentialAlternatorBlock",
].flatMap(explicitRuleNames));

export const SPARKDOWN_ONLY = new Set([
  "LuauExplicitStatementMark",
  "LuauSparkdownChooseBlock_begin",
  "LuauSparkdownChooseThenClause_begin",
  "LuauSparkdownChooseBlock_end",
  "LuauDefine",
  "LuauLayout",
  "LuauScreen",
  "LuauComponent",
  ...STORY_ALTERNATORS,
].flatMap(explicitRuleNames));

export const SPARKDOWN_EXPRESSIONS = new Set([
  "LuauConditionalAlternatorBlock",
  "LuauSequentialAlternatorBlock",
  "LuauConditionalAlternatorLineStart",
  "LuauSequentialAlternatorLineStart",
  "LuauDivertTargetLiteral",
  "LuauRegexLiteral",
  "LuauStoryTextLiteral",
].flatMap(explicitRuleNames));

export function isSparkdownExpression(node: SyntaxNodeLike): boolean {
  return SPARKDOWN_EXPRESSIONS.has(node.name) && opensAlternator(node);
}

export function storyTextCodePath(): (node: SyntaxNodeLike) => boolean {
  let interpolated = false;
  return (node) => {
    if (interpolated) {
      if (isExplicitRuleName(node.name, "LuauStoryTextLiteral")) interpolated = false;
      return true;
    }
    interpolated = isExplicitRuleName(node.name, "LuauStoryTextInterpolation");
    return interpolated;
  };
}

const FUNCTION_NAMES = ["LuauFunctionDeclarationName", "LuauAccessPath"];

export function isFunctionValue(node: SyntaxNodeLike): boolean {
  if (!isExplicitRuleName(node.name, "LuauFunctionDefinition")) return false;
  const begin = findChildByName(node, `${node.name}_begin`);
  if (begin && getDescendent("LuauScopeModifier", begin)) return false;
  const content = findExplicitChild(node, `${node.name}_content`);
  return !content || !FUNCTION_NAMES.some((name) => findExplicitChild(content, name));
}

export const LUAU_SCOPE_MODIFIERS = new Set(["local", "const"]);

export function isLuauNodeName(name: string): boolean {
  return name.startsWith("Luau");
}

export function isStoryNodeName(name: string): boolean {
  return !isLuauNodeName(name) && !NEUTRAL.test(name);
}

const DEFINITION_FUNCTIONS = new Set(["LuauFunctionDefinition", "LuauMethodDefinition"]);

export function isCheckedLuau(
  node: SyntaxNodeLike,
  read: (from: number, to: number) => string,
  { inDefinitionFunctions = false }: { inDefinitionFunctions?: boolean } = {},
): boolean {
  const inStoryTextCode = storyTextCodePath();
  let inFunction = false;
  for (let n: SyntaxNodeLike | null = node; n; n = n.parent) {
    if (inStoryTextCode(n)) continue;
    inFunction ||= DEFINITION_FUNCTIONS.has(n.name);
    if (inDefinitionFunctions && inFunction && isExplicitRuleName(n.name, "LuauDefine")) {
      if (isTopLevelNode(n)) return true;
      inFunction = false;
      continue;
    }
    if (SPARKDOWN_ONLY.has(n.name) || isSparkdownExpression(n)) return false;
    if (isStoryNodeName(n.name)) return false;
    if (declaresOutsideLuau(n, read)) return false;
    if (isTopLevelNode(n)) return LUAU_STATEMENTS.has(n.name);
  }
  return false;
}

export function declaresOutsideLuau(node: SyntaxNodeLike, read: (from: number, to: number) => string): boolean {
  if (!VARIABLE_DEFINITION_NAMES.has(node.name)) return false;
  const modifier = findChild(findChildByName(node, `${node.name}_begin`)?.firstChild ?? null, "LuauScopeModifier");
  return modifier !== null && !LUAU_SCOPE_MODIFIERS.has(read(modifier.from, modifier.to).trim());
}

const ALTERNATORS_WITH_CODE = new Set(["LuauSparkdownSequentialAlternatorBlock", "LuauSparkdownConditionalAlternatorBlock"]);

export function isReadInOption(node: SyntaxNodeLike, read: (from: number, to: number) => string): boolean {
  const inStoryTextCode = storyTextCodePath();
  let inStatement = false;
  let inOption = false;
  for (let n: SyntaxNodeLike | null = node; n; n = n.parent) {
    if (inStoryTextCode(n)) continue;
    if (ALTERNATORS_WITH_CODE.has(n.name)) return inStatement && inOption;
    if (SPARKDOWN_ONLY.has(n.name) || isSparkdownExpression(n)) return false;
    if (isStoryNodeName(n.name)) return false;
    if (declaresOutsideLuau(n, read)) return false;
    if (LUAU_STATEMENTS.has(n.name)) inStatement = true;
    if (OPTION_HOLDERS.has(n.parent?.name ?? "")) inOption = followsSeparator(n);
  }
  return false;
}

export const OPTION_HOLDERS: ReadonlySet<string> = new Set(["LuauSparkdownSequentialAlternatorBlock_content", "LuauSparkdownAlternatorArmLines_content"]);

function followsSeparator(node: SyntaxNodeLike): boolean {
  let before = node.prevSibling;
  while (before && before.name !== "LuauAlternatorSeparator") before = before.prevSibling;
  return before !== null;
}

export function inLuauFunction(node: SyntaxNodeLike | null): boolean {
  for (let n = node; n; n = n.parent) {
    if (n.name === "LuauFunctionDefinition") return true;
  }
  return false;
}

export function luauReadingReportsAllAt(node: SyntaxNodeLike, read: (from: number, to: number) => string, uri?: string): boolean {
  if (uri !== undefined && isLuauDocument(uri)) return true;
  if (loweredLuauBodyOf(node) || loweredDefineStatementOf(node, read)) return true;
  return inLuauFunction(node) && isCheckedLuau(node, read);
}

const METHOD_HEADER = new Set([
  "LuauFunctionDeclarationName",
  "LuauFunctionName",
  "LuauFunctionParameters",
  "LuauFunctionReturnType",
  "LuauGenericsDeclaration",
]);

export function loweredLuauBodyOf<N extends SyntaxNodeLike>(node: N | null): NodeOf<N> | null {
  const inStoryTextCode = storyTextCodePath();
  for (let n = node as LinkedNode | null; n?.parent; n = n.parent) {
    if (!inStoryTextCode(n) && (SPARKDOWN_ONLY.has(n.name) || SPARKDOWN_EXPRESSIONS.has(n.name))) return null;
    const content = n.parent;
    const method =
      content.name === "LuauMethodDefinition_content" ||
      (content.name === "LuauFunctionDefinition_content" && isDefineMemberContent(content.parent?.parent));
    if (method) return METHOD_HEADER.has(n.name) ? null : (content.parent as NodeOf<N> | null);
    if (content.name === "LuauSparkleHandlerClosure_content") return content.parent as NodeOf<N> | null;
  }
  return null;
}

const DOUBLE_QUOTED_INTERPOLATION = "LuauDoubleQuotedStringInterpolation";

export function storyStoreOf(node: SyntaxNodeLike | null, read: (from: number, to: number) => string): SyntaxNodeLike | null {
  let store: SyntaxNodeLike | null = null;
  const inStoryTextCode = storyTextCodePath();
  for (let n = node; n; n = n.parent) {
    if (!inStoryTextCode(n) && (SPARKDOWN_ONLY.has(n.name) || SPARKDOWN_EXPRESSIONS.has(n.name))) return null;
    if (!store && n.name.startsWith(DOUBLE_QUOTED_INTERPOLATION)) return null;
    if (!store && VARIABLE_DEFINITION_NAMES.has(n.name)) {
      const modifier = findChild(findChildByName(n, `${n.name}_begin`)?.firstChild ?? null, "LuauScopeModifier");
      if (modifier && read(modifier.from, modifier.to).trim() === "store") store = n;
    }
  }
  return store && !inLuauFunction(store) && !luauReadingReportsAllAt(store, read) ? store : null;
}

export function loweredReadingEnd(body: SyntaxNode): number {
  return body.getChild("LuauSparkleHandlerClosure_content")?.to ?? body.to;
}

export function isReadLuau(node: SyntaxNode, read: (from: number, to: number) => string): boolean {
  return isCheckedLuau(node, read) || isReadInOption(node, read) || loweredLuauBodyOf(node) !== null || loweredDefineStatementOf(node, read) !== null;
}

export function isCheckedLuauAt(anyNode: SyntaxNode, position: number, read: (from: number, to: number) => string): boolean {
  let root = anyNode;
  while (root.parent) root = root.parent;
  return isCheckedLuau(root.resolveInner(position, 1), read);
}

export { RESERVED };

export const STATEMENT_BREAKS = new Set([
  ...VARIABLE_DEFINITION_NAMES,
  ...REASSIGNMENT_NAMES,
  "LuauFunctionDefinition",
  "LuauGotoStatement",
  "LuauDataTypeDeclaration",
  "LuauFunctionTypeDeclaration",
  "LuauDefine",
  "LuauLayout",
  "LuauScreen",
  "LuauComponent",
]);

export function breaksStatement(text: string): boolean {
  const words = FIRST_NAME.exec(text);
  const word = words?.[1];
  if (word === "function") return words?.[2] !== undefined;
  return word !== undefined && !RESERVED.has(word);
}

export function breaksAcrossLine(between: string): boolean {
  return between.includes("\n");
}

export function endsStatementBefore(name: string, previousToken: string | undefined): boolean {
  if (!STATEMENT_BREAKS.has(name)) return false;
  return !isExplicitRuleName(name, "LuauReassignment") || previousToken === "then" || previousToken === "else";
}

export function checkerReadsOnTo(node: SyntaxNode, tokenFrom: number | undefined, read: (from: number, to: number) => string): boolean {
  const lowered = loweredLuauBodyOf(node);
  if (lowered) return tokenFrom === undefined || (tokenFrom < lowered.to && readingCarriesOnTo(node, tokenFrom, read));
  if (loweredDefineStatementOf(node, read) || loweredDefinePropertyOf(node, read)) return tokenFrom === undefined || readingCarriesOnTo(node, tokenFrom, read);
  if (isReadInOption(node, read)) return true;
  if (!isCheckedLuau(node, read)) {
    const expression = loweredExpressionOf(node);
    return !!expression && (tokenFrom === undefined || tokenFrom < expression.to || unclosedBrace(expression));
  }
  if (tokenFrom === undefined) return true;
  let root = node;
  while (root.parent) root = root.parent;
  if (!isCheckedLuau(root.resolveInner(tokenFrom, 1), read)) return false;
  return readingCarriesOnTo(node, tokenFrom, read);
}

const STORY_BRACES = new Set(["LuauInterpolatedStringExpression", "LuauFunctionCallShorthand"].flatMap(explicitRuleNames));
const STORY_TEXT = new Set([
  "TextChunk",
  "ChoiceStartText",
  "ChoiceStartTextContent",
  "ChoiceOnlyText",
  "ChoiceOnlyTextContent",
  "ChoiceInnerText",
]);
const ARM_STORY = new Set(["LuauSparkdownAlternatorArm", "LuauSparkdownInlineGluedAlternatorArm"]);
const ALTERNATOR_HEADS = new Set(["LuauAlternatorHead", "LuauAlternatorLineStartHead"].flatMap(explicitRuleNames));
const STORY_CONDITIONAL_ALTERNATORS = new Set(
  ["LuauSparkdownConditionalAlternatorBlock", "LuauSparkdownInlineGluedConditionalAlternatorBlock"].flatMap(explicitRuleNames),
);

export function enclosingAlternator(node: SyntaxNode | null): SyntaxNode | null {
  for (let n = node; n; n = n.parent) {
    if (ALTERNATOR_CANDIDATES.has(n.name) || STORY_CONDITIONAL_ALTERNATORS.has(n.name)) return n;
  }
  return null;
}

export function loweredExpressionOf(node: SyntaxNode | null): SyntaxNode | null {
  for (let n = node; n?.parent; n = n.parent) {
    if (isExplicitRuleName(n.name, "ChoiceCondition")) return n;
    if (ALTERNATOR_HEADS.has(n.name)) return enclosingAlternator(n.parent);
    if (isExplicitRuleName(n.name, "LuauConditionalAlternatorCondition")) {
      const holder = n.parent.parent?.name === STORY_CONDITIONAL_HEAD ? n.parent.parent.parent?.parent : n.parent.parent;
      if (holder && STORY_CONDITIONAL_ALTERNATORS.has(holder.name)) return holder;
    }
    const arms = n.parent.parent;
    if (arms && isExplicitRuleName(arms.name, "LuauAlternatorArms") && n.parent.name === `${arms.name}_content`) {
      if (LUAU_STATEMENTS.has(n.name) || ARM_STORY.has(n.name)) return null;
      const alternator = arms.parent?.parent;
      return alternator && ALTERNATOR_CANDIDATES.has(alternator.name) ? alternator : null;
    }
    if (STORY_BRACES.has(n.name)) {
      for (let text: SyntaxNode | null = n.parent; text; text = text.parent) {
        if (STORY_TEXT.has(text.name)) return n;
        if (isExplicitRuleName(text.name, "Tag") || isLuauNodeName(text.name)) return null;
      }
      return null;
    }
  }
  return null;
}

function unclosedBrace(expression: SyntaxNode): boolean {
  if (!STORY_BRACES.has(expression.name)) return false;
  const close = expression.getChild(`${expression.name}_end`);
  return !close || close.from === close.to;
}

export function readingCarriesOnTo(node: SyntaxNode, tokenFrom: number, read: (from: number, to: number) => string): boolean {
  let root = node;
  while (root.parent) root = root.parent;
  const token = root.resolveInner(tokenFrom, 1);
  for (let n: SyntaxNode | null = token; n; n = n.parent) {
    if (!STATEMENT_BREAKS.has(n.name)) continue;
    const own = textWithoutComments(node, read).trimEnd();
    const lastWord = LAST_NAME.exec(own)?.[1];
    if (!endsStatementBefore(n.name, lastWord)) return true;
    const text = read(n.from, n.to);
    if (n.from + text.length - text.trimStart().length !== tokenFrom || !breaksStatement(text)) return true;
    return !breaksAcrossLine(read(node.from + own.length, tokenFrom));
  }
  return true;
}

function textWithoutComments(node: SyntaxNode, read: (from: number, to: number) => string): string {
  let text = "";
  let at = node.from;
  const walk = (parent: SyntaxNode): void => {
    for (let child = parent.firstChild; child; child = child.nextSibling) {
      if (!COMMENT.test(child.name)) {
        walk(child);
        continue;
      }
      text += read(at, child.from) + " ".repeat(child.to - child.from);
      at = child.to;
    }
  };
  walk(node);
  return text + read(at, node.to);
}

function findChild(node: SyntaxNodeLike | null, name: string): SyntaxNodeLike | null {
  for (let child = node; child; child = child.nextSibling) {
    if (child.name === name) return child;
    const found = findChild(child.firstChild, name);
    if (found) return found;
  }
  return null;
}
