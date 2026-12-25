import { getDescendent } from "@impower/textmate-grammar-tree/src/tree/utils/getDescendent";
import { getDescendents } from "@impower/textmate-grammar-tree/src/tree/utils/getDescendents";
import { type SyntaxNode } from "@lezer/common";
import { Divert } from "../../../inkjs/compiler/Parser/ParsedHierarchy/Divert/Divert";
import { AlternatorExpression } from "../../../inkjs/compiler/Parser/ParsedHierarchy/Expression/AlternatorExpression";
import { CallValueExpression } from "../../../inkjs/compiler/Parser/ParsedHierarchy/Expression/CallValueExpression";
import type { Expression } from "../../../inkjs/compiler/Parser/ParsedHierarchy/Expression/Expression";
import { NullExpression } from "../../../inkjs/compiler/Parser/ParsedHierarchy/Expression/NullExpression";
import { FunctionCall } from "../../../inkjs/compiler/Parser/ParsedHierarchy/FunctionCall";
import { ParsedObject } from "../../../inkjs/compiler/Parser/ParsedHierarchy/Object";
import {
  LegacyTag,
  Tag,
} from "../../../inkjs/compiler/Parser/ParsedHierarchy/Tag";
import { Text } from "../../../inkjs/compiler/Parser/ParsedHierarchy/Text";
import { TunnelOnwards } from "../../../inkjs/compiler/Parser/ParsedHierarchy/TunnelOnwards";
import { ErrorType } from "../../types/Error";
import {
  ALTERNATOR_CANDIDATES,
  alternatorArms,
  alternatorHeadNodes,
  headSeparator,
} from "../../syntax/alternators";
import { findChildByName } from "../../syntax/cstTraversal";
import { isTrivia } from "../../syntax/luauTreeHelpers";
import {
  containsUnreadToken,
  explicitRuleNames,
  isExplicitRuleName,
  nodeNameSet,
  STATEMENT_SEPARATOR,
} from "../../syntax/ruleNames";
import { enclosingUnclosedIslandEnd } from "../../syntax/storyBlocks";
import {
  AstExprCall,
  AstExprFunction,
  AstExprGroup,
  AstExprSparkdownConditionalAlternator,
  AstExprSparkdownSequentialAlternator,
  AstStatBreak,
  AstStatContinue,
  AstStatError,
  AstStatExpr,
  AstStatFor,
  AstStatForIn,
  AstStatLocal,
  AstStatRepeat,
  AstStatReturn,
  AstStatSparkdownExplicit,
  AstStatWhile,
  visitAst,
  type AstNode,
} from "../../typecheck/luau/Ast";
import {
  LUAU_STATEMENTS,
  declaresOutsideLuau,
  enclosingAlternator,
  isLuauNodeName,
} from "../../typecheck/bridge/LuauUnitNodes";
import {
  LuauDocumentCache,
  nextLuauToken,
  readLuauBlock,
  readLuauExpression,
} from "../../typecheck/bridge/readLuauAst";
import { containerValueNodes } from "../../syntax/luauTreeHelpers";
import type { SparkdownNodeName, SparkdownSyntaxNodeRef } from "../../types/documentTypes";
import type { LowerContext } from "../context";
import {
  asOneValue,
  lowerExpression,
  lowerExpressionFromNodes,
} from "../expression/lowerExpression";
import { reportReadingErrors, reportSyntaxErrors } from "../expression/lowerFunction";
import { lower } from "../lower";
import { emptyDivertDiagnostic } from "../lowerers/lowerDivert";
import { LUAU_STATEMENT_NODES, lowerLuauStatementNode } from "../lowerers/lowerLuauStatement";
import { lowerSparkdownConditionalAlternatorBlock } from "../lowerers/lowerSparkdownConditionalAlternatorBlock";
import { lowerSparkdownSequentialAlternatorBlock } from "../lowerers/lowerSparkdownSequentialAlternatorBlock";
import { documentText, offsetAt, readBlockAst, readExpressionAst, readStoryStatementsAst } from "../luau/luauAst";
import { forwardBlockDiagnostics, unwrapBlockContent, wrapInScope } from "../weave/blockWrappers";
import { makeSource, statementSource } from "../weave/debugMetadata";
import { lowerDivertPath } from "../weave/diverts";
import { buildDisplayCall, separateTags } from "./displayCall";
import { appendPiece, readStoryParts, type PartPiece } from "./displaySpans";
import { PartObject, pieceObjects } from "./partObjects";

const BARE_NUMBERS = nodeNameSet([
  "LuauNumericDecimal",
  "LuauNumericHex",
  "LuauNumericBinary",
]);

