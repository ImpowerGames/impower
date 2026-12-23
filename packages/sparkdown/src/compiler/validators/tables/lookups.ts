import { closeMatchData, closeMatchDistance, type CloseMatchData } from "../../diagnostics/messageFormatting";
import { resolveSelector } from "../resolveSelector";
import type { SparkSelector } from "../../types/programTypes";
import type { DerivedTable } from "../contracts";
import { FUNCTION_LOCATIONS, IMPLICIT_NAMES, KNOT_LOCATIONS, SCENE_LOCATIONS } from "../inputTables";

export type SelectorKey = readonly [
  types: readonly string[],
  name: string,
  property: string,
  value: string,
  fuzzy: boolean,
  expected: readonly string[],
];

export const selectorKeyOf = (selector: SparkSelector, expected: readonly string[]): SelectorKey => [
  selector.types ?? [],
  selector.name ?? "",
  selector.property ?? "",
  selector.value ?? "",
  selector.fuzzy ?? false,
  expected,
];

export interface ResolvedSelector {
  typed: boolean;
  type: unknown;
}

export const RESOLVED_SELECTOR: DerivedTable<SelectorKey, ResolvedSelector | undefined> = {
  name: "resolvedSelector",
  compute: ([types, name, property, value, fuzzy, expected], read) => {
    const [found] = resolveSelector<unknown>(
      read,
      {
        ...(types.length > 0 ? { types: [...types] } : {}),
        ...(name ? { name } : {}),
        ...(property ? { property } : {}),
        ...(value ? { value } : {}),
        ...(fuzzy ? { fuzzy } : {}),
      },
      expected,
    );
    if (!found) return undefined;
    const typed = typeof found === "object" && "$type" in found;
    return { typed, type: typed ? (found as { $type: unknown }).$type : undefined };
  },
  equal: (a, b) => (a === undefined || b === undefined ? a === b : a.typed === b.typed && a.type === b.type),
};

export const CLOSE_MATCH: DerivedTable<readonly [name: string, types: readonly string[]], CloseMatchData | undefined> = {
  name: "nameCloseMatch",
  compute: ([name, types], read) => {
    const candidates = new Set<string>();
    const bound = closeMatchDistance(name);
    for (const type of types) {
      for (const candidate of read.names(type)) {
        candidates.add(candidate);
      }
      for (let length = Math.max(0, name.length - bound); length <= name.length + bound; length += 1) {
        for (const candidate of read.get(IMPLICIT_NAMES, [type, length])) {
          candidates.add(candidate);
        }
      }
    }
    return closeMatchData(name, candidates);
  },
  equal: (a, b) => a?.closeMatch.match === b?.closeMatch.match && a?.closeMatch.name === b?.closeMatch.name,
};

export const CALLABLE: DerivedTable<string, boolean> = {
  name: "callable",
  compute: (name, read) =>
    read.get(FUNCTION_LOCATIONS, name) !== undefined ||
    read.get(SCENE_LOCATIONS, name) !== undefined ||
    read.get(KNOT_LOCATIONS, name) !== undefined,
};
