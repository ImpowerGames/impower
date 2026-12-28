import type { Declared, Done, Failed, Host, PackedProgram, ProgramFailure, RunResult, Standing } from "../vm";
import { decodeMade, decodeRun, decodeStanding } from "./wire";

export type RustHost = Pick<Host, "log" | "unixTime" | "clock" | "localOffset" | "progress">;

interface VmHandle {
  start(): void;
  standing(): Uint8Array;
  run(): Uint8Array;
}

interface MadeHandle {
  answer(): Uint8Array;
  vm(): VmHandle | undefined;
  free(): void;
}

export interface RustVmModule {
  createVm(program: Uint8Array, host: RustHost): MadeHandle;
}

export interface RustVm {
  start(): void;
  standing(): Standing;
  run(): RunResult;
}

export interface RustVmCreated extends Done, Declared {
  readonly vm: RustVm;
}

export type CreateRustVm = (program: PackedProgram, host: RustHost) => RustVmCreated | Failed<ProgramFailure>;

const vmOver = (handle: VmHandle): RustVm => ({
  start: () => handle.start(),
  standing: () => decodeStanding(handle.standing()),
  run: () => ({
    ...decodeRun(handle.run()),
    breaks: [],
    executed: [],
    instructionStarts: { executed: [], diagnostics: [] },
    beatAddresses: [],
  }),
});

export const rustVmOver =
  (module: RustVmModule): CreateRustVm =>
  (program, host) => {
    const made = module.createVm(program, host);
    try {
      const answer = decodeMade(made.answer());
      const handle = made.vm();
      if (!answer.ok) {
        return answer;
      }
      if (!handle) {
        throw new Error("The Rust VM answered that it made a VM, and handed none over.");
      }
      return { ...answer, vm: vmOver(handle) };
    } finally {
      made.free();
    }
  };
