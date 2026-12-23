import { schema_metadata } from "./constructors/schema_metadata";

export const coreSchemaDefinitions = () => ({
  metadata: {
    $schema: schema_metadata(),
  } as Record<string, ReturnType<typeof schema_metadata>>,
});
