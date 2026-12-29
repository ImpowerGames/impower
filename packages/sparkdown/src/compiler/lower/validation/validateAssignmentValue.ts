import { getDescendent } from "@impower/textmate-grammar-tree/src/tree/utils/getDescendent";
import { type SyntaxNode } from "@lezer/common";
import { ErrorType } from "../../types/Error";
import { startsComment } from "../../syntax/codeComments";
import { nodeAfter, nodePast } from "../../syntax/cstTraversal";
import {
  TRAILING_STATEMENT_NAMES,
  VARIABLE_DEFINITION_BEGIN_NAMES,
  VARIABLE_DEFINITION_END_NAMES,
  VARIABLE_DEFINITION_NAMES,
  ownAssignmentOperation,
} from "../../syntax/declarations";
import { lineBreakValues } from "../../syntax/luauTreeHelpers";
import {
  LUAU_STATEMENT_KEYWORDS,
  REASSIGNMENT_NAMES,
  commaLineBreakValue,
  isExplicitRuleName,
  isListCommaName,
  isUnreadTokenAt,
  nodeNameSet,
  reassignmentParts,
} from "../../syntax/ruleNames";
import {
  enclosingUnclosedIslandEnd,
  storyIslandEnd,
  unclosedIslandEnd,
} from "../../syntax/storyBlocks";
import {
  AstExprBinary,
  AstExprCall,
  AstExprError,
  AstExprIndexExpr,
  AstExprIndexName,
  AstExprUnary,
} from "../../typecheck/luau/Ast";
import {
  checkerReadsOnTo,
  loweredLuauBodyOf,
  luauReadingReportsAllAt,
  readingCarriesOnTo,
} from "../../typecheck/bridge/LuauUnitNodes";
import type { LuauDocumentCache } from "../../typecheck/bridge/luauDocumentCache";
import {
  isLuauNameAt,
  luauPositionOffset,
  nextLuauToken,
  readLuauExpressionAfter,
} from "../../typecheck/bridge/readLuauAst";
import { storyRunOnStart } from "../../typecheck/bridge/luauStatementError";
import type { LowerContext } from "../context";
import { commaBeforeStatement, typeOperatorLineValue } from "../luau/lineContinuation";
import { offsetAt, readExpressionAst } from "../luau/luauAst";
import { makeSource } from "../weave/debugMetadata";

const COMMENT_NAMES: ReadonlySet<string> = nodeNameSet([
  "LuauLineComment",
  "LuauDocLineComment",
  "LuauBlockComment",
  "LuauTypeTrailingBlockComment",
  "LuauUncallableValueTrailingBlockComment",
  "LuauCallableValueTrailingBlockComment",
  "LuauTypeTrailingBlockCommentClose",
  "LuauComment",
]);

function isInsignificant(name: string): boolean {
  return (
    name === "OptionalWhitespace" ||
    name === "Whitespace" ||
    name === "ExtraWhitespace" ||
    name === "RequiredWhitespace" ||
    name === "Newline" ||
    COMMENT_NAMES.has(name)
  );
}

export function validateStatementNode(
  node: SyntaxNode,
  continuation: readonly SyntaxNode[],
  ctx: LowerContext,
): void {
  const text = ctx.documentText?.();
  if (
    text !== undefined &&
    (unclosedIslandEnd(node, text) ?? enclosingUnclosedIslandEnd(node, text)) !== undefined
  ) {
    return;
  }
  if (REASSIGNMENT_NAMES.has(node.name)) {
    const parts = reassignmentParts(node);
    const isOperation = (part: SyntaxNode) =>
      isExplicitRuleName(part.name, "LuauAssignmentOperation");
    let rest = continuation;
    while (!parts.some(isOperation)) {
      const at = rest.findIndex((n) => !isInsignificant(n.name));
      const next = at < 0 ? undefined : rest[at];
      if (!next) break;
      parts.push(
        ...rest.slice(0, at),
        ...(REASSIGNMENT_NAMES.has(next.name) ? reassignmentParts(next) : [next]),
      );
      rest = rest.slice(at + 1);
    }
    validateReassignmentList(parts, rest, ctx);
    const op = parts.find(isOperation);
    if (op) validateAssignmentValue(op, ctx);
    return;
  }
  if (VARIABLE_DEFINITION_NAMES.has(node.name)) {
    validateVariableDefinition(node, continuation, ctx);
    return;
  }
  if (
    node.name === "LuauSparkdownExplicitStatement" ||
    node.name === "LuauSparkdownExplicitBlockStatement"
  ) {
    const declaration = getDescendent(["LuauSparkdownVariableDefinition"], node);
    if (declaration) {
      validateVariableDefinition(declaration, continuation, ctx);
      return;
    }
    const content = node.getChild(`${node.name}_content`);
    if (content) validateReassignmentList(childrenOf(content), continuation, ctx);
    return;
  }
  const op = siblingAssignmentOperation(node);
  if (op) validateAssignmentValue(op, ctx);
}

