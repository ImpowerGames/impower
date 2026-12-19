import type { GrammarSyntaxNode } from "@impower/textmate-grammar-tree/src/tree/types/GrammarSyntaxNode";
import { getDescendent } from "@impower/textmate-grammar-tree/src/tree/utils/getDescendent";
import type { SyntaxNode } from "@lezer/common";
import { ErrorType } from "../../../inkjs/compiler/Parser/ErrorType";
import { ParsedObject } from "../../../inkjs/compiler/Parser/ParsedHierarchy/Object";
import { Weave } from "../../../inkjs/compiler/Parser/ParsedHierarchy/Weave";
import { Wrap } from "../../../inkjs/compiler/Parser/ParsedHierarchy/Wrap";
import { ControlCommand as RuntimeControlCommand } from "../../../runtime/ControlCommand";
import { loopBodyBlock } from "../../syntax/luauTreeHelpers";
import { nodeNameSet } from "../../syntax/ruleNames";
import { isStoryHeaderOnlyLoop } from "../../syntax/storyBlocks";
import type { SparkdownNodeName } from "../../types/documentTypes";
import type { LowerContext } from "../context";
import type { CompiledBlock } from "../types";
import { buildDebugMetadata } from "./debugMetadata";

export { loopBodyBlock };

export function wrapInScope(body: ParsedObject[]): ParsedObject[] {
  return [
    new Wrap(RuntimeControlCommand.BeginScope()),
    ...body,
    new Wrap(RuntimeControlCommand.EndScope()),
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

export function findLoopDoBlock(
  loop: SyntaxNode,
  ctx: LowerContext,
): GrammarSyntaxNode<SparkdownNodeName> | undefined {
  const node = loop as GrammarSyntaxNode<SparkdownNodeName>;
  const doBlock = loopBodyBlock(loop);
  if (doBlock) return doBlock as GrammarSyntaxNode<SparkdownNodeName>;
  if (isStoryHeaderOnlyLoop(loop)) return undefined;
  if (LUAU_LOOPS.has(loop.name)) return undefined;
  const keyword =
    getDescendent(["LuauWhileKeyword", "LuauForKeyword"], node) ?? node;
  const name = ctx.read(keyword.from, keyword.to);
  ctx.diagnostics?.push({
    message: `Expected \`do\` after the \`${name}\` loop's condition. Write \`${name} ... do\`, the body, then \`end\`.`,
    severity: ErrorType.Error,
    source: {
      fileName: null,
      filePath: ctx.filePath ?? null,
      startLineNumber: ctx.lineNumber(keyword.from) + 1,
      endLineNumber: ctx.lineNumber(keyword.to) + 1,
      startCharacterNumber: ctx.characterNumber(keyword.from) + 1,
      endCharacterNumber: ctx.characterNumber(keyword.to) + 1,
    },
  });
  return undefined;
}
