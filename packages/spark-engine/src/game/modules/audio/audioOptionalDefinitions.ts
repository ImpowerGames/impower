import { optional_synth } from "./constructors/optional_synth";

export const audioOptionalDefinitions = () => ({
  synth: {
    $optional: optional_synth(),
  } as Record<string, ReturnType<typeof optional_synth>>,
});
