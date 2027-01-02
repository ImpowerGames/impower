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
import { report, reportUpstream, type Reported } from "../../diagnostics/defineDiagnostics.ts";
import { SYNTAX_ERROR_CODE } from "../../types/diagnosticTypes";
import { isReportedAt } from "../weave/debugMetadata";
import diagnostics from "./alternators.diagnostics.ts";
import {
  ALTERNATOR_CANDIDATES,
  alternatorHeadNodes,
  armSeparators,
  STORY_ALTERNATORS,
} from "../../syntax/alternators";
import { findChildByName } from "../../syntax/cstTraversal";
import { isDefine } from "../../syntax/declarationPlacement";
import { findWithin, unmarkedStatements } from "../../syntax/declarations";
import { LUAU_BLOCKS } from "../../syntax/localScopes";
import { isTrivia } from "../../syntax/luauTreeHelpers";
import { isLuauFile } from "../../syntax/parser";
import {
  containsUnreadToken,
  isExplicitRuleName,
  nodeNameSet,
  STATEMENT_SEPARATOR,
} from "../../syntax/ruleNames";
import { enclosingUnclosedIslandEnd } from "../../syntax/storyBlocks";
import {
  AstExprFunction,
  AstExprGroup,
  AstExprSparkdownConditionalAlternator,
  AstExprSparkdownSequentialAlternator,
  AstStatBreak,
  AstStatContinue,
  AstStatExpr,
  AstStatFor,
  AstStatForIn,
  AstStatLocal,
  AstStatLocalFunction,
  AstStatRepeat,
  AstStatReturn,
  AstStatSparkdownExplicit,
  AstStatWhile,
  visitAst,
  type AstExpr,
  type AstNode,
  type AstStat,
} from "../../typecheck/luau/Ast";
import {
  declaresOutsideLuau,
  LUAU_STATEMENTS,
  enclosingAlternator,
  isFunctionValue,
  isLuauNodeName,
} from "../../typecheck/bridge/LuauUnitNodes";
import {
  armParts,
  contentNodes,
  continuesValue,
  isAlternatorExpr,
  nextLuauToken,
  type AlternatorArm as ReadArm,
  type AlternatorPart,
  type AlternatorStatements,
  type AlternatorValue,
  type AstExprAlternator,
} from "../../typecheck/bridge/readLuauAst";
import type { SparkdownNodeName, SparkdownSyntaxNodeRef } from "../../types/documentTypes";
import type { LowerContext } from "../context";
import {
  asOneValue,
  lowerExpression,
  lowerExpressionFromNodes,
  outsideStatements,
} from "../expression/lowerExpression";
import { reportReadingErrors, reportSyntaxErrors } from "../expression/lowerFunction";
import { lower, stampNode } from "../lower";
import { emptyDivertDiagnostic } from "../lowerers/lowerDivert";
import { LUAU_STATEMENT_NODES, lowerReadStatements } from "../lowerers/lowerLuauStatement";
import { lowerSparkdownConditionalAlternatorBlock } from "../lowerers/lowerSparkdownConditionalAlternatorBlock";
import { lowerSparkdownSequentialAlternatorBlock } from "../lowerers/lowerSparkdownSequentialAlternatorBlock";
import {
  documentText,
  endingAt,
  offsetAt,
  readAlternatorAst,
  readBlockAst,
  readExpressionAst,
  readStoryStatementsAst,
  topOf,
  type LuauSource,
} from "../luau/luauAst";
import { bodyOfBlock, lowerEvaluatorStatement, openBody, recordArmBlock, type BodyShape } from "../memo/statementShape";
import type { CompiledBlock } from "../types";
import { forwardBlockDiagnostics, unwrapBlockContent, wrapInScope } from "../weave/blockWrappers";
import { makeSource, statementSource } from "../weave/debugMetadata";
import { lowerDivertPath } from "../weave/diverts";
import { ArmOptions } from "./armOptions";
import { buildDisplayCall, displayText, separateTags } from "./displayCall";
import { DISPLAY_LINE_TYPES } from "./displayCalls";
import { appendExprSegment, isBlankPieces, isInterpolation } from "./displaySegments";
import { appendPiece, collectStoryParts, writePartRange, type PartCursor, type PartPiece } from "./displaySpans";
import { pieceObjects } from "./partObjects";
import { plainTagText } from "./tagContent";

