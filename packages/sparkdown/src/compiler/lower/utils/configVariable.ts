import type { Expression } from "../../../inkjs/compiler/Parser/ParsedHierarchy/Expression/Expression";

export class ConfigVariable {
  constructor(readonly expression: Expression) {}
}

const setField = (target: Record<string, unknown>, key: string, value: unknown) =>
  Object.defineProperty(target, key, { value, writable: true, enumerable: true, configurable: true });

export function withoutVariables(value: Record<string, unknown>): Record<string, unknown>;
export function withoutVariables(value: unknown): unknown;
export function withoutVariables(value: unknown): unknown {
  if (Array.isArray(value)) {
    let copy: unknown[] | null = null;
    for (let index = 0; index < value.length; index += 1) {
      const item: unknown = value[index];
      const kept = item instanceof ConfigVariable ? undefined : withoutVariables(item);
      if (copy === null && kept === item) continue;
      copy ??= value.slice(0, index);
      if (kept !== undefined) copy.push(kept);
    }
    return copy ?? value;
  }
  if (!value || typeof value !== "object" || value instanceof ConfigVariable) return value;
  const entries = Object.entries(value as Record<string, unknown>);
  let copy: Record<string, unknown> | null = null;
  for (let index = 0; index < entries.length; index += 1) {
    const [key, item] = entries[index]!;
    const kept = item instanceof ConfigVariable ? undefined : withoutVariables(item);
    if (copy === null && kept === item) continue;
    if (copy === null) {
      copy = {};
      for (const [k, v] of entries.slice(0, index)) setField(copy, k, v);
    }
    if (kept !== undefined) setField(copy, key, kept);
  }
  return copy ?? value;
}

export function onlyVariables(value: Record<string, unknown>): Record<string, unknown> {
  const kept: Record<string, unknown> = {};
  for (const [key, item] of Object.entries(value)) {
    if (item instanceof ConfigVariable || (Array.isArray(item) && withoutVariables(item) !== item)) {
      setField(kept, key, item);
    } else if (item && typeof item === "object" && !Array.isArray(item)) {
      const inner = onlyVariables(item as Record<string, unknown>);
      if (Object.keys(inner).length > 0) setField(kept, key, inner);
    }
  }
  return kept;
}
