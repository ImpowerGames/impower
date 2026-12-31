import { componentBody } from "../../syntax/outerElements";
import { directChildElements } from "../../syntax/layoutElementNames";
import type { ComponentNode } from "../../types/sparkleTypes";
import type { DerivedTable } from "../contracts";
import { sameJson, SPARKLE_AUTHORED, SPARKLE_KINDS, SPARKLE_ORDER, SPARKLE_TREE } from "../inputTables";
import { SPARKLE_ELEMENTS } from "./layoutElements";

export interface PartHolder {
  kind: "layout" | "component";
  name: string;
  outer: boolean;
}

export const PART_HOLDERS: DerivedTable<string, readonly PartHolder[]> = {
  name: "partHolders",
  compute: (part, read) => {
    const holders = SPARKLE_KINDS.flatMap((kind) =>
      read
        .get(SPARKLE_ORDER, kind)
        .filter((name) => {
          const { named, classed, content } = read.get(SPARKLE_ELEMENTS, [kind, name]);
          return named.includes(part) || content.includes(part) || classed.some(([word]) => word === part);
        })
        .map((name) => ({ kind, name, authored: read.get(SPARKLE_AUTHORED, [kind, name]) })),
    );
    const authored = holders.filter((holder) => holder.authored);
    return (authored.length > 0 ? authored : holders).map(({ kind, name }): PartHolder => {
      if (kind === "layouts") return { kind: "layout", name, outer: false };
      const body = componentBody(read.get(SPARKLE_TREE, [kind, name]) as ComponentNode);
      return { kind: "component", name, outer: directChildElements(body).some(({ tag, name, classes }) => [tag, name, ...classes].includes(part)) };
    });
  },
  equal: sameJson,
};
