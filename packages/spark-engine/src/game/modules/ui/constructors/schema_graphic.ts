import { Graphic } from "../../..";
import { Create } from "../../../core/types/Create";
import { Schema, SchemaLimits } from "../../../core/types/Schema";

export const schema_graphic: Create<Schema<Graphic> & SchemaLimits> = () => ({
  $type: "graphic",
  $name: "$schema",
  $limits: ["shapes.fill_opacity", "shapes.stroke_opacity"],
  width: [8, 0, 800],
  height: [8, 0, 800],
  tiling: {
    zoom: [0.1, 0, 4],
    angle: [1, 0, 360],
  },
  shapes: [
    {
      fill_color: ["black", "white", { $type: "color" }],
      fill_opacity: [0.1, 0, 1],
      stroke_color: ["black", "white"],
      stroke_opacity: [0.1, 0, 1],
      stroke_weight: [1, 0, 50],
      stroke_join: ["round", "miter", "bevel", "arcs"],
      stroke_cap: ["round", "square", "butt"],
    },
  ],
});
