import type { LinkedNode, NodeOf, SyntaxNodeLike } from "@impower/textmate-grammar-tree/src/tree/types/SyntaxNodeLike";
import { getDescendent } from "@impower/textmate-grammar-tree/src/tree/utils/getDescendent";
import { loopBodyBlock } from "../lower/utils/loopDoBlock";
import { isTrivia } from "../lower/utils/validateDefineStructure";
import { isLuauDocument, luauReadingReportsAllAt } from "../typecheck/LuauUnitNodes";
import { findChildByName } from "./findChildByName";
import { nodeNameSet } from "./nodeNameSet";
import { enclosingUnclosedIslandEnd } from "./storyIslands";

export const END_BLOCKS: Readonly<Record<string, string>> = {
  LuauFunctionDefinition: "function",
  LuauFunctionTypeDeclaration: "type function",
  LuauIfBlock: "`if` block",
  LuauSparkdownIfBlock: "`if` block",
  LuauSparkdownExplicitIfBlock: "`if` block",
  LuauDoBlock: "`do` block",
  LuauSparkdownDoBlock: "`do` block",
  LuauSparkdownExplicitDoBlock: "`do` block",
};

export const LOOPS: Readonly<Record<string, string>> = {
  LuauWhileLoop: "`while` loop",
  LuauSparkdownWhileLoop: "`while` loop",
  LuauForLoop: "`for` loop",
  LuauSparkdownForLoop: "`for` loop",
  LuauSparkdownExplicitLoop: "`for` loop",
};

export const REPEAT_LOOPS = nodeNameSet(["LuauRepeatLoop", "LuauSparkdownRepeatLoop", "LuauSparkdownExplicitRepeatLoop"]);

export const BOUNDED_BLOCKS = nodeNameSet([
  "LuauSparkdownExplicitDoBlock",
  "LuauSparkdownExplicitIfBlock",
  "LuauSparkdownExplicitLoop",
  "LuauSparkdownExplicitRepeatLoop",
]);

export interface OpenBlock {
  header: SyntaxNodeLike;
  label: string;
  closer: "end" | "until";
  bounded?: boolean;
}

export const MISSING_UNTIL =
  "This `repeat` loop is missing its closing `until`. Without it, the lines below it are read as part of this loop, up to the next `scene`, `branch` or the end of the file.";

export const missingEndMessage = (label: string): string =>
  `This ${label} is missing its closing \`end\` keyword. Without it, the lines below it are read as part of this ${label}, up to the next \`scene\`, \`branch\` or the end of the file.`;

export function asBlock(node: SyntaxNodeLike): OpenBlock | null {
  const kind = END_BLOCKS[node.name];
  if (!kind) return null;
  for (let up = node.parent; up && !END_BLOCKS[up.name]; up = up.parent) {
    const loopKind = LOOPS[up.name];
    if (!loopKind) continue;
    const body = loopBodyBlock(up);
    if (body?.from === node.from && body.name === node.name) {
      const begin = findChildByName(up, `${up.name}_begin`);
      const label = up.name === "LuauSparkdownExplicitLoop" && begin && getDescendent("LuauWhileKeyword", begin)
        ? "`while` loop" : loopKind;
      return { header: up, label, closer: "end", bounded: BOUNDED_BLOCKS.has(up.name) };
    }
    break;
  }
  return { header: node, label: kind, closer: "end", bounded: BOUNDED_BLOCKS.has(node.name) };
}

export function luauReportsOpenBlockAt(
  header: SyntaxNodeLike,
  uri: string | undefined,
  read: (from: number, to: number) => string,
  documentText: (() => string) | undefined,
): boolean {
  if ((uri !== undefined && isLuauDocument(uri)) || luauReadingReportsAllAt(header, read)) return true;
  const text = documentText?.();
  return text !== undefined && enclosingUnclosedIslandEnd(header, text) !== undefined;
}

export const skippable = (node: SyntaxNodeLike): boolean =>
  node.from === node.to || isTrivia(node) || node.name === "ERROR_INCOMPLETE";

const closerOf = <N extends SyntaxNodeLike>(node: N, name: string): NodeOf<N> | null => {
  const endNode = findChildByName(node as unknown as LinkedNode, `${node.name}_end`);
  if (!endNode || endNode.from === endNode.to) return null;
  const keyword = getDescendent(name, endNode);
  return keyword && keyword.to <= endNode.to ? (keyword as NodeOf<N>) : null;
};

export const untilKeywordOf = <N extends SyntaxNodeLike>(repeat: N): NodeOf<N> | null => closerOf(repeat, "LuauUntilKeyword");

export const endKeywordOf = <N extends SyntaxNodeLike>(block: N): NodeOf<N> | null => closerOf(block, "LuauEndKeyword");

export function openChain(root: SyntaxNodeLike): OpenBlock[] {
  const chain: OpenBlock[] = [];
  let node: SyntaxNodeLike | null = root;
  while (node) {
    if (END_BLOCKS[node.name] && !BOUNDED_BLOCKS.has(node.name)) {
      if (findChildByName(node, `${node.name}_end`)) break;
      chain.push(asBlock(node)!);
    } else if (REPEAT_LOOPS.has(node.name) && !BOUNDED_BLOCKS.has(node.name) && !untilKeywordOf(node)) {
      chain.push({ header: node, label: "`repeat` loop", closer: "until" });
    }
    let child: SyntaxNodeLike | null = node.lastChild;
    while (child && skippable(child)) child = child.prevSibling;
    node = child;
  }
  return chain;
}
