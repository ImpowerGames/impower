import { Schema } from "../../../core/types/Schema";
import { Create } from "../../../core/types/Create";

export const schema_ui: Create<Schema<any>> = () => ({
  $type: "style",
  $name: "$schema",
  image: [
    "none",
    { $type: "filteredimage" },
    { $type: "layeredimage" },
    { $type: "image" },
    { $type: "graphic" },
    { $type: "gradient" },
  ],
});
