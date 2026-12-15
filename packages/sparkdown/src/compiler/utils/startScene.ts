import type { SyntaxNode } from "@lezer/common";
import { START_FLOW_NAME } from "../../program/ProgramSymbols";
import type { SparkProgram } from "../types/SparkProgram";
import { findWithin } from "./declarationOnly";

export const NO_START_SCENE_MESSAGE =
  "no scene named start; the story starts in a scene named start";

export const START_SCENE_PARAMETERS_MESSAGE =
  "scene start cannot take parameters; the story starts there with none";

export const isStartSceneMessage = (message: string): boolean =>
  message === NO_START_SCENE_MESSAGE || message === START_SCENE_PARAMETERS_MESSAGE;

export const playRefusalOf = (
  program: Pick<SparkProgram, "playRefusal" | "diagnostics"> | undefined | null,
): string | undefined =>
  program?.playRefusal ??
  (Object.values(program?.diagnostics ?? {}).some((diagnostics) =>
    diagnostics.some(
      ({ message }) =>
        (typeof message === "string" ? message : message.value) ===
        NO_START_SCENE_MESSAGE,
    ),
  )
    ? NO_START_SCENE_MESSAGE
    : undefined);

export const declaresStartScene = (
  nodes: readonly SyntaxNode[],
  read: (from: number, to: number) => string,
): boolean =>
  nodes.some((node) => {
    const name =
      node.name === "Scene" && findWithin(node, "SceneDeclarationName");
    return !!name && read(name.from, name.to).trim() === START_FLOW_NAME;
  });
