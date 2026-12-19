import { getDescendent } from "@impower/textmate-grammar-tree/src/tree/utils/getDescendent";
import { type SyntaxNode } from "@lezer/common";
import { braceBodyParts } from "../../syntax/braceBlocks";
import type { LowerContext } from "../context";
import { sparkleBlockContent, sparkleBlockEntries, sparkleControlBranches, sparkleElementParts, sparklePartNodes } from "./sparkleBlockEntries";
import { joinSparkleContinuations, type SparkleJoins } from "./sparkleContinuations";

export type StructEntryKind = "header" | "other";

export interface StructEntrySpan { from: number; to: number; }

export interface StructEntry {
  kind: StructEntryKind;
  shape: SyntaxNode;
  line: StructEntrySpan;
  children: StructEntry[] | null;
  element?: boolean;
  continuations?: SyntaxNode[];
}

export function readStructBodyEntries(contentNode: SyntaxNode | null, _ctx: LowerContext): StructEntry[] {
  if (!contentNode) return [];
  const joins = joinSparkleContinuations(contentNode);
  const entries: StructEntry[] = [];
  const walk = (node: SyntaxNode) => {
    for (let child = node.firstChild; child; child = child.nextSibling) {
      if (child.name === "LuauSparkleBraceBody") entries.push(...elementEntries(sparkleBlockEntries(child), joins));
      else walk(child);
    }
  };
  walk(contentNode);
  return entries;
}

function elementEntries(nodes: SyntaxNode[], joins: SparkleJoins): StructEntry[] {
  const entries: StructEntry[] = [];
  for (const node of nodes) {
    if (node.name === "LuauSparkleElementContinuation" || joins.joined.has(node.from)) continue;
    if (node.name === "LuauSparkleElement") {
      const parts = sparkleElementParts(node);
      const block = parts.block ?? joins.blocks.get(node.from);
      const content = block ? sparkleBlockContent(block) : null;
      const children = block ? (content ? elementEntries(sparkleBlockEntries(content), joins) : []) : null;
      if (!parts.args) entries.push({
        kind: block ? "header" : "other", shape: node, line: node, element: true,
        children, continuations: joins.continuations.get(node.from)?.flatMap(sparklePartNodes),
      });
      else if (children) entries.push(...children);
    } else {
      for (const branch of sparkleControlBranches(node)) {
        entries.push(...elementEntries(sparkleBlockEntries(branch.content), joins));
      }
    }
  }
  return entries;
}

const braceParts = braceBodyParts;

export function blockOpenBrace(body: SyntaxNode): SyntaxNode | null {
  const { begin } = braceParts(body);
  return begin ? (getDescendent("LuauStructBlockOpen", begin) ?? null) : null;
}

export function blockIsClosed(body: SyntaxNode): boolean {
  const { end } = braceParts(body);
  return (
    !!end && end.to > end.from && !!getDescendent("LuauStructBlockClose", end)
  );
}
