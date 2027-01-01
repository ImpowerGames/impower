import type { SyntaxNode } from "@lezer/common";
import { report } from "../../../diagnostics/defineDiagnostics.ts";
import continuationDiagnostics from "../../../lower/luau/lineContinuation.diagnostics.ts";
import { authoredIslandEnd } from "../../../lower/validation/validateAssignmentValue";
import { firstDescendant } from "../../../syntax/cstTraversal";
import { ownAssignmentOperation, VARIABLE_DEFINITION_CONTENT_NAMES } from "../../../syntax/declarations";
import { isTrivia, soleVariableName, unfinishedPictureColon } from "../../../syntax/luauTreeHelpers";
import { isInMisspeltPicture } from "../../../syntax/misspeltPicture";
import { findExplicitChild, isExplicitRuleName, nodeNameSet } from "../../../syntax/ruleNames";
import { isReadLuau, loweredExpressionOf, RESERVED } from "../../../typecheck/bridge/LuauUnitNodes";
import { storyRunOnStart } from "../../../typecheck/bridge/luauStatementError";
import { FUNCTION_AS_TYPE } from "../../../typecheck/bridge/readLuauTypes";
import type { SparkdownNodeName, SparkdownSyntaxNodeRef } from "../../../types/documentTypes";
import {
  checkerReadsOnToInHost,
  endOfTokenBefore,
  inOptionReading,
  inPureLuau,
  lexedTokenAfter,
  lineBreakEnd,
  LUAU_NON_TYPE_KEYWORDS,
  luauTokenAfter,
  luauTokenAt,
  MISSING_EXPRESSION,
  MISSING_TYPE,
  missingTypeEnd,
  startBeforeBlockComments,
  STRAY_OPTIONAL,
  tokenAfterTrivia,
  type LuauValidationHost,
} from "./luauScanContext";
import diagnostics from "../../../syntax/luauSyntax.diagnostics.ts";

const LUAU_TYPE_END_BEFORE_OPTIONAL = /(?:[\w)}"'`?]|[^-]>)$/;
const HEADER_METHOD_COLON_NAMES: SparkdownNodeName[] = ["LuauLoopHeaderMethodColon", "LuauIfHeaderMethodColon"];
const HEADER_METHOD_COLONS = nodeNameSet(HEADER_METHOD_COLON_NAMES);
const METHOD_RECEIVERS = nodeNameSet([
  "LuauAccessPath",
  "LuauParenthetical",
  "LuauChainedFunctionCall",
  "LuauChainedPropertyAccess",
]);
const TYPE_ERROR_TOKENS = nodeNameSet([
  "LuauTypeStrayOptionalOperator",
  "LuauTypeStrayColon",
  "LuauTypeAnnotationMissingType",
  ...HEADER_METHOD_COLON_NAMES,
  "LuauTypeBinaryOperatorMissingType",
  "LuauFunctionReturnMissingType",
  "LuauTargetTypeCastOperator",
  "LuauTypeOptionalOperator",
]);
const MISSING_TYPE_NODES = nodeNameSet([
  "LuauTypeAnnotationMissingType",
  ...HEADER_METHOD_COLON_NAMES,
  "LuauTypeBinaryOperatorMissingType",
  "LuauFunctionReturnMissingType",
]);
const DECLARATION_COMMA = nodeNameSet(["LuauCommaSeparator", "LuauCommaLineBreak"]);
const DECLARATION_ASSIGNMENT = nodeNameSet(["LuauAssignmentOperation"]);
const EMPTY_AT_END_OPERATIONS = nodeNameSet(["LuauTypeAnnotationOperation", "LuauFunctionReturnType"]);
const TYPE_COLON_BEGINS = nodeNameSet(["LuauTypeAnnotationOperator_begin", "LuauFunctionReturnType_begin"]);
const LUAU_TYPE_LITERAL = nodeNameSet(["LuauTypeLiteral"]);
const STRAY_COLON_MARK = nodeNameSet(["LuauTypeStrayColonMark"]);
const OPTIONAL_MARK = nodeNameSet(["LuauTypeOptionalMark"]);

const MISSING_METHOD_NAME = "Expected identifier when parsing method name";
const TARGET_TYPECAST = "Expected identifier when parsing expression, got '::'";
const MISSING_VARIABLE_NAME = "Expected identifier when parsing variable name";

