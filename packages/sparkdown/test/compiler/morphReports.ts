import poseStates from "../../src/compiler/syntax/morphPoseStates.diagnostics";

export const isMorphReport = ({ code }: { code?: unknown }): boolean => code === "morph" || Object.hasOwn(poseStates, String(code));