function childrenOf(node: SyntaxNode): SyntaxNode[] {
  const children: SyntaxNode[] = [];
  for (let child = node.firstChild; child; child = child.nextSibling) children.push(child);
  return children;
}

const STORE_LINK_NAMES = nodeNameSet([
  "LuauParenthetical",
  "LuauChainedFunctionCall",
  "LuauChainedPropertyAccess",
]);

const SIBLING_BRIDGE: ReadonlySet<string> = nodeNameSet([
  "Newline",
  "ExtraWhitespace",
  "LuauComment",
  "LuauBlockComment",
  "LuauUncallableValueTrailingBlockComment",
  "LuauCallableValueTrailingBlockComment",
]);

function siblingAssignmentOperation(node: SyntaxNode): SyntaxNode | null {
  for (let next = nodeAfter(node); next; next = nodeAfter(next)) {
    if (SIBLING_BRIDGE.has(next.name) || STORE_LINK_NAMES.has(next.name)) {
      continue;
    }
    return isExplicitRuleName(next.name, "LuauAssignmentOperation") ? next : null;
  }
  return null;
}

function luauReadingReportsUnread(
  node: SyntaxNode,
  offset: number,
  read: (from: number, to: number) => string,
): boolean {
  if (!isUnreadTokenAt(node, offset)) return false;
  return checkerReadsOnTo(node, offset, read) || loweredLuauBodyOf(node) !== null;
}

export function validateAssignmentValue(opNode: SyntaxNode, ctx: LowerContext): void {
  if (!ctx.diagnostics) return;
  const operator = getDescendent("LuauAssignmentOperator", opNode);
  if (!operator) return;
  for (let sib = operator.nextSibling; sib; sib = sib.nextSibling) {
    if (
      sib.name === "LuauAssignmentLineBreak"
        ? lineBreakValues(sib).length > 0
        : !isInsignificant(sib.name)
    ) {
      return;
    }
  }
  const range = operatorTokenRange(operator, ctx);
  const read = (from: number, to: number) => ctx.read(from, to);
  const doc = wholeDocument(opNode, read, ctx.documentText);
  if (enclosingUnclosedIslandEnd(opNode, doc) !== undefined) return;
  const islandEnd = authoredIslandEnd(opNode, doc);
  const next = nextSignificantToken(opNode, operator.to, read, ctx.documentText, islandEnd, ctx.luauCache);
  if (next && luauReadingReportsUnread(opNode, next.from, read)) return;
  if (checkerReadsOnTo(opNode, next?.from, read)) {
    const value = readLuauExpressionAfter(operator.to, doc, islandEnd, ctx.luauCache);
    if (value.errors.every((error) => error.message.startsWith("Expected the end of the expression"))) {
      return;
    }
  }
  if (typeCheckerReportsMissingValue(opNode, operator.to, read, ctx.documentText, ctx.luauCache)) return;
  const got = nextTokenAfter(opNode, range.to, ctx);
  const atKeyword =
    got !== null &&
    (LUAU_STATEMENT_KEYWORDS.has(got.text) || got.text === "}") &&
    ctx.lineNumber(got.from) > ctx.lineNumber(range.to) &&
    !checkerReadsOnTo(opNode, got.from, read);
  const sourceRange = atKeyword
    ? { from: got.from, to: got.from + got.text.length }
    : range;
  ctx.diagnostics.push({
    message: `Expected identifier when parsing expression, got ${display(got)}`,
    severity: ErrorType.Error,
    source: makeSource(sourceRange.from, sourceRange.to, ctx),
  });
}