function bareContentChildren(node: SyntaxNode): SyntaxNode[] {
  const children: SyntaxNode[] = [];
  const content = node.getChild(`${node.name}_content`);
  for (let child = content?.firstChild ?? null; child; child = child.nextSibling) {
    if (!isTrivia(child)) children.push(child);
  }
  return children;
}

function isDottedName(node: SyntaxNode): boolean {
  if (node.name !== "LuauAccessPath") return false;
  const parts = bareContentChildren(node);
  return (
    parts.length > 0 &&
    parts.every(
      (part, i) =>
        part.name === "LuauAccessPart" &&
        part.getChild(i === 0 ? "LuauVariable" : "LuauPropertyAccessor") !== null,
    )
  );
}

function isBareNumber(node: SyntaxNode): boolean {
  if (BARE_NUMBERS.has(node.name)) return true;
  if (node.name !== "LuauArithmeticOperation") return false;
  const [operator, operand, ...rest] = bareContentChildren(node);
  return (
    rest.length === 0 &&
    operator?.name === "LuauArithmeticOperator" &&
    !!operand &&
    BARE_NUMBERS.has(operand.name)
  );
}

export function oneLineValueNeedsBrackets(valueNodes: readonly SyntaxNode[]): boolean {
  const values = valueNodes.filter((node) => !isTrivia(node));
  if (values.length !== 1) return values.length > 1;
  const [value] = values as [SyntaxNode];
  return !(value.name === "LuauParenthetical" || isDottedName(value) || isBareNumber(value));
}

export interface ValuedArms {
  exits: boolean;
  discarded: boolean;
}

export const soleLocalAlternators = new WeakSet<AstNode>();

const CONDITIONAL_ALTERNATORS: ReadonlySet<string> = new Set(
  [
    "LuauConditionalAlternatorBlock",
    "LuauConditionalAlternatorLineStart",
  ].flatMap(explicitRuleNames),
);

export function lowerAlternatorValue(
  node: SyntaxNode,
  ctx: LowerContext,
  discarded = false,
  exitsAllowed = discarded,
): AlternatorExpression | null {
  const nodeRef = {
    from: node.from,
    to: node.to,
    name: node.name,
    type: node.type,
    node,
  } as unknown as SparkdownSyntaxNodeRef;
  const mode: ValuedArms = { exits: exitsAllowed, discarded };
  const block = CONDITIONAL_ALTERNATORS.has(node.name)
    ? lowerSparkdownConditionalAlternatorBlock(nodeRef, ctx, mode)
    : lowerSparkdownSequentialAlternatorBlock(nodeRef, ctx, mode);
  forwardBlockDiagnostics(block, ctx);
  const [alternator] = unwrapBlockContent(block);
  return alternator ? new AlternatorExpression(alternator, discarded) : null;
}

const ARM_VALUES = nodeNameSet([
  "LuauNumericDecimal",
  "LuauNumericHex",
  "LuauNumericBinary",
  "LuauBoolean",
  "LuauNil",
  "LuauRegexLiteral",
  "LuauStoryTextLiteral",
  "LuauDoubleQuotedString",
  "LuauSingleQuotedString",
  "LuauMultilineString",
  "LuauInterpolatedString",
  "LuauAccessPath",
  "LuauParenthetical",
  "LuauTable",
  "LuauDivertTargetLiteral",
  "LuauFunctionDefinition",
  "LuauTernaryExpression",
  "LuauArithmeticOperation",
  "LuauLengthOperation",
  "LuauLogicalOperation",
]);

function buildDivertFromTargetLiteral(
  node: SyntaxNode,
  ctx: LowerContext,
): Divert | null {
  const parts = lowerDivertPath(node, ctx);
  if (parts.length === 0) return null;
  return new Divert(parts);
}

function emptyDivertMark(node: SyntaxNode): SyntaxNode | null {
  if (node.name !== "LuauEmptyDivert") return null;
  return getDescendent("LuauEmptyDivertMark", node) ?? null;
}

export type AlternatorKey =
  | { word: string }
  | { isNumber: boolean; lowerValue: () => Expression | null };

export interface AlternatorArm {
  key: AlternatorKey | null;
  body: ParsedObject[];
  from: number;
  to: number;
}

const KEY_NUMBERS: SparkdownNodeName[] = ["LuauNumericDecimal", "LuauNumericHex", "LuauNumericBinary"];

function readArmKey(separator: SyntaxNode, ctx: LowerContext): AlternatorKey | null {
  const keyValue = getDescendent("LuauAlternatorKeyValue", separator);
  if (keyValue) {
    return {
      isNumber: getDescendent(KEY_NUMBERS, keyValue) != null,
      lowerValue: () => lowerExpressionFromNodes([keyValue], ctx, null),
    };
  }
  const name = getDescendent("LuauAlternatorAssignmentName", separator);
  return name ? { word: ctx.read(name.from, name.to).trim() } : null;
}