const BARE_NUMBERS = nodeNameSet([
  "LuauNumericDecimal",
  "LuauNumericHex",
  "LuauNumericBinary",
]);

function isDottedName(node: SyntaxNode): boolean {
  if (node.name !== "LuauAccessPath") return false;
  const parts = contentNodes(node);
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
  const [operator, operand, ...rest] = contentNodes(node);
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

export interface ReadAlternator {
  expr: AstExprAlternator;
  valued: ValuedArms | false;
}

export function readDisplayAlternator(node: SyntaxNode, ctx: LowerContext): ReadAlternator | undefined {
  if (!ALTERNATOR_CANDIDATES.has(node.name)) return undefined;
  const expr = readAlternatorAst(node, ctx);
  return isAlternatorExpr(expr) ? { expr, valued: false } : undefined;
}

export function lowerAlternatorValue(
  expr: AstExprAlternator,
  ctx: LowerContext,
  discarded = false,
  exitsAllowed = discarded,
): AlternatorExpression | null {
  const node = expr.source.node as SyntaxNode;
  const nodeRef = {
    from: node.from,
    to: node.to,
    name: node.name,
    type: node.type,
    node,
  } as unknown as SparkdownSyntaxNodeRef;
  const read: ReadAlternator = { expr, valued: { exits: exitsAllowed, discarded } };
  const block =
    expr instanceof AstExprSparkdownConditionalAlternator
      ? lowerSparkdownConditionalAlternatorBlock(nodeRef, ctx, read)
      : lowerSparkdownSequentialAlternatorBlock(nodeRef, ctx, read);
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
  "LuauPictureReference",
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

function outputValue(expr: Expression | null, body: ParsedObject[]): void {
  if (!expr) return;
  expr.outputWhenComplete = true;
  body.push(expr);
}

function lowerStoryArmValue(
  nodes: readonly SyntaxNode[],
  body: ParsedObject[],
  ctx: LowerContext,
): void {
  outputValue(lowerExpressionFromNodes(nodes, ctx, null), body);
}

function soleDivertTarget(child: SyntaxNode): SyntaxNode | null {
  const [only, ...rest] = unmarkedStatements(child);
  return only && rest.length === 0 && isExplicitRuleName(only.name, "LuauDivertTargetLiteral") ? only : null;
}

function lowerArmDivert(child: SyntaxNode, body: ParsedObject[], ctx: LowerContext): boolean {
  const divertLiteral = soleDivertTarget(child);
  if (divertLiteral) {
    if (ctx.refusedTargets?.has(divertLiteral.from)) return true;
    const divert = buildDivertFromTargetLiteral(divertLiteral, ctx);
    if (divert) {
      body.push(divert);
      return true;
    }
  }
  const emptyDivert = emptyDivertMark(child);
  if (emptyDivert) ctx.diagnostics?.push(emptyDivertDiagnostic(emptyDivert, ctx));
  return emptyDivert !== null;
}

const holdsDivert = (name: string): boolean => name === "Divert" || Object.hasOwn(DISPLAY_LINE_TYPES, name);

function withDivertTags(child: SyntaxNode, objects: ParsedObject[], ctx: LowerContext): ParsedObject[] {
  const at = objects.findIndex((obj) => obj instanceof Divert || obj instanceof TunnelOnwards);
  if (at < 0 || !holdsDivert(child.name)) return objects;
  const tags = getDescendents("Divert", child)
    .flatMap((divert) => getDescendents("Tags", divert))
    .flatMap((tag) => unwrapBlockContent(lower(tag as unknown as SparkdownSyntaxNodeRef, ctx)));
  return [...objects.slice(0, at), ...tags, ...objects.slice(at)];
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
    lowerStoryArmValue(part, current.body, ctx);
    return;
  }
  if (lowerArmDivert(child, current.body, ctx)) return;
  if (isLuauNodeName(child.name) && !isDefine(child.name)) armNodes.push(child);
  const block = lower(child as unknown as SparkdownSyntaxNodeRef, ctx);
  forwardBlockDiagnostics(block, ctx);
  if (block?.content) {
    current.body.push(...withDivertTags(child, unwrapBlockContent(block), ctx));
    return;
  }
  if (ARM_VALUES.has(child.name)) lowerStoryArmValue([child], current.body, ctx);
}

function lowerArmElement(
  part: readonly SyntaxNode[],
  current: AlternatorArm,
  armNodes: SyntaxNode[],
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
      const { line, divert } = lowerArmContent(armContent, ctx, true);
      current.body.push(...displayText(line), ...divert);
    } else {
      current.body.push(...armLineAsDisplayCall(lowerArmContent(armContent, ctx), ctx));
    }
    return;
  }
  if (STORY_ALTERNATORS.has(child.name)) {
    const block = lower(child as unknown as SparkdownSyntaxNodeRef, ctx);
    forwardBlockDiagnostics(block, ctx);
    current.body.push(...unwrapBlockContent(block));
    return;
  }
  lowerStoryArmPart(part, current, armNodes, ctx);
}

