import type { Reference } from "../../../core/types/Reference";
import type { Picture } from "./Picture";

export interface FilteredImage extends Reference<"filteredimage"> {
  image: Picture | null;
  attributes: string[];
}
