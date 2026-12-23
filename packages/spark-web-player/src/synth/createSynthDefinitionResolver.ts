import type { Game } from "@impower/spark-engine/src/game/core/classes/Game";
import type { DefinitionResolver } from "@impower/sparkdown/src/compiler/types";
import { SYNTH_TYPE } from "@impower/sparkdown/src/compiler/types";
import type { ProgramVmBackend } from "@impower/sparkdown/src/program/ProgramVmBackend";
import { createDefinitionResolver } from "../inspector/createDefinitionResolver";

export function createSynthDefinitionResolver(
  currentGame?: () => Game | undefined,
  vmBackend?: ProgramVmBackend,
): DefinitionResolver {
  const resolve = createDefinitionResolver(currentGame, vmBackend);
  return (program, binding) => resolve(SYNTH_TYPE, program, binding);
}
