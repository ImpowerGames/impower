import type { SyntaxNode } from "@lezer/common";
import { isIfStatement } from "../../../syntax/defineSyntax";
import { isLineContinuation } from "../../../syntax/luauTreeHelpers";
import { authoredIslandEnd, typeCheckerReportsMissingValue } from "../../../lower/validation/validateAssignmentValue";
import { ancestorMatching, firstDescendant, nodeAfter } from "../../../syntax/cstTraversal";
import { findExplicitChild, isExplicitRuleName, nodeNameSet } from "../../../syntax/ruleNames";
import { isStoryCondition } from "../../../syntax/storyBlocks";
import { isReadLuau, loweredExpressionOf, storyStoreOf } from "../../../typecheck/bridge/LuauUnitNodes";
import { luauPositionOffset } from "../../../typecheck/bridge/readLuauAst";
import type { SparkdownSyntaxNodeRef } from "../../../types/documentTypes";
import {
  checkerReadsOnToInHost,
  inLuauDocument,
  inOptionReading,
  inPureLuau,
  isRunWrapperEnd,
  lexedExpressionAfter,
  lexedTokenAfter,
  lineBreakEnd,
  LUAU_BLOCK_COMMENT_NAMES,
  luauTokenAt,
  MISSING_EXPRESSION,
  type LuauValidationHost,
} from "./luauScanContext";

const IF_EXPRESSION_WITHOUT_VALUE = "Expected identifier when parsing expression";
const IF_EXPRESSION_WITHOUT_THEN = "Expected 'then' when parsing if then else expression";
const IF_EXPRESSION_WITHOUT_ELSE = "Expected 'else' when parsing if then else expression";
const IF_STATEMENT_WITHOUT_THEN = "Expected 'then' when parsing if statement";

const LUAU_IF_STATEMENT_CONDITION = nodeNameSet([
  "LuauIfBlockCondition",
  "LuauElseifBlockCondition",
  "LuauSparkdownExplicitIfCondition",
]);
const STORY_CONDITION_BLOCKS: ReadonlySet<string> = new Set(["LuauSparkdownIfBlock", "LuauSparkdownElseifBlock"]);
const IF_CONDITION_TRIVIA = nodeNameSet([
  "LuauConditionLeadingBreak",
  "LuauComment",
  "LuauLineComment",
  "LuauDocLineComment",
  "LuauBlockComment",
  "ExtraWhitespace",
  "Newline",
]);
const VALUE_BRACE_CONTENTS = nodeNameSet([
  "LuauInterpolatedStringExpression_content",
  "LuauDoubleQuotedStringInterpolation_content",
  "LuauSparklePropClosure_content",
  "LuauTable_content",
]);
const LUAU_CONTROL_KEYWORD = nodeNameSet(["LuauControlKeyword"]);
const LUAU_IF_KEYWORD = nodeNameSet(["LuauIfKeyword"]);
const LUAU_THEN_KEYWORD = nodeNameSet(["LuauThenKeyword"]);
const LUAU_UNTIL_KEYWORD = nodeNameSet(["LuauUntilKeyword"]);
const LUAU_ELSE_KEYWORD = nodeNameSet(["LuauElseKeyword"]);
const LUAU_ELSEIF_KEYWORD = nodeNameSet(["LuauElseifKeyword"]);
const IF_CLAUSE_TRIVIA = new Set([
  "LuauThenOperator",
  "LuauElseOperator",
  "LuauSparkdownExplicitThenOperator",
  "LuauSparkdownExplicitElseOperator",
  "LuauComment",
  "LuauLineComment",
  "LuauDocLineComment",
  ...LUAU_BLOCK_COMMENT_NAMES,
  "LuauCommaSeparator",
  "ExtraWhitespace",
  "OptionalWhitespace",
  "Newline",
]);
const LUAU_BINDING_INTERPOLATION_HOSTS = nodeNameSet([
  "LuauSparklePropAttribute",
  "LuauSparklePropClosureAttribute",
  "LuauSparklePropParenAttribute",
  "LuauElementContentStringInterpolated",
]);
const OPERATOR_FIRST_OPERATIONS = nodeNameSet([
  "LuauArithmeticOperation",
  "LuauCompareOperation",
  "LuauConcatOperation",
  "LuauLogicalOperation",
  "LuauLengthOperation",
  "LuauTypeCastOperation",
]);
const UNARY_OPERATORS = new Set(["-", "not", "#"]);