function lowerStoryArmValue(
  nodes: readonly SyntaxNode[],
  current: AlternatorArm,
  ctx: LowerContext,
): void {
  const expr = lowerExpressionFromNodes(nodes, ctx, null);
  if (!expr) return;
  expr.outputWhenComplete = true;
  current.body.push(expr);
}

function lowerStoryArmPart(
  part: readonly SyntaxNode[],
  current: AlternatorArm,
  armNodes: SyntaxNode[],
  ctx: LowerContext,
): void {
  const child = part[0]!;
  if (part.length > 1) {
    armNodes.push(...part);
    lowerStoryArmValue(part, current, ctx);
    return;
  }
  const divertLiteral = isExplicitRuleName(child.name, "LuauDivertTargetLiteral")
    ? child
    : getDescendent(
        ["LuauDivertTargetLiteral", "LuauSparkdownExplicitDivertTargetLiteral"],
        child,
      );
  if (divertLiteral) {
    const divert = buildDivertFromTargetLiteral(divertLiteral, ctx);
    if (divert) {
      current.body.push(divert);
      return;
    }
  }
  const emptyDivert = emptyDivertMark(child);
  if (emptyDivert) {
    ctx.diagnostics?.push(emptyDivertDiagnostic(emptyDivert, ctx));
    return;
  }
  if (isLuauNodeName(child.name)) armNodes.push(child);
  const block = lower(child as unknown as SparkdownSyntaxNodeRef, ctx);
  forwardBlockDiagnostics(block, ctx);
  if (block?.content) {
    current.body.push(...unwrapBlockContent(block));
    return;
  }
  if (ARM_VALUES.has(child.name)) lowerStoryArmValue([child], current, ctx);
}

function lowerArmElement(
  part: readonly SyntaxNode[],
  current: AlternatorArm,
  armNodes: SyntaxNode[],
  valued: ValuedArms | false,
  ctx: LowerContext,
): void {
  const child = part[0]!;
  if (
    child.name === "LuauSparkdownInlineGluedAlternatorArm" ||
    child.name === "LuauSparkdownAlternatorArm"
  ) {
    const armContent = findChildByName(child, `${child.name}_content`);
    if (!armContent) return;
    if (child.name !== "LuauSparkdownAlternatorArm") {
      lowerArmContent(armContent, current.body, ctx, true);
    } else {
      const parts: ParsedObject[] = [];
      lowerArmContent(armContent, parts, ctx);
      current.body.push(...armLineAsDisplayCall(parts, ctx));
    }
    return;
  }
  if (STORY_ALTERNATORS.has(child.name)) {
    const block = lower(child as unknown as SparkdownSyntaxNodeRef, ctx);
    forwardBlockDiagnostics(block, ctx);
    current.body.push(...unwrapBlockContent(block));
    return;
  }
  if (valued) {
    armNodes.push(...part.filter((node) => isLuauNodeName(node.name) && !isTrivia(node)));
    return;
  }
  lowerStoryArmPart(part, current, armNodes, ctx);
}

function readsAsArmStatement(node: SyntaxNode, last: SyntaxNode | undefined, ctx: LowerContext): boolean {
  if (node.name === STATEMENT_SEPARATOR) return last !== undefined && last.from === node.prevSibling?.from;
  return isArmStatement(node) && !declaresOutsideLuau(node, (from, to) => ctx.read(from, to));
}

export function lowerArms(
  content: SyntaxNode | null,
  ctx: LowerContext,
  valued: ValuedArms | false = false,
  needsNames = false,
): AlternatorArm[] {
  const arms: AlternatorArm[] = [];
  if (!content) return arms;
  const candidate =
    content.parent && ALTERNATOR_CANDIDATES.has(content.parent.name)
      ? content.parent
      : null;
  const armsNode = candidate ? alternatorArms(candidate) : null;
  const armsContent = candidate
    ? (armsNode?.getChild(`${armsNode.name}_content`) ?? null)
    : content;
  let current: AlternatorArm | null = null;
  let armNodes: SyntaxNode[] = [];
  let statements: SyntaxNode[] = [];
  const reportArm = () => {
    const unnamed = needsNames && current?.key === null;
    if (valued && current) current.body = valueArmBody(armNodes, ctx, valued, unnamed);
    else reportArmReading(armNodes, ctx, false);
    if (statements[0] && !unnamed) reportReadingErrors(readStoryStatementsAst(statements, ctx)?.source.errors ?? [], statements[0], ctx, "option");
    armNodes = [];
    statements = [];
  };
  const startArm = (separator: SyntaxNode): AlternatorArm => {
    const arm = { key: readArmKey(separator, ctx), body: [], from: separator.from, to: separator.to };
    arms.push(arm);
    return arm;
  };
  const lead = candidate ? headSeparator(candidate) : null;
  if (lead) current = startArm(lead);

  for (const part of armElements(armsContent)) {
    if (part[0]!.name === "LuauAlternatorSeparator") {
      reportArm();
      current = startArm(part[0]!);
    } else if (current) {
      if (!isTrivia(part[0]!)) current.to = part[part.length - 1]!.to;
      lowerArmElement(part, current, armNodes, valued, ctx);
      if (!valued) statements.push(...part.filter((node) => readsAsArmStatement(node, statements[statements.length - 1], ctx)));
    }
  }
  reportArm();
  return arms;
}

