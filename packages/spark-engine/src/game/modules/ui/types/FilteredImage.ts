import type { Reference } from "../../../core/types/Reference";

export interface FilteredImage extends Reference<"filteredimage"> {
  image:
    | Reference<"image">
    | Reference<"filteredimage">
    | Reference<"layeredimage">
    | null;
  attributes: string[];
}