function isInlineConditional(node: SyntaxNode): boolean {
  return (
    isExplicitRuleName(node.parent?.name, "LuauInterpolatedStringExpression_content") &&
    !ancestorMatching(node.parent!.parent ?? undefined, LUAU_BINDING_INTERPOLATION_HOSTS)
  );
}

function firstPart(node: SyntaxNode | null, start: SyntaxNode | null = node?.firstChild ?? null): SyntaxNode | null {
  let part = start;
  while (part && IF_CLAUSE_TRIVIA.has(part.name)) part = part.nextSibling;
  return part ?? null;
}

function isValue(part: SyntaxNode, read: (from: number, to: number) => string): boolean {
  if (OPERATOR_FIRST_OPERATIONS.has(part.name)) {
    const operator = firstPart(findExplicitChild(part, `${part.name}_content`));
    return !!operator && isValue(operator, read);
  }
  if (!part.name.endsWith("Operator")) return true;
  const token = findExplicitChild(part, `${part.name}_begin`);
  if (!token || !UNARY_OPERATORS.has(read(token.from, token.to).trim())) return false;
  const operand = firstPart(part.parent, part.nextSibling);
  return !!operand && isValue(operand, read);
}

function clauseHasValue(clause: SyntaxNode, read: (from: number, to: number) => string): boolean {
  const content = findExplicitChild(clause, `${clause.name}_content`);
  let part = firstPart(content);
  if (part?.name === "LuauThenNextLineArm") {
    part = firstPart(findExplicitChild(part, `${part.name}_content`));
  }
  return !!part && !isLineContinuation(part) && isValue(part, read);
}

function edgeKeyword(clause: SyntaxNode, edge: "begin" | "end", names: typeof LUAU_ELSE_KEYWORD): SyntaxNode | null {
  const part = findExplicitChild(clause, `${clause.name}_${edge}`);
  return part && firstDescendant(part, names);
}

function* ifExpressionParts(content: SyntaxNode | null): Generator<SyntaxNode | null> {
  for (let c = content?.firstChild; c; c = c.nextSibling) {
    if (!isExplicitRuleName(c.name, "LuauTernaryElseifClause")) {
      yield c;
      if (isExplicitRuleName(c.name, "LuauThenExpression")) yield edgeKeyword(c, "end", LUAU_ELSEIF_KEYWORD);
      continue;
    }
    yield edgeKeyword(c, "begin", LUAU_ELSEIF_KEYWORD);
    for (let part = findExplicitChild(c, `${c.name}_content`)?.firstChild; part; part = part.nextSibling) {
      yield part;
    }
  }
}

function missingIfExpressionPart(
  node: SyntaxNode,
  read: (from: number, to: number) => string,
): { message: string; at: SyntaxNode | null } | null {
  const content = findExplicitChild(node, "LuauTernaryExpression_content");
  let at = firstDescendant(node, LUAU_IF_KEYWORD);
  let expecting: "condition" | "then" | "then value" | "else" = "condition";
  const missing = () => ({
    message:
      expecting === "condition" || expecting === "then value"
        ? IF_EXPRESSION_WITHOUT_VALUE
        : expecting === "then"
          ? IF_EXPRESSION_WITHOUT_THEN
          : IF_EXPRESSION_WITHOUT_ELSE,
    at,
  });
  for (const c of ifExpressionParts(content)) {
    if (!c) continue;
    if (isExplicitRuleName(c.name, "LuauTernaryExpressionCondition")) {
      if (expecting !== "condition") return missing();
      if (!clauseHasValue(c, read)) return { message: IF_EXPRESSION_WITHOUT_VALUE, at };
      const gluedThen = edgeKeyword(c, "end", LUAU_THEN_KEYWORD);
      if (gluedThen) at = gluedThen;
      expecting = gluedThen ? "then value" : "then";
    } else if (isExplicitRuleName(c.name, "LuauThenExpression")) {
      if (expecting !== "then" && expecting !== "then value") return missing();
      if (!clauseHasValue(c, read)) {
        return { message: IF_EXPRESSION_WITHOUT_VALUE, at: firstDescendant(c, LUAU_THEN_KEYWORD) ?? at };
      }
      at = edgeKeyword(c, "end", LUAU_ELSE_KEYWORD) ?? at;
      expecting = "else";
    } else if (c.name === "LuauElseifKeyword") {
      if (expecting !== "else") return missing();
      at = c;
      expecting = "condition";
    } else if (isExplicitRuleName(c.name, "LuauElseExpression")) {
      if (expecting !== "else") return missing();
      if (!clauseHasValue(c, read)) {
        return { message: IF_EXPRESSION_WITHOUT_VALUE, at: firstDescendant(c, LUAU_ELSE_KEYWORD) ?? at };
      }
      return null;
    }
  }
  return missing();
}

