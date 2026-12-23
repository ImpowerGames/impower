import { TYPECHECK_MODE_NAMES } from "@impower/sparkdown/src/compiler/types";
import { Create } from "../types/Create";
import { Metadata } from "../types/Metadata";
import { Schema } from "../types/Schema";

export const schema_metadata: Create<Schema<Metadata>> = () => ({
  $type: "metadata",
  $name: "$schema",
  typecheck: [...TYPECHECK_MODE_NAMES],
});
