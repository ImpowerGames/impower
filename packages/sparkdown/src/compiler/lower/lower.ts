import type { GrammarSyntaxNode } from "@impower/textmate-grammar-tree/src/tree/types/GrammarSyntaxNode";
import { type SyntaxNode } from "@lezer/common";
import { Divert } from "../../inkjs/compiler/Parser/ParsedHierarchy/Divert/Divert";
import { memoOf } from "../../inkjs/compiler/Parser/ParsedHierarchy/MemoizedStatement";
import { ParsedObject } from "../../inkjs/compiler/Parser/ParsedHierarchy/Object";
import { TunnelOnwards } from "../../inkjs/compiler/Parser/ParsedHierarchy/TunnelOnwards";
import { Weave } from "../../inkjs/compiler/Parser/ParsedHierarchy/Weave";
import { holdsMenuOption } from "../syntax/alternators";
import { nodeNameSet } from "../syntax/ruleNames";
import { AstStat, AstStatIf } from "../typecheck/luau/Ast";
import {
  readsNoTokens,
  type LuauStatementSource,
  type LuauSyntaxError,
} from "../typecheck/bridge/readLuauAst";
import type { SparkdownNodeName, SparkdownSyntaxNodeRef } from "../types/documentTypes";
import type { LowerContext } from "./context";
import { readConfigDefine } from "./define/configDefineReading";
import { definitionLayerOf } from "./define/definitionShape";
import { DISPLAY_LINE_TYPES } from "./display/displayCalls";
import {
  lowerAudioLine,
  lowerImageAndAudioLine,
  lowerImageLine,
} from "./lowerers/lowerAssetLine";
import { lowerBranch } from "./lowerers/lowerBranch";
import { lowerChoice } from "./lowerers/lowerChoice";
import { lowerConfigDefine } from "./lowerers/lowerConfigDefine";
import {
  lowerBlockAction,
  lowerBlockDialogue,
  lowerBlockHeading,
  lowerBlockTitle,
  lowerBlockTransitional,
  lowerBlockWrite,
  lowerImplicitAction,
  lowerInlineAction,
  lowerInlineDialogue,
  lowerInlineHeading,
  lowerInlineTitle,
  lowerInlineTransitional,
  lowerInlineWrite,
} from "./lowerers/lowerDisplay";
import { lowerDivert } from "./lowerers/lowerDivert";
import {
  lowerDoneStatement,
  lowerFinStatement,
  unreachableAfter,
} from "./lowerers/lowerDoneOrFin";
import { lowerGlue } from "./lowerers/lowerGlue";
import { lowerInclude } from "./lowerers/lowerInclude";
import { lowerLabelAnchor } from "./lowerers/lowerLabelAnchor";
import { lowerLuauDefine } from "./lowerers/lowerLuauDefine";
import { lowerLuauExternalDeclaration } from "./lowerers/lowerLuauExternalDeclaration";
import {
  LUAU_STATEMENT_NODES,
  lowerLuauStatementNode,
  lowerLuauStatementsAt,
  readStatements,
  statementRange,
  takesLines,
} from "./lowerers/lowerLuauStatement";
import { lowerLuauUI } from "./lowerers/lowerLuauUI";
import { lowerRun } from "./lowerers/lowerRun";
import { lowerScene } from "./lowerers/lowerScene";
import { lowerSparkdownChooseBlock } from "./lowerers/lowerSparkdownChooseBlock";
import { lowerSparkdownConditionalAlternatorBlock } from "./lowerers/lowerSparkdownConditionalAlternatorBlock";
import { lowerSparkdownSequentialAlternatorBlock } from "./lowerers/lowerSparkdownSequentialAlternatorBlock";
import { lowerTags } from "./lowerers/lowerTags";
import { lowerThread } from "./lowerers/lowerThread";
import { amendRejection } from "../syntax/amendHeaders";
import { amendModeOf } from "../syntax/amendSyntax";
import { isLineContinuation } from "../syntax/luauTreeHelpers";
import {
  continuationParts,
  continuesInVain,
  continuesIntersection,
  hasTypeOperatorLineOwner,
  leadingReturnTypeQualifier,
  reportExtraTypeQualifiers,
  reportUnownedTypeOperatorLine,
  reportUntakenContinuation,
  startsWithReturnTypeMembers,
} from "./luau/lineContinuation";
import { offsetAt, readBlockAst } from "./luau/luauAst";
import { statementReading } from "./luau/statementReading";
import {
  closeStatement,
  openStatement,
  type BodyShape,
  type StatementShape,
} from "./memo/statementShape";
import type { CompiledBlock } from "./types";
import { validateDefineBodyDeclarations, validateTopLevelDeclaration } from "./validation/validateDefineStructure";
import { definitionHeaderOf } from "../syntax/definitionTargets";
import { amendmentBlock } from "./define/definitionAmendment";
import { forwardBlockDiagnostics, unwrapBlockContent } from "./weave/blockWrappers";
import {
  headerLineRange,
  stampDebugMetadata,
  statementBounds,
} from "./weave/debugMetadata";

