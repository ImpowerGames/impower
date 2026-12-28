import { MORPH_FIELD_DOCS } from "@impower/sparkdown/src/compiler/morph";
import { own } from "@impower/sparkdown/src/morph/own";

const BLOCKS_WITH_OWN_FIELDS: ReadonlySet<string | undefined> = new Set(["paints", "clips", "replay"]);

export const morphFieldText = (path: readonly string[], name: string): string | undefined => {
  if (path[0] === "layers" && path.length === 1) return undefined;
  return (BLOCKS_WITH_OWN_FIELDS.has(path[0]) ? own(MORPH_FIELD_DOCS, `${path[0]}.${name}`) : undefined) ?? own(MORPH_FIELD_DOCS, name);
};