const STORY_ALTERNATORS = nodeNameSet([
  "LuauSparkdownSingleLineConditionalAlternatorBlock",
  "LuauSparkdownSingleLineSequentialAlternatorBlock",
  "LuauSparkdownConditionalAlternatorBlock",
  "LuauSparkdownSequentialAlternatorBlock",
]);

const CONTINUATIONS = nodeNameSet([
  "LuauArithmeticOperation",
  "LuauCompareOperation",
  "LuauConcatOperation",
  "LuauLogicalOperation",
  "LuauTypeCastOperation",
]);

const CALLABLES = nodeNameSet([
  "LuauAccessPath",
  "LuauParenthetical",
  "LuauGenericsInstantiation",
  "LuauChainedFunctionCall",
  "LuauChainedPropertyAccess",
]);

const CALL_PARTS = nodeNameSet([
  "LuauParenthetical",
  "LuauTable",
  "LuauDoubleQuotedString",
  "LuauSingleQuotedString",
  "LuauMultilineString",
  "LuauGenericsInstantiation",
  "LuauChainedFunctionCall",
  "LuauChainedPropertyAccess",
]);

function endsCallable(value: readonly SyntaxNode[]): boolean {
  const last = value[value.length - 1];
  if (!last) return false;
  if (CALLABLES.has(last.name)) return true;
  if (CONTINUATIONS.has(last.name)) return endsCallable(bareContentChildren(last));
  return CALL_PARTS.has(last.name) && endsCallable(value.slice(0, -1));
}

const BARE_ARGUMENTS = nodeNameSet([
  "LuauTable",
  "LuauDoubleQuotedString",
  "LuauSingleQuotedString",
  "LuauMultilineString",
]);

function endsCalled(value: readonly SyntaxNode[]): boolean {
  const last = value[value.length - 1];
  if (!last) return false;
  if (CONTINUATIONS.has(last.name)) return endsCalled(bareContentChildren(last));
  if (isExplicitRuleName(last.name, "LuauAccessPath")) {
    const parts = bareContentChildren(last);
    return isExplicitRuleName(parts[parts.length - 1]?.lastChild?.name, "LuauFunctionCall");
  }
  if (isExplicitRuleName(last.name, "LuauChainedFunctionCall")) {
    const parts = bareContentChildren(last);
    return parts[parts.length - 1]?.name !== "LuauFunctionAccessor";
  }
  return (
    (isExplicitRuleName(last.name, "LuauParenthetical") || BARE_ARGUMENTS.has(last.name)) &&
    endsCallable(value.slice(0, -1))
  );
}

function continuesValue(value: readonly SyntaxNode[], node: SyntaxNode): boolean {
  if (CONTINUATIONS.has(node.name)) return true;
  if (!CALL_PARTS.has(node.name) || !endsCallable(value)) return false;
  return !BARE_ARGUMENTS.has(node.name) || !endsCalled(value);
}

function armElements(content: SyntaxNode | null): SyntaxNode[][] {
  const elements: SyntaxNode[][] = [];
  let value: SyntaxNode[] | null = null;
  for (let child = content?.firstChild ?? null; child; child = child.nextSibling) {
    if (value && continuesValue(value, child)) {
      value.push(child);
      continue;
    }
    elements.push([child]);
    if (isTrivia(child)) continue;
    const isValue = ARM_VALUES.has(child.name) && !isExplicitRuleName(child.name, "LuauDivertTargetLiteral");
    value = isValue ? elements[elements.length - 1]! : null;
  }
  return elements;
}

interface ArmPart {
  statement: boolean;
  nodes: SyntaxNode[];
}