const LOWER_BLOCK_RECURSION_LIMIT = 300;

const BLOCK_STATEMENTS: ReadonlySet<string> = nodeNameSet([
  "LuauSparkdownIfBlock",
  "LuauIfBlock",
  "LuauSparkdownConditionalAlternatorBlock",
  "LuauSparkdownSingleLineConditionalAlternatorBlock",
  "LuauSparkdownSequentialAlternatorBlock",
  "LuauSparkdownSingleLineSequentialAlternatorBlock",
]);

const canLeaveFlow = (name: string): boolean =>
  name === "Divert" || Object.hasOwn(DISPLAY_LINE_TYPES, name);

function leavesFlow(block: CompiledBlock): boolean {
  return (block.content ?? []).some((obj) =>
    (obj instanceof Weave ? obj.content : [obj]).some(
      (part) =>
        part instanceof TunnelOnwards ||
        (part instanceof Divert && !part.isTunnel && !part.isThread),
    ),
  );
}

export function lower(
  nodeRef: SparkdownSyntaxNodeRef,
  ctx: LowerContext,
): CompiledBlock | undefined {
  const block = lowerInner(nodeRef, ctx);
  if (block) stampNode(block, nodeRef, ctx);
  return block;
}

export function stampNode(
  { content }: CompiledBlock,
  { name, from, to }: SparkdownSyntaxNodeRef,
  ctx: LowerContext,
): void {
  if (content) stampStatement(content, BLOCK_STATEMENTS.has(name), from, to, ctx);
}

export function stampStatement(
  content: ParsedObject[],
  isBlockStatement: boolean,
  rangeFrom: number,
  rangeTo: number,
  ctx: LowerContext,
): void {
  const { from, to } = statementBounds(rangeFrom, rangeTo, ctx);
  if (isBlockStatement) {
    const header = headerLineRange(from, to, ctx);
    for (const obj of content) {
      if (obj instanceof Weave) {
        stampDebugMetadata(obj.content, header.from, header.to, ctx);
      }
    }
  }
  stampDebugMetadata(content, from, to, ctx);
}

function lowerInner(
  nodeRef: SparkdownSyntaxNodeRef,
  ctx: LowerContext,
): CompiledBlock | undefined {
  if (LUAU_STATEMENT_NODES.has(nodeRef.name)) {
    return lowerLuauStatementNode(nodeRef.node, ctx);
  }
  const misplaced = validateTopLevelDeclaration(nodeRef.node, ctx);
  if (misplaced) {
    ctx.diagnostics?.push(misplaced);
    const block = lowerNode(nodeRef, ctx);
    return block && { diagnostics: block.diagnostics };
  }
  const block = lowerNode(nodeRef, ctx);
  if (block && canLeaveFlow(nodeRef.name) && leavesFlow(block)) {
    const unreachable = unreachableAfter(nodeRef, ctx);
    if (unreachable) {
      block.diagnostics = [...(block.diagnostics ?? []), unreachable];
    }
  }
  return block;
}

type NodeLowerer = (nodeRef: SparkdownSyntaxNodeRef, ctx: LowerContext) => CompiledBlock | undefined;

const emptyBlock: NodeLowerer = () => ({});

const amendable = (lowerDeclaration: NodeLowerer): NodeLowerer => (nodeRef, ctx) => {
  const read = (from: number, to: number) => ctx.read(from, to);
  if (amendRejection(nodeRef.node, read)) return {};
  const block = lowerDeclaration(nodeRef, ctx);
  const mode = amendModeOf(nodeRef.node, read);
  if (!block) return block;
  if (mode) return amendmentBlock(block, mode, nodeRef.node, ctx);
  const definition = definitionHeaderOf(nodeRef.node, ({ from, to }) => ctx.read(from, to))?.target;
  return definition ? { ...block, definition } : block;
};

const lowerDefineNode: NodeLowerer = (nodeRef, ctx) => {
  const reading = readConfigDefine(nodeRef.node, (from, to) => ctx.read(from, to));
  const block = reading
    ? lowerConfigDefine(nodeRef, reading.kind, ctx, reading)
    : lowerLuauDefine(nodeRef, ctx);
  ctx.diagnostics?.push(...validateDefineBodyDeclarations(nodeRef.node, ctx));
  const definitionLayers = definitionLayerOf(nodeRef.node, ctx, reading);
  return definitionLayers ? { ...block, definitionLayers } : block;
};

