import type { ProgramAddress } from "../compiler/types/programAddress";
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
  StartFailure,
  StartTarget,
  Value,
  VmValues,
} from "../vm";
import {
  decodeCalled,
  decodeDeclared,
  decodeGlobal,
  decodeMade,
  decodeRun,
  decodeStack,
  decodeStanding,
  decodeStarted,
  encodeRunOptions,
  encodeStartTarget,
  encodeValues,
  encodeVmOptions,
  type RustRunOptions,
  type RustVmOptions,
} from "./wire";

export type { RustRunOptions, RustVmOptions } from "./wire";

export type RustHost = Pick<Host, "log" | "unixTime" | "clock" | "localOffset" | "progress">;

interface VmHandle {
  start(target: Uint8Array): Uint8Array;
  end(): void;
  reset(): Uint8Array;
  stack(): Uint8Array;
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
  start(target: StartTarget): Done | Failed<StartFailure>;
  end(): void;
  reset(): Declared;
  stack(): readonly ProgramAddress[];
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
  start: (target) => {
    if (target.kind === "address" && !(Number.isSafeInteger(target.address) && target.address >= 0)) {
      return { ok: false, failure: { kind: "unknownAddress", address: target.address } };
    }
    return decodeStarted(handle.start(encodeStartTarget(target)));
  },
  end: () => handle.end(),
  reset: () => decodeDeclared(handle.reset()),
  stack: () => decodeStack(handle.stack()),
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