const followsBareAttributes = (node: SyntaxNode, last: SyntaxNode | undefined): boolean =>
  last?.name === "LuauFunctionAttributes" && last.to === node.from && !findWithin(last, "LuauFunctionDefinition");

function readsAsArmStatement(node: SyntaxNode, last: SyntaxNode | undefined, ctx: LowerContext): boolean {
  if (node.name === STATEMENT_SEPARATOR) return last !== undefined && last.from === node.prevSibling?.from;
  if (!isArmStatement(node)) return false;
  return followsBareAttributes(node, last) || !declaresOutsideLuau(node, (from, to) => ctx.read(from, to));
}

function declaresOutsideBlocks(node: SyntaxNode): boolean {
  if (node.name === "LuauScopeModifier") return true;
  for (let child = node.firstChild; child; child = child.nextSibling) {
    const isBlockBody = LUAU_BLOCKS.has(node.name) && child.name !== `${node.name}_begin`;
    if (!isBlockBody && declaresOutsideBlocks(child)) return true;
  }
  return false;
}

interface ArmBlock {
  body: BodyShape | undefined;
}

function openArmBlock(separator: SyntaxNode, ctx: LowerContext): ArmBlock | null {
  let declaresLocal = false;
  let end = separator;
  for (let node = separator.nextSibling; node && node.name !== separator.name; node = node.nextSibling) {
    declaresLocal ||= isArmStatement(node) && declaresOutsideBlocks(node);
    end = node;
  }
  recordArmBlock(ctx, declaresLocal);
  if (!declaresLocal) return null;
  ctx.scopeDepth = (ctx.scopeDepth ?? 0) + 1;
  return { body: openBody(ctx, separator.from, separator.to, end.to) };
}

function closeArmBlock({ body }: ArmBlock, content: ParsedObject[], ctx: LowerContext): ParsedObject[] {
  ctx.scopeDepth = (ctx.scopeDepth ?? 0) - 1;
  const scoped = wrapInScope(content);
  if (body) bodyOfBlock.set(scoped[0]!, body);
  return scoped;
}

export function lowerStoryArms(content: SyntaxNode | null, ctx: LowerContext, needsNames = false): AlternatorArm[] {
  return outsideStatements(ctx, () => storyArmsIn(content, ctx, needsNames));
}

function storyArmsIn(content: SyntaxNode | null, ctx: LowerContext, needsNames: boolean): AlternatorArm[] {
  const arms: AlternatorArm[] = [];
  if (!content) return arms;
  let current: AlternatorArm | null = null;
  let armNodes: SyntaxNode[] = [];
  let statements: SyntaxNode[] = [];
  let block: ArmBlock | null = null;
  const reportStatements = () => {
    const unnamed = needsNames && current?.key === null;
    if (statements[0] && !unnamed) reportReadingErrors(readStoryStatementsAst(statements, ctx)?.source.errors ?? [], statements[0], ctx, "option");
    statements = [];
  };
  const endArm = () => {
    reportArmReading(armNodes, ctx, false);
    reportStatements();
    if (current && block) current.body = closeArmBlock(block, current.body, ctx);
    armNodes = [];
  };
  const options = new ArmOptions(content, ctx);

  for (const part of armElements(content)) {
    const first = part[0]!;
    if (first.name === "LuauAlternatorSeparator") {
      endArm();
      block = openArmBlock(first, ctx);
      options.startArm(block !== null);
      current = { key: readArmKey(first, ctx), body: [], from: first.from, to: first.to };
      arms.push(current);
    } else if (current) {
      const last = part[part.length - 1]!;
      if (!isTrivia(first)) current.to = last.to;
      if (options.leavesBody(part)) reportStatements();
      const element = { ...current, body: [] };
      const lowerElement = () => {
        options.lower(part, element, (arm) => lowerArmElement(part, arm, armNodes, ctx));
        return element.body;
      };
      current.body.push(...lowerEvaluatorStatement(ctx, block?.body, first, last, lowerElement));
      statements.push(...part.filter((node) => readsAsArmStatement(node, statements[statements.length - 1], ctx)));
    }
  }
  options.finish();
  endArm();
  return arms;
}

