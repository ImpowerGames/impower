import type { SparkProgram } from "../types/programTypes";
export {
  isStartSceneMessage,
  NO_START_SCENE_MESSAGE,
  START_SCENE_PARAMETERS_MESSAGE,
} from "../diagnostics/compilerDiagnostics";

export const playRefusalOf = (
  program: Pick<SparkProgram, "playRefusal"> | undefined | null,
): string | undefined => program?.playRefusal;
