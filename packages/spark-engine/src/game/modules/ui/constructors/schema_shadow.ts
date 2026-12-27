import { Shadow } from "../../..";
import { Create } from "../../../core/types/Create";
import { Schema, SchemaLimits } from "../../../core/types/Schema";

export const schema_shadow: Create<Schema<Shadow> & SchemaLimits> = () => ({
  $type: "shadow",
  $name: "$schema",
  $limits: ["layers.opacity"],
  layers: [
    {
      x: [1, 0, 10],
      y: [1, 0, 10],
      blur: [1, 0, 20],
      spread: [1, 0, 10],
      color: ["black", "white"],
      opacity: [0.01, 0, 1],
    },
  ],
});
