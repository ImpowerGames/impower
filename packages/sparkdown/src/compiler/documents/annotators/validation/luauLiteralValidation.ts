import type { SyntaxNode } from "@lezer/common";
import { opensSlashBlockComment } from "../../../syntax/codeComments";
import { ancestorMatching } from "../../../syntax/cstTraversal";
import { report } from "../../../diagnostics/defineDiagnostics.ts";
import { MALFORMED_NUMBER } from "../../../syntax/literals";
import literalDiagnostics from "../../../syntax/literals.diagnostics.ts";
import { explicitRuleNames, findExplicitChild, isExplicitRuleName, LUAU_STATEMENT_KEYWORDS, nodeNameSet } from "../../../syntax/ruleNames";
import type { SparkdownSyntaxNodeRef } from "../../../types/documentTypes";
import {
  checkerReadsOnToInHost,
  endsTrailingTypeComment,
  LUAU_BLOCK_COMMENT_OPENING,
  luauTokenAt,
  MISSING_EXPRESSION,
  type LuauValidationHost,
} from "./luauScanContext";

const LUAU_QUOTED_STRING = nodeNameSet([
  "LuauDoubleQuotedString",
  "LuauSingleQuotedString",
  "LuauInterpolatedString",
]);
const LUAU_STRING = nodeNameSet([
  "LuauDoubleQuotedString",
  "LuauSingleQuotedString",
  "LuauInterpolatedString",
  "LuauMultilineString",
]);
const LUAU_NUMBER = nodeNameSet([
  "LuauNumericDecimal",
  "LuauNumericHex",
  "LuauNumericBinary",
]);
const TEXT_COMMAND_CONTROL = nodeNameSet(["TextCommandControl"]);
const BACKTICK_INTERPOLATIONS = nodeNameSet([
  "LuauBacktickStringInterpolation",
  "LuauBacktickFunctionCallShorthand",
]);
const BACKTICK_INTERPOLATION_ENDS = nodeNameSet([
  "LuauBacktickStringInterpolation_end",
  "LuauBacktickFunctionCallShorthand_end",
]);
const LINE_BREAK_BINARY_OPERATORS = new Set(
  ["LuauArithmeticOperator", "LuauCompareOperator", "LuauConcatOperator", "LuauLogicalOperator"].flatMap(explicitRuleNames),
);

const MALFORMED_STRING = "Malformed string; did you forget to finish it?";
const MALFORMED_ESCAPE = "String literal contains malformed escape sequence";
const UNFINISHED_COMMENT = "Expected identifier when parsing expression, got unfinished comment";
const MAX_UNICODE_ESCAPE = 0x7fffffff;

function isMalformedEscape(node: SyntaxNode, esc: string): boolean {
  if (node.name === "LuauEscapeAny") {
    return esc === "\\x" || esc === "\\u";
  }
  if (node.name === "LuauEscapeDecimal") {
    return parseInt(esc.slice(1), 10) > 255;
  }
  if (node.name === "LuauEscapeUnicode") {
    const hex = esc.match(/^\\u\{([0-9a-fA-F]*)\}$/)?.[1];
    return hex === undefined || hex.length === 0 || parseInt(hex, 16) > MAX_UNICODE_ESCAPE;
  }
  return false;
}

function validateLuauString(host: LuauValidationHost, nodeRef: SparkdownSyntaxNodeRef): boolean {
  const name = nodeRef.name as string;
  if (name === "LuauInterpolatedString") return false;
  if (!LUAU_QUOTED_STRING.has(name)) {
    if (!findExplicitChild(nodeRef.node, `${name}_end`)) {
      host.luauError(MALFORMED_STRING, nodeRef.from, nodeRef.to);
      return true;
    }
    return false;
  }
  const content = findExplicitChild(nodeRef.node, `${name}_content`);
  for (let c = content?.firstChild; c; c = c.nextSibling) {
    if (isMalformedEscape(c, host.read(c.from, c.to))) {
      host.luauError(MALFORMED_ESCAPE, c.from, c.to);
      return true;
    }
  }
  const end = findExplicitChild(nodeRef.node, `${name}_end`);
  if (!end || end.from === end.to) {
    if (ancestorMatching(nodeRef.node, BACKTICK_INTERPOLATION_ENDS)) {
      return true;
    }
    host.luauError(MALFORMED_STRING, nodeRef.from, nodeRef.to);
    return true;
  }
  return false;
}

