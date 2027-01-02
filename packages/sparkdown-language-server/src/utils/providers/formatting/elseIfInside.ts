import { SparkdownNodeName } from "@impower/sparkdown/src/compiler/types";
import { type SyntaxNode } from "@lezer/common";
import { WHITESPACE_NODES } from "./nodeReads";

const IF_BLOCK_OF_ELSE: Partial<Record<SparkdownNodeName, SparkdownNodeName>> = {
  LuauSparkdownElseBlock: "LuauSparkdownIfBlock",
  LuauElseBlock: "LuauIfBlock",
};

export const isElseBlock = (name: string): boolean => name in IF_BLOCK_OF_ELSE;

export function elseIfInside(
  elseName: string,
  content: SyntaxNode | null | undefined,
): SyntaxNode | undefined {
  const ifName = IF_BLOCK_OF_ELSE[elseName as SparkdownNodeName];
  if (!ifName) return undefined;
  let ifBlock: SyntaxNode | undefined;
  for (let child = content?.firstChild; child; child = child.nextSibling) {
    if (WHITESPACE_NODES.has(child.name)) continue;
    if (child.name !== ifName || ifBlock) return undefined;
    ifBlock = child;
  }
  return ifBlock;
}
