import type { Declared } from "./Diagnostic";
import type { Done, Failed } from "./Failed";
import type { Host } from "./Host";
import type { Vm } from "./Vm";

export type PackedProgram = Uint8Array;

export type ProgramUpdate = Uint8Array;

export interface VmOptions {
  readonly rewindBeats?: number;
  readonly saveHistory?: number;
  readonly processEscapes?: boolean;
  readonly collapseWhitespace?: boolean;
}

export type ProgramFailure =
  | { readonly kind: "malformed"; readonly message: string }
  | {
      readonly kind: "unknownFunction";
      readonly name: string;
      readonly message: string;
    };

export type UpdateFailure =
  | ProgramFailure
  | { readonly kind: "wrongBase"; readonly message: string };

export interface VmCreated extends Done, Declared {
  readonly vm: Vm;
}

export type CreateVm = (
  program: PackedProgram,
  host: Host,
  options?: VmOptions,
) => VmCreated | Failed<ProgramFailure>;

export interface ProgramSet extends Done, Declared {
  readonly declarations: "carried" | "rerun";
}

export interface VmProgram {
  setProgram(update: ProgramUpdate): ProgramSet | Failed<UpdateFailure>;
  sibling(host: Host, options?: VmOptions): VmCreated;
}