function reportTernaryMissingElse(host: LuauValidationHost, nodeRef: SparkdownSyntaxNodeRef): boolean {
  const text = host.documentText();
  const start = firstDescendant(nodeRef.node, LUAU_IF_KEYWORD)?.from ?? nodeRef.from;
  const error = lexedExpressionAfter(host, start, authoredIslandEnd(nodeRef.node, text)).errors[0];
  if (!error?.message.startsWith(`${IF_EXPRESSION_WITHOUT_ELSE}, got `)) return false;
  let from = luauPositionOffset(error.location.begin, text, host.luauCache);
  let to = luauPositionOffset(error.location.end, text, host.luauCache);
  let message = error.message;
  if (isRunWrapperEnd(host, from)) {
    from = to = from - 1;
    message = `${IF_EXPRESSION_WITHOUT_ELSE}, got <eof>`;
  }
  const atEof = message.endsWith("got <eof>");
  if (!checkerReadsOnToInHost(host, nodeRef.node, atEof ? undefined : from)) return false;
  host.luauError(message, from, to);
  return true;
}

function validateTernaryExpression(host: LuauValidationHost, nodeRef: SparkdownSyntaxNodeRef): void {
  if (isInlineConditional(nodeRef.node) || loweredExpressionOf(nodeRef.node) || isIfStatement(nodeRef.node) || inOptionReading(host, nodeRef.node)) return;
  const read = (from: number, to: number) => host.read(from, to);
  const found = missingIfExpressionPart(nodeRef.node, read);
  if (!found) return;
  const after = luauTokenAt(host, found.at?.to ?? nodeRef.to, authoredIslandEnd(nodeRef.node, host.documentText()));
  const lowered = host.loweredReadingErrors(nodeRef.node);
  const readingReports = lowered
    ? lowered.some((error) => error.message.startsWith(found.message) && error.from >= nodeRef.from)
    : !!after && checkerReadsOnToInHost(host, nodeRef.node, after.from);
  if (inPureLuau(host, nodeRef.node) && readingReports) return;
  if (
    found.message === IF_EXPRESSION_WITHOUT_VALUE &&
    typeCheckerReportsMissingValue(nodeRef.node, found.at?.to ?? nodeRef.to, read, () => host.documentText(), host.luauCache, host.noteLexed)
  ) {
    return;
  }
  if (found.message === IF_EXPRESSION_WITHOUT_ELSE && reportTernaryMissingElse(host, nodeRef)) {
    return;
  }
  host.luauError(found.message, found.at?.from ?? nodeRef.from, found.at?.to ?? nodeRef.to);
}

function conditionExpressionEnd(host: LuauValidationHost, condition: SyntaxNode): number {
  if (condition.name === "LuauSparkdownExplicitIfCondition") {
    const text = host.documentText();
    return luauPositionOffset(
      lexedExpressionAfter(host, condition.from, condition.to).expr.location.end,
      text,
      host.luauCache,
    );
  }
  const content = findExplicitChild(condition, `${condition.name}_content`);
  let end = content?.from ?? condition.from;
  for (let c = content?.firstChild; c; c = c.nextSibling) {
    if (c.type.isError) break;
    if (!IF_CONDITION_TRIVIA.has(c.name)) end = c.to;
  }
  return end;
}

