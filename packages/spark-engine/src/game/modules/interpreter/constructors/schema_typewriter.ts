import { START_AFTER_VALUES } from "@impower/sparkdown/src/compiler/syntax";
import { Typewriter } from "../../..";
import { Create } from "../../../core/types/Create";
import { Schema, SchemaLimits } from "../../../core/types/Schema";

export const schema_typewriter: Create<Schema<Typewriter> & SchemaLimits> = () => ({
  $type: "typewriter",
  $name: "$schema",
  $limits: "all",
  start_after: Object.keys(START_AFTER_VALUES),
  letter_pause: [0.01, 0, 1],
  word_pause: [0.01, 0, 2],
  phrase_pause_scale: [0.5, 1, 10],
  fade_duration: [0.01, 0, 1],
  prefix: [""],
  suffix: [""],
});
