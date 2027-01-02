import type { SimulationError } from "@impower/sparkdown/src/route";
import type {
  KeptCheckpoints,
  LeavingCheckpoints,
} from "../classes/KeptCheckpoints";
import type { Instructions } from "../types/Instructions";
import { followsKeptRoute, type KeptRoute } from "./keptRoute";

export interface RouteError {
  at: number;
  error: SimulationError;
}

export interface RouteCheckpointMeta {
  readonly cursor: number;
  readonly shown: Instructions | undefined;
  readonly taken: number | undefined;
}

export interface RouteCheckpointMark {
  readonly meta: RouteCheckpointMeta | undefined;
  readonly errors: readonly RouteError[];
}

interface ReplayedRoute {
  readonly route: KeptRoute;
  readonly length: number;
  takenAt(checkpoint: number): number;
}

const reaches = (outer: ReplayedRoute, inner: ReplayedRoute): boolean => {
  const { steps } = inner.route;
  const at = steps.findLastIndex(
    ({ checkpoint }) => checkpoint != null && checkpoint < inner.length,
  );
  if (at < 0) {
    return true;
  }
  const { checkpoint, decision } = steps[at]!;
  return (
    checkpoint! < outer.length &&
    followsKeptRoute(
      outer.route,
      inner.route,
      at,
      Math.max(decision + 1, inner.takenAt(checkpoint!)),
    )
  );
};

const replayedOf = (
  kept: KeptCheckpoints<RouteCheckpointMark, KeptRoute>,
): ReplayedRoute => ({
  route: kept.route,
  length: kept.length,
  takenAt: (checkpoint) => kept.markOf(checkpoint)?.meta?.taken ?? 0,
});

export const leavingRoute = (
  route: KeptRoute,
  length: number,
  metas: ReadonlyMap<number, RouteCheckpointMeta>,
  errors: readonly RouteError[],
): LeavingCheckpoints<RouteCheckpointMark, KeptRoute> => {
  const leaving: ReplayedRoute = {
    route,
    length,
    takenAt: (checkpoint) => metas.get(checkpoint)?.taken ?? 0,
  };
  const errorsAt = new Map<number, RouteError[]>();
  for (const error of errors) {
    errorsAt.set(error.at, [...(errorsAt.get(error.at) ?? []), error]);
  }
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
