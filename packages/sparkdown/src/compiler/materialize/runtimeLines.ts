import { KIND_DEFAULTS } from "../syntax/amendSyntax";
import { ContextVariable, getContextEntry, setContextEntry, type VariableLiterals } from "../syntax/contextEntries";
import { isStructMap } from "../syntax/inheritDefaults";
import type { WrittenValue, WrittenValues } from "../types/definitionTypes";

type Tables = { [type: string]: { [name: string]: any } };

const MERGED = "  -- over the values it already had";

interface Write extends WrittenValue {
  unknown: boolean;
}

const isUnknown = (value: unknown, literals: VariableLiterals): boolean =>
  value instanceof ContextVariable
    ? literals.get(value.name) == null
    : value !== null && typeof value === "object" && Object.values(value).some((field) => isUnknown(field, literals));

function writesByTarget(written: readonly WrittenValues[], literals: VariableLiterals): Map<string, Write[]> {
  const byTarget = new Map<string, Write[]>();
  const inOrder = [...written.filter(({ mode }) => !mode), ...written.filter(({ mode }) => mode)];
  for (const { type, name, mode, values } of inOrder) {
    const key = `${type}/${name}`;
    const before = mode === "replace" ? [] : (byTarget.get(key) ?? []);
    const writes = values.map((entry) => ({ ...entry, unknown: entry.runtime === true || isUnknown(entry.value, literals) }));
    byTarget.set(key, [...before, ...writes]);
  }
  return byTarget;
}

function lastWrites(writes: readonly Write[], builtin: (key: string) => unknown): Map<string, Write & { merged: boolean }> {
  const last = new Map<string, Write & { merged: boolean }>();
  for (const write of writes) {
    const before = last.get(write.key);
    if (write.written === "nil") {
      if (before) before.unknown = true;
      continue;
    }
    const merged = write.table === true && (before ? before.table === true : isStructMap(builtin(write.key)));
    last.set(write.key, { ...write, merged, unknown: write.unknown || (merged && before?.unknown === true) });
  }
  return last;
}

export function runtimeLines(
  written: readonly WrittenValues[],
  literals: VariableLiterals,
  context: Tables,
  builtins: Tables | undefined,
): Tables | undefined {
  const byTarget = writesByTarget(written, literals);
  const types = new Set(written.flatMap(({ type, name }) => (byTarget.get(`${type}/${name}`)!.some(({ unknown }) => unknown) ? [type] : [])));
  const found: Tables = {};
  for (const type of types) {
    for (const name of Object.keys(context[type] ?? {})) {
      const chain = new Set([name]);
      for (let parent = name; type !== "style" && (parent = getContextEntry(context, type, parent)?.$extends) && !chain.has(parent); ) chain.add(parent);
      const writes = [...new Set([...chain, KIND_DEFAULTS])].reverse().flatMap((link) => byTarget.get(`${type}/${link}`) ?? []);
      const builtin = (key: string) =>
        getContextEntry(builtins, type, name)?.[key] ?? getContextEntry(builtins, type, KIND_DEFAULTS)?.[key];
      const lines = [...lastWrites(writes, builtin)].flatMap(([key, { unknown, line, merged }]) =>
        unknown ? [[key, `${line}${merged ? MERGED : ""}`]] : [],
      );
      if (lines.length > 0) setContextEntry(found, type, name, Object.fromEntries(lines));
    }
  }
  return Object.keys(found).length > 0 ? found : undefined;
}
