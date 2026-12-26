import type { Reference } from "../../../core/types/Reference";

export type Picture = Reference<"image"> | Reference<"layeredimage"> | Reference<"filteredimage">;
