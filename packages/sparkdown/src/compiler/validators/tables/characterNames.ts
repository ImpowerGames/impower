import { nameText } from "../../utils/cueCharacter";
import type { DerivedTable, ProjectReadView } from "../contracts";
import { DEFINITION_ORDER, sameStrings } from "../inputTables";

const characters = (read: ProjectReadView) => read.get(DEFINITION_ORDER, "character").filter((name) => !name.startsWith("$"));

export const CHARACTER_ALIAS_TABLE: DerivedTable<string, readonly string[]> = {
  name: "characterAliasOwners",
  compute: (alias, read) =>
    characters(read).filter((name) => {
      const aliases = (read.entry("character", name) as { aliases?: unknown } | undefined)?.aliases;
      return Array.isArray(aliases) && aliases.includes(alias);
    }),
  equal: sameStrings,
};

export const CHARACTER_NAME_OWNERS: DerivedTable<string, readonly string[]> = {
  name: "characterNameOwners",
  compute: (written, read) =>
    characters(read).filter(
      (name) => name === written || nameText((read.entry("character", name) as { name?: unknown } | undefined)?.name) === written,
    ),
  equal: sameStrings,
};
