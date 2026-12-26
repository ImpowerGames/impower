import type { Reference } from "../../../core/types/Reference";
import type { Picture } from "./Picture";

export interface LayeredImage extends Reference<"layeredimage"> {
  assets: Picture[] | Record<string, Picture>;
}
