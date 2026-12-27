import { getDescendent } from "@impower/textmate-grammar-tree/src/tree/utils/getDescendent";
import type { Expression } from "../../../inkjs/compiler/Parser/ParsedHierarchy/Expression/Expression";
import { NullExpression } from "../../../inkjs/compiler/Parser/ParsedHierarchy/Expression/NullExpression";
import {
  ObjectExpression,
  ObjectExpressionEntry,
  type ObjectExpressionKey,
} from "../../../inkjs/compiler/Parser/ParsedHierarchy/Expression/ObjectExpression";
import { StringExpression } from "../../../inkjs/compiler/Parser/ParsedHierarchy/Expression/StringExpression";
import { setStructField } from "../../../program/StructDefinition";
import { findChildByName } from "../../syntax/cstTraversal";
import type { ClearedKeys, OwnValues } from "../../types/definitionTypes";
import { contextValueToExpression, type DefineProperty, isMapTable } from "./defineScalars";

const isFields = (expr: Expression): expr is ObjectExpression => expr instanceof ObjectExpression && isMapTable(expr);

const keyText = (key: ObjectExpressionKey): string | null => {
  if (typeof key === "string" || typeof key === "number") return String(key);
  return key instanceof StringExpression && key.isSingleString ? key.toString() : null;
};

function withoutNil(table: ObjectExpression): ObjectExpression {
  let isChanged = false;
  const entries = table.entries.flatMap((entry) => {
    const { key, value } = entry;
    if (value instanceof NullExpression) {
      isChanged = true;
      return [];
    }
    const kept = isFields(value) ? withoutNil(value) : value;
    isChanged ||= kept !== value;
    return [kept === value ? entry : new ObjectExpressionEntry(key, kept)];
  });
  if (!isChanged) return table;
  const copy = new ObjectExpression(entries, table.spreadsLast);
  const valueRange = table.valueRange ?? table.ownDebugMetadata;
  if (valueRange) copy.valueRange = valueRange;
  return copy;
}

const onlyClears = (expr: Expression): boolean =>
  expr instanceof NullExpression || (isFields(expr) && expr.entries.length > 0 && expr.entries.every(({ value }) => onlyClears(value)));

const isDeclared = ({ node }: DefineProperty): boolean => {
  const begin = findChildByName(node, "LuauPropertyDefinition_begin");
  return !!begin && !!getDescendent("LuauDeclareModifier", begin);
};

const isEmptyDeclared = (property: DefineProperty): boolean =>
  isFields(property.expr) && onlyClears(property.expr) && isDeclared(property);

export const withoutNilProperties = (properties: readonly DefineProperty[]): DefineProperty[] =>
  properties.flatMap((property) => {
    if (property.expr instanceof NullExpression || (onlyClears(property.expr) && !isDeclared(property))) return [];
    return [isFields(property.expr) ? { ...property, expr: withoutNil(property.expr) } : property];
  });

export function clearedEntries(entries: readonly ObjectExpressionEntry[]): ObjectExpressionEntry[] {
  return entries.flatMap(({ key, value }) => {
    if (value instanceof NullExpression) return [new ObjectExpressionEntry(key, contextValueToExpression(true))];
    const inner = isFields(value) ? clearedEntries(value.entries) : [];
    const name = inner.length > 0 ? keyText(key) : null;
    return name === null ? [] : [new ObjectExpressionEntry(typeof key === "object" ? contextValueToExpression(name) : key, new ObjectExpression(inner))];
  });
}

export function clearedKeys(entries: readonly ObjectExpressionEntry[]): ClearedKeys {
  const cleared: ClearedKeys = {};
  for (const { key, value } of entries) {
    const name = keyText(key);
    if (name === null) continue;
    if (value instanceof NullExpression) setStructField(cleared, name, true);
    else if (isFields(value)) {
      const inner = clearedKeys(value.entries);
      if (Object.keys(inner).length > 0) setStructField(cleared, name, inner);
    }
  }
  return cleared;
}

function ownValue(expr: Expression): OwnValues {
  if (expr instanceof NullExpression) return false;
  if (!isFields(expr)) return true;
  const fields: OwnValues = {};
  for (const { key, value } of expr.entries) {
    const name = keyText(key);
    if (name === null) return true;
    setStructField(fields, name, ownValue(value));
  }
  return fields;
}

export function ownValuesOf(properties: readonly DefineProperty[], methods: readonly { name: string }[]): OwnValues {
  if (properties.some(({ key }) => key)) return true;
  const own: OwnValues = {};
  for (const property of properties) setStructField(own, property.name, isEmptyDeclared(property) ? {} : ownValue(property.expr));
  for (const { name } of methods) setStructField(own, name, true);
  return own;
}
