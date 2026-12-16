import type { LinkedNode, NodeOf, SyntaxNodeLike } from "@impower/textmate-grammar-tree/src/tree/types/SyntaxNodeLike";
import { isExplicitRuleName } from "../../utils/explicitRuleNames";
import { findChildByName } from "../../utils/findChildByName";

export function lineBreakValues<N extends SyntaxNodeLike>(lineBreak: N): NodeOf<N>[] {
  const content = findChildByName(lineBreak as unknown as LinkedNode, "LuauAssignmentLineBreak_content");
  const values: NodeOf<N>[] = [];
  for (let child = content?.firstChild ?? null; child; child = child.nextSibling) {
    if (!isExplicitRuleName(child.name, "LuauCommaLineBreakGap")) values.push(child as NodeOf<N>);
  }
  return values;
}
