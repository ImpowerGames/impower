import type { ProgramAddress } from "../compiler/types/programAddress";
import type { StoryText } from "./StoryPart";
import type { Declared, Diagnostic } from "./Diagnostic";
import type { Done, Failed } from "./Failed";
import type { Literal, Value } from "./Value";
import type { Break } from "./VmDebug";
import type { SkippedValue, StartPreset } from "./VmSaveValues";

export type Ending = "fin" | "out" | "error";

export interface Beat {
  readonly parts: StoryText;
  readonly tags: readonly string[];
  readonly display: readonly Value[];
}

export interface Choice {
  readonly index: number;
  readonly address: ProgramAddress;
  readonly parts: StoryText;
  readonly tags: readonly string[];
}

export type StartTarget =
  | { readonly kind: "beginning" }
  | {
      readonly kind: "flow";
      readonly name: string;
      readonly args?: readonly Literal[];
    }
  | {
      readonly kind: "address";
      readonly address: ProgramAddress;
      readonly args?: readonly Literal[];
    };

export type StartFailure =
  | { readonly kind: "unknownFlow"; readonly name: string }
  | { readonly kind: "unknownAddress"; readonly address: ProgramAddress };

export interface Started extends Done, Declared {
  readonly skipped: readonly SkippedValue[];
}

export interface RunOptions {
  readonly steps?: number;
  readonly callbackSteps?: number;
  readonly callDepth?: number;
  readonly history?: "record" | "skip";
  readonly tunnelAtBase?: "error" | "end";
  readonly recordExecuted?: boolean;
  readonly recordBeatAddresses?: boolean;
  readonly breakpoints?: readonly ProgramAddress[];
  readonly watches?: "ignore" | "check";
  readonly decisions?: "take" | "pause";
  readonly within?: string;
  readonly stopAtBeats?: boolean;
}

export interface Menu {
  readonly site: ProgramAddress;
  readonly caption: Beat | null;
  readonly choices: readonly Choice[];
}

export interface MenuTaken extends Menu {
  readonly index: number;
}

export type Stop =
  | { readonly kind: "beat"; readonly beat: Beat }
  | ({ readonly kind: "choices" } & Menu)
  | ({ readonly kind: "chose" } & MenuTaken)
  | {
      readonly kind: "ended";
      readonly ending: Ending | null;
      readonly last: Beat | null;
      readonly address: ProgramAddress | null;
      readonly tunnelReturn: boolean;
    }
  | { readonly kind: "stepLimit" }
  | { readonly kind: "depthLimit" }
  | { readonly kind: "breakpoint" }
  | {
      readonly kind: "decision";
      readonly site: ProgramAddress;
      readonly on: "jump" | "choice";
      readonly value: boolean | null;
      readonly raised: readonly ProgramAddress[];
    }
  | { readonly kind: "left"; readonly scene: string };

export interface Standing {
  readonly status: "ready" | "paused" | "choosing" | "stopped";
  readonly untouched: boolean;
  readonly at: ProgramAddress | null;
  readonly previous: ProgramAddress | null;
  readonly restsAfter: ProgramAddress | null;
  readonly callDepth: number;
}

export interface ConditionTaken {
  readonly site: ProgramAddress;
  readonly value: boolean;
}

export interface InstructionStarts {
  readonly executed: readonly number[];
  readonly diagnostics: readonly number[];
}

export interface RunResult {
  readonly stop: Stop;
  readonly standing: Standing;
  readonly steps: number;
  readonly diagnostics: readonly Diagnostic[];
  readonly breaks: readonly Break[];
  readonly conditions: readonly ConditionTaken[];
  readonly executed: readonly ProgramAddress[];
  readonly instructionStarts: InstructionStarts;
  readonly beatAddresses: readonly ProgramAddress[];
  readonly draws: number;
  readonly ambientReads: number;
}

export type ChooseFailure =
  | { readonly kind: "noMenu" }
  | { readonly kind: "noSuchChoice"; readonly choices: number };

export interface CallRecord {
  readonly diagnostics: readonly Diagnostic[];
  readonly conditions: readonly ConditionTaken[];
  readonly draws: number;
  readonly ambientReads: number;
}

export interface Called extends Done, CallRecord {
  readonly values: readonly Value[];
}

export interface CallRaised extends CallRecord {
  readonly kind: "raised";
}

export type CallFailure =
  | { readonly kind: "unknownFunction" }
  | { readonly kind: "paused" }
  | CallRaised;

export type ReseedFailure =
  | { readonly kind: "touched" }
  | { readonly kind: "drawn" };

export interface VmCounts {
  readonly draws: number;
  readonly ambientReads: number;
}

export interface VmRunning {
  reset(seed?: number): Declared;
  reseed(seed: number): Done | Failed<ReseedFailure>;
  start(
    target: StartTarget,
    preset?: StartPreset,
  ): Started | Failed<StartFailure>;
  run(options?: RunOptions): RunResult;
  choose(index: number): Done | Failed<ChooseFailure>;
  end(): void;
  hasFunction(name: string): boolean;
  call(name: string, args: readonly Value[]): Called | Failed<CallFailure>;
  standing(): Standing;
  stack(): readonly ProgramAddress[];
  counts(): VmCounts;
}
