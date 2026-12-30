import type { ElementNode } from "../types/sparkleTypes";
import { callsAlong, walkLayoutTree } from "./layoutTree";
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

export function mainDoubles(sparkle: Sparkle | undefined): MainDouble[] {
  const found: MainDouble[] = [];
  walkLayoutTree(sparkle, "main", ({ node, path }) => {
    const at = callsAlong(path)[0] ?? node;
    const element = node.tag;
    const layout = LAYOUT_HOLDING.get(element);
    if (layout && !found.some((known) => known.at === at && known.element === element)) {
      found.push({ at, element, layout });
    }
  });
  return found.filter(({ element, layout }) => namesElement(sparkle, layout, element));
}
