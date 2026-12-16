import type { SyntaxNode } from "@lezer/common";
import type { LinkedNode, NodeOf, SyntaxNodeLike } from "@impower/textmate-grammar-tree/src/tree/types/SyntaxNodeLike";
import { findChildByName } from "./findChildByName";
import { explicitRuleNames } from "./explicitRuleNames";

export const ALTERNATOR_CANDIDATES: ReadonlySet<string> = new Set(
  [
    "LuauConditionalAlternatorBlock",
    "LuauSequentialAlternatorBlock",
    "LuauConditionalAlternatorLineStart",
    "LuauSequentialAlternatorLineStart",
  ].flatMap(explicitRuleNames),
);

const ARMS: ReadonlySet<string> = new Set(
  explicitRuleNames("LuauAlternatorArms"),
);

const HEADS: ReadonlySet<string> = new Set(
  ["LuauAlternatorHead", "LuauAlternatorLineStartHead"].flatMap(explicitRuleNames),
);

export function alternatorArms<N extends SyntaxNodeLike>(node: N): NodeOf<N> | null {
  const content = findChildByName(node as unknown as LinkedNode, `${node.name}_content`);
  for (let child = content?.firstChild ?? null; child; child = child.nextSibling) {
    if (ARMS.has(child.name)) return child as NodeOf<N>;
  }
  return null;
}

export function headSeparator<N extends SyntaxNodeLike>(node: N): NodeOf<N> | null {
  const content = findChildByName(node as unknown as LinkedNode, `${node.name}_content`);
  for (let child = content?.firstChild ?? null; child; child = child.nextSibling) {
    if (!HEADS.has(child.name)) continue;
    const end = findChildByName(child, `${child.name}_end`);
    for (let part = end?.firstChild ?? null; part; part = part.nextSibling) {
      const separator = findChildByName(part, "LuauAlternatorSeparator");
      if (separator) return separator as NodeOf<N>;
    }
  }
  return null;
}

export function alternatorHeadNodes(node: SyntaxNode): SyntaxNode[] {
  const nodes: SyntaxNode[] = [];
  const content = node.getChild(`${node.name}_content`);
  for (let child = content?.firstChild ?? null; child; child = child.nextSibling) {
    if (!HEADS.has(child.name)) continue;
    const head = child.getChild(`${child.name}_content`);
    for (let part = head?.firstChild ?? null; part; part = part.nextSibling) nodes.push(part);
  }
  return nodes;
}

export function opensAlternator(node: SyntaxNodeLike): boolean {
  return !ALTERNATOR_CANDIDATES.has(node.name) || alternatorArms(node) !== null || headSeparator(node) !== null;
}

export const STORY_SETS: ReadonlySet<string> = new Set([
  "LuauSparkdownConditionalAlternatorBlock",
  "LuauSparkdownSingleLineConditionalAlternatorBlock",
]);

const STORY_ARMS: ReadonlySet<string> = new Set([
  "LuauSparkdownSingleLineAlternatorArms",
  "LuauSparkdownAlternatorArmLines",
]);

export const STORY_CONDITIONAL_HEAD = "LuauSparkdownConditionalAlternatorHead";

export function storyAlternatorArms(node: SyntaxNode): SyntaxNode | null {
  if (!STORY_SETS.has(node.name)) return null;
  const content = node.getChild(`${node.name}_content`);
  for (let child = content?.firstChild ?? null; child; child = child.nextSibling) {
    if (STORY_ARMS.has(child.name)) return child;
  }
  return null;
}

export function storyArmsContent(node: SyntaxNode): SyntaxNode | null {
  const arms = storyAlternatorArms(node);
  return arms ? arms.getChild(`${arms.name}_content`) : null;
}

export function isOneLineStorySet(node: SyntaxNode): boolean {
  if (node.name === "LuauSparkdownSingleLineSequentialAlternatorBlock") return true;
  return storyAlternatorArms(node)?.name === "LuauSparkdownSingleLineAlternatorArms";
}

export function candidateOfWord(keyword: SyntaxNode): SyntaxNode | null {
  let begin: SyntaxNode | null = keyword.parent;
  while (begin && /_begin_c\d+$/.test(begin.name)) begin = begin.parent;
  const rule = begin?.name.endsWith("_begin") ? begin.parent : null;
  return rule && ALTERNATOR_CANDIDATES.has(rule.name) ? rule : null;
}

export function namesValue(keyword: SyntaxNode): boolean {
  const candidate = candidateOfWord(keyword);
  return !!candidate && !opensAlternator(candidate);
}
