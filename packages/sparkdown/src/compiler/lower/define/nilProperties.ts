import type { DebugMetadata } from "../../diagnostics/DebugMetadata";
import type { Expression } from "../../../inkjs/compiler/Parser/ParsedHierarchy/Expression/Expression";
import { NullExpression } from "../../../inkjs/compiler/Parser/ParsedHierarchy/Expression/NullExpression";
import {
  ObjectExpression,
  ObjectExpressionEntry,
  type ObjectExpressionKey,
} from "../../../inkjs/compiler/Parser/ParsedHierarchy/Expression/ObjectExpression";
import { StringExpression } from "../../../inkjs/compiler/Parser/ParsedHierarchy/Expression/StringExpression";
import type { DefineKeyword } from "../../types/definitionTypes";
import { contextValueToExpression, type DefineProperty, isMapTable } from "./defineScalars";

export const nilRefusal = (keyword: DefineKeyword): string =>
  `\`nil\` does not clear a property here. Leave the property out, so that it ${keyword === "override" ? "keeps the value it has" : "has the value it inherits"}.`;

type RefuseNil = (range: DebugMetadata | null, property?: DefineProperty) => void;

const isFields = (expr: Expression): expr is ObjectExpression => expr instanceof ObjectExpression && isMapTable(expr);

const rangeOfValue = (expr: Expression): DebugMetadata | null => expr.valueRange ?? expr.ownDebugMetadata;

const staticKey = (key: ObjectExpressionKey): ObjectExpressionKey | null => {
  if (typeof key === "string" || typeof key === "number") return key;
  return key instanceof StringExpression && key.isSingleString ? contextValueToExpression(key.toString()) : null;
};

function withoutNil(table: ObjectExpression, refuse: RefuseNil): ObjectExpression {
  let isChanged = false;
  const entries = table.entries.flatMap((entry) => {
    const { key, value } = entry;
    if (value instanceof NullExpression) {
      isChanged = true;
      refuse(rangeOfValue(value));
      return [];
    }
    const kept = isFields(value) ? withoutNil(value, refuse) : value;
    isChanged ||= kept !== value;
    return [kept === value ? entry : new ObjectExpressionEntry(key, kept)];
  });
  if (!isChanged) return table;
  const copy = new ObjectExpression(entries, table.spreadsLast);
  const range = rangeOfValue(table);
  if (range) copy.valueRange = range;
  return copy;
}

export const withoutNilProperties = (properties: readonly DefineProperty[], refuse: RefuseNil): DefineProperty[] =>
  properties.flatMap((property) => {
    if (property.expr instanceof NullExpression) {
      refuse(null, property);
      return [];
    }
    return [isFields(property.expr) ? { ...property, expr: withoutNil(property.expr, refuse) } : property];
  });

export function clearedEntries(entries: readonly ObjectExpressionEntry[]): ObjectExpressionEntry[] {
  return entries.flatMap(({ key, value }) => {
    if (value instanceof NullExpression) return [new ObjectExpressionEntry(key, contextValueToExpression(true))];
    const inner = isFields(value) ? clearedEntries(value.entries) : [];
    const name = inner.length > 0 ? staticKey(key) : null;
    return name === null ? [] : [new ObjectExpressionEntry(name, new ObjectExpression(inner))];
  });
}
