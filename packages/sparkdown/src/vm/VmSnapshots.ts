import type { ProgramAddress } from "../compiler/types/programAddress";
import type { Done, Failed } from "./Failed";

export type SnapshotId = number;

export type SnapshotKind = "keyframe" | "delta";

export type SnapshotPlacement = "translated" | "exact";

export interface BeatRecord {
  readonly snapshot: SnapshotId;
  readonly waited: boolean;
  readonly rewindFloor: boolean;
  readonly decisionsFixed: boolean;
  readonly decisions: readonly ProgramAddress[];
}

export type RestoreFailure =
  | { readonly kind: "staleSnapshot" }
  | { readonly kind: "unplaced"; readonly flow: string | null };

export type LoadSnapshotFailure =
  | { readonly kind: "staleSnapshot" }
  | { readonly kind: "unloadable" };

export interface VmSnapshots {
  capture(kind: SnapshotKind): SnapshotId;
  captureBeat(kind: SnapshotKind): SnapshotId;
  canRestore(snapshot: SnapshotId, placement?: SnapshotPlacement): boolean;
  restore(
    snapshot: SnapshotId,
    placement?: SnapshotPlacement,
  ): Done | Failed<RestoreFailure>;
  loadSnapshot(snapshot: SnapshotId): Done | Failed<LoadSnapshotFailure>;
  releaseSnapshot(snapshot: SnapshotId): void;
  snapshotNeeds(snapshot: SnapshotId): readonly SnapshotId[] | null;
  snapshotsSize(snapshots: readonly SnapshotId[], within?: number): number | null;
  history(): readonly BeatRecord[];
}
