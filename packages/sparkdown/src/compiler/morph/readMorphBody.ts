import type { StructSource } from "../lower/define/structSource";
import {
  plainPoseStates,
  inheritedPoseStateProblems,
  settleMorphPoseStates,
  type MorphIssue,
} from "../syntax/morphPoseStates";

export { plainPoseStates, inheritedPoseStateProblems, settleMorphPoseStates, type MorphIssue };

export interface MorphBody {
  struct: Record<string, unknown>;
  sources: WeakMap<object, StructSource>;
  issues: MorphIssue[];
}
