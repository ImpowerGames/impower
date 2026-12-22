import type { SparkProgram } from "@impower/sparkdown/src/compiler/types";
import type {
  RouteOverride,
  RouteStep,
} from "@impower/sparkdown/src/route";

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
