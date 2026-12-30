import type { GrammarSyntaxNode } from "@impower/textmate-grammar-tree/src/tree/types/GrammarSyntaxNode";
import { getDescendent } from "@impower/textmate-grammar-tree/src/tree/utils/getDescendent";
import type { SyntaxNode } from "@lezer/common";
import { ErrorType } from "../../../inkjs/compiler/Parser/ErrorType";
import { ParsedObject } from "../../../inkjs/compiler/Parser/ParsedHierarchy/Object";
import { Weave } from "../../../inkjs/compiler/Parser/ParsedHierarchy/Weave";
import { Wrap } from "../../../inkjs/compiler/Parser/ParsedHierarchy/Wrap";
import { loopBodyBlock } from "../../syntax/luauTreeHelpers";
import { nodeNameSet } from "../../syntax/ruleNames";
import { isStoryHeaderOnlyLoop } from "../../syntax/storyBlocks";
import type { SparkdownNodeName } from "../../types/documentTypes";
import type { LowerContext } from "../context";
import type { CompiledBlock } from "../types";
import { buildDebugMetadata, makeSource } from "./debugMetadata";

export function wrapInScope(body: ParsedObject[]): ParsedObject[] {
  return [
    new Wrap({ kind: "beginScope" }),
    ...body,
    new Wrap({ kind: "endScope" }),
  ];
}

export function nextPassScope(): ParsedObject[] {
  return [
    new Wrap({ kind: "endScope" }),
    new Wrap({ kind: "beginScope" }),
  ];
}

export function wrapInWeave(
  content: ParsedObject[],
  range?: { from: number; to: number },
  ctx?: LowerContext,
): CompiledBlock {
  if (content.length === 0) {
    return {};
  }
  const weave = new Weave(content);
  if (range && ctx) {
    weave.debugMetadata = buildDebugMetadata(range.from, range.to, ctx);
  }
  return { content: [weave] };
}

export function forwardBlockDiagnostics(
  block: CompiledBlock | undefined,
  ctx: LowerContext,
): void {
  if (block?.diagnostics?.length) {
    ctx.diagnostics?.push(...block.diagnostics);
  }
}

export function unwrapBlockContent(
  block: CompiledBlock | undefined,
): ParsedObject[] {
  const out: ParsedObject[] = [];
  for (const obj of block?.content ?? []) {
    if (obj instanceof Weave) {
      const range = obj.ownDebugMetadata;
      for (const inner of obj.content) {
        if (range && !inner.ownDebugMetadata) {
          inner.debugMetadata = range;
        }
        out.push(inner);
      }
    } else {
      out.push(obj);
    }
  }
  return out;
}

const LUAU_LOOPS = nodeNameSet(["LuauWhileLoop", "LuauForLoop"]);

export const isReportedByReading = (loop: SyntaxNode): boolean => isStoryHeaderOnlyLoop(loop) || LUAU_LOOPS.has(loop.name);

export function findLoopDoBlock(
  loop: SyntaxNode,
  ctx: LowerContext,
): GrammarSyntaxNode<SparkdownNodeName> | undefined {
  const node = loop as GrammarSyntaxNode<SparkdownNodeName>;
  const doBlock = loopBodyBlock(loop);
  if (doBlock) return doBlock as GrammarSyntaxNode<SparkdownNodeName>;
  if (isReportedByReading(loop)) return undefined;
  const keyword =
    getDescendent(["LuauWhileKeyword", "LuauForKeyword"], node) ?? node;
  const name = ctx.read(keyword.from, keyword.to);
  ctx.diagnostics?.push({
    message: `Expected \`do\` after the \`${name}\` loop's condition. Write \`${name} ... do\`, the body, then \`end\`.`,
    severity: ErrorType.Error,
    source: makeSource(keyword.from, keyword.to, ctx),
  });
  return undefined;
}