function validateListComma(
  comma: SyntaxNode,
  afterAssignment: boolean,
  ctx: LowerContext,
): void {
  if (!ctx.diagnostics) return;
  const text = ctx.read(comma.from, comma.to);
  const at = comma.from + text.length - text.trimStart().length;
  const read = (from: number, to: number) => ctx.read(from, to);
  if (afterAssignment && typeCheckerReportsMissingValue(comma, at + 1, read, ctx.documentText, ctx.luauCache)) {
    return;
  }
  const doc = wholeDocument(comma, read, ctx.documentText);
  const after = nextSignificantToken(
    comma,
    at + 1,
    read,
    ctx.documentText,
    authoredIslandEnd(comma, doc),
    ctx.luauCache,
  );
  if (after && luauReadingReportsUnread(comma, after.from, read)) return;
  if (!afterAssignment && after && isLuauNameAt(after.from, doc, ctx.luauCache) && readingCarriesOnTo(comma, after.from, read)) {
    return;
  }
  if (!afterAssignment && after && luauReadingReportsAllAt(comma, read) && checkerReadsOnTo(comma, after.from, read)) {
    return;
  }
  const got = nextTokenAfter(comma, at + 1, ctx);
  const parsing = afterAssignment ? "expression" : "variable name";
  ctx.diagnostics.push({
    message: `Expected identifier when parsing ${parsing}, got ${display(got)}`,
    severity: ErrorType.Error,
    source: makeSource(at, at + 1, ctx),
  });
}

function validateSecondAssignment(opNode: SyntaxNode, ctx: LowerContext): void {
  if (!ctx.diagnostics) return;
  const operator = getDescendent("LuauAssignmentOperator", opNode);
  if (!operator) return;
  const range = operatorTokenRange(operator, ctx);
  const got = ctx.read(range.from, range.to);
  ctx.diagnostics.push({
    message: `Expected identifier when parsing expression, got '${got}'`,
    severity: ErrorType.Error,
    source: makeSource(range.from, range.to, ctx),
  });
}

interface ReassignmentScanState {
  sawAssignment: boolean;
  compound: boolean;
  onlyTargets: boolean;
  sawTargetComma: boolean;
  last: SyntaxNode | null;
}

function stepReassignmentChild(
  child: SyntaxNode,
  state: ReassignmentScanState,
  ctx: LowerContext,
): boolean {
  if (!state.sawAssignment && !isExplicitRuleName(child.name, "LuauAssignmentOperation")) {
    if (isListCommaName(child.name)) state.sawTargetComma = true;
    else if (!isExplicitRuleName(child.name, "LuauAccessPath") && child.name !== "LuauVariable") {
      state.onlyTargets = false;
    }
  }
  if (isExplicitRuleName(child.name, "LuauAssignmentOperation")) {
    if (state.sawAssignment) {
      validateSecondAssignment(child, ctx);
      return true;
    }
    state.sawAssignment = true;
    const operator = getDescendent("LuauAssignmentOperator", child);
    const range = operator && operatorTokenRange(operator, ctx);
    const opText = range ? ctx.read(range.from, range.to) : "=";
    state.compound = opText !== "=";
    if (state.compound && state.sawTargetComma && range) {
      reportParseError(`Expected '=' when parsing assignment, got '${opText}'`, range, ctx);
      return true;
    }
  } else if (state.compound && isListCommaName(child.name)) {
    const text = ctx.read(child.from, child.to);
    const at = child.from + text.length - text.trimStart().length;
    if (typeCheckerReportsMissingValue(child, at, (from, to) => ctx.read(from, to), ctx.documentText, ctx.luauCache)) {
      return true;
    }
    reportParseError(
      "Expected identifier when parsing expression, got ','",
      { from: at, to: at + 1 },
      ctx,
    );
    return true;
  } else if (
    state.sawAssignment &&
    state.last &&
    isListCommaName(state.last.name) &&
    cannotBeginValue(child, ctx)
  ) {
    validateListComma(state.last, true, ctx);
    return true;
  }
  state.last = commaLineBreakValue(child) ?? child;
  return false;
}

function finishReassignmentWithoutAssignment(
  state: ReassignmentScanState,
  ctx: LowerContext,
): void {
  if (!state.onlyTargets || !state.sawTargetComma || !state.last) return;
  if (isListCommaName(state.last.name)) {
    validateListComma(state.last, true, ctx);
    return;
  }
  const got = nextTokenAfter(state.last, state.last.to, ctx);
  const at = got?.from ?? state.last.to;
  reportParseError(
    `Expected '=' when parsing assignment, got ${display(got)}`,
    { from: at, to: at + (got?.text.length ?? 0) },
    ctx,
  );
}

