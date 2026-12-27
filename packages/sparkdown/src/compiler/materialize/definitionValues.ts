import { setStructField } from "../../program/StructDefinition";
import type { DefinitionValues, OwnValues, WrittenValues } from "../types/definitionTypes";

function joined(before: OwnValues, written: OwnValues, clears: boolean): OwnValues {
  if (written === false) return clears ? false : before;
  if (written === true || before === true) return true;
  const values: OwnValues = { ...(before || {}) };
  for (const [key, value] of Object.entries(written)) {
    const held = Object.hasOwn(values, key) ? values[key]! : false;
    setStructField(values, key, joined(held, value, clears));
  }
  return values;
}

export function definitionValuesByTarget(written: readonly WrittenValues[]): Map<string, DefinitionValues> {
  const found = new Map<string, DefinitionValues>();
  const inOrder = [...written.filter(({ mode }) => !mode), ...written.filter(({ mode }) => mode)];
  for (const { type, name, mode, own } of inOrder) {
    if (own === undefined) continue;
    const key = `${type}/${name}`;
    const { given, kept } = found.get(key) ?? { given: {}, kept: {} };
    found.set(key, {
      given: joined(given, own, false),
      kept: joined(mode === "replace" ? {} : kept, own, mode === "override"),
    });
  }
  return found;
}
