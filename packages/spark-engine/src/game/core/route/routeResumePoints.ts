import type {
  ProgramAddress,
  SparkProgram,
} from "@impower/sparkdown/src/compiler/types";
import {
  addressOf,
  chunkId,
  chunkOfAddress,
} from "@impower/sparkdown/src/program/ProgramChunk";
import {
  costsNothing,
  routeChargeAt,
  stepsBeforeAnyDecision,
  stepsBeforeDeparture,
  stepsBeforePinMet,
  stepsBeforeTargetDecision,
  type PinnedOptions,
  type RoutePlan,
  type RouteResumePoint,
} from "@impower/sparkdown/src/route";
import type { ProgramRoot } from "@impower/sparkdown/src/program/ProgramRoot";
import type { SnapshotId, Vm } from "@impower/sparkdown/src/vm";
import type { RouteResumption } from "../types/RouteResumption";
import { validAddressPrefixLength } from "../utils/routeResume";
import { sameChunksSince } from "./keptRoute";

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

interface PlannedProgram {
  readonly root: ProgramRoot | undefined;
  readonly changeId: number | undefined;
}

interface CurrentProgram {
  readonly root: ProgramRoot;
  readonly changes: NonNullable<SparkProgram["changes"]>;
}

interface FoundResumePoint {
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
  settled: boolean,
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
  const choices = route.choices.slice(0, decisions.length - conditions);
  const costless =
    settled && (route.fallback === true || stepsBeforeAnyDecision(route) < at);
  return {
    state,
    steps: route.steps.slice(0, at),
    decisions,
    conditions: route.conditions.slice(0, conditions),
    choices,
    ...(charge ? { charge } : {}),
    ...(costless ? { costless } : {}),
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

const findResumePoint = (
  placement: RoutePlacement,
  validSteps: number,
  settled: boolean,
): FoundResumePoint | undefined =>
  firstOfNewest(placement, validSteps, (index, cursor) => {
    const placed = placeCheckpoint(placement, index, cursor, validSteps);
    const point =
      placed &&
      resumePointAt(placement.route, placed.snapshot, placed.at, settled);
    return (
      point && { stepIndex: point.steps.length, checkpointIndex: index, point }
    );
  });

const findReplayCheckpoint = (
  placement: RoutePlacement,
  validSteps: number,
): number | undefined =>
  firstOfNewest(placement, validSteps, (index, cursor) =>
    placeCheckpoint(placement, index, cursor, validSteps) ? index : null,
  );

const targetRewritten = (
  route: RoutePlan,
  to: ProgramAddress,
  changes: SparkProgram["changes"],
  plannedChangeId: number | undefined,
): boolean => {
  const chunks = changes?.chunks;
  return (
    chunks != null &&
    changes?.since === plannedChangeId &&
    chunks.dropped.length === 1 &&
    chunks.emitted.length === 1 &&
    chunks.dropped[0] === chunkOfAddress(route.to) &&
    chunks.emitted[0] === chunkOfAddress(to)
  );
};

const sameOrder = (
  before: ProgramRoot | undefined,
  after: ProgramRoot,
  rewritten?: { was: number; now: number },
): boolean => {
  if (!before) {
    return false;
  }
  const rows = [...after.sequences()];
  return (
    rows.length === [...before.sequences()].length &&
    rows.every(({ id, arrays }) => {
      const old = before.sequence(id)?.arrays;
      return (
        old === arrays ||
        (old?.chunks.length === arrays.chunks.length &&
          arrays.chunks.every((chunk, entry) => {
            const now = chunkId(chunk);
            const was = chunkId(old.chunks[entry]!);
            return (
              was === now || (was === rewritten?.was && now === rewritten.now)
            );
          }))
      );
    })
  );
};

const changedOnlyFromTarget = (
  route: RoutePlan,
  to: ProgramAddress,
  planned: PlannedProgram,
  { root, changes }: CurrentProgram,
): boolean => {
  const was = chunkOfAddress(route.to);
  const now = chunkOfAddress(to);
  return (
    targetRewritten(route, to, changes, planned.changeId) &&
    changes.chunks?.initializers === false &&
    changes.chunks.moved.length === 0 &&
    route.to === addressOf(was, 0) &&
    to === addressOf(now, 0) &&
    sameOrder(planned.root, root, { was, now })
  );
};

const stepsBeforeSearch = (
  route: RoutePlan,
  to: ProgramAddress,
  pinned: PinnedOptions,
  changes: SparkProgram["changes"],
  plannedChangeId: number | undefined,
): number => {
  if (
    route.to !== to &&
    !targetRewritten(route, to, changes, plannedChangeId)
  ) {
    return stepsBeforeTargetDecision(route, pinned);
  }
  return route.fallback
    ? stepsBeforePinMet(route, pinned)
    : stepsBeforeDeparture(route, pinned);
};

export const resumptionOf = (
  placement: RoutePlacement,
  to: ProgramAddress,
  pinned: PinnedOptions,
  played: PinnedOptions,
  planned: PlannedProgram,
  current: CurrentProgram,
): RouteResumption => {
  const { route } = placement;
  const { root, changes } = current;
  const replayedUpTo = (validSteps: number) => {
    const replayCheckpointIndex = findReplayCheckpoint(placement, validSteps);
    return replayCheckpointIndex != null ? { replayCheckpointIndex } : {};
  };
  if (planned.root === root && planned.changeId === changes.id) {
    const validSteps = route.steps.length;
    return { validSteps, ...replayedUpTo(validSteps), replayOnly: false };
  }
  const validSteps = validAddressPrefixLength(
    route.steps,
    planned.root,
    root,
    changes,
    planned.changeId,
  );
  const settled = costsNothing(route, played, pinned);
  const replayOnly =
    route.to === to &&
    validSteps === route.steps.length &&
    (settled ||
      (sameChunksSince(changes, planned.changeId) &&
        sameOrder(planned.root, root)));
  const keptSteps = () => {
    if (replayOnly) {
      return validSteps;
    }
    const routeStands =
      (!route.fallback || played.offers.size === 0) &&
      changedOnlyFromTarget(route, to, planned, current);
    if (settled || routeStands) {
      return stepsBeforeSearch(route, to, pinned, changes, planned.changeId);
    }
    return route.fallback ? 0 : stepsBeforeAnyDecision(route, pinned);
  };
  const searchSteps = Math.min(validSteps, keptSteps());
  const replayed =
    !route.fallback && searchSteps < validSteps ? replayedUpTo(validSteps) : {};
  const resume = findResumePoint(placement, searchSteps, settled);
  if (!resume) {
    return { validSteps, ...replayed, replayOnly: false };
  }
  return {
    validSteps,
    stepIndex: resume.stepIndex,
    resumeFrom: resume.point,
    checkpointIndex: resume.checkpointIndex,
    ...(route.fallback
      ? {}
      : {
          replayCheckpointIndex: Math.max(
            resume.checkpointIndex,
            replayed.replayCheckpointIndex ?? -1,
          ),
        }),
    replayOnly,
  };
};