const NODE_LOWERERS: Readonly<Partial<Record<SparkdownNodeName, NodeLowerer>>> = {
  Include: lowerInclude,
  Run: lowerRun,
  Scene: lowerScene,
  Branch: lowerBranch,
  Divert: lowerDivert,
  ArmDivert: lowerDivert,
  DoneStatement: lowerDoneStatement,
  FinStatement: lowerFinStatement,
  Thread: lowerThread,
  LabelAnchor: lowerLabelAnchor,
  Choice: lowerChoice,
  InlineDialogue: lowerInlineDialogue,
  ImplicitAction: lowerImplicitAction,
  InlineAction: lowerInlineAction,
  InlineHeading: lowerInlineHeading,
  InlineTitle: lowerInlineTitle,
  InlineTransitional: lowerInlineTransitional,
  InlineWrite: lowerInlineWrite,
  BlockDialogue: lowerBlockDialogue,
  BlockAction: lowerBlockAction,
  BlockHeading: lowerBlockHeading,
  BlockTitle: lowerBlockTitle,
  BlockTransitional: lowerBlockTransitional,
  BlockWrite: lowerBlockWrite,
  ImageLine: lowerImageLine,
  AudioLine: lowerAudioLine,
  ImageAndAudioLine: lowerImageAndAudioLine,
  Glue: lowerGlue,
  LuauSparkdownChooseBlock: lowerSparkdownChooseBlock,
  LuauSparkdownConditionalAlternatorBlock: lowerSparkdownConditionalAlternatorBlock,
  LuauSparkdownSingleLineConditionalAlternatorBlock: lowerSparkdownConditionalAlternatorBlock,
  LuauSparkdownSequentialAlternatorBlock: lowerSparkdownSequentialAlternatorBlock,
  LuauSparkdownSingleLineSequentialAlternatorBlock: lowerSparkdownSequentialAlternatorBlock,
  LuauDefine: amendable(lowerDefineNode),
  LuauLayout: amendable((nodeRef, ctx) => lowerLuauUI(nodeRef, ctx, "layout")),
  LuauComponent: amendable((nodeRef, ctx) => lowerLuauUI(nodeRef, ctx, "component")),
  LuauExternalDeclaration: lowerLuauExternalDeclaration,
  LuauUntilCondition: emptyBlock,
  LuauSparkdownExplicitUntilCondition: emptyBlock,
  LuauStrayUntilStatement: emptyBlock,
  LuauEndKeyword: emptyBlock,
  Tags: lowerTags,
  SparkdownExplicitTags: lowerTags,
};

function lowerNode(
  nodeRef: SparkdownSyntaxNodeRef,
  ctx: LowerContext,
): CompiledBlock | undefined {
  return NODE_LOWERERS[nodeRef.name]?.(nodeRef, ctx);
}

const TREE_LOWERED_STATEMENTS = nodeNameSet(["LuauSparkdownChooseBlock"]);

export function lowerStatements(
  parent: SyntaxNode | null,
  ctx: LowerContext,
  skipNames: ReadonlySet<string> = new Set(),
  body?: BodyShape,
): ParsedObject[] {
  if (!parent) return [];
  const depth = ctx.blockDepth ?? 0;
  if (depth >= LOWER_BLOCK_RECURSION_LIMIT) return [];
  ctx.blockDepth = depth + 1;
  try {
    return lowerBlockStatements(parent, ctx, skipNames, body);
  } finally {
    ctx.blockDepth = depth;
  }
}

interface BlockReadState {
  readonly nodes: SyntaxNode[];
  readonly beginning: LuauStatementSource[][];
  readonly nodeIndex: (ref: { name: string; from: number }) => number | undefined;
  readonly readFrom: (from: number) => ReturnType<typeof readBlockAst>;
  reading: ReturnType<typeof readBlockAst>;
  rereadAt: number | undefined;
  readonly taken: Set<number>;
  previous: AstStat | undefined;
}

