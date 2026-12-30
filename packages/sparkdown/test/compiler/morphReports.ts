import poseStates from "../../src/compiler/syntax/morphPoseStates.diagnostics";

export const isMorphReport = ({ code }: { code?: unknown }): boolean => code === "morph" || code === "keyframe-position-out-of-range" || Object.hasOwn(poseStates, String(code));
