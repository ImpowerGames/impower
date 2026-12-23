import type { ProgramStory } from "../src/ts-vm/ProgramStory";
import { StoryVm } from "../src/ts-vm/storyVm/StoryVm";
import type { Vm } from "../src/vm";

export const storyVmOf = (vm: Vm): StoryVm => {
  if (!(vm instanceof StoryVm)) {
    throw new Error("This test reads the internals of the TypeScript VM, and the VM under test is another one.");
  }
  return vm;
};

export const storyOf = (vm: Vm): ProgramStory => storyVmOf(vm).story;
