import { setStructField } from "../../program/StructDefinition";
import type { DefinitionValues, OwnValues, WrittenValues } from "../types/definitionTypes";

const onlyClears = (written: OwnValues): boolean => {
  if (typeof written === "boolean") return !written;
  const inner = Object.values(written);
  return inner.length > 0 && inner.every(onlyClears);
};

const holdsNothing = (values: OwnValues): boolean => values !== true && Object.values(values || {}).every(holdsNothing);

function withField(values: OwnValues, key: string, value: OwnValues): OwnValues {
  const fields: OwnValues = { ...(values as object) };
  if (value === false) delete fields[key];
  else setStructField(fields, key, value);
  return fields;
}

const fieldOf = (values: OwnValues, key: string): OwnValues =>
  typeof values === "object" && Object.hasOwn(values, key) ? values[key]! : false;

function cleared(before: OwnValues, written: OwnValues): OwnValues {
  if (written === false) return false;
  if (typeof before === "boolean" || written === true) return before;
  let left = before as OwnValues;
  for (const [key, inner] of Object.entries(written)) {
    const held = fieldOf(left, key);
    const kept = cleared(held, inner);
    if (kept !== held) left = withField(left, key, kept);
  }
  return left;
}

function added(before: OwnValues, written: OwnValues): OwnValues {
  if (written === false) return before;
  if (written === true || before === true) return true;
  let values = (before || {}) as OwnValues;
  for (const [key, inner] of Object.entries(written)) values = withField(values, key, added(fieldOf(values, key), inner));
  return values;
}

function joined(before: OwnValues, written: OwnValues, clears: boolean): OwnValues {
  if (written === false) return before;
  if (written === true || before === true) return true;
  let values = before as OwnValues;
  for (const [property, value] of Object.entries(written)) {
    const held = fieldOf(values, property);
    const kept = clears ? cleared(held, value) : held;
    const left = kept !== held && holdsNothing(kept) ? false : kept;
    values = withField(values, property, onlyClears(value) ? left : added(left, value));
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
