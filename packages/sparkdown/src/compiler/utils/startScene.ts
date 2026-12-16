import type { SparkProgram } from "../types/SparkProgram";

export const NO_START_SCENE_MESSAGE =
  "no scene named start; the story starts in a scene named start";

export const START_SCENE_PARAMETERS_MESSAGE =
  "scene start cannot take parameters; the story starts there with none";

export const isStartSceneMessage = (message: string): boolean =>
  message === NO_START_SCENE_MESSAGE || message === START_SCENE_PARAMETERS_MESSAGE;

export const playRefusalOf = (
  program: Pick<SparkProgram, "playRefusal"> | undefined | null,
): string | undefined => program?.playRefusal;
