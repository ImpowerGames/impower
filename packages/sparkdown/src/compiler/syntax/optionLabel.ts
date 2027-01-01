import type { NodeOf, SyntaxNodeLike } from "@impower/textmate-grammar-tree/src/tree/types/SyntaxNodeLike";
import { findChildByName } from "./cstTraversal";
import { nodeNameSet } from "./ruleNames";

const CHOICE_CONTENT = "Choice_content";
const LABEL_LINE = "ChoiceLabelLine";
const BLANKS = nodeNameSet(["Newline", "Whitespace", "ExtraWhitespace", "OptionalWhitespace", "RequiredWhitespace"]);

export function optionLabelLine<N extends SyntaxNodeLike>(option: N): NodeOf<N> | null {
  const content = findChildByName(option, CHOICE_CONTENT);
  return content && (findChildByName(content, LABEL_LINE) as NodeOf<N> | null);
}

export function holdsLineUnderLabel(labelLine: SyntaxNodeLike): boolean {
  for (let next = labelLine.nextSibling; next; next = next.nextSibling) {
    if (!BLANKS.has(next.name)) return true;
  }
  return false;
}
