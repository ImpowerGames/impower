import type { Diagnostic } from "./Diagnostic";
import type { Done, Failed } from "./Failed";
import type { WatchedCapture } from "./VmDebug";
import type { MenuTaken } from "./VmRunning";
import type { SnapshotId } from "./VmSnapshots";

export interface SaveHeader {
  readonly format: number;
  readonly engine: string;
  readonly engineVersion: string;
  readonly gameVersion: string;
}

export interface LoadReport {
  readonly header: SaveHeader;
  readonly beat: number;
  readonly beats: number;
  readonly exact: boolean;
  readonly warnings: readonly string[];
  readonly chosen: "taken" | "unplaced" | null;
}

export type SaveReadFailure =
  | { readonly kind: "unreadable"; readonly message: string }
  | {
      readonly kind: "newerFormat";
      readonly format: number;
      readonly message: string;
    };

export type SaveFailure =
  | SaveReadFailure
  | {
      readonly kind: "unplaced";
      readonly flow: string | null;
      readonly message: string;
    };

export type SaveWriteFailure =
  | { readonly kind: "noBeatStart" }
  | { readonly kind: "outOfMemory" };

export type SaveAtFailure =
  | { readonly kind: "staleSnapshot" }
  | { readonly kind: "unrestorable" }
  | { readonly kind: "outOfMemory" };

export type SaveHistory = "beat" | "history" | "reached";

export interface Saved extends Done {
  readonly save: string;
  readonly watched: readonly WatchedCapture[];
}

export interface SavedAt extends Done {
  readonly save: string;
}

export interface SaveParsed extends Done {
  readonly header: SaveHeader;
}

export interface SaveLoaded extends Done {
  readonly report: LoadReport;
  readonly chose: MenuTaken | null;
  readonly diagnostics: readonly Diagnostic[];
}

export interface LoadOptions {
  readonly watched?: readonly WatchedCapture[];
}

export interface VmSaves {
  toSave(gameVersion: string): Saved | Failed<SaveWriteFailure>;
  toSaveAt(
    snapshot: SnapshotId,
    gameVersion: string,
    history: SaveHistory,
  ): SavedAt | Failed<SaveAtFailure>;
  canSaveAt(snapshot: SnapshotId): boolean;
  parseSave(save: string): SaveParsed | Failed<SaveReadFailure>;
  checkSave(save: string): Done | Failed<SaveFailure>;
  loadSave(
    save: string,
    options?: LoadOptions,
  ): SaveLoaded | Failed<SaveFailure>;
}
