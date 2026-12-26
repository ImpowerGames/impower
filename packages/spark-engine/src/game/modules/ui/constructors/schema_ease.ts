import { Ease } from "../../..";
import { Create } from "../../../core/types/Create";
import { Schema } from "../../../core/types/Schema";

export const schema_ease: Create<Schema<Ease>> = () => ({
  $type: "ease",
  $name: "$schema",
  method: ["cubic-bezier", "linear", "steps"],
});
