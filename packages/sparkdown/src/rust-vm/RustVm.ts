import type { ProgramAddress } from "../compiler/types/programAddress";
import type {
  CallFailure,
  Called,
  ChooseFailure,
  Declared,
  Done,
  Failed,
  Host,
  PackedProgram,
  ProgramFailure,
  ProgramSet,
  ProgramUpdate,
  RunOptions,
  RunResult,
  Standing,
  StartFailure,
  StartTarget,
  UpdateFailure,
  Value,
  VmDebug,
  VmReactive,
  VmSaves,
  VmSearch,
  VmSnapshots,
  VmValues,
  VmWriteTracking,
} from "../vm";
import {
  decodeAssignedGlobal,
  decodeAssignedVariable,
  decodeCalled,
  decodeChanges,
  decodeCheckedSave,
  decodeCursors,
  decodeDeclared,
  decodeDiagnostics,
  decodeFrames,
  decodeFunctionName,
  decodeGlobal,
  decodeHistory,
  decodeLoadedSave,
  decodeLoadedSnapshot,
  decodeMade,
  decodeNeeds,
  decodeParsedSave,
  decodeProgramSet,
  decodeRestored,
  decodeRun,
  decodeSaved,
  decodeSavedAt,
  decodeStack,
  decodeStanding,
  decodeStarted,
  decodeThreads,
  decodeTrackedCall,
  decodeTrackedText,
  decodeVariables,
  decodeWriteSummary,
  decodeWrittenEntry,
  encodeArguments,
  encodeChanges,
  encodeEntry,
  encodeRunOptions,
  encodeSaveHistory,
  encodeScope,
  encodeStartTarget,
  encodeThread,
  encodeValues,
  encodeVariable,
  encodeVerdicts,
  encodeVmOptions,
  encodeWatched,
  encodeWatches,
  type RustVmOptions,
} from "./wire";

export type { RustVmOptions } from "./wire";

export interface WireHost extends Omit<Host, "log"> {
  log(level: string, text: string, at: number | null, warnedBefore: Uint8Array): void;
}

interface VmHandle {
  setProgram(update: Uint8Array): Uint8Array;
  start(target: Uint8Array): Uint8Array;
  choose(index: number): number;
  end(): void;
  reset(seed?: number): Uint8Array;
  stack(): Uint8Array;
  standing(): Uint8Array;
  run(options: Uint8Array): Uint8Array;
  call(name: string, args: Uint8Array): Uint8Array;
  global(name: string): Uint8Array;
  setWatches(watches: Uint8Array): void;
  threads(): Uint8Array;
  frames(thread: number): Uint8Array;
  variables(scope: Uint8Array): Uint8Array;
  functionName(fn: number): Uint8Array;
  setVariable(variable: Uint8Array): Uint8Array;
  setGlobal(name: string, value: Uint8Array): Uint8Array;
  setEntry(table: number, entry: Uint8Array): Uint8Array;
  trackChanges(on: boolean): void;
  callTracked(name: string, args: Uint8Array, trapped: boolean): Uint8Array;
  textTracked(value: Uint8Array): Uint8Array;
  takeChanges(): Uint8Array;
  restoreChanges(changes: Uint8Array): void;
  setDecisions(verdicts: Uint8Array): void;
  extendDecisions(verdicts: Uint8Array): void;
  decisionCursors(): Uint8Array;
  snapshotDigest(snapshot: number): bigint | undefined;
  trackWrites(on: boolean): void;
  takeWriteSummary(): Uint8Array;
  capture(whole: boolean): number;
  captureBeat(whole: boolean): number;
  canRestore(snapshot: number, exact: boolean): boolean;
  restore(snapshot: number, exact: boolean): Uint8Array;
  loadSnapshot(snapshot: number): Uint8Array;
  releaseSnapshot(snapshot: number): void;
  snapshotNeeds(snapshot: number): Uint8Array;
  snapshotsSize(snapshots: Float64Array): number | undefined;
  history(): Uint8Array;
  toSave(gameVersion: string): Uint8Array;
  toSaveAt(snapshot: number, gameVersion: string, history: number): Uint8Array;
  canSaveAt(snapshot: number): boolean;
  parseSave(save: string): Uint8Array;
  checkSave(save: string): Uint8Array;
  loadSave(save: string, watched: Uint8Array): Uint8Array;
}

interface MadeHandle {
  answer(): Uint8Array;
  vm(): VmHandle | undefined;
  free(): void;
}

export interface RustVmModule {
  createVm(program: Uint8Array, options: Uint8Array, host: WireHost): MadeHandle;
}

export interface RustVm extends VmSnapshots, VmReactive, VmSearch, VmWriteTracking, VmSaves, VmDebug {
  setProgram(update: ProgramUpdate): ProgramSet | Failed<UpdateFailure>;
  start(target: StartTarget): Done | Failed<StartFailure>;
  choose(index: number): Done | Failed<ChooseFailure>;
  end(): void;
  reset(seed?: number): Declared;
  stack(): readonly ProgramAddress[];
  standing(): Standing;
  run(options?: RunOptions): RunResult;
  call(name: string, args: readonly Value[]): Called | Failed<CallFailure>;
  global(name: string): ReturnType<VmValues["global"]>;
  setGlobal: VmValues["setGlobal"];
}

export interface RustVmCreated extends Done, Declared {
  readonly vm: RustVm;
}

export type CreateRustVm = (
  program: PackedProgram,
  host: Host,
  options?: RustVmOptions,
) => RustVmCreated | Failed<ProgramFailure>;

