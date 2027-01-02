import type { SparkdownNodeName } from "../types/documentTypes";
import type { SyntaxNode } from "@lezer/common";
import { findChildByName, findFrom } from "./cstTraversal";
import type { LinkedNode, NodeOf, SyntaxNodeLike } from "@impower/textmate-grammar-tree/src/tree/types/SyntaxNodeLike";

export const COMMENT = /^Luau(?!(?:SparkdownExplicit)?TargetTypeCastAfterComment$)\w*Comment(Close|Content|Mark|Tags)?$/;

export const NEUTRAL = /^(Newline|OptionalWhitespace|RequiredWhitespace|ExtraWhitespace|Whitespace|Punctuation\w+)$/;

const EXPLICIT_RULE_NAMES: Partial<Record<SparkdownNodeName, SparkdownNodeName>> = {
  "LuauOperatorMissingOperand": "LuauSparkdownExplicitOperatorMissingOperand",
  "LuauTypeAnnotationMissingType": "LuauSparkdownExplicitTypeAnnotationMissingType",
  "LuauTypeBinaryOperatorMissingType": "LuauSparkdownExplicitTypeBinaryOperatorMissingType",
  "LuauArithmeticOperator": "LuauSparkdownExplicitArithmeticOperator",
  "LuauCompareOperator": "LuauSparkdownExplicitCompareOperator",
  "LuauConcatOperator": "LuauSparkdownExplicitConcatOperator",
  "LuauLengthOperator": "LuauSparkdownExplicitLengthOperator",
  "LuauLogicalOperator": "LuauSparkdownExplicitLogicalOperator",
  "LuauTypeCastOperator": "LuauSparkdownExplicitTypeCastOperator",
  "LuauCommaLineBreakGap": "LuauSparkdownExplicitCommaLineBreakGap",
  "LuauTypeBinaryOperator": "LuauSparkdownExplicitTypeBinaryOperator",
  "LuauTypeAnnotationOperator": "LuauSparkdownExplicitTypeAnnotationOperator",
  "LuauThenOperator": "LuauSparkdownExplicitThenOperator",
  "LuauElseOperator": "LuauSparkdownExplicitElseOperator",
  "LuauTernaryExpressionCondition": "LuauSparkdownExplicitTernaryExpressionCondition",
  "LuauTernaryElseifClause": "LuauSparkdownExplicitTernaryElseifClause",
  "LuauLineContinuation": "LuauSparkdownExplicitLineContinuation",
  "LuauIndexerLineContinuation": "LuauSparkdownExplicitIndexerLineContinuation",
  "LuauTypeLiteral": "LuauSparkdownExplicitTypeLiteral",
  "LuauQualifiedTypeReference": "LuauSparkdownExplicitQualifiedTypeReference",
  "LuauNamedTypeArguments": "LuauSparkdownExplicitNamedTypeArguments",
  "LuauTypeNameExtraQualifierContinuation": "LuauSparkdownExplicitTypeNameExtraQualifierContinuation",
  "LuauNamedTypeReference": "LuauSparkdownExplicitNamedTypeReference",
  "LuauNamedTypeQualification": "LuauSparkdownExplicitNamedTypeQualification",
  "LuauTypeGenerics": "LuauSparkdownExplicitTypeGenerics",
  "LuauThenExpression": "LuauSparkdownExplicitThenExpression",
  "LuauConditionalAlternatorBlock": "LuauSparkdownExplicitConditionalAlternatorBlock",
  "LuauSequentialAlternatorBlock": "LuauSparkdownExplicitSequentialAlternatorBlock",
  "LuauFunctionCallShorthand": "LuauSparkdownExplicitFunctionCallShorthand",
  "LuauCommaLineBreak": "LuauSparkdownExplicitCommaLineBreak",
  "LuauGenericsInstantiation": "LuauSparkdownExplicitGenericsInstantiation",
  "LuauChainedFunctionCall": "LuauSparkdownExplicitChainedFunctionCall",
  "LuauChainedPropertyAccess": "LuauSparkdownExplicitChainedPropertyAccess",
  "LuauReassignment": "LuauSparkdownExplicitReassignment",
  "LuauExpression": "LuauSparkdownExplicitExpression",
  "LuauReturnStatement": "LuauSparkdownExplicitReturnStatement",
  "LuauTernaryExpression": "LuauSparkdownExplicitTernaryExpression",
  "LuauLogicalOperation": "LuauSparkdownExplicitLogicalOperation",
  "LuauAccessPart": "LuauSparkdownExplicitAccessPart",
  "LuauArithmeticOperation": "LuauSparkdownExplicitArithmeticOperation",
  "LuauCompareOperation": "LuauSparkdownExplicitCompareOperation",
  "LuauConcatOperation": "LuauSparkdownExplicitConcatOperation",
  "LuauTypeCastOperation": "LuauSparkdownExplicitTypeCastOperation",
  "LuauTypeBinaryOperation": "LuauSparkdownExplicitTypeBinaryOperation",
  "LuauTypeAnnotationOperation": "LuauSparkdownExplicitTypeAnnotationOperation",
  "LuauTypeofFunction": "LuauSparkdownExplicitTypeofFunction",
  "LuauTypeArgumentContents": "LuauSparkdownExplicitTypeArgumentContents",
  "LuauFunctionCall": "LuauSparkdownExplicitFunctionCall",
  "LuauElseExpression": "LuauSparkdownExplicitElseExpression",
  "LuauAlternatorBlocks": "LuauSparkdownExplicitAlternatorBlocks",
  "LuauAlternatorArms": "LuauSparkdownExplicitAlternatorArms",
  "LuauAlternatorHead": "LuauSparkdownExplicitAlternatorHead",
  "LuauConditionalAlternatorCondition": "LuauSparkdownExplicitConditionalAlternatorCondition",
  "TagContent": "SparkdownExplicitTagContent",
  "LuauVariableDefinition": "LuauSparkdownExplicitVariableDefinition",
  "LuauTargetTypeCast": "LuauSparkdownExplicitTargetTypeCast",
  "LuauTargetTypeCastAfterComment": "LuauSparkdownExplicitTargetTypeCastAfterComment",
  "LuauInterpolatedStringExpression": "LuauSparkdownExplicitInterpolatedStringExpression",
  "LuauVariableAssignment": "LuauSparkdownExplicitVariableAssignment",
  "LuauAssignmentOperation": "LuauSparkdownExplicitAssignmentOperation",
  "LuauVariableDefinitionValue": "LuauSparkdownExplicitVariableDefinitionValue",
  "LuauLengthOperation": "LuauSparkdownExplicitLengthOperation",
  "LuauAccessPath": "LuauSparkdownExplicitAccessPath",
  "LuauDataTypeDeclaration": "LuauSparkdownExplicitDataTypeDeclaration",
  "LuauTypeAssignment": "LuauSparkdownExplicitTypeAssignment",
  "LuauUntilCondition": "LuauSparkdownExplicitUntilCondition",
  "Tag": "SparkdownExplicitTag",
  "LuauDeclarations": "LuauSparkdownExplicitDeclarations",
  "LuauExpressionDeclarations": "LuauSparkdownExplicitExpressionDeclarations",
  "Tags": "SparkdownExplicitTags",
  "Annotation": "SparkdownExplicitAnnotation",
  "DivertPath": "SparkdownExplicitDivertPath",
  "LuauDivertTargetLiteral": "LuauSparkdownExplicitDivertTargetLiteral"
};

