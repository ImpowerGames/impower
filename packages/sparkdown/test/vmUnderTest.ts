import { STORY_VM_BACKEND, type ProgramVmBackend } from "../src/program/ProgramVmBackend";
import { createPackedStoryVm } from "../src/ts-vm/storyVm/StoryVm";
import type { CreateVm } from "../src/vm";
import { notingBeats } from "./vmReads";

export const VM_SETTING = "SPARKDOWN_VM_UNDER_TEST";

export interface VmChoice {
  readonly createVm: CreateVm;
  readonly backend: ProgramVmBackend;
}

const VMS: Readonly<Record<string, VmChoice>> = {
  typescript: { createVm: createPackedStoryVm, backend: STORY_VM_BACKEND },
};

export const TYPESCRIPT_VM = "typescript";

export const DEFAULT_VM = TYPESCRIPT_VM;

export const vmNamed = (name: string): VmChoice => {
  const choice = Object.hasOwn(VMS, name) ? VMS[name] : undefined;
  if (!choice) {
    throw new Error(
      `${VM_SETTING} names no VM "${name}"; the tests can run over ${Object.keys(VMS).join(", ")}.`,
    );
  }
  return choice;
};

export const VM_UNDER_TEST = process.env["SPARKDOWN_VM_UNDER_TEST"] || DEFAULT_VM;

export const OVER_TYPESCRIPT_VM = VM_UNDER_TEST === TYPESCRIPT_VM;

const chosen = vmNamed(VM_UNDER_TEST);

export const createVmUnderTest: CreateVm = chosen.createVm;

export const vmBackendUnderTest: ProgramVmBackend = notingBeats(chosen.backend);
