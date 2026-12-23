import type { DerivedTable } from "../contracts";
import { sameStrings } from "../inputTables";

export const TYPES_OF_NAME: DerivedTable<string, readonly string[]> = {
  name: "typesOfName",
  compute: (name, read) =>
    name.startsWith("$") ? [] : read.types().filter((type) => !type.startsWith("$") && read.has(type, name)),
  equal: sameStrings,
};

export const KIND_REACHED: DerivedTable<readonly [type: string, kind: string], boolean | undefined> = {
  name: "kindReached",
  compute: ([type, kind], read) => {
    const seen = new Set<string>();
    const queue = [type];
    let known = read.has(type, "$default");
    while (queue.length > 0) {
      const next = queue.shift()!;
      if (next === kind) return true;
      if (seen.has(next) || next === "style") continue;
      seen.add(next);
      const parents = read.get(TYPES_OF_NAME, next);
      if (parents.length > 0) {
        known = true;
        queue.push(...parents);
      }
    }
    return known ? false : undefined;
  },
};