export function explicitRuleName(name: string): string | undefined {
  const separator = name.indexOf("_");
  const root = separator < 0 ? name : name.slice(0, separator);
  const twin = EXPLICIT_RULE_NAMES[root as SparkdownNodeName];
  return twin ? twin + (separator < 0 ? "" : name.slice(separator)) : undefined;
}

const NARRATIVE_RULE_NAMES: Partial<Record<SparkdownNodeName, SparkdownNodeName>> = {
  "LuauVariableAssignment": "LuauSparkdownVariableAssignment",
  "LuauAssignmentOperation": "LuauSparkdownAssignmentOperation",
};

export function narrativeRuleName(name: string): string | undefined {
  const separator = name.indexOf("_");
  const root = separator < 0 ? name : name.slice(0, separator);
  const twin = NARRATIVE_RULE_NAMES[root as SparkdownNodeName];
  return twin ? twin + (separator < 0 ? "" : name.slice(separator)) : undefined;
}

export function explicitRuleNames(name: string): string[] {
  return [name, explicitRuleName(name), narrativeRuleName(name)].filter((n): n is string => n !== undefined);
}

export const nodeNameSet = (names: SparkdownNodeName[]): Set<string> =>
  new Set<string>(names.flatMap(explicitRuleNames));

export const ATTRIBUTES = nodeNameSet(["LuauAttribute", "LuauAttributeList"]);