function validateReassignmentList(
  parts: readonly SyntaxNode[],
  continuation: readonly SyntaxNode[],
  ctx: LowerContext,
): void {
  const state: ReassignmentScanState = {
    sawAssignment: false,
    compound: false,
    onlyTargets: true,
    sawTargetComma: false,
    last: null,
  };
  for (const child of parts) {
    if (isInsignificant(child.name)) continue;
    if (stepReassignmentChild(child, state, ctx)) return;
  }
  if (!state.sawAssignment) {
    finishReassignmentWithoutAssignment(state, ctx);
    return;
  }
  const beforeStatement = commaBeforeStatement([state.last, ...continuation], ctx);
  if (beforeStatement) {
    validateListComma(beforeStatement, true, ctx);
    return;
  }
  const lastContinued = continuation.findLast((n) => !isInsignificant(n.name));
  if (lastContinued?.name === "LuauCommaSeparator") {
    validateListComma(lastContinued, true, ctx);
  } else if (!lastContinued && isListCommaName(state.last?.name)) {
    validateListComma(state.last!, true, ctx);
  }
}

function isDeclarationTrivia(name: string): boolean {
  return (
    isInsignificant(name) ||
    VARIABLE_DEFINITION_BEGIN_NAMES.has(name) ||
    VARIABLE_DEFINITION_END_NAMES.has(name)
  );
}

interface VariableDefScanState {
  sawAssignmentOp: boolean;
  hasValueGroup: boolean;
  trailingStatements: number;
  lastTarget: SyntaxNode | null;
  unresolvedComma: SyntaxNode | null;
  unresolvedAfterAssignment: boolean;
  previous: SyntaxNode | null;
}

function stepVariableDefChild(
  child: SyntaxNode,
  state: VariableDefScanState,
  ctx: LowerContext,
): void {
  const pendingComma = state.unresolvedComma;
  state.unresolvedComma = null;
  const before = state.previous;
  state.previous = child;
  if (isExplicitRuleName(child.name, "LuauVariableAssignment")) {
    const opNode = ownAssignmentOperation(child);
    if (state.sawAssignmentOp) {
      if (opNode) validateSecondAssignment(opNode, ctx);
      else state.hasValueGroup = true;
      return;
    }
    if (getDescendent("LuauVariableName", child)) state.lastTarget = child;
    if (opNode) state.sawAssignmentOp = true;
    return;
  }
  if (isListCommaName(child.name)) {
    const value = state.sawAssignmentOp ? commaLineBreakValue(child) : null;
    if (value) {
      state.hasValueGroup = true;
    } else {
      state.unresolvedComma = child;
      state.unresolvedAfterAssignment = state.sawAssignmentOp;
    }
    return;
  }
  if (
    isExplicitRuleName(child.name, "LuauAccessPath") &&
    !state.sawAssignmentOp &&
    !state.hasValueGroup
  ) {
    state.lastTarget = child;
    return;
  }
  if (
    child.name === "LuauFunctionDefinition" &&
    state.sawAssignmentOp &&
    isListCommaName(before?.name)
  ) {
    state.hasValueGroup = true;
    return;
  }
  if (TRAILING_STATEMENT_NAMES.has(child.name)) {
    if (pendingComma && child.name !== "LuauFunctionDefinition") {
      validateListComma(pendingComma, state.unresolvedAfterAssignment, ctx);
    }
    state.trailingStatements++;
    return;
  }
  if (pendingComma && state.unresolvedAfterAssignment && cannotBeginValue(child, ctx)) {
    validateListComma(pendingComma, true, ctx);
  }
  state.hasValueGroup = true;
}

function findContinuationOp(continuation: readonly SyntaxNode[]): SyntaxNode | null {
  for (const n of continuation) {
    if (n.name === "LuauCommaSeparator") break;
    if (isExplicitRuleName(n.name, "LuauAssignmentOperation")) return n;
  }
  return null;
}

function followsRunOn(declaration: SyntaxNode, comma: SyntaxNode, ctx: LowerContext): boolean {
  const text = wholeDocument(declaration, (from, to) => ctx.read(from, to), ctx.documentText);
  const runOn = storyRunOnStart(declaration, text, ctx.luauCache);
  return runOn !== undefined && runOn <= comma.from;
}

