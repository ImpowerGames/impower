import { identifierAt } from "../weave/debugMetadata";
import { type SyntaxNode } from "@lezer/common";
import { getDescendent } from "@impower/textmate-grammar-tree/src/tree/utils/getDescendent";
import { Choice } from "../../../inkjs/compiler/Parser/ParsedHierarchy/Choice";
import { Gather } from "../../../inkjs/compiler/Parser/ParsedHierarchy/Gather/Gather";
import { ParsedObject } from "../../../inkjs/compiler/Parser/ParsedHierarchy/Object";
import { Weave } from "../../../inkjs/compiler/Parser/ParsedHierarchy/Weave";
import type { CompiledBlock, InkDiagnostic } from "../types";
import type { GrammarSyntaxNode } from "@impower/textmate-grammar-tree/src/tree/types/GrammarSyntaxNode";
import type { SparkdownNodeName, SparkdownSyntaxNodeRef } from "../../types/documentTypes";
import { findChildByName } from "../../syntax/cstTraversal";
import type { LowerContext } from "../context";
import { lower, lowerBodyStatement, lowerStatements } from "../lower";
import { captionDisplayCall, isDisplayCall } from "../display/displayCall";
import {
  closeStatement,
  currentStatement,
  inlineChoiceBranches,
  openBody,
  openStatement,
  recordChooseContext,
  recordChoiceBody,
  type BodyShape,
} from "../memo/statementShape";
import { wrapInWeave } from "../weave/blockWrappers";
import {
  chooseOptions,
  holdsOption,
  optionBodyEnd,
} from "../../syntax/alternators";

type ChooseOptions = ReturnType<typeof chooseOptions>;

interface ChooseLoopState {
  depth: number;
  options: ChooseOptions;
  bodyHoldsOption: (body: BodyShape) => boolean;
  weaveContent: ParsedObject[];
  diagnostics: InkDiagnostic[];
  thenClause: SyntaxNode | null;
  currentChoice: Choice | null;
  currentBody: BodyShape | undefined;
  sawChoice: boolean;
}

function appendChoiceNode(
  child: SyntaxNode,
  state: ChooseLoopState,
  ctx: LowerContext,
): void {
  if (!state.sawChoice) markCaption(state.weaveContent);
  state.sawChoice = true;
  state.currentChoice = null;
  state.currentBody = undefined;
  (ctx as MutableCtx).inChoosePreamble = false;
  const block = lower(child as unknown as SparkdownSyntaxNodeRef, ctx);
  if (block?.diagnostics) state.diagnostics.push(...block.diagnostics);
  for (const obj of block?.content ?? []) {
    if (!(obj instanceof Weave)) {
      state.weaveContent.push(obj);
      continue;
    }
    for (const inner of obj.content) {
      if (inner instanceof Choice) {
        inner.indentationDepth = state.depth;
        state.currentChoice = inner;
        if (currentStatement(ctx) && obj.ownDebugMetadata && !inner.ownDebugMetadata) {
          inner.debugMetadata = obj.ownDebugMetadata;
        }
      }
      state.weaveContent.push(inner);
    }
  }
  if (!state.currentChoice) return;
  state.currentBody = openBody(
    ctx,
    child.from,
    child.to,
    optionBodyEnd(state.options, child),
  );
  if (state.currentBody) recordChoiceBody(state.currentChoice, state.currentBody);
}

function lowerChooseChildStatement(
  child: SyntaxNode,
  state: ChooseLoopState,
  ctx: LowerContext,
): void {
  (ctx as MutableCtx).inChoosePreamble = state.currentChoice === null;
  const shape = state.currentBody ? openStatement(ctx, child) : undefined;
  const items: ParsedObject[] = [];
  try {
    const block = lowerBodyStatement(
      child as GrammarSyntaxNode<SparkdownNodeName>,
      ctx,
      shape,
    );
    if (block?.diagnostics) state.diagnostics.push(...block.diagnostics);
    if (!state.sawChoice && holdsOption(state.options, child)) {
      markCaption(state.weaveContent);
      state.sawChoice = true;
    }
    for (const obj of block?.content ?? []) {
      if (!(obj instanceof Weave)) {
        items.push(obj);
        continue;
      }
      const wrapperMetadata = state.currentBody ? obj.ownDebugMetadata : null;
      for (const inner of obj.content as ParsedObject[]) {
        if (wrapperMetadata && !inner.ownDebugMetadata) {
          inner.debugMetadata = wrapperMetadata;
        }
        items.push(inner);
      }
    }
    if (!state.currentChoice) {
      inlineChoiceBranches(
        ctx,
        items,
        state.bodyHoldsOption,
        (obj) => obj instanceof Choice,
        (obj) => obj instanceof Gather,
      );
    }
  } finally {
    if (shape && state.currentBody) {
      closeStatement(ctx, shape, state.currentBody, child, items, 0);
    }
  }
  for (const item of items) {
    if (state.currentChoice) state.currentChoice.innerContent.AddContent(item);
    else state.weaveContent.push(item);
  }
}

