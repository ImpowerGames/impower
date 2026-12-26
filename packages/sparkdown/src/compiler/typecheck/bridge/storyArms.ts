import type { SyntaxNode } from "@lezer/common";
import type { SyntaxNodeLike } from "@impower/textmate-grammar-tree/src/tree/types/SyntaxNodeLike";
import { alwaysRunsArm, armsContentOf } from "../../syntax/alternators";
import { LUAU_STATEMENTS, STORY_ALTERNATORS } from "./LuauUnitNodes";
import type { LuauTokenizer } from "./LuauTokenizer";

interface StoryArm {
  bar: SyntaxNode;
  nodes: SyntaxNode[];
}

function storyArmsOf(alternator: SyntaxNode): StoryArm[] {
  const arms: StoryArm[] = [];
  for (let child = armsContentOf(alternator)?.firstChild ?? null; child; child = child.nextSibling) {
    if (child.name === "LuauAlternatorSeparator") arms.push({ bar: child, nodes: [] });
    else arms[arms.length - 1]?.nodes.push(child);
  }
  return arms;
}

export function holdsArmStatements(alternator: SyntaxNode): boolean {
  for (let child = armsContentOf(alternator)?.firstChild ?? null; child; child = child.nextSibling) {
    if (LUAU_STATEMENTS.has(child.name) || (STORY_ALTERNATORS.has(child.name) && holdsArmStatements(child))) return true;
  }
  return false;
}

export function readArmsAsBranches(tokenizer: LuauTokenizer): (alternator: SyntaxNodeLike) => void {
  return (node) => {
    const alternator = node as SyntaxNode;
    if (!holdsArmStatements(alternator)) return;
    const first = tokenizer.tokens.length;
    const arms = storyArmsOf(alternator);
    const unconditional = alwaysRunsArm(alternator, tokenizer.text) ? arms.length - 1 : -1;
    arms.forEach(({ bar, nodes }, i) => {
      const at = i === 0 ? alternator.from : bar.from;
      if (i === unconditional) tokenizer.synthetic("keyword", i === 0 ? "do" : "else", at);
      else {
        tokenizer.synthetic("keyword", i === 0 ? "if" : "elseif", at);
        tokenizer.synthetic("flowArgument", "", at);
        tokenizer.synthetic("keyword", "then", at);
      }
      for (const child of nodes) tokenizer.read(child);
    });
    tokenizer.synthetic("keyword", "end", alternator.to);
    for (let i = first; i < tokenizer.tokens.length; i++) tokenizer.tokens[i]!.arm = true;
  };
}
