import type {
  ProgramAddress,
  SparkProgram,
} from "@impower/sparkdown/src/compiler/types";
import { chunkOfAddress } from "@impower/sparkdown/src/program/ProgramChunk";
import {
  routeChargeAt,
  stepsBeforeDeparture,
  stepsBeforePinMet,
  stepsBeforeTargetDecision,
  type PinnedOptions,
  type RoutePlan,
  type RouteResumePoint,
} from "@impower/sparkdown/src/route";
import type { SnapshotId, Vm } from "@impower/sparkdown/src/vm";

export interface RoutePlacement {
  readonly vm: Pick<Vm, "canRestore" | "restore" | "standing">;
  readonly route: RoutePlan;
  readonly checkpoints: {
    readonly length: number;
    snapshotOf(index: number): SnapshotId | undefined;
  };
  cursorOf(checkpoint: number): number | undefined;
  leaveStanding(): void;
}

export interface FoundResumePoint {
  stepIndex: number;
  checkpointIndex: number;
  point: RouteResumePoint;
}

const RESUME_CANDIDATES = 8;

const placeCheckpoint = (
  { vm, route, checkpoints, leaveStanding }: RoutePlacement,
  index: number,
  cursor: number,
  validSteps: number,
): { snapshot: SnapshotId; at: number } | null => {
  const snapshot = checkpoints.snapshotOf(index);
  if (snapshot === undefined || !vm.canRestore(snapshot, "exact")) {
    return null;
  }
  leaveStanding();
  if (!vm.restore(snapshot, "exact").ok) {
    return null;
  }
  const { previous, restsAfter } = vm.standing();
  if (previous === null) {
    return null;
  }
  let at = cursor - 1;
  while (at < validSteps && route.steps[at]!.address !== previous) {
    at += 1;
  }
  if (at >= validSteps) {
    return null;
  }
  const restsAfterStanding =
    restsAfter !== null &&
    chunkOfAddress(restsAfter) === chunkOfAddress(previous);
  return at + 1 >= validSteps && !restsAfterStanding ? null : { snapshot, at };
};

const resumePointAt = (
  route: RoutePlan,
  state: SnapshotId,
  at: number,
): RouteResumePoint | null => {
  const charge = route.fallback ? undefined : routeChargeAt(route, at);
  if (!route.fallback && !charge) {
    return null;
  }
  const taken = (route.steps[at - 1]?.decision ?? -1) + 1;
  const decisions = route.decisions.slice(0, taken);
  const conditions = decisions.filter(
    (decision) => decision.kind === "condition",
  ).length;
  return {
    state,
    steps: route.steps.slice(0, at),
    decisions,
    conditions: route.conditions.slice(0, conditions),
    choices: route.choices.slice(0, decisions.length - conditions),
    ...(charge ? { charge } : {}),
  };
};

const firstOfNewest = <T>(
  placement: RoutePlacement,
  validSteps: number,
  read: (index: number, cursor: number) => T | null,
): T | undefined => {
  if (validSteps < 1) {
    return undefined;
  }
  let tried = 0;
  for (let i = placement.checkpoints.length - 1; i >= 0; i -= 1) {
    const cursor = placement.cursorOf(i);
    if (cursor == null || cursor < 1 || cursor > validSteps) {
      continue;
    }
    if (tried >= RESUME_CANDIDATES) {
      return undefined;
    }
    tried += 1;
    const found = read(i, cursor);
    if (found !== null) {
      return found;
    }
  }
  return undefined;
};

export const findResumePoint = (
  placement: RoutePlacement,
  validSteps: number,
): FoundResumePoint | undefined =>
  firstOfNewest(placement, validSteps, (index, cursor) => {
    const placed = placeCheckpoint(placement, index, cursor, validSteps);
    const point =
      placed && resumePointAt(placement.route, placed.snapshot, placed.at);
    return (
      point && { stepIndex: point.steps.length, checkpointIndex: index, point }
    );
  });

export const findReplayCheckpoint = (
  placement: RoutePlacement,
  validSteps: number,
): number | undefined =>
  firstOfNewest(placement, validSteps, (index, cursor) =>
    placeCheckpoint(placement, index, cursor, validSteps) ? index : null,
  );

export const stepsBeforeSearch = (
  route: RoutePlan,
  to: ProgramAddress,
  pinned: PinnedOptions,
  changes: SparkProgram["changes"],
  plannedChangeId: number | undefined,
): number => {
  const chunks = changes?.chunks;
  const sameLine =
    route.to === to ||
    (chunks != null &&
      changes?.since === plannedChangeId &&
      chunks.dropped.length === 1 &&
      chunks.emitted.length === 1 &&
      chunks.dropped[0] === chunkOfAddress(route.to) &&
      chunks.emitted[0] === chunkOfAddress(to));
  if (!sameLine) {
    return stepsBeforeTargetDecision(route, pinned);
  }
  return route.fallback
    ? stepsBeforePinMet(route, pinned)
    : stepsBeforeDeparture(route, pinned);
};
