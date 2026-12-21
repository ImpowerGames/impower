import type { StructSource } from "../lower/define/structSource";
import {
  plainPoseStates,
  poseStateProblems,
  settleMorphPoseStates,
  type MorphIssue,
} from "../syntax/morphPoseStates";

export { plainPoseStates, poseStateProblems, settleMorphPoseStates, type MorphIssue };

export interface MorphBody {
  struct: Record<string, unknown>;
  sources: WeakMap<object, StructSource>;
  issues: MorphIssue[];
}
