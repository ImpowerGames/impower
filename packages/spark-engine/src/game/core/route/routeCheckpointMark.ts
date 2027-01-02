import type { SimulationError } from "@impower/sparkdown/src/route";
import type { Instructions } from "../types/Instructions";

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

export const errorsByCheckpoint = (
  errors: readonly RouteError[],
  from: number,
): Map<number, RouteError[]> => {
  const byCheckpoint = new Map<number, RouteError[]>();
  for (const e of errors) {
    if (e.at >= from) {
      const at = byCheckpoint.get(e.at);
      if (at) {
        at.push(e);
      } else {
        byCheckpoint.set(e.at, [e]);
      }
    }
  }
  return byCheckpoint;
};
