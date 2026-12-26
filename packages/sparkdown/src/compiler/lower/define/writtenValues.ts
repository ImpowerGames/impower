import type { SyntaxNodeLike } from "@impower/textmate-grammar-tree/src/tree/types/SyntaxNodeLike";
import { assignmentValues } from "../../syntax/declarations";
import type { LowerContext } from "../context";

export function assignedText(property: SyntaxNodeLike, ctx: LowerContext): string | undefined {
  const values = assignmentValues(property);
  const [first, last] = [values[0], values.at(-1)];
  return first && last && ctx.read(first.from, last.to);
}