function validateIfStatementCondition(host: LuauValidationHost, nodeRef: SparkdownSyntaxNodeRef): void {
  const end = findExplicitChild(nodeRef.node, `${nodeRef.name}_end`);
  if (end && firstDescendant(end, LUAU_THEN_KEYWORD)) return;
  const text = host.documentText();
  const authoredEnd = authoredIslandEnd(nodeRef.node, text);
  if (authoredEnd !== undefined && isStoryCondition(nodeRef.node)) {
    const expressionError = lexedExpressionAfter(host, nodeRef.from, authoredEnd).errors[0];
    if (expressionError && !expressionError.message.startsWith("Expected the end of the expression")) {
      if (expressionError.message.endsWith("got <eof>")) {
        host.luauError(expressionError.message, authoredEnd, lineBreakEnd(host, authoredEnd));
      }
      return;
    }
  }
  const got = lexedTokenAfter(host, conditionExpressionEnd(host, nodeRef.node), authoredEnd);
  const eof = authoredEnd ?? host.tree?.length ?? nodeRef.to;
  const eofEnd = authoredEnd !== undefined && isStoryCondition(nodeRef.node) ? lineBreakEnd(host, eof) : eof;
  host.luauError(
    `${IF_STATEMENT_WITHOUT_THEN}, got ${got == null ? "<eof>" : `'${got.text}'`}`,
    got?.from ?? eof,
    got == null ? eofEnd : got.from + got.text.length,
  );
}

function validateReturnAsValue(host: LuauValidationHost, nodeRef: SparkdownSyntaxNodeRef): void {
  const node = nodeRef.node;
  if (!node.parent || !VALUE_BRACE_CONTENTS.has(node.parent.name)) return;
  const read = (from: number, to: number) => host.read(from, to);
  if (isReadLuau(node, read) || loweredExpressionOf(node) || storyStoreOf(node, read)) return;
  const keyword = firstDescendant(node, LUAU_CONTROL_KEYWORD) ?? node;
  host.luauError(`${MISSING_EXPRESSION}, got 'return'`, keyword.from, keyword.to);
}

export function validateLuauControlFlow(host: LuauValidationHost, nodeRef: SparkdownSyntaxNodeRef): void {
  if (isExplicitRuleName(nodeRef.name, "LuauTernaryExpression")) {
    validateTernaryExpression(host, nodeRef);
  }
  if (isExplicitRuleName(nodeRef.name, "LuauReturnStatement")) {
    validateReturnAsValue(host, nodeRef);
  }
  if (STORY_CONDITION_BLOCKS.has(nodeRef.name)) {
    const content = findExplicitChild(nodeRef.node, `${nodeRef.name}_content`);
    if (!content?.getChild("LuauSparkdownExplicitIfCondition")) {
      const begin = findExplicitChild(nodeRef.node, `${nodeRef.name}_begin`);
      const at = host.text?.lineAt(begin?.to ?? nodeRef.from).to ?? nodeRef.to;
      host.luauError(`${MISSING_EXPRESSION}, got <eof>`, at, lineBreakEnd(host, at));
    }
  }
  if (nodeRef.name === "LuauSparkdownRepeatLoop") {
    const end = findExplicitChild(nodeRef.node, `${nodeRef.name}_end`);
    const until = end ? firstDescendant(end, LUAU_UNTIL_KEYWORD) : null;
    if (until) {
      const at = host.text?.lineAt(until.to).to ?? until.to;
      let next = nodeAfter(nodeRef.node);
      while (next && next.from === next.to) next = nodeAfter(next);
      if (next?.name !== "LuauSparkdownExplicitUntilCondition" || next.from > at) {
        host.luauError(`${MISSING_EXPRESSION}, got <eof>`, at, lineBreakEnd(host, at));
      }
    }
  }
  if (LUAU_IF_STATEMENT_CONDITION.has(nodeRef.name) && !inLuauDocument(host)) {
    validateIfStatementCondition(host, nodeRef);
  }
}