function armParts(nodes: readonly SyntaxNode[], functionValues = false): ArmPart[] {
  const parts: ArmPart[] = [];
  for (const node of nodes) {
    if (node.name === STATEMENT_SEPARATOR) continue;
    const last = parts[parts.length - 1];
    const attributed =
      last &&
      last.nodes.length > 0 &&
      last.nodes.every(isAttribute) &&
      isExplicitRuleName(node.name, "LuauFunctionDefinition");
    if (attributed) {
      last.nodes.push(node);
      last.statement = !(functionValues && isFunctionValue(node));
    } else if (isArmAssignment(node)) {
      parts.push({ statement: false, nodes: containerValueNodes(node) });
    } else if (functionValues && isFunctionValue(node)) {
      parts.push({ statement: false, nodes: [node] });
    } else if (LUAU_STATEMENTS.has(node.name)) {
      parts.push({ statement: true, nodes: [node] });
    } else if (last && !last.statement && continuesValue(last.nodes, node)) {
      last.nodes.push(node);
    } else {
      parts.push({ statement: false, nodes: [node] });
    }
  }
  return parts;
}

function valueArmBody(
  nodes: readonly SyntaxNode[],
  ctx: LowerContext,
  mode: ValuedArms,
  unnamed: boolean,
): ParsedObject[] {
  const body: ParsedObject[] = [];
  const parts = armParts(nodes, true);
  if (!mode.discarded && !unnamed) reportArmWithoutValue(parts[parts.length - 1], ctx);
  if (!mode.exits) {
    for (const part of parts) {
      if (part.statement) reportArmExits(readLuauBlock(part.nodes, documentText(ctx), false, {}, ctx.luauCache).root, ctx);
    }
  }
  const scoped = parts.some((part) => part.statement);
  if (scoped) {
    ctx.scopeDepth = (ctx.scopeDepth ?? 0) + 1;
  }
  let value: Expression | null = null;
  for (const [k, part] of parts.entries()) {
    if (part.statement) {
      const node = part.nodes[part.nodes.length - 1]!;
      const until = parts[k + 1];
      if (
        until &&
        k + 1 === parts.length - 1 &&
        until.statement &&
        isExplicitRuleName(until.nodes[0]!.name, "LuauUntilCondition")
      ) {
        const trailing = untilTrailingValue(node, until.nodes[0]!, ctx);
        if (trailing) value = asOneValue(trailing);
      }
      const block = LUAU_STATEMENT_NODES.has(node.name)
        ? lowerLuauStatementNode(node, ctx, false)
        : lower(node as unknown as SparkdownSyntaxNodeRef, ctx);
      forwardBlockDiagnostics(block, ctx);
      body.push(...unwrapBlockContent(block));
      continue;
    }
    if (part.nodes.length === 0) continue;
    const expr = lowerExpressionFromNodes(part.nodes, ctx, null, tokenAfter(part.nodes, ctx));
    if (!expr) continue;
    if (k === parts.length - 1) {
      value = asOneValue(expr);
    } else if (expr instanceof FunctionCall || expr instanceof CallValueExpression) {
      expr.shouldPopReturnedValue = true;
      body.push(expr);
    }
  }
  body.push(value ?? new NullExpression());
  if (!scoped) return body;
  ctx.scopeDepth = (ctx.scopeDepth ?? 1) - 1;
  return wrapInScope(body);
}

const REASSIGNMENTS = nodeNameSet(["LuauReassignment"]);

function reportArmWithoutValue(last: ArmPart | undefined, ctx: LowerContext): void {
  const node = last?.nodes[0];
  if (!node || !REASSIGNMENTS.has(node.name)) return;
  reportSyntaxErrors(readExpressionAst(last.nodes, ctx)?.source.errors.slice(0, 1) ?? [], ctx);
}

const EXIT_KEYWORDS = new Map<unknown, string>([
  [AstStatBreak, "break"],
  [AstStatContinue, "continue"],
  [AstStatReturn, "return"],
]);

function reportArmExits(root: AstNode, ctx: LowerContext): void {
  const walk = (node: AstNode, loops: number) => {
    visitAst(node, {
      visit: (inner) => {
        if (inner === node) return true;
        if (inner instanceof AstExprFunction) return false;
        if (
          inner instanceof AstStatWhile ||
          inner instanceof AstStatRepeat ||
          inner instanceof AstStatFor ||
          inner instanceof AstStatForIn
        ) {
          walk(inner.body, loops + 1);
          return false;
        }
        const keyword = EXIT_KEYWORDS.get(inner.constructor);
        if (keyword && (keyword === "return" || loops === 0)) {
          const from = offsetAt(inner.location.begin, ctx);
          ctx.diagnostics?.push({
            message:
              "`" +
              keyword +
              "` cannot leave an arm of an alternator used as a value; write the alternator as a statement",
            severity: ErrorType.Error,
            source: makeSource(from, from + keyword.length, ctx),
          });
        }
        const runs = armRunAlternator(inner);
        if (runs) {
          for (const scope of alternatorScopesOf(runs, ctx) ?? []) {
            for (const part of scope.parts) walk(part, loops);
          }
          return false;
        }
        return !(
          inner instanceof AstExprSparkdownSequentialAlternator ||
          inner instanceof AstExprSparkdownConditionalAlternator
        );
      },
    });
  };
  walk(root, 0);
}