export function isExplicitRuleName(actual: string | undefined | null, original: string): boolean {
  return actual != null && (actual === original || actual === explicitRuleName(original) || actual === narrativeRuleName(original));
}

export function findExplicitChild<N extends SyntaxNodeLike>(parent: N, name: string): NodeOf<N> | null {
  for (let child = (parent as unknown as LinkedNode).firstChild; child; child = child.nextSibling) {
    if (isExplicitRuleName(child.name, name)) return child as NodeOf<N>;
  }
  return null;
}

export const CALL_LIKE_OPENERS: ReadonlySet<string> = new Set(["(", "[", "{"]);

export const LUAU_STATEMENT_KEYWORDS: ReadonlySet<string> = new Set([
  "break",
  "do",
  "else",
  "elseif",
  "end",
  "for",
  "local",
  "repeat",
  "return",
  "then",
  "until",
  "while",
]);

export const RESERVED: ReadonlySet<string> = new Set([
  "and",
  "break",
  "do",
  "else",
  "elseif",
  "end",
  "false",
  "for",
  "function",
  "if",
  "in",
  "local",
  "nil",
  "not",
  "or",
  "repeat",
  "return",
  "then",
  "true",
  "until",
  "while",
]);

export const LUAU_NAME_SOURCE = "[A-Za-z_][A-Za-z0-9_]*(?:@[A-Za-z0-9_]+)*";

const LUAU_NAME_AT_START = new RegExp(`^${LUAU_NAME_SOURCE}`);

const LUAU_NAME_WHOLE = new RegExp(`^${LUAU_NAME_SOURCE}$`);

export const luauNameAtStart = (text: string): string | undefined => LUAU_NAME_AT_START.exec(text)?.[0];

export const isLuauName = (text: string): boolean => LUAU_NAME_WHOLE.test(text);

export const luauKeyText = (key: string): string =>
  isLuauName(key) && !RESERVED.has(key) ? key : `[${quoteScriptString(key)}]`;

const PLAIN_NUMBER = /^(?:0|-?(?:[1-9]\d*|(?:0|[1-9]\d*)\.\d*[1-9]))$/;

export function luauKeyInPath(key: string): string {
  const text = PLAIN_NUMBER.test(key) ? `[${key}]` : luauKeyText(key);
  return text.startsWith("[") ? text : `.${text}`;
}

