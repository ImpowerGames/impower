import type { Done, Failed } from "./Failed";
import type { Issue } from "./Issue";
import type { Argument, TableId, ValueRef } from "./Value";
import type { CallFailure } from "./VmRunning";
import type { Tracking } from "./VmWriteTracking";

export interface Deps {
  readonly globals: readonly string[];
  readonly tables: readonly TableId[];
}

export interface TrackedCall extends Done {
  readonly values: readonly ValueRef[];
  readonly reads: Deps;
  readonly issues: readonly Issue[];
  readonly draws: number;
  readonly ambientReads: number;
}

export type TrackedCallFailure =
  | CallFailure
  | { readonly kind: "staleArgument"; readonly index: number };

export interface VmReactive {
  trackChanges(tracking: Tracking): void;
  callTracked(
    name: string,
    args: readonly Argument[],
  ): TrackedCall | Failed<TrackedCallFailure>;
  takeChanges(): Deps;
  restoreChanges(changes: Deps): void;
}
