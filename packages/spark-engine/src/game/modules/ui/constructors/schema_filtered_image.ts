import { Create } from "../../../core/types/Create";
import { Schema } from "../../../core/types/Schema";
import { FilteredImage } from "../types/FilteredImage";

export const schema_filtered_image: Create<Schema<FilteredImage>> = () => ({
  $type: "filteredimage",
  $name: "$schema",
  image: [
    { $type: "filteredimage" },
    { $type: "layeredimage" },
    { $type: "image" },
  ],
});