export function armRunAlternator(
  node: AstNode,
): AstExprSparkdownSequentialAlternator | AstExprSparkdownConditionalAlternator | null {
  const stat = node instanceof AstStatSparkdownExplicit ? node.statement : node;
  let value =
    stat instanceof AstStatExpr
      ? stat.expr
      : stat instanceof AstStatLocal && stat.values.length === 1
        ? stat.values[0]
        : undefined;
  while (value instanceof AstExprGroup) value = value.expr;
  return value instanceof AstExprSparkdownSequentialAlternator ||
    value instanceof AstExprSparkdownConditionalAlternator
    ? value
    : null;
}

function untilTrailingValue(
  repeatNode: SyntaxNode,
  untilNode: SyntaxNode,
  ctx: LowerContext,
): Expression | null {
  if (!isExplicitRuleName(repeatNode.name, "LuauRepeatLoop")) return null;
  const unit = readLuauBlock([repeatNode, untilNode], documentText(ctx), false, {}, ctx.luauCache);
  const last = unit.statements[unit.statements.length - 1]?.statement;
  if (!(last instanceof AstStatError) || last.statements.length > 0 || last.expressions.length !== 1) {
    return null;
  }
  let top = untilNode;
  while (top.parent) top = top.parent;
  return lowerExpression(last.expressions[0]!, { top, errors: unit.errors }, ctx);
}

function isAttribute(node: SyntaxNode): boolean {
  return isExplicitRuleName(node.name, "LuauAttribute");
}

function isFunctionValue(node: SyntaxNode): boolean {
  if (!isExplicitRuleName(node.name, "LuauFunctionDefinition")) return false;
  const begin = findChildByName(node, `${node.name}_begin`);
  if (begin && getDescendent("LuauScopeModifier", begin)) return false;
  const content = findChildByName(node, `${node.name}_content`);
  return !content || !findChildByName(content, "LuauFunctionDeclarationName");
}

function isArmStatement(node: SyntaxNode): boolean {
  return LUAU_STATEMENTS.has(node.name) && !isFunctionValue(node);
}

function reportArmReading(
  nodes: readonly SyntaxNode[],
  ctx: LowerContext,
  unlowered: boolean,
): void {
  if (nodes.length === 0) return;
  const values = unlowered ? nodes : nodes.filter((node) => !isArmStatement(node));
  if (values.some(containsUnreadToken)) {
    reportSyntaxErrors(readExpressionAst(values, ctx)?.source.errors ?? [], ctx);
    return;
  }
  for (const part of armParts(nodes, !unlowered)) {
    if (part.nodes.length === 0) continue;
    if (part.statement) {
      if (!unlowered) continue;
      const reading = readBlockAst(part.nodes, ctx);
      if (reading) reportReadingErrors(reading.source.errors, part.nodes[0]!, ctx, "string");
      continue;
    }
    const reading = readExpressionAst(part.nodes, ctx, tokenAfter(part.nodes, ctx));
    if (!reading) continue;
    reportReadingErrors(reading.source.errors, part.nodes[0]!, ctx, unlowered ? "expression" : "option");
  }
}

export function reportNestedAlternators(expr: AstNode, ctx: LowerContext): void {
  const report = (
    node: AstExprSparkdownSequentialAlternator | AstExprSparkdownConditionalAlternator,
  ) => {
    const candidate = node.source.node as SyntaxNode | undefined;
    if (candidate) reportAlternatorValue(candidate, ctx);
    return false;
  };
  visitAst(expr, {
    visit: () => true,
    visitSparkdownSequentialAlternator: report,
    visitSparkdownConditionalAlternator: report,
  });
}

const ARM_ASSIGNMENTS = nodeNameSet([
  "LuauAssignmentOperation",
  "LuauSparkdownAssignmentOperation",
]);
const SEQUENTIAL_ALTERNATORS = nodeNameSet([
  "LuauSequentialAlternatorBlock",
  "LuauSequentialAlternatorLineStart",
  "LuauSparkdownSequentialAlternatorBlock",
]);

