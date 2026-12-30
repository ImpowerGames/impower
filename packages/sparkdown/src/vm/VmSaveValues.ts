import type { ProgramAddress } from "../compiler/types/programAddress";
import type { Done, Failed } from "./Failed";
import type { Literal } from "./Value";
import type { SaveReadFailure } from "./VmSaves";

export interface SaveValue {
  readonly key: string;
  readonly value: Literal;
}

export interface SavedLocal {
  readonly name: string;
  readonly value?: Literal;
}

export interface FrameLink {
  readonly name: string;
  readonly frame: number;
  readonly scope: number;
}

export interface SavedFrame {
  readonly flow: string | null;
  readonly address: ProgramAddress | null;
  readonly scopes: readonly (readonly SavedLocal[])[];
  readonly scopeFlows: readonly string[];
  readonly links: readonly FrameLink[];
}

export interface SaveValues {
  readonly values: readonly SaveValue[];
  readonly frames: readonly SavedFrame[];
  readonly draw: number;
  readonly turn: number;
  readonly visitedAt: Readonly<Record<string, number>>;
}

export interface SkippedValue {
  readonly key: string;
  readonly reason: "unknownKey" | "wrongType";
}

export interface ValuesApplied {
  readonly skipped: readonly SkippedValue[];
}

export interface StartPreset {
  readonly seed: number;
  readonly values: readonly SaveValue[];
  readonly draw?: number;
  readonly turn?: number;
  readonly visitedAt?: Readonly<Record<string, number>>;
}

export interface VmSaveValues {
  saveValues(): SaveValues;
  applySaveValues(changes: readonly SaveValue[]): ValuesApplied;
  loadSaveValues(save: string): Done | Failed<SaveReadFailure>;
  savedKey(key: string): string | null;
  placeSavedKey(key: string): string | null;
}