function validateLuauNumber(host: LuauValidationHost, nodeRef: SparkdownSyntaxNodeRef): boolean {
  if (ancestorMatching(nodeRef.node, TEXT_COMMAND_CONTROL)) {
    return false;
  }
  const literal = nodeRef.node.firstChild;
  const literalTo = literal ? literal.to : nodeRef.to;
  const text = host.read(nodeRef.from, literalTo);
  const lineTo = host.text?.lineAt(literalTo).to ?? literalTo;
  const rest = host.read(literalTo, lineTo).match(/^[A-Za-z0-9_.]+/);
  const noDigits = /^0_*[xXbB]_*$/.test(text);
  if (rest || noDigits) {
    const integer = /^(?:[0-9]+|0[xX][0-9a-fA-F]*|0[bB][01]+)i$/.test(
      (text + (rest?.[0] ?? "")).replaceAll("_", ""),
    );
    const to = literalTo + (rest ? rest[0].length : 0);
    if (integer) host.error(report(literalDiagnostics["unsupported-integer"]), nodeRef.from, to);
    else host.luauError(MALFORMED_NUMBER, nodeRef.from, to);
    return true;
  }
  return false;
}

export function validateLineEndOperator(
  host: LuauValidationHost,
  nodeRef: SparkdownSyntaxNodeRef,
): void {
  if (!LINE_BREAK_BINARY_OPERATORS.has(nodeRef.name) || !findExplicitChild(nodeRef.node, `${nodeRef.name}_content`)?.getChild("Newline")) {
    return;
  }
  const got = luauTokenAt(host, nodeRef.to);
  if (got && LUAU_STATEMENT_KEYWORDS.has(got.text) && !checkerReadsOnToInHost(host, nodeRef.node, got.from)) {
    host.luauError(`${MISSING_EXPRESSION}, got '${got.text}'`, got.from, got.from + got.text.length);
  }
}

export function validateLuauLiteral(
  host: LuauValidationHost,
  nodeRef: SparkdownSyntaxNodeRef,
): boolean {
  const name = nodeRef.name as string;
  if (LUAU_STRING.has(name)) {
    return validateLuauString(host, nodeRef);
  }
  if (LUAU_NUMBER.has(name)) {
    return validateLuauNumber(host, nodeRef);
  }
  if (LUAU_BLOCK_COMMENT_OPENING.has(name)) {
    if (!findExplicitChild(nodeRef.node, `${name}_end`)) {
      if (!opensSlashBlockComment(host.read(nodeRef.from, nodeRef.to))) host.luauError(UNFINISHED_COMMENT, nodeRef.from, nodeRef.to);
      return true;
    }
    return false;
  }
  if (name === "LuauTypeTrailingBlockCommentClose") {
    if (!endsTrailingTypeComment(host, nodeRef.from)) {
      const at = host.read(nodeRef.to - 1, nodeRef.to) === "/" ? nodeRef.to - 1 : nodeRef.from;
      host.luauError(`${MISSING_EXPRESSION}, got '${host.read(at, at + 1)}'`, at, at + 1);
      return true;
    }
    return false;
  }
  return false;
}

function isInterpolationNode(name: string): boolean {
  return (
    isExplicitRuleName(name, "LuauInterpolatedStringExpression") ||
    name === "LuauDoubleQuotedStringInterpolation" ||
    name === "LuauBacktickStringInterpolation" ||
    name === "LuauStoryTextInterpolation" ||
    isExplicitRuleName(name, "LuauFunctionCallShorthand") ||
    name === "LuauDoubleQuotedFunctionCallShorthand" ||
    name === "LuauBacktickFunctionCallShorthand"
  );
}

export function validateLuauInterpolation(
  host: LuauValidationHost,
  nodeRef: SparkdownSyntaxNodeRef,
): boolean {
  if (!isInterpolationNode(nodeRef.name)) return false;
  const raw = host.read(nodeRef.from, nodeRef.to);
  const backtick = BACKTICK_INTERPOLATIONS.has(nodeRef.name);
  if (/^\{\s*\}$/.test(raw.trim())) {
    if (!backtick) {
      host.luauErrorHere("Malformed interpolated string, expected expression inside `{}`", nodeRef.from, nodeRef.to);
    }
    return true;
  }
  const end = backtick ? findExplicitChild(nodeRef.node, `${nodeRef.name}_end`) : null;
  const closed = backtick ? !!end && host.read(end.from, end.to).startsWith("}") : raw.trimEnd().endsWith("}");
  if (!closed) {
    if (!backtick && nodeRef.name !== "LuauStoryTextInterpolation") {
      host.luauErrorHere("Malformed interpolated string; did you forget to add a `}`?", nodeRef.from, nodeRef.to);
    }
    return true;
  }
  return false;
}