function createBlockReadState(
  parent: SyntaxNode,
  ctx: LowerContext,
  skipNames: ReadonlySet<string>,
): BlockReadState {
  let first = parent.firstChild;
  const qualifier = leadingReturnTypeQualifier(parent);
  if (qualifier) {
    reportExtraTypeQualifiers(qualifier.returnType, continuationParts(qualifier.lines), ctx);
    first = qualifier.lines[qualifier.lines.length - 1]?.nextSibling ?? null;
  }
  const afterType = startsWithReturnTypeMembers(parent, first);
  const nodes: SyntaxNode[] = [];
  for (let child = first; child; child = child.nextSibling) {
    if (!skipNames.has(child.name)) nodes.push(child);
  }
  const indexOf = new Map<string, number>();
  nodes.forEach((node, i) => indexOf.set(`${node.name}@${node.from}`, i));
  const nodeIndex = (ref: { name: string; from: number }) =>
    indexOf.get(`${ref.name}@${ref.from}`);
  const beginning: LuauStatementSource[][] = nodes.map(() => []);
  let readEnd = nodes.length;
  while (readEnd > 0 && readsNoTokens(nodes[readEnd - 1]!)) readEnd--;
  if (readEnd < nodes.length && readEnd > 0 && nodes[readEnd - 1]!.type.isError) {
    readEnd = nodes.length;
  }
  let readStart = 0;
  while (!afterType && readStart < readEnd && readsNoTokens(nodes[readStart]!)) readStart++;
  const readFrom = (from: number) => {
    const start = Math.max(from, readStart);
    const read =
      start < readEnd
        ? readBlockAst(nodes.slice(start, readEnd), ctx, afterType && start === 0)
        : null;
    for (let i = from; i < nodes.length; i++) beginning[i] = [];
    for (const source of read?.unit.statements ?? []) {
      const at = source.nodes[0] && nodeIndex(source.nodes[0]);
      if (at !== undefined) beginning[at]!.push(source);
    }
    return read;
  };
  return {
    nodes,
    beginning,
    nodeIndex,
    readFrom,
    reading: readFrom(0),
    rereadAt: undefined,
    taken: new Set<number>(),
    previous: undefined,
  };
}

function findStatementCut(
  statement: LuauStatementSource,
  index: number,
  errors: readonly LuauSyntaxError[],
  state: BlockReadState,
  ctx: LowerContext,
): number | undefined {
  let cut: number | undefined;
  for (const ref of statement.nodes) {
    const at = state.nodeIndex(ref);
    if (at === undefined || at <= index) continue;
    const node = state.nodes[at]!;
    if (isLineContinuation(node) || node.name === "LuauTypeOperatorLineContinuation") continue;
    const text = ctx.read(node.from, node.to);
    const first = node.from + text.length - text.trimStart().length;
    if (errors.some((e) => offsetAt(e.location.begin, ctx) === first)) {
      if (cut === undefined || at < cut) cut = at;
    }
  }
  return cut;
}

function readStatementsAt(
  child: SyntaxNode,
  index: number,
  state: BlockReadState,
  ctx: LowerContext,
): { statements: LuauStatementSource[]; readTo: number } {
  let readTo = index;
  if (!state.reading || TREE_LOWERED_STATEMENTS.has(child.name)) {
    return { statements: [], readTo };
  }
  const statements = readStatements(child, state.beginning[index]!, state.reading.source, ctx).map(
    (statement) => {
      for (const ref of statement.nodes) {
        readTo = Math.max(readTo, state.nodeIndex(ref) ?? index);
      }
      const cut = findStatementCut(statement, index, state.reading!.source.errors, state, ctx);
      if (cut === undefined) return statement;
      if (state.rereadAt === undefined || cut < state.rereadAt) state.rereadAt = cut;
      return {
        ...statement,
        nodes: statement.nodes.filter((n) => (state.nodeIndex(n) ?? index) < cut),
      };
    },
  );
  return { statements, readTo };
}

function shouldSkipContinuation(
  child: SyntaxNode,
  index: number,
  statements: readonly LuauStatementSource[],
  state: BlockReadState,
  ctx: LowerContext,
): boolean {
  if (state.taken.has(index) && statements.length === 0) return true;
  if (child.name === "LuauTypeOperatorLineContinuation") {
    const ownedTypeLine = state.taken.has(index) || hasTypeOperatorLineOwner(child);
    if (!(ownedTypeLine && statements.length > 0)) {
      if (!ownedTypeLine && !continuesIntersection(child)) {
        reportUnownedTypeOperatorLine(child, ctx);
      }
      return true;
    }
  }
  if (isLineContinuation(child)) {
    if (!state.taken.has(index)) reportUntakenContinuation(child, state.previous, ctx);
    return true;
  }
  return false;
}

interface ReadLuauBatch {
  child: SyntaxNode;
  index: number;
  statements: readonly LuauStatementSource[];
  readTo: number;
  shape: StatementShape | undefined;
}