export function lowerReadArms(read: ReadAlternator, ctx: LowerContext, needsNames = false): AlternatorArm[] {
  return outsideStatements(ctx, () => readArmsIn(read, ctx, needsNames));
}

function readArmsIn({ expr, valued }: ReadAlternator, ctx: LowerContext, needsNames: boolean): AlternatorArm[] {
  return armSeparators(expr.source.node as SyntaxNode).map((separator, i) => {
    const key = readArmKey(separator, ctx);
    const arm = expr.arms[i];
    const to = arm ? offsetAt(arm.body.location.end, ctx) : separator.to;
    let body: ParsedObject[] = [];
    if (valued) body = arm ? valueArmBody(arm, ctx, valued, needsNames && key === null) : [new NullExpression()];
    else if (arm) body = displayArmBody(arm, ctx);
    return { key, body, from: separator.from, to };
  });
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

function partSource(part: AlternatorPart, ctx: LowerContext): LuauSource {
  const nodes = part.nodes as readonly SyntaxNode[];
  return { top: topOf(nodes[0]!), errors: endingAt(part.errors, tokenAfter(nodes, ctx), ctx) };
}

export function lowerAlternatorPartValue(part: AlternatorValue, ctx: LowerContext): Expression | null {
  return outsideStatements(ctx, () => lowerExpression(part.expr, partSource(part, ctx), ctx));
}

function lowerArmStatements(part: AlternatorStatements, ctx: LowerContext, stamped: boolean): ParsedObject[] {
  const nodes = part.nodes as readonly SyntaxNode[];
  const node = nodes.find(({ name }) => LUAU_STATEMENT_NODES.has(name)) ?? nodes[nodes.length - 1]!;
  const nodeRef = node as unknown as SparkdownSyntaxNodeRef;
  let block: CompiledBlock | undefined;
  if (!isInLoop(ctx)) for (const { statement } of part.statements) reportExitsOutsideLoop(statement, ctx);
  if (LUAU_STATEMENT_NODES.has(node.name)) {
    block = lowerReadStatements(node, part.statements, partSource(part, ctx), ctx);
    if (stamped) stampNode(block, nodeRef, ctx);
  } else {
    block = lower(nodeRef, ctx);
  }
  forwardBlockDiagnostics(block, ctx);
  return unwrapBlockContent(block);
}

function inInlineOption(inline: boolean, ctx: LowerContext, lowerBody: () => ParsedObject[]): ParsedObject[] {
  const around = ctx.inInlineOption;
  ctx.inInlineOption = around || inline;
  const body = lowerBody();
  ctx.inInlineOption = around;
  return body;
}

function refusingExits(refused: boolean, ctx: LowerContext, lowerBody: () => ParsedObject[]): ParsedObject[] {
  if (!refused) return lowerBody();
  const loop = ctx.loopStack?.[ctx.loopStack.length - 1];
  const returnDepth = ctx.refusedReturnDepth;
  if (loop) ctx.loopStack?.push({ ...loop, refusesExits: true });
  ctx.refusedReturnDepth = ctx.functionScopeStack?.length;
  const body = lowerBody();
  ctx.refusedReturnDepth = returnDepth;
  if (loop) ctx.loopStack?.pop();
  return body;
}

function inArmScope(scoped: boolean, ctx: LowerContext, lowerBody: () => ParsedObject[]): ParsedObject[] {
  if (!scoped) return lowerBody();
  ctx.scopeDepth = (ctx.scopeDepth ?? 0) + 1;
  const body = lowerBody();
  ctx.scopeDepth -= 1;
  return wrapInScope(body);
}

function valueArmBody(
  arm: ReadArm,
  ctx: LowerContext,
  mode: ValuedArms,
  unnamed: boolean,
): ParsedObject[] {
  const { parts } = arm;
  const last = parts[parts.length - 1];
  if (!mode.discarded && !unnamed) reportArmWithoutValue(last, ctx);
  if (!mode.exits) reportArmExits(arm.body, diagnostics["exit-from-valued-arm"], ctx);
  const lowerBody = () => {
    const body: ParsedObject[] = [];
    let value: Expression | null = null;
    for (const part of parts) {
      if (isStatements(part)) {
        body.push(...lowerArmStatements(part, ctx, false));
        continue;
      }
      const expr = lowerAlternatorPartValue(part, ctx);
      if (!expr) continue;
      if (part === last) {
        value = asOneValue(expr);
      } else if (expr instanceof FunctionCall || expr instanceof CallValueExpression) {
        expr.shouldPopReturnedValue = true;
        body.push(expr);
      }
    }
    body.push(value ?? new NullExpression());
    return body;
  };
  return refusingExits(!mode.exits, ctx, () => inInlineOption(!mode.discarded, ctx, () => inArmScope(parts.some(isStatements), ctx, lowerBody)));
}

const isStatements = (part: AlternatorPart): part is AlternatorStatements => part.kind === "statements";

const declaresLocal = (stat: AstStat): boolean =>
  stat instanceof AstStatSparkdownExplicit
    ? declaresLocal(stat.statement)
    : stat instanceof AstStatLocal || stat instanceof AstStatLocalFunction;

const DIVERT_LITERALS = nodeNameSet(["LuauDivertTargetLiteral", "LuauEmptyDivert"]);

function displayArmBody(arm: ReadArm, ctx: LowerContext): ParsedObject[] {
  reportArmExits(arm.body, diagnostics["exit-from-inline-arm"], ctx);
  const lowered = new Set<SyntaxNode>();
  const lowerBody = () => {
    const out: ParsedObject[] = [];
    for (const part of arm.parts) {
      const [child, ...rest] = part.nodes as [SyntaxNode, ...SyntaxNode[]];
      const divertsAlone = rest.length === 0 || DIVERT_LITERALS.has(child.name);
      if (divertsAlone && lowerArmDivert(child, out, ctx)) {
        lowered.add(child);
        if (rest.length > 0) lowerStoryArmValue(rest, out, ctx);
      } else if (isStatements(part)) {
        out.push(...lowerArmStatements(part, ctx, true));
      } else if (isAlternatorExpr(part.expr) || ARM_VALUES.has(part.nodes[part.nodes.length - 1]!.name) || ARM_VALUES.has(child.name)) {
        outputValue(lowerAlternatorPartValue(part, ctx), out);
      } else {
        if (isDefine(child.name)) lowered.add(child);
        const block = lower(child as unknown as SparkdownSyntaxNodeRef, ctx);
        forwardBlockDiagnostics(block, ctx);
        out.push(...unwrapBlockContent(block));
      }
    }
    return out;
  };
  const body = refusingExits(true, ctx, () => inInlineOption(true, ctx, () => inArmScope(arm.body.body.some(declaresLocal), ctx, lowerBody)));
  reportReadArm(arm, ctx, lowered);
  return body;
}

const REASSIGNMENTS = nodeNameSet(["LuauReassignment"]);

function reportArmWithoutValue(last: AlternatorPart | undefined, ctx: LowerContext): void {
  const node = last?.nodes[0];
  if (!node || !REASSIGNMENTS.has(node.name) || last.errors.length > 0) return;
  reportSyntaxErrors(readExpressionAst(last.nodes as readonly SyntaxNode[], ctx)?.source.errors.slice(0, 1) ?? [], ctx);
}

const EXIT_KEYWORDS = new Map<unknown, string>([
  [AstStatBreak, "break"],
  [AstStatContinue, "continue"],
  [AstStatReturn, "return"],
]);

const isInStoryFlow = (ctx: LowerContext): boolean =>
  !ctx.functionScopeStack?.length && ctx.sparkleOwner === undefined && !isLuauFile(ctx.filePath ?? "");

const isInLoop = (ctx: LowerContext): boolean => (ctx.loopStack?.length ?? 0) > 0;

function visitArmExits(
  root: AstNode,
  entersAlternators: boolean,
  onExit: (exit: AstNode, keyword: string) => void,
): void {
  const run = new Set<AstNode>();
  const walk = (node: AstNode, loops: number) => {
    visitAst(node, {
      visit: (inner) => {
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
        if (keyword && (keyword === "return" || loops === 0)) onExit(inner, keyword);
        const runs = entersAlternators && armRunAlternator(inner);
        if (runs) run.add(runs);
        return !isAlternatorExpr(inner) || run.has(inner);
      },
    });
  };
  walk(root, 0);
}

function reportExit(exit: AstNode, keyword: string, reported: Reported, ctx: LowerContext): void {
  const from = offsetAt(exit.location.begin, ctx);
  ctx.diagnostics?.push({ report: reported, source: makeSource(from, from + keyword.length, ctx) });
}

type ArmExitEntry = (typeof diagnostics)["exit-from-valued-arm" | "exit-from-inline-arm"];

function reportArmExits(root: AstNode, entry: ArmExitEntry, ctx: LowerContext): void {
  visitArmExits(root, true, (exit, keyword) => {
    if (keyword === "return" ? isInStoryFlow(ctx) : !isInLoop(ctx)) return;
    reportExit(exit, keyword, report(entry, { keyword }), ctx);
  });
}

function reportExitsOutsideLoop(root: AstNode, ctx: LowerContext): void {
  visitArmExits(root, false, (exit, keyword) => {
    if (keyword !== "return") reportExit(exit, keyword, reportUpstream(SYNTAX_ERROR_CODE, "error", `${keyword} statement must be inside a loop`), ctx);
  });
}

export function armRunAlternator(node: AstNode): AstExprAlternator | null {
  const stat = node instanceof AstStatSparkdownExplicit ? node.statement : node;
  let value =
    stat instanceof AstStatExpr
      ? stat.expr
      : stat instanceof AstStatLocal && stat.values.length === 1
        ? stat.values[0]
        : undefined;
  while (value instanceof AstExprGroup) value = value.expr;
  return isAlternatorExpr(value) ? value : null;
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

function reportReadPart(part: AlternatorPart, ctx: LowerContext): void {
  if (isStatements(part)) for (const { statement } of part.statements) reportNestedAlternators(statement, ctx);
  else reportNestedAlternators(part.expr, ctx);
  reportReadingErrors(partSource(part, ctx).errors, part.nodes[0] as SyntaxNode, ctx, "expression");
}

function reportReadArm(arm: ReadArm, ctx: LowerContext, lowered?: ReadonlySet<SyntaxNode>): void {
  const nodes = (arm.nodes as readonly SyntaxNode[]).filter((node) => !lowered?.has(node));
  if (nodes.some(containsUnreadToken)) {
    reportUnreadArm(arm, ctx, lowered);
    return;
  }
  for (const part of arm.parts) {
    const [first, ...rest] = part.nodes as [SyntaxNode, ...SyntaxNode[]];
    if (lowered?.has(first)) reportArmReading(rest, ctx, false);
    else reportReadPart(part, ctx);
  }
}

function reportUnreadArm(arm: ReadArm, ctx: LowerContext, lowered?: ReadonlySet<SyntaxNode>): void {
  let values: SyntaxNode[] = [];
  const reportValues = () => {
    reportArmReading(values, ctx, true);
    values = [];
  };
  for (const part of arm.parts) {
    if (isStatements(part)) {
      reportValues();
      reportReadPart(part, ctx);
    } else {
      values.push(...(part.nodes as readonly SyntaxNode[]).filter((node) => !lowered?.has(node)));
    }
  }
  reportValues();
}

export function reportNestedAlternators(root: AstNode, ctx: LowerContext): void {
  const reportNested = (expr: AstExpr) => {
    if (!isAlternatorExpr(expr)) return true;
    reportAlternatorHead(expr, ctx);
    for (const arm of expr.arms) reportReadArm(arm, ctx);
    return false;
  };
  visitAst(root, {
    visit: () => true,
    visitSparkdownSequentialAlternator: reportNested,
    visitSparkdownConditionalAlternator: reportNested,
  });
}

export function reportAlternatorHead(expr: AstExprAlternator, ctx: LowerContext): void {
  if (expr instanceof AstExprSparkdownSequentialAlternator) {
    const node = expr.source.node as SyntaxNode;
    reportValueBeforeArms(node, alternatorHeadNodes(node), ctx);
  } else if (expr.condition) {
    reportReadPart(expr.condition, ctx);
  }
}

export function reportStoryAlternatorHead(node: SyntaxNode, ctx: LowerContext): void {
  if (node.name === "LuauSparkdownSequentialAlternatorBlock") {
    reportValueBeforeArms(node, storyHeadNodes(node), ctx);
  }
}

function reportValueBeforeArms(alternator: SyntaxNode, head: readonly SyntaxNode[], ctx: LowerContext): void {
  const nodes = head.filter((node) => !isTrivia(node));
  if (nodes.length === 0) return;
  reportArmReading(
    nodes.filter((node) => isLuauNodeName(node.name)),
    ctx,
    true,
  );
  const begin = alternator.getChild(`${alternator.name}_begin`);
  const keywords = (begin ? getDescendents("LuauControlKeyword", begin) : [])
    .filter((k) => k.to <= nodes[0]!.from)
    .map((k) => ctx.read(k.from, k.to).trim());
  const reported = report(diagnostics["value-before-arms"], { alternator: keywords.join(" ") || "queue" });
  const source = statementSource(
    { from: nodes[0]!.from, to: nodes[nodes.length - 1]!.to },
    ctx,
  );
  if (!isReportedAt(reported, source, ctx)) ctx.diagnostics?.push({ report: reported, source });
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

interface ArmLine {
  line: ParsedObject[];
  divert: ParsedObject[];
}

function armLineAsDisplayCall({ line, divert }: ArmLine, ctx: LowerContext): ParsedObject[] {
  const { tags, rest: text } = separateTags(line);
  const out: ParsedObject[] = [];
  if (text.length === 0) {
    out.push(...line);
  } else {
    const open =
      divert.length > 0 &&
      divert.every((obj) => obj instanceof Divert || obj instanceof TunnelOnwards);
    out.push(
      buildDisplayCall(undefined, undefined, text, null, ctx, tags, { open }),
    );
  }
  if (text.length === 0 || divert.length > 0) {
    out.push(...divert, new Text("\n"));
  }
  return out;
}

export function interpolationsIn(node: SyntaxNode): SyntaxNode[] {
  if (isInterpolation(node)) return [node];
  const found: SyntaxNode[] = [];
  for (let child = node.firstChild; child; child = child.nextSibling) found.push(...interpolationsIn(child));
  return found;
}

function lowerArmContent(
  armContent: SyntaxNode,
  ctx: LowerContext,
  inString = false,
): ArmLine {
  const line: ParsedObject[] = [];
  const divert: ParsedObject[] = [];
  let textBuf: PartPiece[] = [];
  const flushText = (trim: boolean): void => {
    const last = textBuf.length - 1;
    if (trim && typeof textBuf[last] === "string") {
      textBuf[last] = textBuf[last].trimEnd();
    }
    line.push(...pieceObjects(textBuf));
    textBuf = [];
  };
  const pushTag = (tag: SyntaxNode): void => {
    const tagContent = getDescendent("ArmTagContent", tag);
    const raw = tagContent ? plainTagText(tagContent, ctx) : "";
    if (raw.length > 0 && inString) {
      line.push(new LegacyTag(raw));
    } else if (raw.length > 0) {
      line.push(new Tag(true), new Text(raw), new Tag(false));
    }
  };
  let child = armContent.firstChild;
  while (child) {
    if (child.name === "ArmTag") {
      flushText(true);
      pushTag(child);
    } else if (child.name === "SparkdownInlineComment" || child.name === "SparkdownBlockComment") {
      child = child.nextSibling;
      continue;
    } else if (child.name === "ArmDivert") {
      const mark = getDescendent(["DivertMark", "TunnelMark"], child);
      if (mark) appendPiece(textBuf, ctx.read(child.from, mark.from));
      flushText(line.length === 0 && isBlankPieces(textBuf));
      getDescendents("ArmTag", child).forEach(pushTag);
      const block = lower(child as unknown as SparkdownSyntaxNodeRef, ctx);
      forwardBlockDiagnostics(block, ctx);
      divert.push(...unwrapBlockContent(block));
    } else if (isInterpolation(child)) {
      flushText(false);
      appendExprSegment(child, ctx, line);
    } else {
      const parts = collectStoryParts(child, child.from, child.to, ctx, isInterpolation);
      const written: PartCursor = { code: 0, mark: 0 };
      let at = child.from;
      for (const interpolation of interpolationsIn(child)) {
        writePartRange(parts, at, interpolation.from, ctx, written).forEach((piece) => appendPiece(textBuf, piece));
        flushText(false);
        appendExprSegment(interpolation, ctx, line);
        at = interpolation.to;
      }
      writePartRange(parts, at, child.to, ctx, written).forEach((piece) => appendPiece(textBuf, piece));
    }
    child = child.nextSibling;
  }
  flushText(true);
  return { line, divert };
}
