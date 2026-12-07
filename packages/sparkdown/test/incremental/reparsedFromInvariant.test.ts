import { cachedCompilerProp } from "@impower/textmate-grammar-tree/src/tree/props/cachedCompilerProp";
import { type ChangedRange, TreeFragment } from "@lezer/common";
import { describe, expect, it } from "vitest";
import { getParser } from "../compiler/grammarSnapshot";
import {
  COUPLED_SCREENPLAY,
  NAMED_TRANSACTIONS,
  fuzzedSingleChanges,
  fuzzedTransactions,
} from "./editCases";
import type { Edit } from "./incremental";

function reparse(text: string, changes: readonly Edit[]) {
  const parser = getParser();
  const base = parser.parse(text);
  const ordered = [...changes].sort((a, b) => a.from - b.from);
  let newText = "";
  let cursor = 0;
  let shift = 0;
  const ranges: ChangedRange[] = [];
  for (const c of ordered) {
    newText += text.slice(cursor, c.from) + c.insert;
    cursor = c.to;
    ranges.push({
      fromA: c.from,
      toA: c.to,
      fromB: c.from + shift,
      toB: c.from + shift + c.insert.length,
    });
    shift += c.insert.length - (c.to - c.from);
  }
  newText += text.slice(cursor);
  const fragments = TreeFragment.applyChanges(TreeFragment.addTree(base), ranges);
  const tree = parser.parse(newText, fragments);
  const compiler: any = tree.prop(cachedCompilerProp as any);
  return {
    reparsedFrom: compiler?.reparsedFrom as number | null | undefined,
    firstChanged: ranges[0]!.fromB,
  };
}

describe("an incremental parse restarts at or before the first changed character", () => {
  const text = COUPLED_SCREENPLAY;

  it("holds over fuzzed single-change edits", () => {
    const failures: string[] = [];
    for (const change of fuzzedSingleChanges()) {
      const { reparsedFrom, firstChanged } = reparse(text, [change]);
      if (reparsedFrom != null && reparsedFrom > firstChanged) {
        failures.push(`${JSON.stringify(change)} -> reparsedFrom ${reparsedFrom} > ${firstChanged}`);
      }
    }
    expect(failures).toEqual([]);
  });

  it("holds over fuzzed multi-range transactions", () => {
    const failures: string[] = [];
    for (const changes of fuzzedTransactions()) {
      const { reparsedFrom, firstChanged } = reparse(text, changes);
      if (reparsedFrom != null && reparsedFrom > firstChanged) {
        failures.push(`${JSON.stringify(changes)} -> reparsedFrom ${reparsedFrom} > ${firstChanged}`);
      }
    }
    expect(failures).toEqual([]);
  });

  it.each(NAMED_TRANSACTIONS)("holds when a transaction %s", (_name, changes) => {
    const { reparsedFrom, firstChanged } = reparse(text, changes);
    expect(reparsedFrom ?? 0).toBeLessThanOrEqual(firstChanged);
  });
});
