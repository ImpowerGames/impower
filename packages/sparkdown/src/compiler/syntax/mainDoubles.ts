import type { ElementNode } from "../types/sparkleTypes";
import { TEMPLATE_TAG } from "./contentKinds";
import { waitsForPicture } from "./layoutElementNames";
import { callsAlong, walkLayoutTree } from "./layoutTree";
import { ownNames } from "./outerElements";
import { namesElement, type Sparkle } from "./variantLayouts";

type HoldingLayout = "stage" | "curtain";

const LAYOUT_HOLDING: ReadonlyMap<string, HoldingLayout> = new Map([
  ["backdrop", "stage"],
  ["portrait", "stage"],
  ["screen", "curtain"],
]);

export interface MainDouble {
  at: ElementNode;
  element: string;
  layout: HoldingLayout;
}

const doubledNames = (node: ElementNode): string[] => {
  const names = node.tag === TEMPLATE_TAG ? node.classes : [node.tag];
  const waiting = waitsForPicture(node) ? ownNames(node).filter((name) => LAYOUT_HOLDING.get(name) === "stage") : [];
  return [...new Set([...names, ...waiting])];
};

export function mainDoubles(sparkle: Sparkle | undefined): MainDouble[] {
  const found: MainDouble[] = [];
  walkLayoutTree(sparkle, "main", ({ node, path }) => {
    const at = callsAlong(path)[0] ?? node;
    for (const element of doubledNames(node)) {
      const layout = LAYOUT_HOLDING.get(element);
      if (layout && !found.some((known) => known.at === at && known.element === element)) {
        found.push({ at, element, layout });
      }
    }
  });
  return found.filter(({ element, layout }) => namesElement(sparkle, layout, element));
}
