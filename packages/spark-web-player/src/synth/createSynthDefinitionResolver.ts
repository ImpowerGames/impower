import type { Game } from "@impower/spark-engine/src/game/core/classes/Game";
import type { DefinitionResolver } from "@impower/sparkdown/src/compiler/messages";
import { SYNTH_TYPE } from "@impower/sparkdown/src/compiler/inspector";
import { createDefinitionResolver } from "../inspector/createDefinitionResolver";

export function createSynthDefinitionResolver(currentGame?: () => Game | undefined): DefinitionResolver {
  const resolve = createDefinitionResolver(currentGame);
  return (program, binding) => resolve(SYNTH_TYPE, program, binding);
}
