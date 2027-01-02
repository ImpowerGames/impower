import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { rustVmOver, type CreateRustVm, type RustRunOptions, type RustVm, type RustVmModule, type RustVmOptions } from "../../src/rust-vm/RustVm";
import type { CreateVm, Vm, VmReactive, VmSavedPositions, VmSaves, VmSaveValues, VmSearch, VmSnapshots, VmWriteTracking } from "../../src/vm";
import type { CaseRef } from "../corpus/caseFiles";
import { CORPUS_ROOT } from "../corpus/corpusRoot";

export const WASM_DIR = process.env["SPARK_VM_WASM_DIR"];

export const SKIPPED =
  "SKIPPED: SPARK_VM_WASM_DIR names no wasm-bindgen output of spark-vm-wasm, which the Rust workflow builds";

const RATCHET_FOLDER = join(CORPUS_ROOT, "..", "crates", "spark-corpus", "ratchet");

export const LISTED: ReadonlyMap<string, readonly string[]> = new Map(
  readdirSync(RATCHET_FOLDER).map((file) => [
    file.replace(/\.txt$/, ""),
    readFileSync(join(RATCHET_FOLDER, file), "utf8").trimEnd().split("\n"),
  ]),
);

export interface WasmGlue extends RustVmModule {
  default(input: { module_or_path: WebAssembly.Module }): Promise<unknown>;
}

export const loadGlue = async (folder: string): Promise<WasmGlue> => {
  const glue = (await import(/* @vite-ignore */ pathToFileURL(join(folder, "spark_vm_wasm.js")).href)) as WasmGlue;
  const module = await WebAssembly.compile(readFileSync(join(folder, "spark_vm_wasm_bg.wasm")));
  await glue.default({ module_or_path: module });
  return glue;
};

export const loadRustVm = async (folder: string): Promise<CreateRustVm> => rustVmOver(await loadGlue(folder));

export const buildFolder = (ref: CaseRef): string => join(CORPUS_ROOT, "build", ref.area, ref.name);

export const packedProgram = (ref: CaseRef): Uint8Array => new Uint8Array(readFileSync(join(buildFolder(ref), "program.bin")));

const only = <T extends object>(options: T, taken: readonly (keyof T)[]): void => {
  const other = Object.keys(options).filter((name) => !taken.includes(name as keyof T));
  if (other.length > 0) {
    throw new Error(`The Rust VM does not take ${other.join(", ")} yet.`);
  }
};

const VM_OPTIONS: readonly (keyof RustVmOptions)[] = ["processEscapes", "collapseWhitespace", "rewindBeats", "saveHistory"];

const RUN_OPTIONS: readonly (keyof RustRunOptions)[] = [
  "steps",
  "callbackSteps",
  "callDepth",
  "recordBeatAddresses",
  "tunnelAtBase",
  "history",
  "stopAtBeats",
  "decisions",
  "within",
];

const surfaceVm = (rust: RustVm): Vm => {
  const { toSave, toSaveAt, canSaveAt, parseSave, checkSave } = rust;
  const groups: VmSnapshots & VmReactive & VmSearch & VmWriteTracking & VmSavedPositions & VmSaveValues = rust;
  const vm: Pick<Vm, "setProgram" | "sibling" | "standing" | "stack" | "run" | "start" | "choose" | "end" | "reset" | "reseed" | "call" | "global" | "setGlobal" | "setEntry" | "variables" | "defineOf"> & VmSaves = {
    ...groups,
    toSave,
    toSaveAt,
    canSaveAt,
    parseSave,
    checkSave,
    loadSave: (save, loadOptions = {}) => {
      only(loadOptions, []);
      return rust.loadSave(save);
    },
    setProgram: (update) => rust.setProgram(update),
    standing: () => rust.standing(),
    stack: () => rust.stack(),
    choose: (index) => rust.choose(index),
    end: () => rust.end(),
    reset: (seed) => rust.reset(seed),
    run: (runOptions = {}) => {
      only(runOptions, RUN_OPTIONS);
      return rust.run(runOptions);
    },
    sibling: (host, options) => {
      only(options ?? {}, VM_OPTIONS);
      const sibling = rust.sibling(host, options);
      return { ...sibling, vm: surfaceVm(sibling.vm) };
    },
    reseed: (seed) => rust.reseed(seed),
    defineOf: (table) => rust.defineOf(table),
    start: (target, preset) => rust.start(target, preset),
    call: (name, args) => rust.call(name, args),
    global: (name) => rust.global(name),
    setGlobal: (name, value) => rust.setGlobal(name, value),
    setEntry: (table, key, value) => rust.setEntry(table, key, value),
    variables: (scope) => {
      if (scope.kind !== "globals") {
        throw new Error("The Rust VM gives the variables of no frame.");
      }
      return rust.variables(scope);
    },
  };
  return vm as Vm;
};

export const surfaceOf =
  (create: CreateRustVm): CreateVm =>
  (program, host, options = {}) => {
    only(options, VM_OPTIONS);
    const created = create(program, host, options);
    if (!created.ok) {
      return created;
    }
    return { ...created, vm: surfaceVm(created.vm) };
  };
