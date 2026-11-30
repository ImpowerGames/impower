import type { ProgramAddress } from "../compiler/types/ProgramAddress";
import type { Done, Failed } from "./Failed";
import type { Declared, Issue } from "./Issue";
import type { Literal, Value } from "./Value";
import type { Break } from "./VmDebug";
import type { SkippedValue, StartPreset } from "./VmSaveValues";

export type Ending = "fin" | "out" | "error";

export interface Beat {
  readonly text: string;
  readonly styledText: string;
  readonly tags: readonly string[];
  readonly display: readonly Value[];
}

export interface Choice {
  readonly index: number;
  readonly address: ProgramAddress;
  readonly text: string;
  readonly styledText: string;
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

export interface Limits {
  readonly steps?: number;
  readonly callDepth?: number;
}

export interface RunOptions extends Limits {
  readonly history?: "record" | "skip";
  readonly tunnelAtBase?: "error" | "end";
  readonly recordExecuted?: boolean;
  readonly recordBeatAddresses?: boolean;
  readonly breakpoints?: readonly ProgramAddress[];
  readonly watches?: "ignore" | "check";
  readonly decisions?: "take" | "pause";
  readonly within?: string;
}

export type Stop =
  | { readonly kind: "beat"; readonly beat: Beat }
  | {
      readonly kind: "choices";
      readonly site: ProgramAddress;
      readonly caption: Beat | null;
      readonly choices: readonly Choice[];
    }
  | {
      readonly kind: "chose";
      readonly site: ProgramAddress;
      readonly caption: Beat | null;
      readonly choices: readonly Choice[];
      readonly index: number;
    }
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
  readonly at: ProgramAddress | null;
  readonly previous: ProgramAddress | null;
  readonly restsAfter: ProgramAddress | null;
  readonly callDepth: number;
}

export interface ConditionTaken {
  readonly site: ProgramAddress;
  readonly value: boolean;
}

export interface RunResult {
  readonly stop: Stop;
  readonly standing: Standing;
  readonly steps: number;
  readonly issues: readonly Issue[];
  readonly breaks: readonly Break[];
  readonly conditions: readonly ConditionTaken[];
  readonly executed: readonly ProgramAddress[];
  readonly beatAddresses: readonly ProgramAddress[];
  readonly draws: number;
  readonly clockReads: number;
}

export type ChooseFailure =
  | { readonly kind: "noMenu" }
  | { readonly kind: "noSuchChoice"; readonly choices: number };

export interface Called extends Done {
  readonly values: readonly Value[];
  readonly issues: readonly Issue[];
  readonly draws: number;
  readonly clockReads: number;
}

export type CallFailure =
  | { readonly kind: "unknownFunction" }
  | { readonly kind: "paused" }
  | { readonly kind: "raised"; readonly issues: readonly Issue[] }
  | { readonly kind: "stepLimit" }
  | { readonly kind: "depthLimit" };

export interface VmRunning {
  reset(seed?: number): Declared;
  start(
    target: StartTarget,
    preset?: StartPreset,
  ): Started | Failed<StartFailure>;
  run(options?: RunOptions): RunResult;
  choose(index: number): Done | Failed<ChooseFailure>;
  end(): void;
  hasFunction(name: string): boolean;
  call(
    name: string,
    args: readonly Value[],
    limits?: Limits,
  ): Called | Failed<CallFailure>;
  standing(): Standing;
  stack(): readonly ProgramAddress[];
}
