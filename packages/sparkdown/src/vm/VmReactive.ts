import type { Done, Failed } from "./Failed";
import type { Argument, TableId, ValueRef } from "./Value";
import type { CallRaised, CallRecord } from "./VmRunning";
import type { Tracking } from "./VmWriteTracking";

export interface Deps {
  readonly globals: readonly string[];
  readonly tables: readonly TableId[];
}

export interface TrackedCall extends Done, CallRecord {
  readonly values: readonly ValueRef[];
  readonly reads: Deps;
}

export interface TrackedCallRaised extends CallRaised {
  readonly reads: Deps;
}

export type TrackedCallFailure =
  | { readonly kind: "unknownFunction" }
  | { readonly kind: "paused" }
  | TrackedCallRaised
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
