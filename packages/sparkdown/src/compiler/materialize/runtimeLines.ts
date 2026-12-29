import { KIND_DEFAULTS } from "../syntax/amendSyntax";
import {
  ContextVariable,
  getContextEntry,
  ResolvedContextValue,
  setContextEntry,
  type VariableLiterals,
} from "../syntax/contextEntries";
import { isStructMap, styleSpelling } from "../syntax/inheritDefaults";
import type { WrittenValue, WrittenValues } from "../types/definitionTypes";

type Tables = { [type: string]: { [name: string]: any } };

const MERGED = "  -- keeps the rest";

interface Write extends WrittenValue {
  unknown: boolean;
  clears: boolean;
  target: string;
  isOverride: boolean;
}

interface LastWrite extends Write {
  merged: boolean;
}

const isUnknown = (value: unknown, literals: VariableLiterals): boolean => {
  if (value instanceof ContextVariable) return literals.get(value.name) == null;
  if (value instanceof ResolvedContextValue) return !value.isRead();
  return value !== null && typeof value === "object" && Object.values(value).some((field) => isUnknown(field, literals));
};

function writesByTarget(written: readonly WrittenValues[], literals: VariableLiterals): Map<string, Write[]> {
  const byTarget = new Map<string, Write[]>();
  const inOrder = [...written.filter(({ mode }) => !mode), ...written.filter(({ mode }) => mode)];
  for (const { type, name, mode, values } of inOrder) {
    const key = `${type}/${name}`;
    const isDefinition = name !== KIND_DEFAULTS;
    const isOverride = mode === "override";
    const cleared = new Set(isDefinition && isOverride ? values.filter(({ nil }) => nil).map((entry) => spellingOf(type, entry.key)) : []);
    const before = mode === "replace" ? [] : (byTarget.get(key) ?? []).filter((entry) => !cleared.has(spellingOf(type, entry.key)));
    const writes = values
      .filter(({ nil }) => !(isDefinition && nil))
      .map((entry) => ({
        ...entry,
        clears: entry.nil === true && isOverride,
        unknown: entry.runtime === true || isUnknown(entry.value, literals),
        target: key,
        isOverride,
      }));
    byTarget.set(key, [...before, ...writes]);
  }
  return byTarget;
}

const spellingOf = (type: string, key: string): string => (type === "style" && styleSpelling(key)) || key;

function keepsRest(write: Write, before: LastWrite | undefined, builtin: (key: string) => unknown): boolean {
  if (write.table === true) return before ? before.table === true || before.unknown : isStructMap(builtin(write.key));
  const isNamedTable = write.unknown && write.value instanceof ContextVariable;
  return write.isOverride && isNamedTable && before?.target === write.target && (before.table === true || before.merged);
}

function lastWrites(type: string, writes: readonly Write[], builtin: (key: string) => unknown): Map<string, LastWrite> {
  const last = new Map<string, LastWrite>();
  for (const write of writes) {
    const spelling = spellingOf(type, write.key);
    const before = last.get(spelling);
    if (write.clears) {
      last.delete(spelling);
      continue;
    }
    if (write.nil) {
      if (before) before.unknown = true;
      continue;
    }
    const merged = keepsRest(write, before, builtin);
    last.set(spelling, { ...write, merged, unknown: write.unknown || (merged && before?.unknown === true) });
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
      const shown = Object.keys(context[type]![name]);
      const lines = [...lastWrites(type, writes, builtin)].flatMap(([spelling, { key, unknown, line, merged }]) =>
        unknown ? [[shown.find((other) => spellingOf(type, other) === spelling) ?? key, `${line}${merged ? MERGED : ""}`]] : [],
      );
      if (lines.length > 0) setContextEntry(found, type, name, Object.fromEntries(lines));
    }
  }
  return Object.keys(found).length > 0 ? found : undefined;
}
