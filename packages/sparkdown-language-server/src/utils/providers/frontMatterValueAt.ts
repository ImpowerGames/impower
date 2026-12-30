import { frontMatterValueText, startsFrontMatterComment } from "@impower/sparkdown/src/compiler/syntax";
import { type SparkdownNodeName } from "@impower/sparkdown/src/compiler/types";
import { type GrammarSyntaxNode } from "@impower/textmate-grammar-tree/src/tree/types/GrammarSyntaxNode";
import { getDescendent } from "@impower/textmate-grammar-tree/src/tree/utils/getDescendent";

export interface FrontMatterValueAt {
  field: string;
  from: number;
  to: number;
  spacing: string;
}

const VALUE_BEFORE = /^(?:[ \t]*:[ \t]*|[ \t]*:?\s*[\r\n][ \t]+)(\S*)$/;

export const frontMatterValueAt = (
  leftStack: GrammarSyntaxNode<SparkdownNodeName>[],
  offset: number,
  read: (from: number, to: number) => string,
): FrontMatterValueAt | undefined => {
  const node = leftStack.find((n) => n.name === "FrontMatterField");
  const keyword = node && getDescendent<SparkdownNodeName>("FrontMatterFieldKeyword", node);
  if (!node || !keyword || offset <= keyword.to) {
    return undefined;
  }
  const typed = VALUE_BEFORE.exec(read(keyword.to, offset))?.[1];
  if (typed === undefined || startsFrontMatterComment(typed)) {
    return undefined;
  }
  const from = offset - typed.length;
  const after = frontMatterValueText(read(offset, Math.max(offset, node.to)));
  return {
    field: read(keyword.from, keyword.to).trim().toLowerCase(),
    from,
    to: offset + after.length,
    spacing: read(from - 1, from) === ":" ? " " : "",
  };
};
