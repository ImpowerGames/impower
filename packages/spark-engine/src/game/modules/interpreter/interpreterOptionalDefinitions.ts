import { optional_typewriter } from "./constructors/optional_typewriter";

export const interpreterOptionalDefinitions = () => ({
  typewriter: {
    $optional: optional_typewriter(),
  } as Record<string, ReturnType<typeof optional_typewriter>>,
});
