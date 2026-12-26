import { schema_typewriter } from "./constructors/schema_typewriter";

export const interpreterSchemaDefinitions = () => ({
  typewriter: {
    $schema: schema_typewriter(),
  } as Record<string, ReturnType<typeof schema_typewriter>>,
});
