import type { SyntaxNodeLike } from "@impower/textmate-grammar-tree/src/tree/types/SyntaxNodeLike";
import { withoutFrontMatterComment } from "./codeComments";

export const goesOnPastComment = (value: SyntaxNodeLike): boolean => value.parent?.name.startsWith("FrontMatterStringRest") ?? false;

export function startsFrontMatterField(text: string): boolean {
  const colon = text.indexOf(":");
  const keyword = text.slice(0, colon);
  return colon > 0 && !keyword.includes("=") && withoutFrontMatterComment(keyword) === keyword;
}
