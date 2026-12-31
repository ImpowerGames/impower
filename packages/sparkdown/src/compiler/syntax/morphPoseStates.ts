import { report, type Reported } from "../diagnostics/defineDiagnostics.ts";
import diagnostics from "./morphPoseStates.diagnostics.ts";

export interface MorphIssue {
  from: number;
  to: number;
  report: Reported;
}

export interface MorphValueSource {
  values: ReadonlyMap<string, { from: number; to: number }>;
}

const LUAU_RESERVED = new Set([
  "and", "break", "do", "else", "elseif", "end", "false", "for", "function", "if", "in", "local", "nil", "not", "or", "repeat", "return", "then", "true", "until", "while",
]);

export const morphKey = (name: string): string =>
  /^[A-Za-z_][A-Za-z0-9_]*$/.test(name) && !LUAU_RESERVED.has(name) ? name : `(${name})`;

export const MORPH_CONDITION_FIELDS = ["when", "unless"] as const;
export const MORPH_LAYER_FIELDS = ["partner"] as const;
export const MORPH_CLIP_LIST_FIELDS = ["between", "targets"] as const;

export const MORPH_LITERAL_KEYS: ReadonlySet<string> = new Set([
  "state",
  "depth",
  "when",
  "unless",
  "rest",
  "fill",
  "stroke",
  "partner",
]);

export const MORPH_LITERAL_LIST_KEYS: ReadonlySet<string> = new Set([
  ...MORPH_CLIP_LIST_FIELDS,
  ...MORPH_LAYER_FIELDS,
  ...MORPH_CONDITION_FIELDS,
]);

const isRecord = (value: unknown): value is Record<string, unknown> =>
  value != null && typeof value === "object" && !Array.isArray(value);

interface QualifiedPoseState {
  container: Record<string, unknown>;
  group: string;
  keyframe?: number;
  state: string;
  prefix: string;
  plain: string;
  settled: boolean;
}

export function poseContainers(struct: Record<string, unknown>): { pose: Record<string, unknown>; keyframe?: number }[] {
  const keyframes = struct["keyframes"];
  const poses: { pose: Record<string, unknown>; keyframe?: number }[] = [];
  if (Array.isArray(keyframes)) {
    keyframes.forEach((pose, keyframe) => {
      if (isRecord(pose)) poses.push({ pose, keyframe });
    });
  }
  if (isRecord(struct["rest"])) poses.push({ pose: struct["rest"] });
  return poses;
}

function qualifiedPoseStates(struct: Record<string, unknown>): QualifiedPoseState[] {
  const found: QualifiedPoseState[] = [];
  for (const { pose, keyframe } of poseContainers(struct)) {
    for (const [group, container] of Object.entries(pose)) {
      if (group.startsWith("$") || !isRecord(container)) continue;
      const state = container["state"];
      if (typeof state !== "string") continue;
      const dot = state.indexOf(".");
      if (dot < 0) continue;
      const prefix = state.slice(0, dot);
      const plain = state.slice(dot + 1);
      const settled = prefix === group && !plain.includes(".");
      if (settled) container["state"] = plain;
      found.push({ container, group, keyframe, state, prefix, plain, settled });
    }
  }
  return found;
}

const ownProblem = ({ state, group, prefix, plain }: QualifiedPoseState): Reported =>
  prefix === group
    ? report(diagnostics["nested-pose-state"], { state, group })
    : report(diagnostics["pose-state-of-other-group"], { state, group_named: prefix, group, name: plain, container: morphKey(prefix) });

function inheritedProblem({ state, group, prefix, plain, keyframe }: QualifiedPoseState, supplier: (field: string) => string): Reported {
  if (prefix === group) {
    return keyframe === undefined
      ? report(diagnostics["nested-pose-state-in-inherited-rest"], { state, group, parent: supplier("rest") })
      : report(diagnostics["nested-pose-state-in-inherited-keyframe"], { state, group, parent: supplier("keyframes"), keyframe: keyframe + 1 });
  }
  const named = { state, group_named: prefix, group, name: plain, container: morphKey(prefix) };
  return keyframe === undefined
    ? report(diagnostics["pose-state-of-other-group-in-inherited-rest"], { ...named, parent: supplier("rest") })
    : report(diagnostics["pose-state-of-other-group-in-inherited-keyframe"], { ...named, parent: supplier("keyframes"), keyframe: keyframe + 1 });
}

export function settleMorphPoseStates(
  struct: Record<string, unknown>,
  sources: WeakMap<object, MorphValueSource>,
): MorphIssue[] {
  const issues: MorphIssue[] = [];
  for (const found of qualifiedPoseStates(struct)) {
    if (found.settled) continue;
    const node = sources.get(found.container)?.values.get("state");
    if (node) issues.push({ from: node.from, to: node.to, report: ownProblem(found) });
  }
  return issues;
}

const clonePoses = (struct: Record<string, unknown>): Record<string, unknown> => {
  const copy = (pose: unknown) =>
    isRecord(pose)
      ? Object.fromEntries(Object.entries(pose).map(([key, value]) => [key, isRecord(value) ? { ...value } : value]))
      : pose;
  const keyframes = struct["keyframes"];
  return {
    ...struct,
    ...(Array.isArray(keyframes) ? { keyframes: keyframes.map(copy) } : {}),
    ...(isRecord(struct["rest"]) ? { rest: copy(struct["rest"]) } : {}),
  };
};

export function plainPoseStates(struct: Record<string, unknown>): Record<string, unknown> {
  const copy = clonePoses(struct);
  qualifiedPoseStates(copy);
  return copy;
}

export const inheritedPoseStateProblems = (struct: Record<string, unknown>, supplier: (field: string) => string): Reported[] =>
  qualifiedPoseStates(clonePoses(struct)).flatMap((found) => (found.settled ? [] : [inheritedProblem(found, supplier)]));
