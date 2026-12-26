import type { Host, ProgramSet, ValueMap, Vm, VmCreated, VmOptions } from "../vm";
import type { ProgramRoot } from "./ProgramRoot";
import { StoryVm, createStoryVm } from "../ts-vm/storyVm/StoryVm";

export interface ProgramVmBackend {
  create(root: ProgramRoot, host: Host, options?: VmOptions, builtins?: ProgramRoot): VmCreated;
  update(vm: Vm, root: ProgramRoot): ProgramSet;
  amendments?(vm: Vm): readonly { readonly address: number; readonly fields: ValueMap }[];
}

export const STORY_VM_BACKEND: ProgramVmBackend = {
  create: createStoryVm,
  update: (vm, root) => {
    if (!(vm instanceof StoryVm)) {
      throw new Error("The story VM's backend updates only a VM it created.");
    }
    return vm.setProgramRoot(root);
  },
  amendments: (vm) => (vm instanceof StoryVm ? vm.story.amendments : []),
};