function isArmAssignment(node: SyntaxNode): boolean {
  return ARM_ASSIGNMENTS.has(node.name);
}

export function reportAlternatorHead(candidate: SyntaxNode, ctx: LowerContext): void {
  const head =
    candidate.name === "LuauSparkdownSequentialAlternatorBlock"
      ? storyHeadNodes(candidate)
      : alternatorHeadNodes(candidate);
  const nodes = head.filter((node) => !isTrivia(node));
  if (nodes.length === 0) return;
  if (SEQUENTIAL_ALTERNATORS.has(candidate.name)) {
    reportArmReading(
      nodes.filter((node) => isLuauNodeName(node.name)),
      ctx,
      true,
    );
    const begin = candidate.getChild(`${candidate.name}_begin`);
    const keywords = (begin ? getDescendents("LuauControlKeyword", begin) : [])
      .filter((k) => k.to <= nodes[0]!.from)
      .map((k) => ctx.read(k.from, k.to).trim());
    const message = `A \`${keywords.join(" ") || "queue"}\` takes no value before its first \`|\`; write its arms as \`| ...\``;
    const source = statementSource(
      { from: nodes[0]!.from, to: nodes[nodes.length - 1]!.to },
      ctx,
    );
    const reported = ctx.diagnostics?.some(
      (d) =>
        d.message === message &&
        d.source?.startLineNumber === source.startLineNumber &&
        d.source?.startCharacterNumber === source.startCharacterNumber,
    );
    if (!reported) ctx.diagnostics?.push({ message, severity: ErrorType.Error, source });
    return;
  }
  const reading = readExpressionAst(nodes, ctx, tokenAfter(nodes, ctx));
  if (!reading) return;
  reportReadingErrors(reading.source.errors, nodes[0]!, ctx, "expression");
}

function storyHeadNodes(alternator: SyntaxNode): SyntaxNode[] {
  const nodes: SyntaxNode[] = [];
  const content = alternator.getChild(`${alternator.name}_content`);
  for (
    let child = content?.firstChild ?? null;
    child && child.name !== "LuauAlternatorSeparator";
    child = child.nextSibling
  ) {
    nodes.push(child);
  }
  return nodes;
}

export function tokenAfter(
  nodes: readonly SyntaxNode[],
  ctx: LowerContext,
): number | undefined {
  const last = nodes[nodes.length - 1];
  if (!last) return undefined;
  const alternator = enclosingAlternator(last.parent);
  if (!alternator) return undefined;
  const text = documentText(ctx);
  const cut = enclosingUnclosedIslandEnd(alternator, text);
  return nextLuauToken(
    last.to,
    text,
    cut !== undefined ? Math.min(cut, alternator.to) : alternator.to,
    ctx.luauCache,
  )?.from;
}

function reportAlternatorValue(candidate: SyntaxNode, ctx: LowerContext): void {
  reportAlternatorHead(candidate, ctx);
  for (const nodes of armNodesOf(candidate, documentText(ctx))) {
    reportArmReading(nodes, ctx, true);
  }
}

function armNodesOf(candidate: SyntaxNode, text: string): SyntaxNode[][] {
  const isCandidate = ALTERNATOR_CANDIDATES.has(candidate.name);
  const armsNode = isCandidate ? alternatorArms(candidate) : null;
  const content = isCandidate
    ? (armsNode?.getChild(`${armsNode.name}_content`) ?? null)
    : findChildByName(candidate, `${candidate.name}_content`);
  const arms: SyntaxNode[][] = [];
  let nodes: SyntaxNode[] = [];
  let inArm = isCandidate && headSeparator(candidate) !== null;
  const cut = enclosingUnclosedIslandEnd(candidate, text);
  for (let child = content?.firstChild ?? null; child; child = child.nextSibling) {
    if (cut !== undefined && child.from >= cut) break;
    if (child.name === "LuauAlternatorSeparator") {
      if (inArm) arms.push(nodes);
      nodes = [];
      inArm = true;
    } else if (inArm && !isTrivia(child)) {
      nodes.push(child);
    }
  }
  arms.push(nodes);
  return arms;
}

export function valuedConditionNodes(candidate: SyntaxNode): SyntaxNode[] {
  const condNode = getDescendent("LuauConditionalAlternatorCondition", candidate) ?? null;
  let owner = condNode?.parent ?? null;
  while (owner && !ALTERNATOR_CANDIDATES.has(owner.name)) owner = owner.parent;
  if (condNode && owner && owner.from === candidate.from && owner.name === candidate.name) {
    return containerValueNodes(condNode);
  }
  return alternatorHeadNodes(candidate).filter((node) => !isTrivia(node));
}

