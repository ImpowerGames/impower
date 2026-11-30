import type { Done, Failed } from "./Failed";
import type { Issue } from "./Issue";
import type { Argument, TableId, ValueRef } from "./Value";
import type { CallFailure, Limits } from "./VmRunning";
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
  readonly clockReads: number;
}

export type TrackedCallFailure =
  | CallFailure
  | { readonly kind: "staleTable"; readonly table: TableId };

export interface VmReactive {
  trackChanges(tracking: Tracking): void;
  callTracked(
    name: string,
    args: readonly Argument[],
    limits?: Limits,
  ): TrackedCall | Failed<TrackedCallFailure>;
  takeChanges(): Deps;
  restoreChanges(changes: Deps): void;
}
