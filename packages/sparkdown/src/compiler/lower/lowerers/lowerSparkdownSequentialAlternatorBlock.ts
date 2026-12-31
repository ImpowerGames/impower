import { getDescendents } from "@impower/textmate-grammar-tree/src/tree/utils/getDescendents";
import { ContentList } from "../../../inkjs/compiler/Parser/ParsedHierarchy/ContentList";
import { Sequence } from "../../../inkjs/compiler/Parser/ParsedHierarchy/Sequence/Sequence";
import { SequenceType } from "../../../inkjs/compiler/Parser/ParsedHierarchy/Sequence/SequenceType";
import { findChildByName } from "../../syntax/cstTraversal";
import type { CompiledBlock } from "../types";
import type { SparkdownSyntaxNodeRef } from "../../types/documentTypes";
import type { LowerContext } from "../context";
import {
  lowerReadArms,
  lowerStoryArms,
  readDisplayAlternator,
  reportAlternatorHead,
  reportStoryAlternatorHead,
  type ReadAlternator,
} from "../display/alternators";
import { recordAlternatorSource } from "../memo/statementShape";
import { statementSource } from "../weave/debugMetadata";
import { wrapInWeave } from "../weave/blockWrappers";
import { report } from "../../diagnostics/defineDiagnostics.ts";
import diagnostics from "./lowerSparkdownSequentialAlternatorBlock.diagnostics.ts";

const TYPE_BY_KEYWORD: { [k: string]: SequenceType } = {
  queue: SequenceType.Once,
  cycle: SequenceType.Cycle,
  chain: SequenceType.Stopping,
};

export function lowerSparkdownSequentialAlternatorBlock(
  nodeRef: SparkdownSyntaxNodeRef,
  ctx: LowerContext,
  read: ReadAlternator | undefined = readDisplayAlternator(nodeRef.node, ctx),
): CompiledBlock {
  const prefix = nodeRef.node.name;
  const begin = findChildByName(nodeRef.node, `${prefix}_begin`);
  const keywordNodes = begin
    ? getDescendents("LuauControlKeyword", begin)
    : [];
  const keywords = keywordNodes.map((k) => ctx.read(k.from, k.to).trim());

  let isShuffle = false;
  let mainKeyword = keywords[0] ?? "";
  if (keywords[0] === "shuffle") {
    isShuffle = true;
    mainKeyword = keywords[1] ?? "cycle";
  }

  let seqType = TYPE_BY_KEYWORD[mainKeyword] ?? SequenceType.Once;
  if (isShuffle) seqType |= SequenceType.Shuffle;

  const content = findChildByName(nodeRef.node, `${prefix}_content`);
  if (!read) reportStoryAlternatorHead(nodeRef.node, ctx);
  else if (!read.valued) reportAlternatorHead(read.expr, ctx);
  const arms = read ? lowerReadArms(read, ctx) : lowerStoryArms(content, ctx);

  if (arms.length === 0) {
    const first = keywordNodes[0];
    const last = keywordNodes[keywordNodes.length - 1];
    const at = first && last ? { from: first.from, to: last.to } : nodeRef.node;
    const block = wrapInWeave([]);
    block.diagnostics = [
      ...(block.diagnostics ?? []),
      {
        report: report(diagnostics["alternator-without-arms"], { alternator: keywords.join(" ") || "queue" }),
        source: statementSource(at, ctx),
      },
    ];
    return block;
  }

  const contentLists = arms.map((arm) => new ContentList(arm.body));
  const sequence = new Sequence(contentLists, seqType);
  sequence.valued = !!read?.valued;
  recordAlternatorSource(ctx, sequence, nodeRef.node);
  return wrapInWeave([sequence]);
}
