import type { SparkProgram } from "@impower/sparkdown/src/compiler/types";
import type {
  RouteOverride,
  RouteStep,
} from "@impower/sparkdown/src/route";
import type { SnapshotId } from "@impower/sparkdown/src/vm";
import type { KeptCheckpoints } from "../classes/KeptCheckpoints";

export interface KeptRoute {
  readonly steps: readonly RouteStep[];
  readonly decisions: readonly RouteOverride[];
}

const sameDecision = (a: RouteOverride, b: RouteOverride): boolean =>
  a.kind === b.kind && a.site === b.site && a.value === b.value;

export const followsKeptRoute = (
  kept: KeptRoute,
  route: KeptRoute,
  at: number,
  taken: number,
): boolean => {
  const step = kept.steps[at];
  const other = route.steps[at];
  return (
    step != null &&
    other != null &&
    step.seq === other.seq &&
    step.address === other.address &&
    kept.decisions.length >= taken &&
    route.decisions.length >= taken &&
    kept.decisions
      .slice(0, taken)
      .every((d, j) => sameDecision(d, route.decisions[j]!))
  );
};

export const findKeptStep = <Mark>(
  runs: readonly KeptCheckpoints<Mark, KeptRoute>[],
  route: KeptRoute,
  deeperThan: number,
  checks: {
    takenAt(mark: Mark | undefined): number;
    canResume(snapshot: SnapshotId): boolean;
  },
): { kept: KeptCheckpoints<Mark, KeptRoute>; at: number } | undefined => {
  let found: { kept: KeptCheckpoints<Mark, KeptRoute>; at: number } | undefined;
  for (const kept of runs) {
    const { steps } = kept.route;
    const last = Math.min(steps.length, route.steps.length) - 1;
    for (let at = last; at > (found?.at ?? deeperThan); at -= 1) {
      const { checkpoint, decision } = steps[at]!;
      const snapshot =
        checkpoint == null ? undefined : kept.snapshotOf(checkpoint);
      if (checkpoint == null || snapshot === undefined) {
        continue;
      }
      const taken = Math.max(
        decision + 1,
        checks.takenAt(kept.markOf(checkpoint)),
      );
      if (
        followsKeptRoute(kept.route, route, at, taken) &&
        checks.canResume(snapshot)
      ) {
        found = { kept, at };
        break;
      }
    }
  }
  return found;
};

export const sameChunksSince = (
  changes: SparkProgram["changes"],
  plannedChangeId: number | undefined,
): boolean => {
  if (!changes || changes.id === plannedChangeId) {
    return changes != null;
  }
  const chunks = changes.chunks;
  return (
    plannedChangeId != null &&
    changes.since === plannedChangeId &&
    chunks != null &&
    !chunks.initializers &&
    chunks.dropped.length === 0 &&
    chunks.emitted.length === 0 &&
    chunks.rewritten.length === 0 &&
    chunks.moved.length === 0
  );
};