function attachChooseGather(
  nodeRef: SparkdownSyntaxNodeRef,
  content: SyntaxNode | null,
  state: ChooseLoopState,
  inPreamble: boolean,
  ctx: LowerContext,
): void {
  const gather = state.thenClause
    ? buildGatherFromThenClause(
        state.thenClause,
        state.depth,
        ctx,
        content?.to ?? nodeRef.to,
      )
    : inPreamble
      ? null
      : new Gather(null, state.depth);
  if (!gather) return;
  gather.endsChooseBlock = !inPreamble;
  const closing = findChildByName(nodeRef.node, "LuauSparkdownChooseBlock_end");
  const lastBody = currentStatement(ctx)?.bodies.at(-1);
  if (closing) {
    gather.endLinesAfterBody =
      ctx.lineNumber(Math.max(closing.from, closing.to - 1)) -
      ctx.lineNumber(
        lastBody ? (ctx.chunkFrom ?? 0) + lastBody.nextStart : nodeRef.from,
      );
  }
  state.weaveContent.push(gather);
}

export function lowerSparkdownChooseBlock(
  nodeRef: SparkdownSyntaxNodeRef,
  ctx: LowerContext,
): CompiledBlock {
  const depth = ((ctx as MutableCtx).chooseDepth ?? 0) + 1;
  (ctx as MutableCtx).chooseDepth = depth;
  const inPreamble = (ctx as MutableCtx).inChoosePreamble === true;
  recordChooseContext(ctx, `${depth}:${inPreamble}`);

  const content = findChildByName(nodeRef.node, "LuauSparkdownChooseBlock_content");
  const options = chooseOptions(nodeRef.node);
  const base = ctx.chunkFrom ?? 0;
  const state: ChooseLoopState = {
    depth,
    options,
    bodyHoldsOption: (body) =>
      holdsOption(options, {
        from: body.headStart + base,
        to: body.nextStart + base,
      }),
    weaveContent: [],
    diagnostics: [],
    thenClause: null,
    currentChoice: null,
    currentBody: undefined,
    sawChoice: false,
  };

  const children: SyntaxNode[] = [];
  for (let child = content?.firstChild ?? null; child; child = child.nextSibling) {
    children.push(child);
  }
  for (let i = 0; i < children.length; i++) {
    const child = children[i]!;
    if (child.name === "LuauSparkdownChooseThenClause") {
      state.thenClause = child;
      state.currentChoice = null;
      state.currentBody = undefined;
      continue;
    }
    if (child.name === "Choice") {
      appendChoiceNode(child, state, ctx);
      continue;
    }
    if (state.currentChoice && state.currentBody && ctx.statementMemo) {
      const carried: ParsedObject[] = [];
      const count = ctx.statementMemo.carry(
        children as GrammarSyntaxNode<SparkdownNodeName>[],
        i,
        (at) =>
          children[at]!.name !== "Choice" &&
          children[at]!.name !== "LuauSparkdownChooseThenClause",
        ctx,
        state.currentBody,
        carried,
      );
      if (count > 0) {
        for (const item of carried) state.currentChoice.innerContent.AddContent(item);
        i += count - 1;
        continue;
      }
    }
    lowerChooseChildStatement(child, state, ctx);
  }

  (ctx as MutableCtx).inChoosePreamble = false;
  attachChooseGather(nodeRef, content, state, inPreamble, ctx);
  (ctx as MutableCtx).chooseDepth = depth - 1;
  (ctx as MutableCtx).inChoosePreamble = inPreamble;

  const weave = new Weave(state.weaveContent, depth);
  weave.isChooseBlock = !inPreamble;
  weave.isPreambleChoose = inPreamble;
  const block = wrapInWeave([weave]);
  if (state.diagnostics.length > 0) block.diagnostics = state.diagnostics;
  return block;
}

interface MutableCtx {
  chooseDepth?: number;
  inChoosePreamble?: boolean;
}

function markCaption(items: ParsedObject[]): void {
  for (let i = items.length - 1; i >= 0; i--) {
    const item = items[i]!;
    if (isDisplayCall(item)) {
      captionDisplayCall(item);
      return;
    }
  }
}

function buildGatherFromThenClause(
  thenClause: SyntaxNode,
  depth: number,
  ctx: LowerContext,
  endStart: number,
): Gather {
  const header = findChildByName(
    thenClause,
    "LuauSparkdownChooseThenClause_begin",
  );
  const label = header
    ? getDescendent("LabelDeclarationName", header)
    : null;
  const identifier = label ? identifierAt(label, ctx) : null;

  const body = findChildByName(
    thenClause,
    "LuauSparkdownChooseThenClause_content",
  );
  const gather = new Gather(identifier, depth);
  const shape = openBody(
    ctx,
    thenClause.from,
    header?.to ?? thenClause.from,
    endStart,
  );
  if (shape) {
    recordChoiceBody(gather, shape);
  }
  const bodyContent = lowerStatements(body, ctx, undefined, shape);
  for (const obj of bodyContent) {
    gather.AddContent(obj);
  }
  return gather;
}
