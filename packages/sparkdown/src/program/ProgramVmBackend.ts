import type { Host, ProgramSet, Vm, VmCreated, VmOptions } from "../vm";
import type { ProgramRoot } from "./ProgramRoot";
import { StoryVm, createStoryVm } from "../ts-vm/storyVm/StoryVm";

export interface ProgramVmBackend {
  create(root: ProgramRoot, host: Host, options?: VmOptions): VmCreated;
  update(vm: Vm, root: ProgramRoot): ProgramSet;
}

export const STORY_VM_BACKEND: ProgramVmBackend = {
  create: createStoryVm,
  update: (vm, root) => {
    if (!(vm instanceof StoryVm)) {
      throw new Error("The story VM's backend updates only a VM it created.");
    }
    return vm.setProgramRoot(root);
  },
};
