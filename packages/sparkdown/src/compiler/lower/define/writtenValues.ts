import type { SyntaxNode } from "@lezer/common";
import { setStructField } from "../../../program/StructDefinition";
import { assignmentValues, propertyNameNode } from "../../syntax/declarations";
import { defineMemberContent } from "../../syntax/defineSyntax";
import type { WrittenValues } from "../../types/definitionTypes";
import type { LowerContext } from "../context";

export function writtenValuesIn(
  define: SyntaxNode,
  type: string,
  name: string,
  valueOf: (property: SyntaxNode, key: SyntaxNode) => unknown,
  ctx: LowerContext,
): WrittenValues {
  const values: WrittenValues["values"] = {};
  for (let member = defineMemberContent(define)?.firstChild ?? null; member; member = member.nextSibling) {
    if (member.name !== "LuauPropertyDefinition") continue;
    const key = propertyNameNode(member);
    const assigned = assignmentValues(member);
    const [first, last] = [assigned[0], assigned.at(-1)];
    if (!key || !first || !last) continue;
    const property = ctx.read(key.from, key.to).trim();
    if (!Object.hasOwn(values, property)) setStructField(values, property, {});
    setStructField(values[property]!, ctx.read(first.from, last.to), valueOf(member, key));
  }
  return { type, name, values };
}