function validateVariableDefinition(
  node: SyntaxNode,
  continuation: readonly SyntaxNode[],
  ctx: LowerContext,
): void {
  const content = node.getChild(`${node.name}_content`);
  const state: VariableDefScanState = {
    sawAssignmentOp: false,
    hasValueGroup: false,
    trailingStatements: 0,
    lastTarget: null,
    unresolvedComma: null,
    unresolvedAfterAssignment: false,
    previous: null,
  };
  for (let child = content?.firstChild ?? null; child; child = child.nextSibling) {
    if (!isDeclarationTrivia(child.name)) stepVariableDefChild(child, state, ctx);
  }
  const lastContinued = continuation.findLast((n) => !isDeclarationTrivia(n.name));
  const valuesAfterComma =
    state.unresolvedComma != null &&
    state.unresolvedAfterAssignment &&
    state.trailingStatements === 0 &&
    lastContinued != null;
  const beforeStatement =
    state.sawAssignmentOp &&
    commaBeforeStatement([state.unresolvedComma ?? state.previous, ...continuation], ctx);
  if (beforeStatement) {
    validateListComma(beforeStatement, true, ctx);
  } else if (lastContinued?.name === "LuauCommaSeparator") {
    validateListComma(lastContinued, true, ctx);
  } else if (state.unresolvedComma && !valuesAfterComma && !followsRunOn(node, state.unresolvedComma, ctx)) {
    validateListComma(state.unresolvedComma, state.unresolvedAfterAssignment, ctx);
  }
  if (!state.lastTarget) return;

  let firstOp = isExplicitRuleName(state.lastTarget.name, "LuauVariableAssignment")
    ? ownAssignmentOperation(state.lastTarget)
    : null;
  if (!firstOp && state.trailingStatements === 0 && !valuesAfterComma) {
    firstOp = findContinuationOp(continuation);
  }
  if (!firstOp && !state.sawAssignmentOp) firstOp = typeOperatorLineValue(node);
  if (firstOp) validateAssignmentValue(firstOp, ctx);
}

function cannotBeginValue(node: SyntaxNode, ctx: LowerContext): boolean {
  const reading = readExpressionAst([node], ctx);
  if (!reading || !(reading.expr instanceof AstExprError)) return false;
  const error = reading.source.errors[0];
  if (!error?.message.startsWith("Expected identifier when parsing expression")) {
    return false;
  }
  const text = ctx.read(node.from, node.to);
  const first = node.from + text.length - text.trimStart().length;
  return offsetAt(error.location.begin, ctx) === first;
}

function nextTokenAfter(
  anyNode: SyntaxNode,
  pos: number,
  ctx: LowerContext,
): { text: string; from: number } | null {
  const islandEnd = authoredIslandEnd(
    anyNode,
    wholeDocument(anyNode, (from, to) => ctx.read(from, to), ctx.documentText),
  );
  let top = anyNode;
  while (top.parent) top = top.parent;
  let node: SyntaxNode | null = top.resolveInner(pos, 1);
  while (node) {
    const token = firstTokenIn(node, pos, ctx);
    if (token && islandEnd !== undefined && token.from >= islandEnd) return null;
    if (token) {
      if (!startsComment(ctx.read(token.from, token.from + 2))) {
        return token;
      }
      const bracket = longBracketAt(top, token.from + 2, ctx);
      if (bracket) {
        pos = bracket.to;
      } else {
        const lineEnd = newlineAfter(top, token.from);
        if (!lineEnd) return null;
        pos = lineEnd.to;
      }
      node = top.resolveInner(pos, 1);
      continue;
    }
    node = nodePast(node);
  }
  return null;
}

function longBracketAt(top: SyntaxNode, pos: number, ctx: LowerContext): SyntaxNode | null {
  const open = ctx.read(pos, pos + 2);
  if (open !== "[[" && open !== "[=") return null;
  let node: SyntaxNode | null = top.resolveInner(pos, 1);
  if (!node || node.from !== pos) return null;
  while (node.parent && node.parent.from === pos && node.parent !== top) {
    node = node.parent;
  }
  return node;
}

function newlineAfter(top: SyntaxNode, pos: number): SyntaxNode | null {
  const cursor = top.cursor();
  cursor.moveTo(pos, 1);
  do {
    if (cursor.name === "Newline" && cursor.from >= pos) return cursor.node;
  } while (cursor.next());
  return null;
}

