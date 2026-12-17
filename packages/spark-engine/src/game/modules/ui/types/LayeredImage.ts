import type { Reference } from "../../../core/types/Reference";

export interface LayeredImage extends Reference<"layeredimage"> {
  assets: Reference<"image">[];
}