export const quoteScriptString = (s: string) =>
  quoteLuauString(s).replace(/[{\p{Zl}\p{Zp}]/gu, (c) => (c === "{" ? "\\{" : `\\u{${c.charCodeAt(0).toString(16)}}`));

export const quoteLuauString = (s: string) =>
  `"${s.replace(/[\\"\n\r\t\u0000-\u001f]/g, (c) =>
    c === "\\"
      ? "\\\\"
      : c === '"'
        ? '\\"'
        : c === "\n"
          ? "\\n"
          : c === "\r"
            ? "\\r"
            : c === "\t"
              ? "\\t"
              : `\\${String(c.charCodeAt(0)).padStart(3, "0")}`,
  )}"`;

export const luauNumberText = (n: number) =>
  Number.isNaN(n)
    ? "0/0"
    : n === Infinity
      ? "math.huge"
      : n === -Infinity
        ? "-math.huge"
        : Object.is(n, -0)
          ? "-0"
          : String(n);

export const REASSIGNMENT_NAMES = nodeNameSet([
  "LuauReassignment",
  "LuauSparkdownReassignment",
]);

export function reassignmentParts(node: SyntaxNode): SyntaxNode[] {
  const parts: SyntaxNode[] = [];
  const begin = node.getChild(`${node.name}_begin`);
  for (let capture = begin?.firstChild ?? null; capture; capture = capture.nextSibling) {
    for (let part = capture.firstChild; part; part = part.nextSibling) {
      parts.push(part);
    }
  }
  const content = node.getChild(`${node.name}_content`);
  for (let part = content?.firstChild ?? null; part; part = part.nextSibling) {
    parts.push(part);
  }
  return parts;
}

export const UNREAD_TOKENS: ReadonlySet<string> = nodeNameSet(["LuauUnreadName", "LuauUnreadCharacter", "LuauUnreadableCharacter", "LuauUnreadStatementMark", "LuauUnreadCloser", "LuauStrayCloser", "LuauTypeIntersectionLineOperator"]);

export function isUnreadTokenAt(anyNode: SyntaxNode, offset: number): boolean {
  let root = anyNode;
  while (root.parent) root = root.parent;
  return UNREAD_TOKENS.has(root.resolveInner(offset, 1).name);
}

export const STATEMENT_SEPARATOR = "LuauSparkdownStatementSeparator";

export const containsUnreadToken = (node: SyntaxNodeLike): boolean =>
  findFrom(node, (inner) => UNREAD_TOKENS.has(inner.name)) !== null;

export function isListCommaName(name: string | undefined): boolean {
  return name === "LuauCommaSeparator" || isExplicitRuleName(name, "LuauCommaLineBreak");
}

export function commaLineBreakValue(comma: SyntaxNode): SyntaxNode | null {
  if (!isExplicitRuleName(comma.name, "LuauCommaLineBreak")) return null;
  const content = (comma.getChild("LuauCommaLineBreak_content") ?? comma.getChild("LuauSparkdownExplicitCommaLineBreak_content"));
  return (content?.getChild("LuauTernaryExpression") ?? content?.getChild("LuauSparkdownExplicitTernaryExpression") ?? content?.getChild("LuauAccessPath")) ?? null;
}

const EXPRESSION = new RegExp(`(?<![A-Za-z0-9_@])(?:${LUAU_NAME_SOURCE})(?:\\.(?:${LUAU_NAME_SOURCE}))*`, "g");

export const evaluatableExpressionRange = (
  text: string,
  character: number,
): { start: number; end: number } | undefined => {
  for (const m of text.matchAll(EXPRESSION)) {
    const start = m.index ?? 0;
    const end = start + m[0].length;
    if (character < start || character > end) {
      continue;
    }
    const next = text.indexOf(".", character);
    return { start, end: next >= 0 && next < end ? next : end };
  }
  return undefined;
};

export type NameSet = Pick<ReadonlySet<string>, "has">;

export const NO_NAMES: NameSet = { has: () => false };

export const LAYOUT_STRUCT_TYPE = "layout";

const typeNameSets = new WeakMap<object, NameSet>();

export function builtinTypeNames(builtins: object | undefined): NameSet {
  if (!builtins) return NO_NAMES;
  let names = typeNameSets.get(builtins);
  if (!names) {
    names = { has: (name) => name !== LAYOUT_STRUCT_TYPE && Object.hasOwn(builtins, name) };
    typeNameSets.set(builtins, names);
  }
  return names;
}

export function propClosureHoldsExpression(closure: SyntaxNodeLike): boolean {
  const content = findChildByName(closure, "LuauSparklePropClosure_content");
  for (let c = content?.firstChild; c; c = c.nextSibling) {
    if (!NEUTRAL.test(c.name) && !COMMENT.test(c.name)) return true;
  }
  return false;
}
