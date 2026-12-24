import { setStructField } from "../../../program/StructDefinition";
import type { SyntaxNodeLike } from "@impower/textmate-grammar-tree/src/tree/types/SyntaxNodeLike";
import { assignmentValues } from "../../syntax/declarations";
import type { WrittenValues } from "../../types/definitionTypes";
import type { LowerContext } from "../context";
import type { SourceSpan } from "./structSource";

export interface WrittenValue {
  key: SourceSpan;
  assigned: SourceSpan;
  value: unknown;
}

export function assignedSpan(property: SyntaxNodeLike): SourceSpan | undefined {
  const values = assignmentValues(property);
  const [first, last] = [values[0], values.at(-1)];
  return first && last && { from: first.from, to: last.to };
}

export function writtenValuesOf(
  type: string,
  name: string,
  written: readonly WrittenValue[],
  ctx: LowerContext,
): WrittenValues {
  const values: WrittenValues["values"] = {};
  for (const { key, assigned, value } of written) {
    const property = ctx.read(key.from, key.to).trim();
    if (!Object.hasOwn(values, property)) setStructField(values, property, {});
    setStructField(values[property]!, ctx.read(assigned.from, assigned.to), value);
  }
  return { type, name, values };
}
