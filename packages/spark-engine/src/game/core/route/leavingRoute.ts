import type { SnapshotId } from "@impower/sparkdown/src/vm";
import type {
  KeptCheckpoints,
  LeavingCheckpoints,
} from "../classes/KeptCheckpoints";
import { followsKeptRoute, type KeptRoute } from "./keptRoute";
import {
  errorsByCheckpoint,
  type RouteCheckpointMark,
  type RouteCheckpointMeta,
  type RouteError,
} from "./routeCheckpointMark";

interface ReplayedRoute {
  readonly route: KeptRoute;
  holds(checkpoint: number | null | undefined): checkpoint is number;
  takenAt(checkpoint: number): number;
}

const reaches = (outer: ReplayedRoute, inner: ReplayedRoute): boolean => {
  const { steps } = inner.route;
  const at = steps.findLastIndex(({ checkpoint }) => inner.holds(checkpoint));
  if (at < 0) {
    return true;
  }
  const { checkpoint, decision } = steps[at]!;
  return (
    followsKeptRoute(
      outer.route,
      inner.route,
      at,
      Math.max(decision + 1, inner.takenAt(checkpoint!)),
    ) &&
    steps.every(
      (step, i) =>
        !inner.holds(step.checkpoint) ||
        outer.holds(outer.route.steps[i]?.checkpoint),
    )
  );
};

const replayedOf = (
  kept: KeptCheckpoints<RouteCheckpointMark, KeptRoute>,
): ReplayedRoute => ({
  route: kept.route,
  holds: (checkpoint): checkpoint is number =>
    checkpoint != null && kept.snapshotOf(checkpoint) !== undefined,
  takenAt: (checkpoint) => kept.markOf(checkpoint)?.meta?.taken ?? 0,
});

export const leavingRoute = (
  route: KeptRoute,
  snapshotOf: (checkpoint: number) => SnapshotId | undefined,
  metas: ReadonlyMap<number, RouteCheckpointMeta>,
  errors: readonly RouteError[],
): LeavingCheckpoints<RouteCheckpointMark, KeptRoute> => {
  const leaving: ReplayedRoute = {
    route,
    holds: (checkpoint): checkpoint is number =>
      checkpoint != null && snapshotOf(checkpoint) !== undefined,
    takenAt: (checkpoint) => metas.get(checkpoint)?.taken ?? 0,
  };
  const errorsAt = errorsByCheckpoint(errors, 0);
  return {
    route: () => ({
      steps: route.steps.map((step) => ({ ...step })),
      decisions: route.decisions,
    }),
    markAt: (index) => ({
      meta: metas.get(index),
      errors: errorsAt.get(index) ?? [],
    }),
    coveredBy: (kept) => reaches(replayedOf(kept), leaving),
    covers: (kept) => reaches(leaving, replayedOf(kept)),
  };
};
