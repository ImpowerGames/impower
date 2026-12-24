import type { ProgramRoot } from "../../src/program/ProgramRoot";

export interface DerivedParts {
  flows: [number, number][];
  scriptFlows: [string, number[]][];
  declarations: [string, number][];
  definitions: Record<"chunk" | "offset" | "sequence" | "kind" | "parent", number[]>;
}

export const derivedParts = (root: ProgramRoot): DerivedParts => {
  const { parts } = root;
  const symbols = parts.table.extent.symbols;
  const column = (values: ArrayLike<number>): number[] =>
    Array.from({ length: symbols }, (_, symbol) => values[symbol] ?? -1);
  const byScript = <T>(entries: Iterable<[string, T]>): [string, T][] =>
    [...entries].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
  const { chunk, offset, sequence, kind, parent } = parts.definitions;
  return {
    flows: [...parts.flows],
    scriptFlows: byScript([...parts.scriptFlows].map(([uri, ids]) => [uri, [...ids]])),
    declarations: byScript(parts.declarations),
    definitions: {
      chunk: column(chunk),
      offset: column(offset),
      sequence: column(sequence),
      kind: column(kind),
      parent: column(parent),
    },
  };
};

export const sameDerivedParts = (a: ProgramRoot, b: ProgramRoot): boolean =>
  JSON.stringify(derivedParts(a)) === JSON.stringify(derivedParts(b));
