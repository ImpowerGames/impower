import { nameKindsOf, type NameKind } from "../../syntax/uniqueNames";
import type { DerivedTable } from "../contracts";
import { BUILTIN_ENTRY, sameStrings, SPARKLE_NAMES } from "../inputTables";

const TREES = { layout: "layouts", component: "components" } as const;

export const NAME_KINDS: DerivedTable<string, readonly NameKind[]> = {
  name: "nameKinds",
  compute: (name, read) =>
    nameKindsOf(name, (kind) => read.get(SPARKLE_NAMES, TREES[kind]).includes(name) || read.get(BUILTIN_ENTRY, [kind, name])),
  equal: sameStrings,
};
