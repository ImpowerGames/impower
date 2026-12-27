import { Font } from "../../..";
import { Create } from "../../../core/types/Create";
import { Schema, SchemaLimits } from "../../../core/types/Schema";

export const schema_font: Create<Schema<Font> & SchemaLimits> = () => ({
  $type: "font",
  $name: "$schema",
  $limits: ["font_weight"],
  font_weight: [1, 1, 1000, "normal", "bold", "100", "200", "300", "400", "500", "600", "700", "800", "900"],
  font_style: ["normal", "italic", "oblique"],
});
