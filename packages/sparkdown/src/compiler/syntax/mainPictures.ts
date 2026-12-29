import type { ElementNode } from "../types/sparkleTypes";
import { callsAlong, walkLayoutTree } from "./layoutTree";
import { namesElement, type Sparkle } from "./variantLayouts";

const PICTURE_ELEMENTS: ReadonlySet<string> = new Set(["backdrop", "portrait"]);

export interface MainPicture {
  at: ElementNode;
  element: string;
}

export function mainPictures(sparkle: Sparkle | undefined): MainPicture[] {
  const found: MainPicture[] = [];
  walkLayoutTree(sparkle, "main", ({ node, path }) => {
    const at = callsAlong(path)[0] ?? node;
    const element = node.tag;
    if (PICTURE_ELEMENTS.has(element) && !found.some((known) => known.at === at && known.element === element)) {
      found.push({ at, element });
    }
  });
  return found.filter(({ element }) => namesElement(sparkle, "stage", element));
}