function firstTokenIn(
  node: SyntaxNode,
  pos: number,
  ctx: LowerContext,
): { text: string; from: number } | null {
  if (node.to <= pos || isInsignificant(node.name)) return null;
  let at = Math.max(node.from, pos);
  for (let child = node.firstChild; child; child = child.nextSibling) {
    if (child.from > at) {
      const token = tokenAt(ctx.read(at, child.from), at);
      if (token) return token;
    }
    const token = firstTokenIn(child, pos, ctx);
    if (token) return token;
    at = Math.max(at, child.to);
  }
  return node.to > at ? tokenAt(ctx.read(at, node.to), at) : null;
}

function isNameStart(code: number): boolean {
  return (code >= 65 && code <= 90) || (code >= 97 && code <= 122) || code === 95;
}

function isNameChar(code: number): boolean {
  return isNameStart(code) || (code >= 48 && code <= 57);
}

function tokenAt(text: string, from: number): { text: string; from: number } | null {
  const trimmed = text.trimStart();
  if (!trimmed) return null;
  const start = from + text.length - trimmed.length;
  if (!isNameStart(trimmed.charCodeAt(0))) {
    return { text: String.fromCodePoint(trimmed.codePointAt(0)!), from: start };
  }
  let end = 1;
  while (end < trimmed.length && isNameChar(trimmed.charCodeAt(end))) end++;
  return { text: trimmed.slice(0, end), from: start };
}

function display(got: { text: string } | null): string {
  return got == null ? "<eof>" : `'${got.text}'`;
}

export function typeCheckerReportsMissingValue(
  node: SyntaxNode,
  pos: number,
  read: (from: number, to: number) => string,
  document?: () => string,
  cache?: LuauDocumentCache,
  noteRead?: (from: number, to: number) => void,
): boolean {
  const text = wholeDocument(node, read, document);
  const authoredEnd = authoredIslandEnd(node, text);
  const reading = readLuauExpressionAfter(pos, text, authoredEnd, cache);
  noteRead?.(pos, reading.readTo);
  let expr = reading.expr;
  for (;;) {
    if (expr instanceof AstExprUnary) expr = expr.expr;
    else if (expr instanceof AstExprBinary) expr = expr.left;
    else if (expr instanceof AstExprCall) expr = expr.func;
    else if (expr instanceof AstExprIndexName || expr instanceof AstExprIndexExpr) expr = expr.expr;
    else break;
  }
  if (!(expr instanceof AstExprError) || expr.expressions.length > 0) return false;
  const error = reading.errors[expr.messageIndex];
  if (!error?.message.startsWith("Expected identifier when parsing expression")) return false;
  const at = luauPositionOffset(error.location.begin, text, cache);
  const got = nextLuauToken(at, text, authoredEnd, cache);
  noteRead?.(pos, got ? got.from + got.text.length : (authoredEnd ?? text.length));
  if ((got?.text === ":" || got?.text === "@") && !luauReadingReportsAllAt(node, read)) {
    return false;
  }
  return checkerReadsOnTo(node, got?.from, read);
}

export function authoredIslandEnd(node: SyntaxNode, text: string): number | undefined {
  return storyIslandEnd(node, text);
}

function wholeDocument(
  node: SyntaxNode,
  read: (from: number, to: number) => string,
  document?: () => string,
): string {
  if (document) return document();
  while (node.parent) node = node.parent;
  return read(0, node.to);
}

function nextSignificantToken(
  node: SyntaxNode,
  pos: number,
  read: (from: number, to: number) => string,
  document?: () => string,
  to?: number,
  cache?: LuauDocumentCache,
): { text: string; from: number } | null {
  return nextLuauToken(pos, wholeDocument(node, read, document), to, cache);
}

function operatorTokenRange(
  operator: SyntaxNode,
  ctx: LowerContext,
): { from: number; to: number } {
  const begin =
    operator.firstChild?.name === `${operator.name}_begin` ? operator.firstChild : operator;
  const text = ctx.read(begin.from, begin.to);
  const leading = text.length - text.trimStart().length;
  const trailing = text.length - text.trimEnd().length;
  const from = begin.from + leading;
  const to = begin.to - trailing;
  return to > from ? { from, to } : { from: begin.from, to: begin.to };
}

function reportParseError(
  message: string,
  range: { from: number; to: number },
  ctx: LowerContext,
): void {
  ctx.diagnostics?.push({
    message,
    severity: ErrorType.Error,
    source: makeSource(range.from, range.to, ctx),
  });
}
