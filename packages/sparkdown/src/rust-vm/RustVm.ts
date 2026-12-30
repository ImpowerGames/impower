import type {
  CallFailure,
  Called,
  Declared,
  Done,
  Failed,
  Host,
  PackedProgram,
  ProgramFailure,
  RunResult,
  Standing,
  Value,
  VmValues,
} from "../vm";
import {
  decodeCalled,
  decodeGlobal,
  decodeMade,
  decodeRun,
  decodeStanding,
  encodeRunOptions,
  encodeValues,
  encodeVmOptions,
  type RustRunOptions,
  type RustVmOptions,
} from "./wire";

export type { RustRunOptions, RustVmOptions } from "./wire";

export type RustHost = Pick<Host, "log" | "unixTime" | "clock" | "localOffset" | "progress">;

interface VmHandle {
  start(): void;
  standing(): Uint8Array;
  run(options: Uint8Array): Uint8Array;
  call(name: string, args: Uint8Array): Uint8Array;
  global(name: string): Uint8Array;
}

interface MadeHandle {
  answer(): Uint8Array;
  vm(): VmHandle | undefined;
  free(): void;
}

export interface RustVmModule {
  createVm(program: Uint8Array, options: Uint8Array, host: RustHost): MadeHandle;
}

export interface RustVm {
  start(): void;
  standing(): Standing;
  run(options?: RustRunOptions): RunResult;
  call(name: string, args: readonly Value[]): Called | Failed<CallFailure>;
  global(name: string): ReturnType<VmValues["global"]>;
}

export interface RustVmCreated extends Done, Declared {
  readonly vm: RustVm;
}

export type CreateRustVm = (
  program: PackedProgram,
  host: RustHost,
  options?: RustVmOptions,
) => RustVmCreated | Failed<ProgramFailure>;

const vmOver = (handle: VmHandle): RustVm => ({
  start: () => handle.start(),
  standing: () => decodeStanding(handle.standing()),
  run: (options = {}) => ({
    ...decodeRun(handle.run(encodeRunOptions(options))),
    breaks: [],
    executed: [],
    instructionStarts: { executed: [], diagnostics: [] },
  }),
  call: (name, args) => decodeCalled(handle.call(name, encodeValues(args))),
  global: (name) => {
    const held = decodeGlobal(handle.global(name));
    return held ? { ok: true, value: held.value } : { ok: false, failure: { kind: "unknownGlobal" } };
  },
});

export const rustVmOver =
  (module: RustVmModule): CreateRustVm =>
  (program, host, options = {}) => {
    const made = module.createVm(program, encodeVmOptions(options), host);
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