const CHOICE_TAKEN = -1;
const NO_MENU = 0;

const NO_INDEX = 2 ** 32 - 1;

const DIGEST_RADIX = 36;

const chosen = (answer: number): Done | Failed<ChooseFailure> => {
  if (answer === CHOICE_TAKEN) {
    return { ok: true };
  }
  return { ok: false, failure: answer === NO_MENU ? { kind: "noMenu" } : { kind: "noSuchChoice", choices: answer } };
};

export const wireHostOver = (host: Host): WireHost => ({
  log: (_level, text, at, warnedBefore) => host.log("info", text, at, decodeDiagnostics(warnedBefore)),
  unixTime: () => host.unixTime(),
  clock: () => host.clock(),
  localOffset: (unixTime) => host.localOffset(unixTime),
  toggleConsole: (open) => host.toggleConsole(open),
  progress: (at) => host.progress(at),
});

const vmOver = (handle: VmHandle): RustVm => ({
  setProgram: (update) => decodeProgramSet(handle.setProgram(update)),
  start: (target) => {
    if (target.kind === "address" && !(Number.isSafeInteger(target.address) && target.address >= 0)) {
      return { ok: false, failure: { kind: "unknownAddress", address: target.address } };
    }
    return decodeStarted(handle.start(encodeStartTarget(target)));
  },
  choose: (index) => chosen(handle.choose(Number.isInteger(index) && index >= 0 && index < NO_INDEX ? index : NO_INDEX)),
  end: () => handle.end(),
  reset: (seed) => decodeDeclared(handle.reset(seed === undefined ? undefined : Math.floor(seed))),
  stack: () => decodeStack(handle.stack()),
  standing: () => decodeStanding(handle.standing()),
  run: (options = {}) => decodeRun(handle.run(encodeRunOptions(options))),
  call: (name, args) => decodeCalled(handle.call(name, encodeValues(args))),
  global: (name) => {
    const held = decodeGlobal(handle.global(name));
    return held ? { ok: true, value: held.value } : { ok: false, failure: { kind: "unknownGlobal" } };
  },
  setWatches: (watches) => handle.setWatches(encodeWatches(watches)),
  threads: () => decodeThreads(handle.threads()),
  frames: (thread) => decodeFrames(handle.frames(encodeThread(thread))),
  variables: (scope) => decodeVariables(handle.variables(encodeScope(scope))),
  functionName: (fn) => decodeFunctionName(handle.functionName(fn)),
  setVariable: (scope, name, value) => decodeAssignedVariable(handle.setVariable(encodeVariable(scope, name, value))),
  setGlobal: (name, value) => decodeAssignedGlobal(handle.setGlobal(name, encodeValues([value]))),
  setEntry: (table, key, value) => decodeWrittenEntry(handle.setEntry(table, encodeEntry(key, value))),
  trackChanges: (tracking) => handle.trackChanges(tracking === "on"),
  callTracked: (name, args, { trapped = false } = {}) =>
    decodeTrackedCall(handle.callTracked(name, encodeArguments(args), trapped)),
  textTracked: (value) => decodeTrackedText(handle.textTracked(encodeArguments([value]))),
  takeChanges: () => decodeChanges(handle.takeChanges()),
  restoreChanges: (changes) => handle.restoreChanges(encodeChanges(changes)),
  setDecisions: (verdicts) => handle.setDecisions(encodeVerdicts(verdicts)),
  extendDecisions: (verdicts) => handle.extendDecisions(encodeVerdicts(verdicts)),
  decisionCursors: () => decodeCursors(handle.decisionCursors()),
  snapshotDigest: (snapshot) => handle.snapshotDigest(snapshot)?.toString(DIGEST_RADIX) ?? null,
  trackWrites: (tracking) => handle.trackWrites(tracking === "on"),
  takeWriteSummary: () => decodeWriteSummary(handle.takeWriteSummary()),
  capture: (kind) => handle.capture(kind === "keyframe"),
  captureBeat: (kind) => handle.captureBeat(kind === "keyframe"),
  canRestore: (snapshot, placement) => handle.canRestore(snapshot, placement === "exact"),
  restore: (snapshot, placement) => decodeRestored(handle.restore(snapshot, placement === "exact")),
  loadSnapshot: (snapshot) => decodeLoadedSnapshot(handle.loadSnapshot(snapshot)),
  releaseSnapshot: (snapshot) => handle.releaseSnapshot(snapshot),
  snapshotNeeds: (snapshot) => decodeNeeds(handle.snapshotNeeds(snapshot)),
  snapshotsSize: (snapshots) => handle.snapshotsSize(Float64Array.from(snapshots)) ?? null,
  history: () => decodeHistory(handle.history()),
  toSave: (gameVersion) => decodeSaved(handle.toSave(gameVersion)),
  toSaveAt: (snapshot, gameVersion, history) =>
    decodeSavedAt(handle.toSaveAt(snapshot, gameVersion, encodeSaveHistory(history))),
  canSaveAt: (snapshot) => handle.canSaveAt(snapshot),
  parseSave: (save) => decodeParsedSave(handle.parseSave(save)),
  checkSave: (save) => decodeCheckedSave(handle.checkSave(save)),
  loadSave: (save, { watched = [] } = {}) => decodeLoadedSave(handle.loadSave(save, encodeWatched(watched))),
});

export const rustVmOver =
  (module: RustVmModule): CreateRustVm =>
  (program, host, options = {}) => {
    const made = module.createVm(program, encodeVmOptions(options), wireHostOver(host));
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