export function alternatorPartsAst(
  candidate: SyntaxNode,
  text: string,
  cache?: LuauDocumentCache,
): AlternatorScope[] {
  const docCache = cache ?? new LuauDocumentCache();
  const groups: AlternatorScope[] = [];
  const readParts = (nodes: readonly SyntaxNode[]) => {
    const parts = armParts(nodes, true).filter((part) => part.nodes.length > 0);
    const group: AstNode[] = [];
    for (const [k, part] of parts.entries()) {
      if (part.statement) {
        group.push(readLuauBlock(part.nodes, text, false, {}, docCache).root);
        continue;
      }
      const expr = readLuauExpression(part.nodes, text, docCache).expr;
      if (k === parts.length - 1 || expr instanceof AstExprCall) group.push(expr);
    }
    const first = nodes[0];
    const last = nodes[nodes.length - 1];
    if (group.length > 0 && first && last) {
      groups.push({ from: first.from, to: last.to, parts: group });
    }
  };
  if (!SEQUENTIAL_ALTERNATORS.has(candidate.name)) {
    const condition = valuedConditionNodes(candidate);
    if (condition.length > 0) readParts(condition);
  }
  for (const nodes of armNodesOf(candidate, text)) readParts(nodes);
  return groups;
}

export function alternatorScopesOf(
  node: AstNode,
  ctx: LowerContext,
): AlternatorScope[] | null {
  if (
    !(
      node instanceof AstExprSparkdownSequentialAlternator ||
      node instanceof AstExprSparkdownConditionalAlternator
    )
  ) {
    return null;
  }
  const candidate = node.source.node as SyntaxNode | undefined;
  return candidate ? alternatorPartsAst(candidate, documentText(ctx), ctx.luauCache) : [];
}

export interface AlternatorScope {
  from: number;
  to: number;
  parts: AstNode[];
}

function armLineAsDisplayCall(
  parts: ParsedObject[],
  ctx: LowerContext,
): ParsedObject[] {
  const text: ParsedObject[] = [];
  const tail: ParsedObject[] = [];
  const tagObjects: ParsedObject[] = [];
  let inTag = false;
  for (const obj of parts) {
    if (obj instanceof Tag) {
      inTag = obj.isStart;
      tagObjects.push(obj);
    } else if (inTag) {
      tagObjects.push(obj);
    } else if (tail.length === 0 && (obj instanceof Text || obj instanceof PartObject)) {
      text.push(obj);
    } else {
      tail.push(obj);
    }
  }
  const out: ParsedObject[] = [];
  if (text.length === 0) {
    out.push(...tagObjects);
  } else {
    const { tags } = separateTags(tagObjects);
    const open =
      tail.length > 0 &&
      tail.every((obj) => obj instanceof Divert || obj instanceof TunnelOnwards);
    out.push(
      buildDisplayCall(undefined, undefined, text, null, ctx, tags, { open }),
    );
  }
  if (text.length === 0 || tail.length > 0) {
    out.push(...tail, new Text("\n"));
  }
  return out;
}

function lowerArmContent(
  armContent: SyntaxNode,
  out: ParsedObject[],
  ctx: LowerContext,
  inString = false,
): void {
  let textBuf: PartPiece[] = [];
  const flushText = (trim: boolean): void => {
    const last = textBuf.length - 1;
    if (trim && typeof textBuf[last] === "string") {
      textBuf[last] = textBuf[last].trimEnd();
    }
    out.push(...pieceObjects(textBuf));
    textBuf = [];
  };
  const pushTag = (tag: SyntaxNode): void => {
    const tagContent = getDescendent("ArmTagContent", tag);
    const raw = tagContent ? ctx.read(tagContent.from, tagContent.to).trim() : "";
    if (raw.length > 0 && inString) {
      out.push(new LegacyTag(raw));
    } else if (raw.length > 0) {
      out.push(new Tag(true));
      out.push(new Text(raw));
      out.push(new Tag(false));
    }
  };
  let child = armContent.firstChild;
  while (child) {
    if (child.name === "ArmTag") {
      flushText(true);
      pushTag(child);
    } else if (child.name === "ArmDivert") {
      flushText(true);
      getDescendents("ArmTag", child).forEach(pushTag);
      const block = lower(child as unknown as SparkdownSyntaxNodeRef, ctx);
      forwardBlockDiagnostics(block, ctx);
      out.push(...unwrapBlockContent(block));
    } else {
      for (const piece of readStoryParts(child, child.from, child.to, ctx)) {
        appendPiece(textBuf, piece);
      }
    }
    child = child.nextSibling;
  }
  flushText(true);
}
