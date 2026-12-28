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
import { statementSource } from "../weave/debugMetadata";
import { labelBetweenOptionsMessage } from "../../diagnostics/compilerDiagnostics";
import { ErrorType } from "../../../inkjs/compiler/Parser/ErrorType";
import {
  chooseOptions,
  holdsOption,
  labelsBeforeNextBlockOption,
  optionBodyEnd,
} from "../../syntax/alternators";

type ChooseOptions = ReturnType<typeof chooseOptions>;

interface ChooseLoopState {
  depth: number;
  options: ChooseOptions;
  spanHoldsOption: (span: { from: number; to: number }) => boolean;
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
  ctx.inChoosePreamble = false;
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
    optionBodyEnd(child),
  );
  if (state.currentBody) recordChoiceBody(state.currentChoice, state.currentBody);
}

function lowerChooseChildStatement(
  child: SyntaxNode,
  state: ChooseLoopState,
  ctx: LowerContext,
): void {
  ctx.inChoosePreamble = state.currentChoice === null;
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
        state.spanHoldsOption,
        (obj) => obj instanceof Choice,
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

function indentOf(node: SyntaxNode, ctx: LowerContext): string | null {
  const text = ctx.read(node.from, node.to);
  const at = node.from + text.length - text.trimStart().length;
  const before = ctx.read(at - ctx.characterNumber(at), at);
  return before.trim() ? null : before;
}

function standsAtOptionLevel(
  label: SyntaxNode,
  levelIndent: string | null,
  ctx: LowerContext,
): boolean {
  const indent = indentOf(label, ctx);
  // value-level: the label's isolated indent begins the options'; one that mixes tabs and spaces otherwise can't be compared and is let pass
  return indent !== null && !!levelIndent?.startsWith(indent);
}

function reportLabelsBetweenOptions(
  options: ChooseOptions,
  ctx: LowerContext,
): InkDiagnostic[] {
  return options
    .flatMap((option) => {
      const found = labelsBeforeNextBlockOption(option);
      if (!found || found.labels.length === 0) return [];
      const levelIndent = indentOf(option, ctx) ?? indentOf(found.next, ctx);
      return found.labels.filter((label) => standsAtOptionLevel(label, levelIndent, ctx));
    })
    .map((label) => {
      const name = getDescendent("LabelDeclarationName", label);
      return {
        message: labelBetweenOptionsMessage(name ? ctx.read(name.from, name.to) : ""),
        severity: ErrorType.Error,
        source: statementSource(label, ctx),
      };
    });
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
  const depth = (ctx.chooseDepth ?? 0) + 1;
  ctx.chooseDepth = depth;
  const inPreamble = ctx.inChoosePreamble === true;
  recordChooseContext(ctx, `${depth}:${inPreamble}`);

  const content = findChildByName(nodeRef.node, "LuauSparkdownChooseBlock_content");
  const options = chooseOptions(nodeRef.node);
  const base = ctx.chunkFrom ?? 0;
  const state: ChooseLoopState = {
    depth,
    options,
    spanHoldsOption: ({ from, to }) =>
      holdsOption(options, { from: from + base, to: to + base }),
    weaveContent: [],
    diagnostics: inPreamble ? [] : reportLabelsBetweenOptions(options, ctx),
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
    if (state.currentChoice && holdsOption(state.options, child)) {
      state.currentChoice = null;
      state.currentBody = undefined;
    }
    if (state.currentChoice && state.currentBody && ctx.statementMemo) {
      const carried: ParsedObject[] = [];
      const count = ctx.statementMemo.carry(
        children as GrammarSyntaxNode<SparkdownNodeName>[],
        i,
        (at) =>
          children[at]!.name !== "Choice" &&
          children[at]!.name !== "LuauSparkdownChooseThenClause" &&
          !holdsOption(state.options, children[at]!),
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

  ctx.inChoosePreamble = false;
  attachChooseGather(nodeRef, content, state, inPreamble, ctx);
  ctx.chooseDepth = depth - 1;
  ctx.inChoosePreamble = inPreamble;

  const weave = new Weave(state.weaveContent, depth);
  weave.isChooseBlock = !inPreamble;
  weave.isPreambleChoose = inPreamble;
  const block = wrapInWeave([weave]);
  if (state.diagnostics.length > 0) block.diagnostics = state.diagnostics;
  return block;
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