function lowerReadLuauStatements(
  batch: ReadLuauBatch,
  state: BlockReadState,
  ctx: LowerContext,
  result: ParsedObject[],
): SyntaxNode {
  const { child, index, statements, readTo, shape } = batch;
  const last = state.nodes[readTo]!;
  const source = state.reading!.source;
  const lowerRead = (c: LowerContext) =>
    lowerLuauStatementsAt(child, statements, { node: child, source }, c);
  const memo = shape ? ctx.statementMemo : undefined;
  const block =
    (memo
      ? memo.lowerStatement(
          child as GrammarSyntaxNode<SparkdownNodeName>,
          ctx,
          shape!,
          lowerRead,
          last.to,
          statementReading(statements, child.from, ctx),
        )
      : undefined) ?? lowerRead(ctx);
  if (block.content && statements.length === 1 && !memoOf(block.content[0])) {
    const statement = statements[0]!;
    const range = statementRange(
      statement.statement,
      statement.nodes.map((n) => state.nodes[state.nodeIndex(n) ?? index]!),
      ctx,
    );
    stampStatement(block.content, statement.statement instanceof AstStatIf, range.from, range.to, ctx);
  }
  appendBlockContent(result, block, ctx);
  for (const statement of statements) {
    if (!takesLines(statement.statement)) continue;
    state.previous = statement.statement;
    for (const ref of statement.nodes) {
      const at = state.nodeIndex(ref);
      if (at === undefined || at === index) continue;
      const node = state.nodes[at]!;
      if (isLineContinuation(node) && continuesInVain(node, source.errors, ctx)) continue;
      state.taken.add(at);
    }
  }
  return last;
}

function lowerBlockStatements(
  parent: SyntaxNode,
  ctx: LowerContext,
  skipNames: ReadonlySet<string>,
  body: BodyShape | undefined,
): ParsedObject[] {
  const result: ParsedObject[] = [];
  const recording = body && ctx.statementStack ? body : undefined;
  const inPreamble = ctx.inChoosePreamble === true;
  const state = createBlockReadState(parent, ctx, skipNames);

  for (let i = 0; i < state.nodes.length; i++) {
    const child = state.nodes[i]!;
    if (state.rereadAt === i) {
      state.rereadAt = undefined;
      state.reading = state.readFrom(i);
    }
    if (inPreamble && holdsMenuOption(child)) ctx.inChoosePreamble = true;
    const { statements, readTo } = readStatementsAt(child, i, state, ctx);
    if (shouldSkipContinuation(child, i, statements, state, ctx)) continue;
    if (recording && ctx.statementMemo && statements.length === 0) {
      const carried = ctx.statementMemo.carry(
        state.nodes as GrammarSyntaxNode<SparkdownNodeName>[],
        i,
        (at) =>
          (state.rereadAt === undefined || at < state.rereadAt) &&
          !state.taken.has(at) &&
          state.beginning[at]!.length === 0,
        ctx,
        recording,
        result,
      );
      if (carried > 0) {
        i += carried - 1;
        continue;
      }
    }
    const start = result.length;
    const shape = recording ? openStatement(ctx, child) : undefined;
    let last: SyntaxNode = child;
    try {
      if (statements.length > 0 && state.reading) {
        last = lowerReadLuauStatements(
          { child, index: i, statements, readTo, shape },
          state,
          ctx,
          result,
        );
      } else {
        const block = lowerBodyStatement(
          child as GrammarSyntaxNode<SparkdownNodeName>,
          ctx,
          shape,
        );
        if (block) appendBlockContent(result, block, ctx);
      }
    } finally {
      if (shape) closeStatement(ctx, shape, recording!, last, result, start);
    }
    if (inPreamble && child.name === "Choice") {
      ctx.inChoosePreamble = false;
    }
  }
  if (inPreamble) ctx.inChoosePreamble = true;
  return result;
}

export function lowerBodyStatement(
  child: GrammarSyntaxNode<SparkdownNodeName>,
  ctx: LowerContext,
  shape: StatementShape | undefined,
): CompiledBlock | undefined {
  const memo = ctx.statementMemo;
  if (!memo || !shape) {
    return lower(child as unknown as SparkdownSyntaxNodeRef, ctx);
  }
  return memo.lowerStatement(child, ctx, shape, (recorded) =>
    lower(child as unknown as SparkdownSyntaxNodeRef, recorded),
  );
}

function appendBlockContent(
  result: ParsedObject[],
  block: CompiledBlock,
  ctx: LowerContext,
): void {
  forwardBlockDiagnostics(block, ctx);
  result.push(...unwrapBlockContent(block));
}
