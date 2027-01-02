import { foldLayoutTree } from "./layoutTree";
import { CUTSCENE_LAYOUT } from "./slotLists";
import type { Sparkle } from "./variantLayouts";

const IMAGE_TAG = "image";

export const cutsceneHoldsImage = (sparkle: Sparkle | undefined): boolean =>
  foldLayoutTree(sparkle, CUTSCENE_LAYOUT, ({ node, template }) => !template && node.tag === IMAGE_TAG, "some");