function backtickLexeme(text: string): string {
  return /^`(?:[^`{\\\r\n]|\\.)*[`{]?/.exec(text)?.[0] ?? "";
}

function followsForBinding(node: SyntaxNode): boolean {
  let path = node.prevSibling;
  while (path && isTrivia(path)) path = path.prevSibling;
  if (!path || !isExplicitRuleName(path.name, "LuauAccessPath") || path.parent?.name !== "LuauForCondition_content") {
    return false;
  }
  const content = findExplicitChild(path, `${path.name}_content`);
  const part = content?.firstChild;
  let after = part?.nextSibling;
  while (after && isTrivia(after)) after = after.nextSibling;
  if (!part || !isExplicitRuleName(part.name, "LuauAccessPart") || after) return false;
  for (let before = path.prevSibling; before; before = before.prevSibling) {
    if (before.name === "LuauInKeyword" || isExplicitRuleName(before.name, "LuauAssignmentOperation")) {
      return false;
    }
  }
  return true;
}

function followsMethodReceiver(node: SyntaxNode): boolean {
  let value: SyntaxNode | null = node.prevSibling;
  while (value && isTrivia(value)) value = value.prevSibling;
  while (value) {
    if (METHOD_RECEIVERS.has(value.name)) return true;
    let last = value.lastChild;
    while (last && isTrivia(last)) last = last.prevSibling;
    value = last;
  }
  return false;
}

function isMethodColon(node: SyntaxNode): boolean {
  if (HEADER_METHOD_COLONS.has(node.name)) return true;
  const part = node.parent;
  if (!part || !isExplicitRuleName(part.name, "LuauAccessPart")) return false;
  let path: SyntaxNode | null = part.parent;
  while (path && !isExplicitRuleName(path.name, "LuauAccessPath")) path = path.parent;
  if (!path || path.parent?.name !== "LuauForCondition_content") return true;
  if (!part.prevSibling || !isExplicitRuleName(part.prevSibling.name, "LuauAccessPart") || part.prevSibling.prevSibling) {
    return true;
  }
  for (let before = path.prevSibling; before; before = before.prevSibling) {
    if (before.name === "LuauInKeyword" || isExplicitRuleName(before.name, "LuauAssignmentOperation")) {
      return true;
    }
  }
  return false;
}

function declarationTargetBefore(node: SyntaxNode): SyntaxNode | null | undefined {
  let before: SyntaxNode | null = null;
  for (let sibling = node.prevSibling; sibling; sibling = sibling.prevSibling) {
    if (
      DECLARATION_ASSIGNMENT.has(sibling.name) ||
      (isExplicitRuleName(sibling.name, "LuauVariableAssignment") && ownAssignmentOperation(sibling))
    ) {
      return undefined;
    }
    if (!before && !isTrivia(sibling)) before = sibling;
  }
  return before;
}

function validateMissingTypeOrMethodColon(
  host: LuauValidationHost,
  nodeRef: SparkdownSyntaxNodeRef,
  checkerReportsType: boolean,
): void {
  if (HEADER_METHOD_COLONS.has(nodeRef.name) && (inPureLuau(host, nodeRef.node) || !followsMethodReceiver(nodeRef.node))) {
    return;
  }
  if (unfinishedPictureColon(nodeRef.node, (from, to) => host.read(from, to)) || isInMisspeltPicture(nodeRef.node, host.documentText())) return;
  const methodColon = isMethodColon(nodeRef.node);
  const authoredEnd = methodColon ? authoredIslandEnd(nodeRef.node, host.documentText()) : undefined;
  if (
    checkerReportsType &&
    (!methodColon || checkerReadsOnToInHost(host, nodeRef.node, luauTokenAt(host, nodeRef.to, authoredEnd)?.from))
  ) {
    return;
  }
  if (methodColon && loweredExpressionOf(nodeRef.node)) return;
  if (!methodColon) {
    const operator = /^\s*(->|[:|&])/.exec(host.read(nodeRef.from, nodeRef.to));
    const from = nodeRef.from + (operator?.[0].length ?? 0);
    const islandEnd = authoredIslandEnd(nodeRef.node, host.documentText());
    const inIsland = islandEnd === undefined ? undefined : luauTokenAt(host, nodeRef.to, islandEnd);
    const got =
      inIsland === null
        ? { text: null, to: lineBreakEnd(host, islandEnd!) }
        : inIsland
          ? { text: inIsland.text, to: inIsland.from + inIsland.text.length }
          : luauTokenAfter(host, nodeRef.to);
    if (!got) return;
    reportMissingType(host, from, got);
    return;
  }
  const token = tokenAfterTrivia(host, nodeRef.to, authoredEnd);
  const got = token ? luauTokenAt(host, nodeRef.to, authoredEnd) : null;
  host.luauError(
    `${MISSING_METHOD_NAME}, got ${token ? `'${token}'` : "<eof>"}`,
    got?.from ?? nodeRef.from,
    got ? got.from + got.text.length : nodeRef.to,
  );
}

function validateFunctionParamTypeOp(
  host: LuauValidationHost,
  nodeRef: SparkdownSyntaxNodeRef,
  operator: ":" | "::",
): boolean {
  if (isReadLuau(nodeRef.node, (from, to) => host.read(from, to))) return false;
  const from = nodeRef.from + host.read(nodeRef.from, nodeRef.to).indexOf(operator);
  let before = nodeRef.node.prevSibling;
  while (before && isTrivia(before)) before = before.prevSibling;
  if (!before || before.name === "LuauCommaSeparator") {
    host.luauError(`${MISSING_VARIABLE_NAME}, got '${operator}'`, from, from + operator.length);
    return true;
  }
  const parameters = nodeRef.node.parent!.parent;
  if (operator === "::" && parameters) {
    const column = parameters.from - (host.text?.lineAt(parameters.from).from ?? 0) + 1;
    host.luauError(`Expected ')' (to close '(' at column ${column}), got '::'`, from, from + operator.length);
    return true;
  }
  return false;
}

function validateVarDeclTypeOp(
  host: LuauValidationHost,
  nodeRef: SparkdownSyntaxNodeRef,
  operator: ":" | "::",
): boolean {
  const from = nodeRef.from + host.read(nodeRef.from, nodeRef.to).indexOf(operator);
  const before = declarationTargetBefore(nodeRef.node);
  if (before === null || (before && DECLARATION_COMMA.has(before.name))) {
    host.luauError(`${MISSING_VARIABLE_NAME}, got '${operator}'`, from, from + operator.length);
    return true;
  }
  const comma = before && declarationTargetBefore(before);
  if (
    operator === "::" &&
    before &&
    isExplicitRuleName(before.name, "LuauAccessPath") &&
    soleVariableName(before) &&
    comma &&
    DECLARATION_COMMA.has(comma.name)
  ) {
    host.luauError(TARGET_TYPECAST, from, from + operator.length);
    return true;
  }
  return false;
}

function validateTypeCastOrAnnotation(host: LuauValidationHost, nodeRef: SparkdownSyntaxNodeRef): boolean {
  const isCast = isExplicitRuleName(nodeRef.name, "LuauTypeCastOperation");
  const isAnnotation = isExplicitRuleName(nodeRef.name, "LuauTypeAnnotationOperation");
  if (!isCast && !isAnnotation) return false;
  const parentName = nodeRef.node.parent?.name ?? "";
  const operator = isCast ? "::" : ":";
  if (parentName === "LuauFunctionParameters_content") {
    return validateFunctionParamTypeOp(host, nodeRef, operator);
  }
  if (VARIABLE_DEFINITION_CONTENT_NAMES.has(parentName)) {
    return validateVarDeclTypeOp(host, nodeRef, operator);
  }
  return false;
}

function reportMissingType(host: LuauValidationHost, from: number, got: { text: string | null; to: number }): void {
  if (got.text === "function") {
    host.luauError(FUNCTION_AS_TYPE, got.to - got.text.length, got.to);
    return;
  }
  host.luauError(
    `${MISSING_TYPE}, got ${got.text == null ? "<eof>" : `'${got.text}'`}`,
    from,
    missingTypeEnd(host, from, got.to),
  );
}

function validateEmptyAtEndOperation(host: LuauValidationHost, nodeRef: SparkdownSyntaxNodeRef): boolean {
  if (!EMPTY_AT_END_OPERATIONS.has(nodeRef.name) || isReadLuau(nodeRef.node, (from, to) => host.read(from, to))) {
    return false;
  }
  if (isInMisspeltPicture(nodeRef.node, host.documentText())) return false;
  const colon = firstDescendant(nodeRef.node, TYPE_COLON_BEGINS);
  const token = colon ? tokenAfterTrivia(host, colon.to) : undefined;
  if (!colon || !((token && LUAU_NON_TYPE_KEYWORDS.has(token)) || !firstDescendant(nodeRef.node, LUAU_TYPE_LITERAL))) {
    return false;
  }
  const from = colon.from + host.read(colon.from, colon.to).indexOf(":") + 1;
  const got = luauTokenAfter(host, from);
  if (!got) return true;
  reportMissingType(host, from, got);
  return true;
}

function inDeclarationRunOn(host: LuauValidationHost, node: SyntaxNode): boolean {
  let declaration: SyntaxNode | null = node;
  while (declaration && declaration.name !== "LuauSparkdownVariableDefinition") declaration = declaration.parent;
  const runOn = declaration && storyRunOnStart(declaration, host.documentText(), host.luauCache);
  return runOn != null && node.from >= runOn;
}

function validateDanglingAccessor(host: LuauValidationHost, nodeRef: SparkdownSyntaxNodeRef): void {
  if (inDeclarationRunOn(host, nodeRef.node) || inOptionReading(host, nodeRef.node)) return;
  if (isInMisspeltPicture(nodeRef.node, host.documentText())) return;
  const got = lexedTokenAfter(host, nodeRef.to);
  const nameOnLaterLine =
    got != null &&
    /^[A-Za-z_]/.test(got.text) &&
    !RESERVED.has(got.text) &&
    host.read(nodeRef.to, got.from).includes("\n");
  if (nameOnLaterLine) {
    host.error(report(diagnostics["member-name-on-later-line"]), nodeRef.to - 1, nodeRef.to);
  } else if (!checkerReadsOnToInHost(host, nodeRef.node, got?.from)) {
    const backtick =
      got?.text === "`"
        ? backtickLexeme(host.read(got.from, host.text?.lineAt(got.from).to ?? got.from))
        : undefined;
    const finished = backtick !== undefined && backtick.length > 1 && /[`{]$/.test(backtick);
    const description =
      got == null ? "<eof>" : backtick !== undefined ? (finished ? backtick : "malformed string") : `'${got.text}'`;
    const length = backtick !== undefined ? backtick.length : (got?.text.length ?? 0);
    host.luauError(`Expected identifier, got ${description}`, got?.from ?? nodeRef.to - 1, got ? got.from + length : nodeRef.to);
  }
}

function validateSimpleTypeToken(
  host: LuauValidationHost,
  nodeRef: SparkdownSyntaxNodeRef,
  checkerReportsType: boolean,
): boolean {
  if (nodeRef.name === "LuauTypeStrayOptionalOperator") {
    if (!checkerReportsType) host.luauError(STRAY_OPTIONAL, endOfTokenBefore(host, nodeRef.from), nodeRef.to);
    return true;
  }
  if (nodeRef.name === "LuauTypeStrayColon") {
    if (!checkerReportsType) {
      const colon = firstDescendant(nodeRef.node, STRAY_COLON_MARK)!;
      host.luauError(`${MISSING_TYPE}, got '${host.read(colon.from, colon.to)}'`, endOfTokenBefore(host, colon.from), colon.to);
    }
    return true;
  }
  if (nodeRef.name === "LuauTargetTypeCastOperator") {
    if (!checkerReportsType) host.luauError(TARGET_TYPECAST, nodeRef.from, nodeRef.to);
    return true;
  }
  if (nodeRef.name === "LuauTypeAnnotationOperator") {
    let previous = nodeRef.node.prevSibling;
    while (previous && isTrivia(previous)) previous = previous.prevSibling;
    if (previous?.name === "LuauTypeAnnotationOperator") {
      const colonEnd = (node: SyntaxNode) => node.from + host.read(node.from, node.to).indexOf(":") + 1;
      host.luauError(`${MISSING_TYPE}, got ':'`, colonEnd(previous), colonEnd(nodeRef.node));
      return true;
    }
    return false;
  }
  if (nodeRef.name === "LuauTypeOptionalOperator" && !checkerReportsType) {
    const operator = firstDescendant(nodeRef.node, OPTIONAL_MARK)!;
    const before = startBeforeBlockComments(host, operator.from);
    if (before !== null && !LUAU_TYPE_END_BEFORE_OPTIONAL.test(host.read(Math.max(0, before - 2), before))) {
      host.luauError(STRAY_OPTIONAL, endOfTokenBefore(host, operator.from), operator.to);
    }
    return true;
  }
  return false;
}

function validateMissingOperand(host: LuauValidationHost, nodeRef: SparkdownSyntaxNodeRef): void {
  const lineStart = host.text?.lineAt(nodeRef.from).from ?? nodeRef.from;
  const afterAnnotationColon = /(?:^|[^:]):\s*$/.test(host.read(lineStart, nodeRef.from));
  const authoredEnd = authoredIslandEnd(nodeRef.node, host.documentText());
  const got = luauTokenAt(host, nodeRef.to, authoredEnd);
  if (afterAnnotationColon || checkerReadsOnToInHost(host, nodeRef.node, got?.from)) return;
  const eof = authoredEnd === undefined ? undefined : { from: authoredEnd, to: lineBreakEnd(host, authoredEnd) };
  host.luauError(
    `${MISSING_EXPRESSION}, got ${got ? `'${got.text}'` : "<eof>"}`,
    got?.from ?? eof?.from ?? nodeRef.from,
    got ? got.from + got.text.length : (eof?.to ?? nodeRef.to),
  );
}

function validateKeywordMethodName(host: LuauValidationHost, nodeRef: SparkdownSyntaxNodeRef): void {
  if (inPureLuau(host, nodeRef.node) || loweredExpressionOf(nodeRef.node)) return;
  if (isInMisspeltPicture(nodeRef.node, host.documentText())) return;
  const accessor = nodeRef.node.parent?.parent;
  if (
    accessor &&
    isExplicitRuleName(accessor.name, "LuauExpressionKeywordMethodAccessor") &&
    (followsForBinding(accessor) || !followsMethodReceiver(accessor))
  ) {
    return;
  }
  host.luauError(`${MISSING_METHOD_NAME}, got '${host.read(nodeRef.from, nodeRef.to)}'`, nodeRef.from, nodeRef.to);
}

export function validateLuauTypeAndAccess(host: LuauValidationHost, nodeRef: SparkdownSyntaxNodeRef): boolean {
  const checkerReportsType = TYPE_ERROR_TOKENS.has(nodeRef.name) && isReadLuau(nodeRef.node, (from, to) => host.read(from, to));
  if (validateSimpleTypeToken(host, nodeRef, checkerReportsType)) return true;
  if (isExplicitRuleName(nodeRef.name, "LuauOperatorMissingOperand")) {
    validateMissingOperand(host, nodeRef);
    return true;
  }
  if (nodeRef.name === "LuauKeywordMethodName") {
    validateKeywordMethodName(host, nodeRef);
    return true;
  }
  if (MISSING_TYPE_NODES.has(nodeRef.name)) {
    validateMissingTypeOrMethodColon(host, nodeRef, checkerReportsType);
    return true;
  }
  if (validateTypeCastOrAnnotation(host, nodeRef)) return true;
  if (validateEmptyAtEndOperation(host, nodeRef)) return true;
  if (nodeRef.name === "LuauDanglingAccessor") {
    validateDanglingAccessor(host, nodeRef);
    return true;
  }
  if (nodeRef.name === "LuauTypeNameExtraQualifier" || isExplicitRuleName(nodeRef.name, "LuauTypeNameExtraQualifierContinuation")) {
    const to = isExplicitRuleName(nodeRef.name, "LuauTypeNameExtraQualifierContinuation")
      ? nodeRef.from + host.read(nodeRef.from, nodeRef.to).trimEnd().length
      : nodeRef.to;
    host.error(report(continuationDiagnostics["extra-type-qualifier"]), nodeRef.from, to);
    return true;
  }
  if (isExplicitRuleName(nodeRef.name, "LuauNamedTypeQualification")) {
    let previous = nodeRef.node.prevSibling;
    while (previous && isTrivia(previous)) previous = previous.prevSibling;
    if (previous?.name !== nodeRef.name) return false;
    host.error(report(continuationDiagnostics["extra-type-qualifier"]), nodeRef.from, nodeRef.from + host.read(nodeRef.from, nodeRef.to).trimEnd().length);
    return true;
  }
  return false;
}
