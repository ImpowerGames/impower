import { SPARKDOWN_ONLY } from "@impower/sparkdown/src/compiler/typecheck";
import { type SyntaxNode } from "@lezer/common";

const STORY_BRACES = "LuauInterpolatedStringExpression";

export const isInStoryBraces = (node: SyntaxNode): boolean => {
  for (let at: SyntaxNode | null = node; at; at = at.parent) {
    if (at.name === STORY_BRACES) return true;
    if (SPARKDOWN_ONLY.has(at.name)) return false;
  }
  return false;
};
